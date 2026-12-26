import { isKoreanDependentPredicateTail, splitKoreanSubtitleText } from './korean-subtitle.js';
import { alignKoreanSegmentWithWordTimings } from './korean-word-timing.js';
import { annotateSubtitleReviews, mergeSubtitleReviews, overlapTrimReview, retainManualSubtitleRange, getBoundLocalExclusion, isLocallyExcluded } from './subtitle-review.js';
import { getBoundFixedCuePlan } from './fixed-cue-plan.js';
import { getBoundLocalStartEvidence } from './local-start-evidence.js';
import { isScribeTimingMissing } from './pending-timing.js';
import { trimPremiereHolds } from './premiere-cuts.js';
import { applyScribeDisplay } from './scribe-display.js';

// Transient ownership survives splitting/merging, but is never serialized into
// API captions. Local exclusion is applied only after the full timeline freezes.
export const SUBTITLE_SOURCE_INDICES = Symbol('subtitleSourceIndices');

export const DEFAULT_SPEAKER_COLORS = [
  '#FFFFFF', // 0: 흰색
  '#39FF14', // 1: 형광 그린
  '#FFE600', // 2: 노란색
  '#00F5FF', // 3: 형광 시안
  '#FF6B35', // 4: 주황색
  '#FF4BCB', // 5: 마젠타
];

export const SUBTITLE_MAX_CHARS = 28;

// ASS 기준 해상도. Fontsize와 여백은 이 좌표계의 픽셀로 해석된다.
export const ASS_PLAY_RES_X = 1920;
export const ASS_PLAY_RES_Y = 1080;
export const ASS_DEFAULT_FONT_SIZE = 48;

// 방송·유튜브 자막의 통상 하한. 이보다 짧으면 읽기 전에 사라진다.
export const MIN_CUE_SECONDS = 0.8;

const SENTENCE_END = /[다요죠까]$/;
const SENTENCE_PUNCTUATION = /[!?]$/;
const CONJUNCTIVE = /[면고서며]$|지만$|는데$|니까$|므로$|거나$|든지$/;
const POSTPOSITION = /[은는이가을를에도로]$/;

// 다화자 자막은 어절 단위로 절의 끝을 먼저 찾는다. 마지막 한 글자만 보면
// 인용형 "-라고"를 "-고"로, "어디서"를 "-서"로 잘못 판단한다.
// 형태소 분석 대신 확실한 복합 어미를 우선하며, 종속된 구문은 뒤 말과 붙인다.
const KOREAN_CLAUSE_END = /(?:지만|는데|던데|더니|으니까|니까|므로|거나|든지|다면|으면|으며|면서|아서|어서|여서|해서|아도|어도|해도)$/;
const KOREAN_SENTENCE_END = /(?:습니다|습니까|어요|아요|해요|예요|이에요|세요|네요|데요|군요|지요|잖아요|거든요|더라고요|더라|죠|까요|이다|했다|한다|된다|있다|없다|겠다|였다|란다)$/;
const KOREAN_QUOTED_END = /(?:라고|다고|냐고|자고)$/;
const KOREAN_DEPENDENT_WORD = /^(?:누구|누가|누굴|누구를|누구에게|언제|어디|어디서|어디로|어떻게|왜|무엇|무엇을|뭐|뭘|무슨|어떤|어느|몇|얼마나)$/;
const KOREAN_LINKING_WORD = /^(?:그리고|그러고|그래서|그러면|그러므로|그러니까|하지만|그런데|그렇지만|또는|혹은|그래도|그럼|대해서|위해서|비해서|따라서)$/;
const KOREAN_ADNOMINAL_END = /(?:하는|되는|있는|없는|했던|됐던|있던|없던|로운|다운|적인|한|된)$/;

// 문장 끝 마침표만 지운다. 숫자와 영문 사이의 마침표는 의미가 있으므로 남긴다.
// (예: "3.5초"가 "35초"로, "www.naver.com"이 "wwwnavercom"으로 뭉개지던 문제)
const DECORATIVE_PERIOD = /\.(?![0-9A-Za-z])|(?<![0-9A-Za-z])\./g;

