import test from 'node:test';
import assert from 'node:assert/strict';
import { requestScribe, transcribeScribe, scribeEnabled } from '../src/services/scribe.js';
import { retainManualSubtitleRange } from '../src/services/subtitle-review.js';
import { generateSRT } from '../src/services/subtitle.js';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY = 'mock';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'mock';
process.env.OPENAI_API_KEY = 'mock';
process.env.ELEVENLABS_API_KEY = 'mock';
const args = [Buffer.from('local'), 'private.mp3', 'ko'];
const timedArgs = [...args, { durationSeconds: 60 }];
const { createTranscriptionOperationFailureTimingLog } = await import('../src/services/transcription-operations.js');

test('Scribe selection fails closed and missing credentials make no requests', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail());
  t.after(() => {
    delete process.env.TRANSCRIPTION_PROVIDER;
    process.env.ELEVENLABS_API_KEY = 'mock';
  });
  process.env.TRANSCRIPTION_PROVIDER = 'typo';
  assert.throws(scribeEnabled, { code: 'CONFIGURATION' });
  delete process.env.TRANSCRIPTION_PROVIDER;
  assert.equal(scribeEnabled(), false);
  delete process.env.ELEVENLABS_API_KEY;
  assert.equal(scribeEnabled(), false);
  process.env.ELEVENLABS_API_KEY = 'mock';
  process.env.TRANSCRIPTION_PROVIDER = 'openai';
  assert.equal(scribeEnabled(), false);
  process.env.TRANSCRIPTION_PROVIDER = 'scribe_v3';
  process.env.ELEVENLABS_API_KEY = '  ';
  assert.throws(scribeEnabled, { code: 'CONFIGURATION' });
  await assert.rejects(requestScribe(...timedArgs), { code: 'CONFIGURATION' });
  process.env.ELEVENLABS_API_KEY = 'mock';
  assert.equal(scribeEnabled(), true);
  await assert.rejects(requestScribe(...args, { signal: AbortSignal.abort() }), { code: 'ABORTED' });
  assert.equal(fetch.mock.callCount(), 0);
});

test('Scribe redacts upstream failures and preserves safe measurements without retries', async t => {
  for (const [status, code] of [[402,'QUOTA'],[429,'RATELIMIT'],[504,'TIMEOUT'],[413,'INVALID_FILE'],[500,'CONNECTION'],[401,'CONFIGURATION']]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ detail: { message: 'private' } }, { status }));
    await assert.rejects(requestScribe(...timedArgs), error => {
      assert.equal(error.code, code);
      const log = createTranscriptionOperationFailureTimingLog({ error });
      assert.equal(log.provider.model, 'scribe_v3');
      assert.ok(log.provider.scribeMs >= 0);
      assert.equal(log.error.status, status);
      assert.doesNotMatch(JSON.stringify([error, log, error.message]), /private|mock/);
      return true;
    });
    assert.equal(fetch.mock.callCount(), 1);
    fetch.mock.restore();
  }
});

test('unusable timelines and invalid JSON fail before checkpointing', async t => {
  const fetch = t.mock.method(globalThis,'fetch',async () => new Response('invalid'));
  await assert.rejects(transcribeScribe(...timedArgs), { code: 'INVALID_RESPONSE' });
  fetch.mock.mockImplementation(async () => Response.json({ text: '', words: [] }));
  await assert.rejects(transcribeScribe(...timedArgs), { code: 'INVALID_RESPONSE' });
  fetch.mock.mockImplementation(async () => Response.json({ text: 'ok', words: [
    { type: 'word', start: 1, end: 1, text: 'ok', speaker_id: 'a' },
  ] }));
  await assert.rejects(transcribeScribe(...timedArgs), { code: 'INVALID_RESPONSE' });
  fetch.mock.mockImplementation(async () => { throw { cause: { code: 'UND_ERR_HEADERS_TIMEOUT' } }; });
  await assert.rejects(requestScribe(...timedArgs), { code: 'TIMEOUT' });
  assert.equal(fetch.mock.callCount(), 4);
});

