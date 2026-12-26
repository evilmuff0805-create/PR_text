import assert from 'node:assert/strict';
import test from 'node:test';
import { repairScribeAudio } from '../src/services/scribe-audio-repair.js';

// Numerical PCM fixtures exercise samples and bounds; these are never played.
function wave({ rate = 8_000, seconds = 1, channels = 1, value = () => 0 } = {}) {
  const frames = Math.round(rate * seconds);
  const buffer = Buffer.alloc(44 + frames * channels * 2);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(channels, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * channels * 2, 28);
  buffer.writeUInt16LE(channels * 2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36);
  buffer.writeUInt32LE(buffer.length - 44, 40);
  for (let frame = 0; frame < frames; frame += 1) for (let channel = 0; channel < channels; channel += 1) {
    buffer.writeInt16LE(Math.round(value(frame / rate, channel) * 16_000), 44 + (frame * channels + channel) * 2);
  }
  return buffer;
}

const point = { start: .2, end: .2, text: '네.', scribeTurn: 1, scribeTimingMissing: true };

function varyingPulse(time) {
  if (time < .22 || time >= .38) return 0;
  const elapsed = time - .22;
  const phase = (elapsed * 210 + elapsed * elapsed * 220) % 1;
  return phase < .2 + elapsed ? .3 : -.11;
}

test('silence keeps point speech unchanged with an explicit evidence reason', async () => {
  const before = structuredClone(point);
  const result = await repairScribeAudio([point], { buffer: wave(), originalname: 'test.wav' });
  assert.deepEqual(result.segments, [before]);
  assert.deepEqual(point, before);
  assert.equal(result.summary.repaired, 0);
  assert.equal(result.summary.reasons.exact_silence, 1);
});

test('original channel callback includes point rows beside the next word and short positive rows', async () => {
  const rows = [point, { start: .24, end: .33, text: '맞아요.', scribeTurn: 1 }];
  const inspected = [];
  const result = await repairScribeAudio(rows, {
    buffer: wave({ channels: 2, value: (time, channel) => time > .3 && time < .32 ? (channel ? -.25 : .125) : 0 }),
    originalname: 'test.wav',
    inspectWindow(index, pcm, sampleRate, startSeconds, metadata) {
      assert.ok(pcm instanceof Float32Array);
      assert.equal(sampleRate, 8_000);
      assert.ok(startSeconds <= rows[index].start - .10 + 1e-9);
      assert.ok(startSeconds + pcm.length / sampleRate >= rows[index].start + .45 - 1e-9);
      assert.equal(metadata.channels, 2);
      assert.equal(metadata.selectedChannel, 1);
      assert.ok(Math.max(...pcm.map(Math.abs)) > .1);
      inspected.push(index);
    },
  });
  assert.deepEqual(inspected, [0, 1]);
  assert.equal(result.summary.inspected, 2);
  assert.deepEqual(result.segments, rows);
});

test('constant, stationary, and DC signals cannot invent a speech duration', async () => {
  for (const value of [() => .15, time => time >= .22 && time < .39 ? .2 : 0]) {
    const result = await repairScribeAudio([point], { buffer: wave({ value }), originalname: 'test.wav' });
    assert.equal(result.summary.repaired, 0);
    assert.deepEqual(result.segments, [point]);
  }
});

test('an isolated varying numerical voice fixture repairs a uniquely anchored point with reversible original times', async () => {
  const result = await repairScribeAudio([point], {
    buffer: wave({ value: varyingPulse }), originalname: 'test.wav',
    sourceSegments: [{ ...point, sourceWords: [{ word: '네.', start: .2, end: .2 }] }],
  });
  assert.equal(result.summary.zeroRepaired, 1);
  assert.equal(result.segments[0].start, .2);
  assert.ok(result.segments[0].end > .37 && result.segments[0].end <= .38);
  assert.equal(result.segments[0].text, point.text);
  assert.equal(result.segments[0].scribeRepair.originalStart, .2);
  assert.equal(result.segments[0].scribeRepair.originalEnd, .2);
  assert.equal(result.segments[0].scribeRepair.exactZeroEdges, true);
  assert.equal(Object.hasOwn(result.segments[0], 'scribeTimingMissing'), false);
});

