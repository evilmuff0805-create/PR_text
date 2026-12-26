import assert from 'node:assert/strict';
import test from 'node:test';
import { repairScribeAudio, scribeVoiceFeatures } from '../src/services/scribe-audio-repair.js';
import { createScribePointInspector, scribePointWindowRange } from '../src/services/scribe-point-analysis.js';
import { finalizeScribeContinuity } from '../src/services/scribe-continuity.js';
import { alignMissingPoints, alignPointGroup } from '../src/services/scribe-point-alignment.js';
import { parseScribeResponse, scribeSourceSpeaker, scribeTrailingSpace } from '../src/services/scribe-segments.js';
import { buildSubtitleCues } from '../src/services/subtitle.js';
import { getSubtitleTimingCandidate } from '../client/src/utils/subtitle-review.js';

// Deterministic numerical speech-like fixtures, never rendered or played.
function noise(time) {
  let seed = Math.imul(Math.round(time * 8_000) + 1, 0x45d9f3b);
  seed = Math.imul(seed ^ seed >>> 16, 0x45d9f3b);
  return ((seed ^ seed >>> 16) >>> 0) / 2 ** 31 - 1;
}
function changingVoice(time) {
  const t = time - 1;
  if (t < -.1 || t > .9) return noise(time) * .0001;
  const phase = ((t + .1) * 210 + (t + .1) ** 2 * 100) % 1;
  return (phase < .21 + ((t + .1) % .2) * .7 ? .28 : -.12) + noise(time) * .0001;
}
function wave({ rate = 8_000, seconds = 3, channels = 1, value = () => 0 } = {}) {
  const frames = Math.round(rate * seconds), buffer = Buffer.alloc(44 + frames * channels * 2);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * channels * 2, 28);
  buffer.writeUInt16LE(channels * 2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36);
  buffer.writeUInt32LE(buffer.length - 44, 40);
  for (let i = 0; i < frames; i += 1) for (let c = 0; c < channels; c += 1) {
    buffer.writeInt16LE(Math.round(value(i / rate, c) * 16_000), 44 + (i * channels + c) * 2);
  }
  return buffer;
}
const point = (start = 1, text = '음.') => ({ start, end: start, text, scribeTurn: 1, scribeTimingMissing: true,
  scribeTimingReview: { version: 1, reason: 'not_isolated', start, turn: 1, matchingText: text } });
const source = row => ({ ...row, sourceWords: [{ word: row.text, start: row.start, end: row.end }] });
const next = { start: 1.35, end: 1.8, text: '이제 함께 가요.', scribeTurn: 1, timingSource: 'word' };
const options = rows => ({ buffer: wave({ value: changingVoice }), originalname: 'fixture.wav', sourceSegments: rows.map(source) });

function sampleCase({ reverse = false, spacing = true, owner = true, repeated = false, voice = changingVoice } = {}) {
  const t = reverse ? 1.35 : 1;
  const speaker = n => owner ? { speaker_id: 's' + n } : {};
  const words = [
    { type: 'word', text: repeated ? '음.' : '앞이에요.', start: .1, end: reverse ? 1 : .8, ...speaker(0) },
    { type: 'spacing', text: ' ', start: reverse ? 1 : .8, end: spacing ? t : 1, ...speaker(0) },
    { type: 'word', text: '음.', start: t, end: t, ...speaker(1) },
    { type: 'spacing', text: ' ', start: t, end: spacing ? 1.4 : t, ...speaker(1) },
    { type: 'word', text: '다음이에요.', start: 1.4, end: 1.9, ...speaker(0) },
  ];
  const raw = parseScribeResponse({ words, text: words.map(x => x.text).join('') }, { language:'ko' }).segments;
  const segments = raw.map(({sourceWords, ...r}) => r.start === r.end ? point(t,r.text,r.scribeTurn) : { ...r, timingSource:'word' });
  return { input:{segments,summary:{}}, setup:{ buffer:wave({value:voice,channels:2}), originalname:'fixture.wav', sourceSegments:raw } };
}

test('speaker references are scoped to the original parse and never serialized or inferred from turn order', () => {
  const {setup} = sampleCase();
  assert.deepEqual(setup.sourceSegments.map(scribeSourceSpeaker), [0,1,0]);
  assert.equal(scribeTrailingSpace(setup.sourceSegments[1]), 1.4);
  assert.equal(scribeSourceSpeaker(structuredClone(setup.sourceSegments[0])), undefined);
  assert.doesNotMatch(JSON.stringify(setup.sourceSegments), /speaker_id|spaceEnd/);
});

