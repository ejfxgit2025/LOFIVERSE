// Phase 04.3: player character, animation state machine and movement physics.
import test from 'node:test';
import assert from 'node:assert/strict';

// The controller is pure logic; only these DOM/Three APIs are touched.
globalThis.document={ documentElement:{ dataset:{ deviceFamily:'desktop' } } };

const { createLofiController, LOCO, LOFI_HEIGHT }=await import('../src/survival/player/lofi-controller.js');
const { WORLD_MANIFEST }=await import('../src/survival/world/manifest.js');
const { heightAt }=await import('../src/survival/world/terrain.js');
const { WORLD }=await import('../src/survival/world/config.js');
const { shapeForProp, shapesForAircraft, overlapsSolid, platformBelow }=await import('../src/survival/world/collision.js');
import * as assetCacheModule from '../src/survival/asset-cache.js';

const CLIPS=['idle','walk','run','sprint','walkBack','strafeLeft','strafeRight',
  'turnLeft','turnRight','jump','airborne','falling','landing','crouch','crouchWalk','hit','death'];

function stubTHREE() {
  return {
    LoopRepeat:1, LoopOnce:0,
    AnimationMixer:class {
      constructor(){ this._a=[]; }
      clipAction(){ const a={ enabled:true, play(){return this}, reset(){return this},
        setLoop(){return this}, crossFadeFrom(){return this}, fadeIn(){return this},
        setEffectiveTimeScale(){return this}, setEffectiveWeight(){return this}, stop(){return this} };
        this._a.push(a); return a; }
      update(){} stopAllAction(){}
    },
  };
}
const stubObject=()=>({ position:{set(){}}, rotation:{y:0}, name:'', removeFromParent(){}, traverse(){} });
const scene={ add(){}, remove(){} };
const camera={ position:{set(){}}, lookAt(){} };

function makeController(colliders=[]) {
  return createLofiController({
    THREE:stubTHREE(), scene, camera,
    character:{ scene:stubObject(), animations:CLIPS.map(name=>({name})),
      mixer:new (stubTHREE().AnimationMixer)() },
    collidersProvider:()=>colliders,
  });
}
const CLIP_KEYS=CLIPS.map(name=>({name}));
function make() {
  const THREE=stubTHREE();
  return createLofiController({ THREE, scene, camera,
    character:{ scene:stubObject(), animations:CLIP_KEYS, mixer:new THREE.AnimationMixer() },
    collidersProvider:()=>[] });
}
function makeWith(colliders) {
  const THREE=stubTHREE();
  return createLofiController({ THREE, scene, camera,
    character:{ scene:stubObject(), animations:CLIP_KEYS, mixer:new THREE.AnimationMixer() },
    collidersProvider:()=>colliders });
}

test('all seventeen animation states are registered', () => {
  const c=make(); c.spawn(0,0);
  const clips=c.snapshot().clips;
  assert.equal(clips.length,17);
  for(const name of CLIPS) assert.ok(clips.includes(name),`clip ${name}`);
});

test('movement directions match the screen at every camera yaw', () => {
  // A/D were mirrored: the right vector rotated the wrong way. This pins the
  // screen-space sense of W/S/A/D for four camera orientations.
  for(const yaw of [Math.PI, 0, Math.PI/2, -Math.PI/2]) {
    const cam={ x:Math.sin(yaw), z:Math.cos(yaw) };
    const F={ x:-cam.x, z:-cam.z };            // screen forward
    const R={ x:-F.z, z:F.x };                 // screen right = cross(F, up)

    const walkTo=(mx,my)=>{
      const c=make(); c.spawn(0,0); c.cam.yaw=yaw;
      for(let i=0;i<90;i++) c.update(1/60,{ moveX:mx, moveY:my });
      return { x:c.state.position.x, z:c.state.position.z, facing:c.state.facing };
    };
    const w=walkTo(0,1), s=walkTo(0,-1), d=walkTo(1,0), a=walkTo(-1,0);

    const along=(p,v)=>p.x*v.x+p.z*v.z;       // >0 means "moved that way"
    assert.ok(along(w,F)>3,`W is forward at yaw ${yaw.toFixed(2)}`);
    assert.ok(along(s,F)<-3,`S is backward at yaw ${yaw.toFixed(2)}`);
    assert.ok(along(d,R)>3,`D is right at yaw ${yaw.toFixed(2)}`);
    assert.ok(along(a,R)<-3,`A is left at yaw ${yaw.toFixed(2)}`);

    // LOFI always faces where he travels, so no backward or sideways animation.
    for(const p of [w,s,d,a]) {
      const len=Math.hypot(p.x,p.z);
      const modelFwd={ x:Math.sin(p.facing), z:Math.cos(p.facing) };
      assert.ok((modelFwd.x*p.x+modelFwd.z*p.z)/len>0.98,'faces travel direction');
    }
  }
});