test('ambiguous anchors, other speech, and stationary background prevent automatic point restoration', async () => {
  const source = { ...point, sourceWords: [{ word: '네.', start: .2, end: .2 }] };
  for (const [rows, sources, value] of [
    [[point], [source, source], varyingPulse],
    [[point, { start: .3, end: .5, text: '다른 말.', scribeTurn: 2 }], [source], varyingPulse],
    [[point], [source], time => varyingPulse(time) + .0001],
    [[point], [], varyingPulse],
  ]) {
    const result = await repairScribeAudio(rows, { buffer: wave({ value }), originalname: 'test.wav', sourceSegments: sources });
    assert.equal(result.summary.repaired, 0);
    assert.deepEqual(result.segments, rows);
  }
});

test('positive short endings cannot be restored beyond their unique original word ceiling', async () => {
  const row = { ...point, end: .28, scribeTimingMissing: false };
  const result = await repairScribeAudio([row], {
    buffer: wave({ value: varyingPulse }), originalname: 'test.wav',
    sourceSegments: [{ ...row, end: .35, sourceWords: [{ word: '네.', start: .2, end: .35 }] }],
  });
  assert.equal(result.summary.shortRepaired, 1);
  assert.equal(result.segments[0].end, .35);
  assert.equal(result.segments[0].scribeRepair.originalEnd, .28);
});

test('unavailable, invalid, unsupported, and aborted audio never alter the row', async () => {
  const controller = new AbortController(); controller.abort();
  for (const options of [{}, { buffer: Buffer.from('bad'), originalname: 'bad.wav' },
    { buffer: Buffer.alloc(44), originalname: 'bad.mp4' }, { buffer: wave(), signal: controller.signal }]) {
    const result = await repairScribeAudio([point], options);
    assert.deepEqual(result.segments, [point]);
    assert.equal(result.summary.repaired, 0);
    assert.ok(Object.keys(result.summary.reasons).length);
  }
});

test('callback failures and corrupt MP3 output preserve data without provider payloads', async () => {
  const result = await repairScribeAudio([point], {
    buffer: wave(), originalname: 'test.wav', inspectWindow() { throw new Error('private-marker'); },
  });
  assert.equal(result.summary.reasons.inspection_callback_failed, 1);
  assert.ok(!JSON.stringify(result.summary).includes('private-marker'));
  let commands = 0;
  const corrupt = await repairScribeAudio([point], {
    buffer: Buffer.from('not-a-real-mp3'), originalname: 'test.mp3',
    async runProcess(command) {
      commands += 1;
      return command === 'ffprobe'
        ? { stdout: Buffer.from(JSON.stringify({ streams: [{ codec_name: 'mp3', sample_rate: '8000', channels: 1 }], format: { duration: '1' } })) }
        : { stdout: Buffer.alloc(4) };
    },
  });
  assert.equal(commands, 2);
  assert.equal(corrupt.summary.reasons.decoded_frame_mismatch, 1);
  assert.deepEqual(corrupt.segments, [point]);
});

test('safe-duration rows and rows already repaired are not repeatedly processed', async () => {
  const rows = [{ ...point, end: .5, scribeTimingMissing: false },
    { ...point, scribeRepair: { version: 1, originalStart: .2, originalEnd: .2 } }];
  const result = await repairScribeAudio(rows, { buffer: wave(), originalname: 'test.wav' });
  assert.equal(result.summary.considered, 0);
  assert.deepEqual(result.segments, rows);
});

function noisyDecay(time) {
  // Deterministic, non-musical PCM noise deliberately prevents exact-zero edges.
  let seed = Math.imul(Math.round(time * 8_000) + 1, 0x45d9f3b);
  seed = Math.imul(seed ^ seed >>> 16, 0x45d9f3b);
  const noise = ((seed ^ seed >>> 16) >>> 0) / 2 ** 31 - 1;
  if (time < .2) return noise * .0003;
  if (time >= .46) return noise * .04;
  const elapsed = time - .2;
  const phase = (elapsed * 210 + elapsed * elapsed * 220) % 1;
  const envelope = elapsed < .13 ? 1 : Math.exp(-(elapsed - .13) * 15);
  return (phase < .2 + elapsed ? .3 : -.11) * envelope + noise * .0003;
}

