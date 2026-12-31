import {createAudioOwner} from '../../effects/audio-mixer.js';
import {preferences} from '../../settings.js';
export function createHoopsAudio(){const owner=createAudioOwner('hoops');const api={unlock:()=>owner.unlock(),setMuted:muted=>preferences.set({muted:Boolean(muted)}),setVolume:sfx=>preferences.set({sfx}),get muted(){return preferences.get().muted;},get volume(){return preferences.get().sfx;},dispose:()=>owner.dispose()};
 for(const id of ['bounce','release','rim','board','swish','score','combo','tick','buzzer','complete','discover','confirm'])api[id]=(strength=1)=>owner.play(id,{volume:['bounce','rim','board'].includes(id)?Math.max(.15,Math.min(1,strength)):.7,priority:2,cooldown:.06});
 return api;
}