function cleanText(text) {
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(DECORATIVE_PERIOD, '');
}

// ASS는 중괄호를 스타일 오버라이드로 해석한다. 줄바꿈은 두 줄 자막을
// 만들 수 있으므로 cleanText 이후에도 방어적으로 한 칸으로 바꾼다.
function escapeASSText(text) {
  return String(text ?? '')
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/\r\n?|\n/g, ' ');
}

function findCutAt(text, maxLen) {
  for (let cutAt = maxLen; cutAt >= 1; cutAt--) {
    const character = text[cutAt - 1];
    const nextCharacter = text[cutAt];
    if (SENTENCE_PUNCTUATION.test(character)) return cutAt;
    if (SENTENCE_END.test(character) && (!nextCharacter || /\s/.test(nextCharacter))) return cutAt;
  }
  for (let i = maxLen; i >= 1; i--) {
    if (text[i] === ' ' && CONJUNCTIVE.test(text.slice(0, i).trimEnd())) return i;
  }
  for (let i = maxLen; i >= 1; i--) {
    if (text[i] === ' ' && POSTPOSITION.test(text.slice(0, i).trimEnd())) return i;
  }
  for (let i = maxLen; i >= 1; i--) {
    if (text[i] === ' ') return i;
  }
  return maxLen;
}

function findKoreanSpeakerCutAt(text, maxLen) {
  const boundaries = [];
  for (let cutAt = 1; cutAt <= maxLen; cutAt += 1) {
    if (text[cutAt] !== ' ') continue;
    const word = text.slice(0, cutAt).match(/\S+$/)?.[0] ?? '';
    boundaries.push({ cutAt, word });
  }

  const latest = (predicate) => boundaries.findLast(({ word }) => predicate(word))?.cutAt;
  const dependent = (word) => KOREAN_QUOTED_END.test(word)
    || KOREAN_DEPENDENT_WORD.test(word) || KOREAN_LINKING_WORD.test(word)
    || KOREAN_ADNOMINAL_END.test(word);

  return latest((word) => SENTENCE_PUNCTUATION.test(word))
    ?? latest((word) => !dependent(word) && KOREAN_SENTENCE_END.test(word))
    ?? latest((word) => !dependent(word)
      && (KOREAN_CLAUSE_END.test(word) || CONJUNCTIVE.test(word)))
    ?? latest((word) => !dependent(word) && POSTPOSITION.test(word))
    ?? latest((word) => !dependent(word))
    // 28자 안에 완결 가능한 구문이 없으면 어절은 보존하되 길이 제한을 지킨다.
    ?? boundaries.at(-1)?.cutAt
    ?? maxLen;
}

