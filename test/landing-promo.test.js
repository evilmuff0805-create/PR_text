import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

test('landing renders a named release and only the new 30-second video at the top of the hero', async t => {
  const vite = await createServer({
    configFile: fileURLToPath(new URL('../client/vite.config.js', import.meta.url)),
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: 'custom',
  });
  t.after(() => vite.close());
  const { renderPublicPage } = await vite.ssrLoadModule('/src/entry-server.jsx');
  const html = renderPublicPage('/');
  const title = html.match(/<h1 id="landing-title">(.+?)<\/h1>/)?.[1];
  assert.equal(title?.replace(/<[^>]+>/g, ''), '프리뷰 자막 머신 v.1.5');
  const hero = html.match(/<section class="landing-hero"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  assert.equal(html.match(/<video\b/g)?.length, 1);
  assert.match(hero, /^<video\b/);
  assert.doesNotMatch(html, /poster=|hero-landing-|landing-20261018|landing-promo|pr-text-30s/);
  const player = hero.match(/<video\b[\s\S]*?<\/video>/)?.[0];
  assert.match(player, /controls=""/);
  assert.match(player, /playsinline=""/i);
  assert.match(player, /muted=""/i);
  assert.match(player, /loop=""/i);
  assert.ok(hero.indexOf('id="landing-title"') > hero.indexOf('</video>'));
  const source = player.match(/<source src="([^"]+)"/)?.[1];
  assert.equal(source, '/videos/pr-text-landing-v15.mp4');
  assert.ok(player.includes('href="' + source + '"'));
  const file = new URL('../client/public' + source, import.meta.url);
  assert.ok((await stat(file)).size > 0);
});
