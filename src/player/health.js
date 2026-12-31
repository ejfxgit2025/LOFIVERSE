// Centralized LOFIVERSE player health. One owner of the single current-HP
// value for the Survival world, plus the reusable damage/healing surface that
// Phase 2 combat builds on. Pure module: no THREE, no DOM, storage injected.
export const MAX_HEALTH=100;
export const HEALTH_BOX_RESTORE=25;
export const HEALTH_BOX_RESPAWN_MS=90*1000;
export const B01_REGEN_PER_SECOND=5;
export const RESPAWN_DELAY_MS=2600;
export const HEALTH_STORAGE_KEY='lofiverse.survival.health-boxes.v1';

// Clamped, event-notified HP pool. HP is fractional internally so gradual
// regeneration is smooth; readers round up for display.
export function createPlayerHealth({max=MAX_HEALTH,initial=null,now=()=>Date.now(),notify=()=>{}}={}){
  let current=Number.isFinite(initial)&&initial>0?Math.min(max,initial):max,dead=false;
  const emit=(type,detail={})=>notify(Object.freeze({type,...detail,current,max,dead,at:now()}));
  function heal(amount,reason='heal'){
    if(dead||!Number.isFinite(amount)||amount<=0)return 0;
    const before=current;
    current=Math.min(max,current+amount);
    if(current===before)return 0;
    emit('heal',{amount:current-before,reason});
    return current-before;
  }
  function damage(amount,reason='damage'){
    if(dead||!Number.isFinite(amount)||amount<=0)return 0;
    const before=current;
    current=Math.max(0,current-amount);
    emit('damage',{amount:before-current,reason});
    if(current===0){dead=true;emit('death',{});}
    return before-current;
  }
  return {
    setMax(value){if(!Number.isFinite(value)||value<MAX_HEALTH||value>130)return false;if(value===max)return true;max=value;current=Math.min(current,max);emit('maximum');return true;},
    max:()=>max,
    current:()=>current,
    display:()=>Math.ceil(current),
    isDead:()=>dead,
    isFull:()=>!dead&&current>=max,
    heal,damage,
    // Gradual regeneration: capped rate, never overshoots full health.
    regen(dt,rate=B01_REGEN_PER_SECOND){
      if(!Number.isFinite(dt)||dt<=0||!Number.isFinite(rate)||rate<=0)return 0;
      if(dead||current>=max)return 0;
      return heal(Math.min(rate,Math.max(0,max-current)/dt)*dt,'regen');
    },
    // Respawn at full health; nothing else (LG, XP, inventory) is touched here.
    reset(){
      current=max;dead=false;
      emit('respawn',{});
      return current;
    },
  };
}

// Device-local health box claims, shaped like the existing ammo store so the
// same lease pattern keeps a collected box unavailable across reloads and cell
// transitions. No cross-device sync and no profile coupling by design.
export function createHealthBoxStore({storage,now=()=>Date.now(),ids=[]}={}){
  let store=storage;
  if(store===undefined){try{store=globalThis.localStorage;}catch{store=null;}}
  const known=new Set(ids),claimed=new Map();
  try{
    const raw=store?.getItem?.(HEALTH_STORAGE_KEY);
    if(raw){
      const saved=JSON.parse(raw);
      if(saved?.version===1&&saved.claimed&&typeof saved.claimed==='object'){
        const t=now();
        for(const [id,until] of Object.entries(saved.claimed)){
          if(!known.has(id)||!Number.isFinite(until))continue;
          const capped=Math.min(until,t+HEALTH_BOX_RESPAWN_MS);
          if(capped>t)claimed.set(id,capped);
        }
      }
    }
  }catch{/* corrupt or blocked storage starts clean in memory */}
  function persist(){
    try{
      if(!store?.setItem)return;
      const times={};for(const [id,until] of claimed)times[id]=until;
      store.setItem(HEALTH_STORAGE_KEY,JSON.stringify({version:1,claimed:times}));
    }catch{/* storage optional */}
  }
  function available(id,t=now()){
    if(!known.has(id))return false;
    const until=claimed.get(id);
    if(until===undefined)return true;
    if(until>t)return false;
    claimed.delete(id);persist();return true;
  }
  return {
    saveState:()=>({version:1,claimed:Object.fromEntries(claimed)}),
    available,
    collect(id,t=now()){
      if(!available(id,t))return 0;
      claimed.set(id,t+HEALTH_BOX_RESPAWN_MS);
      persist();return HEALTH_BOX_RESTORE;
    },
    prune(t=now()){
      let changed=false;
      for(const [id,until] of claimed)if(until<=t){claimed.delete(id);changed=true;}
      if(changed)persist();return changed;
    },
    nextExpiry(){let next=Infinity;for(const until of claimed.values())if(until<next)next=until;return next;},
    expiryOf(id){const until=claimed.get(id);return until===undefined?Infinity:until;},
  };
}
