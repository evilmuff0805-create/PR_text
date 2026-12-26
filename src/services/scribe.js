import { extname } from 'node:path';
import { normalizeLanguage } from './language.js';

const ENDPOINT = 'https://api.elevenlabs.io/v1/speech-to-text';
const EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.mp4', '.flac', '.webm', '.mpeg', '.mpga', '.oga', '.ogg']);
const ERRORS = {
  CONFIGURATION: '전사 서비스 설정을 확인해 주세요.',
  ABORTED: '전사 요청이 중단되었습니다.',
  TIMEOUT: '전사 제한 시간을 초과했습니다. 파일을 나누어 다시 시도해 주세요.',
  RATELIMIT: '전사 요청이 많습니다. 잠시 후 다시 시도해 주세요.',
  QUOTA: '전사 서비스 사용량이 소진되었습니다. 관리자에게 문의해 주세요.',
  CONNECTION: '전사 서비스에 연결할 수 없습니다. 잠시 후 다시 시도해 주세요.',
  INVALID_RESPONSE: '전사 결과를 확인할 수 없습니다. 잠시 후 다시 시도해 주세요.',
  INVALID_FILE: '음성 파일 형식 또는 길이를 확인해 주세요.',
};

function scribeKey() {
  const key = process.env.ELEVENLABS_API_KEY?.trim();
  if (!key) throw failure('CONFIGURATION');
  return key;
}

// Validate new admissions before reserving credits, and check again at dispatch.
// Existing deployments never opt into sending audio by adding a key alone.
export function validateTranscriptionProvider() {
  const provider = process.env.TRANSCRIPTION_PROVIDER?.trim();
  if (!provider || provider === 'openai') return 'openai';
  if (provider !== 'scribe_v3') throw failure('CONFIGURATION');
  scribeKey();
  return provider;
}

export function scribeEnabled() {
  return validateTranscriptionProvider() === 'scribe_v3';
}

function failure(code, timings, providerStatus) {
  return Object.assign(new Error(ERRORS[code]), { code, timings, providerStatus });
}

export function estimateScribeCostUsd(seconds) {
  return Number.isFinite(seconds) && seconds > 0 ? Number((seconds * 0.20 / 3600).toFixed(8)) : null;
}

// Separate transport from parsing so saved responses can be verified offline.
export async function requestScribe(buffer, originalname, language, { durationSeconds, signal } = {}) {
  const key = scribeKey();
  if (signal?.aborted) throw failure('ABORTED');
  if (!buffer?.length || !Number.isFinite(durationSeconds) || durationSeconds <= 0) throw failure('INVALID_FILE');
  const form = new FormData();
  const ext = extname(originalname || '').toLowerCase();
  form.set('file', new Blob([buffer]), 'audio' + (EXTENSIONS.has(ext) ? ext : '.audio'));
  form.set('model_id', 'scribe_v3');
  form.set('diarize', 'true');
  form.set('timestamps_granularity', 'word');
  form.set('tag_audio_events', 'false');
  const code = normalizeLanguage(language);
  if (code !== 'unknown' && code !== 'auto') form.set('language_code', code);
  const timeout = AbortSignal.timeout(Math.ceil(Math.min(2700000, Math.max(600000, durationSeconds * 3000))));
  const started = performance.now();
  const timings = { provider: 'elevenlabs', model: 'scribe_v3' };
  let response;
  try {
    // One file per call keeps the same speaker identities throughout. No
    // implicit retries, redirects or cross-provider fallbacks on a paid POST.
    response = await fetch(ENDPOINT, {
      method: 'POST', headers: { 'xi-api-key': key }, body: form, redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    if (!response.ok) {
      const status = response.status;
      const reason = (await response.json().catch(() => null))?.detail?.status;
      const reasonCode = reason === 'quota_exceeded' || status === 402 ? 'QUOTA'
        : status === 429 ? 'RATELIMIT'
        : [401, 403].includes(status) ? 'CONFIGURATION'
        : [400, 413, 415, 422].includes(status) ? 'INVALID_FILE'
        : [408, 504].includes(status) ? 'TIMEOUT' : 'CONNECTION';
      throw failure(reasonCode, timings, status);
    }
    const result = await response.json();
    if (signal?.aborted) throw failure('ABORTED', timings);
    timings.estimatedCostUsd = estimateScribeCostUsd(result?.audio_duration_secs ?? durationSeconds);
    return { response: result, timings };
  } catch (error) {
    if (signal?.aborted) throw failure('ABORTED', timings);
    if (timeout.aborted || error?.cause?.code === 'UND_ERR_HEADERS_TIMEOUT') throw failure('TIMEOUT', timings);
    if (error?.timings === timings) throw error;
    // Never log upstream bodies, request headers or client filenames.
    throw failure(response ? 'INVALID_RESPONSE' : 'CONNECTION', timings, response?.status);
  } finally {
    timings.scribeMs = Math.round(performance.now() - started);
  }
}

export async function transcribeScribe(buffer, originalname, language, options = {}) {
  const { parseScribeResponse } = await import('./scribe-segments.js');
  const { response, timings } = await requestScribe(buffer, originalname, language, options);
  try {
    const parsed = parseScribeResponse(response, { ...options, language });
    if (!parsed.segments.some(row => row.end > row.start)) throw failure('INVALID_RESPONSE');
    return { ...parsed, timings };
  } catch {
    throw failure('INVALID_RESPONSE', timings);
  }
}
