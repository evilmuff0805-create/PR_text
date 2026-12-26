import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_PREMIERE_XML_BYTES, readPremiereXml } from '../client/src/utils/premiere-xml.js';
import { validatePremiereCuts } from '../src/services/premiere-cuts.js';

// Node has File but no XML DOM. Supply a tree of synthetic elements at the
// browser boundary and exercise the same file checks and timeline reader.
function element(tagName, ...contents) {
  const children = contents.filter(node => node && typeof node === 'object');
  const node = {
    tagName, children, textContent: children.length ? '' : String(contents[0] ?? ''),
    getAttribute(key) { return this[key]; },
    closest(tag) { return this.tagName === tag ? this : this.parentElement?.closest(tag); },
  };
  for (const item of children) item.parentElement = node;
  return node;
}

async function read(...sequences) {
  const root = element('xmeml', ...sequences);
  const original = globalThis.DOMParser;
  globalThis.DOMParser = class {
    parseFromString(xml, type) {
      assert.equal(type, 'application/xml');
      assert.match(xml, /^<\?xml /);
      const nodes = [root];
      for (const node of nodes) nodes.push(...node.children);
      return { documentElement: root, getElementsByTagName: tag => nodes.filter(node => node.tagName === tag) };
    }
  };
  try {
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE xmeml>\n<xmeml/>';
    return await readPremiereXml(new File([xml], 'sequence.xml'));
  } finally {
    if (original) globalThis.DOMParser = original;
    else delete globalThis.DOMParser;
  }
}

const track = (...items) => element('track', ...items);
const clip = (start, end, ...fields) => element('clipitem', element('start', start), element('end', end), ...fields);
const transition = (start, end, alignment) => element('transitionitem',
  element('start', start), element('end', end), element('alignment', alignment));
const disabled = () => element('enabled', 'FALSE');
const source = id => Object.assign(element('file', element('pathurl', 'file:///private/source.mov')), { id });
function sequence(layers, { timebase = 30, ntsc = 'TRUE', duration = 100 } = {}) {
  return element('sequence',
    element('name', 'Sample sequence'), element('duration', duration),
    element('rate', element('timebase', timebase), element('ntsc', ntsc)),
    element('timecode', element('frame', 90_000)),
    element('media', element('video', ...layers), element('audio', track(clip(0, 20), clip(20, 100)))));
}

test('uses only direct video layers, preserves V numbers and sends a numeric frame map', async () => {
  const nested = sequence([track(clip(0, 7), clip(7, 10))]);
  const main = track(clip(0, 30, source('camera-a')), clip(30, 60), clip(60, 80), clip(80, 100));
  const result = await read(sequence([
    track(clip(0, 50), clip(50, 100)), track(disabled(), clip(0, 100)), main,
    track(clip(15, 25, nested), clip(25, 28), clip(40, 50, disabled())),
    track(clip(12, 18), clip(36, 38)), track(),
  ]));
  assert.equal(result.fps, 30_000 / 1001);
  assert.equal(result.duration, 100 / result.fps);
  assert.equal(result.recommendedTrack, 3);
  assert.deepEqual(result.tracks.map(t => [t.number, t.clipCount]), [[1, 2], [3, 4], [4, 2], [5, 2]]);
  const { plan } = result.tracks[1];
  assert.deepEqual(plan, {
    timebase: 30, ntsc: true, durationFrames: 100, cuts: [30, 60, 80],
    protectedRanges: [[12, 28], [36, 38]],
  });
  assert.equal(validatePremiereCuts(plan, result.duration), null);
  assert.doesNotMatch(JSON.stringify(result), /private|camera-a|source.mov/);
  assert.deepEqual(result.tracks[0].plan.protectedRanges, [[0, 100]]);
  assert.deepEqual(result.tracks[3].plan.protectedRanges, []);
});

test('recommends the most visible cuts, preferring the upper layer on ties and abstaining if all are protected', async () => {
  const covered = await read(sequence([
    track(clip(0, 20), clip(20, 40), clip(40, 100)),
    track(clip(0, 50), clip(50, 100)),
  ]));
  assert.equal(covered.recommendedTrack, 2);
  assert.deepEqual(covered.tracks[0].plan.cuts, [20, 40]);

  const tie = await read(sequence([
    track(clip(0, 20), clip(20, 100)),
    track(clip(30, 40), clip(40, 50)),
  ]));
  assert.equal(tie.recommendedTrack, 2);

  const endpoints = await read(sequence([
    track(clip(0, 20), clip(20, 30), clip(30, 100)),
    track(clip(20, 30)),
  ]));
  assert.equal(endpoints.recommendedTrack, null);

  const dissolve = await read(sequence([
    track(clip(0, -1), transition(8, 12, 'center'), clip(-1, 100)),
  ]));
  assert.deepEqual(dissolve.tracks[0].plan.cuts, [10]);
  assert.equal(dissolve.recommendedTrack, null);
});

