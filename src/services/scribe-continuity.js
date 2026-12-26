import { repairScribeAudio, scribeVoiceFeatures } from './scribe-audio-repair.js';
import { validateSubtitleSegments } from './subtitle-payload.js';
import { buildSubtitleCues, SUBTITLE_SOURCE_INDICES } from './subtitle.js';
import { alignCorrectedKoreanSegmentWithWordTimings } from './korean-word-timing.js';
import { isKoreanDependentPredicateTail } from './korean-subtitle.js';
import { createScribePointInspector } from './scribe-point-analysis.js';
import { alignMissingPoints } from './scribe-point-alignment.js';
import { planScribeDisplay } from './scribe-g.js';

const EPS = 1e-9;
const bare = text => text.normalize('NFC').replace(/[\s.,…]/gu, '');
const QUESTION = /[?？!！]|(?:나요|습니까|니|냐|할까|맞죠|그렇죠)[. ]*$/u;
const PREFIX = /^(?:아|아니|아유|아이|아우|어|음|아하|자|근데|그런데|그리고|그래서|그니까|그러니까|저기|이제|그러면|아니근데)$/u;
const ACK = /^(?:네|예|응)$/u;
const ANSWER = /^(?:(?:네|예|응|음|어|아|오|와|흠|아하){1,4}|아니요|아뇨|맞아|맞아요|그래|그래요|그럼요|그렇죠|좋아요|알겠어요|아니)$/u;
const isOrdinary = row => Number.isSafeInteger(row?.scribeTurn) && row.scribeTurn >= 0 && row.speaker == null;

function editable(row) {
  const review = row?.subtitleReview;
  return isOrdinary(row) && !row.scribeRepair && !row.fixedCuePlan && !row.wordAlignedCues
    && !row.grammarPolish?.originalText && !row.audioStartFloor && row.timingSource !== 'manual'
    && !review?.localStart && !review?.localExclusion && !review?.timingCandidate && !review?.timingConfirmation
    && !review?.originalText && !review?.candidateText && !review?.correctionBinding;
}

// A one-to-one anchor must survive both provider parsing and text correction.
// No character interpolation and no matching by length alone.
function anchorIndex(sources) {
  const byStart = new Map();
  for (const row of sources) {
    if (byStart.has(row.start)) byStart.set(row.start, null);
    else byStart.set(row.start, row);
  }
  return row => {
    const original = byStart.get(row.start);
    const words = original?.sourceWords;
    if (!original || original.end !== row.end || original.scribeTurn !== row.scribeTurn
      || !Array.isArray(words) || !words.length || words[0].start !== row.start || words.at(-1).end !== row.end
      || words.map(w => bare(w.word)).join('') !== bare(original.text)) return false;
    if (bare(original.text) !== bare(row.text)) {
      if (row.timingSource !== 'word') return false;
      const aligned = alignCorrectedKoreanSegmentWithWordTimings(original, row);
      if (!aligned.correctionRetained || aligned.segments.length !== 1) return false;
    }
    return words.every((word, i) => Number.isFinite(word.start) && Number.isFinite(word.end)
      && (row.start === row.end ? words.length === 1 && word.end === word.start : word.end > word.start)
      && (!i || word.start >= words[i - 1].end));
  };
}

function block(pcm, rate, offset) {
  const first = Math.round(rate * offset);
  const width = Math.round(rate * .03);
  if (first < 0 || first + width > pcm.length) return null;
  const samples = pcm.subarray(first, first + width);
  let energy = 0;
  for (const x of samples) energy += x * x;
  const db = 10 * Math.log10(energy / width + 1e-15);
  return { db, ...scribeVoiceFeatures(samples, rate) };
}

function voiced(frame) {
  return frame && frame.db > -48 && frame.periodicity >= .57 && frame.entropy > .12
    && frame.entropy < .94 && frame.zcr >= .008 && frame.zcr <= .40;
}