test('new display rows preserve the source point, the next start and the previous speech, including reverse replies', async () => {
  for (const reverse of [false,true]) {
    const {input,setup} = sampleCase({ reverse });
    const before = structuredClone(input);
    const aligned = await alignMissingPoints(input,setup);
    const row = aligned.segments[1];
    assert.equal(row.scribeRepair?.kind, 'point-alignment');
    assert.equal(row.scribeRepair.displayOnly,true);
    assert.deepEqual(row.scribeRepair.rows,[before.segments[1]]);
    assert.equal(row.scribeRepair.evidence.method,reverse ? 'reverse_voice' : 'forward_voice');
    assert.deepEqual(input,before);
    const cues = buildSubtitleCues(aligned.segments);
    assert.equal(cues.length,3);
    assert.equal(cues[0].end,cues[1].start);
    assert.ok(cues[0].end>=input.segments[0].end);
    assert.equal(cues[2].start,input.segments[2].start);
    assert.equal(cues[1].end,cues[2].start);
    assert.deepEqual(await alignMissingPoints(aligned,setup),aligned);
  }
});

test('one-channel disagreement, repeated words, unavailable owners and missing fences cannot auto-align', async () => {
  for (const flags of [{spacing:false},{owner:false},{repeated:true},{voice:()=>0},
    {voice:(t,c)=>c ? 0 : changingVoice(t)},{reverse:true,spacing:false}]) {
    const {input,setup}=sampleCase(flags);
    const result=await alignMissingPoints(input,setup);
    assert.equal(result.segments[1].end,result.segments[1].start);
    assert.equal(buildSubtitleCues(result.segments).length,2);
    assert.equal(await alignMissingPoints(input,{...setup,batch:true}),input);
    assert.equal(await alignMissingPoints(input,{...setup,signal:AbortSignal.abort()}),input);
    assert.equal(await alignMissingPoints(input,{...setup,sourceSegments:structuredClone(setup.sourceSegments)}),input);
  }
});

test('a local bidirectional suggestion is bound to the exact text, source point and turn; it stays review-only', async () => {
  const {input,setup}=sampleCase({spacing:false});
  const row=(await alignMissingPoints(input,setup)).segments[1];
  assert.equal(getSubtitleTimingCandidate(row)?.version,3);
  assert.equal(getSubtitleTimingCandidate(row).status,'unverified');
  for (const change of [{text:'다른 말'},{scribeTurn:9},{start:2,end:2},{timingSource:'manual'}]) {
    assert.equal(getSubtitleTimingCandidate({...row,...change}),undefined);
  }
});

test('a same-time group requires observed separate islands, never a proportional text split', () => {
  const pcm = new Float32Array(16000);
  const input = { origin:0,rate:8000,channels:[pcm] };
  const group = {point:1,right:1.9,indexes:[0,1]};
  const rows = [point(),point(1,'함께.',2)];
  assert.equal(alignPointGroup(input,group,rows),null);
  for(let i=8000;i<10400;i++) pcm[i]=changingVoice(i/8000);
  assert.equal(alignPointGroup(input,group,rows),null);
  pcm.set(pcm.slice(8000,10400),12000);
  const proposals=alignPointGroup(input,group,rows);
  assert.equal(proposals?.length,2);
  assert.ok(proposals.every(x => !x.automatic && x.evidence.method==='joint_voice'));
  assert.ok(proposals[0].end<proposals[1].start);
});

test('adaptive point windows count NFC Korean syllables and preserve each original channel', async () => {
  assert.deepEqual(scribePointWindowRange({ text: '음.' }), { before: .3, after: .8, characters: 1 });
  assert.deepEqual(scribePointWindowRange({ text: '아니.' }), { before: .5, after: 1.2, characters: 2 });
  assert.deepEqual(scribePointWindowRange({ text: '안녕하세요.' }), { before: 1, after: 3, characters: 5 });
  const rows = [point(1), point(4, '아니.'), point(8, '안녕하세요.')];
  const seen = [];
  const result = await repairScribeAudio(rows, { pointWindowRanges: true, inspectionOnly: true,
    buffer: wave({ seconds: 12, channels: 2, value: (t, c) => c ? noise(t) * .1 : 0 }),
    inspectWindow(index, pcm, rate, origin, metadata) {
      const plan = scribePointWindowRange(rows[index]);
      assert.equal(metadata.channels, 2); assert.equal(metadata.selectedChannel, 1);
      assert.equal(origin, rows[index].start - plan.before);
      assert.ok(Math.abs(origin + pcm.length / rate - rows[index].start - plan.after) < 1e-9);
      seen.push(index);
    } });
  assert.deepEqual(seen, [0, 1, 2]);
  assert.equal(result.summary.repaired, 0);
  assert.deepEqual(result.segments, rows);
});

