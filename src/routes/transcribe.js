import { Router } from 'express';
import uploadMiddleware from '../middleware/upload.js';
import {
  DIARIZATION_DURATION_LIMIT_CODE,
  DIARIZATION_MAX_AUDIO_SECONDS,
  diarizationDurationLimitMessage,
  prepareDiarizationAudioForStorage,
  probeAudioDuration,
  transcribe,
} from '../services/whisper.js';
import { authMiddleware } from '../middleware/auth.js';
import { normalizeLanguage } from '../services/language.js';
import { supabaseAdmin } from '../lib/supabase.js';
import { randomUUID } from 'crypto';
import { performance } from 'perf_hooks';
import { enqueueDiarizationJob } from '../services/diarization-jobs.js';
import { scribeEnabled } from '../services/scribe.js';
import { joinSegmentText, processTranscriptionSegments } from '../services/transcription-processing.js';

const router = Router();

function createTiming(req, res, next) {
  req.transcriptionTiming = {
    requestId: req.requestId || randomUUID(),
    startedAt: performance.now(),
    wallStartedAt: Date.now(),
  };
  next();
}

function timedAuth(req, res, next) {
  const startedAt = performance.now();
  Promise.resolve(authMiddleware(req, res, (err) => {
    req.transcriptionTiming.authMs = performance.now() - startedAt;
    next(err);
  })).catch(next);
}

function timedUpload(req, res, next) {
  const startedAt = performance.now();
  uploadMiddleware(req, res, (err) => {
    req.transcriptionTiming.uploadMs = performance.now() - startedAt;
    next(err);
  });
}

function roundTiming(value) {
  return Number(value.toFixed(1));
}

function summarizeParallelChunks(chunks) {
  if (!Array.isArray(chunks)) return undefined;
  return chunks.map((chunk) => ({
    index: chunk.index,
    ownedStartSeconds: roundTiming(chunk.ownedStartSeconds),
    ownedEndSeconds: roundTiming(chunk.ownedEndSeconds),
    inputStartSeconds: roundTiming(chunk.inputStartSeconds),
    inputEndSeconds: roundTiming(chunk.inputEndSeconds),
    compressionMs: roundTiming(chunk.compressionMs),
    openaiMs: roundTiming(chunk.openaiMs),
    openaiAttempts: chunk.openaiAttempts.map((attempt) => ({
      phase: attempt.phase,
      outcome: attempt.outcome,
      durationMs: roundTiming(attempt.durationMs),
    })),
  }));
}

function summarizeCorrection(timings) {
  if (!timings) return undefined;
  return {
    eligible: timings.eligible,
    languageDecision: timings.languageDecision,
    model: timings.model,
    requestedModel: timings.requestedModel,
    fallbackCount: timings.fallbackCount,
    usage: timings.usage,
    estimatedCostUsd: Number.isFinite(timings.estimatedCostUsd)
      ? Number(timings.estimatedCostUsd.toFixed(8))
      : undefined,
    wallMs: roundTiming(timings.wallMs),
    chunkCount: timings.chunkCount,
    batchCount: timings.batchCount,
    concurrency: timings.concurrency,
    batches: timings.batches?.map((batch) => ({
      ...batch,
      durationMs: roundTiming(batch.durationMs),
    })),
    chunks: timings.chunks.map((chunk) => ({
      index: chunk.index,
      segmentCount: chunk.segmentCount,
      outcome: chunk.outcome,
      durationMs: roundTiming(chunk.durationMs),
    })),
  };
}

function summarizeGrammarPolish(timings) {
  if (!timings) return undefined;
  return {
    calls: timings.calls,
    model: timings.model,
    usage: timings.usage,
    wallMs: Number.isFinite(timings.wallMs) ? roundTiming(timings.wallMs) : undefined,
  };
}

