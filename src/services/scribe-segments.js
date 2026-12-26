import { normalizeLanguage } from './language.js';
import { koreanSubtitleBoundaryCost } from './korean-subtitle.js';

const EPSILON = 1e-9;
const MAX_ROWS = 5_000;
const MAX_TEXT = 1_000_000;
const MAX_CHARS = 28;

// Reference matching is confined to this parse. No provider identifiers,
// embeddings or extra fields are sent to the editor, storage or correction API.
const localSpeakers = new WeakMap();
export const scribeSourceSpeaker = row => localSpeakers.get(row);
const localSpaces = new WeakMap();
export const scribeTrailingSpace = row => localSpaces.get(row);

function invalidResponse() {
  const error = new Error('전사 응답을 안전하게 처리할 수 없습니다.');
  error.code = 'INVALID_RESPONSE';
  return error;
}

function failUnless(condition) {
  if (!condition) throw invalidResponse();
}

function singleLine(text) {
  return text.replace(/\s+/gu, ' ').trim();
}

function speakerKey(value, required) {
  if (value === undefined || value === null) {
    failUnless(!required);
    return 'unlabelled';
  }
  failUnless((typeof value === 'string' && value.trim().length > 0 && value.length <= 128)
    || (typeof value === 'number' && Number.isSafeInteger(value)));
  return `${typeof value}:${value}`;
}

