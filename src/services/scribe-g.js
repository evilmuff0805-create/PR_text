import { buildSubtitleCues, SUBTITLE_SOURCE_INDICES as owners } from './subtitle.js';
import { scribeSourceSpeaker } from './scribe-segments.js';
import { joinScore, plannable } from './scribe-display.js';
import { prioritizeScribePoints } from './scribe-g-points.js';
import { repairScribeAudio, scribeVoiceFeatures } from './scribe-audio-repair.js';

const normalized = text => text.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
const signature = row => JSON.stringify([row.scribeTurn, row.start, row.end, normalized(row.text)]);
const tuple = row => [row.start, row.end, row.text];

// Verify both the original timing and a positive speaker label. An unlabelled
// source also has a turn number, so equality of those numbers isn't enough.
function sourceSpeakers(rows, sources) {
  const index = new Map();
  for (const source of sources) {
    const id = signature(source);
    index.set(id, index.has(id) ? null : source);
  }
  return rows.map(row => {
    if (!plannable(row)) return null;
    const source = index.get(signature(row));
    const words = source?.sourceWords;
    if (!words?.length || words[0].start !== row.start || words.at(-1).end !== row.end
      || !words.every((w, i) => w.end > w.start && (!i || w.start >= words[i-1].end))
      || normalized(words.map(w => w.word).join('')) !== normalized(row.text)) return null;
    return scribeSourceSpeaker(source) ?? null;
  });
}

// Follow a voiced tail only until the first break. Require a changing pitch,
// a measured fall to quiet, and independently agreeing channels. Never trim
// provider speech, infer time from text length or bridge a >1 s pause.
export function voicedDisplayEnd(channels, rate, origin, row, displayedEnd, nextStart) {
  if (!channels?.length || channels.length > 2 || rate < 8000 || row.end - row.start < .08) return null;
  const ends = [];
  for (const samples of channels) {
    const run = [], quiet = [];
    for (let i = -7; i <= 54; i++) {
      const start = Math.round((row.end - origin + i / 100) * rate);
      const end = start + Math.round(rate * .03);
      if (start < 0 || end > samples.length) return null;
      const block = samples.subarray(start, end);
      let power = 0;
      for (const sample of block) power += sample * sample;
      const db = 10 * Math.log10(1e-15 + power / block.length);
      const f = scribeVoiceFeatures(block, rate);
      const voiced = db > -48 && f.periodicity >= .57 && f.entropy > .12 && f.entropy < .94
        && f.bandRatio >= .1 && f.zcr >= .008 && f.zcr <= .4;
      if (quiet.length || !voiced) {
        if (i <= 0 || voiced) return null;
        quiet.push(db);
        if (quiet.length === 5) break;
      } else {
        if (run.length && Math.abs(Math.log2(f.pitch / run.at(-1).pitch)) > .32) return null;
        run.push({ ...f, db, i });
      }
    }
    if (run.length < 12 || quiet.length < 5) return null;
    const peak = Math.max(...run.map(f => f.db));
    const pitches = run.map(f => f.pitch);
    if (Math.max(...pitches) < Math.min(...pitches) * 1.035 || peak - run.at(-1).db < 3
      || peak - Math.max(...quiet.slice(-3)) < 12) return null;
    ends.push(Math.floor((row.end + run.at(-1).i / 100 + .015) * 1000) / 1000);
  }
  const end = Math.min(...ends);
  return Math.max(...ends) - end <= .03 && end >= displayedEnd + .03 && end <= row.end + .5
    && nextStart - end > 1 + 1e-9 ? end : null;
}

export async function planScribeDisplay(previous, { sourceSegments = [], signal, batch, buffer, originalname }) {
  const input = previous.segments;
  if (batch || signal?.aborted || !input.length || input.length > 5000
    || !sourceSegments.some(row => scribeSourceSpeaker(row) != null)
    || input.some((r, i) => r.speaker != null || !Number.isSafeInteger(r.scribeTurn) || r.scribeTurn < 0
      || r.scribeDisplayGroup || r.scribeDisplayEnd || (i && input[i-1].end > r.start))) return previous;
  const { segments, summary: priority } = prioritizeScribePoints(input, sourceSegments);
  const speakers = sourceSpeakers(segments, sourceSegments);
  const cues = buildSubtitleCues(input, { includeSourceIndices: true });
  const byRow = new Map();
  for (const cue of cues) {
    if (cue[owners]?.length !== 1) continue;
    const i = cue[owners][0];
    if (speakers[i] != null && input[i].start === cue.start && input[i].end <= cue.end) byRow.set(i, cue);
  }

  // Select disjoint pairs by total benefit. A chain of short cues must
  // never turn into a single caption containing a future breath or reply.
  const scores = new Array(input.length + 2).fill(0), take = new Set();
  for (let i = input.length - 2; i >= 0; i--) {
    scores[i] = scores[i + 1];
    if (!byRow.has(i) || !byRow.has(i + 1) || speakers[i] !== speakers[i+1]) continue;
    // Speaker labels occasionally span an overlapping answer. Treat a
    // question followed by a hesitant restart as a possible exchange.
    if (i && /[?？]\s*$/u.test(input[i-1].text) && /^(?:저|제가|나는|저는)\s/u.test(input[i+1].text)) continue;
    const value = joinScore(input[i], input[i+1], byRow.get(i), byRow.get(i+1));
    if (value && value + scores[i+2] > scores[i]) {
      take.add(i);
      scores[i] = value + scores[i+2];
    }
  }
  const ranges = new Map();
  let groups = 0, tails = 0;
  for (let i = 0; i + 1 < input.length; i++) {
    const a = input[i], b = input[i+1], cue = byRow.get(i);
    if (take.has(i)) {
      const plan = { version: 1, turn: a.scribeTurn, left: tuple(a), right: tuple(b) };
      segments[i] = { ...a, scribeDisplayGroup: { ...plan, side: 'left' } };
      segments[i+1] = { ...b, scribeDisplayGroup: { ...plan, side: 'right' } };
      groups++;
      i++;
    } else if (cue && b.start - a.end > 1 + 1e-9 && b.end > b.start
      && a.end - a.start >= .08 && a.end - a.start < .8 && cue.end - a.end < .47
      && !b.subtitleReview?.localExclusion && !b.scribeTimingMissing) {
      ranges.set(i, { start: a.start, end: a.end + .6 });
    }
  }
  if (ranges.size && buffer) {
    await repairScribeAudio(input, { buffer, originalname, signal, inspectionOnly: true, inspectionRanges: ranges,
      inspectWindow(i, pcm, rate, origin, metadata, channels) {
        const row = input[i], nextStart = input[i+1].start;
        const end = voicedDisplayEnd(channels, rate, origin, row, byRow.get(i).end, nextStart);
        if (end != null) {
          segments[i] = { ...row, scribeDisplayEnd: { version: 1, turn: row.scribeTurn, start: row.start,
            sourceEnd: row.end, matchingText: row.text, nextStart, end, method: 'voiced_decay' } };
          tails++;
        }
      } });
  }
  if (signal?.aborted) return previous;
  const result = buildSubtitleCues(segments);
  if (result.length !== cues.length - groups || result.some((c, i) => c.end <= c.start
    || c.text.length > 28 || (i && c.start < result[i-1].end - 1e-9))
    || result.map(c => c.text).join(' ') !== cues.map(c => c.text).join(' ')) return previous;
  return { segments, summary: { ...previous.summary, display: { groups, tails, priority } } };
}
