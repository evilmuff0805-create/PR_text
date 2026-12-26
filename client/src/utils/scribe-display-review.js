import { buildSubtitleCues, SUBTITLE_SOURCE_INDICES } from '../../../src/services/subtitle.js';

// Use the exporter's exact cue boundaries. E.g., a 100 ms editor row may
// already be held until the next line and need no intervention.
export function scribeDisplayReview(segments, hold = true) {
  if (!hold || !segments.some(row => row.scribeDisplayGroup || row.scribeDisplayEnd || row.scribePointPriority)
    || segments.some(row => row.speaker != null)) return [];
  let cues;
  try {
    cues = buildSubtitleCues(segments, { includeSourceIndices: true });
  } catch { return []; } // The download path reports conflicting manual exclusions.
  const groups = [], urgent = [];
  for (const cue of cues) {
    const [index, second] = cue[SUBTITLE_SOURCE_INDICES] ?? [];
    const row = segments[index];
    if (!row) continue;
    const ms = Math.round((cue.end - cue.start) * 1000);
    const item = { index, row, ms, text: cue.text, start: cue.start, end: cue.end };
    if (second === index + 1 && row.scribeDisplayGroup?.side === 'left') {
      groups.push({ ...item, kind: 'pair', second, lead: Math.round(1000 * (segments[second].start - row.start)) });
    } else if (row.scribeDisplayEnd?.end === cue.end && cue.end > row.end && !row.scribeKeepSeparate) {
      groups.push({ ...item, kind: 'tail' });
    } else if (row.scribeKeepSeparate === true && (row.scribeDisplayGroup?.side === 'left' || row.scribeDisplayEnd)) {
      groups.push({ ...item, kind: 'disabled' });
    } else if (ms < 200 || (ms < 500 && cue.text.replace(/[^\p{L}\p{N}]/gu, '').length >= 4)) {
      urgent.push({ ...item, kind: 'short' });
    }
  }
  return [...urgent, ...groups];
}
