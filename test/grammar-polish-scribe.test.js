import assert from 'node:assert/strict';
import test from 'node:test';
import { polishKoreanSegments } from '../src/services/grammar-polish.js';
import { buildSubtitleCues } from '../src/services/subtitle.js';

const sources = count => Array.from({ length: count }, (_, index) => ({
  start: index * 2, end: index * 2 + .4, text: `작업 ${index} 계획을 함께 확인하려고`, scribeTurn: index,
}));
const approve = groups => ({ accepted: groups.map(() => true) });
const rewrite = groups => ({ groups: groups.map(group => group.map(line => line.replace('계획을', '목표를'))) });
const charCount = batches => batches.flat(2).reduce((total, line) => total + Array.from(line).length, 0);
const legacyCues = (rows, options) => buildSubtitleCues(rows, options).map(row => ({ ...row, scribeTurn: String(row.scribeTurn) }));

test('Scribe selects suspicious wording across the whole timeline without increasing the previous call or text plan', async () => {
  const source = sources(300).map((row, index) => index % 3 === 0 ? { ...row, text: '네' } : row);
  const before = structuredClone(source), legacyBatches = [], batches = [];
  const legacy = await polishKoreanSegments(source, 'ko', {
    buildCues: legacyCues,
    rewriteLines: async groups => { legacyBatches.push(groups); return { groups }; }, verifyLines: approve,
  });
  const result = await polishKoreanSegments(source, 'ko', {
    rewriteLines: async groups => { batches.push(groups); return { groups }; }, verifyLines: approve,
  });
  const selection = result.summary.selection, positions = new Map(source.map((row, index) => [row.text, index]));
  const selected = batches.flat(2).map(line => positions.get(line));
  assert.ok(selected.length > 0 && selected.length <= 120);
  assert.ok(selected.some(index => index < 50));
  assert.ok(selected.some(index => index > 250));
  assert.ok(batches[0].flat().some(line => positions.get(line) >= 250));
  assert.ok(batches.flat(2).every(line => line !== '네'));
  assert.ok(result.metrics.calls <= legacy.metrics.calls);
  assert.ok(charCount(batches) <= charCount(legacyBatches));
  assert.ok(selection.selectedChars <= 3_360 && selection.selectedChars <= selection.legacyCharCap);
  assert.ok(selection.selectedCues <= selection.legacyCueCap);
  assert.ok(result.metrics.calls <= selection.maxCalls);
  assert.ok(selection.maxCalls <= 8);
  assert.ok(selection.plannedBatches <= 4);
  assert.ok(selection.selectedGroups <= 24);
  assert.equal(selection.inspectedCues, source.length);
  assert.equal(selection.clearResponseCues, 100);
  assert.equal(selection.processedCues, selection.selectedCues);
  assert.equal(selection.unprocessedCues + selection.processedCues, source.length);
  assert.deepEqual(result.segments, before);
  assert.deepEqual(source, before);
});

test('Scribe group fragmentation cannot increase the existing batch plan', async () => {
  const source = sources(180).map((row, index) => ({ ...row, scribeTurn: Math.floor(index / 12),
    start: index * .4, end: (index + 1) * .4, text: index % 3 ? row.text : '응' }));
  let oldCalls = 0, newCalls = 0;
  await polishKoreanSegments(source, 'ko', {
    buildCues: legacyCues,
    rewriteLines: async groups => { oldCalls++; return { groups }; }, verifyLines: approve,
  });
  const result = await polishKoreanSegments(source, 'ko', {
    rewriteLines: async groups => { newCalls++; return { groups }; }, verifyLines: approve,
  });
  assert.ok(newCalls <= oldCalls);
  assert.ok(result.summary.selection.selectedGroups <= oldCalls * 6);
});

test('Scribe finishes at most four rewrite and four verification batches when every selected slot changes', async () => {
  const source = sources(300); let rewriteCalls = 0, verifyCalls = 0;
  const result = await polishKoreanSegments(source, 'ko', {
    rewriteLines: async groups => { rewriteCalls++; return rewrite(groups); },
    verifyLines: async groups => { verifyCalls++; return approve(groups); },
  });
  assert.equal(rewriteCalls, 4);
  assert.equal(verifyCalls, 4);
  assert.equal(result.metrics.calls, 8);
  assert.equal(result.summary.selection.maxCalls, 8);
  assert.equal(result.summary.selection.coveredTimeBins, 6);
  assert.equal(result.applied, 24);
  assert.ok(result.summary.selection.selectedChars <= 3_360);
});

test('an excluded short response splits Scribe context rather than joining its two neighbours', async () => {
  const source = [
    { start: 0, end: .4, text: '이번 작업 계획을 함께 확인하려고', scribeTurn: 0 },
    { start: .4, end: .8, text: '네', scribeTurn: 0 },
    { start: .8, end: 1.2, text: '다음 작업 계획도 함께 확인하려고', scribeTurn: 0 },
    { start: 3, end: 3.4, text: '마지막 작업 계획도 함께 확인하려고', scribeTurn: 1 },
  ];
  const batches = [];
  const result = await polishKoreanSegments(source, 'ko', {
    rewriteLines: async groups => { batches.push(groups); return { groups }; }, verifyLines: approve,
  });
  assert.equal(result.summary.selection.clearResponseCues, 1);
  assert.ok(batches.flat().every(group => !group.includes('네')));
  assert.ok(batches.flat().every(group => !(group.includes(source[0].text) && group.includes(source[2].text))));
  assert.deepEqual(result.segments, source);
});