test('diagonal input resolves to the diagonal between forward and right', () => {
  const c=make(); c.spawn(0,0);            // default camera yaw
  for(let i=0;i<90;i++) c.update(1/60,{ moveX:1, moveY:1 });
  const cam={ x:Math.sin(Math.PI), z:Math.cos(Math.PI) };
  const F={ x:-cam.x, z:-cam.z }, R={ x:-F.z, z:F.x };
  const want={ x:F.x+R.x, z:F.z+R.z }, wl=Math.hypot(want.x,want.z);
  const got={ x:c.state.position.x, z:c.state.position.z }, gl=Math.hypot(got.x,got.z);
  assert.ok((got.x*want.x/wl+got.z*want.z/wl)/gl>0.98,'diagonal direction matches');
});

test('requested movement speeds are exact', () => {
  assert.equal(LOCO.walk,3.5);
  assert.equal(LOCO.run,6.0);
  assert.equal(LOCO.sprint,8.5);
  assert.equal(LOCO.crouch,1.8);
});

test('gait ladder: idle -> walk -> run -> sprint with matching clips', () => {
  const c=make(); c.spawn(0,0);
  const run=(inp,n)=>{ for(let i=0;i<n;i++) c.update(1/60,inp); return c.snapshot(); };
  assert.equal(run({moveX:0,moveY:0},20).clip,'idle');
  const walk=run({moveX:0,moveY:1},120);
  assert.equal(walk.clip,'walk'); assert.ok(Math.abs(walk.speed-LOCO.walk)<0.15);
  const jog=run({moveX:0,moveY:1,sprint:true},12);
  assert.equal(jog.clip,'run'); assert.ok(Math.abs(jog.speed-LOCO.run)<0.2);
  const sprint=run({moveX:0,moveY:1,sprint:true},72);
  assert.equal(sprint.clip,'sprint'); assert.ok(Math.abs(sprint.speed-LOCO.sprint)<0.3);
  assert.equal(run({moveX:0,moveY:0},40).clip,'idle');
});

test('crouch, strafe, backward and turn states engage', () => {
  const c=make(); c.spawn(0,0);
  c.update(1/60,{crouchToggle:true});
  for(let i=0;i<10;i++) c.update(1/60,{});
  assert.equal(c.snapshot().clip,'crouch');
  assert.equal(c.snapshot().crouching,true);
  c.update(1/60,{crouchToggle:true});
  c.setEquipmentFacing(true);
  for(let i=0;i<30;i++) c.update(1/60,{moveX:1,moveY:0});
  assert.equal(c.snapshot().clip,'strafeRight');
  for(let i=0;i<60;i++) c.update(1/60,{moveX:0,moveY:-1});
  assert.equal(c.snapshot().clip,'walkBack');
});

test('jump, airborne, falling and landing follow the physics', () => {
  const c=make(); c.spawn(0,0);
  c.update(1/60,{jump:true});
  assert.equal(c.snapshot().grounded,false);
  for(let i=0;i<8;i++) c.update(1/60,{});
  assert.equal(c.snapshot().clip,'airborne');
  // Rise then fall.
  let sawFall=false;
  for(let i=0;i<200;i++) {
    c.update(1/60,{});
    if(c.snapshot().clip==='falling') sawFall=true;
    if(c.snapshot().grounded) break;
  }
  assert.ok(sawFall,'falling state reached');
  assert.equal(c.snapshot().grounded,true,'lands');
});

test('no unlimited mid-air jumping', () => {
  const c=make(); c.spawn(0,0);
  c.update(1/60,{jump:true});
  for(let i=0;i<10;i++) c.update(1/60,{});
  const vy=c.state.velocity.y;
  c.update(1/60,{jump:true});
  assert.ok(c.state.velocity.y<=vy+0.001,'second jump ignored in air');
});

