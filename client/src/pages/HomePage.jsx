import { useState, useRef, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useTranscription } from '../contexts/TranscriptionContext.jsx';
import AuthModal from '../components/AuthModal.jsx';
import BatchTranscriptionPanel from '../components/BatchTranscriptionPanel.jsx';
import PremiereCuts, { getPremiereIssue } from '../components/PremiereCuts.jsx';
import { useBatchTranscription } from '../contexts/BatchTranscriptionContext.jsx';
import { readPendingOperation } from '../utils/transcription-operation.js';
import {
  DIARIZATION_MAX_MINUTES,
  UPLOAD_ACCEPT,
  shouldOptimizeWavUpload,
  validatePreparedUploadFile,
  validateUploadFile,
} from '../utils/upload-validation.js';
import { optimizeLargeWavForUpload } from '../utils/wav-optimization.js';

function formatMegabytes(bytes) {
  return (bytes / 1024 / 1024).toFixed(2);
}

function getAudioDuration(file) {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const audio = document.createElement('audio');
    const cleanup = () => {
      URL.revokeObjectURL(objectUrl);
      audio.removeAttribute('src');
      audio.load();
    };
    const timeoutId = window.setTimeout(() => {
      cleanup();
      resolve(null);
    }, 10_000);

    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      window.clearTimeout(timeoutId);
      const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : null;
      cleanup();
      resolve(duration);
    };
    audio.onerror = () => {
      window.clearTimeout(timeoutId);
      cleanup();
      resolve(null);
    };
    audio.src = objectUrl;
  });
}

