// Apply only a plan bound to the original, unmodified editor rows. The
// grouping never becomes input to transcription, word alignment or TXT.
import { isKoreanNominalTail } from './korean-subtitle.js';
import { mergeSubtitleReviews } from './subtitle-review.js';

const EPS = 1e-9;
const plain = s => s.normalize('NFC').replace(/[\s.,…·"'“”]/gu, '');
const answer = /^(?:(?:아|어|응|음|오|네|예|와|흠|아하|아유|아이고)+|아니요|아뇨|맞아|맞아요|그럼요|그래요|그죠|그렇죠|그렇지|알겠습니다|그럼|아니)$/u;
const question = /[?？!！]|(?:나요|습니까|할까|니|냐|맞죠)[. ]*$/u;

export function plannable(row) {
  const review = row?.subtitleReview;
  return Number.isSafeInteger(row?.scribeTurn) && row.scribeTurn >= 0 && row.speaker == null
    && row.end > row.start && row.start >= 0 && row.timingSource === 'word'
    && !row.scribeTimingMissing && !row.scribeRepair && !row.scribeAudioCandidate && row.scribeKeepSeparate !== true
    && !row.fixedCuePlan && !row.wordAlignedCues && row.audioStartFloor == null
    && !review?.timingConfirmation && !review?.timingCandidate && !review?.originalTiming
    && !review?.localStart && !review?.localExclusion && !review?.originalText && !review?.candidateText
    && !row.grammarPolish?.originalText && typeof row.text === 'string' && row.text.length <= 28;
}

// A short head can only introduce an adjacent continuation. Protect separate
// questions, answers and backchannels even within an ASR-assigned turn.
export function joinScore(a, b, left, right) {
  if (!plannable(a) || !plannable(b) || a.scribeTurn !== b.scribeTurn
    || a.end > b.start || b.start - a.end > 1 + EPS || left.end !== right.start
    || left.start !== a.start || right.start !== b.start || right.end < b.end
    || question.test(a.text) || question.test(b.text)) return 0;
  const first = plain(a.text), last = plain(b.text);
  const width = left.text.length + 1 + right.text.length;
  const duration = right.end - left.start;
  const head = right.start - left.start, tail = right.end - right.start;
  if (width > 28 || duration < .6 - EPS || width > 18 * duration + EPS
    || !/[가-힣]/u.test(first) || !/[가-힣]/u.test(last)
    || answer.test(first) || answer.test(last) || /^(네|예|응|아니요|아뇨|맞아요)(?:[\s.,]|$)/u.test(b.text)
    || /(?:님|씨|선생|사장|감독)$/u.test(first) || /^(?:안녕|반갑|감사|고맙|어서오)/u.test(last)
    || first === last || /^(그래서|근데|그러니까|이거는|저거는|그거는|그런데|저|이제|그리고)$/u.test(last)
    || (/(?:고|만|는|은|를|을|이|가|에서|같이|는데|니까|지만|면|까지|부터|처럼|때문에)$/u.test(last)
      && !/[^.][.。-]$/u.test(b.text) && /[^.][.。]$/u.test(a.text))) return 0;
  // Unlike a new sentence, a short nominal ending completes the same
  // phrase. Only use an existing hold, never extend the spoken interval.
  if (duration <= 4 + EPS && tail <= 1.2 + EPS && isKoreanNominalTail(a.text, b.text)) return 12;
  if (b.start - a.end > .3 + EPS || duration > 3.6 + EPS || Math.min(head, tail) >= .8 - EPS) return 0;
  const restart = (first.length >= 2 && last.startsWith(first))
    || /(?:\.{2,}|…|[-–])$/u.test(a.text.trim());
  const continuation = !/[.。]$/u.test(a.text.trim()) || /(?:지만|는데|니까|하면|하면요|하고|이라서|거나|해서|다가|라고|인데|으며)[.]$/u.test(a.text)
    || /^(?:하고|라고|이러|하는데|그래서|근데|그러니까|왜냐하면|그런데|이렇게|저렇게|그렇게|이걸|이건|이거|일단)(?:\s|$)/u.test(b.text);
  // The head is the maximum lead of the second phrase. Never move a long
  // sentence to the start of a preceding long sentence to fix a short tail.
  if (head > .8 + EPS && !(head <= 1 + EPS && /["”’]$/u.test(a.text) && /^(하고|라고)\s/u.test(b.text))) return 0;
  if (!restart && !continuation && !(head < .5 - EPS && b.start - a.end <= .15 + EPS
    && first.length <= 5 && last.length <= 8 && /[.]$/u.test(b.text))) return 0;
  return (head < .5 - EPS ? 8 : 1) + (tail < .5 - EPS ? 8 : 1) + (restart ? 2 : 0);
}

const matches = (tuple, row) => Array.isArray(tuple) && tuple.length === 3
  && tuple[0] === row.start && tuple[1] === row.end && tuple[2] === row.text;
const groupMatches = (plan, side, a, b) => plan?.version === 1 && plan.side === side
  && plan.turn === a.scribeTurn && matches(plan.left, a) && matches(plan.right, b);

export function applyScribeDisplay(cues, rows, ownerKey) {
  const output = [];
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i], next = cues[i + 1];
    const owners = cue[ownerKey], following = next?.[ownerKey];
    if (owners?.length !== 1 || following?.length !== 1 || following[0] !== owners[0] + 1) {
      output.push(cue);
      continue;
    }
    const a = rows[owners[0]], b = rows[following[0]];
    const plan = a.scribeDisplayEnd;
    if (plan?.version === 1 && plan.method === 'voiced_decay' && plannable(a)
      && plan.turn === a.scribeTurn && plan.start === a.start && cue.start === a.start
      && plan.sourceEnd === a.end && plan.matchingText === a.text
      && b.start === plan.nextStart && next.start === b.start && b.start - a.end > 1 + EPS
      && Number.isFinite(plan.end) && plan.end > cue.end && plan.end <= a.end + .5
      && b.start - plan.end > 1 + EPS && !b.subtitleReview?.localExclusion) {
      output.push({ ...cue, end: plan.end });
    } else if (groupMatches(a.scribeDisplayGroup, 'left', a, b)
      && groupMatches(b.scribeDisplayGroup, 'right', a, b) && joinScore(a, b, cue, next)) {
      const review = mergeSubtitleReviews(cue.subtitleReview, next.subtitleReview);
      output.push({ ...cue, text: cue.text + ' ' + next.text, end: next.end,
        holdEndAtNextStart: next.holdEndAtNextStart === true,
        [ownerKey]: [owners[0], following[0]], ...(review ? { subtitleReview: review } : {}) });
      i++;
    } else output.push(cue);
  }
  return output;
}
