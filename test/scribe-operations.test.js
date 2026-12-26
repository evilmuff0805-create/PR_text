import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';

// Every transport is intercepted below; these values must never authorize a real call.
process.env.OPENAI_API_KEY = 'synthetic-openai-key';
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY = 'synthetic-anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-key';

const { createTranscriptionOperations, operationPayloadHash } = await import('../src/services/transcription-operations.js');
const { transcribe, transcribeWithDiarization } = await import('../src/services/whisper.js');
const { enqueueDiarizationJob } = await import('../src/services/diarization-jobs.js');
const { supabaseAdmin } = await import('../src/lib/supabase.js');

const owner = '10000000-0000-4000-8000-000000000001';
const audio = Buffer.from('synthetic-audio-only');
const providerResult = () => ({
  language_code: 'eng', language_probability: 1, audio_duration_secs: 61,
  text: 'Hello. Yes. Thanks.',
  words: [
    { text: 'Hello.', type: 'word', speaker_id: 'speaker_0', start: 0.2, end: 0.5 },
    { text: ' ', type: 'spacing', start: 0.5, end: 0.5 },
    { text: 'Yes.', type: 'word', speaker_id: 'speaker_1', start: 0.6, end: 0.8 },
    { text: ' ', type: 'spacing', start: 0.8, end: 0.8 },
    { text: 'Thanks.', type: 'word', speaker_id: 'speaker_0', start: 0.9, end: 1.2 },
  ],
});

function transport(t, respond = async () => new Response(JSON.stringify(providerResult()), { status: 200 })) {
  const saved = Object.fromEntries(['TRANSCRIPTION_PROVIDER', 'ELEVENLABS_API_KEY', 'TRANSCRIPTION_OPERATIONS_ENABLED'].map(key => [key, process.env[key]]));
  process.env.TRANSCRIPTION_PROVIDER = 'scribe_v3';
  process.env.ELEVENLABS_API_KEY = 'synthetic-elevenlabs-key';
  process.env.TRANSCRIPTION_OPERATIONS_ENABLED = 'true';
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(String(url), 'https://api.elevenlabs.io/v1/speech-to-text', 'Unexpected transport is blocked');
    requests.push({ url: String(url), options });
    return respond(url, options);
  });
  return requests;
}

