import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';

const articles = {
  '/guide/premiere-srt': {
    kicker: 'PREMIERE PRO · SRT', title: '프리미어 프로 SRT 자막 넣기',
    intro: 'SRT 파일을 프로젝트에 가져온 뒤 시퀀스의 원하는 시작 위치에 놓으면 자막 트랙으로 편집할 수 있습니다.',
    steps: [
      ['SRT 파일 준비', 'PR-text 결과에서 문장과 시작·종료 시각을 확인한 뒤 SRT를 내려받습니다. SRT는 글자 모양보다 자막 문구와 밀리초 타임코드를 전달합니다.'],
      ['프로젝트 패널로 가져오기', 'Premiere Pro 프로젝트 패널에서 빈 곳을 두 번 눌러 SRT 파일을 선택하거나 파일을 패널로 가져옵니다.'],
      ['시퀀스에 놓기', '프로젝트 패널의 SRT를 시퀀스에 드래그하면 새 자막 트랙이 생성됩니다. 시퀀스에서 원본 영상이 10초에 시작하고 첫 대사가 3초에 나온다면, SRT를 10초에 놓고 첫 자막이 13초에 뜨는지 확인하세요.'],
      ['싱크와 자막 확인', '영상의 시작·중간·끝에서 대사와 자막 시작점을 확인합니다. 전체가 같은 만큼 밀리면 클립 위치를 조정하고, 일부만 어긋나면 원본 SRT의 해당 구간 시간을 검토합니다.'],
    ],
    note: 'SRT에는 프레임레이트 메타데이터가 없습니다. 변환 결과는 실제 음성과 Premiere Pro 시퀀스에서 확인하세요.',
  },
  '/guide/auto-subtitles': {
    kicker: 'AUTOMATIC CAPTIONS', title: '음성·영상 자동 자막과 자막 자동화',
    intro: 'PR-text는 지원하는 음성·영상 파일에서 대사를 인식해 편집 가능한 자막을 만듭니다.',
    steps: [
      ['파일 선택', 'MP3, WAV, M4A, WEBM, MP4 등 지원 파일을 올립니다. 업로드 화면에 표시되는 파일 크기 한도를 확인하세요.'],
      ['언어와 자막 방식을 선택', '원본 언어를 자동 감지하거나 직접 고릅니다. 한국어는 원문 유지 또는 문장 다듬기를 선택할 수 있습니다. 원문 유지에서는 원래 말투를 살리고 맞춤법을 교정하며, 문장 다듬기는 말한 의미를 유지하도록 문장을 자연스럽게 정리합니다.'],
      ['결과 검토', '변환 뒤 전체 문장과 시간 구간을 살펴보고 이름, 숫자, 전문 용어를 필요에 따라 고칩니다. 자동 인식은 고유명사나 겹쳐 말한 부분을 틀릴 수 있습니다.'],
      ['편집 프로그램용으로 저장', 'SRT는 자막과 시간, TXT는 텍스트, ASS는 자막과 표시 스타일을 담습니다. Premiere Pro에는 보통 SRT를 가져옵니다.'],
    ],
    note: '지원 형식과 크기 한도는 변동될 수 있으므로 업로드 화면 안내를 따르세요.',
  },
  '/guide/speaker-separation': {
    kicker: 'SPEAKER SEPARATION', title: '화자 분리 자막 만들기',
    intro: '대화가 여러 사람 사이에서 오갈 때 다화자 변환을 켜면 화자 라벨을 구분한 자막 결과를 받을 수 있습니다.',
    steps: [
      ['한 녹음 안의 대화 선택', '한 파일에 여러 사람이 함께 말하는 녹음을 선택합니다. 이 옵션은 한 녹음 안의 화자별 대사를 구분합니다. 사람마다 따로 녹음한 파일을 한꺼번에 변환하는 사람별 묶음 작업은 별도 기능입니다. 배경 음악이나 동시 발화가 많으면 구분이 어려울 수 있습니다.'],
      ['다화자 옵션 켜기', '변환 화면에서 인물 여러 명 옵션을 켭니다. 제품의 다화자 파일 길이 제한은 20분입니다.'],
      ['화자와 대사 검토', '결과 화면에서 화자 라벨이 바뀌는 지점과 겹쳐 말한 구간을 확인합니다. 필요한 경우 자막 문장을 수정할 수 있습니다.'],
      ['SRT·TXT·ASS 내보내기', '검토를 마친 뒤 편집 목적에 맞는 형식을 내려받습니다. 화자 라벨과 스타일 표시 방식은 형식과 편집 프로그램에 따라 다를 수 있습니다.'],
    ],
    note: '화자 구분은 음성 특징에 따른 자동 추정입니다. 이름을 자동으로 알아내거나 모든 겹침을 정확히 나누지는 않습니다.',
  },
};

export default function SeoGuidePage() {
  const { pathname, key, hash } = useLocation();
  useEffect(() => { if (!hash) window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }, [key, hash]);
  const article = articles[pathname.replace(/\/$/, '')];
  if (!article) return null;
  return <article className="info-page">
    <header className="info-heading"><p className="workspace-kicker">{article.kicker}</p><h1 className="workspace-title">{article.title}</h1><p className="workspace-description">{article.intro}</p></header>
    <ol className="guide-steps" style={{ listStyle: 'none', padding: 0 }}>{article.steps.map(([title, body], i) => <li className="guide-step" key={title}><h2>{title}</h2><p className="guide-step__summary">{body}</p></li>)}</ol>
    <aside className="info-callout"><div><p className="info-callout__label">CHECK BEFORE EXPORT</p><h2>확인할 점</h2><p>{article.note}</p></div></aside>
    <nav aria-label="관련 안내"><p><Link to="/guide">전체 사용법</Link> · <a href="/guide#guide-manual">Premiere SRT 이미지 설명서</a> · <Link to="/support">자주 묻는 질문</Link> · <Link to="/transcribe">자막 변환 시작</Link></p></nav>
  </article>;
}