test('valid Scribe response slots survive a malformed neighbour and still require independent approval', async () => {
  const source = sources(6), before = structuredClone(source); let submitted, verified, calls = 0;
  const result = await polishKoreanSegments(source, 'ko', {
    rewriteLines: async groups => { calls++; submitted = groups; const result = rewrite(groups); result.groups[1] = null; return result; },
    verifyLines: async (originals, candidates) => { calls++; verified = { originals, candidates }; return approve(originals); },
  });
  assert.equal(calls, 2);
  assert.deepEqual(verified.originals, submitted);
  assert.deepEqual(verified.candidates[1], submitted[1]);
  assert.equal(result.applied, 5);
  assert.equal(result.summary.statuses.invalid_response, 1);
  assert.equal(result.unavailable, true);
  assert.equal(result.summary.selection.processedCues, 5);
  for (const row of result.segments) {
    const original = source.find(item => item.start === row.start);
    assert.equal(row.scribeTurn, original.scribeTurn);
    assert.equal(row.end, original.end);
    assert.equal(row.text, submitted[1].includes(original.text) ? original.text : original.text.replace('계획을', '목표를'));
  }
  assert.deepEqual(source, before);
});

test('missing outer slots and copied groups cannot shift Scribe response ownership', async () => {
  const source = sources(6);
  for (const missing of [true, false]) {
    let verifierCalls = 0;
    const result = await polishKoreanSegments(source, 'ko', {
      rewriteLines: async groups => ({ groups: missing ? rewrite(groups).groups.slice(1) : [...groups].reverse() }),
      verifyLines: async originals => { verifierCalls++; return approve(originals); },
    });
    assert.equal(result.applied, 0);
    assert.deepEqual(result.segments, source);
    assert.equal(verifierCalls, 0);
    assert.equal(result.metrics.calls, 1);
  }
});

test('a partial verifier result applies only its exact boolean-approved slots without retrying', async () => {
  const source = sources(6); let calls = 0;
  const result = await polishKoreanSegments(source, 'ko', {
    rewriteLines: async groups => { calls++; return rewrite(groups); },
    verifyLines: async groups => { calls++; return { accepted: groups.map((_, index) => index === 1 ? null : index !== 2) }; },
  });
  assert.equal(calls, 2);
  assert.equal(result.applied, 4);
  assert.equal(result.summary.statuses.invalid_response, 1);
  assert.equal(result.summary.statuses.meaning_or_timing_rejected, 1);
});

test('missing verifier slots cannot approve another Scribe group by shifting positions', async () => {
  const source = sources(6); let calls = 0;
  const result = await polishKoreanSegments(source, 'ko', {
    rewriteLines: async groups => { calls++; return rewrite(groups); },
    verifyLines: async groups => { calls++; return { accepted: groups.slice(1).map(() => true) }; },
  });
  assert.equal(calls, 2);
  assert.equal(result.applied, 0);
  assert.deepEqual(result.segments, source);
  assert.equal(result.summary.statuses.invalid_response, 6);
});

test('Scribe clear responses need no calls; unmarked and diarized inputs keep their existing path', async () => {
  const clear = ['네', '음', '아하', '맞아요', '알겠습니다'].map((text, index) => ({
    start: index * 2, end: index * 2 + .5, text, scribeTurn: index,
  }));
  let calls = 0;
  const options = { rewriteLines: async groups => { calls++; return { groups }; }, verifyLines: approve };
  const skipped = await polishKoreanSegments(clear, 'ko', options);
  assert.equal(calls, 0);
  assert.equal(skipped.summary.selection.clearResponseCues, 5);
  for (const source of [clear.map(({ scribeTurn, ...row }) => row), clear.map(row => ({ ...row, speaker: 0 }))]) {
    const result = await polishKoreanSegments(source, 'ko', options);
    assert.equal(result.summary.selection, undefined);
    assert.deepEqual(result.segments, source);
  }
  assert.equal(calls, 2);
});

test('Scribe verifier errors and cancellation keep originals without adding requests', async () => {
  const source = sources(30); let calls = 0;
  const result = await polishKoreanSegments(source, 'ko', {
    rewriteLines: async groups => { calls++; return rewrite(groups); },
    verifyLines: async () => { calls++; throw new Error('synthetic verifier failure'); },
  });
  assert.equal(calls, 2);
  assert.equal(result.applied, 0);
  assert.deepEqual(result.segments, source);
  const aborted = await polishKoreanSegments(source, 'ko', {
    signal: AbortSignal.abort(), rewriteLines: async groups => { calls++; return rewrite(groups); }, verifyLines: approve,
  });
  assert.equal(calls, 2);
  assert.equal(aborted.applied, 0);
  assert.deepEqual(aborted.segments, source);
});

test('Scribe guards repetition, register, questions and deleted speech even when verification approves', async () => {
  for (const [text, candidate] of [
    ['같이 같이 확인해 보려고 해요', '함께 확인해 보려고 해요'],
    ['지금 이 부분을 다시 볼까요?', '지금 이 부분을 다시 봤어요.'],
    ['설명이 조금 더 필요해요', '설명이 조금 더 필요하다'],
    ['아 일단 여기 좀 보세요', '일단 여기 좀 보세요'],
  ]) {
    const rows = [{ start: 0, end: 2, scribeTurn: 0, text }];
    const r = await polishKoreanSegments(rows, 'ko', {
      rewriteLines: async () => ({ groups: [[candidate]] }), verifyLines: approve,
    });
    assert.deepEqual(r.segments, rows);
    assert.equal(r.summary.statuses.unsafe_candidate, 1);
  }
});
