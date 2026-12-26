import { performance } from 'node:perf_hooks';
import { repairScribeAudio, scribeVoiceFeatures } from './scribe-audio-repair.js';
import { scribeSourceSpeaker, scribeTrailingSpace } from './scribe-segments.js';
import { matchPointVoice } from './scribe-voice-match.js';
import { buildSubtitleCues, SUBTITLE_SOURCE_INDICES } from './subtitle.js';
import { validateSubtitleSegments } from './subtitle-payload.js';
import { isScribeTimingMissing } from './pending-timing.js';

const EPS = 1e-8;
const key = text => text.normalize('NFC').replace(/[^가-힣A-Za-z0-9]/gu, '');
const ms = n => Math.round(n * 1000) / 1000;
const tick = n => Math.ceil(n * 1000 - EPS) / 1000;
const short = x => x.end - x.start < .2 - EPS;
const safe = r => !r.scribeRepair && r.timingSource !== 'manual' && !r.fixedCuePlan && !r.wordAlignedCues
  && !r.subtitleReview?.timingConfirmation && !r.subtitleReview?.localExclusion && !r.subtitleReview?.localStart
  && !r.grammarPolish?.originalText && !r.subtitleReview?.originalText && !r.subtitleReview?.candidateText;
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const peak = frames => Math.max(...frames.map(f => f.db));
const span = a => Math.max(...a) - Math.min(...a);

// Never infer a speaker from the ordinal turn number. Bind each target and
// reference to a unique original ASR row from this file, prior to correction.
function sourceBindings(rows, sources) {
  const byKey = new Map();
  const id = r => [r.scribeTurn, r.start, r.end, key(r.text)].join('/');
  for (const s of sources) {
    const k = id(s);
    byKey.set(k, byKey.has(k) ? null : s);
  }
  return rows.map(row => {
    const original = byKey.get(id(row));
    if (!original || scribeSourceSpeaker(original) == null || !original.sourceWords?.length ||
      original.sourceWords.map(w => key(w.word)).join('') !== key(row.text) ||
      !original.sourceWords.every(w => w.start >= row.start && w.end <= row.end && w.start <= w.end)) return null;
    return { speaker: scribeSourceSpeaker(original), spaceEnd: scribeTrailingSpace(original), original };
  });
}

function plan(rows, bindings) {
  const pool = [], groups = [], ranges = new Map();
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (bindings[i] && safe(r) && r.timingSource === 'word' && r.end - r.start >= .1 - EPS
      && r.end - r.start <= 2 && /^[가-힣]$/u.test(key(r.text))) {
      pool.push({ index: i, speaker: bindings[i].speaker, key: key(r.text), start: r.start, end: r.end });
    }
    if (!isScribeTimingMissing(r) || !safe(r) || !bindings[i] || !/^[가-힣]+$/u.test(key(r.text))) continue;
    if (groups.at(-1)?.point === r.start) groups.at(-1).indexes.push(i);
    else groups.push({ point: r.start, indexes: [i] });
  }
  for (const group of groups) {
    const { point, indexes } = group;
    const i = indexes[0], last = indexes.at(-1);
    const before = rows[i-1], after = rows[last+1];
    if (before?.start === point || after?.start === point || before?.end > point
      || last - i + 1 !== indexes.length || indexes.length > 4) {
      group.blocked = 'occupied_anchor'; continue;
    }
    group.left = Math.max(0, before?.end ?? 0, point - 1);
    group.right = Math.min(after?.start ?? Infinity, point + (indexes.length > 1 ? 6 : Math.min(3, Math.max(1, key(rows[i].text).length * .35))));
    if (group.right - group.left < .2 * indexes.length - EPS) {
      group.blocked = 'insufficient_room'; continue;
    }
    ranges.set(i, { start: Math.max(0, group.left - .15), end: group.right + .15 });
  }
  for (const g of groups) {
    if (g.blocked || g.indexes.length !== 1) continue;
    const i = g.indexes[0], target = key(rows[i].text);
    if (target.length !== 1) continue;
    const matches = ref => ref.key === target && ref.speaker === bindings[i].speaker;
    const far = pool.filter(ref => Math.abs(ref.start - g.point) > 2);
    g.refs = far.filter(matches).slice(0,8);
    if (g.refs.length < 3) continue;
    const typical = g.refs.map(r => r.end - r.start).sort((a,b) => a-b)[Math.floor(g.refs.length/2)];
    g.controls = far.filter(ref => !matches(ref)).sort((a,b) =>
      Math.abs(a.end - a.start - typical) - Math.abs(b.end - b.start - typical)).slice(0,8);
    for (const ref of [...g.refs, ...g.controls]) {
      ranges.set(ref.index, { start: Math.max(0, ref.start - .002), end: ref.end + .002 });
    }
  }
  return { groups, ranges };
}