function splitSegment(segment, maxLen = SUBTITLE_MAX_CHARS) {
  let text = cleanText(segment.text);
  const spk = segment.speaker;
  let start = segment.start;
  const end = segment.end;
  const split = [];
  const hasSpeaker = spk !== undefined && spk !== null && spk !== '';
  // Full-line candidates remain on editor source rows. Export diagnostics may
  // carry numeric issues, but never duplicate that candidate into split text.
  const review = mergeSubtitleReviews(segment.subtitleReview);
  const cueReview = review && (review.issues.length || review.timingStatus) ? {
    version: 1, issues: review.issues,
    ...(review.timingStatus ? { timingStatus: review.timingStatus } : {}),
  } : undefined;
  const withReview = cue => ({ ...cue,
    ...(segment.scribeTurn !== undefined ? { scribeTurn: segment.scribeTurn } : {}),
    ...(segment[SUBTITLE_SOURCE_INDICES] ? { [SUBTITLE_SOURCE_INDICES]: segment[SUBTITLE_SOURCE_INDICES] } : {}),
    ...(cueReview ? { subtitleReview: cueReview } : {}),
  });
  const fixed = getBoundFixedCuePlan(segment);
  if (fixed) return fixed.cues.map(([cueStart, cueEnd, cueText]) => withReview({
    start: cueStart, end: cueEnd, text: cleanText(cueText), speaker: spk, timingSource: 'speech_window',
  }));
  if (!hasSpeaker && segment.timingSource === 'word'
    && Array.isArray(segment.wordAlignedCues)
    && segment.wordAlignedCues.length <= text.length) {
    // Long jobs keep bounded editor rows and their already validated cues.
    // Revalidate against the current text/range: edited or stale metadata may
    // never apply another phrase's timestamps to this text.
    const aligned = alignKoreanSegmentWithWordTimings({
      ...segment,
      sourceWords: segment.wordAlignedCues.map((cue) => (
        Array.isArray(cue) && cue.length === 3
          ? { word: cue[2], start: cue[0], end: cue[1] } : null
      )),
    }, { maxChars: maxLen });
    if (aligned.aligned) {
      return aligned.segments.map((cue) => withReview({ ...cue, text: cleanText(cue.text), speaker: spk }));
    }
  }
  const splitKoreanSpeakerText = hasSpeaker && /[가-힣]/.test(text);
  // Plan once per source; recalculating the remaining text for every cue is quadratic.
  const ordinaryParts = !hasSpeaker && /[가-힣]/.test(text)
    ? splitKoreanSubtitleText(text, maxLen) : null;
  let partIndex = 0;

  while (text.length > maxLen) {
    const cutAt = ordinaryParts
      ? ordinaryParts[partIndex++].length
      : splitKoreanSpeakerText
        ? findKoreanSpeakerCutAt(text, maxLen)
        : findCutAt(text, maxLen);
    const frontText = text.slice(0, cutAt).trimEnd();
    const backText = text.slice(cutAt).trimStart();
    if (!frontText || !backText) break;

    const total = frontText.length + backText.length;
    let midTime = start + (end - start) * (frontText.length / total);

    // 글자 수 비례로만 나누면 "네!"처럼 짧은 앞부분이 수백 ms짜리 자막이 된다.
    // 남은 시간이 두 조각을 모두 채울 만큼 있을 때만 최소 표시 시간을 확보한다.
    if (end - start >= MIN_CUE_SECONDS * 2) {
      midTime = Math.min(Math.max(midTime, start + MIN_CUE_SECONDS), end - MIN_CUE_SECONDS);
    }

    split.push(withReview({ start, end: midTime, text: frontText, speaker: spk }));
    start = midTime;
    text = backText;
  }

  split.push(withReview({ start, end, text: text || '', speaker: spk }));
  return split;
}

// 서로 다른 시작 시간의 겹침은 다음 발화 시작에서 자른다. 같은 시각에
// 시작한 큐끼리 자르면 앞 화자의 대사가 0초가 되어 사라지므로 각각 보존한다.
// 실제 발화 뒤의 무음을 채우거나 근거 없는 발화 순서를 만들지 않는다.
function normalizeCueTimeline(cues, { preserveEqualStarts = false } = {}) {
  const sorted = cues.map((cue) => ({ ...cue }))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  for (let index = 0; index < sorted.length;) {
    let groupEnd = index + 1;
    while (groupEnd < sorted.length && sorted[groupEnd].start === sorted[index].start
      && (preserveEqualStarts || (sorted[groupEnd - 1].timingSource !== 'speech_window'
      && sorted[groupEnd].timingSource !== 'speech_window'))) {
      groupEnd += 1;
    }
    const next = sorted[groupEnd];
    if (next) {
      for (let groupIndex = index; groupIndex < groupEnd; groupIndex += 1) {
        if (sorted[groupIndex].end > next.start) sorted[groupIndex].end = next.start;
      }
    }
    index = groupEnd;
  }

  return sorted;
}

