import {createFrostAccount} from './account/frost-account.js';
import {configureFrostUi,protectFrostAccount,showFrostRankings} from './ui/frost-account-ui.js';
import './styles/frost-account.css';
import {audio} from './effects/audio-mixer.js';
import {mountAudioFeedback} from './effects/audio-feedback.js';
import './styles/main.css';
import './styles/orientation.css';
import './styles/welcome.css';
import './styles/guest-entry.css';
import './styles/lobby.css';
import './styles/lobby-header.css';
import './styles/lobby-controls.css';
import './styles/settings.css';
import './styles/armory.css';
import './styles/responsive.css';
import './styles/survival.css';
import './survival/player/frost-equipment.css';
import './survival/player/health.css';
import './survival/infection/infection.css';
import './survival/progression/progression.css';
import './survival/journal/journal.css';
import './survival/journal/dossier.css';
import {createJournalUi} from './survival/journal/journal-ui.js';
import {createLocalGuestStorage} from './survival/persistence/storage-adapter.js';
import { createSurvivalFlow } from './navigation/survival-flow.js';
import { mountResponsiveViewport } from './ui/viewport.js';
import { media } from './config.js';
import { ScreenNavigator, createFade, requestFullscreen } from './navigation/screens.js';
import { createIntroFlow } from './navigation/intro-flow.js';
import { mountLanding } from './ui/landing.js';
import { mountLobby } from './ui/lobby.js';
import {mountSurvivalProgression} from './ui/survival-progression.js';
import { mountLobbyHeader, readHeaderProfile } from './ui/lobby-header.js';
import { mountLobbyControls } from './ui/lobby-controls.js';
import { mountSurvivorStatus } from './ui/survivor-status.js';
import { createLobbySettingsUi } from './ui/lobby-settings.js';
import { mountOrientation } from './ui/orientation.js';
import { mountSnow } from './effects/snow.js';
import { mountWelcomePopup } from './ui/welcome.js';
import { mountGuestEntry } from './ui/guest-entry.js';
import { createGuestStore, GUEST_PROFILE_KEY } from './player/guest-profile.js';

const $ = selector => document.querySelector(selector);
const mobileOverride = import.meta.env.DEV && new URLSearchParams(location.search).has('__testMobile') ? true : undefined;
const viewport = mountResponsiveViewport({ root: $('#app'), mobileOverride });
const screens = new ScreenNavigator({
  landing: $('#landing'), trailer: $('#trailer'), 'main-menu': $('#main-menu'), 'survivor-base': $('#survivor-base'), survival: $('#survival'),
});
screens.show('landing');
mountAudioFeedback({doc:document,screen:()=>screens.current});
const snow = mountSnow($('#snow'));
const play = $('#play');
const skip = $('#skip');
const video = $('#trailer-video');
let lobbySettings=null;
let landing, guestEntry, lobby, survival, armoryMenu=null, armoryModule=null, armoryOpening=false;
const flow = createIntroFlow({
  video,
  source: media.trailer ? new URL(media.trailer, document.baseURI).href : null,
  navigate: name => screens.show(name),
  fade: createFade($('#fade')),
  fullscreen: () => requestFullscreen(document.documentElement),
  clickSound: () => {}, // Silent Phase 02A; no audio context is started.
  onLeaving() { play.disabled = true; play.blur(); snow.stop(); landing?.stop(); },
  onTrailer() { if (!orientation.isVisible()) skip.focus({ preventScroll: true }); },
  onComplete() { if (!orientation.isVisible()) $('#main-menu').focus({ preventScroll: true }); },
});
const orientation = mountOrientation({
  overlay: $('#orientation-overlay'), content: $('#screen-content'), viewport,
  onChange: blocked => {
    const paused = blocked || document.hidden;
    flow.setSuspended(paused); snow.setPaused(paused); landing?.setPaused(paused);
    lobby?.setPaused(paused || screens.current === 'survival' || armoryMenu?.isOpen===true || lobbySettings?.open===true); survival?.setPaused(paused);
  },
  // Preview-only device emulation for orientation QA; omitted from production.
  mobileOverride,
});
flow.setSuspended(orientation.isVisible() || document.hidden);
lobby = mountLobby({ root: $('#survivor-base'), scene: $('#lobby-scene'), viewport,
  video: $('#lobby-video'), fallback: $('#lobby-video-fallback') });
