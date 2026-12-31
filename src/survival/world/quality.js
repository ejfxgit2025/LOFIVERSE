import {preferences} from '../../settings.js';
export const QUALITY = Object.freeze({
  low:Object.freeze({ name:'low',pixelRatio:2,loadRadius:150,unloadRadius:220,maxChunks:18,maxPending:3,buildPerFrame:2,lodDistance:105,fogNear:180,fogFar:1000,propDistance:90 }),
  medium:Object.freeze({ name:'medium',pixelRatio:2,loadRadius:210,unloadRadius:290,maxChunks:24,maxPending:3,buildPerFrame:2,lodDistance:145,fogNear:250,fogFar:1500,propDistance:120 }),
  high:Object.freeze({ name:'high',pixelRatio:2,loadRadius:260,unloadRadius:350,maxChunks:32,maxPending:2,buildPerFrame:2,lodDistance:180,fogNear:360,fogFar:2200,propDistance:160 }),
});
const levels=['low','medium','high'];
export function createAdaptiveQuality(mobile=false,store=preferences) {
  let level=store.get().quality,average=0,revision=0,samples=0;
  function sync(){const next=store.get().quality;if(next!==level){level=next;revision++;}}
  return {
    get settings(){sync();const base=QUALITY[level];return average>36?{...base,buildPerFrame:1}:base;},
    get revision(){sync();return revision;},
    sample(ms){if(ms<4||ms>100)return;samples++;average=average?average*.95+ms*.05:ms;},
    cycle(){sync();store.preset(levels[(levels.indexOf(level)+1)%levels.length]);sync();},
    snapshot(){sync();return {mode:level,level,averageMs:Math.round(average*10)/10,samples,buildPerFrame:average>36?1:QUALITY[level].buildPerFrame};},
  };
}
