import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

// Stop before listen(), migrations or workers. No real environment file or
// external service is needed to check the choices made by server startup.
function boot(provider, key, ideas = '') {
  const { status, stdout, stderr, error } = spawnSync(process.execPath, [
    '--input-type=module', '-e', `
      import { Server } from 'node:net';
      Server.prototype.listen = () => { throw new Error('unexpected listen'); };
      globalThis.fetch = () => { throw new Error('unexpected fetch'); };
      await import('./src/server.js');
    `,
  ], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: {
      ...process.env, DOTENV_CONFIG_PATH: 'test/nonexistent-model-config.env',
      SUPABASE_URL: 'http://127.0.0.1:1', SUPABASE_ANON_KEY: 'mock', SUPABASE_SERVICE_ROLE_KEY: 'mock',
      TOSS_SECRET_KEY: 'stop-before-listen', TOSS_CLIENT_KEY: 'stop-before-listen',
      OPENAI_API_KEY: 'offline', ELEVENLABS_API_KEY: key,
      TRANSCRIPTION_PROVIDER: provider, CAPTION_IDEAS_MODEL: ideas,
    },
    timeout: 15000, encoding: 'utf8', windowsHide: true,
  });
  assert.ifError(error);
  assert.equal(status, 1);
  assert.doesNotMatch(stdout + stderr, /private-sentinel|unexpected (listen|fetch)/);
  return { stdout, stderr };
}

test('startup rejects bad audio settings before workers can claim queued files', () => {
  for (const [provider, key] of [['scribe_v3', '  '], ['misconfigured', 'private-sentinel']]) {
    const result = boot(provider, key);
    assert.match(result.stderr, /전사 서비스 설정/);
    assert.doesNotMatch(result.stdout, /\[ENV\] AI/);
  }
});

test('startup distinguishes existing installations, Scribe activation and rollback', () => {
  for (const [provider, expected, ideas] of [
    ['', 'openai', ''], ['scribe_v3', 'scribe_v3', ''], ['openai', 'openai', 'gpt-5.6-luna'],
  ]) {
    const result = boot(provider, 'private-sentinel', ideas);
    const line = result.stdout.split(/\r?\n/).find(row => row.startsWith('[ENV] AI '));
    assert.ok(line, result.stderr);
    assert.deepEqual(JSON.parse(line.slice('[ENV] AI '.length)), {
      transcription: expected, captionIdeas: ideas || 'gpt-6-luna',
    });
  }
});
