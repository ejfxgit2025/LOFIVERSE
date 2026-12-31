import {audio} from './audio-mixer.js';
export function playClick(){audio.unlock();audio.play('click',{scope:'ui',volume:.45});}
