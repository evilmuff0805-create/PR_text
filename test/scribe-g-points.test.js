import assert from 'node:assert/strict';
import test from 'node:test';
import { prioritizeScribePoints } from '../src/services/scribe-g-points.js';

const point = (text, start = 1, turn = 2) => ({ text, start, end: start,
  scribeTurn: turn, scribeTimingMissing: true });
const source = row => ({ ...row,
  sourceWords: row.text.split(/\s+/u).map(word => ({ word, start: row.start, end: row.end })) });
const timed = { start: 1.2, end: 2, text: '우리는 함께 가요.', scribeTurn: 2, timingSource: 'word' };

test('sentences, short nouns and negations precede interjections and their repetitions', () => {
  const phrases = ['오늘 함께 가요.', '그늘', '예우', '음악', '응원', '아이', '아니', '맞아요'];
  const reactions = ['음.', '네.', '예.', '응.', '아유.', '아이고.'];
  const repeats = ['네 네.', '네, 예, 응.', '음음음.', '아하아하.', '하하하.'];
  const rows = [...phrases, ...reactions, ...repeats].map(text => point(text));
  const result = prioritizeScribePoints(rows, rows.map(source));
  assert.equal(result.summary.phrase, phrases.length);
  assert.equal(result.summary.short, reactions.length + repeats.length);
  assert.equal(result.summary.repeated, repeats.length);
  assert.deepEqual(result.segments.map(row => row.scribePointPriority.priority),
    [...phrases.map(() => 'phrase'), ...reactions.map(() => 'short'), ...repeats.map(() => 'short')]);
  assert.deepEqual(result.segments.slice(-repeats.length).map(row => row.scribePointPriority.kind),
    repeats.map(() => 'reaction-repeat'));
});

test('review priority never fills the space to the next word or merges another speaker', () => {
  const rows = [point('내일 다시 확인해요.'), timed,
    { ...point('네.', 2.5, 3), speaker: 1 },
    { ...timed, text: '다른 사람이 말해요.', start: 3, end: 4, speaker: 0, scribeTurn: 4 }];
  const sources = rows.map(source);
  const before = structuredClone(rows), sourceBefore = structuredClone(sources);
  const result = prioritizeScribePoints(rows, sources);
  assert.deepEqual(rows, before);
  assert.deepEqual(sources, sourceBefore);
  assert.equal(result.segments.length, rows.length);
  assert.deepEqual(result.segments.map(({ start, end, text, scribeTurn, speaker }) =>
    ({ start, end, text, scribeTurn, speaker })), rows.map(({ start, end, text, scribeTurn, speaker }) =>
    ({ start, end, text, scribeTurn, speaker })));
  assert.equal(result.segments[1], rows[1]);
  assert.equal(result.segments[3], rows[3]);
  assert.equal(result.summary.recovered, 0);
  assert.equal(result.summary.remaining, 2);
  assert.equal(result.summary.sourceBound, 2);
  assert.ok(result.segments.filter(row => row.start === row.end)
    .every(row => row.scribePointPriority.reason === 'source_point_has_no_duration'));
});

test('source binding rejects duplicate, changed, different-turn and malformed original words', () => {
  const row = point('내일 만나요.');
  const original = source(row);
  for (const [sources, reason] of [
    [[], 'source_mismatch'],
    [[original, structuredClone(original)], 'source_ambiguous'],
    [[{ ...original, scribeTurn: 99 }], 'source_mismatch'],
    [[{ ...original, text: '내일 만나요!' }], 'source_mismatch'],
    [[{ ...original, sourceWords: [] }], 'source_words_unverified'],
    [[{ ...original, sourceWords: [{ word: row.text, start: 1, end: 1.4 }] }], 'source_words_unverified'],
    [[{ ...original, sourceWords: [{ word: '다른 말', start: 1, end: 1 }] }], 'source_words_unverified'],
    [[{ ...original, sourceWords: [{ word: row.text, start: NaN, end: 1 }] }], 'source_words_unverified'],
  ]) {
    const result = prioritizeScribePoints([row], sources);
    assert.equal(result.segments[0].scribePointPriority.reason, reason);
    assert.equal(result.segments[0].start, 1);
    assert.equal(result.segments[0].end, 1);
    assert.equal(result.summary.sourceBound, 0);
    assert.equal(result.summary.recovered, 0);
  }
});

test('an adjacent timed copy of the same phrase is never reused to time the point', () => {
  const row = point('함께 가요.');
  const next = { ...row, end: 1.8, timingSource: 'word', scribeTimingMissing: undefined };
  const result = prioritizeScribePoints([row, next], [source(row), source(next)]);
  assert.equal(result.segments[0].end, row.start);
  assert.equal(result.segments[1], next);
  assert.equal(result.summary.recovered, 0);
  assert.equal(result.segments[0].scribePointPriority.reason, 'source_point_has_no_duration');
});

test('NFC analysis preserves exact original characters and binds review metadata to the current row', () => {
  const row = point('음.');
  const result = prioritizeScribePoints([row], [source({ ...row, text: '음.' })]);
  const review = result.segments[0].scribePointPriority;
  assert.deepEqual(review, { version: 1, priority: 'short', kind: 'reaction', characters: 1, tokens: 1,
    reason: 'source_point_has_no_duration', matchingText: row.text, start: 1, sourceEnd: 1, turn: 2 });
  assert.equal(result.segments[0].text, row.text);
  const edited = { ...result.segments[0], text: '그늘' };
  const refreshed = prioritizeScribePoints([edited], [source(row)]).segments[0];
  assert.equal(refreshed.scribePointPriority.priority, 'phrase');
  assert.equal(refreshed.scribePointPriority.matchingText, '그늘');
  assert.equal(refreshed.scribePointPriority.reason, 'source_mismatch');
});

test('repeated finalization is deterministic, and ordinary unmarked points are not labelled', () => {
  const row = point('오늘은 여기까지예요.');
  const unmarked = { start: 3, end: 3, text: '원래 결과' };
  const input = [row, timed, unmarked];
  const sources = [source(row), source(timed)];
  const once = prioritizeScribePoints(input, sources);
  const twice = prioritizeScribePoints(once.segments, sources);
  assert.deepEqual(twice, once);
  assert.equal(twice.segments[0], once.segments[0]);
  assert.equal(twice.segments[1], timed);
  assert.equal(twice.segments[2], unmarked);
  assert.deepEqual(prioritizeScribePoints(null, undefined).segments, []);
});