lobby.setPaused(orientation.isVisible() || document.hidden);
const lobbyHeader = mountLobbyHeader({ root: $('#lobby-header'),
  onAction: action => $('#survivor-base').dispatchEvent(new CustomEvent('lofiverse:header-action', { bubbles: true, detail: { action } })),
});
const survivalHud=mountSurvivalProgression($('#survival'));
// Survivor Status card reads the latest saved profile; no 3D world is loaded.
const survivorStatus=mountSurvivorStatus($('#survivor-status'));
function syncProgress(profile){lobbyHeader.update(profile);survivalHud.update(profile);survivorStatus.update(profile);}
const survivalMessages = {
  loading:'Preparing B-01 terrain…',
  ready:'B-01 snowy terrain test',
  error:'3D could not be initialized. Please return to Survivor Base.',
  'context-lost':'Graphics paused. Waiting for context restoration; you can still return to Base.',
};
function showSurvivalStatus(state) {
  $('#survival-status').textContent = survivalMessages[state] || '';
}
function currentGuestProfile() {
  try { return guestStore.load() || guestEntry.snapshot().profile; }
  catch { return guestEntry.snapshot().profile; }
}
survival = createSurvivalFlow({
  loadScene: () => import('./survival/scene.js'),
  getProfile: currentGuestProfile,
  isBlocked: () => orientation.isVisible() || document.hidden,
  setLobbyPaused: value => lobby.setPaused(value),
  showScreen(name) {
    screens.show(name);
    audio.setScene(name==='survival'?'survival':'lobby');
    $(name === 'survival' ? '#survival-back' : '#lobby-play').focus({ preventScroll:true });
  },
  onState(state) {
    $('#survival').dataset.phase = state;
    // The screen is only made visible once the first world frame exists.
    $('#survival').classList.toggle('is-live', state === 'ready');
    $('#survival-viewport').setAttribute('aria-busy',String(state === 'loading'));
    if (state === 'idle') return;
    showSurvivalStatus(state);
    syncProgress(currentGuestProfile());
  },
  onSceneStatus: showSurvivalStatus,
});
$('#survival-back').addEventListener('click',() => survival.leave());
function navigateToSurvivalMode() {
  if (screens.current !== 'survivor-base' || orientation.isVisible() || document.hidden || armoryMenu?.isOpen || armoryOpening) return;
  // Subtle, immediate acknowledgement on the pressed button. Survivor Base stays
  // visible until the 3D world has genuinely rendered its first frame.
  const button=$('#lobby-play');
  button?.setAttribute('aria-busy','true');
  button?.classList.add('is-loading');
  const clear=()=>{ button?.removeAttribute('aria-busy'); button?.classList.remove('is-loading'); };
  $('#survivor-base').dispatchEvent(new CustomEvent('lofiverse:play-mode', { bubbles: true, detail: { mode: 'survival' } }));
  audio.setScene('silent');
  void survival.enter().finally(()=>{clear();if(screens.current==='survivor-base')audio.setScene('lobby');});
}
const lobbyControls = mountLobbyControls({ root: $('#lobby-controls'),
  onSurvival: navigateToSurvivalMode,
  onAction: action => $('#survivor-base').dispatchEvent(new CustomEvent('lofiverse:lobby-action', { bubbles: true, detail: { action } })),
});
// Preview QA uses a separate key, never the player's normal saved profile.
const qaScope = import.meta.env.DEV ? new URLSearchParams(location.search).get('__testGuest') : null;
const profileKey=qaScope ? `${GUEST_PROFILE_KEY}.qa.${qaScope.slice(0,40)}` : GUEST_PROFILE_KEY;
const guestStore = createGuestStore({key:profileKey,getStorage:()=>createLocalGuestStorage()});
const frostAccount=createFrostAccount({store:guestStore,profileKey});
configureFrostUi({account:frostAccount,store:guestStore});
// Existing profile is the sole balance/claim owner. Synchronous pickup requests
// keep collection and removal in the same input turn, after the atomic save.
document.addEventListener('lofiverse:survivor-progress',event=>{
  if(!['begin','resume'].includes(event.detail?.action?.kind)&&screens.current!=='survival')return;
  try{event.detail.result=guestStore.survivorProgress(event.detail.action);}catch{event.detail.result=null;}
});
document.addEventListener('lofiverse:save-io',event=>{
  if(!['survival','survivor-base'].includes(screens.current))return;
  try{const d=event.detail;if(d.kind==='export')d.result=guestStore.exportSave();
    else if(d.kind==='import'){d.result=guestStore.importSave(d.raw);document.dispatchEvent(new CustomEvent('lofiverse:save-imported'));survival.leave();restoreProgress();}
  }catch(error){event.detail.error=error.message;}
});
// Lobby controls reuse the Phase 5 panel and profile, without starting terrain.
let lobbyJournal=null;
function openLobbyJournal(page){
  if(screens.current!=='survivor-base'||(page!=='achievements'&&orientation.isVisible())||document.hidden)return;
  try{
    if(!currentGuestProfile()?.survivorSave)guestStore.survivorProgress({kind:'resume',session:globalThis.crypto?.randomUUID?.()||`survivor-${Date.now()}`});
    lobbyJournal ||= createJournalUi({doc:document,root:$('#survivor-base'),viewportAchievements:true,
      progression:{get profile(){return currentGuestProfile();}},
      allowed:page=>screens.current==='survivor-base'&&(page==='achievements'||!orientation.isVisible())&&!document.hidden,
      flush:()=>true});
    lobbyJournal.show(page);
  }catch{ $('#lobby-controls-status').textContent='Journal unavailable — check local save storage.';$('#lobby-controls-status').hidden=false; }
}
async function openArmory(kind){
  if(screens.current!=='survivor-base'||orientation.isVisible()||document.hidden||armoryOpening)return;
  armoryOpening=true;
  try{
    armoryModule ||= import('./ui/armory-menu.js');const module=await armoryModule;
    if(screens.current!=='survivor-base'||orientation.isVisible()||document.hidden)return;
    lobbyJournal?.close();lobbySettings?.close();
    armoryMenu ||= module.createArmoryMenu({root:$('#survivor-base'),store:guestStore,
      allowed:()=>screens.current==='survivor-base'&&!orientation.isVisible()&&!document.hidden,
      onOpen:value=>lobby.setPaused(value||orientation.isVisible()||document.hidden)});
    await armoryMenu.show(kind);
  }catch(error){$('#lobby-controls-status').textContent=`Equipment menu unavailable: ${error.message}`;$('#lobby-controls-status').hidden=false;}
  finally{armoryOpening=false;}
}
document.addEventListener('lofiverse:lobby-action',event=>{
  if(event.detail?.action==='journal')openLobbyJournal('journal');
  if(event.detail?.action==='garage')void openArmory('vehicles');
  if(event.detail?.action==='weapons')void openArmory('weapons');
});
// Settings reuse the existing save-io handlers, validation and storage.
function openLobbySettings(){
  if(screens.current!=='survivor-base'||orientation.isVisible()||document.hidden)return;
  try{
    lobbySettings ||= createLobbySettingsUi({doc:document,root:$('#survivor-base'),
      allowed:()=>screens.current==='survivor-base'&&!orientation.isVisible()&&!document.hidden,
      flush:()=>true,onOpen:value=>lobby.setPaused(value||orientation.isVisible()||document.hidden)});
    lobbyJournal?.close();
    lobbySettings.show();
  }catch{ $('#lobby-controls-status').textContent='Settings unavailable — check local save storage.';$('#lobby-controls-status').hidden=false; }
}
document.addEventListener('lofiverse:save-imported',()=>lobbySettings?.close());
document.addEventListener('lofiverse:header-action',event=>{if(event.detail?.action==='trophies')showFrostRankings(()=>openLobbyJournal('achievements'));if(event.detail?.action==='settings')openLobbySettings();});
document.addEventListener('lofiverse:save-imported',()=>lobbyJournal?.close());
document.addEventListener('lofiverse:coin-state',event=>{
  try{event.detail.profile=guestStore.load();}catch{event.detail.profile=null;}
});
document.addEventListener('lofiverse:coin-collect',event=>{
  try{event.detail.result=guestStore.collectCoin(event.detail.box,event.detail.time,event.detail.canOccupy);}catch{event.detail.result=null;}
});
document.addEventListener('lofiverse:profile-changed',event=>{
  if(event.detail?.key===profileKey)syncProgress(event.detail.profile);
});
function restoreProgress(){
  syncProgress(currentGuestProfile());
  document.dispatchEvent(new CustomEvent('lofiverse:profile-restored'));
}
window.addEventListener('storage',event=>{if(event.key===profileKey||event.key===null)restoreProgress();});
window.addEventListener('focus',restoreProgress);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)restoreProgress();});
document.addEventListener('lofiverse:hoops-complete', event => {
  try {
    const reward = guestStore.awardHoops(event.detail);
    if (reward) {
      document.dispatchEvent(new CustomEvent('lofiverse:save-ack',{detail:{seconds:event.detail.seconds||0}}));
      const status = $('#hoops-results-detail');
      if (status) status.textContent += reward.xp ? ` · +${reward.xp} XP · +${reward.gold} LG` : (reward.profile?.survivorSave?(event.detail.baskets?' · REWARD COOLDOWN':' · NO BASKETS SCORED'):' · DAILY REWARD LIMIT');
    }
  } catch { /* Storage blocked/corrupt: never overwrite the profile. */ }
});
const welcome = mountWelcomePopup({
  root: $('#landing'), panel: $('#welcome-panel'), dim: $('#welcome-dim'),
  play, logo: $('.logo-wrap'), closeButton: $('#welcome-close'),
  onOpen: () => requestFullscreen(document.documentElement),
  onClose: () => guestEntry?.reset(),
  isBlocked: () => orientation.isVisible() || document.hidden,
});
guestEntry = mountGuestEntry({
  panel: $('#welcome-panel'), form: $('#guest-form'), input: $('#guest-nickname'), error: $('#guest-error'),
  guestButton: $('.welcome-primary'), backButton: $('#guest-back'), welcomeContent: $('.welcome-options'),
  footer: $('#welcome-footer'), description: $('#welcome-description'), store: guestStore,
  account:frostAccount,protect:protectFrostAccount,
  isBlocked: () => orientation.isVisible() || document.hidden,
  onContinue(profile) {
    syncProgress(profile);
    welcome.close(); screens.show('survivor-base');
    audio.unlock();audio.setScene('lobby');
    snow.stop(); landing.stop(); lobby.start();
    $('#survivor-base').focus({ preventScroll: true });
    // Garage/Weapons stay lightweight: world preparation begins only on PLAY.
  },
});
landing = mountLanding({ root: $('#landing'), button: play, onPlay: welcome.open, viewport });
landing.setPaused(orientation.isVisible() || document.hidden);
skip.addEventListener('click', flow.skip);
document.addEventListener('keydown', event => {
  if (orientation.isVisible() || event.defaultPrevented || document.querySelector('.frost-modal')) return;
  if (screens.current === 'survival') {
    if (event.key === 'Escape') { event.preventDefault(); survival.leave(); }
    return;
  }
  if (welcome.isOpen()) {
    if (event.key === 'Escape') { event.preventDefault(); welcome.close(); }
    return;
  }
  if (flow.snapshot().state === 'landing' && document.activeElement === play && ['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    welcome.open();
    return;
  }
  if (flow.snapshot().state === 'trailer' && ['Escape', 'Enter', ' ', 's', 'S'].includes(event.key)) {
    event.preventDefault(); flow.skip();
  }
});
// Visibility and orientation share one pause owner, so one cannot accidentally
// resume playback while the other still blocks it.
document.addEventListener('visibilitychange', () => {
  const paused = document.hidden || orientation.isVisible();
  flow.setSuspended(paused); snow.setPaused(paused); landing.setPaused(paused);
  lobby.setPaused(paused || screens.current === 'survival' || armoryMenu?.isOpen===true || lobbySettings?.open===true); survival.setPaused(paused);
});

// Development-only verification; reload preserves local guest data. No world content is initialized.
if (import.meta.env.DEV) {
  globalThis.__OHMYGAME_PLAYTEST__ = {
    reset: () => location.reload(),
    snapshot: () => ({ ...flow.snapshot(), state: ['survivor-base','survival'].includes(screens.current) ? screens.current : flow.snapshot().state, screen: screens.current,
      fullscreen: Boolean(document.fullscreenElement),
      focusedControl: document.activeElement?.id || null,
      viewport: { width: innerWidth, height: innerHeight }, responsiveViewport: viewport.snapshot(),
      device: document.documentElement.dataset.device,
      layout: document.documentElement.dataset.layout,
      orientationBlocked: orientation.isVisible(),
      deviceFamily: document.documentElement.dataset.deviceFamily,
      playBounds: play.getBoundingClientRect().toJSON(),
      videoReleased: !video.hasAttribute('src'),
      videoPaused: video.paused,
      worldInitialized: Boolean(survival.snapshot().scene?.worldLoaded),
      survival: { ...survival.snapshot(), resources:performance.getEntriesByType('resource')
        .map(entry => new URL(entry.name).pathname)
        .filter(path => /\/src\/(survival|engine)\/|\/three[._]|\.(glb|gltf)$/.test(path)) },
      artwork: 'layered-codex-scene',
      castVideo: landing?.snapshot(),
      welcomeOpen: welcome.isOpen(),
      guestEntry: guestEntry.snapshot(),
      lobby: {
        visible: !$('#survivor-base').hidden,
        loaded: $('#lobby-environment').complete && $('#lobby-environment').naturalWidth > 0,
        dimensions: [$('#lobby-environment').naturalWidth, $('#lobby-environment').naturalHeight],
        sceneBounds: $('#lobby-scene').getBoundingClientRect().toJSON(),
        layerChildren: ['vehicles', 'characters', 'effects', 'ui'].map(name => $(`#lobby-${name}`).childElementCount),
        controls: $('#survivor-base').querySelectorAll('button,input,a').length,
        header: { ...lobbyHeader.snapshot(), bounds: $('#lobby-header').getBoundingClientRect().toJSON(),
          hudBounds: $('.player-hud').getBoundingClientRect().toJSON(),
          nicknameText: $('#hud-nickname').textContent, levelText: $('#hud-level').textContent,
          xpText: $('#hud-xp').textContent, goldText: $('#hud-gold').textContent,
          fontLoaded: document.fonts.check('italic 700 16px "Lofi Header"'),
          fontFaces: [...document.fonts].filter(face => face.family.includes('Lofi Header')).map(face => ({ family: face.family, status: face.status })),
          buttons: ['trophies', 'settings'].map(name => ({ name, bounds: $(`#hud-${name}`).getBoundingClientRect().toJSON() })),
        },
        buttons: { ...lobbyControls.snapshot(),
          bounds: [...$('#lobby-controls').querySelectorAll('.base-button')].map(button => ({
            name: button.getAttribute('aria-label'), bounds: button.getBoundingClientRect().toJSON(),
          })),
        },
        animation: lobby.snapshot(),
        foregroundBounds: $('#lobby-foreground').getBoundingClientRect().toJSON(),
        backgroundBounds: $('#lobby-environment').getBoundingClientRect().toJSON(),
      },
      welcomeBounds: $('#welcome-panel').getBoundingClientRect().toJSON(),
      logoBounds: $('.game-logo').getBoundingClientRect().toJSON(),
      parallax: { x: $('#landing').style.getPropertyValue('--look-x'), y: $('#landing').style.getPropertyValue('--look-y') },
      images: [...$('#landing').querySelectorAll('img')].map(image => ({ file: image.getAttribute('src'), loaded: image.complete && image.naturalWidth > 0 })),
      overflow: document.documentElement.scrollWidth > innerWidth,
    }),
  };
  // Compact, read-only environment QA diagnostics; no production behavior.
  if(new URLSearchParams(location.search).has('__worldQA')) {
    globalThis.__OHMYGAME_PLAYTEST__.snapshot=()=>({screen:screens.current,
      profile:lobbyHeader.snapshot(),survival:survival.snapshot(),
      responsive:viewport.snapshot(),overflow:document.documentElement.scrollWidth>innerWidth,
      glbRequests:performance.getEntriesByType('resource').filter(e=>e.name.endsWith('.glb')).length});
  }
}
