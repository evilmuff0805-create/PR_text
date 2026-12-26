import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const clientFile = (path) => readFile(new URL(`../client/src/${path}`, import.meta.url), 'utf8');
const koreanMobileNumber = /010[- .]?\d{3,4}[- .]?\d{4}/;

test('public transcription guidance covers either configured provider and the possible transfer of the video itself', async () => {
  const privacy = await clientFile('pages/PrivacyPage.jsx');
  assert.match(privacy, /설정에 따라 ElevenLabs의 Scribe v3 또는 OpenAI/);
  assert.doesNotMatch(privacy, /기본적으로 ElevenLabs/);
  assert.match(privacy, /자막 교정.*OpenAI/);
  for (const path of ['pages/PrivacyPage.jsx', 'content/guide-steps.js', 'content/support-faqs.js']) {
    const source = await clientFile(path);
    assert.match(source, /영상은 화면이 포함된 원본 파일 그대로.*전송/);
    assert.doesNotMatch(source, /오디오만 추출/);
  }
});

test('public footer and privacy keep email-only contact', async () => {
  const [layout, privacy] = await Promise.all([
    clientFile('components/Layout.jsx'),
    clientFile('pages/PrivacyPage.jsx'),
  ]);

  assert.doesNotMatch(layout, koreanMobileNumber);
  assert.doesNotMatch(privacy, koreanMobileNumber);
  assert.match(layout, /이메일: codemeet@naver\.com/);
  assert.match(privacy, /이메일: codemeet@naver\.com/);
});
