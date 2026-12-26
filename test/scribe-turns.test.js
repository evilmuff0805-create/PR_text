import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeShortSegments, processTranscriptionSegments, refineEnglishSegmentsWithWordTimings,
  refineKoreanSegmentsWithWordTimings } from '../src/services/transcription-processing.js';
import { buildSubtitleCues, generateASS, generateSRT } from '../src/services/subtitle.js';

const timed = (text, start, end, scribeTurn) => {
  const tokens = text.split(' '), length = (end - start) / tokens.length;
  return { text, start, end, scribeTurn,
    sourceWords: tokens.map((word, index) => ({ word, start: start + index * length, end: start + (index + 1) * length })) };
};
const texts = cues => cues.map(cue => cue.text);

test('ordinary Scribe short responses never cross private turn boundaries', () => {
  const source = [{ start: 0, end: .2, text: '네', scribeTurn: 0 },
    { start: .2, end: 2, text: '계속 확인해 주세요', scribeTurn: 1 }];
  assert.deepEqual(mergeShortSegments(source), source);
  assert.equal(mergeShortSegments(source.map(cue => ({ ...cue, scribeTurn: 0 }))).length, 1);
  assert.equal(mergeShortSegments(source.map(({ scribeTurn, ...cue }) => cue)).length, 1);
});

test('Korean timed dependent tails preserve Scribe turns through correction and export', async () => {
  const source = [timed('서류를 확인하고', 0, 1, 0), timed('있어요', 1, 1.5, 1)];
  const before = structuredClone(source);
  assert.deepEqual(texts(refineKoreanSegmentsWithWordTimings(source)), texts(source));
  const result = await processTranscriptionSegments(source, 'ko', { correct: async text => text });
  assert.deepEqual(texts(result.segments), texts(source));
  assert.deepEqual(result.segments.map(cue => cue.scribeTurn), [0, 1]);
  assert.ok(result.segments.every(cue => cue.speaker === undefined));
  const restored = JSON.parse(JSON.stringify(result.segments));
  for (const options of [{}, { holdShortGaps: false }]) {
    assert.deepEqual(texts(buildSubtitleCues(restored, options)), texts(source));
    const srt = generateSRT(restored, null, options);
    assert.equal(srt.split('\n\n').length, 2);
    assert.ok(!srt.includes('서류를 확인하고 있어요'));
    assert.ok(!srt.includes('<font'));
    assert.equal(generateASS(restored, options).split('Dialogue: ').length - 1, 2);
  }
  assert.deepEqual(source, before);
});

test('final ordinary export never rejoins different turns with equal starts or missing words', () => {
  for (const secondStart of [0, 1, 1.2]) {
    const source = [{ start: 0, end: 1, text: '서류를 확인하고', scribeTurn: 0 },
      { start: secondStart, end: 2, text: '있어요', scribeTurn: 1 }];
    const cues = buildSubtitleCues(source, { holdShortGaps: false });
    assert.deepEqual(texts(cues), texts(source));
    assert.deepEqual(cues.map(cue => cue.scribeTurn), [0, 1]);
  }
});

test('English timed refinement retains private Scribe turns', async () => {
  const source = [timed('Yes', 0, .2, 0), timed('We can continue now', .2, 2, 1)];
  assert.deepEqual(refineEnglishSegmentsWithWordTimings(source).map(cue => cue.scribeTurn), [0, 1]);
  const result = await processTranscriptionSegments(source, 'en');
  assert.deepEqual(result.segments.map(cue => cue.scribeTurn), [0, 1]);
  assert.deepEqual(texts(buildSubtitleCues(result.segments)), texts(source));
});

test('long Scribe sources split internally while preserving turn ownership', async () => {
  const source = [timed('오늘 준비한 서류를 모두 함께 확인하고 다음 일정과 준비 사항을 차례대로 설명하고', 0, 5, 0),
    timed('있어요', 5, 6, 1)];
  const result = await processTranscriptionSegments(source, 'ko', { correct: async text => text });
  const cues = buildSubtitleCues(result.segments);
  assert.ok(cues.length > 2);
  assert.ok(cues.every(cue => cue.text.length <= 28));
  assert.ok(cues.slice(0, -1).every(cue => cue.scribeTurn === 0));
  assert.equal(cues.at(-1).scribeTurn, 1);
  assert.equal(cues.at(-1).text, '있어요');
});

test('compact editor rows keep every Scribe turn when timed output exceeds 5000 cues', () => {
  const source = [0, 1].map(scribeTurn => {
    const offset = scribeTurn * 1_300;
    const sourceWords = Array.from({ length: 2_501 }, (_, index) => ({
      word: '네', start: offset + index * .5, end: offset + index * .5 + .1,
    }));
    return { start: sourceWords[0].start, end: sourceWords.at(-1).end,
      text: sourceWords.map(word => word.word).join(' '), scribeTurn, sourceWords };
  });
  const rows = refineKoreanSegmentsWithWordTimings(source);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.scribeTurn), [0, 1]);
  const cues = buildSubtitleCues(JSON.parse(JSON.stringify(rows)), { holdShortGaps: false });
  assert.equal(cues.length, 5_002);
  assert.ok(cues.slice(0, 2_501).every(cue => cue.scribeTurn === 0));
  assert.ok(cues.slice(2_501).every(cue => cue.scribeTurn === 1));
});

test('local fixed correction plans retain private turn IDs after a guarded spelling correction', async () => {
  const source = [timed('무지를 천천히 확인했어요', 0, 2, 0), timed('네', 2, 2.2, 1)];
  const result = await processTranscriptionSegments(source, 'ko', {
    correct: async text => text.replace('무지를', '무늬를'),
  });
  assert.ok(result.segments[0].fixedCuePlan);
  assert.deepEqual(result.segments.map(cue => cue.scribeTurn), [0, 1]);
  const cues = buildSubtitleCues(JSON.parse(JSON.stringify(result.segments)));
  assert.deepEqual(cues.map(cue => cue.scribeTurn), [0, 1]);
  assert.deepEqual(texts(cues), ['무늬를 천천히 확인했어요', '네']);
});

test('ordinary single display hold remains one second and batch and diarization remain excluded', () => {
  const ordinary = [{ start: 0, end: .2, text: '네', scribeTurn: 0 },
    { start: 1, end: 2, text: '다음 말씀입니다', scribeTurn: 1 }];
  assert.equal(buildSubtitleCues(ordinary)[0].end, 1);
  assert.equal(buildSubtitleCues(ordinary, { holdShortGaps: false })[0].end, .2);
  assert.equal(buildSubtitleCues(ordinary.map((cue, speaker) => ({ ...cue, speaker })))[0].end, .2);
  // A longer gap gets only the Scribe reading allowance, never a full hold.
  assert.equal(buildSubtitleCues([{ ...ordinary[0] }, { ...ordinary[1], start: 1.201 }])[0].end, .4);
  assert.equal(buildSubtitleCues([{ ...ordinary[0], scribeTurn: undefined }, { ...ordinary[1], start: 1.201 }])[0].end, .2);
});
