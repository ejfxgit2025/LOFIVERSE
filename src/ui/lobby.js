import { mountCastVideo } from '../effects/cast-video.js';

export const LOBBY_SCENE = Object.freeze({ width: 1920, height: 1080 });
// The supplied 16:9 video already groups LOFI, vehicle and flag. Keep its native
// proportions; its feet sit at 84% scene height, wheels farther back on the ice.
export const LOBBY_FOREGROUND = Object.freeze({ left: .16, top: .18, width: .66 });
export function calculateLobbyLayout(width, height) {
  const scale = Math.max(width / LOBBY_SCENE.width, height / LOBBY_SCENE.height);
  const sceneWidth = LOBBY_SCENE.width * scale, sceneHeight = LOBBY_SCENE.height * scale;
  return { width: sceneWidth, height: sceneHeight, left: (width-sceneWidth)/2, top: (height-sceneHeight)/2, scale };
}

// Source-space contacts from the unchanged 1024×576 transparent foreground.
// Reserve actual visible silhouettes, not the clip's transparent padding.
export function calculateMobileForeground(fit, viewportHeight) {
  // Mirror the HUD safe margins (2.5% width / 4% height) and the two-button
  // Garage + Weapons size (18% height, 20% larger) so the figure keeps clear.
  const edge = Math.max(6,fit.width*.025), bottom = Math.max(6,fit.height*.04);
  const equipmentHeight = Math.max(53,fit.height*.18);
  const equipmentRight = edge + equipmentHeight*(209+223)/206 + Math.max(5,fit.width*.01) + fit.height*.005;
  const launchLeft = fit.width-edge-Math.min(fit.width*.34,fit.height*.44);
  const sourceLeft = 174/1024, sourceRight = 947/1024, wheel = 462/576;
  const width = Math.max(1,Math.min(fit.width*.60,(launchLeft-equipmentRight-16)/(sourceRight-sourceLeft)));
  const height = width*9/16;
  const contact = Math.max(fit.height*.14+height*wheel,
    Math.min(viewportHeight*.72-fit.top,fit.height-bottom-8-height*(1-wheel)));
  return { width, height, left:equipmentRight+8-width*sourceLeft,
    top:contact-height*wheel, wheelY:contact };
}

export function mountLobby({ root, scene, video, fallback, viewport }) {
  let active = false, paused = false;
  const playback = mountCastVideo({ video, fallback,
    source: new URL('assets/LOFIVERSE_transparent.webm', document.baseURI).href });
  root.style.setProperty('--lobby-foreground-left', `${LOBBY_FOREGROUND.left * 100}%`);
  root.style.setProperty('--lobby-foreground-top', `${LOBBY_FOREGROUND.top * 100}%`);
  root.style.setProperty('--lobby-foreground-width', `${LOBBY_FOREGROUND.width * 100}%`);
  function resize() {
    const { width, height } = root.getBoundingClientRect();
    if (!width || !height) return;
    const view = viewport?.snapshot();
    const layout = view?.mobile ? view.fit : calculateLobbyLayout(width, height);
    if (view?.mobile) {
      const foreground = calculateMobileForeground(view.fit,view.height);
      for (const name of ['width','left','top']) root.style.setProperty(`--mobile-foreground-${name}`,`${foreground[name]}px`);
    }
    scene.style.setProperty('--lobby-scene-width', `${layout.width}px`);
    scene.style.setProperty('--lobby-scene-height', `${layout.height}px`);
  }
  viewport?.subscribe(resize);
  const observer = new ResizeObserver(resize);
  observer.observe(root);
  return {
    start() {
      if (active) return;
      active = true; resize();
      playback.setPaused(paused); playback.start();
    },
    setPaused(value) { paused = value; if (active) playback.setPaused(value); },
    snapshot: () => ({ active, composition: LOBBY_FOREGROUND, ...playback.snapshot() }),
  };
}