// Simulates only the existing RPC contract. Real transaction/FEFO concurrency is
// covered by the PostgreSQL suites, rather than being reimplemented as a test.
function fixture({ batch = false, finalizeUnavailable = false, checkpointResponseLost = false } = {}) {
  const operation = {
    id: randomUUID(), user_id: owner, status: 'staged', filename: 'synthetic.wav',
    requested_language: 'en', polish_mode: 'preserve', byte_size: audio.length,
    payload_hash: operationPayloadHash(audio, 'en'), duration_seconds: 61,
    credits_reserved: 0, credits_restored: 0, attempt_count: 0,
    ...(batch ? { batch_id: randomUUID(), batch_item_id: randomUUID() } : {}),
  };
  const state = { credits: 10, history: 0, consumed: 0, restored: 0, finalizeUnavailable, checkpointResponseLost };
  const calls = [], uploads = [], removals = [];
  const bucket = {
    async upload(path, bytes) { uploads.push({ path, bytes }); return {}; },
    async download() { return { data: new Blob([audio]) }; },
    async list() { return { data: [{ id: 'synthetic-object', name: '0000' }] }; },
    async remove(paths) { removals.push(...paths); return {}; },
  };
  const terminal = () => ['completed', 'failed', 'cancelled'].includes(operation.status);
  const database = {
    storage: { from: () => bucket },
    from(table) {
      const filters = {}; let update;
      return {
        select() { return this; }, eq(key, value) { filters[key] = value; return this; },
        update(values) { update = values; return this; },
        async single() { assert.equal(table, 'profiles'); return { data: { credits: state.credits } }; },
        async maybeSingle() { return { data: Object.entries(filters).every(([key, value]) => operation[key] === value) ? structuredClone(operation) : null }; },
        then(resolve, reject) {
          if (update && Object.entries(filters).every(([key, value]) => operation[key] === value)) Object.assign(operation, update);
          return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        },
      };
    },
    async rpc(name, params) {
      calls.push({ name, params });
      if (name === 'create_transcription_operation') return { data: [{ operation_id: operation.id, status: operation.status }] };
      if (name === 'queue_transcription_operation') {
        if (operation.status === 'staged') {
          operation.status = 'queued'; operation.credits_reserved = params.p_credits;
          operation.storage_manifest = params.p_storage_manifest; state.credits -= params.p_credits;
        }
        return { data: [{ operation_id: operation.id, status: operation.status, credits_remaining: state.credits }] };
      }
      if (name === 'claim_transcription_operation') {
        if (operation.status !== 'queued') return { data: [] };
        operation.status = operation.checkpoint_segments ? 'finalizing' : 'running';
        operation.worker_token = params.p_worker_token; operation.attempt_count += 1;
        return { data: [structuredClone(operation)] };
      }
      if (name === 'checkpoint_transcription_operation') {
        if (operation.status !== 'running' || operation.worker_token !== params.p_worker_token) return { data: false };
        Object.assign(operation, { status: 'finalizing', checkpoint_segments: params.p_segments,
          checkpoint_text: params.p_text, checkpoint_language: params.p_language });
        if (state.checkpointResponseLost) { state.checkpointResponseLost = false; return { error: Error('synthetic response lost') }; }
        return { data: true };
      }
      if (name === 'finalize_transcription_operation') {
        if (state.finalizeUnavailable) return { error: Error('synthetic finalize outage') };
        if (operation.status !== 'finalizing') return { data: [{ completed: false }] };
        Object.assign(operation, { status: 'completed', result_text: operation.checkpoint_text,
          result_segments: operation.checkpoint_segments, result_language: operation.checkpoint_language });
        state.history += 1; state.consumed += operation.credits_reserved;
        return { data: [{ completed: true }] };
      }
      if (name === 'fail_transcription_operation' || name === 'cancel_transcription_operation') {
        if (terminal()) return { data: [{ updated: false, credits_restored: 0 }] };
        const refund = operation.credits_reserved;
        operation.status = name.startsWith('fail_') ? 'failed' : 'cancelled';
        operation.credits_restored = refund; state.credits += refund; state.restored += refund;
        return { data: [{ updated: true, credits_restored: refund, credits_remaining: state.credits }] };
      }
      if (name === 'release_transcription_operation_lease') {
        if (!terminal()) operation.status = 'queued';
        return { data: true };
      }
      assert.equal(name, 'renew_transcription_operation_lease');
      return { data: true };
    },
  };
  // Preserve the production transcriber and postprocessor defaults.
  const service = createTranscriptionOperations({ database, probe: async () => 61, retryDelay: 0 });
  async function enqueue() {
    return service.enqueue({ userId: owner, operationKey: operation.id, buffer: audio,
      filename: operation.filename, language: 'en', contentType: 'audio/wav' });
  }
  return { operation, service, state, calls, uploads, removals, enqueue };
}

test('invalid provider or blank Scribe key stops before storage, credit reservation and either audio provider', async t => {
  transport(t);
  const storage = t.mock.method(supabaseAdmin.storage, 'from', () => assert.fail('unexpected storage access'));
  for (const [provider, key] of [['typo', 'synthetic'], ['scribe_v3', '  ']]) {
    process.env.TRANSCRIPTION_PROVIDER = provider;
    process.env.ELEVENLABS_API_KEY = key;
    const f = fixture();
    const configuration = { code: 'CONFIGURATION' };
    await assert.rejects(f.enqueue(), configuration);
    await assert.rejects(enqueueDiarizationJob({ userId: owner, buffer: audio, filename: 'test.wav' }), configuration);
    await assert.rejects(transcribe(audio, 'test.wav', 'en', { durationSeconds: 61 }), configuration);
    await assert.rejects(transcribeWithDiarization(audio, 'test.wav', 'en', { durationSeconds: 61 }), configuration);
    assert.equal(f.calls.length, 0);
    assert.equal(f.uploads.length, 0);
    assert.equal(f.state.credits, 10);
  }
  assert.equal(storage.mock.callCount(), 0);
  assert.equal(globalThis.fetch.mock.callCount(), 0);
});