function observe(clip, start, end) {
  const frames = [];
  for (let n = 0; start + n * .01 + .03 <= end + EPS; n++) {
    const t = start + n * .01, offset = Math.round((t - clip.origin) * clip.rate);
    const width = Math.round(clip.rate * .03);
    if (offset < 0 || offset + width > clip.channels[0].length) break;
    const channels = clip.channels.map(channel => {
      const samples = channel.subarray(offset, offset + width);
      let power = 0;
      for (const x of samples) power += x * x;
      const db = 10 * Math.log10(power / width + 1e-15);
      const f = scribeVoiceFeatures(samples, clip.rate);
      return { ...f, db, voiced: db > -48 && f.periodicity >= .57 && f.entropy > .12 && f.entropy < .94
        && f.bandRatio >= .1 && f.zcr >= .008 && f.zcr <= .40 };
    });
    frames.push({ t, voiced: channels.every(x => x.voiced), db: Math.max(...channels.map(x => x.db)), channels });
  }
  return frames;
}

function stats(frames) {
  const good = frames.filter(x => x.voiced);
  if (good.length < 4) return null;
  const variation = good[0].channels.every((_, c) => {
    const pitch = good.map(x => x.channels[c].pitch);
    return span(pitch) / mean(pitch) >= .04 && span(frames.map(x => x.channels[c].centroid)) >= 60
      && span(frames.map(x => x.channels[c].entropy)) >= .05;
  });
  let run = 0, longest = 0;
  for (const f of frames) { run = f.voiced ? 0 : run + 1; longest = Math.max(run, longest); }
  return { voicedFrames: good.length, inspectedFrames: frames.length, variable: variation,
    maxUnvoiced: longest, onset: frames.slice(0,4).filter(x => x.voiced).length,
    tail: frames.slice(-5).filter(x => x.voiced).length, peakDb: +peak(frames).toFixed(2) };
}

// Split only on observed separation. A syllable count can reject implausible
// durations but never supplies a timestamp or a proportion of the gap.
function islands(frames) {
  const peaks = [];
  for (const f of frames) {
    if (!f.voiced) continue;
    if (!peaks.length || f.t - peaks.at(-1).at(-1).t > .10 + EPS) peaks.push([]);
    peaks.at(-1).push(f);
  }
  return peaks.filter(p => p.length >= 6).map(p => ({
    start: tick(p[0].t), end: ms(p.at(-1).t + .03), voiced: p.length,
  }));
}

export function alignPointGroup(clip, group, rows) {
  const { point, indexes, right } = group;
  const frames = observe(clip, point, right), runs = islands(frames);
  // One order from the transcript, one separate voiced island per row.
  // Different turns at the same instant have no independently timed owner.
  if (runs.length !== indexes.length || runs[0].start - point > .12) return null;
  const out = [];
  for (const [n, run] of runs.entries()) {
    const row = rows[indexes[n]], length = key(row.text).length;
    const active = frames.filter(f => f.t >= run.start - EPS && f.t + .03 <= run.end + EPS);
    const evidence = stats(active);
    if (short(run) || run.end - run.start < length * .065 || run.end - run.start > .45 + length * .45
      || !evidence?.variable || evidence.voicedFrames < active.length * .45) return null;
    if (n) {
      const gap = frames.filter(f => f.t >= runs[n - 1].end && f.t + .03 <= run.start);
      if (gap.length < 5 || peak(gap) > evidence.peakDb - 9 || peak(gap) > out.at(-1).evidence.peakDb - 9) return null;
    }
    out.push({ start: run.start, end: run.end, automatic: false,
      evidence: { ...evidence, method: 'joint_voice', islands: runs.length, position: n } });
  }
  return out;
}