const sourcePoint = () => ({ ...point, sourceWords: [{ word: point.text, start: point.start, end: point.end }] });

test('opt-in point diagnostics bind every unresolved row without creating an endpoint from silence or unavailable audio', async () => {
  for (const options of [{ buffer: wave() }, {}, { buffer: wave(), signal: AbortSignal.abort() }]) {
    const result = await repairScribeAudio([point], { ...options, sourceSegments: [sourcePoint()], reviewUnresolvedPoints: true });
    const entry = result.summary.pointReviews[0];
    assert.deepEqual(result.segments, [point]);
    assert.equal(result.summary.pointReviews.length, 1);
    assert.equal(entry.index, 0);
    assert.equal(entry.start, point.start);
    assert.equal(entry.sourceEnd, point.end);
    assert.equal(entry.status, 'review');
    assert.ok(entry.reasons.includes(entry.reason));
    assert.equal(Object.hasOwn(entry, 'candidateEnd'), false);
    assert.equal(Object.hasOwn(entry, 'text'), false);
  }
  const ordinary = await repairScribeAudio([point], { buffer: wave() });
  assert.equal(Object.hasOwn(ordinary.summary, 'pointReviews'), false);
});

test('a noisy but separated voice decay adds only an opt-in listening candidate, never a repaired duration', async () => {
  const options = { buffer: wave({ value: noisyDecay }), sourceSegments: [sourcePoint()] };
  const before = structuredClone(point);
  const ordinary = await repairScribeAudio([point], options);
  const enhanced = await repairScribeAudio([point], { ...options, reviewUnresolvedPoints: true });
  assert.equal(ordinary.summary.candidates.length, 0);
  assert.deepEqual(enhanced.segments, [before]);
  assert.deepEqual(point, before);
  assert.equal(enhanced.summary.repaired, 0);
  assert.equal(enhanced.summary.candidates.length, 1);
  const entry = enhanced.summary.pointReviews[0];
  assert.equal(entry.reason, 'voiced_decay_review');
  assert.ok(entry.candidateEnd > .38 && entry.candidateEnd < .49);
  assert.equal(entry.candidateEnd, enhanced.summary.candidates[0].end);
  assert.equal(entry.evidence.automatic, false);
  assert.equal(entry.evidence.method, 'native_point_voiced_decay');
  assert.equal(enhanced.summary.candidates[0].status, 'review');
});

test('same-start rows, touching previous ends, overlaps, manual ranges and speakers block opt-in point recovery', async () => {
  for (const [rows, expected] of [
    [[point, { ...point, scribeTurn: 2 }], 'same_start_rows'],
    [[{ start: .05, end: .2, text: '먼저.', scribeTurn: 0 }, point], 'previous_boundary_touch'],
    [[{ start: .05, end: .3, text: '먼저.', scribeTurn: 0 }, point], 'overlapping_rows'],
    [[{ ...point, timingSource: 'manual' }], 'protected_timing'],
    [[{ ...point, speaker: 0 }], 'speaker_scope'],
  ]) {
    const index = rows.indexOf(point) < 0 ? 0 : rows.indexOf(point);
    const result = await repairScribeAudio(rows, { buffer: wave({ value: varyingPulse }),
      sourceSegments: [sourcePoint(), { ...sourcePoint(), speaker: 0 }], reviewUnresolvedPoints: true });
    assert.deepEqual(result.segments, rows);
    assert.equal(result.summary.repaired, 0);
    assert.equal(result.summary.candidates.length, 0);
    const entry = result.summary.pointReviews.find(entry => entry.index === index);
    assert.equal(entry.reason, expected);
    assert.equal(Object.hasOwn(entry, 'candidateEnd'), false);
  }
});