// Only use a continuous, changing voiced bridge. A pure tone, isolated click,
// silence, or high noise floor alone cannot license a point prefix.
function bridge(pcm, rate, origin, row, next) {
  const duration = next.start - row.start;
  const frames = [];
  for (let dt = 0; dt <= duration + EPS; dt += .01) {
    const f = block(pcm, rate, row.start - origin + dt);
    if (!f || f.db <= -48) return null;
    frames.push(f);
  }
  const strong = frames.filter(voiced);
  const range = key => Math.max(...frames.map(f => f[key])) - Math.min(...frames.map(f => f[key]));
  if (frames.length < 4 || range('db') > 20 || strong.length < Math.ceil(frames.length * .5)
    || !frames.slice(0, 4).some(voiced) || !frames.slice(-5).some(voiced)
    || range('entropy') < .045 || range('centroid') < 45) return null;
  return { method: 'continuous_voice', voicedFrames: strong.length, frames: frames.length };
}

// A voiced filler may decay before the consonant of the next word. Require
// an onset at the point and a changing, continuous vowel contained *before*
// the next word. No duration is assigned to the filler in isolation.
function voicedPrefix(pcm, rate, origin, row, next) {
  const span = next.start - row.start;
  if (!row.scribeTimingMissing || span < .10 - EPS || span > .15 + EPS
    || !/^(음|응|아|어|오|으)$/u.test(bare(row.text))) return;
  const before = block(pcm, rate, row.start - origin - .04);
  const frames = [];
  for (let t = 0; t + .03 <= span + EPS; t += .01) {
    const f = block(pcm, rate, row.start - origin + t);
    if (!f || f.db < -46) return;
    frames.push(f);
  }
  if (!before || frames.length < 8) return;
  const peak = Math.max(...frames.map(f => f.db));
  const count = frames.filter(voiced).length;
  if (peak - before.db < 10 || peak - frames.at(-1).db < 5
    || !frames.slice(0, 6).every(voiced) || count * 2 < frames.length
    || Math.max(...frames.map(f => f.entropy)) - Math.min(...frames.map(f => f.entropy)) < .15
    || !frames.some(f => f.periodicity > .85)) return;
  return { method: 'voiced_prefix', frames: frames.length, voicedFrames: count };
}

// A short trailing interjection may belong to a repeated acknowledgement.
// Its predecessor can have zero-length internal tokens, but both the group
// bounds and the complete repetition sequence must match the source.
function trailingReaction(prev, row, next, source, pcm, rate, origin) {
  if (!editable(prev) || row.scribeTurn !== prev.scribeTurn || !source
    || prev.start !== source.start || prev.end !== source.end || prev.scribeTurn !== source.scribeTurn
    || row.start < prev.end || row.start - prev.end > .06 + EPS
    || row.start - prev.start > .25 + EPS || row.end - prev.start < .2 - EPS
    || row.timingSource !== 'word' || prev.end <= prev.start || row.end <= row.start
    || !next || next.start < row.end || next.start - row.start >= .2 - EPS
    || prev.text.length + row.text.length + 1 > 28
    || !/^(네|예|응|어)(?:\s+\1){1,3}$/u.test(prev.text.replace(/[.,]/gu, '').trim())
    || !/^(아유|아이고|아이구|아휴|아우|어휴|아하)$/u.test(bare(row.text))) return;
  const words = source.sourceWords;
  if (!words?.length || words[0].start !== prev.start || words.at(-1).end !== prev.end
    || words.map(w => bare(w.word)).join(' ') !== prev.text.replace(/[.,]/gu, '').trim()
    || bare(source.text) !== bare(prev.text)
    || !words.every((w,i) => w.end >= w.start && (!i || w.start >= words[i-1].end))) return;
  const evidence = bridge(pcm, rate, origin, { start: Math.max(prev.start, prev.end - .04) }, row);
  if (evidence) return { ...evidence, direction: 'backward' };
}

