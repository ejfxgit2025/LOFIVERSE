// Native playback of the original uploaded WebM. No frame extraction, canvas
// playback, re-encoding, new transforms or custom animation timer is involved.
export function supportsCastWebM(video) {
  return Boolean(video.canPlayType('video/webm; codecs="vp9"'));
}

export function probeCastAlpha(video) {
  // Read two transparent corner pixels once, in memory only, to reject browsers
  // which decode VP9 but discard its alpha plane. No frames/files are exported.
  const probe = document.createElement('canvas');
  probe.width = 3; probe.height = 1;
  const context = probe.getContext('2d', { willReadFrequently: true });
  if (!context) return false;
  context.drawImage(video, video.videoWidth-1, 0, 1, 1, 0, 0, 1, 1);
  context.drawImage(video, video.videoWidth-1, video.videoHeight-1, 1, 1, 1, 0, 1, 1);
  context.drawImage(video, Math.floor(video.videoWidth/2), Math.floor(video.videoHeight/2), 1, 1, 2, 0, 1, 1);
  const pixels = context.getImageData(0,0,3,1).data;
  // A completely clear decoder frame is not proof of missing alpha support.
  // Defer verification until real content is available instead of failing it.
  if (pixels[3] < 16 && pixels[7] < 16 && pixels[11] < 16) return null;
  return pixels[3] < 16 && pixels[7] < 16 && pixels[11] > 200;
}

