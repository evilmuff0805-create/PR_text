import { supportFaqs } from './content/support-faqs.js';
import { guideSteps } from './content/guide-steps.js';

const siteUrl = 'https://pr-text.com';

// The same public business identity appears in the footer and structured data.
const organization = Object.freeze({
  '@type': 'Organization',
  name: '코드밋(CodeMeet)',
  url: `${siteUrl}/`,
  email: 'codemeet@naver.com',
  address: {
    '@type': 'PostalAddress',
    addressCountry: 'KR',
    addressRegion: '경기도',
    addressLocality: '김포시',
    streetAddress: '김포한강9로12번길 50(구래동)',
  },
});

const webApplication = Object.freeze({
  '@type': 'WebApplication',
  name: '프리뷰 자막 머신',
  url: `${siteUrl}/`,
  description: '휴대폰 녹음과 영상 파일을 원문의 말투를 지킨 자막으로 변환하고 직접 편집할 수 있는 웹 애플리케이션',
  applicationCategory: 'MultimediaApplication',
  operatingSystem: 'Web',
  inLanguage: 'ko-KR',
  image: `${siteUrl}/og-image.jpg`,
  featureList: ['음성 및 영상 파일 자막 변환', '구간별 자막 편집', 'SRT, TXT, ASS 다운로드', 'CapCut에서 불러올 수 있는 SRT 자막', '다화자 구분'],
  publisher: organization,
});

// Every answer string below is the same object the page renders, so the schema
// can never claim text the visitor does not see.
const faqPage = Object.freeze({
  '@type': 'FAQPage',
  '@id': `${siteUrl}/support#faq`,
  url: `${siteUrl}/support`,
  inLanguage: 'ko-KR',
  mainEntity: supportFaqs.map((faq) => ({
    '@type': 'Question',
    '@id': `${siteUrl}/support#${faq.id}`,
    url: `${siteUrl}/support#${faq.id}`,
    name: faq.question,
    acceptedAnswer: { '@type': 'Answer', text: faq.answer },
  })),
});

const howTo = Object.freeze({
  '@type': 'HowTo',
  name: '음성·영상 파일을 자막으로 변환하는 방법',
  description: '파일 업로드부터 SRT·TXT·ASS 다운로드까지 프리뷰 자막 머신의 자막 제작 흐름입니다.',
  inLanguage: 'ko-KR',
  step: guideSteps.map((step, index) => ({
    '@type': 'HowToStep',
    position: index + 1,
    name: step.title,
    text: [step.summary, ...step.details].join(' '),
    url: `${siteUrl}/guide#${step.id}`,
  })),
});

const withContext = (node) => Object.freeze({ '@context': 'https://schema.org', ...node });

const pageDefinitions = [
  { path: '/', title: '자동 자막 생성·SRT 변환 | PR-text 프리뷰 자막 머신', description: '음성·영상에서 자동 자막을 만들고 직접 편집하세요. CapCut·Premiere Pro에서 불러올 수 있는 SRT와 TXT·ASS로 내려받을 수 있습니다.', structuredData: withContext(webApplication) },
  { path: '/guide', title: '자동 자막 만드는 법과 프리미어 SRT 가져오기 | PR-text', description: '음성·영상 파일을 자막으로 변환하고 편집한 뒤 Premiere Pro에 SRT를 가져오는 방법을 안내합니다. 자동 자막과 화자 구분 절차도 확인하세요.', structuredData: withContext(howTo) },
  { path: '/guide/premiere-srt', title: '프리미어 프로 SRT 자막 넣기 | PR-text', description: 'Premiere Pro 프로젝트 패널에서 SRT를 가져와 시퀀스 자막 트랙에 놓는 순서와 시작 위치, 싱크 확인 방법을 설명합니다.' },
  { path: '/guide/auto-subtitles', title: '자동 자막 만들기와 자막 자동화 | PR-text', description: '음성 또는 영상에서 자동 자막을 만들고, 원문 유지나 문장 다듬기를 선택해 검토한 뒤 SRT·TXT·ASS로 저장하는 순서입니다.' },
  { path: '/guide/speaker-separation', title: '화자 분리 자막 만들기 | PR-text', description: '한 녹음 안에서 여러 사람의 대사를 화자별로 구분합니다. 사람마다 별도 파일을 변환하는 묶음 작업과 차이를 설명합니다.' },
  { path: '/payment', title: '변환 시간 요금 | 프리뷰 자막 머신', description: '필요한 만큼 충전해 음성과 영상 파일을 자막으로 변환하세요. 프리뷰 자막 머신의 변환 시간 요금을 확인할 수 있습니다.' },
  { path: '/support', title: '고객센터와 자주 묻는 질문 | 프리뷰 자막 머신', description: '지원 파일 형식, Premiere Pro·CapCut 사용, 자막 편집, 변환 시간과 파일 보관 기준을 확인하세요. 이메일 문의는 평일 10시부터 18시까지 받습니다.', structuredData: withContext(faqPage) },
  { path: '/terms', title: '이용약관 | 프리뷰 자막 머신', description: '프리뷰 자막 머신 서비스 이용약관과 환불 기준을 확인하세요. 충전한 변환 시간의 유효기간과 미사용분 환불 조건을 함께 안내합니다.' },
  { path: '/privacy', title: '개인정보처리방침 | 프리뷰 자막 머신', description: '프리뷰 자막 머신이 처리하는 개인정보와 음성·영상 파일의 보관 기준을 확인하세요. 원본 파일은 변환에만 사용하고 영구 저장하지 않습니다.' },
];
const priorities = { '/': '1.0', '/guide': '0.8', '/guide/premiere-srt': '0.7', '/guide/auto-subtitles': '0.7', '/guide/speaker-separation': '0.7', '/payment': '0.7', '/support': '0.5', '/terms': '0.3', '/privacy': '0.3' };

