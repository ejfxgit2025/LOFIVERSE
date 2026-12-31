// Parameterized penetration regression: LOFI and all five vehicle types drive
// or walk straight into all three tree species and representative solid
// structures using the REAL movement resolvers, then assert zero penetration
// (not merely collider registration) and that reversing away works.
import test from 'node:test';
import assert from 'node:assert/strict';

// The controller is pure logic; only these DOM/Three APIs are touched.
globalThis.document={ documentElement:{ dataset:{ deviceFamily:'desktop' } } };

const { createLofiController, LOFI_HEIGHT, LOFI_RADIUS }=await import('../src/survival/player/lofi-controller.js');
const { createVehicleBody }=await import('../src/survival/vehicle/vehicle-body.js');
const { typeFor }=await import('../src/survival/vehicle/vehicle-config.js');
const { shapesForTree, shapeForProp, overlapsSolid, CONTACT_MARGIN }=await import('../src/survival/world/collision.js');
const { heightAt, gridHeightAt }=await import('../src/survival/world/terrain.js');
const { B01 }=await import('../src/survival/world/config.js');

const CLIPS=['idle','walk','run','sprint','walkBack','strafeLeft','strafeRight',
  'turnLeft','turnRight','jump','airborne','falling','landing','crouch','crouchWalk','hit','death'];
const CLIP_KEYS=CLIPS.map(name=>({name}));
const surface=(x,z)=>gridHeightAt(x,z,32);
const ground=(x,z)=>heightAt(x,z);

// ---------- Three stand-ins (same shape as tests/player-character.test.js) ----------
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
const lofiScene={ add(){}, remove(){} };
const lofiCamera={ position:{set(){}}, lookAt(){} };
function makeLofi(colliders) {
  const THREE=stubTHREE();
  return createLofiController({ THREE, scene:lofiScene, camera:lofiCamera,
    character:{ scene:stubObject(), animations:CLIP_KEYS, mixer:new THREE.AnimationMixer() },
    collidersProvider:()=>colliders });
}
function stubTHREEVehicle() {
  return {
    Group: class {
      constructor(){ this.position={set(){}}; this.rotation={set(){}}; this.children=[]; this.parent=null; }
      add(o){ this.children.push(o); o.parent=this; }
      remove(o){ const i=this.children.indexOf(o); if(i>=0) this.children.splice(i,1); o.parent=null; }
      rotateX(){} rotateZ(){} traverse(){}
    },
  };
}
function stubVehicleMesh() {
  const parts={};
  for(const n of ['body','wheel_FL','wheel_FR','wheel_RL','wheel_RR','door','ski_L','ski_R','track','track_L','track_R']) {
    parts[n]={ name:n, position:{set(){}}, rotation:{set(){},x:0,y:0,z:0} };
  }
  return { position:{set(){}}, rotation:{set(){}}, traverse(fn){ for(const p of Object.values(parts)) fn(p); } };
}

// ---------- obstacle builders (placed on demand at flat world spots) ----------
const obstacleBuilders={
  pine:(x,z)=>shapesForTree({x,z,yaw:0.7,scale:1.05},ground),
  oak:(x,z)=>shapesForTree({x,z,yaw:1.4,scale:0.95,asset:'oak'},ground),
  deadTree:(x,z)=>shapesForTree({x,z,yaw:2.1,scale:1.0,asset:'deadTree'},ground),
  house:(x,z)=>[shapeForProp({id:'house',x,z,yaw:0.3,scale:1},ground)],
  boulder:(x,z)=>[shapeForProp({id:'boulder',x,z,yaw:0,scale:1.4},ground)],
};

// Farthest point of a shape set from its placement centre.
function shapeReach(shapes,cx,cz) {
  return Math.max(...shapes.map(sh=>Math.hypot(sh.x-cx,sh.z-cz)+(sh.r??Math.max(sh.halfW||0,sh.halfD||0))));
}

// Deterministic flat test spots around B01 (mild terrain so vertical gating in
// the resolvers never skips a legitimately solid shape).
function flatSpot(i) {
  for(let r=22;r<120;r+=6) for(let k=0;k<12;k++) {
    const a=(k/12+i*0.26)*Math.PI*2;
    const x=B01.x+Math.cos(a)*r, z=B01.z+Math.sin(a)*r;
    const rise=Math.max(Math.abs(ground(x+13,z)-ground(x-13,z)),Math.abs(ground(x,z+13)-ground(x,z-13)));
    if(rise/26<0.06) return {x,z};
  }
  return {x:B01.x+40,z:B01.z};
}

// Replicates the vehicle's probe chain + vertical gating and returns the worst
// gap (negative = penetrating).
function vehiclePenetration(body,type,shapes) {
  const st=body.state;
  const PROBE_R=Math.min(type.collision.halfWidth,1.0)*1.02;
  const END=Math.max(0.1,type.collision.halfLength-PROBE_R);
  const s=Math.sin(st.yaw),c=Math.cos(st.yaw);
  let worst=Infinity;
  for(const sh of shapes) {
    if(sh.standable) continue;
    if(sh.y>st.y+type.collision.height) continue;      // passes under
    if(sh.y+(sh.h||0)<st.y+0.18) continue;             // rolls over
    for(const f of [END,END*.66,END*.33,0,-END*.33,-END*.66,-END]) {
      const px=st.x+s*f, pz=st.z+c*f;
      let gap;
      if(sh.r!==undefined) gap=Math.hypot(px-sh.x,pz-sh.z)-sh.r;
      else {
        const cs=Math.cos(-(sh.yaw||0)), sn=Math.sin(-(sh.yaw||0));
        const dx=px-sh.x, dz=pz-sh.z, lx=dx*cs-dz*sn, lz=dx*sn+dz*cs;
        const ox=Math.abs(lx)-sh.halfW, oz=Math.abs(lz)-sh.halfD;
        gap=(ox>0||oz>0)?Math.hypot(ox,oz):Math.max(ox,oz);
      }
      worst=Math.min(worst,gap-PROBE_R-CONTACT_MARGIN);
    }
  }
  return worst;
}