export function mountCastVideo({ video, fallback, source, checkAlpha = probeCastAlpha }) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let started = false, stopped = false, paused = false, failed = false;
  let status = 'fallback', reason = null, alphaVerified = false;
  let watchdog, attempt = 0, loopCount = 0, lastTime = 0, playPending = false;
  let playRequests = 0, sourceAssignments = 0, videoTransitions = 0, fallbackTransitions = 0;
  video.autoplay = true;
  video.loop = true;
  video.muted = video.defaultMuted = true;
  video.playsInline = true;
  video.controls = false;
  video.disablePictureInPicture = true;
  video.disableRemotePlayback = true;
  const isBlocked = () => paused || reduced.matches;
  function clearWatchdog() { clearTimeout(watchdog); watchdog = undefined; }
  function fallbackOnly() {
    if (fallback.hidden) fallbackTransitions++;
    if (!video.hidden) video.hidden = true;
    if (fallback.hidden) fallback.hidden = false;
  }
  function fail(message) {
    if (stopped || failed) return;
    failed = true; reason = message; status = 'fallback-error';
    ++attempt; playPending = false; clearWatchdog();
    fallbackOnly(); video.pause();
    video.removeAttribute('src'); video.load();
  }
  function playing() {
    if (stopped || failed) return;
    if (isBlocked()) { video.pause(); return; }
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
    if (!alphaVerified) {
      let result;
      try { result = checkAlpha(video); }
      catch { fail('alpha-check-unavailable'); return; }
      if (result === null) return;
      if (!result) { fail('transparent-vp9-unsupported'); return; }
      alphaVerified = true;
    }
    // A decoded first frame exists before this single-task visibility swap.
    // Both remain siblings in the unchanged cast-motion/parallax container.
    if (video.hidden || !fallback.hidden) videoTransitions++;
    if (video.hidden) video.hidden = false;
    if (!fallback.hidden) fallback.hidden = true;
    clearWatchdog();
    status = 'playing';
  }
  function onError() { fail(`media-error-${video.error?.code || 'unknown'}`); }
  function onLoadedData() { if (!video.paused) playing(); }
  function onBuffering() {
    if (!started || stopped || failed || isBlocked()) return;
    // Native loop seeks can emit waiting/stalled despite a valid last frame.
    // Keep that presented frame; a transient wait is not a media failure.
    if (!alphaVerified) return;
    status = 'buffering';
    if (!watchdog) watchdog = setTimeout(() => fail('playback-stalled'), 8000);
  }
  function onRestore() {
    if (stopped || failed) return;
    if (document.hidden) return;
    // The shared pause owner handles visibility/orientation. A pageshow only
    // needs to recover a browser-paused decoder, never re-present the still.
    if (started && !isBlocked() && video.paused) play();
  }
  function onTime() {
    if (!video.paused && (!alphaVerified || (status === 'buffering' && video.currentTime !== lastTime))) playing();
    if (lastTime > video.currentTime + .25) loopCount++;
    lastTime = video.currentTime;
  }
  function play() {
    if (!started || stopped || failed || isBlocked() || playPending) return;
    if (!video.paused) { playing(); return; }
    const request = ++attempt;
    playPending = true; playRequests++;
    try {
      Promise.resolve(video.play()).then(() => {
        if (request === attempt) { playPending = false; playing(); }
      }).catch(() => {
        if (request === attempt) {
          playPending = false;
          if (!isBlocked()) fail('autoplay-unavailable');
        }
      });
    } catch { playPending = false; fail('playback-unavailable'); }
  }
  function start() {
    if (started || stopped || failed || isBlocked()) return;
    if (import.meta.env?.DEV && globalThis.location && new URLSearchParams(location.search).has('__testStatic')) {
      fail('preview-static'); return;
    }
    if (!supportsCastWebM(video)) { fail('webm-vp9-unsupported'); return; }
    started = true; status = 'loading';
    video.preload = 'auto';
    video.src = source; sourceAssignments++;
    watchdog = setTimeout(() => fail('loading-timeout'), 15000);
    play();
  }
  function update() {
    if (stopped || failed) return;
    if (isBlocked()) {
      ++attempt; playPending = false; clearWatchdog(); video.pause();
      status = reduced.matches ? 'reduced-motion' : 'paused';
      // Keep an already-presented video frame frozen under the orientation
      // overlay. Reduced motion explicitly uses the static fallback instead.
      if (reduced.matches) fallbackOnly();
    } else if (started) {
      if (!alphaVerified && !watchdog) watchdog = setTimeout(() => fail('loading-timeout'),15000);
      play();
    } else start();
  }
  video.addEventListener('playing', playing);
  video.addEventListener('loadeddata', onLoadedData);
  video.addEventListener('error', onError);
  video.addEventListener('timeupdate', onTime);
  reduced.addEventListener('change', update);
  video.addEventListener('waiting', onBuffering);
  video.addEventListener('stalled', onBuffering);
  // Optional globals also keep the small media controller usable in unit tests.
  globalThis.window?.addEventListener('pageshow', onRestore);
  globalThis.document?.addEventListener('visibilitychange', onRestore);
  fallbackOnly();
  return {
    // Called only after the original landing images/PLAY readiness settle.
    start,
    setPaused(value) { if (paused !== value) { paused = value; update(); } },
    stop() {
      if (stopped) return;
      stopped = true; ++attempt; playPending = false; clearWatchdog(); video.pause();
      video.removeEventListener('playing', playing);
      video.removeEventListener('loadeddata', onLoadedData);
      video.removeEventListener('error', onError);
      video.removeEventListener('timeupdate', onTime);
      reduced.removeEventListener('change', update);
      video.removeEventListener('waiting', onBuffering);
      video.removeEventListener('stalled', onBuffering);
      globalThis.window?.removeEventListener('pageshow', onRestore);
      globalThis.document?.removeEventListener('visibilitychange', onRestore);
      status = 'stopped';
      // Preserve the paused last frame through the pre-existing 360ms fade,
      // then release the native decoder once the landing is no longer visible.
      setTimeout(() => { video.removeAttribute('src'); video.load(); },400);
    },
    snapshot: () => ({ status, currentTime: video.currentTime,
      duration: Number.isFinite(video.duration) ? video.duration : null,
      dimensions: [video.videoWidth,video.videoHeight],
      decodedFrames: video.getVideoPlaybackQuality?.().totalVideoFrames ?? null,
      loopCount, alphaVerified, playRequests, sourceAssignments, videoTransitions, fallbackTransitions, fallbackVisible: !fallback.hidden,
      videoVisible: !video.hidden, paused: video.paused, reason }),
  };
}
