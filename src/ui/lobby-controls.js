export const GAME_MODES = Object.freeze([
  Object.freeze({ id: 'adventure', label: 'ADVENTURE MODE', locked: true }),
  Object.freeze({ id: 'survival', label: 'SURVIVAL MODE', locked: false }),
]);

// Session-only selection. Locked modes never change selection or launch.
export function createModeSelection({ onAdventure = () => {}, onSurvival = () => {} } = {}) {
  let selected = 'survival';
  return {
    get selected() { return selected; },
    select(id) {
      const mode = GAME_MODES.find(mode => mode.id === id);
      if (!mode) throw new RangeError('Unknown game mode');
      if (mode.locked) return false;
      selected = id;
      return true;
    },
    play() {
      if (selected === 'adventure') onAdventure();
      else onSurvival();
      return selected;
    },
  };
}

export function mountLobbyControls({ root, onAction = () => {}, onAdventure, onSurvival }) {
  const doc = root.ownerDocument;
  const selector = root.querySelector('#lobby-mode-selector');
  const label = root.querySelector('#lobby-mode-label');
  const menu = root.querySelector('#lobby-mode-menu');
  const wrap = root.querySelector('.lobby-mode-wrap');
  const play = root.querySelector('#lobby-play');
  const status = root.querySelector('#lobby-controls-status');
  const options = [...root.querySelectorAll('[data-mode]')];
  const actions = [...root.querySelectorAll('[data-base-action]')];
  const selection = createModeSelection({ onAdventure, onSurvival });
  const cleanup = [], timers = new Map(), clicks = {};
  let open = false, lastAction = null, lastPlayedMode = null, statusTimer;
  const currentMode = () => GAME_MODES.find(mode => mode.id === selection.selected);
  function listen(target, type, handler) {
    target.addEventListener(type, handler);
    cleanup.push(() => target.removeEventListener(type, handler));
  }
  function feedback(message) {
    status.textContent = message; status.hidden = false;
    clearTimeout(statusTimer); statusTimer = setTimeout(() => { status.hidden = true; }, 1700);
  }
  function bind(button, handler) {
    listen(button, 'click', () => {
      button.classList.add('is-pressed');
      clearTimeout(timers.get(button));
      timers.set(button, setTimeout(() => button.classList.remove('is-pressed'), 140));
      handler();
    });
    // WebView keyboard forwarding as well as native keyboard activation, once.
    listen(button, 'keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      if (!event.repeat) button.click();
    });
  }
  function close(restoreFocus = false) {
    open = false; menu.hidden = true; selector.setAttribute('aria-expanded', 'false');
    if (restoreFocus) selector.focus({ preventScroll: true });
  }
  function show() {
    open = true; menu.hidden = false; selector.setAttribute('aria-expanded', 'true');
    options.find(option => !option.hidden).focus({ preventScroll: true });
  }
  function render() {
    label.textContent = currentMode().label;
    selector.dataset.selectedMode = selection.selected;
    play.setAttribute('aria-label', `PLAY ${currentMode().label}`);
    for (const option of options) {
      option.hidden = option.dataset.mode === selection.selected;
      option.setAttribute('aria-selected', String(option.hidden));
      const mode = GAME_MODES.find(mode => mode.id === option.dataset.mode);
      option.setAttribute('aria-disabled', String(mode.locked));
    }
  }
  bind(selector, () => open ? close() : show());
  listen(selector, 'keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); show(); }
  });
  for (const option of options) bind(option, () => {
    if (!selection.select(option.dataset.mode)) { feedback('ADVENTURE MODE — COMING SOON'); return; }
    render(); close(true);
  });
  listen(menu, 'keydown', event => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    options.find(option => !option.hidden).focus({ preventScroll: true });
  });
  listen(doc, 'pointerdown', event => { if (open && !wrap.contains(event.target)) close(); });
  listen(doc, 'keydown', event => {
    if (open && event.key === 'Escape') { event.preventDefault(); close(true); }
  });
  listen(wrap, 'focusout', event => { if (open && event.relatedTarget && !wrap.contains(event.relatedTarget)) close(); });
  for (const button of actions) bind(button, () => {
    close(); lastAction = button.dataset.baseAction;
    clicks[lastAction] = (clicks[lastAction] || 0) + 1;
    feedback(`${button.getAttribute('aria-label')} selected`);
    onAction(lastAction);
  });
  bind(play, () => {
    close(); lastPlayedMode = selection.play();
    feedback(`${currentMode().label} selected`);
  });
  render(); close();
  return {
    snapshot: () => ({ selectedMode: selection.selected, selectedLabel: currentMode().label,
      menuOpen: open, lastPlayedMode, lastAction, clicks: { ...clicks } }),
    destroy() {
      cleanup.forEach(remove => remove());
      for (const timer of timers.values()) clearTimeout(timer);
      clearTimeout(statusTimer);
    },
  };
}
