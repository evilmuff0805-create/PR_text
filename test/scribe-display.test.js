import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSubtitleCues, generateASS, generateSRT } from '../src/services/subtitle.js';
import { scribeTimingReason, getSubtitleTimingCandidate } from '../client/src/utils/subtitle-review.js';
import { finalizeScribeContinuity } from '../src/services/scribe-continuity.js';

const cue = { start: 1, end: 1.08, text: '어.', scribeTurn: 0, timingSource: 'word' };
const next = { start: 3, end: 4, text: '다른 말차례', scribeTurn: 1 };
const point = t => ({ start: t, end: t, text: '아.', scribeTurn: 2, scribeTimingMissing: true });
const firstEnd = (segments, opts) => buildSubtitleCues(segments, opts)[0].end;

test('ordinary Scribe reading time changes only the displayed end across long gaps', () => {
  for (const [text,end] of [['어.',1.4], ['네 네!',1.4], ['아 그래?',1.6], ['그렇습니다.',1.6],
    ['이게 맞는 거죠?',1.08], ['A',1.08], ['…',1.08]]) {
    const rows = [{ ...cue, text },next], original = structuredClone(rows);
    assert.equal(firstEnd(rows),end);
    assert.equal(firstEnd(rows,{ holdShortGaps:false }),cue.end);
    assert.equal(firstEnd(rows,{ speechAnalysis:true }),cue.end);
    assert.deepEqual(rows,original);
  }
  const rows = [cue,next];
  assert.match(generateSRT(rows),/00:00:01,000 --> 00:00:01,400/);
  assert.match(generateASS(rows),/0:00:01\.00,0:00:01\.40/);
  assert.deepEqual(buildSubtitleCues(rows).map(v=>v.start),[1,3]);
});

test('the one-second rule and exclusions stay scoped to their original modes', () => {
  assert.equal(firstEnd([cue,{...next,start:2.08}]),2.08);
  assert.equal(firstEnd([cue,{...next,start:2.081}]),1.4);
  assert.equal(firstEnd([cue]),cue.end);
  assert.equal(firstEnd([cue,next].map((s,speaker)=>({...s,speaker}))),cue.end);
  for (const changes of [{scribeTurn:undefined},{timingSource:'manual'},{wordAlignedCues:[]},
    {subtitleReview:{timingConfirmation:{}}},{fixedCuePlan:{}},{end:1.55}]) {
    const r={...cue,...changes};
    assert.equal(firstEnd([r,next]),r.end);
  }
});

test('pending points block ordinary gap holds and long-gap reading time, including equal starts', () => {
  for (const start of [1.9,3]) {
    const tail={...next,start};
    for (const boundary of [1,1.08,1.12,1.3]) {
      const rows=[cue,point(boundary),point(boundary),tail];
      assert.equal(firstEnd(rows),Math.max(cue.end,boundary));
      assert.equal(firstEnd(rows,{holdShortGaps:false}),cue.end);
      assert.deepEqual(buildSubtitleCues(rows).map(c=>c.text),['어','다른 말차례']);
    }
  }
  assert.equal(firstEnd([point(.9),cue,next]),1.4);
  assert.equal(firstEnd([cue,point(1.8),next]),1.4);
  assert.equal(firstEnd([cue,{ ...next,start:1.1 }]),1.1);
});

test('point diagnosis is scoped to the original text, turn and time, never a guessed duration', async () => {
  const rows=[point(1),{...point(1),text:'네.',scribeTurn:3},next];
  const result=await finalizeScribeContinuity(rows,{buffer:Buffer.alloc(0),originalname:'a.wav',sourceSegments:rows});
  const [first] = result.segments;
  assert.equal(first.scribeTimingReview.reason,'same_start_rows');
  assert.match(scribeTimingReason(first),/시작 시각/);
  assert.equal(getSubtitleTimingCandidate(first),undefined);
  for (const patch of [{start:.9,end:.9},{text:'예'},{scribeTurn:3},{end:1.2}])
    assert.equal(scribeTimingReason({...first,...patch}),'');
  assert.equal(result.summary.pointReviews.length,2);
  assert.equal(buildSubtitleCues(result.segments).length,1);
});