// Follow an already voiced vowel through the last supported analysis frame.
// Stop at the first loss of periodicity. Require a decaying tail followed by
// lower energy, never extend until the next caption or to a duration target.
function vowelEnd(pcm, rate, origin, row, next) {
  const duration = row.end - row.start;
  if (duration < .06 || (next && next.start - row.end <= 1 + EPS)) return;
  const frames = [];
  for (let i = -6; i <= 14; i++) {
    const f = block(pcm, rate, row.end - origin + i * .01);
    if (!f) return;
    frames.push(f);
  }
  const reference = frames.slice(0, 5);
  const good = reference.filter(voiced);
  if (good.length < 3 || !good.some(f => f.periodicity > .8)) return;
  const peak = Math.max(...reference.map(f => f.db));
  const ref = good.at(-1);
  let last = 4;
  for (let k = 5; k <= 13; k++) {
    const f = frames[k];
    if (f.periodicity < .66 || f.db < Math.max(-46, peak - 19) || f.db > peak + 3
      || f.pitch / ref.pitch < .76 || f.pitch / ref.pitch > 1.28 || f.zcr > .38) break;
    last = k;
  }
  if (last < 6 || last === 13) return;
  const tail = frames[last], quiet = frames.slice(last + 3, last + 7);
  if (peak - tail.db < 3 || peak - Math.max(...quiet.map(f => f.db)) < 10
    || Math.max(...reference.map(f => f.entropy)) - Math.min(...reference.map(f => f.entropy)) < .06) return;
  // Use the centre of the last analysis frame, not its trailing edge.
  const end = Math.floor((row.end + (last - 6) * .01 + .015) * 1000 + EPS) / 1000;
  if (end <= row.end || (next && next.start - end <= 1 + EPS)) return;
  return { end, method: 'voiced_decay', frames: last + 1, decayDb: Math.round(peak - tail.db) };
}

function joinType(prev, a, b, short) {
  if (!editable(a) || !editable(b) || a.scribeTurn !== b.scribeTurn || !(b.end > b.start)
    || a.end > b.start || b.start - a.end > .3 + EPS || a.text.length + b.text.length + 1 > 28
    || b.end - a.start < .2 - EPS || a.end - a.start >= .2 - EPS
    || QUESTION.test(a.text) || QUESTION.test(b.text)
    || (prev && (prev.end > a.start || prev.start === a.start))
    || a.text.includes('…') || b.timingSource !== 'word') return;
  const left = bare(a.text), right = bare(b.text);
  const point = a.end === a.start;
  if (point ? !a.scribeTimingMissing : !short || a.timingSource !== 'word') return;
  if (point && prev && prev.end >= a.start - EPS) return;
  if (!/^[가-힣]+$/u.test(left) || !/[가-힣]/u.test(right)
    || ANSWER.test(right) || left === bare(b.text.split(/\s+/u)[0])) return;
  if (!point && isKoreanDependentPredicateTail(a.text, b.text)) return 'dependent';
  // Two fragments of a continuous self-reference. Exclude answers to
  // questions, other speakers' immediate replies and independent reactions.
  if (!point && /^(그래|그런데|근데|그러면|그럼)$/u.test(left)
    && /^(나|저|내가|제가|우린|우리|나는|저는)$/u.test(right)
    && !/[.!?…]/u.test(b.text) && b.start - a.start <= .15 + EPS
    && (!prev || (!QUESTION.test(prev.text) && a.start - prev.end > .3))) return 'prefix';
  if (b.start - a.start > .2 + EPS || b.start - a.end > .15 + EPS || b.end - b.start < .3 - EPS) return;
  // An answer to a question or a stand-alone response is not a lead-in.
  if (prev && QUESTION.test(prev.text) && a.start - prev.end <= 1 + EPS) return;
  if (ACK.test(left)) {
    if (b.text.trim().split(/\s+/u).length < 2 || (prev && prev.scribeTurn !== a.scribeTurn
      && a.start - prev.end <= 1 + EPS)) return;
  } else if (!PREFIX.test(left)) return;
  return 'prefix';
}

function safeTimeline(before, after, batch, preserveDisplayedCues = false) {
  if (validateSubtitleSegments(after)) return false;
  const options = { holdShortGaps: !batch, includeSourceIndices: preserveDisplayedCues };
  const cues = buildSubtitleCues(after, options);
  const flatten = rows => rows.map(c => c.text.replace(/\s/gu, '')).join('');
  if (flatten(after) !== flatten(before)) return false;
  if (preserveDisplayedCues) {
    // A new point can bring the next visible cue inside the one-second
    // hold threshold. Never let that change any previously exported cue.
    const original = buildSubtitleCues(before, options);
    const oldRows = new Set(before);
    const retained = cues.filter(cue => {
      const owners = cue[SUBTITLE_SOURCE_INDICES];
      const row = owners?.length === 1 && after[owners[0]];
      return row?.scribeRepair?.kind !== 'point-display' || oldRows.has(row);
    });
    if (retained.length !== original.length || original.some((cue, i) => {
      const current = retained[i];
      return cue.start !== current.start || cue.end !== current.end || cue.text !== current.text;
    })) return false;
  }
  return cues.every((c,i) => c.end > c.start && c.text.length <= 28
    && (!i || c.start >= cues[i-1].end - EPS));
}