test('point review retains anchor and source ownership reasons without lending another turn its endpoint', async () => {
  const source = sourcePoint();
  for (const [sources, expected] of [
    [[], 'missing_word_anchor'],
    [[source, source], 'ambiguous_word_anchor'],
    [[source, { start: .3, end: .5, text: '겹침.', scribeTurn: 2,
      sourceWords: [{ word: '겹침.', start: .3, end: .5 }] }], 'source_or_row_conflict'],
  ]) {
    const result = await repairScribeAudio([point], { buffer: wave({ value: varyingPulse }),
      sourceSegments: sources, reviewUnresolvedPoints: true });
    assert.deepEqual(result.segments, [point]);
    assert.equal(result.summary.repaired, 0);
    assert.equal(result.summary.candidates.length, 0);
    assert.ok(result.summary.pointReviews[0].reasons.includes(expected));
    assert.equal(Object.hasOwn(result.summary.pointReviews[0], 'candidateEnd'), false);
    if (expected === 'source_or_row_conflict') {
      assert.deepEqual(result.summary.pointReviews[0].context.sourceConflictIndices, [1]);
    }
  }
});

test('stationary, noisy, or renewed signals cannot manufacture opt-in voice-decay candidates', async () => {
  for (const value of [() => .15, time => noisyDecay(time) + .1,
    time => time >= .5 && time < .6 ? varyingPulse(time - .28) : noisyDecay(time)]) {
    const result = await repairScribeAudio([point], { buffer: wave({ value }),
      sourceSegments: [sourcePoint()], reviewUnresolvedPoints: true });
    assert.deepEqual(result.segments, [point]);
    assert.equal(result.summary.repaired, 0);
    assert.ok(!result.summary.candidates.some(candidate => candidate.kind === 'point_voice_decay'));
  }
});

test('opt-in diagnostics do not list a uniquely proven point as unresolved after an applied repair', async () => {
  const result = await repairScribeAudio([point], { buffer: wave({ value: varyingPulse }),
    sourceSegments: [sourcePoint()], reviewUnresolvedPoints: true });
  assert.equal(result.summary.zeroRepaired, 1);
  assert.deepEqual(result.summary.pointReviews, []);
  assert.equal(result.summary.candidates[0].status, 'applied');
});
import { finalizeScribeContinuity } from '../src/services/scribe-continuity.js';
import { generateSRT } from '../src/services/subtitle.js';

function prefixPair({ point = false, left = '음.', right = '이제 같이 시작해요.', gap = .05, turn = 1 } = {}) {
  const first = { start: .23, end: point ? .23 : .29, text: left, scribeTurn: 1,
    ...(point ? { scribeTimingMissing: true } : { timingSource: 'word' }) };
  return [first, { start: first.end + gap, end: .88, text: right, scribeTurn: turn, timingSource: 'word' }];
}

async function runContinuity(rows, options = {}) {
  const sourceSegments = rows.map(row => ({ ...row, sourceWords: [{ word: row.text, start: row.start, end: row.end }] }));
  return finalizeScribeContinuity(rows, { sourceSegments, originalname: 'test.wav',
    buffer: wave({ value: varyingPulse }), ...options });
}

test('local same-turn connection keeps the exact text, order, range and rollback data', async () => {
  for (const missing of [false, true]) {
    const rows = prefixPair({ point: missing, right: '우리 우리 시작해요.' });
    const original = structuredClone(rows);
    const result = await runContinuity(rows);
    assert.equal(result.segments.length, 1);
    const joined = result.segments[0];
    assert.equal(joined.text, '음. 우리 우리 시작해요.');
    assert.deepEqual(joined.scribeRepair.rows, original);
    assert.equal(joined.scribeRepair.kind, missing ? 'point-prefix' : 'join');
    assert.equal(joined.scribeTurn, 1);
    assert.equal(joined.start, rows[0].start);
    assert.equal(joined.end, rows[1].end);
    assert.deepEqual(rows, original);
    assert.deepEqual((await runContinuity(result.segments)).segments, result.segments);
    assert.match(generateSRT(result.segments), /음 우리 우리 시작해요/);
  }
});