test('LOFI stays exactly on the terrain at every developed region', () => {
  const sites=[[0,0],[-1250,1250],[-890,1180],[1380,-1320],[-1192,1284],[1268,1292],[-800,-580]];
  let worst=0;
  for(const [x,z] of sites) {
    const c=make(); c.spawn(x,z);
    for(let i=0;i<25;i++) c.update(1/60,{});
    worst=Math.max(worst,Math.abs(c.state.position.y-heightAt(x,z)));
  }
  assert.ok(worst<0.02,`ground error ${worst}`);
});

test('solid colliders stop movement and never tunnel', () => {
  const c=makeWith([{x:0,z:1.6,r:1.0,h:3}]);
  c.spawn(0,0);
  for(let i=0;i<180;i++) c.update(1/60,{moveX:0,moveY:1});
  assert.ok(c.state.position.z<1.0,'stopped before the collider');
});

test('LOFI cannot leave the world boundary', () => {
  // Walk hard toward -X for ten seconds and confirm the clamp holds.
  const c=make(); c.spawn(-1990,0);
  // With the default camera, screen-left (A) travels toward +X, so drive the
  // character with forward input after aiming the camera down the -X axis.
  c.cam.yaw=Math.PI/2;                       // forward becomes -X
  for(let i=0;i<600;i++) c.update(1/60,{moveX:0,moveY:1});
  // The controller clamps to +-(max - 8): an 8 m margin inside the playable square.
  const lim=WORLD.max-8;
  assert.ok(c.state.position.x>=-lim-0.01,`inside X bounds (${c.state.position.x})`);
  assert.ok(c.state.position.x<=lim+0.01);
  assert.ok(Math.abs(c.state.position.x-(-lim))<1.5,'clamped at the margin');
});

test('hit and death triggers exist for development verification', () => {
  const c=make(); c.spawn(0,0);
  c.triggerHit();
  assert.equal(c.snapshot().clip,'hit');
  c.triggerDeath();
  assert.equal(c.snapshot().clip,'death');
  assert.equal(c.snapshot().dead,true);
  c.revive();
  assert.equal(c.snapshot().dead,false);
});