function completeTiming(req, res, outcome) {
  const timing = req.transcriptionTiming;
  if (!timing) return;

  const completedAt = Date.now();
  const totalMs = performance.now() - timing.startedAt;
  const totalWallMs = completedAt - timing.wallStartedAt;
  const fields = {
    total: totalMs,
    wall: totalWallMs,
    auth: timing.authMs,
    upload: timing.uploadMs,
    probe: timing.probeMs,
    split: timing.splitMs,
    compress: timing.compressionMs,
    scribe: timing.scribeMs,
    openai: timing.openaiMs,
    transcription: timing.transcriptionMs,
    correction: timing.correctionMs,
    credit: timing.creditMs,
    usageLog: timing.usageLogMs,
    history: timing.historyMs,
  };
  const serverTiming = Object.entries(fields)
    .filter(([, value]) => Number.isFinite(value))
    .map(([name, value]) => `${name};dur=${roundTiming(value)}`)
    .join(', ');

  if (serverTiming) res.setHeader('Server-Timing', serverTiming);
  const stageNamesExceedingTotal = Object.entries(fields)
    .filter(([name, value]) => name !== 'total' && name !== 'wall' && Number.isFinite(value) && value > totalWallMs + 1_000)
    .map(([name]) => name);
  const monotonicWallDeltaMs = Math.abs(totalMs - totalWallMs);

  console.log('[transcribe.timing]', JSON.stringify({
    requestId: timing.requestId,
    outcome,
    wallStartedAt: new Date(timing.wallStartedAt).toISOString(),
    wallCompletedAt: new Date(completedAt).toISOString(),
    chunkCount: timing.chunkCount ?? 1,
    language: timing.language,
    segmentCount: timing.segmentCount,
    openaiAggregateMs: Number.isFinite(timing.openaiAggregateMs) ? roundTiming(timing.openaiAggregateMs) : undefined,
    openaiAttempts: timing.openaiAttempts?.map((attempt) => ({
      phase: attempt.phase,
      outcome: attempt.outcome,
      durationMs: roundTiming(attempt.durationMs),
    })),
    preconvertedM4a: timing.preconvertedM4a,
    parallelChunks: summarizeParallelChunks(timing.parallelChunkTimings),
    correction: summarizeCorrection(timing.correctionTimings),
    grammarPolish: summarizeGrammarPolish(timing.grammarPolishTimings),
    timingMismatch: {
      detected: monotonicWallDeltaMs > 1_000 || stageNamesExceedingTotal.length > 0,
      monotonicWallDeltaMs: roundTiming(monotonicWallDeltaMs),
      stagesExceedingTotal: stageNamesExceedingTotal,
    },
    ...Object.fromEntries(
      Object.entries(fields)
        .filter(([, value]) => Number.isFinite(value))
        .map(([name, value]) => [`${name}Ms`, roundTiming(value)])
    ),
  }));
}

