import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useTranscription } from '../contexts/TranscriptionContext.jsx';
import ResultPage from './ResultPage.jsx';
import BatchResultPage from './BatchResultPage.jsx';

export default function ResultRoute() {
  const location = useLocation();
  const { user } = useAuth();
  const { result, premiere, releasePremiere } = useTranscription();
  const batch = new URLSearchParams(location.search).has('batch');
  const attached = !batch && result?.ownerId === user?.id && location.state?.ownerId === user?.id
    && result?.transcriptionLogId && result.transcriptionLogId === location.state?.transcriptionLogId
    ? premiere : null;
  // 편집기가 첫 렌더에서 인계받는다. 뒤로 가기로 이미 해제한 XML을 다시 적용하지 않는다.
  useEffect(() => {
    if (attached) releasePremiere(result);
  }, [attached, releasePremiere, result]);
  return batch
    ? <BatchResultPage key={user?.id || 'anonymous'} /> : <ResultPage initialPremiere={attached} />;
}
