import test from 'node:test';
import assert from 'node:assert/strict';
import { parseScribeResponse } from '../src/services/scribe-segments.js';
import { planScribeDisplay, voicedDisplayEnd } from '../src/services/scribe-g.js';
import { buildSubtitleCues, generateASS, generatePremiereSRT, generateSRT, generateTXT, SUBTITLE_SOURCE_INDICES } from '../src/services/subtitle.js';
import { orderedTimingRows, subtitleEditSignature } from '../client/src/utils/subtitle-review.js';
import { readResultDraft, writeResultDraft } from '../client/src/utils/result-drafts.js';
import { scribeDisplayReview } from '../client/src/utils/scribe-display-review.js';

function fixture(a = '처음...', b = '처음부터요.', gap = .1, speaker = 'one') {
  const words = [
    { type: 'word', text: a, start: 1, end: 1.25, speaker_id: 'one' },
    { type: 'spacing', text: ' ', start: 1.25, end: 1.25 + gap, speaker_id: 'one' },
    { type: 'word', text: b, start: 1.25 + gap, end: 2.4, speaker_id: speaker },
  ];
  const { segments } = parseScribeResponse({ words, text: a + ' ' + b, language_code: 'ko' });
  return { sourceSegments: segments, segments: segments.map(({ sourceWords, ...r }) => ({ ...r, timingSource: 'word' })) };
}
async function plan(f = fixture(), flags = {}) {
  return (await planScribeDisplay({ segments: f.segments, summary: {} }, { sourceSegments: f.sourceSegments, ...flags })).segments;
}

function phrase(head, tail, gap = .82, speaker = 'one') {
  const words = [
    { type: 'word', text: head, start: 1, end: 3.24, speaker_id: 'one' },
    { type: 'spacing', text: ' ', start: 3.24, end: 3.24 + gap, speaker_id: 'one' },
    { type: 'word', text: tail, start: 3.24 + gap, end: 3.72 + gap, speaker_id: speaker },
  ];
  const { segments } = parseScribeResponse({ words, text: head + ' ' + tail, language_code: 'ko' });
  return { sourceSegments: segments, segments: segments.map(({ sourceWords, ...r }) => ({ ...r, timingSource: 'word' })) };
}

test('a short nominal predicate completes a verified modifier without changing source times or repeated words', async () => {
  for (const [head, tail, gap] of [
    ['여기 그 그 동네에서 축제 하는', '날이에요.', .82], ['우리가 직접 만든', '작품입니다.', 1],
    ['처음 보는', '풍경이죠.', .76], ['제가 사는', '동네예요.', .7], ['준비했던', '요리예요.', .31],
  ]) {
    const f = phrase(head, tail, gap);
    assert.equal(f.segments.length, 2);
    const result = await plan(f);
    const [merged, extra] = buildSubtitleCues(result);
    assert.equal(extra, undefined);
    assert.deepEqual([merged.start, merged.end, merged.text], [1, f.segments[1].end, head + ' ' + tail.slice(0, -1)]);
    assert.equal(generateTXT(result), generateTXT(f.segments));
    assert.ok(generateASS(result).includes(merged.text));
    assert.equal(generatePremiereSRT(result, { timebase: 30, ntsc: false, cuts: [150], protectedRanges: [] }).content, generateSRT(result));
    assert.deepEqual(await plan(f, { batch: true }), f.segments);
    assert.deepEqual(buildSubtitleCues(result, { holdShortGaps: false }), buildSubtitleCues(f.segments, { holdShortGaps: false }));
    assert.equal(buildSubtitleCues([{ ...result[0], scribeKeepSeparate: true }, result[1]]).length, 2);
  }
});

test('nominal grouping does not cross speaker, topic, sentence, answer, long pause or line limit', async () => {
  for (const f of [
    phrase('내가 만든', '작품이에요.', .82, 'two'), phrase('내가 만든', '작품이에요.', 1.001),
    phrase('지금 하는', '일이에요?'), phrase('하는.', '날이에요.'), phrase('처음 보는', '아니에요.'),
    phrase('이번 여행은 일본', '내일이에요.'), phrase('오늘은', '일요일이에요.'), phrase('저는', '학생입니다.'),
    phrase('오늘 제가 여기 처음 와서 직접 정성껏 만든', '작품이에요.'),
    phrase('조금 쉬었는데', '날이에요.'), phrase('여기서 하는', '다른 이야기예요.'),
  ]) {
    assert.deepEqual(await plan(f), f.segments);
  }
});

test('G keeps raw rows, exact repetition and TXT. Only ordinary timed display coalesces the two fragments', async () => {
  const f = fixture(), before = structuredClone(f.segments), result = await plan(f);
  assert.deepEqual(f.segments, before);
  assert.equal(generateTXT(result), generateTXT(before));
  const [cue, extra] = buildSubtitleCues(result, { includeSourceIndices: true });
  assert.equal(extra, undefined);
  assert.deepEqual([cue.start, cue.end, cue.text, cue[SUBTITLE_SOURCE_INDICES]], [1, 2.4, '처음 처음부터요', [0, 1]]);
  assert.match(generateSRT(result), /처음 처음부터요/);
  assert.match(generateASS(result), /처음 처음부터요/);
  for (const opts of [{ holdShortGaps: false }, { speechAnalysis: true }]) {
    assert.deepEqual(buildSubtitleCues(result, opts), buildSubtitleCues(before, opts));
  }
  assert.deepEqual(await plan(f, { batch: true }), before);
  assert.deepEqual(await plan(f, { signal: AbortSignal.abort() }), before);
  assert.deepEqual(await plan(f, { sourceSegments: structuredClone(f.sourceSegments) }), before);
});