function sentenceEnds(text) {
  if (!/[.!?。！？…]["'”’\])}]*$/u.test(text)) return false;
  // Preserve decimals, initialisms, and common English title abbreviations.
  return !/^(?:[A-Za-z]\.){2,}$/u.test(text)
    && !/^(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc)\.$/iu.test(text);
}

// A provider word is not a completed utterance. Brief gaps inside one turn
// belong to its word timings; completed sentences, pauses >0.3s, and speaker
// changes create separate sources. Existing sources are never merged here.
function splitUtterance(words, rawText) {
  const units = [];
  for (const word of words) {
    const previous = units.at(-1);
    const separator = previous ? rawText.slice(previous.textEnd, word.textStart) : '';
    if (previous && !/\s/u.test(separator)
      && !/\s/u.test(rawText[previous.textEnd - 1]) && !/^\s/u.test(word.word)) {
      previous.text = singleLine(previous.text + word.word);
      previous.words.push(word);
      previous.textEnd = word.textEnd;
    } else {
      units.push({ text: singleLine(word.word), words: [word], textEnd: word.textEnd });
    }
  }

  // Plan actual provider word boundaries. Never invent subword timestamps for
  // an unspaced token longer than the display cap; downstream fallback owns it.
  const plans = new Array(units.length + 1);
  plans[units.length] = { count: 0, cost: 0 };
  for (let start = units.length - 1; start >= 0; start -= 1) {
    let text = '';
    let best;
    for (let end = start; end < units.length; end += 1) {
      text += `${end === start ? '' : ' '}${units[end].text}`;
      if (text.length > MAX_CHARS && end > start) break;
      const next = end + 1;
      const rest = plans[next];
      const unused = Math.max(0, MAX_CHARS - text.length);
      const candidate = {
        next, count: rest.count + 1,
        cost: rest.cost + unused * unused / 4
          + (next < units.length ? koreanSubtitleBoundaryCost(text, units[next].text) : 0),
      };
      if (!best || candidate.count < best.count
        || (candidate.count === best.count && candidate.cost < best.cost)) best = candidate;
      if (text.length > MAX_CHARS) break;
    }
    plans[start] = best;
  }

  const parts = [];
  for (let start = 0; start < units.length;) {
    const next = plans[start].next;
    const selected = units.slice(start, next);
    const sourceWords = selected.flatMap((unit) => unit.words.map(({ word, start, end }) => ({ word, start, end })));
    failUnless(selected.map((unit) => unit.text).join(' ').length <= 10_000);
    let firstStart = Infinity;
    let lastEnd = 0;
    for (const word of sourceWords) {
      firstStart = Math.min(firstStart, word.start);
      lastEnd = Math.max(lastEnd, word.end);
    }
    parts.push({
      start: firstStart,
      end: lastEnd,
      text: selected.map((unit) => unit.text).join(' '),
      sourceWords,
    });
    start = next;
  }
  return parts;
}

function attachPointWords(segments) {
  const canAttach = (point, target) => target && target.scribeTurn === point.scribeTurn
    && target.end > target.start && point.start >= target.start - EPSILON
    && point.end <= target.end + EPSILON && target.text.length + point.text.length + 1 <= MAX_CHARS;
  for (let index = 0; index < segments.length;) {
    const point = segments[index];
    if (point.start !== point.end) {
      index += 1;
      continue;
    }
    const previous = segments[index - 1];
    const next = segments[index + 1];
    if (canAttach(point, previous)) {
      previous.text = `${previous.text} ${point.text}`;
      previous.sourceWords.push(...point.sourceWords);
      segments.splice(index, 1);
      index = Math.max(0, index - 1);
    } else if (canAttach(point, next)) {
      next.text = `${point.text} ${next.text}`;
      next.sourceWords.unshift(...point.sourceWords);
      segments.splice(index, 1);
      index = Math.max(0, index - 1);
    } else {
      index += 1;
    }
  }
  return segments;
}

/** Convert the Scribe word stream without logging or exposing provider data. */
export function parseScribeResponse(response, { language, diarize = false, durationSeconds } = {}) {
  failUnless(response && typeof response === 'object' && !Array.isArray(response));
  failUnless(typeof response.text === 'string' && response.text.length <= MAX_TEXT);
  failUnless(Array.isArray(response.words) && response.words.length <= 200_000);
  failUnless(typeof diarize === 'boolean');
  const providerDuration = response.audio_duration_secs;
  const durations = [durationSeconds, providerDuration].filter((value) => value !== undefined);
  for (const duration of durations) failUnless(typeof duration === 'number' && Number.isFinite(duration) && duration >= 0);
  if (durationSeconds !== undefined && providerDuration !== undefined) {
    failUnless(Math.abs(durationSeconds - providerDuration) <= 2 + EPSILON);
  }
  // Stored operation durations may have been rounded. Retain exact word times
  // within 1s of that bound, while respecting the provider's precise duration.
  const limit = Math.min(durationSeconds === undefined ? Infinity : durationSeconds + 1,
    providerDuration === undefined ? Infinity : providerDuration);
  failUnless(response.language_code === undefined || (typeof response.language_code === 'string'
    && /^[A-Za-z-]{2,32}$/u.test(response.language_code)));

  const words = [];
  const labels = new Map();
  let reconstructed = '';
  for (const item of response.words) {
    failUnless(item && typeof item === 'object' && !Array.isArray(item));
    failUnless(typeof item.text === 'string' && item.text.length > 0);
    failUnless(item.type === 'word' || item.type === 'spacing');
    const textStart = reconstructed.length;
    reconstructed += item.text;
    failUnless(reconstructed.length <= MAX_TEXT);
    failUnless(typeof item.start === 'number' && Number.isFinite(item.start) && item.start >= 0
      && typeof item.end === 'number' && Number.isFinite(item.end) && item.end >= item.start
      && item.end <= limit + EPSILON);
    if (item.type === 'spacing') {
      failUnless(/^\s+$/u.test(item.text));
      const previousWord = words.at(-1);
      if (previousWord && previousWord.end === item.start && previousWord.textEnd === textStart
        && (typeof item.speaker_id === 'string' || typeof item.speaker_id === 'number')
        && previousWord.key === `${typeof item.speaker_id}:${item.speaker_id}`) previousWord.spaceEnd = item.end;
      continue;
    }
    failUnless(item.text.trim().length > 0);
    const key = speakerKey(item.speaker_id, diarize);
    if (!labels.has(key)) {
      failUnless(labels.size < 20);
      labels.set(key, labels.size);
    }
    words.push({
      word: item.text, start: item.start, end: item.end, key,
      speaker: labels.get(key), textStart, textEnd: reconstructed.length,
    });
  }
  failUnless(singleLine(reconstructed).normalize('NFC') === singleLine(response.text).normalize('NFC'));
  failUnless(words.length > 0 || !response.text.trim());

  const segments = [];
  let pending = [];
  let turn = -1;
  let previous;
  const flush = () => {
    if (!pending.length) return;
    for (const part of splitUtterance(pending, reconstructed)) {
      const segment = { ...part, scribeTurn: turn, ...(diarize ? { speaker: pending[0].speaker } : {}) };
      if (!diarize && pending[0].key !== 'unlabelled') localSpeakers.set(segment, pending[0].speaker);
      if (!diarize && part.end === pending.at(-1).end && pending.at(-1).spaceEnd > part.end) {
        localSpaces.set(segment, pending.at(-1).spaceEnd);
      }
      segments.push(segment);
    }
    pending = [];
  };
  for (const word of words) {
    const speakerChanged = !previous || previous.key !== word.key;
    const boundary = previous && (speakerChanged || sentenceEnds(previous.word)
      || word.start - previous.end > 0.3 + EPSILON
      || word.start < previous.end - EPSILON);
    if (boundary) flush();
    if (speakerChanged) turn += 1;
    pending.push(word);
    previous = word;
  }
  flush();
  attachPointWords(segments);
  failUnless(segments.length <= MAX_ROWS);
  for (const segment of segments) {
    if (segment.start === segment.end && /[\p{L}\p{N}]/u.test(segment.text)) {
      segment.scribeTimingMissing = true;
    }
  }
  return {
    text: response.text,
    language: normalizeLanguage(response.language_code ?? (language === 'auto' ? undefined : language)),
    segments: diarize ? segments.map(({ scribeTurn, ...segment }) => segment) : segments,
  };
}
