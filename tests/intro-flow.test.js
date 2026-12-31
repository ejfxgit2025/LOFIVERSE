import test from 'node:test';
import assert from 'node:assert/strict';
import { createIntroFlow } from '../src/navigation/intro-flow.js';
import { ScreenNavigator, requestFullscreen } from '../src/navigation/screens.js';

const flush = () => new Promise(resolve => setTimeout(resolve, 5));
function setup({ source = 'supplied-trailer.mp4', rejects = false, timeoutMs = 1000 } = {}) {
  class Video extends EventTarget {
    paused = true;
    src = '';
    plays = 0;
    loads = 0;
    play() { this.plays++; this.paused = false; return rejects ? Promise.reject(new Error('blocked')) : Promise.resolve(); }
    pause() { this.paused = true; }
    removeAttribute(name) { if (name === 'src') this.src = ''; }
    load() { this.loads++; }
  }
  const video = new Video();
  const visits = [];
  let requests = 0, clicks = 0;
  const flow = createIntroFlow({ video, source, timeoutMs,
    navigate: screen => visits.push(screen),
    fade: { out: async () => {}, in: async () => {} },
    fullscreen: () => requests++, clickSound: () => clicks++,
  });
  return { flow, video, visits, counts: () => ({ requests, clicks }) };
}

test('missing trailer continues without requesting or loading media; repeated play is locked', async () => {
  const { flow, video, visits, counts } = setup({ source: null });
  assert.equal(flow.start(), true);
  assert.equal(flow.start(), false);
  await flush();
  assert.deepEqual(visits, ['main-menu']);
  assert.equal(video.plays, 0);
  assert.deepEqual(counts(), { requests: 1, clicks: 1 });
});

test('trailer starts synchronously with original audio and releases after skip', async () => {
  const { flow, video, visits } = setup();
  flow.start();
  assert.equal(video.plays, 1);
  assert.equal(video.muted, false);
  assert.equal(video.volume, 1);
  await flush();
  assert.deepEqual(visits, ['trailer']);
  await flow.skip();
  await flow.skip();
  assert.deepEqual(visits, ['trailer', 'main-menu']);
  assert.equal(video.src, '');
  assert.equal(video.paused, true);
  assert.equal(video.loads, 1);
});

for (const event of ['ended', 'error', 'abort']) {
  test(`trailer ${event} exits exactly once and releases the source`, async () => {
    const { flow, video, visits } = setup();
    flow.start(); await flush();
    video.dispatchEvent(new Event(event));
    video.dispatchEvent(new Event(event));
    await flush();
    assert.deepEqual(visits, ['trailer', 'main-menu']);
    assert.equal(video.src, '');
    assert.equal(video.loads, 1);
  });
}

test('rejected playback does not trap the player', async () => {
  const { flow, video } = setup({ rejects: true });
  flow.start(); await flush();
  assert.equal(flow.snapshot().state, 'main-menu');
  assert.equal(video.src, '');
});

test('loading or buffering timeout does not trap the player', async () => {
  const { flow, video } = setup({ timeoutMs: 10 });
  flow.start();
  video.dispatchEvent(new Event('waiting'));
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(flow.snapshot().state, 'main-menu');
});

test('skip during the cinematic fade cannot reveal the trailer afterward', async () => {
  const { flow, visits } = setup();
  flow.start(); await flow.skip(); await flush();
  assert.deepEqual(visits, ['main-menu']);
});

test('screen navigation hides and makes inactive screens inert', () => {
  const screens = { landing: {}, trailer: {}, 'main-menu': {} };
  const nav = new ScreenNavigator(screens);
  nav.show('trailer');
  assert.equal(screens.landing.hidden, true);
  assert.equal(screens.landing.inert, true);
  assert.equal(screens.trailer.hidden, false);
  assert.throws(() => nav.show('unrequested-screen'));
});

test('portrait blocks activation without changing progress', () => {
  const { flow, video } = setup();
  flow.setSuspended(true);
  assert.equal(flow.start(), false);
  assert.equal(flow.snapshot().state, 'landing');
  assert.equal(video.plays, 0);
  flow.setSuspended(false);
  assert.equal(flow.snapshot().state, 'landing');
});

test('rotation pauses without losing trailer position or firing its timeout', async () => {
  const { flow, video, visits } = setup({ timeoutMs: 15 });
  flow.start(); await flush();
  video.currentTime = 42;
  flow.setSuspended(true);
  video.dispatchEvent(new Event('waiting'));
  // A late playing event must not defeat the orientation pause.
  video.dispatchEvent(new Event('playing'));
  assert.equal(video.paused, true);
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.equal(flow.snapshot().state, 'trailer');
  assert.equal(video.src, 'supplied-trailer.mp4');
  flow.setSuspended(false);
  video.dispatchEvent(new Event('playing'));
  assert.equal(video.currentTime, 42);
  assert.equal(video.paused, false);
  assert.equal(video.plays, 2);
  flow.setSuspended(false);
  assert.equal(video.plays, 2);
  await flow.skip();
  flow.setSuspended(true);
  flow.setSuspended(false);
  assert.equal(video.plays, 2);
  assert.deepEqual(visits, ['trailer', 'main-menu']);
});

test('unsupported, throwing and denied fullscreen all continue safely', async () => {
  globalThis.document = {};
  assert.doesNotThrow(() => requestFullscreen({}));
  assert.doesNotThrow(() => requestFullscreen({ requestFullscreen() { throw new Error('denied'); } }));
  assert.doesNotThrow(() => requestFullscreen({ requestFullscreen: () => Promise.reject(new Error('denied')) }));
  await flush();
  delete globalThis.document;
});