function direction(clip, group, row, binding) {
  const { point, left, right } = group;
  const forward = observe(clip, point, right), reverse = observe(clip, left, point);
  const units = key(row.text).length;
  const head = forward.slice(0, 10);
  const pre = observe(clip, Math.max(clip.origin,point - .15), point);
  const rise = pre.length ? peak(head) - peak(pre) : -Infinity;
  const space = binding.spaceEnd;
  // Spacing is not speech. It may corroborate a *display* boundary only
  // when the next independently timed word starts there and both channels
  // sustain non-stationary voiced speech throughout the available slot.
  if (space && Math.abs(space - right) < EPS && right-point <= .8 + EPS && right-point >= .2 - EPS
    && group.nextWord && !group.repeated && units <= 3 && right-point >= units*.10 - EPS) {
    const s = stats(forward);
    if (s?.variable && s.onset >= 3 && s.tail >= 3 && s.maxUnvoiced <= 4
      && s.voicedFrames >= s.inspectedFrames*.75 && forward.every(f => f.db > -48)) {
      return { start: point, end: right, automatic: true,
        evidence: { ...s, method: 'forward_voice', basis: 'continuous_to_word', spaceEnd: space } };
    }
  }
  // Existing E suggestions are still review-only without a fresh independent
  // check. Confirm the attack AND the decay on all channels, at the existing
  // point, with no neighbouring speech intruding on the proposed interval.
  const prior = row.scribeAudioCandidate;
  if (prior?.version === 1 && prior.start === point && prior.matchingText === row.text && prior.sourceEnd === point
    && prior.end <= right && prior.end - point >= .2 - EPS && !group.repeated && left <= point - .1) {
    const f = observe(clip, point, prior.end);
    const s = stats(f);
    const tail = observe(clip, prior.end, Math.min(right,prior.end+.09));
    // Faint reverberation may still be periodic. Require both an absolute
    // low level and a sustained 15dB drop relative to the attack.
    if (s?.variable && rise >= 8 && s.onset >= 3 && s.voicedFrames >= .75 * s.inspectedFrames
      && s.maxUnvoiced <= 4 && tail.length >= 6 && peak(tail) <= Math.min(-38,s.peakDb-15)) {
      return { start: point, end: prior.end, automatic: true, evidence: { ...s, method:'forward_voice',
        basis:'isolated_attack_decay', riseDb:+rise.toFixed(2), dropDb:+(s.peakDb-peak(tail)).toFixed(2),
        tailPeakDb:+peak(tail).toFixed(2), quietFrames:tail.length } };
    }
  }
  // End-anchored reply: require the previous source to fence this exact
  // inter-word gap, a separate short turn and a sustained, changing voice.
  // No original word or neighbouring turn may occupy any part of the slot.
  if (group.fencedReply && !group.repeated && units === 1 && reverse.length && right-point < .2 - EPS) {
    const s = stats(reverse);
    const active = reverse.filter(f => f.voiced);
    const onset = active.find(f => f.t >= left && f.t <= left + .06 + EPS);
    if (onset && s?.variable && s.voicedFrames >= .65*s.inspectedFrames && s.maxUnvoiced <= 3
      && s.tail >= 2 && active.at(-1).t + .03 >= point - .03 - EPS && point - onset.t >= .2 - EPS
      && reverse.every(f => f.db > -45)) {
      return { start:tick(onset.t), end:point, automatic:true, evidence:{ ...s, method:'reverse_voice',
        basis:'fenced_reply', previousEnd:left, nextStart:right, incomingSpaceEnd:point } };
    }
  }
  // Independent search on either side of the timestamp. Energy alone
  // cannot identify a word. Unanchored candidates require manual review.
  const options = [];
  for (const [method, frames] of [['forward_voice', forward],['reverse_voice', reverse]]) {
    for (const run of islands(frames)) {
      const distance = Math.min(Math.abs(run.start-point),Math.abs(run.end-point));
      if (distance > .15 + EPS || run.end - run.start > Math.min(3, units * .45 + .35)
        || run.end - run.start < Math.max(.2, units * .065) - EPS) continue;
      const block = frames.filter(f => f.t >= run.start - EPS && f.t + .03 <= run.end + EPS);
      const s = stats(block);
      if (!s?.variable || s.voicedFrames < block.length * .5 || s.maxUnvoiced > 9) continue;
      options.push({ start: run.start, end: run.end, automatic: false,
        evidence: { ...s, method, basis: 'voiced_island' } });
    }
  }
  return options.length === 1 ? options[0] : null;
}

