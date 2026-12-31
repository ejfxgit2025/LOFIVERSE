import {mountAccountSlot} from './frost-account-ui.js';
import {preferences,subscribeSettings} from '../settings.js';
const choice=(key,label,options)=>`<fieldset class="settings-row"><legend>${label}</legend><div class="settings-options">${options.map(([value,text])=>`<button data-pref="${key}" data-value='${JSON.stringify(value)}' aria-pressed="false">${text}</button>`).join('')}</div></fieldset>`;
const slider=(key,label,min,max,step)=>`<label class="settings-row settings-range"><span>${label}</span><span><input type="range" data-slider="${key}" aria-label="${label}" min="${min}" max="${max}" step="${step}"><output></output></span></label>`;
const aboutSection = `<section class="settings-about" data-section="about" hidden>
<h3>LOFIVERSE</h3>
<p class="settings-about-tagline"><em>The world is not lost. Not yet.</em></p>
<h4>About the Game</h4>
<p class="settings-about-lead">LOFIVERSE is an open-world, single-player winter survival adventure. After a mysterious meteor melts ancient ice and unleashes a dangerous virus, civilization collapses. Play as Lofi, an adventurous Yeti, and explore a frozen world filled with abandoned settlements, infected creatures, hidden dangers and opportunities for survival.</p>
<h4>Explore the Frozen World</h4>
<p>Discover a 16 km² open world featuring eight unique destinations:</p>
<ul class="settings-about-list settings-about-destinations">
<li>B-01 Survivor Base</li>
<li>Abandoned Town</li>
<li>Pine Forest</li>
<li>Frozen Lake</li>
<li>Military Zone</li>
<li>Frozen Peaks</li>
<li>Roadside Stop</li>
<li>Radio Outpost</li>
</ul>
<h4>Survival &amp; Progression</h4>
<ul class="settings-about-list">
<li><strong>Frost Director:</strong> Dynamic enemy encounters that introduce different enemy combinations as regions recover and players progress.</li>
<li><strong>Regional Infection:</strong> Clear infected regions and return to face renewed threats.</li>
<li><strong>Survivor Progression:</strong> Earn XP, increase your level, collect Lofi Gold (LG) and unlock upgrades.</li>
<li><strong>Workbench:</strong> Upgrade health, movement, equipment effectiveness and capacity.</li>
<li><strong>Journal &amp; Achievements:</strong> Track your survival journey, accomplishments and exploration progress.</li>
</ul>
<h4>Vehicles &amp; Equipment</h4>
<p>Discover, unlock and use five unique vehicles: Frost, Defender, Raider, Crusher and Titan.</p>
<p>Expand your equipment collection with Viper, Rage, Cryo, Havoc and Reaper through the Weapons system.</p>
<h4>Enemies &amp; Bosses</h4>
<p>Encounter Runner Zombies, Armored Zombies, Zombie Wolves, Toxic Mutants, Bears and the powerful Zombie King.</p>
<h4>Activities &amp; Exploration</h4>
<ul class="settings-about-list">
<li><strong>FrostLaunch:</strong> Travel across the frozen landscape using launch platforms and a futuristic hoverboard.</li>
<li><strong>FrostHoops:</strong> Complete basketball challenges across three locations with different difficulty levels.</li>
<li><strong>Winter Environment:</strong> Explore snowy landscapes, animated vegetation and changing local weather conditions.</li>
</ul>
<h4>Game Modes</h4>
<p class="settings-about-mode"><strong>Survival Mode — Available</strong></p>
<p>Explore, survive, defeat enemies, earn rewards and strengthen your survivor.</p>
<p class="settings-about-mode"><strong>Adventure Mode — Coming Soon</strong></p>
<h4>Platform Support</h4>
<p>Designed for desktop and mobile browsers, featuring keyboard, mouse and touchscreen controls, adjustable graphics quality and customizable gameplay settings.</p>
<h4>Developer</h4>
<p class="settings-about-developer"><strong>X (Twitter):</strong> @EJDevX</p>
<p class="settings-copyright">© 2026 LOFIVERSE. All rights reserved.</p>
</section>`;
// Account UI uses the existing save owner; internal recovery and migration stay intact.
export function createLobbySettingsUi({ doc = globalThis.document, root, allowed = () => false, flush = () => true, onOpen = () => {}, io: provided } = {}) {
  if (!root) return { show() {}, close() {}, dispose() {}, get open() { return false; } };
  const mobile=doc.documentElement?.dataset.deviceFamily==='mobile-tablet';
  const host = doc.createElement('div');
  host.className = 'survivor-settings';
  host.innerHTML = `<section class="journal-overlay" hidden><div class="settings-frame"><div class="journal-panel settings-panel" role="dialog" aria-modal="true" aria-labelledby="${root.id || 'survival'}-settings-title" tabindex="-1"><div class="settings-rim" aria-hidden="true"></div><header class="settings-header"><div class="settings-heading"><small><span class="settings-gem" aria-hidden="true"></span>LOFIVERSE · ${root.id==='survival'?'SURVIVAL':'SURVIVOR BASE'}</small><h2 id="${root.id || 'survival'}-settings-title">SETTINGS<span class="settings-title-dash" aria-hidden="true"></span></h2></div><button class="settings-close" data-close aria-label="Close settings">✕</button></header><div class="settings-layout"><nav class="settings-nav" aria-label="Settings categories">${[['graphics','◈','GRAPHICS'],['audio','♫','AUDIO'],['controls','✥','CONTROLS'],['gameplay','◇','GAMEPLAY'],['account','▣','ACCOUNT'],['about','ⓘ','ABOUT']].map(([id,icon,label])=>`<button data-category="${id}" aria-pressed="false"><span aria-hidden="true">${icon}</span><b>${label}</b></button>`).join('')}</nav><div class="journal-content"><section data-section="graphics"><h3>GRAPHICS</h3><p class="settings-desc">Clear winter detail. Presets reduce scenery and animation work before resolution. Changes apply immediately.</p>${choice('quality','Quality preset',[['low','LOW'],['medium','MEDIUM'],['high','HIGH']])}${choice('fps','FPS limit',[[30,'30 FPS'],[60,'60 FPS']])}${choice('renderScale','Render resolution',[[0.8,'80%'],[0.9,'90%'],[1,'100%']])}${mobile?choice('mobileDensity','Mobile pixel-density cap',[[1.5,'1.5×'],[1.75,'1.75×'],[2,'2× (DEFAULT)']])+choice('mobilePerf','Mobile performance monitor',[[false,'OFF'],[true,'ON']]):''}<p class="settings-note">100% uses native device density up to 2×. Mobile density caps are optional, combine with render resolution, and never change automatically. Presets control grass, particles, animation range and distant detail. Dynamic shadow maps are not used. No automatic resolution drops.</p></section><section data-section="audio" hidden><h3>AUDIO</h3>${slider('master','Master volume',0,1,0.01)}${slider('music','Music volume',0,1,0.01)}${slider('sfx','Sound effects volume',0,1,0.01)}${slider('environment','Environment volume',0,1,0.01)}${choice('muted','Mute all',[[true,'ON'],[false,'OFF']])}<p class="settings-note">Applies immediately to lobby, Survival, FrostLaunch and FrostHoops. Audio starts after a tap or key press and pauses while this tab is hidden.</p></section><section data-section="controls" hidden><h3>CONTROLS</h3>${slider('camera','Camera sensitivity',0.25,2,0.05)}${slider('aim','Aim sensitivity',0.25,2,0.05)}${slider('touch','Mobile touch sensitivity',0.25,2,0.05)}<p class="settings-note">Survival camera, equipment aim and vehicle reticle only. No vibration system is installed.</p></section><section data-section="gameplay" hidden><h3>GAMEPLAY</h3>${choice('hints','Interaction hints',[[true,'ON'],[false,'OFF']])}${choice('damage','Damage indicators',[[true,'ON'],[false,'OFF']])}${choice('healthNumbers','Health numbers',[[true,'ON'],[false,'OFF']])}<p class="settings-note">Visual preferences only. Health, damage and interactions are unchanged.</p></section><section data-section="account" hidden></section>${aboutSection}</div></div><footer class="settings-footer"><button data-reset>RESET SETTINGS</button><span>Preferences save automatically · No restart required</span><p class="journal-status" role="status" aria-live="polite"></p></footer></div></div></section>`;
  root.appendChild(host);
  const disposeAccount=mountAccountSlot(host.querySelector('[data-section="account"]'));
  const overlay = host.querySelector('.journal-overlay'), panel = host.querySelector('.journal-panel'),
    status = host.querySelector('.journal-status');
  let open = false, previousFocus = null;
  const inertStates=new Map();
  function category(id){for(const button of host.querySelectorAll('[data-category]'))button.setAttribute('aria-pressed',String(button.dataset.category===id));for(const section of host.querySelectorAll('[data-section]'))section.hidden=section.dataset.section!==id;host.querySelector('.journal-content').scrollTop=0;}
  function sync(){const p=preferences.get();for(const button of host.querySelectorAll('[data-pref]'))button.setAttribute('aria-pressed',String(String(p[button.dataset.pref])===String(JSON.parse(button.dataset.value))));for(const input of host.querySelectorAll('[data-slider]')){input.value=p[input.dataset.slider];input.nextElementSibling.textContent=`${Math.round(Number(input.value)*100)}%`;}}
  const unsubscribe=subscribeSettings(sync);category('graphics');sync();

  function setOpen(next) {
    if (next && !allowed()) return;
    if (next === open) return;
    open = next; overlay.hidden = !open;
    if(open){for(const node of root.children){if(node===host)continue;inertStates.set(node,node.inert);node.inert=true;}}
    else{for(const [node,value] of inertStates)node.inert=value;inertStates.clear();}
    if (open) { flush(); previousFocus = doc.activeElement; doc.exitPointerLock?.();sync();panel.focus(); }
    else previousFocus?.focus?.({ preventScroll: true });
    onOpen(open);
  }
  function click(e) {
    if (e.target.closest?.('[data-close]')) { setOpen(false); return; }
    const tab=e.target.closest?.('[data-category]');if(tab){category(tab.dataset.category);return;}
    const pref=e.target.closest?.('[data-pref]');if(pref){const key=pref.dataset.pref,value=JSON.parse(pref.dataset.value);const ok=key==='quality'?preferences.preset(value):preferences.set({[key]:value});status.textContent=ok?'Preferences saved locally.':'Applied for this session — browser storage unavailable.';return;}
    if(e.target.closest?.('[data-reset]')){if(globalThis.confirm('Reset preferences only? Player progress, LG, XP, ownership, achievements and saves will not change.')){const ok=preferences.reset();sync();status.textContent=ok?'Preferences reset. Player progress unchanged.':'Preferences reset for this session — storage unavailable. Player progress unchanged.';}return;}

  }
  function key(e) {
    if (!open || doc.querySelector?.('.frost-modal')) return;
    // Keep native button/range keyboard behavior, but never dispatch gameplay shortcuts.
    e.stopImmediatePropagation();
    if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    if (e.key === 'Tab') {
      const items = [...panel.querySelectorAll('button:not(:disabled), input[type="range"]')].filter(el=>!el.closest('[hidden]')), first = items[0], last = items.at(-1);
      if (e.shiftKey && (doc.activeElement === panel || doc.activeElement === first)) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first?.focus(); }
    }
  }
  const change=e=>{const key=e.target.dataset?.slider;if(!key)return;const ok=preferences.set({[key]:Number(e.target.value)});status.textContent=ok?'Preferences saved locally.':'Applied for this session — browser storage unavailable.';};
  host.addEventListener('input',change);
  host.addEventListener('click', click);
  doc.addEventListener('keydown', key, true);
  return {
    get open() { return open; },
    show() { setOpen(true); },
    close: () => setOpen(false),
    update() { if (open && !allowed()) setOpen(false); },
    dispose() { setOpen(false); disposeAccount();unsubscribe();host.removeEventListener('input',change);host.removeEventListener('click', click); doc.removeEventListener('keydown', key, true); host.remove(); },
  };
}
