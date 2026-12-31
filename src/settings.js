// Preferences have their own key and never share the player/save storage path.
import {isMobileDevice} from './ui/orientation.js';
export const SETTINGS_KEY = 'lofiverse.preferences.v1';
export const PRESETS = Object.freeze({low:{renderScale:0.8,fps:30},medium:{renderScale:1,fps:30},high:{renderScale:1,fps:60}});
// MEDIUM is the baseline on both platforms; explicit saved choices win.
export const DEFAULTS = Object.freeze({quality:'medium',renderScale:1,fps:30,master:1,music:.65,sfx:1,environment:.7,muted:false,camera:1,aim:1,touch:1,hints:true,damage:true,healthNumbers:true,mobileDensity:2,mobilePerf:false});
export function deviceDefaults(mobile=false){return {quality:'medium',renderScale:1,fps:30};}
export function normalizePreferences(raw={},mobile=false) {
  const value={...DEFAULTS,...deviceDefaults(mobile)};
  if(!raw||typeof raw!=='object')return value;
  if(Object.hasOwn(PRESETS,raw.quality))value.quality=raw.quality;
  // Only explicitly marked automatic choices can be migrated; unmarked values
  // could be manual and are preserved. Only marked automatic entries move
  // to the current MEDIUM default; existing manual LOW remains LOW.
  const automatic=raw.qualitySource==='auto';
  if(automatic)Object.assign(value,PRESETS.medium,{quality:'medium'});
  const preset=PRESETS[value.quality];
  value.renderScale=!automatic&&[0.8,0.9,1].includes(raw.renderScale)?raw.renderScale:preset.renderScale;
  value.fps=!automatic&&[30,60].includes(raw.fps)?raw.fps:preset.fps;
  for(const key of ['master','music','sfx','environment','camera','aim','touch'])if(Number.isFinite(raw[key])){const audio=['master','music','sfx','environment'].includes(key);value[key]=Math.max(audio?0:0.25,Math.min(audio?1:2,raw[key]));}
  for(const key of ['muted','hints','damage','healthNumbers'])if(typeof raw[key]==='boolean')value[key]=raw[key];
  if([1.5,1.75,2].includes(raw.mobileDensity))value.mobileDensity=raw.mobileDensity;
  if(typeof raw.mobilePerf==='boolean')value.mobilePerf=raw.mobilePerf;
  return value;
}
export function createPreferences(storage,{mobile=false}={}) {
  const listeners=new Set();
  let current=normalizePreferences(null,mobile),saved=true;
  try { const raw=JSON.parse(storage?.getItem(SETTINGS_KEY)||'null');current=normalizePreferences(raw,mobile);
    // Fold the former shared FrostLaunch/FrostHoops preference into this owner
    // only when the corresponding new preference has never been saved.
    let migrated=false;try{const legacy=JSON.parse(storage?.getItem('lofiverse.settings.audio')||'null');
      if(typeof raw?.muted!=='boolean'&&typeof legacy?.muted==='boolean'){current.muted=legacy.muted;migrated=true;}
      if(!Number.isFinite(raw?.sfx)&&Number.isFinite(legacy?.volume)){current.sfx=Math.max(0,Math.min(1,legacy.volume));migrated=true;}
    }catch{/* legacy preferences are optional */}
    if(raw?.qualitySource==='auto'||migrated)persist(); } catch { saved=false; }
  function persist(){try{if(!storage)throw Error('Storage unavailable');storage.setItem(SETTINGS_KEY,JSON.stringify({...current,qualitySource:'manual'}));saved=true;}catch{saved=false;}return saved;}
  return {subscribe(listener){listeners.add(listener);return()=>listeners.delete(listener);},get:()=>({...current}),get saved(){return saved;},set(patch){current=normalizePreferences({...current,...patch},mobile);persist();for(const listener of listeners)listener({...current});return saved;},preset(quality){return this.set({quality,...PRESETS[quality]});},reset(){current=normalizePreferences(null,mobile);persist();for(const listener of listeners)listener({...current});return saved;}};
}
let storage;try{storage=globalThis.localStorage;}catch{/* preferences stay in memory */}
function detectMobile(){try{return isMobileDevice(globalThis.navigator);}catch{return false;}}
export const preferences=createPreferences(storage,{mobile:detectMobile()});
export function subscribeSettings(listener){return preferences.subscribe(listener);}
export function sfxVolume(){const p=preferences.get();return p.muted?0:p.master*p.sfx;}
export function applyPreferenceAttributes(doc=globalThis.document){if(!doc?.documentElement)return;const p=preferences.get();for(const key of ['hints','damage','healthNumbers'])doc.documentElement.dataset[key]=String(p[key]);}
applyPreferenceAttributes();subscribeSettings(()=>applyPreferenceAttributes());
export function renderPixelRatio(dpr,scale,{mobile=false,densityCap=2}={}){const cap=mobile&&[1.5,1.75,2].includes(densityCap)?densityCap:2;return Math.min(Math.max(Number(dpr)||1,1),cap)*Math.max(0.8,Math.min(1,scale));}