function referenceMatch(clip, group, clips) {
  if (!group.controls?.length || clip.rate !== 8000) return null;
  const fetch = refs => refs.flatMap(r => {
    const data = clips.get(r.index);
    return data ? [{ ...data, start:r.start, end:r.end }] : [];
  });
  const {point,left,right} = group;
  const references = fetch(group.refs), alternatives = fetch(group.controls);
  if (references.length !== group.refs.length || alternatives.length !== group.controls.length) return null;
  return matchPointVoice({ ...clip, left, right, point, references, alternatives });
}

function validExport(before, after, indexes) {
  if (validateSubtitleSegments(after)) return false;
  const options = { includeSourceIndices:true };
  const base = buildSubtitleCues(before,options), cues = buildSubtitleCues(after,options);
  if (cues.length !== base.length + indexes.size) return false;
  let old = 0;
  for (const [i,c] of cues.entries()) {
    if (c.end <= c.start || (i && cues[i-1].end > c.start + EPS)) return false;
    const owners = c[SUBTITLE_SOURCE_INDICES], index = owners?.length === 1 && owners[0];
    if (indexes.has(index)) {
      if (short(c) || c.text.length > 28 || c.start !== after[index].start || c.end < after[index].end - EPS) return false;
      continue;
    }
    const b = base[old++];
    if (!b || b.start !== c.start || b.text !== c.text) return false;
    // Only the previous display hold may change. Its speech end is immutable.
    if (c.end !== b.end && (short(c) || index === false || c.end < before[index].end - EPS
      || !indexes.has(index+1) || c.end !== after[index+1].start
      || c.end - before[index].end > 1 + EPS
      || (!c.holdEndAtNextStart && Math.abs(c.end - before[index].end) > EPS))) return false;
  }
  return old === base.length;
}

