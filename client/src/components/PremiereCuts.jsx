import { useEffect, useRef } from 'react';
import { formatSegmentTime } from '../utils/format-segment-time.js';
import { readPremiereXml } from '../utils/premiere-xml.js';
import './premiere-cuts.css';

const CONFIRM_RANGE = '오디오와 XML의 내보내기 범위를 확인해 주세요.';

// XML 길이는 시퀀스 전체다. 마지막 발화의 끝이나 분 단위 사용량으로 비교하지 않는다.
export function getPremiereIssue(selection, durationSeconds, beforeUpload = false) {
  if (!selection) return '';
  if (selection.reading) return 'XML을 읽고 있습니다…';
  if (selection.error) return selection.error;
  if (selection.sequence.recommendedTrack === null) return '상위 영상이나 전환과 겹치지 않는 컷이 없습니다. 다른 XML을 선택하거나 해제해 주세요.';
  if (!selection.track?.plan.cuts.length) return '컷이 있는 영상 트랙을 선택하거나 XML을 해제해 주세요.';
  if (Number.isFinite(durationSeconds) && durationSeconds > 0) {
    if (Math.abs(selection.sequence.duration - durationSeconds) > 0.25 + 1e-9) {
      return '길이가 0.25초 넘게 다릅니다. 같은 범위의 오디오와 XML을 선택해 주세요.';
    }
  } else if (!beforeUpload) {
    return '길이를 확인하려면 ‘원본 오디오로 검토하기’에서 이 변환의 원본을 연결해 주세요.';
  }
  return selection.confirmed ? '' : CONFIRM_RANGE;
}

export default function PremiereCuts({ selection, onChange, durationSeconds, disabled, beforeUpload = false, hasAudio = false, loginRequired = false }) {
  const fileInput = useRef(null);
  const request = useRef(0);
  useEffect(() => () => { request.current += 1; }, []);

  async function selectXml(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || disabled) return;
    const ticket = ++request.current;
    onChange({ reading: true });
    try {
      const sequence = await readPremiereXml(file);
      if (ticket !== request.current) return;
      const track = sequence.tracks.find((item) => item.number === sequence.recommendedTrack);
      onChange({ name: file.name, sequence, track, confirmed: false });
    } catch (error) {
      if (ticket === request.current) onChange({ error: error.message || 'XML을 읽지 못했습니다.' });
    }
  }

  const { sequence, track } = selection || {};
  const title = beforeUpload ? '프리미어 XML 추가' : '프리미어 컷 맞춤';
  const issue = getPremiereIssue(selection, durationSeconds, beforeUpload);
  const warning = issue && !selection.reading && issue !== CONFIRM_RANGE;
  return (
    <section className="premiere-cuts" aria-label={title}>
      <div className="premiere-cuts__heading">
        <strong>{title}</strong>
        <span>SRT 전용 · 선택</span>
      </div>
      {beforeUpload && <p>XML을 추가하면 영상 편집점(컷)을 분석해 SRT 자막의 종료 시점을 컷에 더 정확히 맞출 수 있습니다.</p>}
      {!selection && <p>프리미어 프로에서 같은 시퀀스를 선택한 뒤 파일 → 내보내기 → Final Cut Pro XML로 저장하세요.</p>}
      <input ref={fileInput} type="file" accept=".xml" aria-label="프리미어 XML 파일" hidden disabled={disabled} onChange={selectXml} />
      <div className="premiere-cuts__actions">
        <button type="button" className="button button--secondary" disabled={disabled} onClick={() => fileInput.current.click()}>
          {selection ? 'XML 변경' : 'XML 추가'}
        </button>
        {selection && <button type="button" className="button button--secondary" disabled={disabled} onClick={() => {
          request.current += 1;
          onChange(null);
        }}>XML 해제</button>}
        {beforeUpload && !hasAudio && <span>먼저 MP3 또는 영상 파일을 선택하세요.</span>}
        {beforeUpload && hasAudio && loginRequired && <span>로그인 후 XML을 추가할 수 있습니다.</span>}
      </div>
      {sequence && <>
        <div className="premiere-cuts__summary">
          <strong>{selection.name}</strong>
          {sequence.name && <p>{sequence.name}</p>}
          <p>{Number(sequence.fps.toFixed(3))} fps · 시퀀스 {formatSegmentTime(sequence.duration)}</p>
          {durationSeconds > 0 && <p>오디오 {formatSegmentTime(durationSeconds)}</p>}
          {beforeUpload && !durationSeconds && <p>변환 결과에서 오디오 길이를 확인합니다.</p>}
        </div>
        <label>영상 트랙
          <select disabled={disabled} value={track?.number ?? ''} onChange={(event) => {
            const selected = sequence.tracks.find((item) => item.number === Number(event.target.value));
            onChange({ ...selection, track: selected });
          }}>
            {!track && <option value="">트랙 선택</option>}
            {sequence.tracks.map((item) => (
              <option key={item.number} value={item.number}>
                V{item.number} · 클립 {item.clipCount}개 · 컷 {item.plan.cuts.length}개{item.number === sequence.recommendedTrack ? ' (추천)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="premiere-cuts__check">
          <input type="checkbox" disabled={disabled} checked={selection.confirmed}
            onChange={(event) => onChange({ ...selection, confirmed: event.target.checked })} />
          오디오와 XML을 같은 시퀀스의 같은 시작점과 범위로 내보냈습니다.
        </label>
        <p>XML은 이 창에서만 읽습니다. SRT를 만들 때 길이, 프레임 속도와 편집 구간만 전송합니다.</p>
        {!beforeUpload && <p>직접 편집한 시간은 유지합니다. 컷을 넘어 연장된 자막의 표시가 SRT에서만 짧아집니다.</p>}
      </>}
      {issue && <p className={warning ? 'premiere-cuts__issue' : ''} role={warning ? 'alert' : 'status'}>{issue}</p>}
      {sequence && !beforeUpload && !durationSeconds &&
        <button type="button" className="button button--secondary" disabled={disabled} onClick={() => {
          const input = document.getElementById('review-source-audio');
          const review = input?.closest('details');
          if (review) review.open = true;
          input?.focus();
        }}>원본 연결로 이동</button>}
    </section>
  );
}