for (const batch of [false, true]) {
  test(`Scribe ${batch ? 'batch item' : 'single operation'} uses the real worker path and settles one reservation`, async t => {
    const requests = transport(t), f = fixture({ batch });
    await f.enqueue(); await f.enqueue();
    assert.equal(f.state.credits, 8); assert.equal(f.uploads.length, 1);
    await f.service.processNext(); await f.service.processNext();
    assert.equal(f.operation.status, 'completed'); assert.equal(requests.length, 1);
    assert.equal(f.state.history, 1); assert.equal(f.state.consumed, 2); assert.equal(f.state.restored, 0);
    const cues = f.operation.result_segments;
    assert.deepEqual(cues.map(cue => cue.text), ['Hello.', 'Yes.', 'Thanks.']);
    assert.deepEqual(cues.map(cue => [cue.start, cue.end]), [[0.2, 0.5], [0.6, 0.8], [0.9, 1.2]]);
    assert.ok(cues.every(cue => cue.speaker === undefined));
    assert.equal(new Set(cues.map(cue => cue.scribeTurn)).size, 3);
    assert.equal((await f.service.getForUser(f.operation.id, owner)).creditsRemaining, 8);
    assert.deepEqual(f.removals, []);
  });
}

test('Scribe diarization entrypoint preserves alternating speaker identities and speech gaps', async t => {
  const requests = transport(t);
  const result = await transcribeWithDiarization(audio, 'synthetic.wav', 'en', { durationSeconds: 61 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].options.body.get('model_id'), 'scribe_v3');
  assert.equal(requests[0].options.body.get('diarize'), 'true');
  assert.deepEqual(result.segments.map(cue => cue.speaker), [0, 1, 0]);
  assert.deepEqual(result.segments.map(cue => [cue.start, cue.end]), [[0.2, 0.5], [0.6, 0.8], [0.9, 1.2]]);
});

test('an absent provider or explicit openai rollback keeps OpenAI even with a Scribe key', async t => {
  const requests = transport(t), models = [];
  delete process.env.TRANSCRIPTION_PROVIDER;
  const client = { audio: { transcriptions: { async create(params) {
    models.push(params.model);
    assert.equal(params.response_format, 'diarized_json');
    return { text: 'Hello.', language: 'en', segments: [{ start: 0.2, end: 0.5, text: 'Hello.', speaker: 'A' }] };
  } } } };
  for (const provider of [undefined, 'openai']) {
    if (provider) process.env.TRANSCRIPTION_PROVIDER = provider;
    const result = await transcribeWithDiarization(audio, 'synthetic.wav', 'en', { durationSeconds: 61 }, { client });
    assert.equal(result.segments[0].text, 'Hello.');
  }
  assert.deepEqual(models, ['gpt-4o-transcribe-diarize', 'gpt-4o-transcribe-diarize']);
  assert.equal(requests.length, 0);
});

test('Scribe checkpoint response loss does not duplicate transcription, charge, or history', async t => {
  const requests = transport(t), f = fixture({ checkpointResponseLost: true });
  await f.enqueue(); await f.service.processNext(); await f.service.processNext();
  assert.equal(f.operation.status, 'completed'); assert.equal(requests.length, 1);
  assert.equal(f.state.history, 1); assert.equal(f.state.credits, 8); assert.equal(f.state.restored, 0);
});

