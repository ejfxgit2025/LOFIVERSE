import {survivalAssets} from '../asset-cache.js';
import {surfaceHeightAt} from '../world/terrain.js';
import {overlapsSolid,CONTACT_MARGIN} from '../world/collision.js';
import {ENEMY_TYPES,ENEMY_REGIONS,ENEMY_SPAWNS,ENEMY_PROJECTILE_DAMAGE,enemyRegionContains,enemySafeAt} from './enemy-config.js';
import {createEnemyState,stepEnemy,damageEnemy,segmentShape,transitionEnemy} from './enemy-engine.js';
import {createEnemyAnimation} from './enemy-animation.js';
import {INFECTION_REGIONS} from '../infection/infection-config.js';
import {encounterCandidates} from '../infection/encounter-candidates.js';
import {WORLD as ENEMY_WORLD} from '../world/config.js';
// Full-map scan: a ~1 s sweep across the world, dots cleared ~3 s after the
// chart opens. At most four dots per area, three areas at most.
const SCAN_DURATION_MS=1000,MAP_SCAN_LIFE_MS=3000,SCAN_MAX_PER_AREA=4;
// One gameplay-owned adapter, using existing streamed collision/readiness and
// leased cache. Chunks never own enemy templates or session encounter state.
export function createEnemySystem({THREE,scene,world,player,assets=survivalAssets,mobile=false,
  types=ENEMY_TYPES,regions=ENEMY_REGIONS,spawns=ENEMY_SPAWNS,onEvent=()=>{},targetDead=null,
  // Optional session director; combat/animation stay here, no rewards or saves.
  encounterAllowed=()=>true,infection=null,initialState=null,legacyClaims=null,now=()=>performance.now()/1000}={}){
  const records=new Map();let disposed=false,busy=false,clock=0,maintenance=0,sequence=0;
  const generations=new Map(),retryAt=new Map();
  const ground=(x,z)=>surfaceHeightAt(x,z,mobile?16:32);
  const geometry=new THREE.TorusGeometry(.53,.025,5,24);
  const materials={detection:new THREE.MeshBasicMaterial({color:0xffd783}),attack:new THREE.MeshBasicMaterial({color:0xff6f68}),hit:new THREE.MeshBasicMaterial({color:0xc4f8ff}),death:new THREE.MeshBasicMaterial({color:0x64798b})};
  const W=()=>typeof world==='function'?world():world;
  const P=()=>typeof player==='function'?player():player;
  const isTargetDead=()=>targetDead?targetDead():P()?.state?.dead===true;
  const alive=id=>[...records.values()].filter(r=>(!id||r.state.region===id)&&r.state.state!=='death'&&!r.state.removed);
  const emit=event=>{
    const r=records.get(event.id);
    if(r&&event.kind==='state'&&event.state==='detection')r.detectedUntil=now()+(infection?.config.markerSeconds??3);
    if(r&&event.kind==='death'&&!r.deathProcessed){
      r.deathProcessed=true;r.detectedUntil=0;r.defeatedAt=infection?.now()??clock;
      infection?.defeat(r.state.region,alive(r.state.region).length,r.state.type);
    }
    onEvent(Object.freeze({...event,...(r?{position:{x:r.state.x,y:r.state.y,z:r.state.z},active:r.state.active,loaded:!!r.instance}:{})}));
  };
  for(const spawn of spawns){
    if(records.has(spawn.id))throw Error(`Duplicate enemy spawn: ${spawn.id}`);
    const config=types[spawn.type],region=regions[spawn.region];
    if(!config||!enemyRegionContains(region,spawn.x,spawn.z,config.radius))throw Error(`Unsafe enemy spawn: ${spawn.id}`);
    if(['bear','king'].includes(spawn.type)&&[...records.values()].some(r=>r.state.type===spawn.type))throw Error(`Duplicate boss: ${spawn.type}`);
    const state=createEnemyState(spawn,config);state.y=ground(state.x,state.z);
    records.set(spawn.id,{state,config,view:null,instance:null,collider:null,abort:null,loading:false,retryAt:0,worldOwner:null,animation:null,pendingStep:0,detectedUntil:0,deathProcessed:false});
  }
  if(!initialState&&legacyClaims)for(const r of records.values())if(legacyClaims[`defeat:${r.state.id}`]){r.state.health=0;r.state.state='death';r.deathProcessed=true;r.defeatedAt=infection?.now()||0;infection?.defeat(r.state.region,alive(r.state.region).length,r.state.type);}
  if(initialState){
    records.clear();sequence=initialState.sequence;
    for(const [id,value] of Object.entries(initialState.generations||{}))if(regions[id])generations.set(id,value);
    for(const [id,value] of Object.entries(initialState.retryAt||{}))if(regions[id])retryAt.set(id,value);
    for(const saved of initialState.records){const config=types[saved.type],state=createEnemyState({id:saved.id,type:saved.type,region:saved.region,x:saved.home.x,z:saved.home.z,yaw:saved.yaw},config);
      Object.assign(state,{x:saved.x,z:saved.z,y:ground(saved.x,saved.z),health:saved.health,cooldown:saved.cooldown,state:saved.health===0?'death':'idle'});
      records.set(saved.id,{state,config,view:null,instance:null,collider:null,abort:null,loading:false,retryAt:0,worldOwner:null,animation:null,pendingStep:0,detectedUntil:0,deathProcessed:saved.health===0,defeatedAt:saved.defeatedAt});
    }
  }
  if(infection)for(const id of Object.keys(regions)){
    const row=infection.snapshot().regions.find(r=>r.id===id);
    const roster=[...records.values()].filter(r=>r.state.region===id).map(r=>r.state.type);
    // Existing checkpoints keep their live/dead records. Only the two authored
    // empty outposts get their original initial quota, never on a return visit.
    const initialOutpost=!roster.length&&['roadside','radio'].includes(id)&&row?.generation===0&&row.infection===INFECTION_REGIONS[id].initial&&!row.secured;
    infection.adoptEncounter(id,initialOutpost?['runner','runner']:roster,initialOutpost?0:roster.length);
    infection.setCount(id,alive(id).length);
  }
  function release(r){
    if(r.state.active||r.instance)emit({kind:'audio-inactive',id:r.state.id,type:r.state.type});
    r.state.active=false;r.pendingStep=0;r.abort?.abort();r.abort=null;
    if(r.collider)r.worldOwner?.removeCollider?.(r.collider);
    r.collider=null;r.worldOwner=null;r.animation?.dispose();r.animation=null;
    r.view?.removeFromParent();r.view=null;r.marker=null;r.tilt=null;
    r.instance?.dispose();r.instance=null;
  }
  function canOccupy(e,x,y,z,avoidPlayer=true){
    const c=types[e.type],w=W();
    if(!w?.isAreaReady?.(x,z,c.radius)||!w?.canMoveTo?.(x,z,c.radius))return false;
    const shapes=w.collidersNear?.(x,z,c.radius+2)||[];
    for(const s of shapes){
      if(s.enemyId===e.id||s.standable||s.y+s.h<y+.1||s.y>y+c.height)continue;
      if(overlapsSolid(s,x,z,c.radius+CONTACT_MARGIN+(s.enemyId ? .16 : 0)))return false;
    }
    const target=P();
    return !avoidPlayer||!target||Math.abs(target.position.y-y)>c.height||Math.hypot(target.position.x-x,target.position.z-z)>c.radius+.48;
  }
  function nearbyReady(r,p,range){
    const e=r.state;
    return !e.removed&&Math.hypot(e.x-p.x,e.z-p.z)<range&&W()?.isAreaReady?.(e.x,e.z,r.config.radius)===true;
  }
  function present(r,dt=0,distance=0){
    const e=r.state,c=r.config;r.view.position.set(e.x,e.y,e.z);r.view.rotation.y=e.yaw;
    // Skeletal clips own limb motion; this wrapper follows LOFI's terrain
    // sampler with restrained lean and no added model bobbing or stretching.
    // Static ground does not need four new samples per stationary skin/frame.
    if(!r.slope||r.slope.x!==e.x||r.slope.z!==e.z){const d=.35;r.slope={x:e.x,z:e.z,dx:(ground(e.x+d,e.z)-ground(e.x-d,e.z))/(2*d),dz:(ground(e.x,e.z+d)-ground(e.x,e.z-d))/(2*d)};}
    const {dx,dz}=r.slope;
    const sx=Math.cos(e.yaw)*dx-Math.sin(e.yaw)*dz,sz=Math.sin(e.yaw)*dx+Math.cos(e.yaw)*dz;
    r.tilt.rotation.x+=(Math.max(-.07,Math.min(.07,Math.atan(sz)))-r.tilt.rotation.x)*.12;
    r.tilt.rotation.z+=(Math.max(-.07,Math.min(.07,-Math.atan(sx)))-r.tilt.rotation.z)*.12;
    r.marker.visible=!!materials[e.state];
    if(r.marker.visible){r.marker.material=materials[e.state];r.marker.scale.setScalar(e.state==='attack'?1+Math.min(1,e.time/c.attackWindup)*.3:1);}
    if(r.collider){r.collider.x=e.x;r.collider.y=e.y;r.collider.z=e.z;}
    r.animation?.update(e,dt,distance);
  }
  function load(r){
    if(disposed||busy||r.loading||r.instance||clock<r.retryAt)return;
    busy=true;r.loading=true;const abort=new AbortController();r.abort=abort;
    Promise.resolve().then(()=>assets.instantiate(r.config.assetId,{signal:abort.signal})).then(instance=>{
      if(disposed||abort.signal.aborted||!nearbyReady(r,P()?.position||{x:Infinity,z:Infinity},130)){instance.dispose();return;}
      r.instance=instance;const model=instance.scene,c=r.config;
      const view=new THREE.Group(),tilt=new THREE.Group(),normalized=new THREE.Group();
      r.view=view;r.tilt=tilt;view.name=r.state.id;view.add(tilt);tilt.add(normalized);normalized.add(model);
      normalized.rotation.y=c.sourceYaw;
      // Prepared GLBs are height-one, grounded and +Z-forward. Rest-pose
      // bounds are NOT animation floor bounds; re-normalizing them would lift
      // the rig twice and cause floating feet and incorrect proportions.
      normalized.scale.setScalar(c.height/c.canonicalHeight);
      model.traverse(n=>{if(n.isMesh){n.castShadow=false;n.receiveShadow=false;
        // These few nearby skins can exceed their static rest-pose bounds.
        if(n.isSkinnedMesh)n.frustumCulled=false;
      }});
      // This ring is state feedback, NOT a replacement animation or health bar.
      const marker=new THREE.Mesh(geometry,materials.detection);marker.rotation.x=-Math.PI/2;marker.position.y=.08;view.add(marker);r.marker=marker;
      // Missing required motion fails closed instead of spawning rigid sliders.
      r.animation=createEnemyAnimation({THREE,root:model,animations:instance.animations||[],config:c});
      scene.add(view);present(r);emit({kind:'loaded',id:r.state.id,type:r.state.type});
    }).catch(error=>{
      if(!disposed&&!abort.signal.aborted){r.retryAt=clock+20;console.warn(`Enemy ${r.state.id} unavailable`,error);}
      release(r);
    }).finally(()=>{r.loading=false;busy=false;if(r.abort===abort)r.abort=null;});
  }
  function activate(r,on){
    const wasActive=r.state.active;r.state.active=on;r.view.visible=on;
    if(wasActive&&!on)emit({kind:'audio-inactive',id:r.state.id,type:r.state.type});
    if(on&&r.state.state!=='death'&&!r.collider){
      const e=r.state;r.worldOwner=W();r.collider={id:e.id,enemyId:e.id,asset:r.config.assetId,kind:'cylinder',x:e.x,y:e.y,z:e.z,r:r.config.radius,h:r.config.height};
      r.worldOwner?.addCollider?.(r.collider);
    }else if((!on||r.state.state==='death')&&r.collider){r.worldOwner?.removeCollider?.(r.collider);r.collider=null;r.worldOwner=null;}
  }
  function hasSight(e,target){
    const a={x:e.x,y:e.y+types[e.type].height*.65,z:e.z},b={x:target.x,y:target.y+.9,z:target.z};
    const shapes=W()?.collidersNear?.((a.x+b.x)/2,(a.z+b.z)/2,Math.hypot(b.x-a.x,b.z-a.z)/2+2)||[];
    const seated=P()?.state?.seated===true;
    return !shapes.some(s=>!s.enemyId&&!(seated&&s.asset==='vehicle')&&segmentShape(a,b,s)!==null);
  }
  // While seated, extend the existing melee reach from LOFI's seat to the
  // occupied vehicle's hull surface so attacks can land from any side.
  function seatedReach(target,e){
    const st=P()?.state;
    if(st?.seated!==true)return 0;
    const vehicle=st.seat?.vehicle,body=vehicle?.state,collision=vehicle?.type?.collision;
    const halfW=Number(collision?.halfWidth)||1.1,halfD=Number(collision?.halfLength)||2.2;
    const cx=Number.isFinite(body?.x)?body.x:target.x,cz=Number.isFinite(body?.z)?body.z:target.z;
    const yaw=Number.isFinite(body?.yaw)?body.yaw:0;
    let dx=e.x-cx,dz=e.z-cz;
    if(Math.hypot(dx,dz)<1e-4){dx=e.x-target.x;dz=e.z-target.z;}
    if(Math.hypot(dx,dz)<1e-4){dx=Math.sin(e.yaw);dz=Math.cos(e.yaw);}
    const c=Math.cos(yaw),s=Math.sin(yaw),lx=c*dx-s*dz,lz=s*dx+c*dz;
    const tx=Math.abs(lx)>1e-6?halfW/Math.abs(lx):Infinity,tz=Math.abs(lz)>1e-6?halfD/Math.abs(lz):Infinity;
    const t=Math.min(tx,tz);
    if(!Number.isFinite(t))return 0;
    const hx=cx+c*(lx*t)+s*(lz*t),hz=cz-s*(lx*t)+c*(lz*t);
    return Math.hypot(hx-target.x,hz-target.z);
  }
  function maintainPopulation(p){
    const settings=infection.config,time=infection.now();
    // Retire old corpse records even when their region is no longer simulated.
    for(const [id,r] of records)if(r.deathProcessed&&time-r.defeatedAt>=r.config.corpseDuration+1){release(r);records.delete(id);emit({kind:'retired',id});}
    for(const id of Object.keys(regions))infection.setCount(id,alive(id).length);
    const id=infection.regionAt(p.x,p.z),region=regions[id],profile=INFECTION_REGIONS[id];
    if(!region||!profile||!encounterAllowed(id))return;
    const live=alive(id),bossAlive=live.some(r=>r.state.type===profile.boss);
    if(bossAlive)infection.announceBoss(id);
    if(!infection.canSpawn(id)||time<(retryAt.get(id)||0)||live.length>=infection.encounterCapacity(id)||alive().length>=settings.maxAlive)return;
    const type=infection.nextType(id),boss=type===profile.boss;
    if(!type||(boss&&(bossAlive||!infection.bossAvailable(id))))return;
    const generation=generations.get(id)||0;
    const config=types[type],newId=`${id}-${type}-dynamic-${++sequence}`;
    const probe={id:newId,type,region:id};
    for(const point of encounterCandidates(region,generation,settings.attempts)){
      if(Math.hypot(point.x-p.x,point.z-p.z)<(boss?settings.bossSpawnDistance:settings.minSpawnDistance))continue;
      if(!enemyRegionContains(region,point.x,point.z,config.radius)||!W()?.isAreaReady?.(point.x,point.z,config.radius))continue;
      const y=ground(point.x,point.z);if(!Number.isFinite(y))continue;
      if(!canOccupy(probe,point.x,y,point.z))continue;
      if(alive().some(r=>Math.hypot(point.x-r.state.x,point.z-r.state.z)<config.radius+r.config.radius+2))continue;
      // Spawn clearance also checks standable solids: never emerge inside a
      // deck, vehicle or platform that locomotion can otherwise stand upon.
      const solids=W()?.collidersNear?.(point.x,point.z,config.radius+3)||[];
      if(solids.some(s=>(s.y??-Infinity)<y+config.height&&(s.y??0)+(s.h??Infinity)>y+.08&&overlapsSolid({...s,standable:false,kind:s.kind||(s.r!==undefined?'cylinder':'box')},point.x,point.z,config.radius+.1)))continue;
      if([[.5,0],[-.5,0],[0,.5],[0,-.5]].some(([dx,dz])=>Math.abs(ground(point.x+dx,point.z+dz)-y)>.5*config.maxSlope))continue;
      const spawn={id:newId,type,region:id,...point},state=createEnemyState(spawn,config);state.y=y;
      records.set(newId,{state,config,view:null,instance:null,collider:null,abort:null,loading:false,retryAt:0,worldOwner:null,animation:null,pendingStep:0,detectedUntil:0,deathProcessed:false});
      infection.spawned(id,!!boss);infection.setCount(id,live.length+1);generations.set(id,generation+1);
      emit({kind:'spawned',id:newId,type,region:id});return;
    }
    // Change the proposal pattern next attempt, even if all sites were blocked.
    generations.set(id,generation+1);retryAt.set(id,time+settings.retrySeconds);
  }
  function detectedMarkers(){
    const time=now(),fade=infection?.config.markerFadeSeconds??1;
    return [...records.values()].filter(r=>r.instance&&r.state.state!=='death'&&!r.state.removed&&r.detectedUntil>time)
      .map(r=>({id:r.state.id,type:r.state.type,x:r.state.x,z:r.state.z,boss:['bear','king'].includes(r.state.type),alpha:Math.min(1,(r.detectedUntil-time)/fade)}));
  }
  // ---- Full-map scan ------------------------------------------------------
  // One scan per map open, driven by the same mapState()/detected channel the
  // map already reads; nothing is added to the map's own code beyond this.
  const scan={active:false,start:0,duration:SCAN_DURATION_MS,points:[],done:false};
  const scanProgress=()=>scan.active?Math.max(0,Math.min(1,(now()*1000-scan.start)/scan.duration)):0;
  function scanPoint(c,area){
    return {id:c.id,type:c.type,x:c.x,z:c.z,boss:c.boss,alpha:1,scan:true,area,
      // Delay key: the sweeping line reveals each dot as it reaches the dot's x.
      sweep:(c.x-ENEMY_WORLD.min)/ENEMY_WORLD.size};
  }
  // Pick every enemy a scan may show and where it is. It spans all areas, so
  // it works for regions whose enemies were never streamed/loaded.
  function livingCandidates(){
    const out=[];
    for(const [id,r] of records){
      const t=r.state;
      if(t.removed||t.health<=0||t.state==='death'||(infection&&infection.level(t.region)<=0))continue;
      out.push({id,type:t.type,region:t.region,boss:['bear','king'].includes(t.type),x:t.x,z:t.z});
    }
    // Spawn data is the source of truth for every region, including enemies
    // that are not loaded/streamed right now: a record only carries live
    // coordinates, while the spawn list keeps the area's presence.
    return out;
  }
  function startScan(px,pz,life=MAP_SCAN_LIFE_MS){
    const candidates=livingCandidates();
    const byArea=new Map();
    for(const c of candidates){ if(!byArea.has(c.region))byArea.set(c.region,[]); byArea.get(c.region).push(c); }
    // Areas are seeded from the real region list, then any remaining enemy area.
    const areas=[];
    for(const id of Object.keys(regions)){
      const list=byArea.get(id);
      if(!list||!list.length)continue;
      const geo=regions[id];
      areas.push({id,geo,x:geo?.x??list[0].x,z:geo?.z??list[0].z,list});
    }
    const picks=[];
    const taken=new Set();
    const nearest=areas.slice().sort((a,b)=>Math.hypot(a.x-px,a.z-pz)-Math.hypot(b.x-px,b.z-pz))[0];
    if(nearest){picks.push(nearest);taken.add(nearest.id);}
    const pool=areas.filter(a=>!taken.has(a.id));
    // Two further areas, deliberately far apart: a greedy spread from the
    // nearest one, then the farthest remaining from both chosen areas.
    const spread=(seed)=>{
      const rest=pool.filter(a=>!taken.has(a.id));
      if(!rest.length)return null;
      let best=rest[0],bestScore=-Infinity;
      for(const a of rest){
        const score=nearest?Math.min(Math.hypot(a.x-nearest.x,a.z-nearest.z),
          seed?Math.hypot(a.x-seed.x,a.z-seed.z):Infinity):0;
        if(score>bestScore){bestScore=score;best=a;}
      }
      return best;
    };
    const second=spread(null);if(second){taken.add(second.id);picks.push(second);}
    const third=second?spread(second):null;if(third){picks.push(third);}
    const points=[];
    for(const area of picks){
      const list=area.list.slice().sort((a,b)=>String(a.id).localeCompare(String(b.id))||a.x-b.x||a.z-b.z);
      for(const c of list.slice(0,SCAN_MAX_PER_AREA))points.push(scanPoint(c,area.id));
    }
    scan.active=points.length>0;scan.start=now()*1000;scan.duration=SCAN_DURATION_MS;scan.points=points;
    scan.expiresAt=scan.start+life;scan.areas=picks.map(a=>a.id);scan.done=false;
    return scan;
  }
  function scanMarkers(){
    if(!scan.active)return [];
    const t=now()*1000,elapsed=t-scan.start;
    if(t>=scan.expiresAt){scan.active=false;scan.points=scan.points.slice();return [];}
    // Scan line reaches a dot at its x fraction of the world; dots appear as
    // the line passes and stay until the scan expires (~3 s). A dot whose
    // enemy died mid-scan disappears immediately.
    const alpha=Math.max(0,Math.min(1,(scan.expiresAt-t)/1000));
    return scan.points.filter(p=>elapsed>=p.sweep*scan.duration&&!isDeadId(p.id))
      .map(p=>{const live=records.get(p.id).state;return {id:p.id,type:p.type,x:live.x,z:live.z,boss:p.boss,alpha,scan:true,area:p.area};});
  }
  const isDeadId=id=>{const r=records.get(id);return !r||r.state.removed||r.state.health<=0||r.state.state==='death';};
  function mapState(){
    const bosses=[];
    for(const id of ['forest','peaks']){
      const type=INFECTION_REGIONS[id].boss,r=alive(id).find(r=>r.state.type===type);
      if(r)bosses.push({id:`boss-${id}`,type,x:r.state.home.x,z:r.state.home.z,label:type==='king'?'Zombie King encounter':'Bear encounter'});
      else if(infection?.bossAvailable(id))bosses.push({id:`boss-${id}`,type,x:regions[id].x,z:regions[id].z,label:type==='king'?'Zombie King encounter available':'Bear encounter available'});
    }
    const scanLive=scanMarkers();
    const detected=scan.active
      ? scanLive.concat(detectedMarkers())
      : detectedMarkers();
    return {infection:infection?.snapshot()||null,detected,bosses,
      scan:{active:scan.active,start:scan.start,duration:scan.duration,expiresAt:scan.expiresAt||0,
        progress:scanProgress(),areas:scan.areas||[]}};
  }
  function pause(r){
    const wasActive=r.state.active;r.state.active=false;r.pendingStep=0;
    if(wasActive)emit({kind:'audio-inactive',id:r.state.id,type:r.state.type});
    if(['attack','detection','chase'].includes(r.state.state))transitionEnemy(r.state,'idle');
    r.state.speed=0;r.state.vx=r.state.vz=0;
  }
  return {
    update(dt=0,enabled=true){
      if(disposed)return;const p=P()?.position;if(!p)return;
      clock+=Math.max(0,Math.min(.05,dt));
      if(infection&&enabled&&!isTargetDead()){
        if(infection.now()-maintenance>=1){maintenance=infection.now();maintainPopulation(p);}
      }
      let activeCount=0;const seated=P()?.state?.seated===true;
      for(const r of records.values()){
        const e=r.state,c=r.config;
        const relevant=nearbyReady(r,p,130)&&encounterAllowed(e.region)&&(!infection||infection.level(e.region)>0||e.state==='death');
        if(!relevant){release(r);continue;}
        if(!enabled||isTargetDead()){pause(r);continue;}
        if(!r.instance){load(r);continue;}
        // Invalid/unstreamed destinations always fail closed. No AI at range,
        // even if a retained template/view is still in the wider release band.
        const limit=infection?(mobile?infection.config.maxActiveMobile:infection.config.maxActiveDesktop):Infinity;
        const simulate=activeCount<limit&&enemyRegionContains(regions[e.region],p.x,p.z)&&nearbyReady(r,p,mobile?65:85);
        if(simulate)activeCount++;
        activate(r,simulate);if(!simulate){r.pendingStep=0;continue;}
        if(e.state!=='death'&&!canOccupy(e,e.x,e.y,e.z,false)){
          // A dynamic obstacle may occupy the spawn temporarily. Never push it
          // aside, warp the enemy or simulate before collision is safe.
          present(r,dt,0);continue;
        }
        r.pendingStep+=Math.max(0,Math.min(.05,dt));
        // Far idle/wandering actors tick at ~7 Hz, not at render frequency.
        // Nearby combat and one-shots keep full-rate timing. Off-region skins
        // never tick; bounded substeps preserve collision/strike semantics.
        const distant=Math.hypot(e.x-p.x,e.z-p.z)>35&&['idle','move'].includes(e.state);
        if(distant&&r.pendingStep<.15)continue;
        const elapsed=r.pendingStep;r.pendingStep=0;
        const previousX=e.x,previousZ=e.z;
        const target={...p,dead:isTargetDead()};if(seated)target.reach=seatedReach(target,e);
        for(let left=elapsed;left>1e-8;left-=.05){
          stepEnemy(e,c,Math.min(.05,left),{region:regions[e.region],target,ground,canOccupy,hasSight,emit});
        }
        present(r,elapsed,Math.hypot(e.x-previousX,e.z-previousZ));
        if(e.removed)release(r);else if(e.state==='death')activate(r,true);
      }
    },
    // Optional hook consumed by existing equipment projectiles. No vehicle,
    // scenery, basketball or launcher effects are changed by this engine.
    traceProjectile(a,b,weapon,damageScale=1){
      if(disposed||enemySafeAt(a.x,a.z)||enemySafeAt(b.x,b.z))return null;
      const amount=ENEMY_PROJECTILE_DAMAGE[weapon]*Math.max(1,Math.min(1.15,Number(damageScale)||1));
      // Preserve VFX-only behavior outside the active encounter footprint.
      if(!amount)return null;
      let participating=false;
      for(const r of records.values())if(r.state.active&&r.state.state!=='death'&&enemyRegionContains(regions[r.state.region],a.x,a.z)){participating=true;break;}
      if(!participating)return null;
      const distance=Math.hypot(b.x-a.x,b.z-a.z),shapes=W()?.collidersNear?.((a.x+b.x)/2,(a.z+b.z)/2,distance/2+2)||[];
      let hit=null,t=Infinity;
      for(const s of shapes){
        const fraction=segmentShape(a,b,s,.06);if(fraction===null||fraction>=t)continue;
        const record=s.enemyId?records.get(s.enemyId):null;
        if(s.enemyId&&(!record?.state.active||record.state.state==='death'))continue;
        t=fraction;hit={record};
      }
      if(!hit)return null;
      if(hit.record){const r=hit.record;damageEnemy(r.state,r.config,amount,emit);if(r.state.state==='death'&&r.collider){r.worldOwner?.removeCollider?.(r.collider);r.collider=null;}present(r);}
      return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t,z:a.z+(b.z-a.z)*t};
    },
    mapState,
    beginMapScan(position,life=MAP_SCAN_LIFE_MS){
      if(disposed)return null;
      const p=position||P()?.position||{x:0,z:0};
      return startScan(p.x,p.z,life);
    },
    saveState:()=>({version:1,sequence,generations:Object.fromEntries(generations),retryAt:Object.fromEntries(retryAt),records:[...records.values()].map(r=>({id:r.state.id,type:r.state.type,region:r.state.region,home:{...r.state.home},x:r.state.x,z:r.state.z,yaw:r.state.yaw,health:r.state.health,cooldown:r.state.cooldown,defeatedAt:r.defeatedAt||0}))}),
    suspend(){for(const r of records.values())pause(r);},
    snapshot:()=>({phase:infection?3:2,enemies:[...records.values()].map(r=>({id:r.state.id,type:r.state.type,state:r.state.state,health:r.state.health,position:{x:r.state.x,y:r.state.y,z:r.state.z},active:r.state.active,loaded:!!r.instance,loading:r.loading,removed:r.state.removed,animation:r.animation?.snapshot()||null}))}),
    dispose(){if(disposed)return;disposed=true;for(const r of records.values())release(r);records.clear();geometry.dispose();Object.values(materials).forEach(m=>m.dispose());},
  };
}
