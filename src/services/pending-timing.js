// Shared by saved logs, the editor and the archive. Older ordinary records
// have only a turn number, while diarized rows have an explicit marker.
export function hasScribeTimingMarker(row) {
  return row?.scribeTimingMissing === true ||
    ((row?.speaker == null || row.speaker === '') && Number.isSafeInteger(row?.scribeTurn) && row.scribeTurn >= 0);
}

export function isScribeTimingMissing(row) {
  return hasScribeTimingMarker(row) && Number.isFinite(row.start) && row.start >= 0 &&
    row.start === row.end && typeof row.text === 'string' && row.text.trim().length > 0;
}

export function pendingTimingCount(segments) {
  return segments.reduce((n, row) => n + Number(isScribeTimingMissing(row)), 0);
}
