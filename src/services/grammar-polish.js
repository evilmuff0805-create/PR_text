import { buildSubtitleCues } from './subtitle.js';
import { evaluateSpokenTextCorrection } from './postprocess.js';
import { normalizeLanguage } from './language.js';

export const POLISH_MODES = new Set(['preserve', 'grammar']);
const MAX_CUES_PER_GROUP = 12;
const MAX_GROUPS_PER_CALL = 6;
const MAX_SCRIBE_BATCHES = 4;
const MAX_TOTAL_CUES = 120;
const MAX_INPUT_CHARS = 3_360;
const MAX_CUE_CHARS = 28;
// Real dialogue benchmarking showed that rewrite + independent review can
// exceed 12s for a 12-window batch. Keep a 30s per-batch ceiling and the
// existing 60s whole-file budget.
const CALL_TIMEOUT_MS = 30_000;
const TOTAL_BUDGET_MS = 60_000;
const NUMBER = /[+\-−±∓＋－]?\p{N}+(?:[.,:/~–—-]\p{N}+)*/gu;
const ENGLISH = /[A-Za-z]+(?:[.'’-][A-Za-z]+)*/gu;

function sameCueTimeline(before, after) {
  return before.length === after.length && before.every((cue, index) => {
    const next = after[index];
    return cue.start === next.start && cue.end === next.end && cue.speaker === next.speaker;
  });
}

function signature(text, pattern) {
  return [...String(text ?? '').matchAll(new RegExp(pattern.source, 'gu'))].map((match) => match[0]);
}

function isDiarized(cues) {
  return cues.some((cue) => cue.speaker !== undefined && cue.speaker !== null && cue.speaker !== '');
}

function canJoinCueWindow(previous, next, diarized) {
  if (previous.scribeTurn !== next.scribeTurn) return false;
  if (diarized && previous.speaker !== next.speaker) return false;
  const gap = Number(next.start) - Number(previous.end);
  if (!Number.isFinite(gap) || gap < -1e-9) return false;
  // Diarized speech never groups across a positive silence. Ordinary speech
  // follows the existing 0.3s dependency-tail bound; larger pauses start a
  // new sentence window and are never filled by the rewrite.
  return diarized ? gap <= 1e-9 : gap <= 0.3 + 1e-9;
}

function makeGroups(cues) {
  const groups = [];
  const diarized = isDiarized(cues);
  for (let index = 0; index < cues.length;) {
    const group = [index];
    while (index + 1 < cues.length && group.length < MAX_CUES_PER_GROUP
      && canJoinCueWindow(cues[index], cues[index + 1], diarized)) {
      index += 1;
      group.push(index);
    }
    groups.push(group);
    index += 1;
  }
  return groups;
}

function validCandidate(source, candidate) {
  if (typeof candidate !== 'string') return false;
  const cleaned = candidate.replace(/\s+/gu, ' ').trim();
  if (!cleaned || cleaned !== candidate || /[\r\n\t\u0000-\u001f\u007f]/u.test(candidate)) return false;
  if (Array.from(candidate).length > MAX_CUE_CHARS) return false;
  if (hasFormalKoreanEnding(source) && !hasFormalKoreanEnding(candidate)) return false;
  if (JSON.stringify(signature(source, NUMBER)) !== JSON.stringify(signature(candidate, NUMBER))) return false;
  if (JSON.stringify(signature(source, ENGLISH)) !== JSON.stringify(signature(candidate, ENGLISH))) return false;
  return true;
}

function hasFormalKoreanEnding(text) {
  return /(?:니다|니까|십시오)[.!?…。、」』"”’)]*$/u.test(String(text ?? '').trim());
}

function koreanEojeolCounts(text) {
  const counts = new Map();
  for (const eojeol of String(text ?? '').match(/[가-힣]+/gu) || []) {
    counts.set(eojeol, (counts.get(eojeol) || 0) + 1);
  }
  return counts;
}

function preservesKoreanEojeolOwnership(sourceGroup, candidateGroup) {
  const sourceCounts = sourceGroup.map(koreanEojeolCounts);
  const candidateCounts = candidateGroup.map(koreanEojeolCounts);
  for (let sourceIndex = 0; sourceIndex < sourceCounts.length; sourceIndex += 1) {
    for (const [eojeol, sourceCount] of sourceCounts[sourceIndex]) {
      if ((candidateCounts[sourceIndex].get(eojeol) || 0) >= sourceCount) continue;
      for (let candidateIndex = 0; candidateIndex < candidateCounts.length; candidateIndex += 1) {
        if (candidateIndex === sourceIndex) continue;
        if ((candidateCounts[candidateIndex].get(eojeol) || 0)
          > (sourceCounts[candidateIndex].get(eojeol) || 0)) return false;
      }
    }
  }
  return true;
}

function addUsage(total, usage = {}) {
  for (const key of Object.keys(total)) {
    total[key] += Number.isSafeInteger(usage[key]) && usage[key] > 0 ? usage[key] : 0;
  }
}

function summarizeStatuses(statuses) {
  return statuses.reduce((counts, status) => {
    counts[status] = (counts[status] || 0) + 1;
    return counts;
  }, {});
}

function isClearShortResponse(text) {
  const plain = String(text ?? '').replace(/[\s.!?…,'"“”‘’。、！？]/gu, '');
  return plain.length <= 10 && /^(?:(?:네|넵|예|응|어|음|아|오|와|흠|아하){1,4}|아니요|아니에요|맞아요|맞습니다|그렇죠|그쵸|그래요|그래|그럼요|그러게요|알겠어요|알겠습니다|좋아요|좋습니다|괜찮아요|감사합니다|고맙습니다)$/u.test(plain);
}

function preservesSpeech(source, candidate) {
  if (source === candidate) return true;
  if (!evaluateSpokenTextCorrection(source, candidate).accepted) return false;
  // Maintain level of politeness and question/statement boundaries.
  const register = line => /(?:요|죠|유|니다|니까|십시오)[.!?…]*$/u.test(line);
  const question = line => /[?？]$/u.test(line);
  return register(source) === register(candidate) && question(source) === question(candidate);
}

// Korean final-consonant agreement is a selection hint only. Never rewrite locally.
function suspiciousParticle(tokens) {
  return tokens.some(word => {
    if (word.length < 2 || !/[을를은는이가]$/u.test(word)) return false;
    const hasFinal = (word.charCodeAt(word.length - 2) - 0xac00) % 28 !== 0;
    return hasFinal ? /[를는가]$/u.test(word) : /[을은이]$/u.test(word);
  });
}

function suspicionScore(group, cues) {
  const rows = group.map(index => cues[index]);
  const text = rows.map(row => row.text).join(' ');
  const tokens = text.match(/[가-힣]+/gu) ?? [];
  // This is a local priority hint, never a grammar verdict or permission to edit.
  let score = tokens.length >= 4 && text.length >= 12 ? 1 : 0;
  if (tokens.length > 1 && suspiciousParticle(tokens)) score += 3;
  if (rows.some(row => row.subtitleReview?.issues?.some(issue => [
    'word_timing_fallback', 'correction_alignment_rejected', 'correction_guard_rejected',
    'chunk_boundary_unverified', 'audio_recheck_inconclusive',
  ].includes(issue.code)))) score += 5;
  if (tokens.length >= 2 && /(?:는데|지만|면서|라고|다고|냐고|자고|해서|하고|하는|되는|것을|것이|수|때|이유는)[.!?…]*$/u.test(text)) score += 3;
  if (tokens.length >= 3 && /(?:거거든|하는 거|되는 거|것이기|것인데|라고 하는|다고 하는)/u.test(text)) score += 2;
  if (tokens.length >= 4 && tokens.some((token, index) => index > 0 && token === tokens[index - 1])) score += 1;
  if ((text.match(/[“‘「『(]/gu) ?? []).length !== (text.match(/[”’」』)]/gu) ?? []).length) score += 2;
  if (group.length > 1 && tokens.length >= 4) score += 1;
  return score;
}

function selectScribeGroups(supported, cues, legacyGroups, statuses) {
  const caps = { groups: Math.min(legacyGroups.length, MAX_SCRIBE_BATCHES * MAX_GROUPS_PER_CALL), cues: legacyGroups.flat().length,
    chars: legacyGroups.flat().reduce((sum, index) => sum + Array.from(cues[index].text).length, 0) };
  const selected = [], candidates = [];
  for (const group of supported) {
    const runs = [];
    let remaining = [];
    for (const index of group) {
      const clear = isClearShortResponse(cues[index].text);
      statuses[index] = clear ? 'clear_response' : 'not_suspicious';
      if (clear) {
        if (remaining.length) runs.push(remaining);
        remaining = [];
      } else remaining.push(index);
    }
    if (remaining.length) runs.push(remaining);
    // An excluded response is a context boundary, never a gap to splice over.
    for (const run of runs) {
      // Small files that fit in one batch can cover all substantive dialogue.
      const score = suspicionScore(run, cues) || (supported.length <= MAX_GROUPS_PER_CALL ? 1 : 0);
      if (!score) continue;
      for (const index of run) statuses[index] = 'not_selected';
      candidates.push({ group: run, score,
        chars: run.reduce((sum, index) => sum + Array.from(cues[index].text).length, 0),
        start: cues[run[0]].start });
    }
  }
  const start = cues[0]?.start ?? 0, end = Math.max(start, ...cues.map(cue => cue.end));
  const buckets = Array.from({ length: MAX_GROUPS_PER_CALL }, () => []);
  for (const item of candidates) buckets[Math.min(MAX_GROUPS_PER_CALL - 1,
    Math.max(0, Math.floor((item.start - start) / Math.max(end - start, 1e-9) * MAX_GROUPS_PER_CALL)))].push(item);
  for (const bucket of buckets) bucket.sort((a, b) => b.score - a.score || a.start - b.start);
  let count = 0, chars = 0;
  // The first batch reaches both ends and the middle before revisiting a bin.
  const order = caps.groups === 1
    ? [buckets.reduce((best, bucket, index) => (bucket[0]?.score ?? -1) > (buckets[best][0]?.score ?? -1) ? index : best, 0)]
    : [0, 5, 2, 3, 1, 4];
  let pending = true;
  while (pending && selected.length < caps.groups) {
    pending = false;
    for (const bucketIndex of order) {
      const bucket = buckets[bucketIndex];
      while (bucket.length) {
        pending = true;
        const item = bucket.shift();
        if (selected.length >= caps.groups) break;
        if (count + item.group.length > Math.min(MAX_TOTAL_CUES, caps.cues)
          || chars + item.chars > Math.min(MAX_INPUT_CHARS, caps.chars)) continue;
        selected.push(item.group); count += item.group.length; chars += item.chars;
        for (const index of item.group) statuses[index] = 'skipped';
        break;
      }
    }
  }
  return { groups: selected, selection: { mode: 'scribe_distributed', inspectedCues: cues.length,
    suspiciousCues: candidates.reduce((sum, item) => sum + item.group.length, 0),
    selectedCues: count, selectedChars: chars, selectedGroups: selected.length,
    plannedBatches: Math.ceil(selected.length / MAX_GROUPS_PER_CALL),
    maxCalls: Math.ceil(caps.groups / MAX_GROUPS_PER_CALL) * 2,
    legacyCueCap: caps.cues, legacyCharCap: caps.chars,
    coveredTimeBins: new Set(selected.map(group => Math.min(MAX_GROUPS_PER_CALL - 1,
      Math.max(0, Math.floor((cues[group[0]].start - start) / Math.max(end - start, 1e-9) * MAX_GROUPS_PER_CALL))))).size,
    ...(selected.length ? { selectedStartSeconds: Math.min(...selected.map(group => cues[group[0]].start)),
      selectedEndSeconds: Math.max(...selected.map(group => cues[group.at(-1)].end)) } : {}),
    clearResponseCues: statuses.filter(status => status === 'clear_response').length } };
}

/** Rewrites Korean subtitle windows as an opt-in post-processing stage.
 * The same cue count, cue ownership, speaker, and times are mandatory.
 * Any failed mapping or meaning/timing review rolls back the entire window. */
export async function polishKoreanSegments(segments, language, {
  rewriteLines,
  verifyLines,
  polishLines,
  signal,
  buildCues = buildSubtitleCues,
} = {}) {
  const startedAt = Date.now();
  let calls = 0;
  let model;
  let requestedModel;
  let fallbackUsed = false;
  const usage = { promptTokens: 0, cachedTokens: 0, cacheWriteTokens: 0, completionTokens: 0, totalTokens: 0 };
  const metrics = () => ({ wallMs: Date.now() - startedAt, calls, ...(model ? { model } : {}), ...(requestedModel ? { requestedModel } : {}), fallbackUsed, usage });
  const normalized = normalizeLanguage(language);
  if (normalized !== 'ko') {
    return { segments, applied: 0, skipped: segments.length, unavailable: false, metrics: metrics() };
  }

  const cues = buildCues(segments, { holdShortGaps: false }).map((cue) => ({ ...cue }));
  // Untimed dialogue is editor-only. It must survive a successful rewrite
  // of other rows, even though it cannot be sent as a timed cue.
  const points = segments.filter(row => row.scribeTimingMissing === true && row.start === row.end);
  if (cues.length + points.length > 5_000) {
    return { segments, applied: 0, skipped: cues.length, unavailable: false, limited: true,
      summary: { statuses: { limit: cues.length } }, metrics: metrics() };
  }
  const beforeCues = buildCues(cues, { holdShortGaps: false });
  if (!sameCueTimeline(cues, beforeCues)) {
    return { segments, applied: 0, skipped: cues.length, unavailable: true, limited: false,
      summary: { statuses: { timeline_fallback: cues.length } }, metrics: metrics() };
  }
  const baseline = cues.map((cue) => ({ ...cue }));
  const statuses = Array(cues.length).fill('skipped');
  const ordinaryScribe = !isDiarized(segments) && cues.length > 0
    && cues.every(cue => Number.isSafeInteger(cue.scribeTurn) && cue.scribeTurn >= 0);
  const groups = makeGroups(cues);
  const reviewRanges = segments.filter((segment) => segment.subtitleReview?.candidateText
    || segment.subtitleReview?.timingCandidate).map((segment) => [Number(segment.start), Number(segment.end)]);
  let eligibleGroups = [];
  const supportedGroups = [];
  let selection;
  let selectedCues = 0;
  let selectedChars = 0;
  let limited = false;

  for (const group of groups) {
    const groupCues = group.map((index) => cues[index]);
    if (groupCues.some((cue) => reviewRanges.some(([start, end]) => (
      Number(cue.start) < end && Number(cue.end) > start
    )))) {
      for (const index of group) statuses[index] = 'review_pending';
      continue;
    }
    if (groupCues.some((cue) => typeof cue.text !== 'string' || !cue.text.trim()
      || Array.from(cue.text).length > MAX_CUE_CHARS || !/[가-힣]/u.test(cue.text))) {
      for (const index of group) statuses[index] = 'unsupported_cue';
      continue;
    }
    const length = groupCues.reduce((sum, cue) => sum + Array.from(cue.text).length, 0);
    supportedGroups.push(group);
    if (selectedCues + group.length > MAX_TOTAL_CUES || selectedChars + length > MAX_INPUT_CHARS) {
      limited = true;
      for (const index of group) statuses[index] = 'limit';
      continue;
    }
    selectedCues += group.length;
    selectedChars += length;
    eligibleGroups.push(group);
  }

  if (ordinaryScribe) {
    const selected = selectScribeGroups(supportedGroups, cues, eligibleGroups, statuses);
    eligibleGroups = selected.groups;
    selection = selected.selection;
    limited = statuses.includes('not_selected');
  }
  const summary = () => ({ statuses: summarizeStatuses(statuses), ...(selection ? { selection: {
    ...selection,
    processedCues: statuses.filter(status => ['applied', 'unchanged', 'unsafe_candidate', 'meaning_or_timing_rejected'].includes(status)).length,
    unprocessedCues: statuses.filter(status => !['applied', 'unchanged', 'unsafe_candidate', 'meaning_or_timing_rejected'].includes(status)).length,
  } } : {}) });

  const rewriter = typeof rewriteLines === 'function' ? rewriteLines : polishLines;
  if (!eligibleGroups.length || typeof rewriter !== 'function' || typeof verifyLines !== 'function') {
    const unavailable = typeof verifyLines !== 'function';
    if (unavailable) for (const group of eligibleGroups) for (const index of group) statuses[index] = 'verifier_unavailable';
    return { segments, applied: 0, skipped: segments.length, unavailable, limited,
      summary: summary(), metrics: metrics() };
  }

  let unavailable = false;
  let applied = 0;
  for (let offset = 0; offset < eligibleGroups.length; offset += MAX_GROUPS_PER_CALL) {
    if (signal?.aborted || Date.now() - startedAt >= TOTAL_BUDGET_MS) {
      unavailable = true;
      for (const group of eligibleGroups.slice(offset).flat()) statuses[group] = 'timeout';
      break;
    }
    const groupBatch = eligibleGroups.slice(offset, offset + MAX_GROUPS_PER_CALL);
    const sourceGroups = groupBatch.map((group) => group.map((index) => cues[index].text));
    const remaining = TOTAL_BUDGET_MS - (Date.now() - startedAt);
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(new Error('문장 다듬기 시간 초과')),
      Math.min(CALL_TIMEOUT_MS, remaining));
    const request = async (fn) => {
      calls += 1;
      const result = await fn(sourceGroups, { signal: controller.signal });
      model ||= result?.model;
      requestedModel ||= result?.requestedModel;
      fallbackUsed ||= result?.fallbackUsed === true;
      addUsage(usage, result?.usage);
      return result;
    };
    let rewritten;
    let verdict;
    let apiError;
    let validSlots;
    let structurallySafe;
    try {
      let rejectOnAbort;
      const abortPromise = new Promise((_, reject) => { rejectOnAbort = reject; });
      const reject = () => rejectOnAbort(controller.signal.reason || new Error('문장 다듬기 취소'));
      if (controller.signal.aborted) reject();
      else controller.signal.addEventListener('abort', reject, { once: true });
      try {
        rewritten = await Promise.race([request(rewriter), abortPromise]);
        const candidateGroups = rewritten?.groups;
        validSlots = sourceGroups.map((group, index) => Array.isArray(candidateGroups?.[index])
          && candidateGroups[index].length === group.length
          && candidateGroups[index].every(line => typeof line === 'string' && line.trim()));
        if (!Array.isArray(candidateGroups) || candidateGroups.length !== sourceGroups.length
          || (!ordinaryScribe && candidateGroups.some((candidate, index) => !Array.isArray(candidate)
            || candidate.length !== sourceGroups[index].length
            || candidate.some((line) => typeof line !== 'string' || !line.trim())))) {
          apiError = 'invalid_response';
        } else {
          structurallySafe = sourceGroups.map((sourceGroup, groupIndex) => (
            validSlots[groupIndex] && candidateGroups[groupIndex].every((line, lineIndex) => validCandidate(sourceGroup[lineIndex], line)
              && (!ordinaryScribe || preservesSpeech(sourceGroup[lineIndex], line)))
              && preservesKoreanEojeolOwnership(sourceGroup, candidateGroups[groupIndex])
              && (!ordinaryScribe || !sourceGroups.some((other, otherIndex) => otherIndex !== groupIndex
                && JSON.stringify(other) !== JSON.stringify(sourceGroup)
                && JSON.stringify(other) === JSON.stringify(candidateGroups[groupIndex])))
          ));
          const reviewGroups = sourceGroups.map((sourceGroup, groupIndex) => (
            structurallySafe[groupIndex] ? candidateGroups[groupIndex] : sourceGroup
          ));
          if (candidateGroups.some((group, index) => validSlots[index]
            && (!ordinaryScribe || structurallySafe[index])
            && group.some((line, lineIndex) => line !== sourceGroups[index][lineIndex]))) {
            verdict = await Promise.race([request((input, options) => verifyLines(sourceGroups, reviewGroups, ordinaryScribe ? { ...options, allowInvalidSlots: true } : options)), abortPromise]);
          } else {
            verdict = { accepted: sourceGroups.map(() => true), model: rewritten.model,
              usage: { promptTokens: 0, cachedTokens: 0, cacheWriteTokens: 0, completionTokens: 0, totalTokens: 0 } };
          }
          if (!Array.isArray(verdict?.accepted) || verdict.accepted.length !== sourceGroups.length
            || (!ordinaryScribe && verdict.accepted.some((accepted) => typeof accepted !== 'boolean'))) apiError = 'invalid_response';
        }
      } finally {
        controller.signal.removeEventListener('abort', reject);
      }
    } catch (error) {
      apiError = controller.signal.aborted ? 'timeout'
        : ordinaryScribe && error?.code === 'INVALID_GRAMMAR_RESPONSE' ? 'invalid_response' : 'api_error';
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }

    if (apiError) {
      unavailable = true;
      for (const group of groupBatch) for (const index of group) statuses[index] = apiError;
      if (apiError === 'timeout' || apiError === 'api_error') {
        for (const group of eligibleGroups.slice(offset + groupBatch.length)) {
          for (const index of group) statuses[index] = apiError;
        }
        break;
      }
      continue;
    }

    const candidateGroups = rewritten.groups;
    for (let groupIndex = 0; groupIndex < groupBatch.length; groupIndex += 1) {
      const group = groupBatch[groupIndex];
      const candidateGroup = candidateGroups[groupIndex];
      if (!validSlots[groupIndex] || typeof verdict.accepted[groupIndex] !== 'boolean') {
        unavailable = true;
        for (const index of group) statuses[index] = 'invalid_response';
        continue;
      }
      const accepted = structurallySafe[groupIndex] && verdict.accepted[groupIndex] === true;
      if (!accepted) {
        for (const index of group) statuses[index] = structurallySafe[groupIndex] ? 'meaning_or_timing_rejected' : 'unsafe_candidate';
        continue;
      }
      for (let lineIndex = 0; lineIndex < group.length; lineIndex += 1) {
        const cueIndex = group[lineIndex];
        const candidate = candidateGroup[lineIndex];
        if (candidate !== baseline[cueIndex].text) {
          const { wordAlignedCues: ignoredWordCues, timingSource: ignoredTimingSource, ...safeCue } = baseline[cueIndex];
          baseline[cueIndex] = { ...safeCue, text: candidate, timingSource: 'speech_window' };
          applied += 1;
          statuses[cueIndex] = 'applied';
        } else statuses[cueIndex] = 'unchanged';
      }
    }
  }

  if (applied) {
    const afterCues = buildCues(baseline, { holdShortGaps: false });
    if (!sameCueTimeline(beforeCues, afterCues)) {
      return { segments, applied: 0, skipped: cues.length, unavailable: true, limited, metrics: metrics() };
    }
    const annotated = baseline.map((cue, index) => {
      const status = statuses[index] || 'skipped';
      if (status === 'applied') return { ...cue, grammarPolish: {
        originalText: cues[index].text,
        originalTimingSource: cues[index].timingSource,
        status,
      } };
      return { ...cue, grammarPolish: { status } };
    });
    if (points.length) {
      annotated.push(...points);
      annotated.sort((a, b) => a.start - b.start || a.end - b.end);
    }
    return { segments: annotated, applied, skipped: cues.length - applied,
      unavailable, limited, summary: summary(), metrics: metrics() };
  }

  // If nothing was rewritten, return the original editor rows byte-for-byte.
  // This keeps an opt-in no-op from changing the saved row layout.
  return { segments, applied: 0, skipped: cues.length, unavailable, limited,
    summary: summary(), metrics: metrics() };
}
