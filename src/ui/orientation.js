// Device identity is independent of viewport size: a narrow desktop window is
// not a phone, and a landscape tablet remains a tablet when its width changes.
export function isMobileDevice(navigator) {
  const ua = navigator.userAgent || '';
  return Boolean(navigator.userAgentData?.mobile
    || /Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|PlayBook/i.test(ua)
    || (/Macintosh|MacIntel/i.test(`${ua} ${navigator.platform || ''}`)
      && navigator.maxTouchPoints > 1));
}

export function mountOrientation({ overlay, content, onChange, mobileOverride, viewport }) {
  const mobile = mobileOverride ?? isMobileDevice(navigator);
  let visible = false;
  let previousFocus;
  const portrait = matchMedia('(orientation: portrait)');
  function update() {
    const bounds = content.parentElement.getBoundingClientRect();
    const next = mobile && (viewport ? viewport.snapshot().portrait : bounds.height > bounds.width);
    document.documentElement.dataset.orientationBlocked = String(next);
    document.documentElement.dataset.deviceFamily = mobile ? 'mobile-tablet' : 'desktop';
    if (next === visible) return;
    visible = next;
    overlay.hidden = !visible;
    content.inert = visible;
    onChange(visible);
    if (visible) {
      previousFocus = document.activeElement;
      overlay.focus({ preventScroll: true });
    } else if (previousFocus?.isConnected && !previousFocus.disabled
      && previousFocus.getClientRects().length && !previousFocus.closest('[inert]')) {
      previousFocus.focus({ preventScroll: true });
    }
  }
  const unsubscribe = viewport?.subscribe(update);
  const observer = new ResizeObserver(update);
  observer.observe(content.parentElement);
  window.addEventListener('resize', update);
  window.addEventListener('orientationchange', update);
  window.screen.orientation?.addEventListener('change', update);
  portrait.addEventListener('change', update);
  update();
  return {
    isVisible: () => visible,
    destroy() {
      observer.disconnect(); unsubscribe?.();
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.screen.orientation?.removeEventListener('change', update);
      portrait.removeEventListener('change', update);
    },
  };
}
