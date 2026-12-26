import { useEffect, useRef, useState } from 'react';
import { formatSegmentTime } from '../utils/format-segment-time.js';
import {
  formatSubtitleTimeInput, getSubtitleTimingCandidate, getSubtitleTimingReviewGroup,
  isScribeTimingMissing, isScribeTimingRepair, nudgeSubtitleTimeInput, parseSubtitleTimeInput,
  restoreSubtitleTiming, scribeTimingReason, validateSubtitleTimingBatch, orderedTimingRows, isPriorityPoint,
} from '../utils/subtitle-review.js';
import { buildLocalWaveform, getLocalWaveformWindow } from '../utils/local-waveform.js';
import './missing-timing-review.css';

const entryFor = (segments, index, timingEnabled) => ({ index, base: segments[index],
  editable: timingEnabled || isScribeTimingRepair(segments[index]),
  startInput: formatSubtitleTimeInput(segments[index].start, { isStart: true }),
  endInput: formatSubtitleTimeInput(segments[index].end),
});
const toUpdates = (entries) => entries.filter(entry => entry.editable && (isScribeTimingMissing(entry.base)
  || entry.startInput !== formatSubtitleTimeInput(entry.base.start, { isStart: true })
  || entry.endInput !== formatSubtitleTimeInput(entry.base.end))).map(entry => ({ ...entry,
  start: parseSubtitleTimeInput(entry.startInput), end: parseSubtitleTimeInput(entry.endInput),
}));