export default function HomePage() {
  const { user } = useAuth();
  const {
    status,
    progress,
    error: transcriptionError,
    activeJobId,
    activeOperationKey,
    result,
    isBusy,
    isCancelling,
    startTranscription,
    cancelDiarization,
    cancelOperation,
    retryOperationStatus,
    startNewOperation,
    clearError,
    openResult,
  } = useTranscription();
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [file, setFile] = useState(null);
  const [sourceFile, setSourceFile] = useState(null);
  const [language, setLanguage] = useState('');
  const [polishMode, setPolishMode] = useState('preserve');
  const [formError, setFormError] = useState('');
  const [isDragOver, setIsDragOver] = useState(false);
  const [diarize, setDiarize] = useState(false);
  const [estimatedCredits, setEstimatedCredits] = useState(null);
  const [durationSeconds, setDurationSeconds] = useState(null);
  const [premiere, setPremiere] = useState(null);
  const [isReadingDuration, setIsReadingDuration] = useState(false);
  const [isPreparingFile, setIsPreparingFile] = useState(false);
  const [preparationProgress, setPreparationProgress] = useState(0);
  const [optimizationResult, setOptimizationResult] = useState(null);

  const fileInputRef = useRef(null);
  const fileSelectionRef = useRef(0);
  const optimizationAbortRef = useRef(null);
  const navigate = useNavigate();
  const location = useLocation();
  const batchState = useBatchTranscription();
  const requestedMode = new URLSearchParams(location.search).get('mode');
  const mode = requestedMode === 'batch' || (!requestedMode && Boolean(batchState?.batch)) ? 'batch' : 'single';
  useEffect(() => {
    setPremiere(null);
  }, [user?.id, mode, diarize, isBusy]);
  useEffect(() => {
    if (!user?.id) return;
    const pending = readPendingOperation(localStorage, user.id);
    setPolishMode(pending?.polishMode === 'grammar' ? 'grammar' : 'preserve');
  }, [user?.id, activeOperationKey]);
  const modeButtons = <div className="transcription-modes" aria-label="변환 방식"><button type="button" className={`button button--${mode === 'single' ? 'primary' : 'secondary'}`} aria-pressed={mode === 'single'} onClick={() => navigate('/transcribe?mode=single', { replace: true })}>파일 하나 변환</button><button type="button" className={`button button--${mode === 'batch' ? 'primary' : 'secondary'}`} aria-pressed={mode === 'batch'} onClick={() => navigate('/transcribe?mode=batch', { replace: true })}>사람별 오디오 묶음</button></div>;

  useEffect(() => {
    if (!user && location.state?.openAuth) {
      setShowAuthModal(true);
      navigate('/transcribe', { replace: true, state: null });
    }
  }, [location.state, navigate, user]);

  useEffect(() => () => {
    optimizationAbortRef.current?.abort();
  }, []);

  async function selectFile(selected) {
    setPremiere(null);
    optimizationAbortRef.current?.abort();
    optimizationAbortRef.current = null;

    const validationError = validateUploadFile(selected);
    if (validationError) {
      fileSelectionRef.current += 1;
      setFile(null);
      setSourceFile(null);
      setEstimatedCredits(null);
      setDurationSeconds(null);
      setIsReadingDuration(false);
      setIsPreparingFile(false);
      setPreparationProgress(0);
      setOptimizationResult(null);
      setFormError(validationError);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const selectionId = ++fileSelectionRef.current;
    setFile(null);
    setSourceFile(selected);
    setEstimatedCredits(null);
    setDurationSeconds(null);
    setIsReadingDuration(true);
    setIsPreparingFile(false);
    setPreparationProgress(0);
    setOptimizationResult(null);
    setFormError('');
    clearError();

    const durationPromise = getAudioDuration(selected);

    try {
      let preparedFile = selected;

      if (shouldOptimizeWavUpload(selected)) {
        const abortController = new AbortController();
        optimizationAbortRef.current = abortController;
        setIsPreparingFile(true);

        const optimized = await optimizeLargeWavForUpload(selected, {
          signal: abortController.signal,
          onProgress: (progress) => {
            if (selectionId === fileSelectionRef.current) {
              setPreparationProgress(progress);
            }
          },
        });
        if (selectionId !== fileSelectionRef.current) return;

        preparedFile = optimized.file;
        setOptimizationResult(optimized.metadata);
      }

      const preparedValidationError = validatePreparedUploadFile(preparedFile);
      if (preparedValidationError) throw new Error(preparedValidationError);
      if (selectionId !== fileSelectionRef.current) return;

      setFile(preparedFile);
      const duration = await durationPromise;
      if (selectionId !== fileSelectionRef.current) return;

      if (duration !== null) {
        setDurationSeconds(duration);
        setEstimatedCredits(Math.max(Math.ceil(duration / 60), 1));
      }
    } catch (error) {
      if (error?.name === 'AbortError' || selectionId !== fileSelectionRef.current) return;
      setFile(null);
      setFormError(error?.message || 'WAV 파일을 업로드할 수 있도록 준비하지 못했습니다.');
    } finally {
      if (selectionId === fileSelectionRef.current) {
        optimizationAbortRef.current = null;
        setIsPreparingFile(false);
        setIsReadingDuration(false);
      }
    }
  }

  function handleDragOver(e) {
    e.preventDefault();
    setIsDragOver(true);
  }

  function handleDragLeave() {
    setIsDragOver(false);
  }

  function handleDrop(e) {
    e.preventDefault();
    setIsDragOver(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped) selectFile(dropped);
  }

  function handleFileChange(e) {
    const selected = e.target.files[0];
    if (selected) selectFile(selected);
  }

  function handleRemoveFile(e) {
    e.stopPropagation();
    setPremiere(null);
    optimizationAbortRef.current?.abort();
    optimizationAbortRef.current = null;
    fileSelectionRef.current += 1;
    setFile(null);
    setSourceFile(null);
    setEstimatedCredits(null);
    setDurationSeconds(null);
    setIsReadingDuration(false);
    setIsPreparingFile(false);
    setPreparationProgress(0);
    setOptimizationResult(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    setFormError('');
    clearError();
  }

  async function handleSubmit() {
    if (submitDisabled) return;

    const validationError = validatePreparedUploadFile(file);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    if (!user) {
      setFormError('로그인이 필요합니다. 좌측 사이드바에서 로그인해주세요.');
      return;
    }

    if (estimatedCredits !== null && user.credits < estimatedCredits) {
      setFormError(`변환 가능 시간이 부족합니다. 필요: ${estimatedCredits}분, 보유: ${user.credits}분. 결제 페이지에서 충전해주세요.`);
      return;
    }

    setFormError('');
    clearError();
    await startTranscription({ file, language, diarize, polishMode, premiere: attachXml ? premiere : null, durationSeconds });
  }

  async function handleCancelDiarizationJob() {
    if (!activeJobId || isCancelling) return;
    if (!window.confirm('진행 중인 다화자 작업을 취소하고 예약한 변환 시간을 환불할까요?')) return;
    await cancelDiarization();
  }

  const isProcessing = status === 'queued' || status === 'processing';
  const displayError = formError || transcriptionError;
  const displayFile = sourceFile || file;
  const attachXml = Boolean(user?.id && file && !diarize && !activeOperationKey && !isBusy);
  const premiereIssue = attachXml && premiere && getPremiereIssue(premiere, durationSeconds, true);
  const submitDisabled = !file || isBusy || isPreparingFile || Boolean(premiereIssue) || Boolean(attachXml && premiere && isReadingDuration);

  if (mode === 'batch') return <div className="upload-workspace">{modeButtons}<BatchTranscriptionPanel onLogin={() => setShowAuthModal(true)} /><AuthModal isOpen={showAuthModal} onClose={() => setShowAuthModal(false)} /></div>;

  return (
    <div className="upload-workspace">
      {modeButtons}
      <header className="workspace-heading">
        <p className="workspace-kicker">NEW TRANSCRIPTION</p>
        <h1 className="workspace-title">새 자막 만들기</h1>
        <p className="workspace-description">
          음성이나 영상 파일을 올리면 편집 가능한 텍스트와 자막으로 변환합니다.
        </p>
      </header>

      {/* 드래그앤드롭 영역 */}
      <div
        className="card upload-dropzone"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={{
          borderColor: isDragOver ? 'var(--gradient-start)' : 'var(--border-color)',
        }}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={UPLOAD_ACCEPT}
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />

        {displayFile ? (
          <div className="selected-file">
            <p className="selected-file__name">
              {displayFile.name}
            </p>
            <p className="selected-file__size">
              {formatMegabytes(displayFile.size)} MB
            </p>

            {isPreparingFile && (
              <div className="wav-preparation" role="status" aria-live="polite">
                <div className="wav-preparation__status">
                  <span className="wav-preparation__spinner" aria-hidden="true" />
                  <span>대용량 WAV 최적화 중... {preparationProgress}%</span>
                </div>
                <progress max="100" value={preparationProgress} aria-label="WAV 최적화 진행률" />
                <p>브라우저에서 먼저 처리하며 아직 업로드되거나 차감되지 않았습니다.</p>
              </div>
            )}

            {!isPreparingFile && optimizationResult && (
              <p className="wav-preparation-complete" role="status">
                업로드 준비 완료 · {formatMegabytes(optimizationResult.inputBytes)}MB → {formatMegabytes(optimizationResult.outputBytes)}MB
              </p>
            )}

            {!isPreparingFile && isReadingDuration ? (
              <p role="status" style={{ color: 'var(--text-muted)', fontSize: '0.875rem', marginBottom: '12px' }}>
                예상 사용 시간을 확인 중입니다...
              </p>
            ) : !isPreparingFile && estimatedCredits !== null ? (
              <p style={{ color: user && user.credits < estimatedCredits ? '#FF6B6B' : 'var(--gradient-start)', fontSize: '0.875rem', marginBottom: '12px' }}>
                예상 사용 시간: {estimatedCredits}분 · 보유: {user ? user.credits : 0}분
              </p>
            ) : null}
            <button
              onClick={handleRemoveFile}
              style={{
                background: 'none',
                border: '1px solid var(--border-color)',
                color: 'var(--text-secondary)',
                padding: '6px 16px',
                borderRadius: '8px',
                cursor: 'pointer',
                fontSize: '0.875rem',
              }}
            >
              파일 제거
            </button>
          </div>
        ) : (
          <button
            className="upload-dropzone__button"
            type="button"
            onClick={() => {
              if (!user) {
                setFormError('로그인이 필요합니다.');
                setShowAuthModal(true);
                return;
              }
              fileInputRef.current.click();
            }}
          >
            <span className="upload-mark" aria-hidden="true">↑</span>
            <span className="upload-title">파일을 끌어놓거나 눌러서 선택</span>
            <span className="upload-support">
              MP3·M4A·영상 최대 150MB · WAV 원본 최대 500MB
              <br />대용량 WAV는 업로드 전에 자동 최적화합니다
            </span>
            <span className="upload-credit-rule">음성 1분당 변환 시간 1분을 사용합니다</span>
          </button>
        )}
      </div>

      {!diarize && <PremiereCuts key={`${user?.id}:${fileSelectionRef.current}`} beforeUpload
        disabled={!attachXml} hasAudio={Boolean(displayFile)} loginRequired={!user?.id}
        selection={premiere} onChange={setPremiere} durationSeconds={durationSeconds} />}

      <section className="conversion-options" aria-label="변환 옵션">
      <div className="conversion-options__field">
        <label htmlFor="transcription-language">
          언어 선택
        </label>
        <select
          id="transcription-language"
          value={language}
          onChange={(e) => setLanguage(e.target.value)}
          style={{
            width: '100%',
            padding: '10px 14px',
            background: 'var(--bg-tertiary)',
            border: '1px solid var(--border-color)',
            borderRadius: 'var(--border-radius)',
            color: 'var(--text-primary)',
            fontFamily: 'var(--font-family)',
            fontSize: '0.95rem',
            cursor: 'pointer',
          }}
        >
          <option value="">자동 감지</option>
          <option value="ko">한국어</option>
          <option value="en">영어</option>
          <option value="ja">일본어</option>
          <option value="zh">중국어</option>
        </select>
      </div>

      <fieldset className="conversion-options__field" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend>한국어 자막</legend>
        <label><input type="radio" name="polish-mode" value="preserve" checked={polishMode === 'preserve'} disabled={Boolean(activeOperationKey)} onChange={() => setPolishMode('preserve')} /> 변환 전 원문 보존 (기존 맞춤법 교정)</label>
        <label><input type="radio" name="polish-mode" value="grammar" checked={polishMode === 'grammar'} disabled={Boolean(activeOperationKey)} onChange={() => setPolishMode('grammar')} /> 문장 다듬기</label>
        <p className="batch-note">원문의 의미를 살리며 문장을 자연스럽게 다듬고, 자막 구간은 유지합니다.</p>
      </fieldset>

      <label className={diarize ? 'speaker-toggle is-active' : 'speaker-toggle'}>
        <input
          type="checkbox"
          checked={diarize}
          disabled={Boolean(activeOperationKey)}
          onChange={(event) => setDiarize(event.target.checked)}
        />
        <div>
          <p style={{ color: 'var(--text-primary)', fontWeight: 600, fontSize: '0.95rem', margin: 0, marginBottom: '4px' }}>
            인물 여러 명
          </p>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.875rem', margin: 0, lineHeight: '1.5' }}>
            인물이 여러 명일 때 체크하면 텍스트에서 색깔로 자동 구분합니다
          </p>
          {diarize && (
            <p style={{ color: 'var(--gradient-start)', fontSize: '0.875rem', margin: 0, marginTop: '4px' }}>
              최대 {DIARIZATION_MAX_MINUTES}분 지원 · 일반 변환보다 시간이 더 소요됩니다
            </p>
          )}
        </div>
      </label>
      </section>

      {/* 변환 버튼 */}
      <button
        className="gradient-btn conversion-submit"
        onClick={handleSubmit}
        disabled={submitDisabled}
        style={{
          opacity: submitDisabled ? 0.5 : 1,
          cursor: submitDisabled ? 'not-allowed' : 'pointer',
        }}
      >
        {isPreparingFile
          ? `WAV 준비 중... ${preparationProgress}%`
          : status === 'uploading'
            ? progress
            : isProcessing
              ? 'PROCESSING'
              : activeOperationKey ? '같은 작업 다시 시도' : '변환 시작'}
      </button>

      {status === 'uploading' && (
        <p className="transcription-upload-status" role="status" aria-live="polite">
          {progress}
        </p>
      )}

      {isProcessing && (
        <section className="transcription-processing" role="status" aria-live="polite" aria-atomic="true">
          <div className="transcription-processing__heading">
            <span className="transcription-processing__spinner" aria-hidden="true" />
            <div>
              <p className="transcription-processing__label">PROCESSING</p>
              <h2>{progress}</h2>
            </div>
          </div>
          <p className="transcription-processing__notice">
            변환이 완료되면 알림을 보내드립니다.
          </p>
          <p className="transcription-processing__detail">
            다른 메뉴로 이동해도 변환은 계속됩니다.
          </p>
          {(activeJobId || activeOperationKey) && (
            <button
              type="button"
              className="transcription-processing__cancel"
              onClick={activeOperationKey ? cancelOperation : handleCancelDiarizationJob}
              disabled={isCancelling}
            >
              {isCancelling ? '취소 처리 중...' : '작업 취소'}
            </button>
          )}
        </section>
      )}

      {status === 'completed' && result && (
        <section className="transcription-complete-inline" role="status">
          <div>
            <strong>변환이 완료되었습니다.</strong>
            <p>결과 화면에서 자막을 확인하고 내려받을 수 있습니다.</p>
          </div>
          <button type="button" className="button button--primary" onClick={openResult}>
            결과 보기
          </button>
        </section>
      )}

      {(status === 'recovery' || status === 'completed') && (
        <div className="transcription-complete-inline">
          {activeOperationKey && <button type="button" className="button" onClick={retryOperationStatus}>작업 상태 다시 확인</button>}
          {activeOperationKey && <button type="button" className="button" disabled={isCancelling} onClick={cancelOperation}>작업 취소</button>}
          <button type="button" className="button" disabled={Boolean(activeOperationKey)} onClick={startNewOperation}>새 변환 시작</button>
        </div>
      )}
      {/* 에러 메시지 */}
      {displayError && (
        <div style={{ marginTop: '16px', textAlign: 'center' }}>
          <p role="alert" style={{ color: '#FF6B72', fontSize: '0.9rem' }}>{displayError}</p>
          {(displayError.includes('시간이 부족') || displayError.includes('충전')) && (
            <button
              onClick={() => navigate('/payment')}
              style={{
                marginTop: '12px',
                background: 'var(--accent)',
                color: '#071009',
                border: 'none',
                borderRadius: 'var(--border-radius)',
                padding: '10px 24px',
                fontFamily: 'var(--font-family)',
                fontWeight: 600,
                fontSize: '0.95rem',
                cursor: 'pointer',
              }}
            >
              변환 시간 충전하기
            </button>
          )}
          {displayError.includes('연결') && (
            <button
              onClick={handleSubmit}
              style={{
                marginTop: '12px',
                background: 'var(--gradient)',
                color: '#0A0A0F',
                border: 'none',
                borderRadius: 'var(--border-radius)',
                padding: '10px 24px',
                fontFamily: 'var(--font-family)',
                fontWeight: 600,
                fontSize: '0.95rem',
                cursor: 'pointer',
              }}
            >
              다시 시도
            </button>
          )}
        </div>
      )}
      <AuthModal isOpen={showAuthModal} onClose={() => setShowAuthModal(false)} />
    </div>
  );
}