export const publicPages = Object.freeze(pageDefinitions.map((page) => Object.freeze({ ...page, canonicalUrl: `${siteUrl}${page.path}`, ogImage: `${siteUrl}/og-image.jpg` })));
export const publicPageByPath = new Map(publicPages.map((page) => [page.path, page]));
export const organizationStructuredData = organization;
export const homeStructuredData = publicPageByPath.get('/').structuredData;
export const sitemapXml = () => `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${publicPages.map((page) => `  <url><loc>${page.canonicalUrl}</loc><priority>${priorities[page.path] ?? '0.3'}</priority></url>`).join('\n')}\n</urlset>\n`;
export function publicPageForPath(pathname) { return publicPageByPath.get(pathname) ?? null; }

// /llms.txt is a plain-language site guide for systems that choose to use it.
// It is generated from public pages and the same FAQ source used by the UI.
export const llmsTxt = () => [
  '# 프리뷰 자막 머신 (PR-text)',
  '',
  '> 음성·영상 파일을 원문 언어의 자막으로 변환하고, 구간별로 편집해 SRT·TXT·ASS로 내려받을 수 있는 웹 서비스. 한국어 자막은 완료 화면에서 영어 번역 TXT를 선택적으로 만들 수 있다.',
  '',
  '## 핵심 페이지',
  ...publicPages.map((page) => `- [${page.title.split('|')[0].trim()}](${page.canonicalUrl}): ${page.description}`),
  '',
  '## 서비스 사실',
  '- 운영: 코드밋(CodeMeet), 사업자등록번호 470-32-01835, 통신판매업 제 2026-경기김포-4391 호',
  '- 지원 입력: mp3, wav, m4a, webm, mp4, mpeg, mpga, ogg, flac',
  '- 용량 한도: MP3·M4A·영상 최대 150MB, WAV 원본 최대 500MB (150MB 초과 WAV는 업로드 전 자동 최적화)',
  '- 출력 형식: SRT, TXT, ASS. SRT는 Premiere Pro·CapCut·YouTube에서 불러올 수 있으며 CapCut 타임코드 호환을 확인함',
  '- 자막 규격: 한 자막은 한 줄이며 최대 28자',
  '- 언어: 변환은 원문 음성 언어로 진행. 한국어 결과는 완료 화면에서 영어 번역 TXT를 선택적으로 생성 가능',
  '- 다화자 구분: 최대 20분 파일까지 지원',
  '- 변환 시간 계산: 오디오 길이를 분 단위로 올림하며 최소 1분',
  '',
  '## 자주 묻는 질문',
  ...supportFaqs.map((faq) => `- [${faq.question}](https://pr-text.com/support#${faq.id}): ${faq.answer}`),
  '',
  '## 안내',
  '- 서비스 기능과 한도는 연결된 안내 페이지에서 확인할 수 있습니다.',
  '- 검색·AI 답변에서의 노출이나 인용은 보장되지 않습니다.',
  '',
].join('\n');

// IndexNow는 "여기 있다"만 말하는 사이트맵과 달리 "방금 바뀌었다"를 전한다.
// 참여 검색엔진은 Bing과 네이버를 포함하므로 한 번의 제출이 두 곳에 모두 닿는다.
// 키는 비밀이 아니다. 도메인에서 서빙된다는 사실 자체가 소유 증명이라 공개가 전제다.
export const indexNowKey = '3fd9cf2c8f254e54b0d6aa9fb02d034f';
export const indexNowKeyPath = `/${indexNowKey}.txt`;
export const indexNowHost = new URL(siteUrl).host;

// 제출 목록도 사이트맵과 같은 배열에서 파생시켜, 공개 페이지가 늘어도 뒤처질 수 없게 한다.
export const indexNowPayload = () => ({
  host: indexNowHost,
  key: indexNowKey,
  keyLocation: `${siteUrl}${indexNowKeyPath}`,
  urlList: publicPages.map((page) => page.canonicalUrl),
});