test('G does not combine speaker changes, ambiguous dialogue, greetings, separate repeats or long pauses', async () => {
  for (const f of [fixture('처음...', '처음부터요.', .1, 'two'), fixture('했나요?', '잘했어요.'),
    fixture('어.', '가볼게요.'), fixture('선생님.', '안녕하세요.'), fixture('여기요.', '여기요.'),
    fixture('다시...', '다시요.', .301), fixture('다시...', '아주긴문구'.repeat(7))]) {
    assert.equal(buildSubtitleCues(await plan(f)).length >= 2, true);
  }
  const same = fixture('다시...', '다시요.', .3);
  assert.equal(buildSubtitleCues(await plan(same)).length, 1);
  const changed = fixture();
  changed.segments[1].scribeTurn++;
  assert.deepEqual(await plan(changed), changed.segments);
});

test('G rejects stale, edited or partial bindings and never crosses a pending point', async () => {
  const rows = JSON.parse(JSON.stringify(await plan()));
  for (const patch of [{ text: '수정' }, { timingSource: 'manual' }, { scribeTurn: 3 }, { start: 1.38 },
    { scribeDisplayGroup: null }, { scribeKeepSeparate: true }, { subtitleReview: { timingConfirmation: {} } }]) {
    assert.equal(buildSubtitleCues([rows[0], { ...rows[1], ...patch }]).length, 2);
  }
  const point = { text: '대기', start: 1.28, end: 1.28, scribeTimingMissing: true, scribeTurn: 1 };
  const cues = buildSubtitleCues([rows[0], point, rows[1]]);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].end, 1.28);
  const next = { start: 3.4, end: 4.2, text: '다른 화자', scribeTurn: 4 };
  assert.equal(buildSubtitleCues([...rows, next])[0].end, 3.4);
  assert.equal(buildSubtitleCues([...rows, { ...next, start: 3.401 }])[0].end, 2.4);
});

test('G end is display only, rejects unrelated intervals, silence and tones', () => {
  const a = { start: 1, end: 1.7, text: '끝납니다', scribeTurn: 2, timingSource: 'word',
    scribeDisplayEnd: { version: 1, turn: 2, start: 1, sourceEnd: 1.7, matchingText: '끝납니다', nextStart: 3, end: 1.755, method: 'voiced_decay' } };
  const b = { start: 3, end: 4, text: '다음', scribeTurn: 3 };
  assert.equal(buildSubtitleCues([a,b])[0].end, 1.755);
  assert.equal(buildSubtitleCues([a,b], { holdShortGaps: false })[0].end, 1.7);
  assert.equal(buildSubtitleCues([a,{ ...b, start: 3.1 }])[0].end, 1.7);
  assert.equal(buildSubtitleCues([{ ...a, scribeKeepSeparate: true },b])[0].end, 1.7);
  assert.equal(buildSubtitleCues([{ ...a, text: '변경' },b])[0].end, 1.7);
  const quiet = new Float32Array(16000);
  const tone = quiet.map((_,i) => Math.sin(i * .12));
  for (const channels of [[quiet], [tone], [tone,quiet]]) assert.equal(voicedDisplayEnd(channels,8000,0,a,1.7,3),null);
});

test('G review priority follows live bindings. Display overrides persist and can be undone', async () => {
  const q = { start: 1, end: 1, text: '네', scribeTurn: 0, scribeTimingMissing: true };
  const phrase = { ...q, text: '다른 질문', scribePointPriority: { version: 1, priority: 'phrase',
    matchingText: '다른 질문', start: 1, sourceEnd: 1, turn: 0 } };
  assert.deepEqual(orderedTimingRows([q,phrase]).map(x => x.index), [1,0]);
  assert.deepEqual(orderedTimingRows([q,{ ...phrase, text: '아' }]).map(x => x.index), [0,1]);
  const rows = await plan(), disabled = [{ ...rows[0], scribeKeepSeparate: true }, rows[1]];
  assert.equal(scribeDisplayReview(rows)[0].lead, 350);
  assert.equal(scribeDisplayReview(disabled)[0].kind, 'disabled');
  assert.deepEqual(scribeDisplayReview(rows, false), []);
  assert.notEqual(subtitleEditSignature(rows),subtitleEditSignature(disabled));
  const storage = { setItem(k,v) { this[k]=v; }, getItem(k) { return this[k]; } };
  for (const [base,edited] of [[rows,disabled],[disabled,rows]]) {
    writeResultDraft(storage,'user',1,{ segments: edited, baseSignature: subtitleEditSignature(base) });
    const draft = readResultDraft(storage,'user',1,base);
    assert.equal(generateSRT(draft.segments),generateSRT(edited));
  }
});