test('uses exact source ticks across speed changes and falls back to source frames only without ticks', async () => {
  const clips = [
    clip(0, 10, source('a'), element('out', 8), element('pproTicksOut', '9007199254740993')),
    clip(10, 20, source('a'), element('in', 12), element('pproTicksIn', '9007199254740993'),
      element('out', 19), element('pproTicksOut', '9007199254740992')),
    clip(20, 30, source('a'), element('in', 19), element('pproTicksIn', '9007199254740993'), element('out', 25)),
    clip(30, 40, source('b'), element('in', 25), element('out', 45)),
    clip(40, 50, source('b'), element('in', 45)),
    clip(55, 65), clip(65, 75, disabled()), clip(75, 85),
  ];
  const result = await read(sequence([track(...clips)]));
  assert.deepEqual(result.tracks[0].plan.cuts, [20, 30]);
  assert.equal(result.tracks[0].clipCount, 7);
});

test('resolves paired -1 edges without treating a black fade or nested sequence as another edit', async () => {
  const main = track(clip(0, -1), transition(8, 12, 'center'), clip(-1, 30), clip(30, -1),
    transition(38, 40, 'end-black'), transition(40, 45, 'start-black'), clip(-1, 60));
  const overlay = track(clip(5, 6), clip(71, -1), transition(71, 75, 'end-black'));
  const { tracks } = await read(sequence([main, overlay]));
  assert.deepEqual(tracks[0].plan.cuts, [10, 30]);
  assert.deepEqual(tracks[0].plan.protectedRanges, [[5, 6], [8, 12], [38, 45], [71, 75]]);
  assert.deepEqual(tracks[1].plan.protectedRanges, [[71, 75]]);
});

test('skips disabled gaps, does not join past a disabled item and never recommends an empty cut list', async () => {
  const result = await read(sequence([
    track(clip(0, 10), clip(10, 15, disabled()), clip(10, 20), clip(22, 30)),
    track(clip(40, 50, disabled())),
  ], { timebase: 25, ntsc: 'FALSE' }));
  assert.equal(result.recommendedTrack, null);
  assert.equal(result.duration, 4);
  assert.deepEqual(result.tracks.map(t => t.plan.cuts), [[]]);
});

test('rejects ambiguous transitions, invalid clip geometry, duplicate timing and overlapping clips', async () => {
  for (const items of [
    [clip(-1, 10)], [clip(0, -1)], [clip(1, 1)], [clip(0, 101)], [clip(0, '1e2')],
    [clip(0, 30), clip(29, 40)], [clip(5, 20), clip(0, 5)], [clip(0, 10, element('start', 1))],
    [clip(0, -1), transition(5, 10, 'center'), clip(-1, 20)],
    [clip(0, -1), transition(5, 11, 'unknown'), clip(-1, 20)],
    [clip(0, -1), transition(5, 11, 'center'), clip(10, 20)],
    [clip(7, -1), transition(5, 11, 'center'), clip(-1, 20)],
    [clip(0, -1), transition(5, 11, 'center'), clip(-1, 10)],
    [clip(0, -1), transition(10, 20, 'center'), clip(-1, -1), transition(19, 29, 'center'), clip(-1, 30)],
    [clip(0, -1), transition(95, 105, 'end-black')],
  ]) {
    await assert.rejects(read(sequence([track(...items)])), /XML/);
  }
});

test('requires a single sequence with a supported rate, active video and at most 24 hours', async () => {
  const timeline = () => sequence([track(clip(0, 10))]);
  await assert.rejects(read(timeline(), timeline()), /시퀀스/);
  await assert.rejects(read(sequence([track(disabled(), clip(1, 2))])), /트랙/);
  for (const options of [
    { timebase: 25 }, { timebase: 31 }, { ntsc: 'maybe' }, { duration: 0 },
    { duration: '10.0' }, { duration: 30 * 86_400, ntsc: 'TRUE' },
  ]) {
    await assert.rejects(read(sequence([track(clip(0, 1))], options)));
  }
  const fullDay = await read(sequence([track(clip(0, 1))], { duration: 30 * 86_400, ntsc: 'FALSE' }));
  assert.equal(fullDay.duration, 86_400);
});

test('rejects external or internal DTDs, declarations, invalid UTF-8 and oversized files before parsing', async () => {
  for (const xml of [
    '<!DOCTYPE xmeml SYSTEM "file:///private/file"><xmeml/>',
    '<!DOCTYPE xmeml PUBLIC "invalid" "https://example.invalid/test"><xmeml/>',
    '<!DOCTYPE xmeml [<!ENTITY data "content">]><xmeml/>',
    '<!DOCTYPE xmeml><!ENTITY data "content"><xmeml/>',
    '<?xml-stylesheet href="https://example.invalid/a"?><xmeml/>',
    '<xmeml xmlns:h="http://www.w3.org/1999/xhtml"/>',
    Uint8Array.from([0xff, 0xff]),
  ]) {
    await assert.rejects(readPremiereXml(new File([xml], 'timeline.xml')), /Final Cut Pro/);
  }
  await assert.rejects(readPremiereXml({ size: MAX_PREMIERE_XML_BYTES + 1 }), /16MB/);
  await assert.rejects(readPremiereXml(new File([], 'empty.xml')), /Final Cut Pro/);
});

test('rejects more than 20,000 cuts or disjoint video ranges', async () => {
  const adjacent = Array.from({ length: 20_002 }, (_, i) => clip(i, i + 1));
  await assert.rejects(read(sequence([track(...adjacent)], { duration: 60_000 })), /너무 많/);
  const separate = Array.from({ length: 20_001 }, (_, i) => clip(i * 2, i * 2 + 1));
  await assert.rejects(read(sequence([track(clip(0, 10)), track(...separate)], { duration: 60_000 })), /너무 많/);
});
