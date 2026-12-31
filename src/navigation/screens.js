export class ScreenNavigator {
  constructor(screens) {
    this.screens = screens;
    this.current = null;
  }
  show(name) {
    if (!this.screens[name]) throw new Error(`Unknown screen: ${name}`);
    for (const [id, screen] of Object.entries(this.screens)) {
      screen.hidden = id !== name;
      screen.inert = id !== name;
    }
    this.current = name;
  }
}

export function createFade(element) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const wait = () => new Promise(resolve => setTimeout(resolve, reduced.matches ? 1 : 360));
  return {
    async out() { element.classList.add('is-dark'); await wait(); },
    async in() { element.classList.remove('is-dark'); await wait(); },
  };
}

export function requestFullscreen(element) {
  // Called synchronously in the user's activation; never await or gate playback.
  try {
    if (document.fullscreenElement || document.webkitFullscreenElement) return;
    const request = element.requestFullscreen || element.webkitRequestFullscreen;
    const result = request?.call(element);
    result?.catch?.(() => {});
  } catch { /* Denied and unsupported fullscreen must never block navigation. */ }
}
