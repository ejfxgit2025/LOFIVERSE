// Central Survival player health system: owns the 100 HP pool, the health box
// collectibles (restoring 25 HP through automatic proximity collection),
// the health bar HUD, gradual B-01 regeneration and death/respawn at B-01.
// LG, XP and inventory are never touched here — respawn only resets health.
import { createPlayerHealth, createHealthBoxStore, HEALTH_BOX_RESTORE, RESPAWN_DELAY_MS } from '../../player/health.js';
import { createHealthPickups } from './health-pickups.js';
import { createHealthHud } from './health-hud.js';
import { HEALTH_BOXES } from '../world/regional-content.js';
import { B01 } from '../world/config.js';
import { survivalAssets } from '../asset-cache.js';

// The B-01 Survivor Base safe zone: the whole spawn plateau, court and
// station area. Inside it health regenerates gradually and enemies never spawn.
export const B01_BASE_RADIUS=130;
// Automatic collection distance, tuned to the walk capsule and box footprint.
export const HEALTH_COLLECT_RANGE=2.3;

export const RESPAWN_POINT={ x:B01.x+16, z:B01.z-14 };

export function insideB01(x,z){
  return Number.isFinite(x)&&Number.isFinite(z)&&Math.hypot(x-B01.x,z-B01.z)<=B01_BASE_RADIUS;
}

// Small pooled pickup burst: upward sparkles plus an expanding ground ring.
// Cheap enough for mobile, disposed with the system.
function createPickupEffects({THREE,scene}){
  const SPARKS=26,POOLS=3,LIFE=1.05;
  const bursts=[];
  for(let i=0;i<POOLS;i++){
    const positions=new Float32Array(SPARKS*3),velocities=new Float32Array(SPARKS*3);
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
    const points=new THREE.Points(geometry,new THREE.PointsMaterial({
      color:0x7dffc8,size:.2,transparent:true,opacity:0,depthWrite:false,blending:THREE.AdditiveBlending}));
    points.visible=false;points.frustumCulled=false;scene.add(points);
    const ring=new THREE.Mesh(new THREE.RingGeometry(.42,.55,30),new THREE.MeshBasicMaterial({
      color:0x9fffd8,transparent:true,opacity:0,side:THREE.DoubleSide,depthWrite:false}));
    ring.rotation.x=-Math.PI/2;ring.visible=false;scene.add(ring);
    bursts.push({points,ring,positions,velocities,life:LIFE,active:false});
  }
  function burst(origin){
    const b=bursts.find(c=>!c.active)||bursts[0];
    b.active=true;b.life=0;
    for(let i=0;i<SPARKS;i++){
      const a=Math.random()*Math.PI*2,r=.25+Math.random()*.55,s=1.4+Math.random()*1.8;
      b.positions[i*3]=origin.x+Math.cos(a)*r;
      b.positions[i*3+1]=origin.y+.25+Math.random()*.5;
      b.positions[i*3+2]=origin.z+Math.sin(a)*r;
      b.velocities[i*3]=Math.cos(a)*(.35+Math.random()*.5);
      b.velocities[i*3+1]=s;
      b.velocities[i*3+2]=Math.sin(a)*(.35+Math.random()*.5);
    }
    b.points.geometry.attributes.position.needsUpdate=true;
    b.points.position.set(0,0,0);
    b.ring.position.set(origin.x,origin.y+.06,origin.z);
    b.ring.scale.setScalar(.5);
    b.points.visible=b.ring.visible=true;
  }
  function update(dt){
    for(const b of bursts){
      if(!b.active)continue;
      b.life+=dt;
      const t=b.life/LIFE;
      if(t>=1){b.active=false;b.points.visible=b.ring.visible=false;continue;}
      for(let i=0;i<SPARKS;i++){
        b.velocities[i*3+1]-=4.2*dt;
        b.positions[i*3]+=b.velocities[i*3]*dt;
        b.positions[i*3+1]+=b.velocities[i*3+1]*dt;
        b.positions[i*3+2]+=b.velocities[i*3+2]*dt;
      }
      b.points.geometry.attributes.position.needsUpdate=true;
      b.points.material.opacity=.9*(1-t);
      b.ring.scale.setScalar(.5+t*2.4);
      b.ring.material.opacity=.65*(1-t);
    }
  }
  function dispose(){
    for(const b of bursts){
      b.points.removeFromParent();b.points.geometry.dispose();b.points.material.dispose();
      b.ring.removeFromParent();b.ring.geometry.dispose();b.ring.material.dispose();
    }
    bursts.length=0;
  }
  return {burst,update,dispose};
}

