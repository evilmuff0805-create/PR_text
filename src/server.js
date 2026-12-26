import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import authRouter from './routes/auth.js';
import welcomeCreditRouter from './routes/welcome-credit.js';
import welcomeIpCheckRouter from './routes/welcome-ip-check.js';
import accountRouter from './routes/account.js';
import paymentRouter, { paymentWebhookRouter } from './routes/payment.js';
import transcribeRouter from './routes/transcribe.js';
import transcriptionJobsRouter from './routes/transcription-jobs.js';
import transcriptionOperationsRouter from './routes/transcription-operations.js';
import { createTranscriptionBatchesRouter } from './routes/transcription-batches.js';
import { createTranscriptionBatches } from './services/transcription-batches.js';
import { supabaseAdmin } from './lib/supabase.js';
import { probeAudioDuration } from './services/whisper.js';
import { validateTranscriptionProvider } from './services/scribe.js';
import { getCaptionIdeasModel } from './services/caption-ideas.js';
import downloadRouter from './routes/download.js';
import translateRouter from './routes/translate.js';
import captionIdeasRouter, { CAPTION_IDEA_GENERATION_PATHS } from './routes/caption-ideas.js';
import { requestObservability, apiErrorHandler } from './middleware/observability.js';
import { startDiarizationJobWorker, stopDiarizationJobWorker } from './services/diarization-jobs.js';
import { startTranscriptionOperationWorker, stopTranscriptionOperationWorker, abortActiveTranscriptionOperation } from './services/transcription-operations.js';
import { startIndexNowSubmission } from './services/indexnow.js';
import { startCaptionIdeaMaintenance } from './services/caption-idea-store.js';
import { startPaymentOrderMaintenance } from './services/payment-orders.js';
import { startCreditLedgerMaintenance } from './services/credit-ledger.js';
import { getWelcomeCreditMode, startWelcomeCreditMaintenance } from './services/welcome-credits.js';
import { getWelcomeIpModeConfig } from './services/welcome-ip.js';
import { validateTossKeyPair } from './services/toss-payments.js';
import { stopSilenceObservation } from './services/silence-observation.js';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { addStaticSiteRoutes } from './static-site.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const distPath = join(__dirname, '../dist');

const REQUIRED_ENV = [
  'OPENAI_API_KEY',
  'SUPABASE_URL',
  'SUPABASE_ANON_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'TOSS_SECRET_KEY',
  'TOSS_CLIENT_KEY',
];
const missingEnv = REQUIRED_ENV.filter(k => !process.env[k]);
if (missingEnv.length > 0) {
  console.error(`[ENV] 필수 환경변수 누락: ${missingEnv.join(', ')}`);
  process.exit(1);
}

try {
  // Reject an incomplete rollout before any worker can claim an existing job.
  const provider = validateTranscriptionProvider();
  const ideas = getCaptionIdeasModel();
  console.log('[ENV] AI', JSON.stringify({
    transcription: provider,
    captionIdeas: ['gpt-6-luna', 'gpt-5.6-luna'].includes(ideas) ? ideas : 'custom',
  }));
  const paymentsEnabled = process.env.PAYMENTS_ENABLED === 'true';
  const { environment, integration } = validateTossKeyPair({
    clientKey: process.env.TOSS_CLIENT_KEY,
    secretKey: process.env.TOSS_SECRET_KEY,
    requiredIntegration: paymentsEnabled ? 'checkout' : null,
  });
  console.log(`[ENV] Toss Payments mode: ${environment}/${integration}, enabled=${paymentsEnabled}`);
} catch (error) {
  console.error(`[ENV] ${error.message}`);
  process.exit(1);
}

const app = express();
app.set('trust proxy', 1); // Railway 등 리버스 프록시 환경에서 X-Forwarded-For 신뢰
const PORT = process.env.PORT || 3000;
app.use(requestObservability);

const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  ...(process.env.APP_URL ? [process.env.APP_URL] : []),
];
app.use(cors({
  origin: (origin, cb) => {
    // 서버 to 서버, curl 등 origin 없는 요청 허용
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error(`CORS: origin not allowed — ${origin}`));
  },
  credentials: true,
}));
app.use(express.json({ limit: '50mb' }));

// Rate limit 공통 응답
const rateLimitHandler = (req, res) => {
  console.warn('[api.rate_limit]', JSON.stringify({
    requestId: req.requestId,
    method: req.method,
    path: req.originalUrl.split('?')[0],
  }));
  res.status(429).json({
    error: '요청이 너무 많습니다. 잠시 후 다시 시도해주세요.',
    requestId: req.requestId,
  });
};

// 일반 API: IP당 분당 30회
const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  handler: rateLimitHandler,
});

// /api/transcribe: IP당 분당 5회
const transcribeLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  handler: rateLimitHandler,
});

// /api/translate: IP당 분당 10회
const translateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  handler: rateLimitHandler,
});

// 자막 아이디어 생성: IP당 분당 5회. 상태 조회에는 적용하지 않는다.
const captionIdeasLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  handler: rateLimitHandler,
});