async function finalizeLegacyScribeContinuity(segments, { buffer, originalname, sourceSegments = [], signal, batch = false } = {}) {
  const unchanged = { segments, summary: { joined: 0, recovered: 0, extended: 0 } };
  if (!segments.length || !segments.every(isOrdinary) || !sourceSegments.length || signal?.aborted
    || segments.some((r,i) => r.scribeRepair || r.scribeAudioCandidate || r.scribeTimingReview
      || (i && r.start < segments[i-1].start))) return unchanged;
  const anchored = anchorIndex(sourceSegments);
  if (sourceSegments.some((r,i) => !isOrdinary(r) || (i && r.start < sourceSegments[i-1].end - EPS))) return unchanged;
  const short = new Set(buildSubtitleCues(segments, { includeSourceIndices: true, holdShortGaps: !batch, speechAnalysis: true })
    .filter(c => c.end - c.start < .2 - EPS && c[SUBTITLE_SOURCE_INDICES].length === 1)
    .map(c => c[SUBTITLE_SOURCE_INDICES][0]));
  const pairs = new Map(), tails = new Map();
  const audio = await repairScribeAudio(segments, { buffer, originalname, signal, sourceSegments, reviewUnresolvedPoints: !batch,
    inspectWindow(i, pcm, rate, origin) {
      const row = segments[i], next = segments[i+1], prev = segments[i-1];
      if (!editable(row) || !anchored(row) || row.start !== row.end && !short.has(i)) return;
      const type = !batch && joinType(prev, row, next, short.has(i));
      if (type && anchored(next) && (!segments[i+2] || segments[i+2].start >= next.end)
        && !sourceSegments.some(s => s.start > row.start && s.start < next.start)) {
        const evidence = type === 'dependent' ? { method: 'dependent_words' }
          : bridge(pcm, rate, origin, row, next) ?? voicedPrefix(pcm, rate, origin, row, next);
        if (evidence) pairs.set(i, evidence);
      }
      if (!batch && short.has(i) && row.end > row.start && (!prev || prev.end <= row.start)) {
        if (prev && !pairs.has(i - 1) && !pairs.has(i) && !tails.has(i - 1)
          && (!segments[i-2] || segments[i-2].end < prev.start)) {
          const sources = sourceSegments.filter(s => s.start >= prev.start && s.start < row.start);
          const evidence = sources.length === 1 && trailingReaction(prev, row, next, sources[0], pcm, rate, origin);
          if (evidence) pairs.set(i - 1, evidence);
        }
        const found = vowelEnd(pcm, rate, origin, row, next);
        if (found && !sourceSegments.some(src => src.start < found.end && src.end > row.end)) tails.set(i, found);
      }
    } });
  if (signal?.aborted || audio.summary.reasons.audio_analysis_unavailable) return unchanged;
  const result = [];
  const summary = { joined: 0, recovered: 0, extended: 0, candidates: 0, inspected: audio.summary.inspected,
    windows: audio.summary.windows, decodedBytes: audio.summary.decodedBytes, reasons: audio.summary.reasons };
  const hints = new Map(audio.summary.candidates.filter(c => c.status === 'review').map(c => [c.index,c]));
  const pending = new Map((audio.summary.pointReviews ?? []).map(entry => [entry.index, entry]));
  if (!batch) summary.pointReviews = [];
  for (let i=0; i<segments.length; i++) {
    const a = segments[i], b = segments[i+1], repaired = audio.segments[i];
    if (repaired.scribeRepair && editable(a) && anchored(a)
      && (!b || b.start - a.end <= 1 || b.start - repaired.end > 1)) {
      result.push(repaired);
      if (a.start === a.end) summary.recovered++; else summary.extended++;
    } else if (pairs.has(i) && !audio.segments[i+1].scribeRepair) {
      const kind = a.end === a.start ? 'point-prefix' : 'join';
      result.push({ start: a.start, end: b.end, text: a.text.trim() + ' ' + b.text.trim(), scribeTurn: a.scribeTurn,
        timingSource: 'speech_window', scribeRepair: { version: 1, kind, originalStart: a.start, originalEnd: b.end,
          rows: [a,b], ...pairs.get(i) } });
      if (kind === 'point-prefix') summary.recovered++; else summary.joined++;
      i++;
    } else if (tails.has(i)) {
      const { end, ...evidence } = tails.get(i);
      result.push({ ...a, end, scribeRepair: { version: 1, kind: 'vowel-end', originalStart: a.start,
        originalEnd: a.end, repairedStart: a.start, repairedEnd: end, ...evidence } });
      summary.extended++;
    } else {
      let row = a;
      if (!batch && a.scribeTimingMissing && a.start === a.end) {
        const review = pending.get(i) ?? { index: i, reason: 'not_analyzed' };
        summary.pointReviews.push({ ...review, resultIndex: result.length });
        row = { ...a, scribeTimingReview: { version: 1, reason: review.reason, start: a.start,
          turn: a.scribeTurn, matchingText: a.text } };
      }
      if (hints.has(i) && editable(a) && anchored(a)) {
        row = { ...row, scribeAudioCandidate: { version: 1, start: a.start, end: hints.get(i).end,
          sourceEnd: a.end, matchingText: a.text } };
        summary.candidates++;
      }
      result.push(row);
    }
  }
  if ((summary.joined || summary.recovered || summary.extended) && !safeTimeline(segments, result, batch)) return unchanged;
  return { segments: result, summary };
}

