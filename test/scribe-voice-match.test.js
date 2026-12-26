import assert from 'node:assert/strict';
import test from 'node:test';
import { matchPointVoice } from '../src/services/scribe-voice-match.js';

const RATE = 8000;
// Unplayed numerical fixtures; none is speech recognition ground truth.
function noise(index) {
  let seed = Math.imul(index + 1, 0x45d9f3b);
  seed = Math.imul(seed ^ seed >>> 16, 0x45d9f3b);
  return ((seed ^ seed >>> 16) >>> 0) / 2 ** 31 - 1;
}
function phrase(t, kind = 'voice') {
  if (t < 0 || t >= .3) return 0;
  const index = Math.round(t * RATE);
  const amplitude = .2 * (.65 + .35 * Math.sin(t * 33) ** 2);
  if (kind === 'other') return noise(index) * amplitude;
  if (kind === 'constant') return Math.sin(t * 2 * Math.PI * 240) * .2;
  const phase = (t * 210 + t * t * 170) % 1;
  return (phase < .16 + t * .6 ? 1 : -.4) * amplitude + noise(index) * .0001;
}
function fixture(kind = 'voice') {
  const starts = [1, 3, 5, 7];
  const channel = Float32Array.from({ length: 8 * RATE }, (_, index) => {
    const time = index / RATE;
    const start = starts.find(start => time >= start && time < start + .3);
    return start == null ? noise(index) * .00001 : phrase(time - start, kind);
  });
  return [channel, channel.slice()];
}
const target = fixture(), other = fixture('other');
const refs = (channels = target) => [3, 5, 7].map(start => ({ start, end: start + .3, origin: 0, channels }));
const input = (point = 1) => ({ channels: target, rate: RATE, origin: 0, point, left: .7, right: 1.6,
  references: refs(), alternatives: refs(other) });

test('bidirectional matching recovers both masked endpoints on a clean repeated numerical pattern', () => {
  for (const point of [1, 1.3]) {
    const before = target.map(channel => channel.slice());
    const result = matchPointVoice(input(point));
    assert.equal(result.accepted, true, JSON.stringify(result));
    assert.ok(Math.abs(result.start - 1) <= .02);
    assert.ok(Math.abs(result.end - 1.3) <= .02);
    assert.equal(result.method, 'local_logmel_bidirectional_subsequence_dtw');
    assert.equal(result.referenceCount, 3);
    for (const channel of result.channelResults) {
      assert.equal(channel.supporting, 3);
      assert.ok(channel.alternativeCost > channel.cost + .06);
      for (const match of channel.matches) assert.ok(match.disagreement <= .02);
    }
    assert.deepEqual(target, before);
  }
});

test('absolute origins and hard neighbour bounds are preserved for independent audio windows', () => {
  const clip = (channels, start, end) => channels.map(channel => channel.slice(start * RATE, end * RATE));
  const result = matchPointVoice({ ...input(), channels: clip(target, .7, 1.6), origin: .7,
    references: [3, 5, 7].map(start => ({ start, end: start + .3, origin: start - .1,
      channels: clip(target, start - .1, start + .4) })) });
  assert.equal(result.accepted, true);
  assert.ok(result.start >= .7 && result.end <= 1.6);
  const restricted = matchPointVoice({ ...input(), left: 1.1, point: 1.15, right: 1.25 });
  assert.equal(restricted.accepted, false);
  assert.ok(restricted.start == null || restricted.start >= 1.1 - 1e-8);
  assert.ok(restricted.end == null || restricted.end <= 1.25 + 1e-8);
});

test('a matching contrast control blocks apparent success from the same pattern or wrong expression', () => {
  const tied = matchPointVoice({ ...input(), alternatives: refs() });
  assert.equal(tied.accepted, false);
  const wrong = matchPointVoice({ ...input(), references: refs(other), alternatives: refs() });
  assert.equal(wrong.accepted, false);
});

test('silence, stationary signals and conflicting channels cannot become accepted timings', () => {
  for (const channels of [target.map(channel => new Float32Array(channel.length)), fixture('constant')]) {
    const result = matchPointVoice({ ...input(), channels, references: refs(channels) });
    assert.equal(result.accepted, false);
  }
  assert.equal(matchPointVoice({ ...input(), channels: [target[0], other[1]] }).accepted, false);
});

test('three independent references and explicit controls are required, with strict bounded inputs', () => {
  for (const patch of [
    { references: refs().slice(0, 2) }, { alternatives: [] }, { references: [refs()[0], refs()[0], refs()[0]] },
    { references: Array(9).fill(refs()[0]) }, { alternatives: Array(9).fill(refs()[0]) },
    { rate: 16000 }, { left: 0, right: 3 }, { point: 5 }, { origin: 2 }, { channels: [] },
    { channels: [new Float32Array([NaN])] },
  ]) assert.equal(matchPointVoice({ ...input(), ...patch }).accepted, false);
  assert.equal(matchPointVoice().accepted, false);
});