// /api/auth/reset-password: IP당 분당 3회
const resetPasswordLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 3,
  handler: rateLimitHandler,
});

// 비밀번호 변경 실패: IP당 15분에 5회
const passwordChangeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  handler: rateLimitHandler,
});

// 회원 탈퇴 본인 확인 실패: IP당 15분에 5회
const accountDeletionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  skipSuccessfulRequests: true,
  handler: rateLimitHandler,
});

// /api/download: IP당 분당 20회
const downloadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  handler: rateLimitHandler,
});

// 토스 결제 상태 웹훅: 인증 대신 토스 API 재조회로 진위를 검증한다.
const paymentWebhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  handler: rateLimitHandler,
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    uptimeSeconds: Math.floor(process.uptime()),
    commit: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 7) ?? null,
  });
});

app.use('/api/auth/reset-password', resetPasswordLimiter);
app.use('/api/auth/recovery-password', passwordChangeLimiter);
app.use('/api/auth/password', passwordChangeLimiter);
app.use('/api/auth/welcome-credit', generalLimiter, welcomeCreditRouter);
app.use('/api/internal', welcomeIpCheckRouter);
app.use('/api/auth', generalLimiter, authRouter);
app.use('/api/account', accountDeletionLimiter, generalLimiter, accountRouter);
app.use('/api/payment/webhook', paymentWebhookLimiter, paymentWebhookRouter);
app.use('/api/payment', generalLimiter, paymentRouter);
app.use('/api/transcribe/jobs', generalLimiter, transcriptionJobsRouter);
app.post('/api/transcribe/v2', transcribeLimiter);
app.use('/api/transcribe/v2', generalLimiter, transcriptionOperationsRouter);
const transcriptionBatches = createTranscriptionBatches({ database: supabaseAdmin, probe: probeAudioDuration, abortOperation: abortActiveTranscriptionOperation });
app.use('/api/transcribe/batches/:batchId/archive', downloadLimiter);
app.use('/api/transcribe/batches', generalLimiter, createTranscriptionBatchesRouter({ service: transcriptionBatches }));
app.use('/api/transcribe', transcribeLimiter, transcribeRouter);
app.use('/api/download', downloadLimiter, downloadRouter);
app.use('/api/translate', translateLimiter, translateRouter);
app.post(CAPTION_IDEA_GENERATION_PATHS, captionIdeasLimiter);
app.use('/api/caption-ideas', generalLimiter, captionIdeasRouter);
app.use(apiErrorHandler);

// Unknown API paths must not fall through to the SPA HTML fallback.
app.use('/api', (req, res) => {
  res.status(404).json({
    error: '요청한 API를 찾을 수 없습니다.',
    requestId: req.requestId,
  });
});

// Static public documents and the private SPA have intentionally different crawl behavior.
addStaticSiteRoutes(app, distPath);

const server = app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  const welcomeMode = getWelcomeCreditMode();
  const welcomeIpConfig = getWelcomeIpModeConfig();
  console.log('[welcome_credit.config]', JSON.stringify({
    mode: welcomeMode,
    ipReady: welcomeMode === 'ip' && welcomeIpConfig.trusted && welcomeIpConfig.hmacReady,
  }));
  startDiarizationJobWorker();
  console.log('[transcription.operations]', JSON.stringify({ admissionsEnabled: process.env.TRANSCRIPTION_OPERATIONS_ENABLED === 'true', batchAdmissionsEnabled: process.env.TRANSCRIPTION_BATCHES_ENABLED === 'true', workerConcurrency: 1 }));
  console.log('[transcription.silence_observation]', JSON.stringify({ mode: process.env.SILENCE_OBSERVATION_MODE === 'shadow' ? 'shadow' : 'off' }));
  startTranscriptionOperationWorker();
  startCaptionIdeaMaintenance();
  startPaymentOrderMaintenance();
  startCreditLedgerMaintenance();
  startWelcomeCreditMaintenance();
  startIndexNowSubmission();
});

// Railway sends SIGTERM before replacing the container on every deploy. Hand the
// in-flight diarization job back to the queue so the next container resumes it
// immediately instead of waiting out the 3-minute lease.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${signal} 수신. 진행 중 작업을 정리합니다.`);

  server.close();

  try {
    const workerNames = ['diarization', 'ordinary', 'silence_observation'];
    const releases = await Promise.allSettled([stopDiarizationJobWorker(), stopTranscriptionOperationWorker(), stopSilenceObservation()]);
    releases.forEach((result, index) => { if (result.status === 'rejected') console.error('[shutdown.worker_release_failed]', JSON.stringify({ worker: workerNames[index], code: result.reason?.code || result.reason?.name })); });
  } catch (error) {
    console.error(`[shutdown] 다화자 worker 정리 실패: ${error.message}`);
  }

  console.log('[shutdown] 정리 완료');
  process.exit(0);
}

process.on('SIGTERM', () => { shutdown('SIGTERM'); });
process.on('SIGINT', () => { shutdown('SIGINT'); });
