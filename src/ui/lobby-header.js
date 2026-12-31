import {survivorRank} from '../account/rules.js';
// Display-only adapter. Never creates progression, mutates a profile or writes saves.
function integer(value, fallback, minimum = 0) {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+$/.test(value))) return fallback;
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= minimum ? n : fallback;
}
export function readHeaderProfile(profile) {
  const p = profile || {}, progress = p.progress || {};
  return Object.freeze({
    nickname: typeof p.nickname === 'string' ? p.nickname : '',
    level: integer(p.level ?? progress.level, 1, 1),
    xp: integer(p.xp ?? progress.xp, 0),
    xpRequired: integer(p.xpToNextLevel ?? p.xpRequired ?? progress.xpToNextLevel ?? progress.xpRequired, 1000, 1),
    gold: integer(p.lofiGold ?? p.gold ?? p.lg ?? progress.lofiGold ?? progress.gold ?? progress.lg, 0),
  });
}
export function formatHeaderGold(value) {
  return new Intl.NumberFormat('en-US', value >= 10000
    ? { notation: 'compact', maximumFractionDigits: 1 } : {}).format(value);
}
// Width tiers keep the LG region one fixed box: short balances stay at full
// size, longer compact labels step down instead of pushing into the icons.
function goldSizeTier(label) { return label.length > 8 ? 'sm' : label.length > 7 ? 'md' : ''; }
export function mountLobbyHeader({ root, onAction = () => {} }) {
  const nickname = root.querySelector('#hud-nickname');
  const level = root.querySelector('#hud-level');
  const xp = root.querySelector('#hud-xp');
  const bar = root.querySelector('#hud-xp-bar');
  const gold = root.querySelector('#hud-gold');
  const status = root.querySelector('#lobby-header-status');
  const buttons = {
    trophies: root.querySelector('#hud-trophies'),
    settings: root.querySelector('#hud-settings'),
  };
  let display = readHeaderProfile(null), lastAction = null, timer, goldTimer;
  const actions = { trophies: 0, settings: 0 };
  function setGoldLabel() {
    const label = `${formatHeaderGold(display.gold)} LG`;
    gold.textContent = label;
    gold.dataset.size = goldSizeTier(label);
  }
  // Hover (title) on desktop, tap on touch: the exact balance is shown in
  // the status line below the header, so the fixed LG label never clips or
  // overlaps the icons. Display only; the balance itself is untouched.
  function revealExactGold() {
    status.hidden = false;
    status.textContent = `${display.gold.toLocaleString('en-US')} Lofi Gold`;
    clearTimeout(goldTimer);
    goldTimer = setTimeout(() => { status.hidden = true; }, 1600);
  }
  function update(profile) {
    display = readHeaderProfile(profile);
    nickname.textContent = display.nickname;
    nickname.title = display.nickname;
    nickname.dataset.long = String([...display.nickname].length > 12);
    const rank=survivorRank(display.level);
    level.textContent = `LEVEL ${String(display.level).padStart(2, '0')} · ${rank.icon} ${rank.title}`;
    level.title=rank.title;level.style?.setProperty('--rank-color',rank.color);level.classList?.add('frost-rank-label');
    const xpLabel = `${display.xp} / ${display.xpRequired} XP`;
    xp.textContent = xpLabel; xp.title = xpLabel;
    bar.setAttribute('aria-valuemin', '0');
    bar.setAttribute('aria-valuemax', String(display.xpRequired));
    bar.setAttribute('aria-valuenow', String(Math.min(display.xp, display.xpRequired)));
    bar.setAttribute('aria-valuetext', xpLabel);
    bar.style.setProperty('--xp-fill', `${Math.min(display.xp / display.xpRequired, 1) * 100}%`);
    clearTimeout(goldTimer); status.hidden = true;
    setGoldLabel();
    gold.title = `${display.gold.toLocaleString('en-US')} Lofi Gold`;
    gold.setAttribute('aria-label', gold.title);
  }
  const handlers = Object.fromEntries(Object.entries(buttons).map(([action, button]) => {
    const handler = () => {
      lastAction = action; actions[action]++;
      status.hidden = true;
      delete root.dataset.feedback;
      void button.offsetWidth; // Restart the short icon-only pulse on repeated taps.
      root.dataset.feedback = action;
      clearTimeout(timer); timer = setTimeout(() => { delete root.dataset.feedback; }, 700);
      onAction(action);
    };
    // Explicit activation also supports WebView key forwarding. Prevent the
    // native default so a real keyboard never activates the button twice.
    const keyboard = event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      if (!event.repeat) button.click();
    };
    button.addEventListener('click', handler);
    button.addEventListener('keydown', keyboard);
    return [action, { handler, keyboard }];
  }));
  const goldTap = () => { revealExactGold(); };
  gold.addEventListener('click', goldTap);
  update(null);
  return {
    update,
    snapshot: () => ({ ...display, lastAction, actions: { ...actions } }),
    destroy() {
      clearTimeout(timer); clearTimeout(goldTimer);
      gold.removeEventListener('click', goldTap);
      for (const [action, button] of Object.entries(buttons)) {
        button.removeEventListener('click', handlers[action].handler);
        button.removeEventListener('keydown', handlers[action].keyboard);
      }
    },
  };
}
