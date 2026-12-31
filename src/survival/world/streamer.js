import { nearbyCells, distanceToCell, cellAt, WORLD } from './config.js';

// This cap is reserved for terrain/roads and collision preparation. Scenery
// belongs to attached chunks but never occupies a movement-critical job slot.
// Cancelled physical jobs continue to count until their promises settle.
export function createChunkStreamer({available,create,attach,dispose,onChange=()=>{},now=()=>performance.now(),priority=()=>0,mobile=false}){
 const loaded=new Map(),pending=new Map(),failures=new Map(),pinned=new Map(),warmRequests=new Map(),blocked=new Map();
 let residentValues=null;
 let queue=[],closed=false,focus={x:0,z:0},motion={x:0,z:0},config,created=0,unloaded=0,lastError=null,inFlight=0,latencyMs=2000;
 let approach=new Set(),local=new Set(),lastMoving={x:0,z:0},lastMovingAt=-Infinity,prediction={x:0,z:0};
 const limit=()=>Math.min(2,config?.maxPending||1);
 // Protect the local footprint (including the other side of cell boundaries)
 // before distant look-ahead. A long prediction must not evict scenery beside
 // the player or exclude the next corner from the same fixed chunk budget.
 const score=c=>Math.hypot(c.centerX-focus.x,c.centerZ-focus.z)+priority(c)+(blocked.has(c.key)?-50000:local.has(c.key)?-4000:approach.has(c.key)?-2000:0)+(pinned.has(c.key)?-500:0);
 function remove(key){const entry=loaded.get(key);if(entry){loaded.delete(key);residentValues=null;try{dispose(entry.value);}finally{entry.controller.abort();}unloaded++;}pending.get(key)?.controller.abort();pending.delete(key);}
 function update(position,settings,velocity=motion){
  if(closed)return;focus={x:position.x,z:position.z};config=settings;
  motion={x:Number.isFinite(velocity.x)?velocity.x:0,z:Number.isFinite(velocity.z)?velocity.z:0};
  const time=now(),actualSpeed=Math.hypot(motion.x,motion.z),cells=new Map();approach=new Set();local=new Set();
  for(const [key,request]of blocked)if(request.until<=time)blocked.delete(key);
  if(actualSpeed>1){
   // A real turn/reverse immediately replaces the old prediction. Obsolete
   // blocked requests outside the local area must not bias the new direction.
   if(lastMoving.x*motion.x+lastMoving.z*motion.z<0)for(const [key,request]of blocked)if(distanceToCell(focus,request.cell)>48)blocked.delete(key);
   lastMoving={...motion};lastMovingAt=time;
  }
  // A streaming stop zeroes the vehicle's velocity, not its intended route.
  // Retain the last signed corridor briefly, or while a blocked footprint is
  // actively requesting terrain, without expanding the resident chunk budget.
  prediction=actualSpeed>1?motion:(time-lastMovingAt<=6000||blocked.size?lastMoving:motion);
  const speed=Math.hypot(prediction.x,prediction.z);
  for(const {cell}of blocked.values())if(available(cell))cells.set(cell.key,cell);
  const home=cellAt(focus.x,focus.z);
  // Reserve the current cell and its immediate neighbors, including corners.
  // Directional prediction consumes the remaining slots, not these safety cells.
  for(const c of nearbyCells(focus,WORLD.chunkSize*2))if(home&&Math.abs(c.x-home.x)<=1&&Math.abs(c.z-home.z)<=1&&available(c)){local.add(c.key);cells.set(c.key,c);}
  // Cover the swept footprint, not a displaced circle. Actual signed velocity
  // handles reverse and lateral travel; retain the current neighborhood too.
  // Cached nearby jobs must not collapse the horizon just before a turn
  // exposes uncached terrain. Keep five seconds of acceleration/reverse cover.
  const seconds=Math.min(12,Math.max(5,latencyMs/1000*2+1));
  const lead=speed>1?Math.min(WORLD.chunkSize*3,speed*seconds+WORLD.chunkSize*.5):0;
  for(let d=0;d<=lead;d+=WORLD.chunkSize/2){
   const p={x:focus.x+(speed?prediction.x/speed*d:0),z:focus.z+(speed?prediction.z/speed*d:0)};
   for(const c of nearbyCells(p,48))if(available(c)){cells.set(c.key,c);approach.add(c.key);}
  }
  for(const c of nearbyCells(focus,config.loadRadius))if(available(c))cells.set(c.key,c);
  const candidates=[...cells.values()].sort((a,b)=>score(a)-score(b)).slice(0,config.maxChunks);
  const desired=new Set(candidates.map(c=>c.key));
  for(const [key,until]of pinned)if(until<=time){pinned.delete(key);warmRequests.delete(key);}
  for(const [key,entry]of loaded){
   if(desired.has(key))entry.lastWanted=time;
   if(!pinned.has(key)&&!desired.has(key)&&time-entry.lastWanted>6000&&distanceToCell(focus,entry.cell)>config.unloadRadius)remove(key);
  }
  // A turn must not continually abort nearly finished nearby terrain jobs.
  for(const [key,entry]of pending)if(!pinned.has(key)&&!desired.has(key)&&distanceToCell(focus,entry.cell)>config.unloadRadius){entry.controller.abort();pending.delete(key);}
  const extras=[...loaded.values()].filter(e=>!desired.has(e.cell.key)&&!pinned.has(e.cell.key)).sort((a,b)=>a.lastWanted-b.lastWanted||distanceToCell(focus,b.cell)-distanceToCell(focus,a.cell));
  let excess=loaded.size+pending.size+[...desired].filter(key=>!loaded.has(key)&&!pending.has(key)).length-config.maxChunks-pinned.size;
  // Recently traversed chunks get spare slots, but never an unbounded budget.
  for(const entry of extras)if(excess-->0)remove(entry.cell.key);
  for(const [key,failure]of failures)if(!desired.has(key)&&distanceToCell(focus,failure.cell)>config.unloadRadius)failures.delete(key);
  const unique=new Map([...warmRequests.values(),...candidates].map(c=>[c.key,c]));
  queue=[...unique.values()].filter(c=>!loaded.has(c.key)&&!pending.has(c.key)&&(!failures.has(c.key)||failures.get(c.key).until<=time)).sort((a,b)=>score(a)-score(b));
 }
 function startCell(c){
  const entry={cell:c,controller:new AbortController(),started:now()};pending.set(c.key,entry);inFlight++;
  Promise.resolve().then(()=>{if(entry.controller.signal.aborted)throw Error('Chunk cancelled');return create(c,entry.controller.signal);}).then(value=>{
   if(closed||entry.controller.signal.aborted||pending.get(c.key)!==entry){dispose(value);return;}
   try{attach(value,c);}catch(error){dispose(value);throw error;}
   // Only A/B latency drives prediction; slow decorative downloads cannot
   // stretch the horizon or fill the movement-critical concurrency slots.
   latencyMs=Math.min(10000,Math.max(250,latencyMs*.75+(now()-entry.started)*.25));
   pending.delete(c.key);failures.delete(c.key);warmRequests.delete(c.key);
   loaded.set(c.key,{cell:c,value,controller:entry.controller,lastWanted:now()});residentValues=null;created++;onChange();
  }).catch(error=>{
   if(closed||pending.get(c.key)!==entry)return;
   pending.delete(c.key);lastError=String(error.message||error);failures.set(c.key,{cell:c,error:lastError,until:now()+5000});onChange();
  }).finally(()=>{inFlight--;if(!closed)onChange();});
 }
 function pump(){
  if(closed||!config)return;
  if([...failures.values()].some(f=>f.until<=now()))update(focus,config);
  let budget=config.buildPerFrame;
  while(budget-->0&&queue.length&&inFlight<limit()&&loaded.size+pending.size<config.maxChunks+pinned.size){const c=queue.shift();if(!loaded.has(c.key)&&!pending.has(c.key))startCell(c);}
 }
 function warm(position,settings,budget=4){
  if(closed||!settings)return 0;config=settings;
  const candidates=nearbyCells(position,settings.loadRadius).filter(available).slice(0,Math.max(1,budget));let queued=0;
  for(const c of candidates){pinned.set(c.key,now()+20000);if(loaded.has(c.key)||pending.has(c.key))continue;if(failures.get(c.key)?.until>now())continue;warmRequests.set(c.key,c);queued++;}
  update(focus,settings);onChange();return queued;
 }
 function requireFootprint(position,radius=0,settings=config){
  if(closed||!settings||!Number.isFinite(position.x)||!Number.isFinite(position.z))return;
  const r=Math.max(0,radius||0),until=now()+6000;let added=false;
  // Include the entire square swept footprint, not only its center cell. These
  // requests participate before the cap and are protected from cancellation.
  for(const c of nearbyCells(position,r*Math.SQRT2))if(c.maxX>=position.x-r&&c.minX<=position.x+r&&c.maxZ>=position.z-r&&c.minZ<=position.z+r&&available(c)){
   const existing=blocked.get(c.key);
   if(existing)existing.until=until;else{blocked.set(c.key,{cell:c,until});added=true;}
  }
  // Vehicle collision probes may ask repeatedly in one frame. Refresh their
  // lifetime, but rebuild the queue only when the required cell set changes.
  if(added||!config){update(focus,settings,motion);onChange();}
 }
 function releaseFootprint(position,radius=0){
  if(closed||!Number.isFinite(position?.x)||!Number.isFinite(position?.z))return;
  const r=Math.max(0,radius||0);
  for(const c of nearbyCells(position,r*Math.SQRT2))if(c.maxX>=position.x-r&&c.minX<=position.x+r&&c.maxZ>=position.z-r&&c.minZ<=position.z+r)blocked.delete(c.key);
 }
 function unpin(){pinned.clear();warmRequests.clear();if(config)update(focus,config);}
 function inspect(key){
  const live=loaded.get(key),job=pending.get(key),failure=failures.get(key);
  return {key,state:live?'ready':job?'preparing':failure?'failed':queue.some(c=>c.key===key)?'queued':'not-requested',
   terrainReady:Boolean(live),collisionReady:Boolean(live),elapsedMs:job?Math.round(now()-job.started):0,error:failure?.error||null};
 }
 return {update,pump,warm,unpin,inspect,requireFootprint,releaseFootprint,isUpcoming:key=>approach.has(key),isUrgent:key=>blocked.has(key),isReady:key=>loaded.has(key),
  hasQueued:()=>queue.length>0&&inFlight<limit()&&loaded.size+pending.size<(config?.maxChunks||0)+pinned.size,
  // Runtime treats resident lists as read-only. Desktop keeps its original copy.
  values:()=>mobile?(residentValues??=Array.from(loaded.values(),entry=>entry.value)):[...loaded.values()].map(entry=>entry.value),
  pendingJobs:()=>queue.length+pending.size,
  snapshot:()=>({loaded:loaded.size,pending:pending.size,inFlight,queued:queue.length,created,unloaded,keys:[...loaded.keys()].sort(),lastError,failures:[...failures].map(([key,f])=>({key,error:f.error})),maxChunks:config?.maxChunks||0,concurrency:limit(),warmQueued:warmRequests.size,preparationMs:Math.round(latencyMs),focus:{...focus},velocity:{...motion},prediction:{...prediction},protectedKeys:[...new Set([...local,...blocked.keys()])],blockedKeys:[...blocked.keys()],approachKeys:[...approach]}),
  dispose(){if(closed)return;closed=true;queue=[];pending.forEach(e=>e.controller.abort());pending.clear();failures.clear();pinned.clear();warmRequests.clear();blocked.clear();for(const key of [...loaded.keys()])remove(key);},
 };
}
