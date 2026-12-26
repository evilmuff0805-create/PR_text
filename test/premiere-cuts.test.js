import assert from 'node:assert/strict';
import test from 'node:test';
import { generatePremiereSRT, generateSRT } from '../src/services/subtitle.js';
import { validatePremiereCuts } from '../src/services/premiere-cuts.js';

process.env.SUPABASE_URL ??= 'https://example.supabase.co';
process.env.SUPABASE_ANON_KEY ??= 'test-anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'test-service-key';
const { prepareDownloadPayload, default: router } = await import('../src/routes/download.js');
const plan = { timebase: 30, ntsc: true, durationFrames: 300, cuts: [30], protectedRanges: [] };
const row = { text: '네 네, 맞아요', start: .1, end: .8, timingSource: 'word', scribeTurn: 0 };
const next = { text: '아니 뭐', start: 1.8, end: 2.2, timingSource: 'word', scribeTurn: 1 };
const rows = [row, next];
const body = { segments: rows, holdShortGaps: true, format: 'srt', premiereCuts: plan, durationSeconds: 10 };

test('only the held tail changes at an NTSC edit, with no mutation or reflow', () => {
  const snapshot = structuredClone(rows);
  const before = generateSRT(rows);
  assert.match(before, /00:00:00,100 --> 00:00:01,800/);
  const result = generatePremiereSRT(rows, plan);
  assert.equal(result.adjusted, 1);
  assert.equal(result.content, before.replace('--> 00:00:01,800', '--> 00:00:01,001'));
  assert.deepEqual(rows, snapshot);
  assert.equal(generateSRT(rows), before);
  assert.match(generateSRT(rows, null, { holdShortGaps: false }), /--> 00:00:00,800/);
});

test('guard speech, reading time, double edits, overlays, manual rows and long breaks', () => {
  for (const [first, second, overrides] of [
    [{ end: 1.1 }], [{ end: .95 }], [{ start: .5011 }], [{ timingSource: 'manual' }],
    [{ timingSource: 'speech_window' }], [{ timingSource: undefined }], [{ scribeRepair: {} }], [{ scribeAudioCandidate: {} }],
    [{ subtitleReview: { timingConfirmation: {} } }], [{ fixedCuePlan: {} }],
    [{}, { start: 1.801 }], [{}, { start: 1.02 }], [{}, {}, { cuts: [17, 30] }],
    [{}, {}, { cuts: [30, 43] }], [{}, {}, { protectedRanges: [[4, 10]] }],
    [{}, {}, { protectedRanges: [[30, 40]] }], [{}, {}, { protectedRanges: [[50, 60]] }],
  ]) {
    const input = [{ ...row, ...first }, { ...next, ...second }];
    assert.deepEqual(generatePremiereSRT(input, { ...plan, ...overrides }),
      { adjusted: 0, content: generateSRT(input) }, JSON.stringify([first, second, overrides]));
  }
  assert.equal(generatePremiereSRT([row, { ...next, start: 1.799 }], plan).adjusted, 1);
});

test('NTSC boundaries round independently, including at the end of a long sequence', () => {
  for (const [timebase, ntsc] of [[24, true], [25, false], [30, true], [30, false], [60, true]]) {
    const f = 3600 * timebase + 3;
    const t = f * (ntsc ? 1001 : 1000) / timebase / 1000;
    const input = [{ ...row, start: t - 1, end: t - .2 }, { ...next, start: t + .2, end: t + .7 }];
    const { content, adjusted } = generatePremiereSRT(input, { ...plan, timebase, ntsc, durationFrames: f + 120, cuts: [f] });
    assert.equal(adjusted, 1);
    const [h, m, s, ms] = content.split(' --> ')[1].split('\n')[0].split(/[:,]/).map(Number);
    assert.equal(((h * 60 + m) * 60 + s) * 1000 + ms, Math.round(f * (ntsc ? 1001 : 1000) / timebase));
  }
});

test('invalid maps and unrelated formats cannot opt into XML handling', () => {
  assert.equal(prepareDownloadPayload(body).error, null);
  assert.equal(validatePremiereCuts(plan, 10.26), null);
  for (const bad of [null, {}, { ...plan, timebase: 25 }, { ...plan, ntsc: 1 },
    { ...plan, xml: 'not accepted' }, { ...plan, durationFrames: 0 },
    ...[[], [0], [300], [1.1], [20, 10], [20, 20], Array(20001).fill(1)].map(cuts => ({ ...plan, cuts })),
    ...[[[-1, 1]], [[2, 1]], [[2, 301]], [[2, 5], [4, 6]], [null]].map(protectedRanges => ({ ...plan, protectedRanges })),
  ]) assert.ok(prepareDownloadPayload({ ...body, premiereCuts: bad }).error);
  for (const override of [{ durationSeconds: undefined }, { durationSeconds: 10.261 }, { format: 'ass' },
    { format: 'txt' }, { holdShortGaps: false }, { segments: [{ ...row, speaker: 0 }] },
    { segments: [{ ...row, end: 11 }] }]) assert.ok(prepareDownloadPayload({ ...body, ...override }).error);
});

test('download response includes a count only on opt-in, and preserves pending acknowledgement', () => {
  const handler = router.stack.find(layer => layer.route?.path === '/').route.stack.at(-1).handle;
  function request(payload) {
    const headers = {};
    const res = {
      setHeader: (key, value) => { headers[key] = value; },
      status(code) { this.code = code; return this; },
      send(value) { this.output = value; },
      json(value) { this.output = value; },
    };
    handler({ body: payload }, res);
    return { ...res, headers };
  }
  const xml = request(body);
  assert.equal(xml.headers['X-Premiere-Adjusted'], '1');
  assert.equal(xml.output, generatePremiereSRT(rows, plan).content);
  const plain = request({ segments: rows, format: 'srt' });
  assert.equal(plain.headers['X-Premiere-Adjusted'], undefined);
  assert.equal(plain.output, generateSRT(rows));
  assert.equal(request({ ...body, durationSeconds: 20 }).code, 400);
  const point = { start: .9, end: .9, text: '네', scribeTimingMissing: true };
  const pending = { ...body, segments: [row, point, next] };
  assert.equal(request(pending).code, 409);
  assert.equal(request({ ...pending, acknowledgedMissingCount: 1 }).headers['X-Premiere-Adjusted'], '0');
});