test('the shipped LOFI asset keeps its original proportions and head', async () => {
  const { NodeIO }=await import('@gltf-transform/core');
  const { ALL_EXTENSIONS }=await import('@gltf-transform/extensions');
  const { MeshoptDecoder }=await import('meshoptimizer');
  await MeshoptDecoder.ready;
  const io=new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder':MeshoptDecoder });

  const lofi=WORLD_MANIFEST.assets.lofi;
  assert.ok(lofi,'LOFI registered in the world manifest');
  const level=lofi.levels[0];
  assert.ok(level.bytes<3_000_000,`shipped ${level.bytes} bytes`);
  assert.ok(level.tris>=25_000&&level.tris<=40_000,`${level.tris} triangles`);
  assert.ok(lofi.original.bytes>100_000_000,'original preserved as reference');

  const doc=await io.read('public/assets/survival/lofi-mid-animated.glb');
  const R=doc.getRoot();
  const node=R.listNodes().find(n=>n.getMesh());
  const w=node.getWorldMatrix();
  const pos=node.getMesh().listPrimitives()[0].getAttribute('POSITION');
  let mn=[Infinity,Infinity,Infinity], mx=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<pos.getCount();i++) {
    const v=pos.getElement(i,[]);
    const p=[w[0]*v[0]+w[4]*v[1]+w[8]*v[2]+w[12],
             w[1]*v[0]+w[5]*v[1]+w[9]*v[2]+w[13],
             w[2]*v[0]+w[6]*v[1]+w[10]*v[2]+w[14]];
    for(let k=0;k<3;k++){ if(p[k]<mn[k])mn[k]=p[k]; if(p[k]>mx[k])mx[k]=p[k]; }
  }
  const height=mx[1]-mn[1], width=mx[0]-mn[0];
  // Height stays in the 1.7-1.9 m band the world is built around.
  // Phase 04.3 polish: LOFI is 2.00 m tall, still at the original proportions.
  assert.ok(height>1.95&&height<2.05,`height ${height.toFixed(2)} m`);
  // Feet on the ground, head at the top: no sinking, no floating.
  assert.ok(Math.abs(mn[1])<0.02,'feet at y=0');
  assert.ok(mx[1]>1.95,'head reaches full height');
  // THE regression this phase fixed: a squashed body is wider than tall.
  // The original LOFI is 0.59 as wide as he is tall.
  const aspect=width/height;
  assert.ok(aspect>0.50&&aspect<0.70,`aspect ${aspect.toFixed(2)} must match the original's 0.59`); 
  // Increasing the height must not have changed the proportions.
  assert.ok(Math.abs(aspect-0.589)<0.03,`aspect ${aspect.toFixed(3)} preserved`);

  // The head must actually exist as geometry, not just as a bone.
  let headVerts=0;
  for(let i=0;i<pos.getCount();i++) {
    const y=pos.getElement(i,[])[1]*w[5]+w[13];
    if(y>height*0.65) headVerts++;
  }
  assert.ok(headVerts>3000,`head region has ${headVerts} vertices`);

  // Rigged and animated.
  assert.equal(R.listSkins().length,1);
  assert.equal(R.listSkins()[0].listJoints().length,21);
  // 17 locomotion clips plus 8 authored vehicle clips (Phase 04.5C).
  assert.equal(R.listAnimations().length,25);
  for(const name of ['sitIdle','sitSteerLeft','sitSteerRight','sitAccelerate',
    'sitBrake','enterVehicle','exitVehicle','reachDoor']){
    assert.ok(R.listAnimations().some(a=>a.getName()===name),`vehicle clip ${name} present`);
  }

  // Skin weights normalise, at most four influences.
  const prim=node.getMesh().listPrimitives()[0];
  const W=prim.getAttribute('WEIGHTS_0');
  let bad=0, maxI=0;
  for(let i=0;i<W.getCount();i++) {
    const q=W.getElement(i,[]);
    if(Math.abs(q[0]+q[1]+q[2]+q[3]-1)>0.02) bad++;
    maxI=Math.max(maxI,q.filter(x=>x>1e-4).length);
  }
  assert.equal(bad,0,'all weights normalised');
  assert.ok(maxI<=4,'at most four influences');
});

// ---------- Phase 04.3 world collision ----------
// Player-relative helpers: at the default camera yaw, moveY:+1 travels +Z and
// moveX:+1 travels -X (screen right).
const withShapes=makeWith;
const box=(x,z,halfW,halfD,h=8,y=0)=>({ x,z,halfW,halfD,h,y,kind:'box',yaw:0 });
function walk(ctrl,input,seconds) {
  const steps=Math.round(seconds*60);
  for(let i=0;i<steps;i++) ctrl.update(1/60,input);
  return ctrl.state.position;
}

test('every placed solid asset gets a collision shape', () => {
  const solid=['house','houseRed','houseBlue','cabin','survivalBunker','militaryBunker',
    'gas','truck','watchtower','radio','streetlight','barrel','fence','barricade',
    'tree','oak','deadTree','boulder','cliff','bridge','crashedAirplane'];
  for(const id of solid) {
    // Aircraft are built from a site, not a prop.
    const shape=id==='crashedAirplane'
      ? shapesForAircraft({ id:'s', x:0, z:0, yaw:0, y:0 })
      : shapeForProp({ id, x:0, z:0, yaw:0, scale:1, y:0 });
    assert.ok(shape&&(!Array.isArray(shape)||shape.length>0), `${id} must collide`);
  }
});

test('the player stops against a building wall', () => {
  const ctrl=withShapes([box(0,9,3.8,3.8)]);
  ctrl.spawn(0,0);
  const p=walk(ctrl,{ moveY:1 },3);
  // Wall face is at z=5.20; the capsule (r=0.40) must keep some clearance.
  assert.ok(p.z<5.2,'must not enter the building');
  assert.ok(p.z>4.4,`must get close, got ${p.z.toFixed(2)}`);
});

test('sprint cannot tunnel through a thin fence', () => {
  const ctrl=withShapes([box(0,9,2,0.2)]);
  ctrl.spawn(0,0);
  // Deliberately coarse frames: sprint is 8.5 m/s, so this is the worst case.
  for(let i=0;i<40;i++) ctrl.update(1/20,{ moveY:1, sprint:true });
  assert.ok(ctrl.state.position.z<9,'sprint must not pass the fence');
});

