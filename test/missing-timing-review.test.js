import assert from 'node:assert/strict';
import test from 'node:test';
import {
  confirmSubtitleTiming, getSubtitleTimingCandidate, getSubtitleTimingReviewGroup, isScribeTimingMissing,
  nudgeSubtitleTimeInput, restoreSubtitleTiming, scribeTimingReason, subtitleEditSignature, validateSubtitleTimingBatch,
} from '../client/src/utils/subtitle-review.js';
import { cacheSavedResult, lastResultKey, readResultDraft, resultSnapshotSignature, writeResultDraft } from '../client/src/utils/result-drafts.js';
import { buildLocalWaveform, getLocalWaveformWindow } from '../client/src/utils/local-waveform.js';

const point = (start = 1, text = '합성 대사', turn = 1) => ({ start, end: start, text, scribeTurn: turn, scribeTimingMissing: true });
const store = () => { const values = new Map(); return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value) }; };
const localCandidate = () => ({ ...point(), scribeAudioCandidate: { version: 2, start: 1, end: 2.1, sourceEnd: 1, matchingText: '합성 대사', reason: 'point_waveform_review',
  evidence: { method: 'adaptive_point_voicing', automatic: false, sampleRate: 16000, channels: 2, selectedChannel: 1, windowStart: .8, windowEnd: 4,
    hangulCharacters: 4, voicedFrames: 42, inspectedFrames: 150, endpoint: 'last_voiced_frame_centre', endpointOffsetSeconds: 1.1, followingQuietFrames: 10, ownership: 'unique_source_words' } } });

test('a batch validates same-start points and neighboring boundaries on the final timeline atomically', () => {
  const segments = [{ start: 0, end: 1, text: '앞 대사' }, point(), point(1, '동시점 대사', 2), { start: 1.4, end: 2, text: '뒤 대사' }];
  const original = structuredClone(segments);
  const entries = [{ index: 1, base: segments[1], start: 1, end: 1.2 }, { index: 2, base: segments[2], start: 1.2, end: 1.5 }, { index: 3, base: segments[3], start: 1.5, end: 2 }];
  assert.equal(validateSubtitleTimingBatch(segments, entries).error, null);
  assert.match(validateSubtitleTimingBatch(segments, entries.slice(0, 2)).error, /침범/);
  assert.match(validateSubtitleTimingBatch(segments, [{ ...entries[0], end: 1.7 }, ...entries.slice(1)]).error, /침범/);
  assert.match(validateSubtitleTimingBatch(segments, [{ ...entries[0], base: { ...segments[1] } }]).error, /바뀌었/);
  assert.match(validateSubtitleTimingBatch(segments, [entries[0], entries[0]]).error, /바뀌었/);
  assert.match(validateSubtitleTimingBatch(segments, entries, { durationSeconds: 1.8 }).error, /재생 길이/);
  assert.deepEqual(getSubtitleTimingReviewGroup(segments, 1), [0, 1, 2, 3]);
  assert.deepEqual(segments, original);
});

test('v2 waveform proposals remain unconfirmed, bounded to three seconds and bound to exact source/evidence', () => {
  const segment = localCandidate(), candidate = getSubtitleTimingCandidate(segment);
  assert.equal(candidate.local, true); assert.equal(candidate.version, 2); assert.equal(candidate.status, 'unverified');
  assert.equal(candidate.end, 2.1); assert.equal(isScribeTimingMissing(segment), true);
  for (const change of [{ text: '다른 대사' }, { start: 1.1 }, { end: 1.1 }, { timingSource: 'manual' }]) assert.equal(getSubtitleTimingCandidate({ ...segment, ...change }), undefined);
  for (const change of [{ end: 4.001 }, { start: .99 }, { sourceEnd: 1.1 }, { reason: 'other' }, { matchingText: '다른 대사' }, { evidence: { ...segment.scribeAudioCandidate.evidence, automatic: true } },
    { evidence: { ...segment.scribeAudioCandidate.evidence, endpointOffsetSeconds: 1.101 } }, { evidence: { ...segment.scribeAudioCandidate.evidence, selectedChannel: 2 } }]) {
    assert.equal(getSubtitleTimingCandidate({ ...segment, scribeAudioCandidate: { ...segment.scribeAudioCandidate, ...change } }), undefined);
  }
  const v1 = { ...point(), scribeAudioCandidate: { version: 1, start: 1, end: 1.3, sourceEnd: 1, matchingText: '합성 대사' } };
  assert.equal(getSubtitleTimingCandidate(v1).end, 1.3);
  assert.equal(getSubtitleTimingCandidate({ ...v1, scribeAudioCandidate: { ...v1.scribeAudioCandidate, end: 1.451 } }), undefined);
  const withReason = { ...segment, scribeTimingReview: { version: 1, reason: 'renewed_or_multiple_voice_islands', start: 1, turn: 1, matchingText: segment.text } };
  assert.match(scribeTimingReason(withReason), /여러 발화/);
  assert.equal(scribeTimingReason({ ...withReason, text: '현재 편집' }), '');
});