test('only explicitly confirmed Scribe points discard stale word ranges for manual export', () => {
  const point = { start: 1, end: 1 };
  const row = { ...point, text: 'ok', speaker: 0, sourceWords: [{ ...point, word: 'ok' }], scribeTimingMissing: true };
  assert.equal(generateSRT([row]).trim(), '');
  const repaired = { ...row, start: 0.8, end: 1.25, timingSource: 'manual', subtitleReview: {
    version: 1, originalTiming: point, timingConfirmation: { status: 'confirmed', sourceStart: 1,
      sourceEnd: 1, start: 0.8, end: 1.25, matchingText: 'ok' } } };
  assert.equal(retainManualSubtitleRange(repaired).sourceWords, undefined);
  assert.match(generateSRT([repaired]), /00:00:00,800 --> 00:00:01,250/);
  for (const change of [{ text:'changed' }, { start:0.7 }, { audioStartFloor:0.9 }, { scribeTimingMissing:false }]) {
    assert.ok(retainManualSubtitleRange({ ...repaired, ...change }).sourceWords);
  }
});

test('successful grammar rewrite retains untimed editor rows and never groups unrelated Scribe turns', async () => {
  const { polishKoreanSegments } = await import('../src/services/grammar-polish.js');
  const { createBatchSrtArchive } = await import('../src/services/batch-archive.js');
  const point = { start: 1.1, end: 1.1, text: '응', scribeTimingMissing: true, scribeTurn: 1 };
  const rows = [{ start: 0, end: 1, text: '사과을 먹었다', scribeTurn: 0 }, point,
    { start: 1.2, end: 2, text: '저도요', scribeTurn: 2 }];
  let groups;
  const result = await polishKoreanSegments(rows, 'ko', {
    rewriteLines: async source => { groups = source; return { groups: [['사과를 먹었다'], ['저도요']] }; },
    verifyLines: async () => ({ accepted: [true, true] }),
  });
  assert.equal(groups.length, 2);
  assert.equal(result.applied, 1);
  assert.deepEqual(result.segments[1], point);
  const archive = createBatchSrtArchive({ items: [{ label: 'A', status: 'completed', segments: result.segments }] });
  assert.ok(archive.buffer.includes(Buffer.from('시간 미확정 대사 1개 제외')));
  assert.doesNotMatch(generateSRT(result.segments), /응/);
});

test('diarization length guard rejects long audio before a paid Scribe call', async t => {
  const { transcribeWithDiarization, DIARIZATION_MAX_AUDIO_SECONDS } = await import('../src/services/whisper.js');
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail());
  process.env.TRANSCRIPTION_PROVIDER = 'scribe_v3';
  try {
    await assert.rejects(transcribeWithDiarization(...args, { durationSeconds: DIARIZATION_MAX_AUDIO_SECONDS + 1 }),
      { code: 'DIARIZATION_DURATION_LIMIT' });
    assert.equal(fetch.mock.callCount(), 0);
  } finally {
    delete process.env.TRANSCRIPTION_PROVIDER;
  }
});

test('unknown or invalid duration blocks a paid Scribe POST even on the synchronous route', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail());
  for (const durationSeconds of [undefined, null, 0, -1, NaN, Infinity]) {
    await assert.rejects(transcribeScribe(...args, { durationSeconds }), { code: 'INVALID_FILE' });
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test('auto language keeps provider cost measurements without sending a filename', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async (_, input) => {
    assert.equal(input.body.get('file').name, 'audio.mp3');
    assert.equal(input.body.has('language_code'), false);
    assert.equal(input.redirect, 'error');
    return Response.json({ language_code: 'kor', audio_duration_secs: 60, text: '네',
      words: [{ text: '네', type: 'word', start: 1.2, end: 1.5, speaker_id: 'a' }] });
  });
  const result = await transcribeScribe(args[0], args[1], null, { durationSeconds: 61 });
  assert.equal(result.language, 'ko');
  assert.equal(result.segments[0].start, 1.2);
  assert.equal(result.timings.estimatedCostUsd, 0.00333333);
  assert.equal(fetch.mock.callCount(), 1);
});
