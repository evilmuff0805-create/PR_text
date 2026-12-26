import assert from 'node:assert/strict';
import test from 'node:test';
import { parseScribeResponse } from '../src/services/scribe-segments.js';

function response(tokens, language = 'kor') {
  const words = tokens.flatMap((token, index) => [
    ...(index ? [{ type: 'spacing', text: ' ', start: token.start, end: token.start }] : []),
    { type: 'word', speaker_id: 'first', ...token },
  ]);
  return { language_code: language, text: words.map((word) => word.text).join(''), words };
}

test('ordinary Korean preserves wording, punctuation, timings, and speaker turn sources without speaker fields', () => {
  const input = response([
    { text: '네,', start: 0, end: 0.1 },
    { text: '네.', start: 0.15, end: 0.25 },
    { text: '맞아요.', start: 0.25, end: 0.6, speaker_id: 'other' },
    { text: '계속해요.', start: 0.6, end: 1, speaker_id: 'first' },
  ]);
  const before = structuredClone(input);
  const result = parseScribeResponse(input);
  assert.equal(result.text, input.text);
  assert.equal(result.language, 'ko');
  assert.deepEqual(result.segments.map((segment) => segment.text), ['네, 네.', '맞아요.', '계속해요.']);
  assert.deepEqual(result.segments.map((segment) => segment.scribeTurn), [0, 1, 2]);
  assert.ok(result.segments.every((segment) => !Object.hasOwn(segment, 'speaker')));
  assert.deepEqual(result.segments[0].sourceWords, [
    { word: '네,', start: 0, end: 0.1 }, { word: '네.', start: 0.15, end: 0.25 },
  ]);
  assert.deepEqual(input, before);
});

test('micro pauses are internal word timings and sentence/long-pause boundaries remain separate in diarization', () => {
  const result = parseScribeResponse(response([
    { text: 'Hello,', start: 10, end: 10.2 },
    { text: 'there.', start: 10.21, end: 10.7 },
    { text: 'Yes.', start: 10.71, end: 11 },
    { text: 'And', start: 11.31, end: 11.5 },
    { text: 'more', start: 12, end: 12.4 },
  ], 'eng'), { diarize: true });
  assert.equal(result.language, 'en');
  assert.deepEqual(result.segments.map(({ start, end, text, speaker }) => ({ start, end, text, speaker })), [
    { start: 10, end: 10.7, text: 'Hello, there.', speaker: 0 },
    { start: 10.71, end: 11, text: 'Yes.', speaker: 0 },
    { start: 11.31, end: 11.5, text: 'And', speaker: 0 },
    { start: 12, end: 12.4, text: 'more', speaker: 0 },
  ]);
});

test('zero-length words, overlaps, backchannels, and repeats survive unchanged', () => {
  const tokens = [
    { text: '음', start: 0, end: 0 },
    { text: '음', start: 0.1, end: 0.4 },
    { text: '네', start: 0.2, end: 0.3, speaker_id: 'other' },
    { text: '계속', start: 0.3, end: 0.8, speaker_id: 'first' },
    { text: '진행', start: 0.7, end: 1, speaker_id: 'first' },
  ];
  const result = parseScribeResponse(response(tokens), { diarize: true });
  assert.deepEqual(result.segments.flatMap((segment) => segment.sourceWords),
    tokens.map(({ text: word, start, end }) => ({ word, start, end })));
  assert.deepEqual(result.segments.map((segment) => segment.speaker), [0, 1, 0, 0]);
});

test('point-only sources attach only to a containing adjacent positive source in the same turn without extending time', () => {
  for (const diarize of [false, true]) {
    const result = parseScribeResponse(response([
      { text: '네.', start: 0, end: 0.5 },
      { text: '네.', start: 0.5, end: 0.5 },
      { text: '네.', start: 1, end: 1 },
      { text: '맞아요.', start: 1, end: 2 },
      { text: '응.', start: 2, end: 2, speaker_id: 'other' },
      { text: '계속.', start: 2, end: 3, speaker_id: 'first' },
      { text: '응.', start: 3.1, end: 3.1, speaker_id: 'first' },
    ]), { diarize });
    assert.deepEqual(result.segments.map(({ start, end, text }) => ({ start, end, text })), [
      { start: 0, end: 0.5, text: '네. 네.' },
      { start: 1, end: 2, text: '네. 맞아요.' },
      { start: 2, end: 2, text: '응.' },
      { start: 2, end: 3, text: '계속.' },
      { start: 3.1, end: 3.1, text: '응.' },
    ]);
    assert.equal(result.segments.flatMap((segment) => segment.sourceWords).length, 7);
    assert.deepEqual(result.segments.map((segment) => segment.scribeTimingMissing ?? false),
      [false, false, true, false, true]);
  }
});

test('long utterances split at real word edges, retaining every exact word time', () => {
  const tokens = Array.from({ length: 20 }, (_, i) => ({ text: `단어${i}`, start: i, end: i + 0.8 }));
  const result = parseScribeResponse(response(tokens), { diarize: true, durationSeconds: 20 });
  assert.ok(result.segments.length > 1);
  assert.ok(result.segments.every((segment) => segment.text.length <= 28));
  assert.deepEqual(result.segments.flatMap((segment) => segment.sourceWords),
    tokens.map(({ text: word, start, end }) => ({ word, start, end })));
  for (const segment of result.segments) {
    assert.equal(segment.start, segment.sourceWords[0].start);
    assert.equal(segment.end, segment.sourceWords.at(-1).end);
  }
});