test('29.97fps nudges adjust only an entered boundary and malformed inputs remain untouched', () => {
  assert.equal(nudgeSubtitleTimeInput('1.000', 1), '1.033');
  assert.equal(nudgeSubtitleTimeInput('1.000', 30), '2.001');
  assert.equal(nudgeSubtitleTimeInput('0.000', -1), '0.000');
  assert.equal(nudgeSubtitleTimeInput('00:00:01.000', -1), '0.967');
  assert.equal(nudgeSubtitleTimeInput('직접 확인', 1), '직접 확인');
});

test('restoring bound original points and ordinary ranges survives owned drafts and acknowledged cache reloads', () => {
  const source = [point(), { start: 2, end: 3, text: '다음 대사' }];
  const confirmed = [confirmSubtitleTiming(source[0], 1.1, 1.7), confirmSubtitleTiming(source[1], 2.1, 2.9)];
  const restored = confirmed.map(restoreSubtitleTiming);
  assert.equal(isScribeTimingMissing(restored[0]), true);
  assert.deepEqual(restored.map(row => [row.start, row.end]), [[1, 1], [2, 3]]);
  assert.equal(restored[0].subtitleReview.timingConfirmation, undefined);
  assert.equal(validateSubtitleTimingBatch(confirmed, restored.map((row, index) => ({ index, start: row.start, end: row.end })), { restore: true }).error, null);
  assert.ok(validateSubtitleTimingBatch(confirmed, [{ index: 0, start: 1.2, end: 1.2 }], { restore: true }).error);
  const storage = store();
  writeResultDraft(storage, 'owner', 101, { segments: restored, baseSignature: subtitleEditSignature(confirmed) });
  assert.deepEqual(readResultDraft(storage, 'owner', 101, confirmed).segments.map(row => [row.start, row.end]), [[1, 1], [2, 3]]);
  assert.equal(readResultDraft(storage, 'other', 101, confirmed), null);
  const record = { ownerId: 'owner', transcriptionLogId: 101, segments: confirmed };
  storage.setItem(lastResultKey('owner'), JSON.stringify(record));
  assert.ok(cacheSavedResult(storage, 'owner', 101, record, restored, resultSnapshotSignature(record)));
  const wrong = [{ ...restored[0], start: .5, end: .5 }, restored[1]];
  writeResultDraft(storage, 'owner', 101, { segments: wrong, baseSignature: subtitleEditSignature(confirmed) });
  assert.equal(readResultDraft(storage, 'owner', 101, confirmed), null);
  const occupied = [{ ...confirmed[0] }, { ...confirmed[1], start: .9, end: 2.9 }];
  assert.match(validateSubtitleTimingBatch(occupied, [{ index: 0, start: 1, end: 1 }], { restore: true }).error, /충돌/);
});

test('local waveform shows peaks from every channel and retains isolated samples without allocating subtitle timing', () => {
  const first = new Float32Array(1000), second = new Float32Array(1000); first[10] = .25; second[510] = -.8;
  const waveform = buildLocalWaveform({ duration: 10, length: 1000, numberOfChannels: 2, getChannelData: channel => [first, second][channel] }, 100);
  const samples = getLocalWaveformWindow(waveform, 4, 7, 10);
  assert.equal(samples.length, 10);
  assert.ok(samples.some(sample => Math.abs(sample.peak - .8) < 1e-6));
  assert.ok(samples.every(sample => sample.time >= 4 && sample.time <= 7));
  assert.deepEqual(getLocalWaveformWindow(null, 4, 7), []);
  assert.throws(() => buildLocalWaveform({ duration: 3601, length: 1000, numberOfChannels: 1 }), /한도/);
});