test('larger review windows retain the 96-second and 32MB analysis budgets', async () => {
  const rows = Array.from({ length: 60 }, (_, i) => point(2 + i * 5, '안녕하세요.'));
  const result = await repairScribeAudio(rows, { buffer: wave({ seconds: 303 }),
    pointWindowRanges: true, inspectionOnly: true });
  assert.equal(result.summary.considered, 60);
  assert.equal(result.summary.windows, 24);
  assert.equal(result.summary.reasons.window_or_budget_limit, 36);
  assert.equal(result.summary.repaired, 0);
  assert.deepEqual(result.segments, rows);
});

test('a source-matched point gains a labelled display range without advancing the following normal words', async () => {
  const rows = [point(), next], before = structuredClone(rows);
  const result = await finalizeScribeContinuity(rows, options(rows));
  assert.equal(result.segments.length, 2);
  assert.equal(result.segments[0].scribeRepair?.kind, 'point-display');
  assert.equal(result.segments[0].scribeRepair.displayOnly, true);
  assert.equal(result.segments[0].text, '음.');
  assert.equal(result.segments[0].start, 1); assert.equal(result.segments[0].end, next.start);
  assert.deepEqual(result.segments[0].scribeRepair.rows, [before[0]]);
  assert.deepEqual(result.segments[1], before[1]);
  assert.equal(result.summary.pointAnalysis.displayed, 1);
  assert.equal(result.summary.pointAnalysis.recovered, 0);
  assert.deepEqual(rows, before);
  assert.deepEqual((await finalizeScribeContinuity(result.segments, options(rows))).segments, result.segments);
});

test('a display-only point cannot cause an earlier subtitle to cross the one-second hold threshold', async () => {
  const previous = { start: 0, end: .25, text: '이미 끝난 긴 문장입니다.', scribeTurn: 0, timingSource: 'word' };
  const rows = [previous, point(), next];
  const result = await finalizeScribeContinuity(rows, options(rows));
  assert.equal(result.segments[1].end, rows[1].start);
  assert.deepEqual(result.segments[0], previous);
  assert.deepEqual(result.segments[2], next);
});

test('a missing run between normal rows keeps both normal starts and restores only its own point rows', async () => {
  const previous = { start: .7, end: .99, text: '우리는', scribeTurn: 1, timingSource: 'word' };
  const rows = [previous, point(), next];
  const result = await finalizeScribeContinuity(rows, options(rows));
  assert.equal(result.segments.length, 3);
  assert.deepEqual(result.segments[0], previous);
  assert.deepEqual(result.segments[2], next);
  assert.equal(result.segments[1].start, rows[1].start);
  assert.equal(result.segments[1].end, next.start);
  assert.equal(result.segments[1].scribeRepair.displayOnly, true);
  const run = [point(1, '아'), point(1.15, '그'), next];
  const grouped = await finalizeScribeContinuity(run, options(run));
  assert.equal(grouped.summary.pointAnalysis.displayed, 2);
  assert.equal(grouped.segments[0].text, '아 그');
  assert.deepEqual(grouped.segments[0].scribeRepair.rows, run.slice(0, -1));
  assert.deepEqual(grouped.segments[1], next);
  for (const blocked of [
    [point(1, '아'), point(1.15, '아'), next],
    [point(1, '아'), { ...point(1.15, '그'), scribeTurn: 2 }, next],
  ]) assert.equal((await finalizeScribeContinuity(blocked, options(blocked))).segments.length, blocked.length);
  const intrusion = { start: 1.2, end: 1.3, text: '따로.', scribeTurn: 3 };
  const ordinary = [point(), next];
  assert.equal((await finalizeScribeContinuity(ordinary, { ...options(ordinary),
    sourceSegments: [...ordinary.map(source), source(intrusion)] })).segments.length, 2);
});