test('saved Scribe checkpoint resumes without any provider access even when the provider setting changes', async t => {
  const requests = transport(t), f = fixture({ finalizeUnavailable: true, batch: true });
  await f.enqueue(); await f.service.processNext();
  assert.equal(f.operation.status, 'queued'); assert.ok(f.operation.checkpoint_segments);
  assert.equal(f.state.credits, 8); assert.equal(f.state.history, 0);
  f.state.finalizeUnavailable = false;
  delete process.env.TRANSCRIPTION_PROVIDER; delete process.env.ELEVENLABS_API_KEY;
  await f.service.processNext();
  assert.equal(requests.length, 1); assert.equal(f.operation.status, 'completed');
  assert.equal(f.state.history, 1); assert.equal(f.state.credits, 8); assert.equal(f.state.restored, 0);
});

for (const [description, response] of [
  ['HTTP failure', () => Response.json({ detail: { status: 'invalid_api_key', message: 'synthetic-only' } }, { status: 401 })],
  ['empty speech result', () => Response.json({ ...providerResult(), text: '', words: [] })],
]) {
  test(`Scribe ${description} releases the reservation once without another provider or partial output`, async t => {
    const requests = transport(t, response);
    const f = fixture(); await f.enqueue(); await f.service.processNext(); await f.service.processNext();
    assert.equal(globalThis.fetch.mock.callCount(), 1);
    assert.equal(requests.length, 1); assert.equal(f.operation.status, 'failed');
    assert.equal(f.state.credits, 10); assert.equal(f.state.restored, 2); assert.equal(f.state.history, 0);
    assert.equal(f.calls.filter(call => call.name === 'fail_transcription_operation').length, 1);
    assert.equal(f.calls.some(call => call.name === 'checkpoint_transcription_operation'), false);
  });
}

test('cancelling a queued Scribe batch item never calls the provider and releases its reservation once', async t => {
  const requests = transport(t), f = fixture({ batch: true });
  await f.enqueue(); await f.service.cancel(f.operation.id, owner); await f.service.cancel(f.operation.id, owner);
  await f.service.processNext();
  assert.equal(requests.length, 0); assert.equal(f.operation.status, 'cancelled');
  assert.equal(f.state.credits, 10); assert.equal(f.state.restored, 2); assert.equal(f.state.history, 0);
});

test('cancelling an in-flight Scribe request aborts transport without a second failure refund', { timeout: 5_000 }, async t => {
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  const requests = transport(t, async (url, { signal }) => {
    entered();
    return new Promise((resolve, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  const f = fixture(); await f.enqueue();
  const running = f.service.processNext();
  await Promise.race([started, running.then(() => { throw new Error('Worker finished before the synthetic Scribe request started'); })]);
  await f.service.cancel(f.operation.id, owner); await running;
  assert.equal(requests.length, 1); assert.equal(requests[0].options.signal.aborted, true);
  assert.equal(f.operation.status, 'cancelled'); assert.equal(f.state.credits, 10); assert.equal(f.state.restored, 2);
  assert.equal(f.state.history, 0);
  assert.equal(f.calls.some(call => call.name === 'fail_transcription_operation'), false);
  assert.equal(f.calls.some(call => call.name === 'checkpoint_transcription_operation'), false);
});

test('queued Scribe grammar exposes the selection summary only after completion, without provider diagnostics', async t => {
  transport(t);
  const f = fixture();
  const summary = { applied: 0, limited: true, summary: { selection: { mode: 'scribe_distributed', selectedCues: 3 } } };
  f.operation.polish_mode = 'grammar';
  f.operation.timings = { provider: { confidential: 'never-return' }, polishSummary: summary };
  assert.equal((await f.service.getForUser(f.operation.id, owner)).grammarPolish, undefined);
  f.operation.status = 'completed';
  const result = await f.service.getForUser(f.operation.id, owner);
  assert.deepEqual(result.grammarPolish, summary);
  assert.ok(!JSON.stringify(result).includes('never-return'));
});
