import { isScribeTimingMissing } from './pending-timing.js';

// This is a review order, never a claim that a response is dispensable. Keep
// short nouns, negations and predicates in the utterance group. Only familiar
// response/interjection tokens, including exact repetitions, receive lower
// priority; a string made of unrelated response syllables is not sufficient.
const REACTION = /^(아이고|아이구|아유|어유|어휴|아휴|아하|으음|흐음|[아어오우으음응네예와허헉흠휴하히흐호헐])(?:\1)*$/u;
const compact = text => text.normalize('NFC').replace(/\s/gu, '');
const validTurn = row => Number.isSafeInteger(row?.scribeTurn) && row.scribeTurn >= 0;
const sourceKey = row => JSON.stringify([row.scribeTurn, row.start, row.end, compact(row.text)]);

function reviewClass(text) {
  const normalized = text.normalize('NFC');
  const tokens = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  const characters = tokens.reduce((count, token) => count + Array.from(token).length, 0);
  const reactions = tokens.length > 0 && tokens.every(token => REACTION.test(token));
  const repeated = reactions && (tokens.length > 1 || tokens.some(token => {
    const match = token.match(REACTION);
    return match[1].length < token.length;
  }));
  return {
    priority: reactions ? 'short' : 'phrase',
    kind: reactions ? repeated ? 'reaction-repeat' : 'reaction' : 'utterance',
    characters,
    tokens: tokens.length,
  };
}

function indexSources(sources) {
  const index = new Map();
  for (const source of sources) {
    if (!source || !validTurn(source) || typeof source.text !== 'string'
      || !Number.isFinite(source.start) || !Number.isFinite(source.end)
      || source.start < 0 || source.end < source.start) continue;
    const key = sourceKey(source);
    if (index.has(key)) index.set(key, null);
    else index.set(key, source);
  }
  return index;
}

function sourceReason(row, sources) {
  if (!validTurn(row)) return 'source_mismatch';
  const key = sourceKey(row);
  if (!sources.has(key)) return 'source_mismatch';
  const original = sources.get(key);
  if (!original) return 'source_ambiguous';
  const words = original.sourceWords;
  if (!Array.isArray(words) || words.length === 0 || words.some(word =>
    !word || typeof word.word !== 'string' || !Number.isFinite(word.start)
      || !Number.isFinite(word.end) || word.start !== row.start || word.end !== row.end)
    || compact(words.map(word => word.word).join('')) !== compact(original.text)) {
    return 'source_words_unverified';
  }
  // Every matching original word is itself a point. Neither an adjacent timed
  // word, a spacing token, nor a voiced region gives these words an end time.
  return 'source_point_has_no_duration';
}

/**
 * Prioritize unresolved Scribe dialogue after F without fabricating timing.
 * Existing positive rows, row order, exact text and all timestamps are kept.
 * The exact binding makes stale review metadata unusable after a user edit.
 */
export function prioritizeScribePoints(segments, sourceSegments) {
  const rows = Array.isArray(segments) ? segments : [];
  const sources = indexSources(Array.isArray(sourceSegments) ? sourceSegments : []);
  const summary = { considered: 0, phrase: 0, short: 0, repeated: 0,
    sourceBound: 0, recovered: 0, remaining: 0, reasons: {} };
  const output = rows.map(row => {
    if (!isScribeTimingMissing(row)) return row;
    const classification = reviewClass(row.text);
    const reason = sourceReason(row, sources);
    summary.considered += 1;
    summary.remaining += 1;
    summary[classification.priority] += 1;
    summary.repeated += Number(classification.kind === 'reaction-repeat');
    summary.sourceBound += Number(reason === 'source_point_has_no_duration');
    summary.reasons[reason] = (summary.reasons[reason] ?? 0) + 1;
    const metadata = { version: 1, ...classification, reason,
      matchingText: row.text, start: row.start, sourceEnd: row.end,
      turn: validTurn(row) ? row.scribeTurn : null };
    if (JSON.stringify(row.scribePointPriority) === JSON.stringify(metadata)) return row;
    return { ...row, scribePointPriority: metadata };
  });
  return { segments: output, summary };
}