function prepareOrdinarySources(segments) {
  // Source order is the only available ordering for unlabelled equal-start text.
  const sorted = segments.map((segment) => ({ ...segment }))
    .sort((a, b) => a.start - b.start);
  const grouped = [];
  for (let index = 0; index < sorted.length;) {
    let groupEnd = index + 1;
    while (groupEnd < sorted.length && sorted[groupEnd].start === sorted[index].start
      && sorted[groupEnd - 1].scribeTurn === sorted[groupEnd].scribeTurn
      && !getBoundFixedCuePlan(sorted[groupEnd - 1]) && !getBoundFixedCuePlan(sorted[groupEnd])) groupEnd += 1;
    const group = sorted.slice(index, groupEnd);
    grouped.push({
      ...group[0],
      [SUBTITLE_SOURCE_INDICES]: group.flatMap(segment => segment[SUBTITLE_SOURCE_INDICES] ?? []),
      end: Math.max(...group.map((segment) => segment.end)),
      text: group.map((segment) => String(segment.text).replace(/\s+/g, ' ').trim()).join(' '),
      // Do not repair provider word-aligned text with a character-based estimate.
      sourceWords: group.some((segment) => Array.isArray(segment.sourceWords)) ? [] : undefined,
      timingSource: group.some((segment) => segment.timingSource === 'speech_window') ? 'speech_window'
        : group.some((segment) => segment.timingSource === 'word') ? 'word'
        : group.some((segment) => segment.timingSource === 'manual') ? 'manual' : undefined,
    });
    index = groupEnd;
  }

  const continued = [];
  for (const segment of grouped) {
    const previous = continued.at(-1);
    const gap = previous ? segment.start - previous.end : Infinity;
    // Match the existing ordinary 0.3s merge allowance; diarization never enters here.
    if (previous && gap >= 0 && gap <= 0.3 + 1e-9
      && previous.scribeTurn === segment.scribeTurn
      && !getBoundFixedCuePlan(previous) && !getBoundFixedCuePlan(segment)
      && !Array.isArray(previous.sourceWords) && !Array.isArray(segment.sourceWords)
      && previous.timingSource !== 'speech_window' && segment.timingSource !== 'speech_window'
      && previous.timingSource !== 'word' && segment.timingSource !== 'word'
      && previous.timingSource !== 'manual' && segment.timingSource !== 'manual'
      && isKoreanDependentPredicateTail(previous.text, segment.text)) {
      previous.text = `${previous.text} ${segment.text}`;
      previous.end = segment.end;
      previous[SUBTITLE_SOURCE_INDICES] = [...(previous[SUBTITLE_SOURCE_INDICES] ?? []), ...(segment[SUBTITLE_SOURCE_INDICES] ?? [])];
    } else {
      continued.push(segment);
    }
  }

  // Clip source windows before splitting so later fragments cannot jump past
  // the next source and interleave its text. Never extend a source into silence.
  const nextDifferent = new Array(continued.length);
  for (let index = continued.length - 1; index >= 0; index--) {
    nextDifferent[index] = index + 1 < continued.length && continued[index + 1].start > continued[index].start
      ? continued[index + 1] : nextDifferent[index + 1];
  }
  return continued.map((segment, index) => {
    if (getBoundFixedCuePlan(segment)) return segment;
    const next = nextDifferent[index];
    const reviewed = next ? overlapTrimReview(segment, next.start) : segment;
    return { ...reviewed, end: next ? Math.min(segment.end, next.start) : segment.end };
  });
}

// A point is dialogue awaiting review. It cannot be emitted as a timed SRT
// cue, but an earlier caption may not occupy its place while it is pending.
function scribePointBoundary(segments) {
  const points = segments.filter(isScribeTimingMissing).map(s => s.start).sort((a, b) => a - b);
  return start => {
    let lo = 0, hi = points.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (points[mid] < start - 1e-9) lo = mid + 1;
      else hi = mid;
    }
    return points[lo] ?? Infinity;
  };
}

// A reading allowance is presentation only. Never write it back as an
// acoustic endpoint or feed it into alignment, grammar or audio analysis.
function scribeReadingEnd(cue, segments) {
  const owners = cue[SUBTITLE_SOURCE_INDICES];
  const row = owners?.length === 1 && segments[owners[0]];
  if (!row || !Number.isSafeInteger(row.scribeTurn) || row.scribeTurn < 0
    || row.start !== cue.start || row.end !== cue.end || cleanText(row.text) !== cue.text
    || row.timingSource === 'manual' || row.scribeTimingMissing || row.fixedCuePlan
    || row.wordAlignedCues || row.subtitleReview?.timingConfirmation || row.subtitleReview?.localStart
    || row.subtitleReview?.localExclusion || row.subtitleReview?.timingCandidate) return cue.end;
  const plain = cue.text.normalize('NFC').replace(/[\s.,!?…。！？]/gu, '');
  if (!/^[가-힣]{1,5}$/u.test(plain)) return cue.end;
  return Math.max(cue.end, cue.start + (plain.length <= 2 ? .4 : .6));
}

