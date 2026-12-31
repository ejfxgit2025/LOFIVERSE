import {enemySafeAt} from './enemy-config.js';
// Bridges attack intents into the existing HP owner; never owns another HP
// pool. Poison is a short, non-stacking combat effect, not infection/progress.
export function createEnemyCombat({health,position,allowed=()=>true,safeAt=enemySafeAt}={}){
  const strikes=new Map();let poison=null,grace=0;
  const ready=()=>{
    const p=position();
    return p&&!safeAt(p.x,p.z,1)&&allowed()&&!health.isDead()&&grace<=0;
  };
  function clear({immunity=0}={}){poison=null;grace=Math.max(0,immunity);}
  return {
    strike(event){
      if(event.kind!=='attack'||event.target!=='lofi'||!Number.isSafeInteger(event.strike)||event.strike<1)return 0;
      const previous=strikes.get(event.id)||0;
      if(event.strike<=previous)return 0;
      strikes.set(event.id,event.strike); // rejected/paused strikes never replay
      if(!ready())return 0;
      const applied=health.damage(event.amount,`enemy:${event.type}`);
      if(applied>0&&!health.isDead()&&event.poison){
        const p=event.poison;
        if(p.damage>0&&p.ticks>0&&p.interval>0)poison={damage:p.damage,left:p.ticks,interval:p.interval,next:p.interval};
      }
      return applied;
    },
    update(dt=0){
      const step=Math.min(.1,Math.max(0,dt||0));grace=Math.max(0,grace-step);
      if(!ready()){poison=null;return;}
      if(!poison)return;
      poison.next-=step;
      if(poison.next<=1e-8){
        const effect=poison;effect.next+=effect.interval;effect.left--;
        health.damage(effect.damage,'enemy:poison');
        if(effect.left<=0||health.isDead())poison=null;
      }
    },
    clear,
    forget:id=>strikes.delete(id),
    snapshot:()=>({poison:poison?{ticks:poison.left,damage:poison.damage}:null,immunity:grace}),
  };
}