const lexical = text => String(text ?? '').normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
const missingPoint = row => row?.scribeTimingMissing === true && row.start === row.end
  && Number.isFinite(row.start) && row.start >= 0 && /[가-힣]/u.test(row.text ?? '');

function pointSourceAnchor(row, sources) {
  const matches = sources.filter(source => source.start === row.start && source.end === row.end
    && source.scribeTurn === row.scribeTurn && source.speaker == null
    && lexical(source.text) === lexical(row.text) && source.sourceWords?.length
    && source.sourceWords.map(word => lexical(word.word)).join('') === lexical(source.text)
    && source.sourceWords.every(word => word.start === row.start && word.end === row.end));
  return matches.length === 1 ? matches[0] : null;
}

function pointBlockReason(row, index, rows, sources) {
  if (!editable(row) || row.scribeAudioCandidate) return 'protected_timing';
  if (rows.some((other, i) => i !== index && other.start === row.start)) return 'same_start_rows';
  if (rows.some((other, i) => i !== index && other.start < row.start && other.end > row.start)) return 'overlapping_rows';
  if (sources.some(source => source.start < row.start && source.end > row.start)) return 'overlapping_source';
  if (!pointSourceAnchor(row, sources)) return 'missing_or_ambiguous_word_anchor';
  return null;
}

function ownsPointRange(row, end, index, rows, sources, anchor) {
  return !rows.some((other, i) => i !== index && other.start < end - EPS && other.end >= row.start
    && (other.end > row.start || other.start >= row.start))
    && !sources.some(source => source !== anchor && source.sourceWords?.some(word =>
      word.start < end - EPS && (word.end > row.start || word.start >= row.start)));
}