export function buildSubtitleCues(segments, options = {}) {
  // Invalid sources must not clip valid speech, even before long-text splitting.
  const usable = segments.map((segment, index) => ({ ...retainManualSubtitleRange(segment), [SUBTITLE_SOURCE_INDICES]: [index] }))
    .filter((segment) => cleanText(segment.text) !== '' && segment.end > segment.start);
  const ordinary = usable.every(({ speaker }) => speaker === undefined || speaker === null || speaker === '');
  let cues;
  if (ordinary) {
    cues = annotateSubtitleReviews(
      prepareOrdinarySources(usable).flatMap((segment) => splitSegment(segment)), { stage: 'export' },
    );
    if (usable.some(getBoundFixedCuePlan)) cues = normalizeCueTimeline(cues, { preserveEqualStarts: true });
  } else {
    cues = normalizeCueTimeline(usable.flatMap((segment) => splitSegment(segment)));
  }

  if (ordinary && options?.ignoreLocalStartEvidence !== true) {
    // Moving only one simultaneous cue could reverse source order or create a
    // new overlap. Preserve the whole equal-start group, including restorations.
    const seenStarts = new Set(), competingStarts = new Set();
    for (const cue of cues) {
      if (seenStarts.has(cue.start)) competingStarts.add(cue.start);
      seenStarts.add(cue.start);
    }
    const evidenceByOwner = new Map();
    const cueKey = cue => JSON.stringify([cue.start, cue.end, cue.text]);
    cues = cues.map(cue => {
      const owners = cue[SUBTITLE_SOURCE_INDICES] ?? [];
      if (owners.length !== 1 || competingStarts.has(cue.start)) return cue;
      const owner = owners[0];
      if (!evidenceByOwner.has(owner)) {
        const evidence = getBoundLocalStartEvidence(segments[owner]);
        evidenceByOwner.set(owner, new Map(evidence?.status === 'automatic'
          ? evidence.cues.map(([start, end, text, minimum]) => [cueKey({ start, end, text }), minimum]) : []));
      }
      const minimum = evidenceByOwner.get(owner).get(cueKey(cue));
      return Number.isFinite(minimum) && minimum > cue.start && minimum < cue.end
        ? { ...cue, start: minimum } : cue;
    });
  }
  const exclusions = ordinary && segments.every(segment => segment.speaker === undefined || segment.speaker === null || segment.speaker === '')
    && options?.ignoreLocalExclusions !== true
    ? new Set(segments.flatMap((segment, index) => isLocallyExcluded(segment) ? [index] : [])) : new Set();
  const barriers = [...exclusions].map(index => getBoundLocalExclusion(segments[index]).binding);
  if (exclusions.size) {
    cues = cues.filter(cue => {
      const owners = cue[SUBTITLE_SOURCE_INDICES] ?? [];
      const selected = owners.filter(index => exclusions.has(index));
      if (!selected.length) return true;
      if (selected.length !== owners.length
        || (owners.length > 1 && selected.some(index => getBoundLocalExclusion(segments[index])?.status === 'automatic'))) {
        const connectedRows = [...new Set(owners)].map(index => index + 1).sort((left, right) => left - right);
        const error = new Error(`제외 충돌: 연결된 자막 ${connectedRows.join(', ')}행을 함께 선택해 주세요.`);
        error.code = 'LOCAL_EXCLUSION_CONFLICT';
        error.status = 400;
        error.connectedRows = connectedRows;
        throw error;
      }
      return false;
    });
  }
  if (ordinary && options?.holdShortGaps !== false) {
    // Audio repair identifies its targets before applying display-only rules.
    // Keep the original short-gap threshold independent of the reading floor.
    const speechAnalysis = options.speechAnalysis === true;
    const pendingAt = speechAnalysis ? () => Infinity : scribePointBoundary(segments);
    cues = cues.map((cue, index) => {
      const next = cues[index + 1];
      if (!next || next.start <= cue.end) return cue;
      const hold = next.start - cue.end <= 1 + 1e-9;
      const requested = hold ? next.start : speechAnalysis ? cue.end : scribeReadingEnd(cue, segments);
      const end = Math.min(requested, pendingAt(cue.start), next.start);
      if (end <= cue.end + 1e-9 || barriers.some(range => range.start < end && range.end > cue.end)) return cue;
      return hold && end === next.start ? { ...cue, end, holdEndAtNextStart: true } : { ...cue, end };
    });
    if (!speechAnalysis && segments.some(s => s.scribeDisplayGroup || s.scribeDisplayEnd)) {
      cues = applyScribeDisplay(cues, segments, SUBTITLE_SOURCE_INDICES);
    }
  }
  return options?.includeSourceIndices === true ? cues : cues.map(({ [SUBTITLE_SOURCE_INDICES]: ignored, ...cue }) => cue);
}

