import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { transformWithEsbuild } from 'vite';
import { bindPremiereUpload } from '../client/src/utils/premiere-session.js';
import { formatSegmentTime } from '../client/src/utils/format-segment-time.js';

const sequence = { name: 'synthetic', duration: 10.123, fps: 30, recommendedTrack: 1, tracks: [
  { number: 1, clipCount: 2, plan: { cuts: [90] } },
  { number: 2, clipCount: 1, plan: { cuts: [] } },
] };
const premiere = { sequence, track: sequence.tracks[0], confirmed: true };

async function picker() {
  const source = await readFile(new URL('../client/src/components/PremiereCuts.jsx', import.meta.url), 'utf8');
  const { code } = await transformWithEsbuild(source, 'PremiereCuts.jsx', { loader: 'jsx', format: 'cjs', jsx: 'automatic' });
  const module = { exports: {} };
  const refs = [];
  let cursor = 0, selection = null;
  const element = (type, props) => ({ type, props });
  const deps = {
    react: { useEffect() {}, useRef(initial) { return refs[cursor++] ??= { current: initial }; } },
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'Fragment' },
    '../utils/premiere-xml.js': { readPremiereXml: (file) => file.result },
    '../utils/format-segment-time.js': { formatSegmentTime },
    './premiere-cuts.css': {},
  };
  runInNewContext(code, { module, exports: module.exports, require: (name) => deps[name] });
  const render = (props = {}) => {
    cursor = 0;
    const tree = module.exports.default({ selection, durationSeconds: 10, onChange: value => { selection = value; }, ...props });
    return tree.props.children;
  };
  return {
    render,
    issue: module.exports.getPremiereIssue,
    get selection() { return selection; },
    read: result => render().find(item => item?.type === 'input').props.onChange({ target: { files: [{ name: 'mock.xml', result }] } }),
    clear: () => render().find(item => item?.props?.className === 'premiere-cuts__actions').props.children[1].props.onClick(),
  };
}

test('single upload explains XML before file selection and enables the same picker once audio is selected', async () => {
  const page = await readFile(new URL('../client/src/pages/HomePage.jsx', import.meta.url), 'utf8');
  const dropzone = page.indexOf('className="card upload-dropzone"');
  const pickerIndex = page.indexOf('!diarize && <PremiereCuts');
  assert.ok(dropzone > page.indexOf("if (mode === 'batch') return") && pickerIndex > dropzone);
  assert.ok(pickerIndex < page.indexOf('className="conversion-options"'));
  assert.match(page, /disabled=\{!attachXml\} hasAudio=\{Boolean\(displayFile\)\}/);
  const panel = await picker();
  const words = node => Array.isArray(node) ? node.map(words).join('') : typeof node === 'string' ? node : node?.props ? words(node.props.children) : '';
  assert.match(words(panel.render({ beforeUpload: true, hasAudio: true, disabled: true, loginRequired: true })), /로그인 후 XML/);
  for (const hasAudio of [false, true]) {
    const children = panel.render({ beforeUpload: true, hasAudio, disabled: !hasAudio });
    const copy = words(children);
    assert.match(copy, /프리미어 XML 추가/);
    assert.match(copy, /영상 편집점.*자막의 종료 시점/);
    assert.match(copy, /파일 → 내보내기 → Final Cut Pro XML/);
    assert.equal(copy.includes('먼저 MP3'), !hasAudio);
    const actions = children.find(item => item?.props?.className === 'premiere-cuts__actions');
    assert.equal(actions.props.children[0].props.disabled, !hasAudio);
  }
});

test('Premiere export checks inclusive quarter-second tolerance, explicit scope, usable cuts and measured audio', async () => {
  const { issue } = await picker();
  for (const offset of [-0.25, 0.25, 0]) assert.equal(issue(premiere, sequence.duration + offset), '');
  for (const offset of [-0.25001, 0.25001]) assert.match(issue(premiere, sequence.duration + offset), /0\.25/);
  assert.ok(issue({ ...premiere, confirmed: false }, 10));
  assert.ok(issue({ ...premiere, track: sequence.tracks[1] }, 10));
  assert.ok(issue({ ...premiere, sequence: { ...sequence, recommendedTrack: null } }, 10));
  assert.ok(issue(premiere, null));
  assert.equal(issue(premiere, null, true), '');
  assert.equal(issue(null, null), '');
});

test('a late XML read cannot restore a cleared or replaced plan', async () => {
  const panel = await picker();
  for (const clear of [false, true]) {
    let release;
    const reading = panel.read(new Promise(resolve => { release = resolve; }));
    assert.ok(panel.issue(panel.selection, 10));
    if (clear) panel.clear();
    else await panel.read(sequence);
    release({ ...sequence, name: 'stale' });
    await reading;
    if (clear) assert.equal(panel.selection, null);
    else {
      assert.equal(panel.selection.sequence.name, sequence.name);
      assert.equal(panel.selection.confirmed, false);
      assert.equal(panel.selection.track, sequence.tracks[0]);
    }
  }
});

test('memory attachment survives same-file retry only for its own account and operation', () => {
  const args = { ownerId: 'owner', operationKey: 'one', file: new File(['synthetic'], 'test.wav'), premiere, durationSeconds: 10 };
  const pending = bindPremiereUpload(null, args);
  const retry = { ...args, retry: true, premiere: null };
  assert.equal(bindPremiereUpload(pending, retry), pending);
  assert.equal(bindPremiereUpload(null, retry), null);
  for (const change of [{ ownerId: 'other' }, { operationKey: 'two' }, { file: new File(['synthetic'], 'test.wav') }]) {
    assert.equal(bindPremiereUpload(pending, { ...retry, ...change }), null);
  }
  assert.equal(bindPremiereUpload(pending, { ...retry, retry: false }), null);
});