test('diagonal movement slides along a wall instead of stopping', () => {
  const ctrl=withShapes([box(0,9,10,0.5)]);
  ctrl.spawn(0,0);
  const p=walk(ctrl,{ moveX:1, moveY:1 },2);
  assert.ok(p.z<8.5,'blocked on the wall axis');
  assert.ok(Math.abs(p.x)>2,`should slide laterally, moved ${Math.abs(p.x).toFixed(2)}`);
});

test('the player does not stick in an inner corner', () => {
  const ctrl=withShapes([box(-8,0,0.5,8), box(0,-8,8,0.5)]);
  ctrl.spawn(-1,-1);
  const p=walk(ctrl,{ moveX:1, moveY:1 },3);
  assert.ok(p.x>-7.5,'kept out of the X wall');
  assert.ok(p.z>-7.5,'kept out of the Z wall');
});

test('low platforms are standable and do not act as walls', () => {
  const deck={ x:0, z:0, halfW:2, halfD:6, h:0.3, y:0.15, kind:'plat', yaw:0, standable:true };
  // A standable surface never blocks movement.
  assert.equal(overlapsSolid(deck,0,0,0.4),false);
  // It can be stepped onto from just below, and not from far underneath.
  assert.notEqual(platformBelow(deck,0,0,0.4,0.2),null);
  assert.equal(platformBelow(deck,0,0,0.4,-3),null);
});

test('an aircraft fuselage blocks but its wing is walkable', () => {
  const parts=shapesForAircraft({ id:'c', x:0, z:0, yaw:0, y:0 });
  const hull=parts.find(p=>p.id.endsWith(':hull'));
  const wing=parts.find(p=>p.id.endsWith(':wingL'));
  assert.equal(overlapsSolid(hull,0,0,0.4),true,'fuselage must block');
  assert.equal(overlapsSolid(wing,wing.x,wing.z,0.4),false,'wing must not block');
  // A wing top is only reachable from close to it, so probe from just below the deck.
  const top=wing.y+wing.h;
  assert.notEqual(platformBelow(wing,wing.x,wing.z,0.4,top-0.2),null,'wing must be standable');
  assert.equal(platformBelow(wing,wing.x,wing.z,0.4,-50),null,'unreachable from far below');
});

// ---------- Phase 04.3 collision registration (live contract) ----------
// These lock the contract that actually failed in the browser: streamer.values()
// yields build()'s return value, which carries `key` and `object` but NOT `cell`.
// Reading `chunk.cell` yielded undefined for every chunk, so the live collision
// world stayed empty while unit tests that injected shapes directly still passed.
const { sceneryForCell }=await import('../src/survival/world/content.js');
const { cellAt }=await import('../src/survival/world/config.js');
const { gridHeightAt }=await import('../src/survival/world/terrain.js');

function registryFor(cells) {
  // Mirrors runtime.js syncCollisionChunks() exactly.
  const chunkShapes=new Map();
  const surface=(x,z)=>gridHeightAt(x,z,32);
  const shapesForChunk=(c)=>{
    const content=sceneryForCell(c);
    if(!content) return [];
    const out=[];
    for(const p of content.props||[]) { const s=shapeForProp(p,surface); if(s) out.push(s); }
    return out;
  };
  for(const value of cells) chunkShapes.set(value.key,shapesForChunk(cellAt(value.object.position.x,value.object.position.z)));
  const collidersNear=(x,z,radius)=>{
    const out=[];
    for(const shapes of chunkShapes.values()) for(const sh of shapes) {
      const dx=sh.x-x, dz=sh.z-z;
      const reach=radius+Math.max(sh.r||0,sh.halfW||0,sh.halfD||0);
      if(dx*dx+dz*dz<=reach*reach) out.push(sh);
    }
    return out;
  };
  return { chunkShapes, collidersNear };
}

// One chunk as build() really returns it: { key, object, lod, flags, dispose }.
function chunkValue(c) {
  return { key:c.key, object:{ position:{ x:c.centerX, y:0, z:c.centerZ } },
    lod:null, flags:null, dispose(){} };
}