export async function alignMissingPoints(previous, { buffer, originalname, signal, batch, sourceSegments = [] }) {
  const rows = previous.segments;
  if (batch || signal?.aborted || !rows.some(isScribeTimingMissing) || !sourceSegments.length || rows.length > 5000
    || rows.some((r,i) => r.speaker != null || !Number.isSafeInteger(r.scribeTurn) || r.end < r.start
      || (i && rows[i-1].end > r.start + EPS) || r.scribeTimingReview?.alignmentReason)) return previous;
  const started = performance.now();
  const bindings = sourceBindings(rows,sourceSegments);
  const { groups, ranges } = plan(rows,bindings);
  if (!groups.length) return previous;
  const clips = new Map();
  const {summary:audio} = await repairScribeAudio(rows, {
    buffer, originalname, signal, inspectionOnly:true, inspectionRanges:ranges,
    inspectWindow(index, pcm, rate, origin, metadata, channels) {
      if (channels.length > 2) return;
      clips.set(index, { channels, rate, origin });
    },
  });
  if (signal?.aborted || audio.reasons.audio_analysis_unavailable || !clips.size && ranges.size) return previous;
  const indexes = new Set(), proposals = new Map(), output = rows.slice(), checks = [];
  const review = (i,reason,estimate) => {
    const r = rows[i];
    const next = { ...r, scribeTimingReview: { ...r.scribeTimingReview, version:1, start:r.start,
      turn:r.scribeTurn, matchingText:r.text, alignmentReason:reason } };
    if (estimate && !r.scribeAudioCandidate) {
      next.scribeAudioCandidate = { version:3, start:estimate.start, end:estimate.end, turn:r.scribeTurn,
        sourceStart:r.start, sourceEnd:r.end, matchingText:r.text, evidence:{ ...estimate.evidence, automatic:false } };
    }
    output[i] = next;
  };
  for (const group of groups) {
    if (signal?.aborted) return previous;
    const i = group.indexes[0], row = rows[i], clip = clips.get(i), next = rows[i+1];
    const check = { index:i, size:group.indexes.length };
    checks.push(check);
    const stop = group.blocked || (!clip || performance.now() - started > 10000 ? 'analysis_limit' : null);
    if (stop) { group.indexes.forEach(j => review(j, stop)); continue; }
    const windowEnd = clip.origin + clip.channels[0].length / clip.rate;
    group.right = Math.min(group.right, windowEnd);
    const details = { windowStart:clip.origin, windowEnd, channels:clip.channels.length, sampleRate:clip.rate };
    if (group.indexes.length > 1) {
      const runs = alignPointGroup(clip,group,rows);
      group.indexes.forEach((j,k) => {
        const run = runs?.[k];
        if (run) Object.assign(run.evidence,details);
        review(j, run ? 'joint_review' : 'joint_ambiguous',run);
      });
      continue;
    }
    group.repeated = [rows[i-1],next].some(x => x && key(x.text) === key(row.text));
    group.nextWord = next && next.start === group.right && next.end > next.start && next.timingSource === 'word'
      && bindings[i+1] && safe(next) && !next.scribeTimingMissing;
    const prev = rows[i-1];
    group.fencedReply = group.nextWord && prev?.timingSource === 'word' && safe(prev)
      && prev.end === group.left && group.point - group.left >= .2 - EPS && group.point - group.left <= .5 + EPS
      && bindings[i-1]?.spaceEnd === group.point && prev.scribeTurn !== row.scribeTurn
      && next.scribeTurn !== row.scribeTurn && bindings[i-1].speaker === bindings[i+1].speaker
      && bindings[i-1].speaker !== bindings[i].speaker;
    const matched = referenceMatch(clip, group, clips);
    if (matched) Object.assign(check,{dtw:matched.reason, score:matched.score, references:matched.referenceCount});
    let estimate = direction(clip,group,row,bindings[i]);
    if (!estimate?.automatic && matched?.accepted && !short(matched) && !group.repeated && matched.start >= group.left && matched.end <= group.right
      && (Math.abs(matched.start-group.point) <= .04 || Math.abs(matched.end-group.point) <= .04)) {
      const frameStats = stats(observe(clip,matched.start,matched.end));
      if (frameStats?.variable && frameStats.voicedFrames >= frameStats.inspectedFrames*.6) {
        estimate = { start:tick(matched.start), end:ms(matched.end), automatic:false,
          evidence: { ...frameStats, method:'reference_dtw', basis:'reference_consensus',
            score:matched.score, references:matched.referenceCount, alternatives:matched.alternativeCount } };
      }
    }
    if (!estimate || short(estimate) || estimate.start + EPS < group.left || estimate.end > group.right + EPS
      || estimate.start + EPS < clip.origin || estimate.end > windowEnd + EPS
      || estimate.start < (row.audioStartFloor ?? 0)) {
      review(i, row.scribeAudioCandidate ? 'prior_review' : matched ? 'reference_ambiguous' : 'unclear_boundary');
      continue;
    }
    Object.assign(estimate.evidence, details);
    if (!estimate.automatic) {
      review(i,row.scribeAudioCandidate ? 'prior_review' : 'local_review',estimate);
      continue;
    }
    proposals.set(i,estimate);
  }
  // A backwards candidate can overlap a neighbouring point's forward one.
  // Remove both suggestions on conflict rather than depending on visit order.
  const conflicts = new Set();
  for (let i=1;i<rows.length;i++) {
    const a = output[i-1].scribeAudioCandidate, b = output[i].scribeAudioCandidate;
    if (a && b && a.end > b.start) {
      if (a.version === 3) conflicts.add(i-1);
      if (b.version === 3) conflicts.add(i);
    }
  }
  for (const i of conflicts) review(i,'competing_ranges');
  for (const [i,estimate] of proposals) {
    const r = rows[i];
    const { scribeTimingMissing, scribeTimingReview, scribeAudioCandidate, ...rest } = r;
    output[i] = { ...rest, start:estimate.start, end:estimate.end, timingSource:'speech_window',
      scribeRepair: { version:1, kind:'point-alignment', displayOnly:true, rows:[r],
        originalStart:r.start, originalEnd:r.end, evidence:{ ...estimate.evidence, automatic:true } } };
    indexes.add(i);
  }
  if (indexes.size && !validExport(rows,output,indexes)) {
    for (const i of indexes) review(i,'export_conflict');
    indexes.clear();
  }
  const pending = output.flatMap((r,i) => isScribeTimingMissing(r) ? [{resultIndex:i, start:r.start,
    sourceEnd:r.end, reason:r.scribeTimingReview?.alignmentReason ?? r.scribeTimingReview?.reason,
    ...(r.scribeAudioCandidate ? {candidateStart:r.scribeAudioCandidate.start,candidateEnd:r.scribeAudioCandidate.end} : {})}] : []);
  return {segments:output, summary:{ ...previous.summary, pointReviews:pending,
    displayed:(previous.summary.displayed ?? 0) + indexes.size, candidates:pending.filter(r=>r.candidateEnd!=null).length,
    alignment:{ groups:groups.length, displayed:indexes.size, pending:pending.length, checks,
      decodedBytes:audio.decodedBytes, windows:audio.windows, elapsedMs:Math.round(performance.now()-started) } }};
}