test('adaptive point connection protects pauses, questions, answers, speakers, manual rows and existing D repairs', async () => {
  const repaired = { start: 0, end: .5, text: '먼저 갈게요.', scribeTurn: 0,
    scribeRepair: { version: 1, kind: 'join', rows: [{ start: 0, end: .5, text: '먼저 갈게요.', scribeTurn: 0 }] } };
  const oldCandidate = { ...point(), scribeAudioCandidate: { version: 1, start: 1, end: 1.2, sourceEnd: 1, matchingText: '음.' } };
  for (const rows of [
    [point(), { ...next, scribeTurn: 2 }], [point(), { ...next, text: '함께 갈까요?' }],
    [point(), { ...next, start: 1.19 }],
    [point(), { ...next, text: '네.' }], [{ ...point(), text: '어?' }, next],
    [{ ...point(), timingSource: 'manual' }, next], [oldCandidate, next],
    [point(), { ...next, scribeRepair: repaired.scribeRepair }],
    [{ start: .2, end: .8, text: '괜찮아요?', scribeTurn: 0 }, point(), next],
    [point(), { ...point(), scribeTurn: 2 }, next],
  ]) {
    const result = await finalizeScribeContinuity(rows, options(rows));
    assert.equal(result.segments.length, rows.length);
    assert.equal(result.summary.pointAnalysis?.displayed ?? 0, 0);
    assert.deepEqual(result.segments.map(row => [row.start, row.end, row.text]), rows.map(row => [row.start, row.end, row.text]));
    if (rows[0].scribeAudioCandidate) assert.deepEqual(result.segments[0], rows[0]);
  }
  const rows = [repaired, point(), next];
  const result = await finalizeScribeContinuity(rows, options(rows));
  assert.deepEqual(result.segments[0], repaired);
  assert.equal(result.summary.pointAnalysis.displayed, 1);
  for (const value of [() => 0, () => .1, t => t > 1.15 && t < 1.25 ? 0 : changingVoice(t)]) {
    const rows = [point(), next];
    const result = await finalizeScribeContinuity(rows, { ...options(rows), buffer: wave({ value }) });
    assert.equal(result.segments.length, 2);
    assert.equal(result.segments[0].end, 1);
  }
  for (const extra of [{ batch: true }, { signal: AbortSignal.abort() }]) {
    const rows = [point(), next];
    assert.deepEqual((await finalizeScribeContinuity(rows, { ...options(rows), ...extra })).segments, rows);
  }
  const speakers = [point(), next].map(row => ({ ...row, speaker: 0 }));
  assert.deepEqual((await finalizeScribeContinuity(speakers, options(speakers))).segments, speakers);
});

test('adaptive endpoint candidates remain listening estimates beyond the old 450ms window', () => {
  const rate = 8_000;
  const pcm = Float32Array.from({ length: rate * 3 }, (_, i) => {
    const time = i / rate, t = time - 1;
    if (t < 0 || t > .68) return noise(time) * .0001;
    const phase = (t * 180 + t * t * 120) % 1;
    const gain = t < .4 ? 1 : Math.exp(-(t - .4) * 13);
    return (phase < .2 + (t % .2) * .7 ? .3 : -.12) * gain + noise(time) * .0001;
  });
  const inspector = createScribePointInspector(pcm, rate, 0, point(), { channels: 1, selectedChannel: 0 }, scribeVoiceFeatures);
  const found = inspector.candidate(1.8);
  assert.equal(found.reason, 'point_waveform_review');
  assert.ok(found.end > 1.45 && found.end < 1.8);
  assert.equal(found.evidence.automatic, false);
  assert.equal(found.evidence.endpointOffsetSeconds, +(found.end - 1).toFixed(6));
  assert.equal(found.evidence.ownership, 'unique_source_words');
  assert.equal(inspector.candidate(1.08).end, undefined);
});

test('a new v2 listening candidate stays bound to its unresolved point and survives repeat processing', async () => {
  const row = point();
  const buffer = wave({ value(time) {
    const t = time - 1;
    if (t < 0 || t > .68) return noise(time) * .0001;
    const phase = (t * 180 + t * t * 120) % 1;
    const gain = t < .4 ? 1 : Math.exp(-(t - .4) * 13);
    return (phase < .2 + (t % .2) * .7 ? .3 : -.12) * gain + noise(time) * .0001;
  } });
  const config = { buffer, sourceSegments: [source(row)] };
  const result = await finalizeScribeContinuity([row], config);
  const after = result.segments[0], candidate = after.scribeAudioCandidate;
  assert.equal(after.start, row.start); assert.equal(after.end, row.end);
  assert.equal(after.scribeTimingMissing, true); assert.equal(after.scribeRepair, undefined);
  assert.equal(candidate.version, 2); assert.equal(candidate.start, row.start);
  assert.equal(candidate.sourceEnd, row.end); assert.equal(candidate.matchingText, row.text);
  assert.equal(candidate.reason, 'point_waveform_review'); assert.ok(candidate.end <= row.start + 3);
  assert.deepEqual((await finalizeScribeContinuity(result.segments, config)).segments, result.segments);
  assert.deepEqual(row, point());
});