test('a trailing exclamation joins only a source-matched continuous repeated reply in the same turn', async () => {
  const first = { start: .08, end: .27, text: '응 응.', scribeTurn: 1 };
  const last = { start: .30, end: .36, text: '아휴.', scribeTurn: 1, timingSource: 'word' };
  const next = { start: .44, end: .9, text: '들려요?', scribeTurn: 2, timingSource: 'word' };
  const rows = [first,last,next];
  const sourceSegments = rows.map(r=>({...r, sourceWords:[{word:r.text,start:r.start,end:r.end}]}));
  sourceSegments[0].sourceWords = [{ word:'응,', start:.08,end:.14 },{ word:'응.',start:.27,end:.27 }];
  const result = await runContinuity(rows,{sourceSegments});
  assert.equal(result.segments.length,2);
  assert.equal(result.segments[0].text,'응 응. 아휴.');
  assert.equal(result.segments[0].scribeRepair.direction,'backward');
  assert.deepEqual(result.segments[0].scribeRepair.rows,[first,last]);
  assert.deepEqual(result.segments[1],next);
  for (const changes of [{text:'응.'},{scribeTurn:0},{timingSource:'manual'}]) {
    const separate = [{ ...first,...changes },last,next];
    assert.deepEqual((await runContinuity(separate,{sourceSegments})).segments,separate);
  }
  assert.deepEqual((await runContinuity(rows,{sourceSegments,batch:true})).segments,rows);
});

test('a locally voiced point can prefix only its own turn, without inventing a standalone end', async () => {
  const rows = prefixPair({point:true, gap:.14, left:'음.', right:'말을 이어가요.'});
  const buffer = wave({ value(t) {
    const dt=t-.23;
    if (dt<0 || dt>=.14) return 0;
    const phase=2*Math.PI*(170*dt+35*dt*dt);
    const tone=Math.sin(phase)+.85*Math.sin(phase*2)+.7*Math.sin(phase*3)+.6*Math.sin(phase*4);
    const hiss=Math.sin(2*Math.PI*(200*dt+11900*dt*dt));
    return dt<.085 ? .36*tone : .025*hiss+.01*tone;
  }});
  const result = await runContinuity(rows,{buffer});
  assert.equal(result.segments[0].scribeRepair?.method,'voiced_prefix');
  assert.deepEqual(result.segments[0].scribeRepair.rows,rows);
  assert.equal(result.segments[0].start,rows[0].start);
  assert.equal(result.segments[0].end,rows[1].end);
  const other = [rows[0],{...rows[1],scribeTurn:2}];
  assert.equal((await runContinuity(other,{buffer})).segments.length,2);
  assert.equal((await runContinuity(rows,{buffer:wave()})).segments.length,2);
});

test('a brief connective and pronoun require continuous voice, not a new reply to a question', async () => {
  const first = { start:.23,end:.25,text:'그럼.',scribeTurn:1,timingSource:'word' };
  const last = { start:.29,end:.48,text:'제가',scribeTurn:1,timingSource:'word' };
  const rows = [first,last];
  const result = await runContinuity(rows);
  assert.equal(result.segments[0].scribeRepair?.method,'continuous_voice');
  assert.deepEqual(result.segments[0].scribeRepair.rows,rows);
  for (const separate of [
    [first,{ ...last,scribeTurn:2 }], [first,{ ...last,text:'제가?' }],
    [{start:0,end:.18,text:'괜찮아요?',scribeTurn:0},first,last],
  ]) assert.deepEqual((await runContinuity(separate)).segments,separate);
  assert.deepEqual((await runContinuity(rows,{buffer:wave()})).segments,rows);
});

test('unproven connections do not move or swallow turns, independent replies or manual ranges', async () => {
  const manual = prefixPair(); manual[0].timingSource = 'manual';
  const fixed = prefixPair(); fixed[1].subtitleReview = { version: 1, issues: [], candidateText: '검토' };
  const question = [{ start: 0, end: .2, text: '맞아요?', scribeTurn: 0 }, ...prefixPair({ left: '네.' })];
  for (const rows of [manual, fixed, question, prefixPair({ turn: 2 }), prefixPair({ left: '어?' }),
    prefixPair({ gap: .31 }), prefixPair({ right: '네.' }), prefixPair({ right: '음 조금 더요.' }),
    prefixPair({ right: '함께 '.repeat(10) }), prefixPair().map(row => ({ ...row, speaker: 0 }))]) {
    assert.deepEqual((await runContinuity(rows)).segments, rows);
  }
  for (const options of [{ batch: true }, { sourceSegments: [] }, { signal: AbortSignal.abort() },
    { buffer: wave() }, { buffer: wave({ value: () => .3 }) }]) {
    const rows = prefixPair();
    assert.deepEqual((await runContinuity(rows, options)).segments, rows);
  }
});
