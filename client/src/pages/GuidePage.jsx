import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { guideSteps as steps } from '../content/guide-steps.js';
import { supportFaqs } from '../content/support-faqs.js';

const guideFaqIds = [
  'create-subtitles',
  'output-formats',
  'premiere-pro',
  'edit-subtitles',
  'source-language-translation',
];
const guideFaqs = guideFaqIds.map((id) => supportFaqs.find((faq) => faq.id === id));

const manualPages = [
  'SRT 자막 넣는 방법',
  '8단계 한눈에 보기',
  '프로젝트 패널에서 더블 클릭',
  'SRT 파일 선택 후 열기',
  'SRT 파일을 타임라인으로 드래그',
  '시작 지점 지정 후 확인',
  '자막 클립 클릭 후 속성 열기',
  '폰트, 크기, 위치 지정',
  '자막 스타일 만들기',
  '스타일 이름 지정 후 전체 적용',
  '저장한 스타일로 추가 자막 적용',
].map((title, index) => ({
  number: index + 1,
  title,
  src: `/images/manual/pr-text-manual-${String(index + 1).padStart(2, '0')}.webp`,
}));

export default function GuidePage() {
  const { key: locationKey, hash } = useLocation();

  // 같은 메뉴 재클릭도 처리하되 설명서 등 명시적인 앵커 이동은 유지한다.
  useEffect(() => {
    if (hash) return;
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [locationKey, hash]);

  return (
    <div className="info-page">
      <section className="guide-tutorial" aria-label="사용법 영상">
        <video
          className="guide-tutorial__video"
          controls
          playsInline
          preload="metadata"
          poster="/images/pr-text-tutorial-poster.webp"
          width="1920"
          height="1080"
          aria-label="PR-text 사용법 튜토리얼"
        >
          <source src="/videos/pr-text-tutorial.mp4" type="video/mp4" />
          이 브라우저는 영상 재생을 지원하지 않습니다.{' '}
          <a href="/videos/pr-text-tutorial.mp4">영상 파일 열기</a>
        </video>
      </section>

      <section className="guide-tutorial" aria-label="PR-text 실무팀 활용법">
        <video
          className="guide-tutorial__video"
          controls
          playsInline
          preload="metadata"
          poster="/images/pr-text-team-guide-20261018-poster.webp"
          width="1920"
          height="1080"
          aria-label="PR-text 실무팀 활용법"
        >
          <source src="/videos/pr-text-team-guide-20261018.mp4" type="video/mp4" />
          이 브라우저는 영상 재생을 지원하지 않습니다.{' '}
          <a href="/videos/pr-text-team-guide-20261018.mp4">영상 파일 열기</a>
        </video>
      </section>

      <header className="info-heading" aria-labelledby="guide-title">
        <p className="workspace-kicker">USER GUIDE</p>
        <div className="info-heading__row">
          <div>
            <h1 id="guide-title" className="workspace-title">자동 자막 만들기와 Premiere Pro SRT 가져오기</h1>
            <p className="workspace-description">
              음성·영상에서 자막을 만든 뒤 검토하고 Premiere Pro에 SRT를 가져오는 방법입니다. 자동 자막과 화자 구분 안내도 확인하세요.
            </p>
          </div>
          <div className="info-heading__actions">
            <Link className="button button--primary" to="/transcribe">변환 시작</Link>
            <Link className="button button--secondary" to="/support">문제 해결</Link>
          </div>
        </div>
      </header>

      <nav className="info-anchor-nav" aria-label="사용 단계">
        {steps.map((step) => (
          <a key={step.id} href={`#${step.id}`}>
            <span>{step.number}</span>
            {step.title}
          </a>
        ))}
      </nav>
      <nav aria-label="자막 작업별 안내" className="info-anchor-nav">
        <Link to="/guide/premiere-srt">Premiere Pro SRT 가져오기</Link>
        <Link to="/guide/auto-subtitles">자동 자막 만들기</Link>
        <Link to="/guide/speaker-separation">화자별 자막 구분</Link>
      </nav>
      <p><a href="#guide-answers">자동 자막 질문과 답변 바로가기</a></p>

      <section className="guide-steps" aria-label="자막 제작 순서">
        {steps.map((step) => (
          <article className="guide-step" id={step.id} key={step.id}>
            <div className="guide-step__topline">
              <span>STEP {step.number}</span>
              <span aria-hidden="true">{step.number}</span>
            </div>
            <h2>{step.title}</h2>
            <p className="guide-step__summary">{step.summary}</p>
            <ul>
              {step.details.map((detail) => <li key={detail}>{detail}</li>)}
            </ul>
          </article>
        ))}
      </section>

      <section id="guide-answers" className="support-faq" style={{ scrollMarginTop: 90 }} aria-labelledby="guide-answers-title">
        <div className="section-heading">
          <p className="eyebrow">자동 자막 질문과 답변</p>
          <h2 id="guide-answers-title">자동 자막을 편집에 쓰려면</h2>
          <p>PR-text 운영팀 · 2026년 10월 12일 확인</p>
        </div>
        <div className="support-faq__list">
          {guideFaqs.map((faq, index) => (
            <details key={faq.id} open>
              <summary><span>{String(index + 1).padStart(2, '0')}</span><strong>{faq.question}</strong><span className="support-faq__indicator" aria-hidden="true">+</span></summary>
              <p>{faq.answer}</p>
              <p className="support-faq__related"><a href={`/support#${faq.id}`}>고객센터에서 관련 안내와 답변 보기</a></p>
            </details>
          ))}
        </div>
        <p><a href="#guide-manual">Premiere Pro 반입 이미지 설명서 보기</a></p>
      </section>

      <section id="guide-manual" className="guide-manual" aria-labelledby="guide-manual-title">
        <div className="guide-manual__heading">
          <div>
            <p className="info-callout__label">PREMIERE PRO MANUAL</p>
            <h2 id="guide-manual-title">Premiere Pro에 SRT 자막 넣기</h2>
            <p>
              11페이지 이미지 설명서를 순서대로 확인하거나 PDF 파일로 내려받을 수 있습니다.
              이미지를 누르면 원본 크기로 열립니다.
            </p>
          </div>
          <a
            className="button button--primary"
            href="/docs/pr-text-manual.pdf"
            download="pr-text_manual.pdf"
          >
            PDF 설명서 다운로드
          </a>
        </div>

        <div className="guide-manual__pages">
          {manualPages.map((page) => (
            <figure className="guide-manual-page" key={page.src}>
              <a
                className="guide-manual-page__image-link"
                href={page.src}
                target="_blank"
                rel="noreferrer"
                aria-label={`${page.number}페이지 ${page.title} 원본 이미지 열기`}
              >
                <img
                  src={page.src}
                  alt={`${page.number}페이지: ${page.title}`}
                  width="2200"
                  height="1238"
                  loading="lazy"
                  decoding="async"
                />
              </a>
              <figcaption>
                <span>{String(page.number).padStart(2, '0')}</span>
                {page.title}
              </figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section className="guide-ideas" aria-labelledby="guide-ideas-title">
        <div className="guide-ideas__heading">
          <div>
            <p className="info-callout__label">CAPTION IDEAS</p>
            <h2 id="guide-ideas-title">장면에 어울리는 짧은 자막이 필요할 때</h2>
            <p>장면이나 말자막을 입력하면 선택한 유형에 맞는 서로 다른 후보 3개를 제안합니다.</p>
          </div>
          <Link className="button button--primary" to="/caption-ideas">아이디어 만들기</Link>
        </div>

        <dl className="guide-idea-modes">
          <div>
            <dt>예능</dt>
            <dd>댓글형 구어체와 가벼운 반전으로 재미를 살립니다.<span className="guide-idea-note">앞말과 행동에서 웃음의 근거를 찾고 억지 농담은 피합니다.</span></dd>
          </div>
          <div>
            <dt>상황</dt>
            <dd>화면에서 보이는 사실을 짧고 명확하게 정리합니다.<span className="guide-idea-note">입력에 드러난 주체·목적·조건을 살려 짧게 압축합니다.</span></dd>
          </div>
          <div>
            <dt>강조</dt>
            <dd>장면의 충격이나 반전을 단정적인 문구로 못 박습니다.<span className="guide-idea-note">확인된 사실은 힘 있게, 조건·가능성은 그 범위 그대로 강조합니다.</span></dd>
          </div>
          <div>
            <dt>감성</dt>
            <dd>장면의 감정을 따뜻하고 여운 있는 문장으로 표현합니다.<span className="guide-idea-note">변화·상실·바람도 장면에 맞게 담으며 억지 결말은 만들지 않습니다.</span></dd>
          </div>
        </dl>

        <p className="guide-ideas__policy">
          성공한 생성 5회당 변환 시간 1분이 차감됩니다. 실패한 생성은 차감하지 않으며,
          완성된 후보는 사용 내역에서 최근 90일 동안 다시 확인하고 복사할 수 있습니다.
        </p>
      </section>

      <section className="info-callout" aria-labelledby="guide-credit-title">
        <div>
          <p className="info-callout__label">CREDIT CHECK</p>
          <h2 id="guide-credit-title">변환 전에 예상 사용 시간을 확인합니다</h2>
          <p>파일 길이를 기준으로 필요한 시간을 먼저 표시하고, 보유 시간보다 많으면 변환을 시작하지 않습니다.</p>
        </div>
        <Link className="button button--secondary" to="/payment">변환 시간 충전</Link>
      </section>
    </div>
  );
}
