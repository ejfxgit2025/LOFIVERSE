import {createAudioOwner} from '../../effects/audio-mixer.js';
import {preferences} from '../../settings.js';
// Compatibility facade: existing FrostLaunch transitions remain the sole loop owner.
export function createFrostAudio(){
 const owner=createAudioOwner('frostlaunch'),handles={};
 const once=id=>()=>owner.play(id,{volume:.65,priority:2});
 const start=(key,id,volume)=>()=>{handles[key]=owner.loop(id,key,{volume});};
 const stop=key=>()=>{handles[key]?.stop();handles[key]=null;};
 return {unlock:()=>owner.unlock(),discover:once('discover'),select:once('select'),deploy:once('deploy'),launch:once('launch'),land:once('land'),retract:once('retract'),
 startIdle:start('idle','idle',.25),stopIdle:stop('idle'),startCharge:start('charge','charge',.65),stopCharge:stop('charge'),startGlide:start('glide','glide',.6),stopGlide:stop('glide'),
 stopAllLoops(){for(const key of Object.keys(handles))stop(key)();},
 setMuted:muted=>preferences.set({muted:Boolean(muted)}),setVolume:sfx=>preferences.set({sfx}),get muted(){return preferences.get().muted;},get volume(){return preferences.get().sfx;},
 dispose(){owner.dispose();for(const key of Object.keys(handles))handles[key]=null;}};
}
