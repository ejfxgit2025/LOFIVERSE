import { isMobileDevice } from './orientation.js';

// One viewport owner for every screen. CSS pixels, never device pixels.
export function fitSafeStage(width, height, insets = {}) {
  const left = Math.max(0, insets.left || 0), top = Math.max(0, insets.top || 0);
  const safeWidth = Math.max(1, width - left - (insets.right || 0));
  const safeHeight = Math.max(1, height - top - (insets.bottom || 0));
  const stageWidth = Math.min(safeWidth, safeHeight * 16 / 9);
  const stageHeight = stageWidth * 9 / 16;
  return { left: left + (safeWidth-stageWidth)/2, top: top + (safeHeight-stageHeight)/2,
    width: stageWidth, height: stageHeight, safeWidth, safeHeight };
}
export function keyboardViewport({ focused, width, height, baseline }) {
  return Boolean(focused && baseline && Math.abs(width-baseline.width) < 48
    && height < baseline.height - Math.max(70, baseline.height * .18));
}
export function mountResponsiveViewport({ root, mobileOverride }) {
  const mobile = mobileOverride ?? isMobileDevice(navigator);
  const html = document.documentElement, vv = window.visualViewport;
  html.dataset.deviceFamily = mobile ? 'mobile-tablet' : 'desktop';
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  root.append(probe);
  const listeners = new Set(), removers = [];
  let frame = 0, baseline, current = {}, recoveryTimer;
  const editable = () => /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName || '');
  function listen(target, name, handler) {
    target?.addEventListener(name, handler);
    removers.push(() => target?.removeEventListener(name, handler));
  }
  function unit(selector, property) {
    const node = document.querySelector(selector), width = node?.getBoundingClientRect().width;
    if (width > 0) node.style.setProperty(property, `${width / 100}px`);
  }
  function update() {
    frame = 0;
    const zoomed = vv && vv.scale > 1.05;
    const width = Math.max(1, mobile && vv && !zoomed ? vv.width : window.innerWidth);
    const height = Math.max(1, mobile && vv && !zoomed ? vv.height : window.innerHeight);
    const focused = editable();
    if (!baseline || Math.abs(width-baseline.width) >= 48 || (!focused && height >= baseline.height-40)) {
      baseline = { width, height, portrait: height > width };
    }
    const guestEntry = mobile && Boolean(document.querySelector('#welcome-panel.is-guest:not([hidden])'));
    const keyboard = mobile && keyboardViewport({ focused: focused || current.keyboard, width, height, baseline });
    // Keep the scene at its pre-IME size. Only the visible guest panel adapts;
    // the hidden portion of the world is clipped behind the native keyboard.
    const sceneHeight = mobile && (focused || keyboard || guestEntry) && Math.abs(width-baseline.width) < 48
      ? Math.max(height, baseline.height) : height;
    // Input/IME resize is not a device rotation. Width change establishes a new baseline.
    const portrait = keyboard ? baseline.portrait : height > width;
    const style = getComputedStyle(probe);
    const insets = { left: parseFloat(style.paddingLeft) || 0, right: parseFloat(style.paddingRight) || 0,
      top: parseFloat(style.paddingTop) || 0, bottom: parseFloat(style.paddingBottom) || 0 };
    const visibleFit = fitSafeStage(width, height, insets);
    const fit = fitSafeStage(width, sceneHeight, insets);
    const enteringKeyboard = keyboard && !current.keyboard;
    current = { mobile, width, height, sceneHeight, portrait, keyboard, guestEntry, insets, fit };
    html.dataset.keyboard = String(keyboard);
    html.dataset.guestEntry = String(guestEntry);
    html.dataset.layout = portrait ? 'portrait' : 'landscape';
    html.dataset.device = mobile ? (Math.min(width,height) < 600 ? 'mobile' : 'tablet') : (width < 1440 ? 'laptop' : 'desktop');
    if (mobile) {
      root.style.position = 'fixed';
      root.style.left = `${!zoomed && vv ? vv.offsetLeft : 0}px`;
      root.style.top = `${!zoomed && vv ? vv.offsetTop : 0}px`;
      root.style.width = `${width}px`; root.style.height = `${height}px`;
      const values = { 'fit-left': fit.left, 'fit-top': fit.top, 'fit-width': fit.width, 'fit-height': fit.height,
        'ui-vw': fit.width/100, 'ui-vh': fit.height/100, 'safe-left': insets.left, 'safe-top': insets.top,
        'safe-width': visibleFit.safeWidth, 'safe-height': visibleFit.safeHeight, 'scene-height': sceneHeight };
      for (const [name,value] of Object.entries(values)) root.style.setProperty(`--${name}`, `${value}px`);
    }
    unit('.player-hud', '--hud-unit');
    unit('#welcome-panel', '--guest-unit');
    for (const node of document.querySelectorAll('.lobby-mode-selector')) {
      if (node.clientWidth) node.style.setProperty('--mode-unit', `${node.clientWidth/100}px`);
    }
    const mode = document.querySelector('#lobby-mode-selector');
    if (mode?.clientWidth) root.style.setProperty('--mode-unit', `${mode.clientWidth/100}px`);
    listeners.forEach(listener => listener(current));
    if (enteringKeyboard) document.activeElement?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }
  function schedule() { if (!frame) frame = requestAnimationFrame(update); }
  function focusChanged() {
    if (editable()) {
      if (!current.keyboard) baseline = { width: current.width, height: current.height, portrait: current.portrait };
    } else {
      clearTimeout(recoveryTimer);
      recoveryTimer = setTimeout(() => { baseline = undefined; schedule(); }, 500);
    }
    schedule();
  }
  const observer = new ResizeObserver(schedule);
  observer.observe(root);
  for (const selector of ['.player-hud', '#welcome-panel', '#lobby-mode-selector']) {
    const node = document.querySelector(selector); if (node) observer.observe(node);
  }
  listen(window, 'resize', schedule);
  listen(window, 'orientationchange', () => {
    if (mobile && editable()) document.activeElement.blur();
    baseline = undefined; schedule();
    clearTimeout(recoveryTimer); recoveryTimer = setTimeout(schedule, 250);
  });
  listen(window, 'pageshow', schedule); listen(document, 'visibilitychange', schedule);
  listen(vv, 'resize', schedule); listen(vv, 'scroll', schedule);
  listen(document, 'focusin', focusChanged); listen(document, 'focusout', focusChanged);
  update();
  return { snapshot: () => current, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    destroy() { observer.disconnect(); removers.forEach(remove => remove()); cancelAnimationFrame(frame); clearTimeout(recoveryTimer); probe.remove(); },
  };
}