export default function MissingTimingReview({ segments, rows, sourceAudio, session, disabled,
  timingEnabled, onPlayRange, onStop, onApply, onRestore, onSave }) {
  const [review, setReview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [looping, setLooping] = useState(false);
  const [waveformState, setWaveformState] = useState(null);
  const [undo, setUndo] = useState(null);
  const [savePending, setSavePending] = useState(false);
  const dialogRef = useRef(null), returnFocusRef = useRef(null), latestRef = useRef(null);
  const actionTicket = useRef(0);
  latestRef.current = { segments, session, sourceAudio };
  const visibleReview = review?.session === session ? review : null;
  const stale = Boolean(visibleReview && visibleReview.entries.some(entry => segments[entry.index] !== entry.base));
  const waveform = waveformState && waveformState.file === sourceAudio?.file ? waveformState.waveform : null;
  const waveformMessage = waveformState && waveformState.file === sourceAudio?.file ? waveformState.message : '';

  useEffect(() => {
    actionTicket.current++;
    setReview(null); setUndo(null); setError(''); setNotice(''); setLooping(false); setBusy(false); setSavePending(false);
  }, [session]);
  useEffect(() => () => { actionTicket.current++; }, []);
  useEffect(() => {
    setLooping(false);
  }, [sourceAudio?.url, sourceAudio?.ready]);
  useEffect(() => {
    if (!visibleReview) return;
    const dialog = dialogRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialog?.querySelector('button')?.focus();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (returnFocusRef.current && returnFocusRef.current.isConnected !== false) returnFocusRef.current.focus();
      else document.getElementById('missing-timing-start')?.focus();
    };
  }, [Boolean(visibleReview), session]);
  useEffect(() => {
    if (!visibleReview) return;
    if (dialogRef.current) dialogRef.current.scrollTop = 0;
    dialogRef.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [visibleReview?.index]);
  useEffect(() => {
    const file = sourceAudio?.file;
    if (!file || !visibleReview) return;
    if (waveformState?.file === file && waveformState.waveform) return;
    let alive = true, context;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) { setWaveformState({ file, message: '이 브라우저는 로컬 파형 표시를 지원하지 않습니다. 원본 재생은 계속 사용할 수 있습니다.' }); return; }
    if (file.size > 96 * 1024 * 1024) { setWaveformState({ file, message: '96MB를 넘는 원본은 파형을 생략합니다. 원본 플레이어로 들으며 검토해 주세요.' }); return; }
    setWaveformState({ file, message: '이 창에서 파형을 읽는 중…' });
    (async () => {
      try {
        context = new AudioContext();
        const decoded = await context.decodeAudioData(await file.arrayBuffer());
        if (!alive) return;
        const waveform = buildLocalWaveform(decoded);
        if (alive) setWaveformState({ file, waveform, message: '' });
      } catch {
        if (alive) setWaveformState({ file, message: '이 원본의 파형을 읽지 못했습니다. 원본 플레이어로 들으며 검토해 주세요.' });
      } finally { context?.close().catch(() => {}); }
    })();
    return () => { alive = false; context?.close().catch(() => {}); };
  }, [sourceAudio?.file, Boolean(visibleReview)]);

  const open = (index, focusElement = null) => {
    if (!segments[index]) return;
    onStop(); setLooping(false); setError(''); setNotice('');
    if (focusElement) returnFocusRef.current = focusElement;
    setReview({ index, session, entries: getSubtitleTimingReviewGroup(segments, index).map(i => entryFor(segments, i, timingEnabled)) });
    if (sourceAudio?.ready) onPlayRange(index, segments[index], session, { start: segments[index].start, end: segments[index].end, paddingSeconds: 3 });
  };
  const close = () => { if (busy) return; onStop(); setLooping(false); setReview(null); setError(''); };
  const change = (index, update) => {
    if (busy || stale) return;
    onStop(); setLooping(false); setError(''); setNotice('');
    setReview(current => current && ({ ...current, entries: current.entries.map(entry => entry.index === index ? { ...entry, ...update } : entry) }));
  };
  const nudge = (entry, field, direction) => {
    const key = `${field}FrameOffset`;
    const previous = entry[key] || { input: entry[`${field}Input`], frames: 0 };
    let offset = { input: previous.input, frames: previous.frames + direction };
    const value = nudgeSubtitleTimeInput(offset.input, offset.frames);
    if (value === '0.000' && direction < 0) offset = { input: value, frames: 0 };
    change(entry.index, { [`${field}Input`]: value, [key]: offset });
  };
  const preview = (entry, repeat) => {
    const start = parseSubtitleTimeInput(entry.startInput), end = parseSubtitleTimeInput(entry.endInput);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) { setError('들을 범위의 시작과 끝을 먼저 확인해 주세요.'); return; }
    setError(''); setLooping(repeat);
    onPlayRange(entry.index, entry.base, session, { start, end, paddingSeconds: 3, loop: repeat });
  };
  const addNeighbor = (direction) => {
    const index = direction < 0 ? visibleReview.entries[0].index - 1 : visibleReview.entries.at(-1).index + 1;
    if (!segments[index]) return;
    const entry = entryFor(segments, index, timingEnabled);
    setReview(current => ({ ...current, entries: direction < 0 ? [entry, ...current.entries] : [...current.entries, entry] }));
    setError('');
  };
  const apply = async () => {
    if (!visibleReview || busy || disabled || stale) return;
    const updates = toUpdates(visibleReview.entries);
    const validation = validateSubtitleTimingBatch(segments, updates, { durationSeconds: sourceAudio?.duration });
    if (validation.error) { setError(validation.error); return; }
    const ticket = ++actionTicket.current, capturedSession = session;
    setBusy(true); setError(''); onStop(); setLooping(false);
    try {
      const outcome = await onApply(updates, session);
      if (ticket !== actionTicket.current || latestRef.current.session !== capturedSession) return;
      if (outcome?.error) {
        if (outcome.applied) { setSavePending(true); setReview(current => current && ({ ...current, entries: current.entries.map(entry => entryFor(outcome.segments, entry.index, timingEnabled)) })); }
        if (outcome.undo) setUndo(outcome.undo);
        setError(outcome.error); return;
      }
      setSavePending(false);
      setUndo(outcome.undo);
      const current = outcome.segments;
      const pending = orderedTimingRows(current);
      const priority = isPriorityPoint(pending[0]?.segment);
      const target = pending.find(item => item.index > visibleReview.index
        && (!priority || isPriorityPoint(item.segment)))?.index ?? pending[0]?.index ?? -1;
      if (target >= 0) {
        setReview({ index: target, session, entries: getSubtitleTimingReviewGroup(current, target).map(i => entryFor(current, i, timingEnabled)) });
        setNotice(`저장·확인 완료. 다음 문제 #${target + 1}로 이동했습니다.`);
        if (sourceAudio?.ready) onPlayRange(target, current[target], session, { start: current[target].start, end: current[target].end, paddingSeconds: 3 });
      } else { setReview(null); setNotice('모든 미확정 대사의 시간을 확인하고 저장했습니다.'); }
    } catch (failure) { if (ticket === actionTicket.current) setError(failure.message || '저장하지 못했습니다. 입력을 유지했습니다.'); }
    finally { if (ticket === actionTicket.current) setBusy(false); }
  };
  const restore = async (rollback = undo) => {
    if (!rollback || busy || disabled || rollback.session !== session) return;
    const ticket = ++actionTicket.current;
    setBusy(true); setError(''); onStop(); setLooping(false);
    try {
      const outcome = await onRestore(rollback, session);
      if (ticket !== actionTicket.current || latestRef.current.session !== session) return;
      if (outcome.error) { if (outcome.applied) { setSavePending(true); setUndo(null); setReview(null); } setError(outcome.error); return; }
      setSavePending(false); setUndo(null); setReview(null); setNotice('선택한 행의 시간을 원복하고 저장했습니다.');
    } catch (failure) { if (ticket === actionTicket.current) setError(failure.message || '원복 내용을 저장하지 못했습니다.'); }
    finally { if (ticket === actionTicket.current) setBusy(false); }
  };
  const restoreOriginal = () => {
    const entries = visibleReview.entries.filter(entry => entry.editable && entry.base.timingSource === 'manual' && entry.base.subtitleReview?.originalTiming)
      .map(entry => ({ index: entry.index, applied: entry.base, original: restoreSubtitleTiming(entry.base) }));
    if (!entries.length) return;
    return restore({ session, entries });
  };
  const retrySave = async () => {
    const ticket = ++actionTicket.current;
    setBusy(true);
    try { await onSave(); if (ticket === actionTicket.current) { setSavePending(false); setError(''); setNotice('편집 내용을 저장했습니다.'); } }
    catch (failure) { if (ticket === actionTicket.current) setError(failure.message); }
    finally { if (ticket === actionTicket.current) setBusy(false); }
  };
  const trapKeys = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); close(); return; }
    if (event.key !== 'Tab') return;
    const nodes = dialogRef.current?.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex="0"]');
    if (!nodes?.length) return;
    const first = nodes[0], last = nodes[nodes.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };
  const anchor = visibleReview?.entries.find(entry => entry.index === visibleReview.index);
  const anchorCandidate = anchor && getSubtitleTimingCandidate(anchor.base);
  const blockedReason = anchor && rows.find(row => row.index === anchor.index)?.blockedReason;
  const anchorStart = anchor ? parseSubtitleTimeInput(anchor.startInput) : 0;
  const anchorEnd = anchor ? parseSubtitleTimeInput(anchor.endInput) : 0;
  const viewStart = Math.max(0, (Number.isFinite(anchorStart) ? anchorStart : anchor?.base.start || 0) - 3);
  const viewEnd = Math.min(sourceAudio?.duration || Infinity, Math.max(viewStart + .01, Number.isFinite(anchorEnd) ? anchorEnd : anchor?.base.end || 0) + 3);
  const wavePoints = getLocalWaveformWindow(waveform, viewStart, viewEnd);
  const canRestore = undo?.session === session && undo.entries.every(entry => segments[entry.index] === entry.applied);
  const restorableRows = segments.flatMap((segment, index) => segment.timingSource === 'manual' && segment.subtitleReview?.originalTiming
    && (segment.start !== segment.subtitleReview.originalTiming.start || segment.end !== segment.subtitleReview.originalTiming.end)
    ? [{ segment, index }] : []);

  if (!rows.length && !undo && !notice && !restorableRows.length && !savePending) return null;
  return <section id="missing-timing-review" className="subtitle-review missing-timing-review" aria-label="시간 미확정 대사">
    {rows.length > 0 && <>
      <p role="alert">시간 미확정 대사 {rows.length}개는 SRT·ASS에서 제외됩니다. TXT에는 이 대사도 포함됩니다.</p>
      <p className="subtitle-review__hint">같은 시각의 대사와 이웃 구간을 함께 확인합니다. 원본을 연결하면 앞뒤 3초 반복 듣기와 로컬 파형을 사용할 수 있습니다.</p>
      {rows.some(item => isPriorityPoint(item.segment)) && <p className="subtitle-review__hint">
        구절 {rows.filter(item => isPriorityPoint(item.segment)).length}개를 짧은 응답·감탄보다 먼저 표시합니다. 원본 대사 순서는 유지됩니다.
      </p>}
      <button type="button" className="button button--secondary" id="missing-timing-start" onClick={event => open(rows[0].index, event.currentTarget)}>{isPriorityPoint(rows[0].segment) ? '구절부터 검수' : '첫 미확정부터 검수'}</button>
      <ul className="subtitle-review-groups__list">{rows.map(({ segment, index, blockedReason }) => <li key={index}>
        <p>{isPriorityPoint(segment) && <strong>구절 우선 · </strong>}#{index + 1} · {formatSegmentTime(segment.start)}　{segment.text}{getSubtitleTimingCandidate(segment)?.local && ' · 시간 후보 있음'}</p>
        <p className="subtitle-review__hint">{blockedReason || scribeTimingReason(segment) || '원음에서 발화 구간을 확인해 주세요.'}</p>
        <button id={`missing-timing-review-${index}`} type="button" className="result-editor-tip__link" onClick={event => open(index, event.currentTarget)}>#{index + 1} {blockedReason ? '겹친 구간 확인' : '시간 지정'}</button>
      </li>)}</ul>
    </>}
    {notice && <p role="status">{notice}</p>}
    {undo && <button id="missing-timing-undo" type="button" className="button button--secondary" disabled={busy || disabled || !canRestore} onClick={() => restore()}>직전 일괄 적용 원복·저장</button>}
    {restorableRows.length > 0 && <details><summary>수동 적용한 시간 원복 · {restorableRows.length}개 행</summary>
      {restorableRows.map(({ segment, index }) => <p key={index}>#{index + 1} · {segment.text} <button id={`timing-review-restored-${index}`} className="result-editor-tip__link" type="button" onClick={event => open(index, event.currentTarget)}>시간·원복 검토</button></p>)}
    </details>}
    {savePending && <button id="timing-review-retry-save" type="button" className="button button--secondary" disabled={busy} onClick={retrySave}>편집 저장 다시 시도</button>}
    {!visibleReview && error && <p role="alert" className="subtitle-review__error">{error}</p>}
    {visibleReview && <div className="timing-review-backdrop" onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className="timing-review-dialog" role="dialog" aria-modal="true" aria-labelledby="timing-review-title" ref={dialogRef} onKeyDown={trapKeys}>
        <header><div><p className="result-section-kicker">TIMING REVIEW</p><h3 id="timing-review-title">#{visibleReview.index + 1} 발화 시간 검수</h3></div>
          <button id="timing-review-close" type="button" className="icon-button" aria-label="시간 검수 닫기" disabled={busy} onClick={close}>×</button></header>
        <p className="subtitle-review__hint">사유: {blockedReason || scribeTimingReason(anchor.base) || '원음에서 발화 구간을 확인해 주세요.'} 시간을 자동으로 나누지 않습니다. 변경한 행과 미확정 행만 함께 저장합니다. 29.97fps의 1프레임은 약 0.033367초이며, 입력값만 밀리초 단위로 조정합니다.</p>
        {!sourceAudio?.ready && !blockedReason && <p role="status">모달을 닫고 아래 ‘원본 오디오로 검토하기’에서 이 변환의 원본을 연결해 주세요.</p>}
        {anchorCandidate && <p className="subtitle-review__hint">미확정 후보 {formatSegmentTime(anchorCandidate.start)}–{formatSegmentTime(anchorCandidate.end)}{anchorCandidate.version === 2 ? ' · 파형의 마지막 유성 프레임 중심 · 자동 확정 아님' : ' · 원음 확인 필요'}</p>}
        <div className="timing-review-waveform" aria-label="원본 로컬 파형">
          {wavePoints.length > 0 ? <svg viewBox="0 0 800 100" role="img" aria-label={`${formatSegmentTime(viewStart)}부터 ${formatSegmentTime(viewEnd)}까지 원본의 모든 채널 진폭 파형`}>
            <line x1="0" y1="50" x2="800" y2="50" className="timing-wave-center" />
            {wavePoints.map((point, index) => <line key={index} x1={(point.time - viewStart) / (viewEnd - viewStart) * 800} x2={(point.time - viewStart) / (viewEnd - viewStart) * 800} y1={50 - point.peak * 46} y2={50 + point.peak * 46} className="timing-wave-peak" />)}
            {[anchorStart, anchorEnd].filter(Number.isFinite).map((time, index) => <line key={`edge-${index}`} x1={(time - viewStart) / (viewEnd - viewStart) * 800} x2={(time - viewStart) / (viewEnd - viewStart) * 800} y1="0" y2="100" className="timing-wave-edge" />)}
          </svg> : <p role="status">{waveformMessage || '원본을 연결하면 이 창에서 파형을 표시합니다.'}</p>}
          <p className="subtitle-review__hint">{formatSegmentTime(viewStart)}–{formatSegmentTime(viewEnd)} · 진폭은 청취 보조이며 발화 정답이나 자동 시간 배정 근거가 아닙니다.</p>
        </div>
        <div className="timing-review-list">{visibleReview.entries.map(entry => {
          const candidate = getSubtitleTimingCandidate(entry.base);
          return <section key={entry.index} className={entry.index === visibleReview.index ? 'timing-review-row is-focused' : 'timing-review-row'}>
            <p><strong>#{entry.index + 1}</strong>{entry.base.speaker !== undefined && ` · 화자 ${Number(entry.base.speaker) + 1}`}　{entry.base.text}</p>
            <p className="subtitle-review__hint">현재 {formatSegmentTime(entry.base.start)}–{formatSegmentTime(entry.base.end)}{isScribeTimingMissing(entry.base) ? ' · 시간 미확정' : ' · 이웃 경계'}{!entry.editable && ' · 시간 변경 대상 아님'}</p>
            <div className="timing-review-fields">{['start', 'end'].map(field => <label key={field}>
              <span>{field === 'start' ? '시작' : '끝'} (초)</span><input id={`timing-batch-${field}-${entry.index}`} value={entry[`${field}Input`]} inputMode="decimal" disabled={!entry.editable || busy || stale} onChange={event => change(entry.index, { [`${field}Input`]: event.target.value, [`${field}FrameOffset`]: null })} />
              <span className="timing-review-nudge"><button type="button" aria-label={`#${entry.index + 1} ${field === 'start' ? '시작' : '끝'} 1프레임 앞으로`} disabled={!entry.editable || busy || stale} onClick={() => nudge(entry, field, -1)}>−1프레임</button>
                <button type="button" aria-label={`#${entry.index + 1} ${field === 'start' ? '시작' : '끝'} 1프레임 뒤로`} disabled={!entry.editable || busy || stale} onClick={() => nudge(entry, field, 1)}>+1프레임</button></span>
            </label>)}</div>
            <div className="timing-review-actions">
              {candidate && <button type="button" disabled={!entry.editable || busy || stale} className="button button--secondary" onClick={() => change(entry.index, { startInput: formatSubtitleTimeInput(candidate.start, { isStart: true }), endInput: formatSubtitleTimeInput(candidate.end), startFrameOffset: null, endFrameOffset: null })}>#{entry.index + 1} 후보 불러오기</button>}
              <button id={`timing-batch-listen-${entry.index}`} type="button" className="button button--secondary" disabled={!sourceAudio?.ready || busy || stale} onClick={() => preview(entry, false)}>앞뒤 3초 듣기</button>
              <button id={`timing-batch-loop-${entry.index}`} type="button" className="button button--secondary" disabled={!sourceAudio?.ready || busy || stale} onClick={() => preview(entry, true)}>앞뒤 3초 반복 듣기</button>
            </div>
          </section>;
        })}</div>
        <div className="timing-review-actions">
          <button type="button" className="button button--secondary" disabled={busy || stale || visibleReview.entries[0].index === 0} onClick={() => addNeighbor(-1)}>앞 행 추가</button>
          <button type="button" className="button button--secondary" disabled={busy || stale || visibleReview.entries.at(-1).index === segments.length - 1} onClick={() => addNeighbor(1)}>뒤 행 추가</button>
          <button id="timing-review-stop" type="button" className="button button--secondary" onClick={() => { onStop(); setLooping(false); }}>재생·반복 멈춤{looping ? ' · 반복 중' : ''}</button>
        </div>
        {stale && <p role="alert">검토 중 자막이 바뀌었습니다. 창을 닫고 현재 결과에서 다시 열어 주세요.</p>}
        {disabled && <p role="alert">전체 텍스트의 줄 수를 맞춘 뒤 시간을 적용해 주세요.</p>}
        {error && <p id="timing-batch-error" role="alert" className="subtitle-review__error">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <footer className="timing-review-actions">
          <button id="timing-batch-reset" type="button" className="button button--secondary" disabled={busy || stale} onClick={() => { onStop(); setLooping(false); setError(''); setReview(current => ({ ...current, entries: current.entries.map(entry => entryFor(segments, entry.index, timingEnabled)) })); }}>입력 되돌리기</button>
          {canRestore && <button type="button" className="button button--secondary" disabled={busy || disabled} onClick={() => restore()}>직전 적용 원복·저장</button>}
          {visibleReview.entries.some(entry => entry.editable && entry.base.timingSource === 'manual' && entry.base.subtitleReview?.originalTiming) && <button id="timing-batch-restore-original" type="button" className="button button--secondary" disabled={busy || disabled || stale} onClick={restoreOriginal}>이 행들 원시각 복원·저장</button>}
          {savePending && <button type="button" className="button button--secondary" disabled={busy} onClick={retrySave}>편집 저장 다시 시도</button>}
          <button id="timing-batch-apply" type="button" className="button" disabled={busy || disabled || stale || !sourceAudio?.ready} onClick={apply}>{busy ? '저장 중…' : '모든 입력 검증·저장 후 다음 문제'}</button>
        </footer>
      </div>
    </div>}
  </section>;
}