// POST /api/transcribe
router.post('/', createTiming, timedAuth, timedUpload, async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '오디오 파일이 필요합니다.' });

    // 1단계: 변환 전 최소 크레딧 검증
    if (req.user.credits < 1) {
      return res.status(402).json({ error: '변환 가능 시간이 부족합니다. 충전 후 이용해주세요.' });
    }

    const { buffer, originalname } = req.file;
    const language = req.body.language || null;
    const polishMode = req.body.polishMode === undefined ? 'preserve' : req.body.polishMode;
    if (!['preserve', 'grammar'].includes(polishMode)) return res.status(400).json({ error: '문법 다듬기 옵션을 확인해 주세요.' });
    const diarize = req.body.diarize === 'true' || req.body.diarize === true;
    const useScribe = scribeEnabled();
    const probeStartedAt = performance.now();
    let durationSeconds = null;
    try {
      durationSeconds = await probeAudioDuration(buffer, originalname);
    } catch (probeErr) {
      console.warn(`[transcribe.duration] 길이 사전 확인 실패: ${probeErr.message}`);
    } finally {
      req.transcriptionTiming.probeMs = performance.now() - probeStartedAt;
    }

    if (durationSeconds === null && (diarize || useScribe)) {
      completeTiming(req, res, 'duration_probe_required');
      return res.status(422).json({
        error: '파일 길이를 확인하지 못했습니다. 다른 형식으로 다시 시도해 주세요.',
      });
    }

    if (durationSeconds !== null) {
      const creditsNeeded = Math.max(Math.ceil(durationSeconds / 60), 1);
      if (req.user.credits < creditsNeeded) {
        completeTiming(req, res, 'insufficient_credits_before_transcription');
        return res.status(402).json({
          error: `변환 가능 시간이 부족합니다. 필요: ${creditsNeeded}분, 보유: ${req.user.credits}분`,
          creditsNeeded,
          creditsHave: req.user.credits,
        });
      }
    }

    if (diarize) {
      if (durationSeconds > DIARIZATION_MAX_AUDIO_SECONDS) {
        completeTiming(req, res, 'diarization_duration_limit');
        return res.status(400).json({
          error: diarizationDurationLimitMessage(),
        });
      }

      const creditsNeeded = Math.max(Math.ceil(durationSeconds / 60), 1);
      const compressionStartedAt = performance.now();
      let queuedAudio;
      try {
        queuedAudio = await prepareDiarizationAudioForStorage({
          buffer,
          originalname,
          contentType: req.file.mimetype,
        });
      } finally {
        req.transcriptionTiming.compressionMs = performance.now() - compressionStartedAt;
      }
      const queued = await enqueueDiarizationJob({
        userId: req.user.id,
        filename: originalname,
        storageFilename: queuedAudio.filename,
        buffer: queuedAudio.buffer,
        contentType: queuedAudio.contentType,
        language,
        polishMode,
        durationSeconds,
        creditsNeeded,
      });

      if (!queued) {
        completeTiming(req, res, 'insufficient_credits_when_queuing_diarization');
        return res.status(402).json({
          error: `변환 가능 시간이 부족합니다. 필요: ${creditsNeeded}분, 보유: ${req.user.credits}분`,
          creditsNeeded,
          creditsHave: req.user.credits,
        });
      }

      console.log(`[diarization.job] 유저 ${req.user.email}: ${creditsNeeded}크레딧 예약 (${queued.creditsRemaining} 남음), job=${queued.jobId}`);
      completeTiming(req, res, 'diarization_queued');
      return res.status(202).json({
        jobId: queued.jobId,
        status: 'queued',
        creditsUsed: queued.creditsUsed,
        creditsRemaining: queued.creditsRemaining,
        diarize: true,
      });
    }

    const transcriptionStartedAt = performance.now();
    const result = await transcribe(buffer, originalname, language, { durationSeconds });
    req.transcriptionTiming.transcriptionMs = performance.now() - transcriptionStartedAt;
    req.transcriptionTiming.compressionMs = result.timings?.compressionMs;
    req.transcriptionTiming.splitMs = result.timings?.splitMs;
    req.transcriptionTiming.scribeMs = result.timings?.scribeMs;
    req.transcriptionTiming.openaiMs = result.timings?.openaiMs;
    req.transcriptionTiming.openaiAggregateMs = result.timings?.openaiAggregateMs;
    req.transcriptionTiming.openaiAttempts = result.timings?.openaiAttempts;
    req.transcriptionTiming.preconvertedM4a = result.timings?.preconvertedM4a;
    req.transcriptionTiming.parallelChunkTimings = result.timings?.chunkTimings;
    req.transcriptionTiming.chunkCount = result.timings?.chunkCount;
    req.transcriptionTiming.language = result.language;
    req.transcriptionTiming.segmentCount = result.segments.length;

    // 오디오 길이 → 크레딧 필요량 (1분당 1크레딧, 최소 1)
    const lastSegment = result.segments[result.segments.length - 1];
    const totalSeconds = durationSeconds ?? (lastSegment ? lastSegment.end : 0);
    const audioMinutes = Math.ceil(totalSeconds / 60);
    const creditsNeeded = Math.max(audioMinutes, 1);

    // 2단계: 사용 기한이 빠른 크레딧부터 차감하고 사용 로그까지 한 트랜잭션으로 확정한다.
    const creditStartedAt = performance.now();
    const { data: creditData, error: deductErr } = await supabaseAdmin.rpc('consume_transcription_credits', {
      p_user_id: req.user.id,
      p_credits: creditsNeeded,
      p_operation_id: req.requestId,
      p_audio_minutes: parseFloat((totalSeconds / 60).toFixed(1)),
      p_description: `${originalname} (${(totalSeconds / 60).toFixed(1)}분)`,
    });
    req.transcriptionTiming.creditMs = performance.now() - creditStartedAt;
    req.transcriptionTiming.usageLogMs = 0;

    if (deductErr) {
      console.error(`[transcribe] 크레딧 차감 DB 오류 — user_id: ${req.user.id}, creditsNeeded: ${creditsNeeded}`, deductErr.message);
      completeTiming(req, res, 'credit_error');
      return res.status(500).json({ error: '변환 시간 처리 중 오류가 발생했습니다.' });
    }

    const creditResult = Array.isArray(creditData) ? creditData[0] : creditData;
    if (!creditResult) {
      completeTiming(req, res, 'insufficient_credits_after_transcription');
      return res.status(402).json({
        error: `변환 가능 시간이 부족합니다. 필요: ${creditsNeeded}분, 보유: ${req.user.credits}분`,
        creditsNeeded,
        creditsHave: req.user.credits,
      });
    }

    const newCredits = creditResult.credits_remaining;

    console.log(`[transcribe] 유저 ${req.user.email}: ${creditsNeeded}크레딧 차감 (${newCredits} 남음)`);

    // 한국어 맞춤법·띄어쓰기 교정 적용
    const processedResult = polishMode === 'grammar'
      ? await processTranscriptionSegments(result.segments, result.language, { polishMode: 'grammar', audioBuffer: buffer, originalname })
      : await processTranscriptionSegments(result.segments, result.language, { audioBuffer: buffer, originalname });
    const processedSegments = processedResult.segments;
    req.transcriptionTiming.correctionTimings = processedResult.correctionTimings;
    req.transcriptionTiming.correctionMs = processedResult.correctionMs;
    req.transcriptionTiming.grammarPolishTimings = processedResult.grammarPolish?.metrics;

    const processedText = joinSegmentText(processedSegments);

    // 변환 이력 기록
    const historyStartedAt = performance.now();
    // Whisper가 'ko'와 'korean'을 섞어 주므로 저장 전에 표준 코드로 맞춘다.
    const resultLanguage = normalizeLanguage(result.language);

    const { data: logRow, error: logErr } = await supabaseAdmin.from('transcription_logs').insert({
      user_id: req.user.id,
      filename: originalname,
      duration_seconds: totalSeconds,
      language: resultLanguage,
      segments_count: processedSegments.length,
      text_preview: processedText.slice(0, 200),
      segments: processedSegments,
    })
      .select('id')
      .maybeSingle();
    req.transcriptionTiming.historyMs = performance.now() - historyStartedAt;
    if (logErr) console.error('[transcription_logs] 기록 실패:', logErr.message);

    completeTiming(req, res, 'success');
    res.json({
      text: processedText,
      segments: processedSegments,
      durationSeconds,
      language: resultLanguage,
      // 편집기가 다듬은 자막을 되돌려 저장할 대상.
      transcriptionLogId: logRow?.id ?? null,
      creditsUsed: creditsNeeded,
      creditsRemaining: newCredits,
      diarize,
      ...(processedResult.grammarPolish ? { grammarPolish: processedResult.grammarPolish } : {}),
    });
  } catch (err) {
    console.error('[transcribe]', err.message);
    completeTiming(req, res, 'error');
    if (err.code === 'CONFIGURATION') return res.status(503).json({ error: err.message, code: err.code });
    if (err.code === 'CONNECTION') return res.status(503).json({ error: err.message, retryable: true });
    if (err.code === 'QUOTA') return res.status(503).json({ error: err.message });
    if (err.code === 'RATELIMIT') return res.status(429).json({ error: err.message });
    if (err.message.includes('지원하지 않는 파일')) return res.status(415).json({ error: err.message });
    if (err.code === DIARIZATION_DURATION_LIMIT_CODE) return res.status(400).json({ error: err.message });
    if (err.code === 'DIARIZATION_STORAGE_LIMIT') return res.status(413).json({ error: err.message });
    if (err.message.includes('Whisper API') || err.message.includes('Diarize API')) return res.status(502).json({ error: err.message });
    res.status(500).json({ error: '변환 중 오류가 발생했습니다.' });
  }
});

export default router;