// One shared "HEALTH FULL" label sprite. Created once and repositioned above
// whichever box Lofi stands beside at full HP, so notifications can never
// duplicate or stack. A clean green LOFIVERSE pill drawn on a canvas texture.
function createFullLabel({THREE,scene}){
  const canvas=typeof OffscreenCanvas==='function'?new OffscreenCanvas(256,72)
    :globalThis.document?.createElement?.('canvas')||null;
  let texture=null;
  if(canvas){
    canvas.width=256;canvas.height=72;
    const g=canvas.getContext('2d');
    if(g){
      g.clearRect(0,0,256,72);
      g.fillStyle='rgba(9,24,18,.85)';
      g.strokeStyle='#7dffb0';g.lineWidth=4;
      if(g.roundRect){g.beginPath();g.roundRect(6,8,244,56,26);g.fill();g.stroke();}
      else {g.fillRect(6,8,244,56);g.strokeRect(6,8,244,56);}
      g.fillStyle='#7dffb0';
      g.font='700 24px Arial, sans-serif';g.textAlign='center';g.textBaseline='middle';
      g.fillText('H E A L T H   F U L L',128,38);
      texture=new THREE.CanvasTexture(canvas);
      if('colorSpace' in texture&&THREE.SRGBColorSpace!==undefined)texture.colorSpace=THREE.SRGBColorSpace;
    }
  }
  const material=new THREE.SpriteMaterial({transparent:true,depthTest:false,depthWrite:false});
  if(texture)material.map=texture;else material.color=new THREE.Color(0x7dffb0);
  const sprite=new THREE.Sprite(material);
  sprite.name='health-full-label';sprite.renderOrder=30;
  sprite.scale.set(1.7,.48,1);sprite.visible=false;
  scene.add(sprite);
  let bob=0;
  return {
    // One call site per frame: showing is repositioning, never stacking.
    show(box,baseY,dt=0){
      if(!box){sprite.visible=false;return;}
      bob+=dt;
      sprite.position.set(box.x,baseY+1.15+Math.sin(bob*2.2)*.05,box.z);
      sprite.visible=true;
    },
    hide(){sprite.visible=false;},
    get visible(){return sprite.visible;},
    dispose(){sprite.removeFromParent();material.dispose();texture?.dispose();},
  };
}

