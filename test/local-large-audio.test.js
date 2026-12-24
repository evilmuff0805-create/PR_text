import test from 'node:test';
import assert from 'node:assert/strict';
import { stat, writeFile } from 'node:fs/promises';
import { analyzeExactSilenceRanges, createLocalAudioAnalysisBudget, LOCAL_TRANSCRIPT_LIMITS as LIMITS,
  parseNativeWave } from '../src/services/local-transcript-review.js';
import { analyzeLocalStartRanges, annotateLocalStartEvidence } from '../src/services/local-audio-start.js';
import { generateSRT } from '../src/services/subtitle.js';

function wave(frames, { rate = 1000, floating = false } = {}) {
  const bytes = floating ? 8 : 2;
  const buffer = Buffer.alloc(44 + frames * bytes);
  buffer.write('RIFF'); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(floating ? 3 : 1, 20); buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * bytes, 28);
  buffer.writeUInt16LE(bytes, 32); buffer.writeUInt16LE(bytes * 8, 34);
  buffer.write('data', 36); buffer.writeUInt32LE(frames * bytes, 40);
  return buffer;
}
const ranges = [{ start: 1, end: 3 }];

test('resident WAV above 32 MiB verifies only requested native frames and retains shared sample limits', async () => {
  const buffer = wave(17 * 1024 * 1024);
  assert.ok(buffer.length > 32 * 1024 * 1024);
  buffer.writeInt16LE(1, 44 + 2000 * 2);
  const budget = createLocalAudioAnalysisBudget();
  const silent = await analyzeExactSilenceRanges(buffer, { ranges: [{ start: 1, end: 1.5 }], budget });
  assert.equal(silent.measurements[0].status, 'exact_zero');
  assert.equal(budget.decodedBytes, 1000);
  const start = await analyzeLocalStartRanges(buffer, { ranges, budget });
  assert.equal(start.measurements[0].minimumStart, 2);
  assert.equal(budget.decodedBytes, 5000);
  assert.equal(budget.windows, 2);
  assert.equal(buffer.readInt16LE(44 + 2000 * 2), 1);
  const exhausted = { ...createLocalAudioAnalysisBudget(), decodedBytes: LIMITS.maxDecodedBytes };
  assert.equal((await analyzeLocalStartRanges(buffer, { ranges, budget: exhausted })).measurements[0].status, 'unavailable');
  buffer.writeUInt32LE(buffer.length, 40);
  assert.equal((await analyzeExactSilenceRanges(buffer, { ranges })).measurements[0].reason, 'unsupported_audio');
});

test('large WAV keeps the file origin and only single-file exports hold the previous cue', async () => {
  const buffer = wave(17 * 1024 * 1024, { rate: 24000 });
  buffer.writeInt16LE(1, 44 + 609 * 24000 * 2);
  buffer.writeInt16LE(1, 44 + 610 * 24000 * 2);
  const rows = [
    { text: '몇 개 필요해요?', start: 609, end: 609.4 },
    { text: '네 네 두 개요', start: 609.8, end: 611 },
  ];
  const before = structuredClone(rows);
  const { segments } = await annotateLocalStartEvidence(rows, { language: 'ko', buffer });
  assert.deepEqual(rows, before);
  assert.deepEqual(segments.map(({ text, start, end }) => ({ text, start, end })), before);
  const single = generateSRT(segments);
  const batch = generateSRT(segments, null, { holdShortGaps: false });
  assert.match(single, /00:10:09,000 --> 00:10:10,000/);
  assert.match(batch, /00:10:09,000 --> 00:10:09,400/);
  for (const srt of [single, batch]) assert.match(srt, /00:10:10,000 --> 00:10:11,000\n네 네 두 개요/);
});