// Group only uniquely word-anchored fragments in one turn. Continuous voice
// may license a separate display up to the next word's unchanged start; that
// display boundary is never presented as an observed point-speech endpoint.
function pointConnection(index, rows, sources, anchored, inspector) {
  const first = rows[index];
  const prefix = /^(?:아|아니|아유|아이|아우|어|음|아하|자|근데|그런데|그리고|그래서|그니까|그러니까|저기|이제|그러면|그|이거|그거)$/u;
  const group = [];
  let last = index;
  for (; last < rows.length && missingPoint(rows[last]); last += 1) {
    const row = rows[last];
    if (row.scribeTurn !== first.scribeTurn || row.scribeAudioCandidate
      || pointBlockReason(row, last, rows, sources) || QUESTION.test(row.text)
      || row.text.includes('…') || row.text.includes('...')) return null;
    group.push(row);
    if (group.length > 4) return null;
  }
  const next = rows[last], prev = rows[index - 1];
  if (!group.length || !next || !editable(next) || !anchored(next) || next.end <= next.start
    || next.timingSource !== 'word' || next.scribeTurn !== first.scribeTurn
    || next.start <= group.at(-1).start || next.start - first.start < .2 - EPS || next.start - first.start > .8 + EPS
    || QUESTION.test(next.text) || next.text.includes('…') || next.text.includes('...')
    || ANSWER.test(bare(next.text)) || (rows[last + 1] && rows[last + 1].start < next.end)
    || (prev && (prev.end > first.start || QUESTION.test(prev.text) && first.start - prev.end <= 1 + EPS))) return null;
  const texts = [...group, next].map(row => bare(row.text));
  if (new Set(texts).size !== texts.length) return null;
  if (prev && bare(prev.text) === texts[0] && first.start - prev.end <= 1 + EPS) return null;
  // A short answer following another turn remains a separate response. A
  // lexical lead-in or multiple source fragments still require the bridge.
  if (group.length === 1 && !prefix.test(texts[0]) && !ACK.test(texts[0])) return null;
  if (ACK.test(texts[0]) && (next.text.trim().split(/\s+/u).length < 2
    || prev && prev.scribeTurn !== first.scribeTurn && first.start - prev.end <= 1 + EPS)) return null;
  const memberSources = new Set(group.map(row => pointSourceAnchor(row, sources)));
  if (sources.some(source => source.start >= first.start && source.start < next.start && !memberSources.has(source))) return null;
  if ([...group, next].map(row => row.text.trim()).join(' ').length > 28) return null;
  const evidence = inspector.connection(first.start, next.start);
  if (!evidence) return null;
  return { startIndex: index, endIndex: last, evidence: { ...evidence, direction: 'forward' } };
}