test('live chunk values carry a key and resolve to their cell', () => {
  const c=cellAt(-1250,1227);
  const value=chunkValue(c);
  // The old bug read value.cell, which is undefined.
  assert.equal(value.cell, undefined, 'build() does not expose cell');
  assert.equal(value.key, c.key, 'build() exposes the chunk key');
  assert.equal(cellAt(value.object.position.x, value.object.position.z).key, c.key,
    'the chunk centre resolves back to the same cell');
});

test('the live registry registers shapes for streamed chunks', () => {
  const c=cellAt(-1250,1227);
  const { chunkShapes, collidersNear }=registryFor([chunkValue(c)]);
  assert.equal(chunkShapes.size, 1, 'the chunk must be registered');
  assert.ok(chunkShapes.get(c.key).length>0, 'the chunk must contribute shapes');
  const near=collidersNear(-1250,1227,26);
  assert.ok(near.length>0, 'nearby query must return shapes');
});

test('the bunker blocks LOFI through the live registry path', () => {
  const BUNKER={ x:-1250, z:1227 };
  const cells=[];
  const seen=new Set();
  for(let dx=-2;dx<=2;dx++) for(let dz=-2;dz<=2;dz++) {
    const c=cellAt(BUNKER.x+dx*60, BUNKER.z+dz*60);
    if(!c||seen.has(c.key)) continue;
    seen.add(c.key); cells.push(chunkValue(c));
  }
  const { collidersNear }=registryFor(cells);
  const bunkerShape=collidersNear(BUNKER.x,BUNKER.z,26).find(s=>s.asset==='survivalBunker');
  assert.ok(bunkerShape, 'the bunker must be in the live collider set');

  // Real controller, real provider expression, sprinting at the bunker.
  let px=BUNKER.x, pz=BUNKER.z+22;
  const THREE=stubTHREE();
  const ctrl=createLofiController({ THREE, scene:{ add(){}, remove(){} },
    camera:{ position:{ set(){} }, lookAt(){} },
    character:{ scene:stubObject(), animations:CLIP_KEYS, mixer:new THREE.AnimationMixer() },
    collidersProvider:()=>collidersNear(px,pz,26) });
  ctrl.spawn(px,pz);
  for(let i=0;i<240;i++) {
    ctrl.update(1/60,{ moveX:0, moveY:-1, sprint:true });
    px=ctrl.state.position.x; pz=ctrl.state.position.z;
  }
  const wallZ=BUNKER.z+bunkerShape.halfD;
  assert.ok(pz>wallZ, `LOFI must stop outside the bunker (z=${pz.toFixed(2)}, wall=${wallZ.toFixed(2)})`);
});

// ---------- Measured mesh offsets (the real coverage bug) ----------
// Current instanced tree GLBs are centered; other props retain authored
// offsets (radio ~6.9 m). Pin the current pipeline, not legacy tree pivots.
test('colliders are placed on the mesh centre, not the placement origin', () => {
  const cases=[
    ['tree', 0, 0], ['oak', 0, 0], ['deadTree', 0, 0],
    ['watchtower', -2.37, 0], ['radio', -6.91, 0], ['house', -2.47, 0],
    ['cabin', -1.56, 0], ['survivalBunker', -1.20, 0], ['militaryBunker', -2.73, 0],
    ['boulder', -1.92, 0], ['barrel', -0.27, -0.11], ['streetlight', -0.21, 0],
  ];
  for (const [id, ox, oz] of cases) {
    const sh=shapeForProp({ id, x:0, z:0, yaw:0, scale:1, y:0 });
    assert.ok(sh, `${id} must have a shape`);
    assert.ok(Math.abs(sh.x-ox)<0.02, `${id} x offset ${sh.x.toFixed(2)} want ${ox}`);
    assert.ok(Math.abs(sh.z-oz)<0.02, `${id} z offset ${sh.z.toFixed(2)} want ${oz}`);
  }
});

test('the mesh offset rotates with the placement yaw', () => {
  // Rotating an asset rotates where its mesh centre sits in world space.
  const plain=shapeForProp({ id:'radio', x:0, z:0, yaw:0, scale:1, y:0 });
  const turned=shapeForProp({ id:'radio', x:0, z:0, yaw:Math.PI/2, scale:1, y:0 });
  // A quarter turn swaps the axes: (offX,offZ) -> (offZ,-offX).
  assert.ok(Math.abs(turned.x-plain.z)<0.02, `turned x ${turned.x.toFixed(2)} want ${plain.z.toFixed(2)}`);
  assert.ok(Math.abs(turned.z+plain.x)<0.02, `turned z ${turned.z.toFixed(2)} want ${(-plain.x).toFixed(2)}`);
});

