import { artwork } from '../config.js';
import { mountCastVideo } from '../effects/cast-video.js';

export function calculateCastLayout(width, height) {
  const scale = Math.min(height * .98 / artwork.height, width / 1530);
  // The original wolf reaches the left image edge; anchor that cut edge outside
  // the viewport rather than exposing it as a vertical seam on ultrawide frames.
  return { width: artwork.width * scale, height: artwork.height * scale, left: 0 };
}

// Full-loop alpha >16 bounds: x=72..956, y=136..817. Allow a little
// extra room for soft edges. Ground is the ski contact line, not canvas bottom.
export const LANDING_CAST = Object.freeze({ size: 960, left: 72, right: 956,
  top: 132, bottom: 826, ground: 816, groundX: 650 });
export function calculateLandingVideoLayout(width, height) {
  const baseSize = Math.min(Math.max(1, width * .615 - 24),
    height * .86 * LANDING_CAST.size / (LANDING_CAST.bottom - LANDING_CAST.top));
  const groundY = height * .90;
  // Enlarge 6% about the snowmobile's existing road contact, not canvas center.
  // Height-limited landscape phones cap at ~5% to retain full-loop headroom.
  const size = Math.min(baseSize * 1.06,
    (groundY - height * .01) * LANDING_CAST.size / (LANDING_CAST.ground - LANDING_CAST.top));
  const left = 8 - (size - baseSize) * LANDING_CAST.groundX / LANDING_CAST.size;
  // Frozen-town road: ski contact at 94% height leaves the foreground snow
  // lip clear. Preserve the prominent full-loop fit; contacts share this frame.
  return { width: size, height: size, left,
    bottom: height - groundY - size * (1 - LANDING_CAST.ground / LANDING_CAST.size) - height * .04 };
}

export function mountLanding({ root, button, onPlay, viewport }) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const video = root.querySelector('#cast-video');
  video.defaultPlaybackRate = video.playbackRate = 1;
  const castVideo = mountCastVideo({
    video,
    fallback: root.querySelector('img.landing-art'),
    source: new URL('assets/source(1)-transparent.webm', document.baseURI).href,
  });
  let stopped = false, paused = false, frame = 0;
  let currentX = 0, currentY = 0, targetX = 0, targetY = 0;
  function resize() {
    const { width, height } = root.getBoundingClientRect();
    if (!width || !height) return;
    const view = viewport?.snapshot();
    const fit = view?.mobile ? view.fit : { width, height, left: 0, top: 0 };
    const layout = calculateCastLayout(fit.width, fit.height);
    root.style.setProperty('--cast-width', `${layout.width}px`);
    root.style.setProperty('--cast-height', `${layout.height}px`);
    root.style.setProperty('--cast-left', `${fit.left + layout.left}px`);
    if (view?.mobile) root.style.setProperty('--cast-bottom', `${height-fit.top-fit.height}px`);
    const videoLayout = calculateLandingVideoLayout(fit.width, fit.height);
    root.style.setProperty('--cast-video-size', `${videoLayout.width}px`);
    root.style.setProperty('--cast-video-left', `${fit.left + videoLayout.left}px`);
    root.style.setProperty('--cast-video-bottom', `${height-fit.top-fit.height + videoLayout.bottom}px`);

  }
  function tick() {
    frame = 0;
    if (stopped || paused || reduced.matches) return;
    currentX += (targetX - currentX) * .075;
    currentY += (targetY - currentY) * .075;
    root.style.setProperty('--look-x', currentX.toFixed(4));
    root.style.setProperty('--look-y', currentY.toFixed(4));
    if (Math.abs(targetX-currentX) + Math.abs(targetY-currentY) > .002) frame = requestAnimationFrame(tick);
  }
  function look(event) {
    if (event.pointerType !== 'mouse' || paused || stopped || reduced.matches) return;
    const bounds = root.getBoundingClientRect();
    targetX = (event.clientX - bounds.left) / bounds.width * 2 - 1;
    targetY = (event.clientY - bounds.top) / bounds.height * 2 - 1;
    if (!frame) frame = requestAnimationFrame(tick);
  }
  function center() {
    targetX = targetY = 0;
    if (!frame && !stopped && !paused) frame = requestAnimationFrame(tick);
  }
  const unsubscribe = viewport?.subscribe(resize);
  const observer = new ResizeObserver(resize);
  observer.observe(root); resize();
  root.addEventListener('pointermove', look);
  root.addEventListener('pointerleave', center);
  button.addEventListener('click', onPlay);
  // A real visible button remains the primary action; image failures must not
  // trap navigation. All assets are independent, locally published images.
  const criticalImages = ['.environment-art', '.game-logo', '.landing-art']
    .map(selector => root.querySelector(selector)).filter(Boolean);
  for (const image of criticalImages) {
    image.fetchPriority = 'high';
    image.loading = 'eager';
  }
  Promise.allSettled(criticalImages.map(image => image.decode()))
    .then(() => {
      if (!stopped) {
        resize();
        root.classList.add('is-ready'); button.disabled = false;
        // Video loading/decoding never gates the existing button readiness.
        castVideo.start();
      }
    });
  return {
    setPaused(value) {
      if (stopped) return;
      paused = value;
      castVideo.setPaused(value);
      root.classList.toggle('is-paused', value);
      if (value) { cancelAnimationFrame(frame); frame = 0; }
      else center();
    },
    snapshot: () => ({ ...castVideo.snapshot(), playbackRate: video.playbackRate,
      loop: video.loop, muted: video.muted,
      bounds: video.getBoundingClientRect().toJSON(),
      presentation: {
        transform: getComputedStyle(video).transform,
        parentTransform: getComputedStyle(video.parentElement).transform,
        animations: video.getAnimations().length + video.parentElement.getAnimations().length,
      } }),
    stop() {
      stopped = true; cancelAnimationFrame(frame); observer.disconnect(); unsubscribe?.();
      castVideo.stop();
      root.classList.add('is-paused');
      root.removeEventListener('pointermove', look);
      root.removeEventListener('pointerleave', center);
      button.removeEventListener('click', onPlay);
    },
  };
}