async function finalizePointContinuity(segments, options, baseSummary) {
  const { buffer, originalname, sourceSegments = [], signal, batch = false } = options;
  const unchanged = { segments, summary: baseSummary };
  if (batch || signal?.aborted || !segments.length || segments.length > 5_000 || !segments.every(isOrdinary)
    || !sourceSegments.length || segments.some((row, i) => !Number.isFinite(row.start) || !Number.isFinite(row.end)
      || row.end < row.start || i && row.start < segments[i - 1].start)) return unchanged;
  const targets = segments.map((row, index) => ({ row, index })).filter(({ row }) => missingPoint(row)
    && !row.scribeAudioCandidate && !row.scribeRepair);
  if (!targets.length) return unchanged;
  const anchored = anchorIndex(sourceSegments);
  const observations = new Map(), connections = new Map();
  const audio = await repairScribeAudio(segments, { buffer, originalname, sourceSegments, signal,
    pointWindowRanges: true, inspectionOnly: true,
    inspectWindow(index, pcm, rate, origin, metadata) {
      const row = segments[index];
      const blocked = pointBlockReason(row, index, segments, sourceSegments);
      if (blocked) { observations.set(index, { reason: blocked }); return; }
      const inspector = createScribePointInspector(pcm, rate, origin, row, metadata, scribeVoiceFeatures);
      const connection = pointConnection(index, segments, sourceSegments, anchored, inspector);
      if (connection) connections.set(index, connection);
      const anchor = pointSourceAnchor(row, sourceSegments);
      const nextBoundary = Math.min(row.start + 3, ...segments.slice(index + 1).map(other => other.start),
        ...sourceSegments.filter(source => source !== anchor && source.start > row.start).map(source => source.start));
      const found = inspector.candidate(nextBoundary);
      if (found.end && !ownsPointRange(row, found.end, index, segments, sourceSegments, anchor)) {
        observations.set(index, { reason: 'source_or_row_conflict' });
      } else observations.set(index, found);
    } });
  if (signal?.aborted || audio.summary.reasons.audio_analysis_unavailable) return unchanged;
  const result = [], consumed = new Set(), groups = new Map();
  for (const [index, group] of connections) {
    if (Array.from({ length: group.endIndex - group.startIndex + 1 }, (_, n) => group.startIndex + n)
      .some(i => consumed.has(i))) continue;
    groups.set(group.startIndex, group);
    for (let i = group.startIndex; i <= group.endIndex; i += 1) consumed.add(i);
  }
  let displayed = 0, candidates = 0;
  const reviews = [];
  for (let i = 0; i < segments.length; i += 1) {
    const row = segments[i];
    const group = groups.get(i);
    if (group) {
      const rows = segments.slice(i, group.endIndex);
      const first = rows[0], next = segments[group.endIndex];
      // The existing next word keeps its complete row and start. Only the
      // formerly missing prefix gains a separately labelled display range;
      // next.start is not claimed to be the point's observed speech end.
      result.push({ start: first.start, end: next.start, text: rows.map(value => value.text.trim()).join(' '),
        scribeTurn: first.scribeTurn, timingSource: 'speech_window',
        scribeRepair: { version: 1, kind: 'point-display', displayOnly: true,
          originalStart: first.start, originalEnd: first.end,
          displayStart: first.start, displayEnd: next.start,
          rows, followingRow: { start: next.start, end: next.end, text: next.text, scribeTurn: next.scribeTurn },
          ...group.evidence } });
      displayed += rows.length;
      i = group.endIndex - 1;
      continue;
    }
    if (!missingPoint(row) || row.scribeRepair || row.scribeAudioCandidate || !editable(row)) {
      result.push(row); continue;
    }
    const found = observations.get(i) ?? { reason: pointBlockReason(row, i, segments, sourceSegments)
      ?? Object.keys(audio.summary.reasons).at(-1) ?? row.scribeTimingReview?.reason ?? 'not_analyzed' };
    const bound = { version: 1, reason: found.reason, start: row.start, turn: row.scribeTurn, matchingText: row.text };
    const review = { ...row, scribeTimingReview: bound };
    if (found.end) {
      review.scribeAudioCandidate = { version: 2, start: row.start, end: found.end, sourceEnd: row.end,
        matchingText: row.text, reason: found.reason, evidence: found.evidence };
      candidates += 1;
    }
    reviews.push({ index: i, resultIndex: result.length, start: row.start, sourceEnd: row.end,
      status: 'review', reason: found.reason, reasons: [found.reason],
      ...(found.end ? { candidateEnd: found.end, evidence: found.evidence } : {}) });
    result.push(review);
  }
  if (displayed && !safeTimeline(segments, result, false, true)) return unchanged;
  return { segments: result, summary: { ...baseSummary, displayed, candidates: (baseSummary.candidates ?? 0) + candidates,
    pointAnalysis: { version: 2, recovered: 0, joined: 0, displayed, candidates, considered: targets.length,
      inspected: audio.summary.inspected, windows: audio.summary.windows, decodedBytes: audio.summary.decodedBytes,
      reasons: audio.summary.reasons, reviews },
    pointReviews: result.flatMap((row, index) => missingPoint(row) ? [{
      ...(reviews.find(entry => entry.resultIndex === index)
        ?? (baseSummary.pointReviews ?? []).find(entry => entry.start === row.start
          && legacyPointAt(segments, entry.resultIndex, row))
        ?? { start: row.start, sourceEnd: row.end, status: 'review', reason: row.scribeTimingReview?.reason ?? 'not_analyzed',
          ...(row.scribeAudioCandidate ? { candidateEnd: row.scribeAudioCandidate.end,
            evidence: row.scribeAudioCandidate.evidence } : {}) }),
      resultIndex: index }] : []) } };
}

function legacyPointAt(rows, index, row) {
  return rows[index]?.scribeTurn === row.scribeTurn && rows[index]?.text === row.text;
}

export async function finalizeScribeContinuity(segments, options = {}) {
  const legacy = await finalizeLegacyScribeContinuity(segments, options);
  const current = await finalizePointContinuity(legacy.segments, options, legacy.summary);
  let aligned;
  try {
    aligned = await alignMissingPoints(current, options);
  } catch {
    return { ...current, summary: { ...current.summary, alignment: { unavailable:true } } };
  }
  try {
    return await planScribeDisplay(aligned, options);
  } catch {
    return { ...aligned, summary: { ...aligned.summary, display: { unavailable: true } } };
  }
}