test('tree trunks are solid but not walled off at canopy width', () => {
  for (const id of ['tree','oak','deadTree']) {
    const sh=shapeForProp({ id, x:0, z:0, yaw:0, scale:1, y:0 });
    assert.ok(sh.r>=0.35, `${id} trunk must be solid (r=${sh.r})`);
    assert.ok(sh.r<=1.2, `${id} trunk must not be canopy-wide (r=${sh.r})`);
  }
});

test('the crashed airframe is a compound of solid and walkable parts', () => {
  const parts=shapesForAircraft({ id:'a', x:0, z:0, yaw:0, y:0 });
  const ids=parts.map(p=>p.id.split(':')[1]);
  for (const need of ['hull','wingL','wingR','tail','engine']) {
    assert.ok(ids.includes(need), `airframe needs a ${need} collider`);
  }
  // Fuselage and engine must block; wings and tail must be walkable on top.
  assert.equal(parts.find(p=>p.id.endsWith(':hull')).standable,undefined);
  assert.equal(parts.find(p=>p.id.endsWith(':engine')).standable,undefined);
  assert.ok(parts.find(p=>p.id.endsWith(':wingL')).standable);
  assert.ok(parts.find(p=>p.id.endsWith(':wingR')).standable);
});

test('LOFI is blocked by the visible tree trunk, not a point beside it', () => {
  // Approach the tree from its mesh side and confirm the stop happens at the trunk.
  const tree=shapeForProp({ id:'tree', x:0, z:0, yaw:0, scale:1, y:0 });
  const ctrl=createLofiController({ THREE:stubTHREE(), scene:{ add(){}, remove(){} },
    camera:{ position:{ set(){} }, lookAt(){} },
    character:{ scene:stubObject(), animations:CLIP_KEYS, mixer:new (stubTHREE().AnimationMixer)() },
    collidersProvider:()=>[tree] });
  // Start on the far side of the trunk, 8 m out, and sprint at it.
  ctrl.spawn(tree.x, tree.z+8);
  for (let i=0;i<240;i++) ctrl.update(1/60,{ moveX:0, moveY:1, sprint:true });
  const p=ctrl.state.position;
  const dist=Math.hypot(p.x-tree.x,p.z-tree.z);
  assert.ok(dist>=tree.r-0.02, `must stay outside the trunk (dist ${dist.toFixed(2)}, r ${tree.r.toFixed(2)})`);
});

// ---------- Phase 04.5E: texture readiness repair ----------
test('broken texture images are detected so they can be repaired', () => {
  // Assets store colour maps as EXT_texture_webp, so a browser that cannot decode
  // WebP yields a Texture with no image -> black silhouettes. The repair pass
  // must recognise exactly that case.
  const { repairTextureImages } = assetCacheModule;
  assert.equal(typeof repairTextureImages, 'function');

  const makeTexture = (image) => ({ isTexture: true, image, needsUpdate: false, source: null });
  const good = makeTexture({ width: 4, height: 4 });
  const missing = makeTexture(null);
  const empty = makeTexture({ width: 0, height: 0 });
  const mesh = { isMesh: true, material: { map: missing, normalMap: good, roughnessMap: empty } };
  const gltf = { scenes: [{ traverse: (fn) => fn(mesh) }] };

  const result = repairTextureImages(gltf);
  assert.equal(result.checked, 3, 'every texture is inspected');
  assert.equal(result.broken, 2, 'missing and zero-sized images are flagged');
  // No bytes available here, so nothing can be rebuilt - but nothing is corrupted.
  assert.ok(result.repaired <= result.broken);
});

test('a texture that already has a real image is never touched', () => {
  const { repairTextureImages } = assetCacheModule;
  const good = { isTexture: true, image: { width: 8, height: 8 }, needsUpdate: false };
  const gltf = { scenes: [{ traverse: (fn) => fn({ isMesh: true, material: { map: good } }) }] };
  const result = repairTextureImages(gltf);
  assert.equal(result.broken, 0);
  assert.equal(good.needsUpdate, false, 'a healthy texture must not be re-uploaded');
});