test('automatic language uses provider detection; empty speech is explicit and safe', () => {
  assert.equal(parseScribeResponse(response([{ text: 'hello', start: 0, end: 1 }], 'eng'), { language: 'auto' }).language, 'en');
  assert.deepEqual(parseScribeResponse({ text: '', words: [], language_code: 'kor', audio_duration_secs: 1 }),
    { text: '', language: 'ko', segments: [] });
});

test('adjacent punctuation stays attached and English abbreviations retain their following word', () => {
  const words = [
    { type: 'word', text: 'Dr.', start: 0, end: 0.1, speaker_id: 'a' },
    { type: 'spacing', text: ' ', start: 0.1, end: 0.2 },
    { type: 'word', text: 'Lee', start: 0.2, end: 0.3, speaker_id: 'a' },
    { type: 'word', text: ',', start: 0.3, end: 0.3, speaker_id: 'a' },
    { type: 'spacing', text: '\n', start: 0.3, end: 0.4 },
    { type: 'word', text: '3.14', start: 0.4, end: 0.8, speaker_id: 'a' },
  ];
  const result = parseScribeResponse({ text: 'Dr. Lee,\n3.14', words, language_code: 'eng' });
  assert.equal(result.text, 'Dr. Lee,\n3.14');
  assert.deepEqual(result.segments.map((segment) => segment.text), ['Dr. Lee, 3.14']);
  assert.deepEqual(result.segments[0].sourceWords.map((word) => word.word), ['Dr.', 'Lee', ',', '3.14']);
});

test('the ordinary 0.3s boundary is stable at large offsets and missing language falls back to the request', () => {
  for (const [gap, rows] of [[0.299, 1], [0.3, 1], [0.301, 2]]) {
    const input = response([{ text: '앞', start: 180, end: 181 }, { text: '뒤', start: 181 + gap, end: 182 }]);
    delete input.language_code;
    const result = parseScribeResponse(input, { language: 'korean' });
    assert.equal(result.language, 'ko');
    assert.equal(result.segments.length, rows);
  }
});

test('opaque speaker labels map by first appearance with a strict 20-speaker limit', () => {
  const tokens = Array.from({ length: 20 }, (_, i) => ({ text: '말', start: i, end: i + 0.5, speaker_id: `id-${100 - i}` }));
  assert.deepEqual(parseScribeResponse(response(tokens), { diarize: true }).segments.map((segment) => segment.speaker),
    Array.from({ length: 20 }, (_, i) => i));
  assert.throws(() => parseScribeResponse(response([...tokens, { text: '말', start: 20, end: 21, speaker_id: 'extra' }]), { diarize: true }),
    { code: 'INVALID_RESPONSE' });
});

test('malformed and truncated responses fail closed without disclosing transcript or provider payload', () => {
  const good = response([{ text: 'synthetic-private-marker', start: 0, end: 1 }]);
  const bad = [null, {}, { ...good, text: 'different' }, { ...good, words: [] },
    ...[null, NaN, Infinity, -1, '0'].map((start) => ({ ...good, words: [{ ...good.words[0], start }] })),
    { ...good, words: [{ ...good.words[0], end: -1 }] },
    { ...good, words: [{ ...good.words[0], type: 'audio_event' }] },
    { ...good, language_code: {} },
  ];
  for (const input of bad) assert.throws(() => parseScribeResponse(input), (error) => {
    assert.equal(error.code, 'INVALID_RESPONSE');
    assert.ok(!error.message.includes('synthetic-private-marker'));
    assert.equal(Object.hasOwn(error, 'response'), false);
    return true;
  });
  assert.doesNotThrow(() => parseScribeResponse(good, { durationSeconds: 0.9 }));
  assert.throws(() => parseScribeResponse({ ...good, words: [{ ...good.words[0], speaker_id: null }] }, { diarize: true }),
    { code: 'INVALID_RESPONSE' });
});

test('rounded local duration has a 1s timestamp allowance and provider duration disagreement is bounded to 2s', () => {
  const good = response([{ text: '문장.', start: 1, end: 3 }]);
  assert.doesNotThrow(() => parseScribeResponse(good, { durationSeconds: 2 }));
  assert.throws(() => parseScribeResponse(good, { durationSeconds: 1.99 }), { code: 'INVALID_RESPONSE' });
  assert.doesNotThrow(() => parseScribeResponse({ ...good, audio_duration_secs: 4 }, { durationSeconds: 2 }));
  assert.throws(() => parseScribeResponse({ ...good, audio_duration_secs: 4.01 }, { durationSeconds: 2 }), { code: 'INVALID_RESPONSE' });
  assert.throws(() => parseScribeResponse({ ...good, audio_duration_secs: 1 }, { durationSeconds: 3.01 }), { code: 'INVALID_RESPONSE' });
  assert.throws(() => parseScribeResponse({ ...good, audio_duration_secs: 2.99 }), { code: 'INVALID_RESPONSE' });
});

test('remaining point-only lexical speech is marked for review while punctuation stays intact without a speech flag', () => {
  for (const diarize of [false, true]) {
    const result = parseScribeResponse(response([
      { text: '네.', start: 0, end: 0 }, { text: '...', start: 2, end: 2 },
    ]), { diarize });
    assert.equal(result.segments[0].scribeTimingMissing, true);
    assert.equal(Object.hasOwn(result.segments[1], 'scribeTimingMissing'), false);
    assert.deepEqual(result.segments.map((segment) => segment.text), ['네.', '...']);
  }
});

test('more than 5000 independent utterances are rejected rather than truncated', () => {
  const tokens = Array.from({ length: 5001 }, (_, i) => ({ text: '말.', start: i, end: i + 0.1 }));
  assert.throws(() => parseScribeResponse(response(tokens)), { code: 'INVALID_RESPONSE' });
});