function subtitleStartTick(seconds, ticksPerSecond) {
  const scaled = seconds * ticksPerSecond;
  const nearest = Math.round(scaled);
  // Exact decimal ticks can acquire one floating-point multiplication error.
  // Every meaningful fraction still rounds upward so exports never start early.
  const tolerance = Number.EPSILON * Math.max(1, Math.abs(scaled));
  return Math.max(0, Math.abs(scaled - nearest) <= tolerance ? nearest : Math.ceil(scaled));
}

function formatSRT(seconds, isStart = false, minimumStart = null) {
  // Subprecision cues collapse to zero; never reverse or invent a positive hold.
  const totalMs = Math.max(
    isStart ? subtitleStartTick(seconds, 1000) : Math.max(0, Math.round(seconds * 1000)),
    minimumStart === null ? 0 : subtitleStartTick(minimumStart, 1000),
  );
  const h = Math.floor(totalMs / 3_600_000);
  const m = Math.floor((totalMs % 3_600_000) / 60_000);
  const s = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + ',' + String(ms).padStart(3, '0');
}

function formatASS(seconds, isStart = false, minimumStart = null) {
  const totalCs = Math.max(
    isStart ? subtitleStartTick(seconds, 100) : Math.max(0, Math.round(seconds * 100)),
    minimumStart === null ? 0 : subtitleStartTick(minimumStart, 100),
  );
  const h = Math.floor(totalCs / 360_000);
  const m = Math.floor((totalCs % 360_000) / 6000);
  const s = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return String(h) + ':' + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
}

export function generateSRT(segments, speakerColors = null, options = {}) {
  return renderSRT(buildSubtitleCues(segments ?? [], options), speakerColors);
}

// For validated, single-file SRT exports only. Keep the default, ZIP, and
// history paths independent of a user's temporary Premiere selection.
export function generatePremiereSRT(segments, plan) {
  const original = buildSubtitleCues(segments, { includeSourceIndices: true });
  const { cues, adjusted } = trimPremiereHolds(original, segments, SUBTITLE_SOURCE_INDICES, plan, subtitleStartTick);
  return { content: renderSRT(cues, null), adjusted };
}

function renderSRT(split, speakerColors) {
  if (split.length === 0) return '';
  const dialogue = split.map((seg, i) => {
    let line = seg.text;
    if (speakerColors && seg.speaker !== undefined) {
      const color = speakerColors[String(seg.speaker)] ?? '#FFFFFF';
      line = `<font color="${color}">${line}</font>`;
    }
    return `${i + 1}\n${formatSRT(seg.start, true)} --> ${formatSRT(seg.end, seg.holdEndAtNextStart === true, seg.start)}\n${line}`;
  });
  return dialogue.join('\n\n');
}

