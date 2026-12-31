import {createAudioOwner} from './audio-mixer.js';
export function createArcadeAudio(){const owner=createAudioOwner('titan');return {fire(){owner.unlock();owner.play('titan',{priority:3});},impact(hard=true){owner.play('impact',{volume:hard?.7:.4});},dispose:()=>owner.dispose()};}