const EPS=1e-6;
test('every vehicle stops on trunks, branches and structures without penetrating, and reverses away',()=>{
  for(const id of ['defender','frost','raider','crusher','titan']) {
    const type=typeFor(id);
    assert.ok(type,`${id} resolves to a type`);
    for(const [label,build] of Object.entries(obstacleBuilders)) {
      const spot=flatSpot(id.length+label.length);
      const probe=build(spot.x,spot.z);
      const reach=shapeReach(probe,spot.x,spot.z);
      const startDist=reach+7;
      const body=createVehicleBody({ type, THREE:stubTHREEVehicle(), mesh:stubVehicleMesh(),
        surfaceY:surface, collidersNear:()=>probe, platformAt:null });
      body.place(spot.x,spot.z-startDist,0);
      let last={x:body.state.x,z:body.state.z},stall=0;
      for(let i=0;i<420;i++) {
        body.update(1/60,{throttle:1,brake:0,steer:0,handbrake:false});
        const moved=Math.hypot(body.state.x-last.x,body.state.z-last.z);
        last={x:body.state.x,z:body.state.z};
        stall=moved<0.004?stall+1:0;
        if(stall>40) break;
      }
      const worst=vehiclePenetration(body,type,probe);
      assert.ok(worst>=-EPS,`${id} vs ${label}: hull penetration ${worst.toFixed(3)}m`);
      // Reversing away must always be possible.
      const d0=Math.hypot(body.state.x-spot.x,body.state.z-spot.z);
      for(let i=0;i<150;i++) body.update(1/60,{throttle:0,brake:1,steer:0,handbrake:false});
      const d1=Math.hypot(body.state.x-spot.x,body.state.z-spot.z);
      assert.ok(d1>d0+0.4,`${id} could not reverse away from ${label} (${(d1-d0).toFixed(2)}m)`);
      assert.ok(vehiclePenetration(body,type,probe)>=-EPS,`${id} penetrated ${label} while reversing`);
      body.dispose?.();
    }
  }
});

test('steering rotation never swings a hull into a solid',()=>{
  const type=typeFor('defender');
  const spot=flatSpot(9);
  const probe=shapeForProp({id:'boulder',x:spot.x,z:spot.z,yaw:0,scale:1.4},ground);
  const body=createVehicleBody({ type, THREE:stubTHREEVehicle(), mesh:stubVehicleMesh(),
    surfaceY:surface, collidersNear:()=>[probe], platformAt:null });
  // Parked alongside the boulder, told to steer hard into it while creeping.
  const PROBE_R=Math.min(type.collision.halfWidth,1.0)*1.02;
  body.place(spot.x+probe.r+PROBE_R+0.4,spot.z-4,0);
  for(let i=0;i<240;i++) body.update(1/60,{throttle:0.4,brake:0,steer:-1,handbrake:false});
  const worst=vehiclePenetration(body,type,[probe]);
  assert.ok(worst>=-EPS,`rotation pushed hull into boulder by ${(-worst).toFixed(3)}m`);
});

test('LOFI walks into trunks, branches and structures without penetrating',()=>{
  for(const [label,build] of Object.entries(obstacleBuilders)) {
    const spot=flatSpot(label.length*3);
    // Discover the controller's actual walk direction first, collider-free.
    const scout=makeLofi([]);
    scout.spawn(spot.x,spot.z);
    for(let i=0;i<20;i++) scout.update(1/60,{moveY:1});
    const p0=scout.snapshot().position;
    const dx=p0.x-spot.x, dz=p0.z-spot.z, dl=Math.hypot(dx,dz);
    assert.ok(dl>0.5,'LOFI walks under input');
    const ux=dx/dl, uz=dz/dl;
    const probe=build(spot.x+ux*300,spot.z+uz*300);
    const reach=shapeReach(probe,spot.x+ux*300,spot.z+uz*300);
    const shapes=build(spot.x+ux*(reach+2.2),spot.z+uz*(reach+2.2));
    const c=makeLofi(shapes);
    c.spawn(spot.x,spot.z);
    for(let i=0;i<300;i++) c.update(1/60,{moveY:1});
    const p=c.snapshot().position, feet=p.y, head=feet+LOFI_HEIGHT, pad=LOFI_RADIUS+CONTACT_MARGIN;
    for(const sh of shapes) {
      if(sh.standable) continue;
      if(sh.y>head||sh.y+(sh.h||2.4)<feet+0.3) continue;   // same gating as blocked()
      const hit=overlapsSolid(sh,p.x,p.z,pad);
      assert.equal(hit,false,`LOFI penetrates ${label} (${sh.kind}) at (${p.x.toFixed(1)},${p.z.toFixed(1)})`);
    }
    scout.dispose(); c.dispose();
  }
});
