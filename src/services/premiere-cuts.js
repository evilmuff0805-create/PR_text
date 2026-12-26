// The browser sends only a frame map. Never treat an XML filename, source
// timecode, or drop-frame label as an offset into the uploaded audio.
const MAX_ENTRIES = 20_000;
const FIELDS = ['timebase', 'ntsc', 'durationFrames', 'cuts', 'protectedRanges'];
const EPS = 1e-9;
const secondsPerFrame = ({ timebase, ntsc }) => (ntsc ? 1001 : 1000) / (1000 * timebase);

export function validatePremiereCuts(plan, durationSeconds) {
  const invalid = '편집점 정보가 올바르지 않습니다. 프리미어 XML을 다시 선택해 주세요.';
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)
    || Object.keys(plan).some(key => !FIELDS.includes(key))) return invalid;
  const { timebase, ntsc, durationFrames, cuts, protectedRanges } = plan;
  if (typeof ntsc !== 'boolean' || ![24, 25, 30, 48, 50, 60, 100, 120].includes(timebase)
    || (ntsc && timebase % 25 === 0)
    || !Number.isSafeInteger(durationFrames) || durationFrames <= 0
    || !Array.isArray(cuts) || !cuts.length || cuts.length > MAX_ENTRIES
    || !Array.isArray(protectedRanges) || protectedRanges.length > MAX_ENTRIES) return invalid;
  const duration = durationFrames * secondsPerFrame(plan);
  if (duration > 86400) return invalid;
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0 || Math.abs(durationSeconds - duration) > .25 + EPS) {
    return '오디오와 XML 길이를 확인할 수 없거나 다릅니다. 같은 시퀀스 전체를 내보내 주세요.';
  }
  let previous = 0;
  for (const frame of cuts) {
    if (!Number.isSafeInteger(frame) || frame <= previous || frame >= durationFrames) return invalid;
    previous = frame;
  }
  previous = 0;
  for (const range of protectedRanges) {
    if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isSafeInteger)
      || range[0] < previous || range[1] <= range[0] || range[1] > durationFrames) return invalid;
    previous = range[1];
  }
  return null;
}

function firstMatching(items, matches) {
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (matches(items[mid])) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}

// Run after all normal display grouping. Only remove the extra hold on a
// single word-timed row. No effect on source segments or later downloads.
export function trimPremiereHolds(cues, segments, ownerKey, plan, startTick) {
  const { cuts, protectedRanges } = plan;
  const frame = secondsPerFrame(plan);
  let adjusted = 0;
  const result = cues.map(cue => {
    const owners = cue[ownerKey];
    if (!cue.holdEndAtNextStart || owners?.length !== 1) return cue;
    const row = segments[owners[0]];
    if (!row || row.timingSource !== 'word' || row.start !== cue.start || row.end <= row.start
      || row.end >= cue.end || cue.end - row.end > 1 + EPS
      || row.scribeTimingMissing || row.scribeRepair || row.scribeAudioCandidate || row.fixedCuePlan || row.wordAlignedCues
      || row.subtitleReview?.timingConfirmation || row.subtitleReview?.timingCandidate
      || row.subtitleReview?.localStart || row.subtitleReview?.localExclusion) return cue;

    const i = firstMatching(cuts, cut => cut * frame > cue.start + EPS);
    if (i === cuts.length) return cue;
    const end = cuts[i] * frame;
    if (end < row.end + 2 * frame - EPS || end > cue.end - frame + EPS
      || end < cue.start + .5 - EPS || (i + 1 < cuts.length && cuts[i + 1] * frame < cue.end - EPS)) return cue;
    const j = firstMatching(protectedRanges, range => range[1] * frame >= cue.start - EPS);
    if (j < protectedRanges.length && protectedRanges[j][0] * frame <= cue.end + EPS) return cue;

    // Round the absolute boundary once. A held end would otherwise be rounded
    // upward like the next start. Preserve the 500 ms floor after SRT rounding.
    const endMs = Math.round(cuts[i] * (plan.ntsc ? 1001 : 1000) / plan.timebase);
    if (endMs - startTick(cue.start, 1000) < 500) return cue;
    adjusted++;
    return { ...cue, end: endMs / 1000, holdEndAtNextStart: false };
  });
  return { cues: result, adjusted };
}