test('MP3 above 32 MiB uses bounded disk input and preserves frame origin and output validation', async () => {
  const buffer = Buffer.alloc(32 * 1024 * 1024 + 1);
  const paths = new Set(), calls = [];
  const runProcess = async (command, args, options) => {
    calls.push({ command, args });
    assert.ok(options.timeout <= LIMITS.timeoutMs);
    if (command === 'ffprobe') {
      const input = args.at(-1); paths.add(input);
      assert.equal((await stat(input)).size, buffer.length);
      return { stdout: JSON.stringify({ streams: [{ codec_name: 'mp3', sample_fmt: 'fltp', sample_rate: '1000',
        channels: 1, start_time: '.023' }], format: { duration: '6' } }) };
    }
    if (args.at(-1) === '-') return { stderr: 'channel: 0 | silence_start: 0.5\nchannel: 0 | silence_end: 2' };
    const trim = args[args.indexOf('-af') + 1].match(/start_sample=(\d+):end_sample=(\d+)/u);
    const first = Number(trim[1]), last = Number(trim[2]);
    const decoded = wave(last - first, { floating: true });
    if (first <= 2000 && 2000 < last) decoded.writeDoubleLE(1e-100, 44 + (2000 - first) * 8);
    paths.add(args.at(-1));
    await writeFile(args.at(-1), decoded);
    return { stderr: '' };
  };
  const budget = createLocalAudioAnalysisBudget();
  const result = await analyzeLocalStartRanges(buffer, { originalname: 'large.mp3', ranges, runProcess, budget });
  assert.equal(result.measurements[0].minimumStart, 2);
  assert.equal(result.windowAudits[0].origin, 'decoded_sample_zero');
  assert.equal(result.windowAudits[0].expectedFrames, result.windowAudits[0].decodedFrames);
  assert.ok(calls.every(({ args }) => !args.includes('-ss') && !args.includes('-ar') && !args.includes('-ac')));
  assert.ok(budget.decodedBytes < LIMITS.maxDecodedBytes);
  const exact = await analyzeExactSilenceRanges(buffer, { originalname: 'large.mp3',
    ranges: [{ start: 1, end: 2 }, { start: 2, end: 3 }], runProcess });
  assert.deepEqual(exact.measurements.map(m => m.status), ['exact_zero', 'signal_present']);
  assert.ok(calls.every(({ command, args }) => command !== 'ffmpeg' || (args.includes('-xerror') && !args.includes('-ss'))));
  for (const path of paths) await assert.rejects(stat(path), { code: 'ENOENT' });
});

test('MP3 above its disk cap is rejected before any process and WAV parsing is chunk bounded', async () => {
  const oversized = Buffer.alloc(LIMITS.maxMp3InputBytes + 1);
  let calls = 0;
  for (const analyze of [analyzeExactSilenceRanges, analyzeLocalStartRanges]) {
    const result = await analyze(oversized, { originalname: 'large.mp3', ranges,
      runProcess: async () => { calls += 1; throw Error('must not spawn'); } });
    assert.equal(result.measurements[0].reason, 'compressed_input_limit');
  }
  assert.equal(calls, 0);
  const junk = Buffer.alloc(12 + 8 * (LIMITS.maxWaveChunks + 1));
  junk.write('RIFF'); junk.writeUInt32LE(junk.length - 8, 4); junk.write('WAVE', 8);
  for (let offset = 12; offset < junk.length; offset += 8) junk.write('JUNK', offset);
  assert.equal(parseNativeWave(junk), null);
});

test('expired, aborted, or excessive range requests never spawn decoding or establish proof', async () => {
  const buffer = wave(3000);
  for (const analyze of [analyzeExactSilenceRanges, analyzeLocalStartRanges]) {
    for (const options of [{ budget: { ...createLocalAudioAnalysisBudget(), deadline: 0 } },
      { signal: AbortSignal.abort() }, { ranges: Array.from({ length: LIMITS.maxSegments + 1 }, () => ranges[0]) }]) {
      const result = await analyze(buffer, { ranges, ...options,
        runProcess: async () => { throw Error('must not spawn'); } });
      assert.ok(result.measurements.every(item => item.status === 'unavailable'));
    }
  }
});