export function createSurvivalHealth({ THREE, scene, player, doc=document, mobile=false,
  assets=survivalAssets, storage=undefined, now=()=>Date.now(),
  respawnPlayer=()=>{}, onDeath=()=>{}, addCollider, removeCollider,maxHealth=100,initialHealth=null,respawnReady=null }={}){
  const health=createPlayerHealth({max:maxHealth,initial:initialHealth,now,notify:event=>{
    if(typeof globalThis.CustomEvent==='function')doc?.dispatchEvent?.(new CustomEvent('lofiverse:health',{detail:event}));
  }});
  const store=createHealthBoxStore({storage,now,ids:HEALTH_BOXES.map(b=>b.id)});
  const hud=createHealthHud({doc,mobile});
  const effects=createPickupEffects({THREE,scene});
  const fullLabel=createFullLabel({THREE,scene});
  const pickups=createHealthPickups({THREE,scene,player,assets,doc,now,mobile,
    available:id=>store.available(id),expiry:id=>store.expiryOf(id),
    addCollider,removeCollider,
  });
  let dead=false,respawnAt=Infinity,regenerating=false,lastHitAt=0,disposed=false;
  let respawnPending=false,respawnAbort=null;
  const origin=new THREE.Vector3();

  function damage(amount,reason='damage'){
    if(disposed||health.isDead())return 0;
    const applied=health.damage(Number(amount),reason||'damage');
    if(applied>0){
      hud.flashDamage();
      hud.float(`-${Math.ceil(applied)}`,'damage');
      lastHitAt=now();
      if(health.isDead())beginDeath();
      else player?.triggerHit?.();
    }
    return applied;
  }
  function heal(amount,reason='heal'){
    if(disposed||health.isDead())return 0;
    const applied=health.heal(Number(amount),reason||'heal');
    if(applied>0)hud.float(`+${Math.ceil(applied)} HP`,'heal');
    return applied;
  }
  function beginDeath(){
    dead=true;respawnAt=now()+RESPAWN_DELAY_MS;
    player?.triggerDeath?.();
    onDeath();
    hud.update(state());
  }
  function revealRespawn(){
    dead=false;respawnAt=Infinity;
    health.reset();
    player?.spawn?.(RESPAWN_POINT.x,RESPAWN_POINT.z);
    respawnPlayer();
    hud.float('Recovered at B-01','info');
    hud.update(state());
  }
  function respawn(){
    if(disposed||respawnPending)return;
    if(typeof respawnReady!=='function'){revealRespawn();return;}
    respawnPending=true;
    const abort=new AbortController();respawnAbort=abort;
    let pending;
    try{pending=respawnReady({x:RESPAWN_POINT.x,z:RESPAWN_POINT.z,signal:abort.signal});}
    catch(error){pending=Promise.reject(error);}
    Promise.resolve(pending).then(value=>{
      if(respawnAbort===abort)respawnAbort=null;
      respawnPending=false;
      if(disposed||value===false)return;
      revealRespawn();
    },()=>{
      if(respawnAbort===abort)respawnAbort=null;
      respawnPending=false;
    });
  }
  function autoCollect(){
    if(health.isDead()||health.isFull())return; // full health never consumes a box
    const near=pickups.nearest(HEALTH_COLLECT_RANGE);
    if(!near)return;
    const t=now(),restored=store.collect(near.box.id,t);
    if(!restored)return;
    if(typeof globalThis.CustomEvent==='function')doc?.dispatchEvent?.(new CustomEvent('lofiverse:health-boxes-changed'));
    const applied=health.heal(HEALTH_BOX_RESTORE,'health-box');
    origin.set(near.box.x,player.position.y,near.box.z);
    effects.burst(origin);
    hud.float(`+${Math.ceil(applied)} HP`,'heal');
  }
  function state(){
    return {current:health.display(),max:health.max(),dead:health.isDead(),regenerating};
  }
  function update(dt=0){
    if(disposed||!player)return;
    const step=Math.max(0,Math.min(.1,dt||0));
    const pos=player.position;
    regenerating=!health.isDead()&&!health.isFull()&&insideB01(pos.x,pos.z);
    if(regenerating)health.regen(step);
    if(health.isDead()&&now()>=respawnAt)respawn();
    pickups.update();
    if(health.isDead())fullLabel.hide();
    else if(health.isFull()){
      // At full HP the box in pickup range stays uncollected and is only
      // announced. No box in range: the label hides automatically.
      const near=pickups.nearest(HEALTH_COLLECT_RANGE);
      fullLabel.show(near?near.box:null,player.position.y,step);
    }
    else {fullLabel.hide();autoCollect();}
    effects.update(step);
    hud.update(state());
  }
  function suspend(){hud.suspend();pickups.suspend();fullLabel.hide();regenerating=false;}
  return {
    update,damage,heal,suspend,setMax:health.setMax,pickupState:()=>store.saveState(),saveHealth:health.current,
    current:()=>health.display(),max:health.max,isDead:health.isDead,isFull:health.isFull,
    insideB01:(x,z)=>insideB01(x??player?.position?.x,z??player?.position?.z),
    snapshot:()=>({current:health.display(),max:health.max(),dead:health.isDead(),
      regenerating,insideB01:insideB01(player.position.x,player.position.z),
      boxes:pickups.snapshot(),hud:hud.snapshot(),fullLabel:fullLabel.visible}),
    dispose(){if(disposed)return;disposed=true;respawnAbort?.abort();respawnAbort=null;respawnPending=false;pickups.dispose();effects.dispose();fullLabel.dispose();hud.dispose();},
  };
}
