import {audio} from '../../effects/audio-mixer.js';
import {ENGINE_PITCH,ENEMY_PITCH} from '../../effects/audio-library.js';
import {destinationAt} from '../world/layout.js';
import {createRecordedSurvivalAudio} from './recorded-survival-audio.js';
// Read-only presentation adapter. No writes to simulation, player, physics or saves.
export function createSurvivalAudio({doc=globalThis.document,recordings=createRecordedSurvivalAudio()}={}){
 let elapsed=0,clock=0,lastPosition=null,grounded=null,stride=0,breath=0,vehicle=null,dead=false;
 const handles=new Map(),enemySteps=new Map();
 const play=(id,options={})=>audio.play(id,{scope:'survival/presentation',...options});
 function loop(key,id,level,options={}){let h=handles.get(key);if(h&&h.id!==id){h.stop(.4);handles.delete(key);h=null;}if(level<.002){h?.stop(.4);handles.delete(key);return;}
  if(!h||h.stopped){h=audio.loop(id,{scope:'survival/presentation',key:`survival/${key}`,volume:level,...options});if(h)handles.set(key,h);}else h.set(level,options.pitch||1);
 }
 function pause(){recordings.pauseEnemies();for(const h of handles.values())h.stop(.2);handles.clear();lastPosition=null;grounded=null;stride=0;vehicle=null;enemySteps.clear();}
 function quiet(){pause();recordings.quiet();}
 function health(event){const e=event.detail;if(e?.type==='death'){dead=true;quiet();play('death',{priority:4});}
  else if(e?.type==='respawn'){dead=false;quiet();play('confirm',{priority:3});}
  else if(e?.type==='damage')play('damage',{priority:4,cooldown:.18});
  else if(e?.type==='heal')play('heal',{volume:e.reason==='regen'?.3:.8,cooldown:e.reason==='regen'?6:.3,priority:2});
 }
 function enemy(event){const e=event.detail;if(!e||dead)return;recordings.event(e);
  // Keep short impact feedback; full recordings are NOT replayed on hurt/death.
  if(e.kind==='hit')play(`enemy-${e.type}-hit`,{position:e.position,listener:lastPosition,volume:.65,range:35,priority:2,cooldown:.15});
 }
 const visibility=()=>{if(doc?.hidden)recordings.pauseEnemies();};
 doc?.addEventListener?.('lofiverse:health',health);doc?.addEventListener?.('lofiverse:enemy',enemy);doc?.addEventListener?.('visibilitychange',visibility);
 return {quiet,pause,notify(){if(!dead)play('notification',{volume:.5,cooldown:3,priority:2});},update(dt,{player,vehicles,enemies,heading=null,weather=null,allowed=true,enemiesAllowed=true}={}){
  try{if(!player||dead){quiet();return;}if(doc?.hidden||!allowed){pause();return;}elapsed+=Math.max(0,dt);if(elapsed<.1)return;const step=Math.min(.25,elapsed);elapsed=0;clock+=step;
   weather=typeof weather==='function'?weather():weather;
   const p=player.position,s=player.state,panHeading=typeof heading==='function'?heading():heading??player.heading;
   const travel=lastPosition?Math.hypot(p.x-lastPosition.x,p.z-lastPosition.z):0;
   const occupied=vehicles?.occupied?.body,kind=occupied?.type?.id||null;
   if(kind!==vehicle){if(vehicle)play('shutdown',{volume:.7});if(kind)play('start',{pitch:(ENGINE_PITCH[kind]||60)/60,priority:2});vehicle=kind;}
   const speed=Math.abs(occupied?.state?.speed||0),rate=(ENGINE_PITCH[kind]||60)/60;
   loop('engine',`engine-${kind}`,kind?.6:0,{pitch:rate*(.65+Math.min(2,speed/17)),priority:3});
   loop('travel','travel',kind?Math.min(.35,speed/90):0,{pitch:.8+speed/60});
   if(!kind&&!player.scripted){
    if(grounded===true&&!s.grounded)play('jump',{volume:.7});
    if(grounded===false&&s.grounded)play('land',{volume:.7});
    if(s.grounded&&travel>.015&&travel<5){stride+=travel;const distance=s.speed>5?1.55:s.crouching?.85:1.2;if(stride>=distance){stride%=distance;play('step',{volume:s.crouching?.35:s.speed>5?1:.65,pitch:s.speed>5?1.1:1,cooldown:.15});}}
    grounded=s.grounded;breath+=step;if(s.speed>4&&breath>2.4){breath=0;play('breath',{volume:1});}
   }else{grounded=null;stride=0;}
   lastPosition={x:p.x,y:p.y,z:p.z};
   const states=enemies?.snapshot?.().enemies||[];
   recordings.update(step,{enemies:states,listener:p,heading:panHeading,region:destinationAt(p.x,p.z)?.id||'wild',enemiesAllowed});
   const near=states.filter(e=>enemiesAllowed&&e.active&&e.loaded&&!e.removed&&e.state!=='death'&&Math.hypot(e.position.x-p.x,e.position.z-p.z)<55).sort((a,b)=>Math.hypot(a.position.x-p.x,a.position.z-p.z)-Math.hypot(b.position.x-p.x,b.position.z-p.z)).slice(0,3);
   const present=new Set();for(const e of near){present.add(e.id);const prior=enemySteps.get(e.id),pos=e.position;
    if(prior&&Math.hypot(pos.x-prior.x,pos.z-prior.z)>.05&&clock-prior.at>(e.type==='wolf'?.32:.65)){play(`enemy-${e.type}-step`,{position:pos,listener:p,heading:player.heading,volume:.5,range:25,cooldown:.18,pitch:(ENEMY_PITCH[e.type]||100)/130});enemySteps.set(e.id,{...pos,at:clock});}
    else if(!prior)enemySteps.set(e.id,{...pos,at:clock});
   }for(const id of enemySteps.keys())if(!present.has(id))enemySteps.delete(id);
  }catch{/* Audio must never interrupt a world update. */}
 },dispose(){quiet();recordings.dispose();audio.stopScope('survival/presentation',.1);doc?.removeEventListener?.('lofiverse:health',health);doc?.removeEventListener?.('lofiverse:enemy',enemy);doc?.removeEventListener?.('visibilitychange',visibility);}};
}