export function generateTXT(segments) {
  if (!segments || segments.length === 0) return '';
  // A plain transcript does not need a duration. Preserve point rows even
  // when another dialogue was explicitly excluded from this transcript.
  if (segments.some(isLocallyExcluded)
    && segments.every(segment => segment.speaker === undefined || segment.speaker === null || segment.speaker === '')) {
    const cues = buildSubtitleCues(segments, { holdShortGaps: false });
    if (segments.some(isScribeTimingMissing)) {
      // Keep the same exclusion conflict checks as timed formats above.
      return segments.filter(s => !isLocallyExcluded(s)).map(s => cleanText(s.text)).join(' ');
    }
    return cues.map(segment => cleanText(segment.text)).join(' ');
  }
  return segments.map((seg) => cleanText(seg.text)).join(' ');
}

/**
 * ASS 자막 생성 (스타일 옵션 지원)
 * @param {Array} segments
 * @param {Object} options
 * @param {string} options.position - 'top' | 'middle' | 'bottom' (기본: 'bottom')
 * @param {string} options.fontFamily - 폰트명 (기본: 'Pretendard')
 * @param {string} options.fontColor - HEX 색상 '#RRGGBB' (기본: '#FFFFFF')
 * @param {number} options.fontSize - 폰트 크기 (기본: 20)
 * @param {boolean} options.holdShortGaps - 일반 표시 공백 유지 (기본: true)
 */
export function generateASS(segments, options = {}, speakerColors = null) {
  if (!segments || segments.length === 0) return '';

  const {
    position = 'bottom',
    fontFamily = 'Pretendard',
    fontColor = '#FFFFFF',
    fontSize = ASS_DEFAULT_FONT_SIZE,
  } = options;

  // ASS Alignment: 하단(2), 중간(5), 상단(8)
  const alignmentMap = { top: 8, middle: 5, bottom: 2 };
  const alignment = alignmentMap[position] || 2;

  // HEX '#RRGGBB' → ASS '&H00BBGGRR' 변환
  function hexToASS(hex) {
    const clean = hex.replace('#', '');
    const r = clean.substring(0, 2);
    const g = clean.substring(2, 4);
    const b = clean.substring(4, 6);
    return `&H00${b.toUpperCase()}${g.toUpperCase()}${r.toUpperCase()}`;
  }

  const primaryColour = hexToASS(fontColor);
  const styleFormat = 'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding';
  const makeStyleLine = (name, color) =>
    `Style: ${name},${fontFamily},${fontSize},${hexToASS(color)},&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3,1,${alignment},60,60,50,1`;

  // PlayResX/Y가 없으면 libass·VSFilter가 384x288을 가정해서 1080p 영상에서 글자가
  // 약 3.75배로 확대된다. 기준 해상도를 명시해 Fontsize를 1080p 픽셀로 해석하게 한다.
  const scriptInfo = [
    '[Script Info]',
    'Title: 프리뷰 자막 머신',
    'ScriptType: v4.00+',
    'Collisions: Normal',
    `PlayResX: ${ASS_PLAY_RES_X}`,
    `PlayResY: ${ASS_PLAY_RES_Y}`,
    'ScaledBorderAndShadow: yes',
    // 자동 줄바꿈을 금지한다. 모든 Dialogue 텍스트는 앞 단계에서 28자 이하로 분할된다.
    'WrapStyle: 2',
    'PlayDepth: 0',
    '',
  ].join('\n');

  const speakerStyleLines = speakerColors
    ? Object.entries(speakerColors).map(([idx, hex]) => makeStyleLine(`Speaker${idx}`, hex))
    : [];

  const styles = [
    '[V4+ Styles]',
    styleFormat,
    makeStyleLine('Default', fontColor),
    ...speakerStyleLines,
    '',
  ].join('\n');

  const split = buildSubtitleCues(segments, options);
  if (split.length === 0) return '';

  const events = [
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...split.map((seg) => {
      const styleName = speakerColors && seg.speaker !== undefined
        ? `Speaker${seg.speaker}`
        : 'Default';
      return `Dialogue: 0,${formatASS(seg.start, true)},${formatASS(seg.end, seg.holdEndAtNextStart === true, seg.start)},${styleName},,0,0,0,,${escapeASSText(seg.text)}`;
    }),
  ].join('\n');

  return scriptInfo + styles + events;
}
