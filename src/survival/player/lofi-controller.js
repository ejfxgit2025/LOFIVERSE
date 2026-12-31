// Phase 04.3: playable LOFI character.
//
// Owns the animated character instance, kinematic movement, collisions and the
// third-person camera. Pure module: the world runtime creates it and feeds it
// input, terrain height and collider data.
import { surfaceHeightAt } from '../world/terrain.js';
import { WORLD } from '../world/config.js';
import { pondMetric, lakeMetric } from '../world/layout.js';
import { CONTACT_MARGIN } from '../world/collision.js';

// LOFI is 1.75 m tall; the capsule is adapted to that, not to a generic humanoid.
export const LOFI_HEIGHT=2.00;
export const LOFI_RADIUS=0.40;
const CAPSULE_CENTER=LOFI_HEIGHT*0.5;

// Tuning. All speeds are metres per second; the animation clips were authored so
// their cycle length matches these speeds within a few percent, which is what
// keeps foot sliding low without extra work per frame.
export const LOCO={
  walk:3.5, run:6.0, sprint:8.5, crouch:1.8,
  accel:30, decel:34, airControl:0.42,
  gravity:-22, jumpSpeed:7.0,
  turnRate:16,           // radians/sec toward the desired facing
  stepUp:0.42,           // max ledge LOFI steps over
  maxSlope:0.62,         // ~32 degrees
  groundProbe:0.28,
  // Animation playback rate is derived from speed / clip reference speed.
  clipSpeed:{ walk:LOCO_REF_WALK(), run:LOCO_REF_RUN(), sprint:LOCO_REF_SPRINT(),
    walkBack:3.0, crouchWalk:1.8, strafeLeft:3.2, strafeRight:3.2 },
};
function LOCO_REF_WALK(){ return 3.5; }
function LOCO_REF_RUN(){ return 6.0; }
function LOCO_REF_SPRINT(){ return 8.5; }

// A tiny pooled vector set: the controller never allocates per frame.
const _v={ x:0, y:0, z:0 };

export function createLofiController({
  THREE, scene, camera, canvas,
  character,          // { scene, animations, mixer } cloned instance
  collidersProvider=()=>[],   // () => nearby solid shapes (box / cylinder)
  canMoveTo=()=>true,movementScale=()=>1,
  groundHeight=surfaceHeightAt,
  platformProvider=null,      // (radius, feetY) => deck height or null
  quality=()=>'high',
} = {}) {
  const object=character.scene;
  object.name='lofi-player';
  scene.add(object);

  const mixer=character.mixer;
  const actions=new Map();
  for(const clip of character.animations) {
    const a=mixer.clipAction(clip);
    a.enabled=true;
    actions.set(clip.name,a);
  }

  // ---------- state ----------
  const state={
    position:{ x:0, y:0, z:0 },
    velocity:{ x:0, y:0, z:0 },
    facing:0,             // yaw radians
    seated:false,         // true while riding a vehicle
    seat:null,            // { vehicle, info } while seated
    grounded:true,
    crouching:false,
    sprinting:false,
    speed:0,
    sprintHeld:0,
    current:'idle',
    airborne:false,
    dead:false,
  };
  const current={ name:'idle', action:null };
  let time=0;

  let scripted=false;

  // ---------- animation state machine ----------
  // Each state declares the clip, its blend-in, whether it loops, and how it maps
  // to speed. Transitions use fadeIn/fadeOut so poses never snap or T-pose.
  const STATES={
    idle:      { clip:'idle',      fade:0.22, loop:true  },
    walk:      { clip:'walk',      fade:0.18, loop:true  },
    run:       { clip:'run',       fade:0.16, loop:true  },
    sprint:    { clip:'sprint',    fade:0.14, loop:true  },
    walkBack:  { clip:'walkBack',  fade:0.18, loop:true  },
    strafeLeft:{ clip:'strafeLeft',fade:0.18, loop:true  },
    strafeRight:{clip:'strafeRight',fade:0.18,loop:true  },
    turnLeft:  { clip:'turnLeft',  fade:0.16, loop:true  },
    turnRight: { clip:'turnRight', fade:0.16, loop:true  },
    jump:      { clip:'jump',      fade:0.10, loop:false },
    airborne:  { clip:'airborne',  fade:0.16, loop:true  },
    falling:   { clip:'falling',   fade:0.16, loop:true  },
    landing:   { clip:'landing',   fade:0.08, loop:false },
    crouch:    { clip:'crouch',    fade:0.20, loop:true  },
    crouchWalk:{ clip:'crouchWalk',fade:0.18, loop:true  },
    hit:       { clip:'hit',       fade:0.06, loop:false },
    death:     { clip:'death',     fade:0.15, loop:false },
    // Phase 04.5C: authored vehicle clips.
    reachDoor: { clip:'reachDoor', fade:0.18, loop:false },
    entering:  { clip:'enterVehicle', fade:0.12, loop:false },
    exiting:   { clip:'exitVehicle',  fade:0.12, loop:false },
    sitIdle:   { clip:'sitIdle',   fade:0.22, loop:true  },
    sitLeft:   { clip:'sitSteerLeft',  fade:0.16, loop:false },
    sitRight:  { clip:'sitSteerRight', fade:0.16, loop:false },
    sitAccel:  { clip:'sitAccelerate', fade:0.18, loop:false },
    sitBrake:  { clip:'sitBrake',      fade:0.18, loop:false },
    rideIdle:  { clip:'crouch',        fade:0.20, loop:true  },
  };
  function play(name, { force=false }={}) {
    if(!force&&current.name===name) return;
    const def=STATES[name];
    if(!def) return;
    const next=actions.get(def.clip);
    if(!next) return;
    const prev=current.action;
    next.reset();
    next.setLoop(def.loop?THREE.LoopRepeat:THREE.LoopOnce, def.loop?Infinity:1);
    next.clampWhenFinished=!def.loop;
    next.enabled=true;
    next.setEffectiveTimeScale(1);
    next.setEffectiveWeight(1);
    if(prev&&prev!==next) {
      next.crossFadeFrom(prev, def.fade, false);
      next.play();
    } else {
      next.fadeIn(def.fade).play();
    }
    current.name=name; current.action=next;
  }

  // Locomotion state chosen from velocity each frame (not from input), so the
  // animation always matches what the body is actually doing.
  function chooseLocomotion(fwd, side, speed, turning) {
    if(state.dead) return 'death';
    if(!state.grounded) {
      return state.velocity.y>0.4 ? 'airborne' : 'falling';
    }
    if(state.crouching) return speed>0.25 ? 'crouchWalk' : 'crouch';
    if(speed<0.16) return turning ? (turning>0?'turnLeft':'turnRight') : 'idle';
    if(fwd<-0.35&&Math.abs(side)<0.5) return 'walkBack';
    if(Math.abs(side)>0.72&&Math.abs(fwd)<0.5) return side>0?'strafeRight':'strafeLeft';
    if(speed>LOCO.sprint*0.86) return 'sprint';
    if(speed>LOCO.run*0.72) return 'run';
    return 'walk';
  }

  // Playback rate follows actual speed so feet stay planted.
  function syncClipRate(speed) {
    if(!current.action) return;
    const def=STATES[current.name];
    if(!def||!def.loop) return;
    const ref=LOCO.clipSpeed[def.clip];
    if(!ref) return;
    const rate=Math.max(0.35,Math.min(2.0,speed/ref));
    current.action.setEffectiveTimeScale(rate);
  }

  // ---------- collision ----------
  // Terrain is the world surface; solid props come from the chunk streamer as a
  // small list of sphere proxies near the player only.
  function terrainY(x,z) { return groundHeight(x,z); }

  // Solid-shape test. Boxes are rotated rectangles and cylinders are circles,
  // both inflated by LOFI's radius so the capsule never intersects the mesh.
  function blocked(x,z) {
    if(!canMoveTo(x,z,LOFI_RADIUS+CONTACT_MARGIN))return true;
    const list=collidersProvider();
    const feet=state.position.y, head=feet+LOFI_HEIGHT;
    // Shared contact margin: stop a hair short of the surface so the capsule
    // never visibly intersects bark, bodywork or walls.
    const pad=LOFI_RADIUS+CONTACT_MARGIN;
    for(let i=0;i<list.length;i++) {
      const c=list[i];
      if(c.standable) continue;                 // platforms are walkable, not walls
      if(c.y!==undefined) {
        const top=c.y+(c.h||2.4);
        if(c.y>head||top<feet+0.3) continue;    // above head or below foot clearance
      }
      if(c.r!==undefined) {
        const dx=x-c.x, dz=z-c.z, rr=c.r+pad;
        if(dx*dx+dz*dz<rr*rr) return true;
      } else if(c.halfW!==undefined) {
        const cs=Math.cos(-(c.yaw||0)), sn=Math.sin(-(c.yaw||0));
        const dx=x-c.x, dz=z-c.z;
        const lx=dx*cs-dz*sn, lz=dx*sn+dz*cs;
        if(Math.abs(lx)<c.halfW+pad && Math.abs(lz)<c.halfD+pad) return true;
      }
    }
    return false;
  }

  // Water: LOFI must not walk into deep water before swimming exists.
  const inDeepWater=(x,z)=>lakeMetric(x,z)<0.86||pondMetric(x,z)<0.80;

  function clampToWorld(p) {
    const lim=WORLD.max-8;
    if(p.x<-lim)p.x=-lim; if(p.x>lim)p.x=lim;
    if(p.z<-lim)p.z=-lim; if(p.z>lim)p.z=lim;
  }

  // Move with axis-separated resolution so LOFI slides along walls instead of
  // sticking, and stepped up small ledges rather than blocking on them.
  // Resolve movement in short sub-steps, testing each axis separately. Splitting
  // the axes is what lets LOFI slide along a wall instead of stopping dead, and
  // the sub-stepping keeps sprint (8.5 m/s) from tunnelling through thin props
  // on a long frame.
  const MAX_SUBSTEP=0.22;
  function moveWithCollisions(dx,dz) {
    const p=state.position;
    const dist=Math.hypot(dx,dz);
    if(dist<1e-6) return;
    const steps=Math.min(8,Math.max(1,Math.ceil(dist/MAX_SUBSTEP)));
    const sx=dx/steps, sz=dz/steps;
    for(let i=0;i<steps;i++) {
      // Try X then Z independently: a blocked axis is simply dropped, leaving
      // the other to carry the player along the surface.
      let moved=false;
      if(sx&&!blocked(p.x+sx,p.z)&&!inDeepWater(p.x+sx,p.z)) { p.x+=sx; moved=true; }
      if(sz&&!blocked(p.x,p.z+sz)&&!inDeepWater(p.x,p.z+sz)) { p.z+=sz; moved=true; }
      // Corners: when both axes are blocked, try a small diagonal nudge so the
      // player slips around the corner instead of sticking to it.
      if(!moved) {
        const nx=p.x+sx*0.55, nz=p.z+sz*0.55;
        if(!blocked(nx,nz)&&!inDeepWater(nx,nz)) { p.x=nx; p.z=nz; }
        else break;
      }
    }
    clampToWorld(p);
  }

  // ---------- camera ----------
  const cam={
    yaw:Math.PI,          // orbit yaw
    pitch:0.22,           // orbit pitch (radians, + looks down)
    distance:5.0,
    minDistance:2.8, maxDistance:8.5,
    height:1.20,          // look-at height above LOFI's feet
    current:{ x:0,y:0,z:0 },
    target:{ x:0,y:0,z:0 },
    aimBlend:0, aimHeld:false,
    shoulder:0.90, framingLift:0.24, aimZoom:0.16,
  };
  const baseZoom=Number.isFinite(camera?.zoom)&&camera.zoom>0?camera.zoom:1;

  let equipmentFacing=false;
  function setEquipmentFacing(on) { equipmentFacing=Boolean(on); }
  function setAiming(on) { cam.aimHeld=Boolean(on); }
  function resetAimCamera() {
    cam.aimHeld=false; cam.aimBlend=0;
    if(camera&&Number.isFinite(camera.zoom)&&Math.abs(camera.zoom-baseZoom)>1e-4) {
      camera.zoom=baseZoom; camera.updateProjectionMatrix?.();
    }
  }

  function rotateCamera(dYaw,dPitch) {
    cam.yaw-=dYaw;
    cam.pitch=Math.max(-0.55,Math.min(0.95,cam.pitch+dPitch));
  }
  function zoomCamera(delta) {
    cam.distance=Math.max(cam.minDistance,Math.min(cam.maxDistance,cam.distance+delta));
  }

  // Camera collision: pull the boom in when terrain or a collider is behind LOFI.
  const _rayStart={x:0,y:0,z:0};
  // True when a camera sample point lies inside a tall solid shape.
  function cameraHitsSolid(list,px,py,pz,margin=0.45) {
    for(let i=0;i<list.length;i++) {
      const c=list[i];
      if(c.standable) continue;
      // EVERY solid shape counts, including short ones: the camera must never
      // pass through a barrel or fence either. Only the vertical span gates it.
      if(py>c.y+c.h+margin||py<c.y-margin) continue;
      if(c.r!==undefined) {
        const dx=px-c.x, dz=pz-c.z, rr=c.r+margin;
        if(dx*dx+dz*dz<rr*rr) return true;
      } else if(c.halfW!==undefined) {
        const cs=Math.cos(-(c.yaw||0)), sn=Math.sin(-(c.yaw||0));
        const dx=px-c.x, dz=pz-c.z;
        const lx=dx*cs-dz*sn, lz=dx*sn+dz*cs;
        if(Math.abs(lx)<c.halfW+margin&&Math.abs(lz)<c.halfD+margin) return true;
      }
    }
    return false;
  }

  function resolveCameraDistance(desired) {
    const p=state.position;
    _rayStart.x=p.x; _rayStart.y=p.y+cam.height; _rayStart.z=p.z;
    const dirx=Math.sin(cam.yaw)*Math.cos(cam.pitch);
    const diry=Math.sin(cam.pitch);
    const dirz=Math.cos(cam.yaw)*Math.cos(cam.pitch);
    let allowed=desired;
    // Terrain sweep in a few coarse steps (cheap, no BVH).
    const steps=7;
    for(let i=1;i<=steps;i++) {
      const t=desired*i/steps;
      const px=_rayStart.x+dirx*t, py=_rayStart.y+diry*t, pz=_rayStart.z+dirz*t;
      const h=terrainY(px,pz)+0.35;
      if(py<h) { allowed=t-0.25; break; }
    }
    // Solid objects: pull the boom in when it would pass through ANY solid prop,
    // not only tall ones. This block used to be unreachable because an earlier
    // `return` sat above it, so the walking camera drove straight through trees
    // and buildings - geometry then crossed the near plane and vanished, which
    // looked exactly like the asset turning transparent.
    const near=collidersProvider();
    const CLEAR=0.55;                     // keep the camera this far off geometry
    for(let i=0;i<steps;i++) {
      const t=desired*(i+1)/steps;
      const px=_rayStart.x+dirx*t, py=_rayStart.y+diry*t, pz=_rayStart.z+dirz*t;
      if(cameraHitsSolid(near,px,py,pz,CLEAR)) {
        allowed=Math.min(allowed,Math.max(cam.minDistance,t-CLEAR));
        break;
      }
    }
    return Math.max(cam.minDistance,Math.min(allowed,desired));
  }

  function updateCamera(dt) {
    const p=state.position;
    const k=1-Math.exp(-14*dt);
    // Over-the-shoulder aim: smooth blend in/out, never a camera yaw snap.
    const aimTarget=cam.aimHeld?1:0;
    if(cam.aimBlend!==aimTarget) {
      cam.aimBlend+=(aimTarget-cam.aimBlend)*(1-Math.exp(-9*dt));
      if(Math.abs(cam.aimBlend-aimTarget)<0.001) cam.aimBlend=aimTarget;
    }
    const aim=cam.aimBlend;
    // One boom distance in BOTH modes. Scope changes only optical zoom;
    // combining a shorter boom with zoom made LOFI disproportionately large.
    const dist=resolveCameraDistance(cam.distance);
    const cosPitch=Math.cos(cam.pitch);
    const baseWantX=p.x+Math.sin(cam.yaw)*cosPitch*dist;
    const baseWantY=p.y+cam.height+Math.sin(cam.pitch)*dist;
    const baseWantZ=p.z+Math.cos(cam.yaw)*cosPitch*dist;
    // Camera screen-right for this orbit convention. Translate camera AND
    // target right in both modes so LOFI stays left of the centred world sight
    // without changing boom distance or normal character scale.
    const rx=Math.cos(cam.yaw), rz=-Math.sin(cam.yaw);
    const near=collidersProvider();
    const clearShoulder=(side,d)=>{
      const x=baseWantX+rx*side*d, z=baseWantZ+rz*side*d;
      const y=baseWantY+cam.framingLift;
      return y>=terrainY(x,z)+0.32&&!cameraHitsSolid(near,x,y,z,0.5);
    };
    // Fixed right shoulder in normal AND scope view. Obstructions may reduce
    // translation, but must never flip the player across the screen.
    const side=1;
    let shoulder=cam.shoulder;
    // If the chosen shoulder is partially blocked, shrink the camera offset so
    // the boom never clips, while keeping the framing offset below intact.
    if(shoulder>0.001&&!clearShoulder(side,shoulder))
      shoulder=clearShoulder(side,shoulder*0.5)?shoulder*0.5:0;
    const wantX=baseWantX+rx*side*shoulder;
    const wantZ=baseWantZ+rz*side*shoulder;
    // Smooth follow; frame-rate independent.
    cam.current.x+=(wantX-cam.current.x)*k;
    cam.current.y+=(baseWantY+cam.framingLift-cam.current.y)*k;
    cam.current.z+=(wantZ-cam.current.z)*k;
    // Keep LOFI off-centre on the same side as the shoulder camera. This look
    // offset is independent of the collision-shrunk camera offset, so LOFI's
    // body always clears the reticle even in tight spaces.
    const lookShift=cam.shoulder;
    const lookY=p.y+cam.height+cam.framingLift;
    cam.target.x+=(p.x+rx*lookShift-cam.target.x)*k;
    cam.target.y+=(lookY-cam.target.y)*k;
    cam.target.z+=(p.z+rz*lookShift-cam.target.z)*k;
    camera.position.set(cam.current.x,cam.current.y,cam.current.z);
    camera.lookAt(cam.target.x,cam.target.y,cam.target.z);
    // Moderate optical zoom, eased with the blend and restored exactly.
    const zoom=baseZoom*(1+cam.aimZoom*aim);
    if(!Number.isFinite(camera.zoom)||Math.abs(camera.zoom-zoom)>1e-4) {
      camera.zoom=zoom; camera.updateProjectionMatrix?.();
    }
  }

  // ---------- main update ----------
  // Input comes in already normalised: moveX/moveY in [-1,1], flags for jump etc.
  function update(dt, input) {
    if(!Number.isFinite(dt)||dt<=0) return;
    // Scripted mode (FrostLaunch sequences): external owner drives the
    // transform and clip selection; we still advance the mixer and pin the
    // object so poses stay smooth with no snapping or duplicated character.
    if(scripted) {
      if(cam.aimHeld||cam.aimBlend>0) resetAimCamera();
      const step=Math.min(dt,1/20);
      time+=step;
      mixer.update(step);
      object.position.set(state.position.x,state.position.y,state.position.z);
      object.rotation.set(0,state.facing,0,'YXZ');
      return;
    }
    // While seated the vehicle owns the transform: keep the character glued to
    // the seat and skip locomotion, gravity and animation selection entirely.
    if(state.seated) {
      if(cam.aimHeld||cam.aimBlend>0) resetAimCamera();
      // During an entry/exit sequence the vehicle layer drives the transform
      // through setSeatBlend(), so the seat pin must not fight it.
      if(state.seatBlendOverride) {
        mixer.update(Math.min(dt,1/20));
        return;
      }
      const seat=state.seat;
      if(seat?.vehicle) {
        const b=seat.vehicle;
        const info=seat.info||{ position:[0,0,0] };
        const p=b.worldPoint(info.position[0],info.position[2]);
        const y=b.position.y+info.position[1]+(info.bodyOffsetY||0);
        state.position.x=p.x; state.position.y=y; state.position.z=p.z;
        state.velocity.x=0; state.velocity.y=0; state.velocity.z=0;
        state.speed=0; state.facing=b.heading+(info.facing||0);
        object.position.set(p.x,y,p.z);
        object.rotation.y=state.facing;
        // Steering and pedals drive the authored seated clips. Only a change of
        // clip is requested, so this costs nothing per frame once settled.
        if(seat.drivingClip) play(seat.drivingClip());
      }
      mixer.update(Math.min(dt,1/20));
      return;
    }
    // Bound the step so a long frame cannot tunnel through the world.
    const step=Math.min(dt,1/20);
    time+=step;
    mixer.update(step);

    const p=state.position, v=state.velocity;
    const forward=input.moveY||0, side=input.moveX||0;
    const magnitude=Math.min(1,Math.hypot(forward,side));

    // Desired world direction relative to the camera.
    // The boom places the camera at target + (sin(yaw), cos(yaw)) * distance and
    // looks back at LOFI, so the ground-projected view direction is its negative.
    const fx=-Math.sin(cam.yaw), fz=-Math.cos(cam.yaw);
    // Screen-right is the forward vector rotated -90 deg about +Y, i.e.
    //   R = cross(F, up) = (-F.z, 0, F.x)
    // Verified against the real camera basis at yaw 0, PI/2, PI and -PI/2. The
    // previous literal (-cos, sin) rotated the other way, which mirrored A and D.
    const rx=-fz, rz=fx;
    let wishX=fx*forward+rx*side;
    let wishZ=fz*forward+rz*side;
    const wishLen=Math.hypot(wishX,wishZ);
    if(wishLen>1e-4&&magnitude>0.01) {
      wishX/=wishLen; wishZ/=wishLen;
    } else { wishX=0; wishZ=0; }

    if(state.crouching&&input.crouch===false) state.crouching=false;
    if(input.crouchToggle) state.crouching=!state.crouching;
    // RUN wins on the shared PC/mobile record in this very update.
    if(input.sprint) state.crouching=false;

    // Three deliberate gaits: stick alone = walk, Shift = run, Shift held past
    // a moment = sprint. RUN automatically exits crouch.
    const maxSpeed=state.crouching?LOCO.crouch
      :(input.sprint?(state.sprintHeld>0.55?LOCO.sprint:LOCO.run):LOCO.walk);
    const speedScale=Math.max(1,Math.min(1.08,Number(movementScale())||1));
    // Track how long sprint has been held so it escalates smoothly.
    state.sprintHeld=input.sprint?(state.sprintHeld||0)+step:0;
    // Walking when the stick is only partly pushed keeps a natural gait.
    const targetSpeed=maxSpeed*speedScale*Math.min(1,magnitude);

    const wasGrounded=state.grounded;
    // Horizontal acceleration toward the wish velocity.
    const accel=(state.grounded?LOCO.accel:LOCO.accel*LOCO.airControl);
    const wantVX=wishX*targetSpeed, wantVZ=wishZ*targetSpeed;
    const dvx=wantVX-v.x, dvz=wantVZ-v.z;
    const dvLen=Math.hypot(dvx,dvz);
    const maxDv=accel*step;
    if(dvLen>maxDv&&dvLen>1e-6) {
      v.x+=dvx/dvLen*maxDv; v.z+=dvz/dvLen*maxDv;
    } else {
      // Decelerate faster than we accelerate.
      const dec=LOCO.decel*step;
      if(dvLen<=dec) { v.x=wantVX; v.z=wantVZ; }
      else { v.x+=dvx/dvLen*dec; v.z+=dvz/dvLen*dec; }
    }

    // Gravity + jump.
    if(input.jump&&state.grounded&&!state.crouching) {
      v.y=LOCO.jumpSpeed; state.grounded=false;
      play('jump',{ force:true });
    }
    if(!state.grounded) v.y+=LOCO.gravity*step;

    // Integrate horizontally with collisions.
    const oldX=p.x,oldZ=p.z;
    moveWithCollisions(v.x*step, v.z*step);
    const travelX=(p.x-oldX)/step,travelZ=(p.z-oldZ)/step;
    state.speed=Math.hypot(travelX,travelZ);

    // Vertical resolution against the terrain surface.
    // Standable surfaces (dock decks, bridge decks, aircraft wings) raise the
    // effective ground under the player. The probe only accepts a deck that is
    // close to the feet, so walking underneath one does not snap the player up.
    let ground=terrainY(p.x,p.z);
    if(platformProvider) {
      const deck=platformProvider(LOFI_RADIUS,p.y);
      if(deck!==null&&deck>ground&&deck<=p.y+0.55) ground=deck;
    }
    p.y+=v.y*step;
    if(p.y<=ground+0.001) {
      const wasAir=!state.grounded;
      p.y=ground; v.y=0; state.grounded=true;
      if(wasAir) {
        // Landing plays its absorb clip, then locomotion resumes.
        play('landing',{ force:true });
        state.landingUntil=time+0.30;
      }
    } else if(p.y>ground+0.02) {
      // Walking off a ledge: fall, but only past the ground probe.
      if(state.grounded&&p.y-ground>LOCO.stepUp) state.grounded=false;
      else if(state.grounded) p.y=ground;
    }
    if(!state.grounded&&v.y<-0.5) {
      // Keep the same effective surface for the landing probe; sampling raw
      // terrain again here can pull falling feet through a thin dock deck.
      const wy=ground;
      if(p.y-wy<LOCO.groundProbe&&p.y>wy) { p.y=wy; v.y=0; state.grounded=true; }
    }

    // Update the smoothed camera first: carried equipment follows the actual
    // reticle direction, not the target orbit yaw or the state of Fire/Aim.
    updateCamera(step);
    const viewX=cam.target.x-cam.current.x,viewZ=cam.target.z-cam.current.z;
    const viewFacing=equipmentFacing||cam.aimHeld;
    let turning=0;
    const desiredYaw=viewFacing?Math.atan2(viewX,viewZ):state.speed>0.2?Math.atan2(travelX,travelZ):state.facing;
    let dYaw=((desiredYaw-state.facing+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI;
    if(Math.abs(dYaw)>0.02) {
      turning=dYaw>0?1:-1;
      const maxTurn=LOCO.turnRate*step;
      if(viewFacing||Math.abs(dYaw)<=maxTurn) state.facing=desiredYaw;
      else state.facing+=Math.sign(dYaw)*maxTurn;
    }
    // A dismount hop lifts the whole body briefly; purely visual, and it cannot
    // affect the physics position because it is applied to the object only.
    let hopY = 0;
    if (state.dismountHop) {
      const h = state.dismountHop;
      const remaining = h.until - time;
      if (remaining <= 0) state.dismountHop = null;
      else {
        // Rising to the peak, then settling: one smooth arc.
        const t = 1 - Math.max(0, Math.min(1, remaining / 0.34));
        hopY = Math.sin(t * Math.PI) * h.peak;
      }
    }
    object.position.set(p.x, p.y + hopY, p.z);
    object.rotation.y=state.facing;

    // Animation selection.
    if(state.dead) { play('death'); syncClipRate(0); }
    else if(!state.grounded) { play(state.velocity.y>0.4?'airborne':'falling'); }
    else if(state.landingUntil&&time<state.landingUntil) { /* let landing finish */ }
    else {
      // Classify the real displacement in the MODEL's basis. Unarmed S
      // turns toward travel and walks forward; armed S faces the sight and
      // uses walkBack. A blocked body must not keep playing a running gait.
      const speed=state.speed;
      const localForward=speed>.01?(travelX*Math.sin(state.facing)+travelZ*Math.cos(state.facing))/speed:0;
      const localSide=speed>.01?(-travelX*Math.cos(state.facing)+travelZ*Math.sin(state.facing))/speed:0;
      const st=chooseLocomotion(localForward,localSide,speed,turning);
      play(st);
      syncClipRate(state.speed);
    }
    // Landing clip ends by returning to locomotion on its own.
    if(state.landingUntil&&time>=state.landingUntil) state.landingUntil=0;

  }

  // ---------- public API ----------
  return {
    object, state, cam, actions,
    get position(){ return state.position; },
    get heading(){ return state.facing; },
    spawn(x,z) {
      state.position.x=x; state.position.z=z;
      state.position.y=terrainY(x,z);
      state.velocity.x=state.velocity.y=state.velocity.z=0;
      state.grounded=true; state.dead=false;
      object.position.set(x,state.position.y,z);
      resetAimCamera();
      cam.target.x=x; cam.target.y=state.position.y+cam.height; cam.target.z=z;
      cam.current.x=x+Math.sin(cam.yaw)*cam.distance;
      cam.current.y=cam.target.y;
      cam.current.z=z+Math.cos(cam.yaw)*cam.distance;
      play('idle',{ force:true });
    },
    update, rotateCamera, zoomCamera, setAiming, setEquipmentFacing, resetAiming:resetAimCamera,
    setCrouch(v){ state.crouching=Boolean(v); },
    // ---------- scripted sequence seam (FrostLaunch) ----------
    // When enabled the locomotion/camera/gravity update is skipped: an external
    // sequence owns position, facing, clip choice and camera, while the mixer
    // and spawned character object stay owned here.
    setScripted(on) {
      const next=Boolean(on);
      if(next===scripted) return;
      if(next) {
        resetAimCamera();
        scripted=true;
        state.seated=false; state.seat=null; state.seatBlendOverride=false;
        state.velocity.x=0; state.velocity.y=0; state.velocity.z=0; state.speed=0;
        state.crouching=false; state.grounded=true; state.dead=false;
        state.landingUntil=0; state.dismountHop=null;
      } else {
        scripted=false;
        state.position.x=object.position.x;
        state.position.z=object.position.z;
        state.position.y=terrainY(object.position.x,object.position.z);
        state.facing=object.rotation.y;
        state.velocity.x=0; state.velocity.y=0; state.velocity.z=0; state.speed=0;
        state.grounded=true; state.crouching=false; state.landingUntil=0;
        object.rotation.set(0,state.facing,0,'YXZ');
        play('idle');
      }
    },
    get scripted(){ return scripted; },
    // Choose an authored clip while scripted (no-op if it is already playing).
    playClip(name,{ timeScale=1 }={}) {
      if(!STATES[name]) return;
      if(current.name!==name) play(name);
      if(current.action) current.action.setEffectiveTimeScale(Math.max(0.01,timeScale));
    },
    // Bind LOFI to a vehicle seat, or release him. While seated the controller
    // skips its own locomotion and keeps him pinned to the seat transform.
    // Bind LOFI to a seat, or release him. `clip` selects the authored pose:
    // the seated idle by default, or the entering/exiting transition.
    setSeated(on, vehicle=null, info=null, clip=null) {
      state.seated=Boolean(on);
      state.seat=on?{ vehicle, info }:null;
      if(on) {
        state.velocity.x=0; state.velocity.y=0; state.velocity.z=0;
        state.speed=0; state.crouching=false;
        // A cabin-scaled rider: a seat sized for the vehicle shrinks LOFI for
        // the ride (seat.riderScale) and the exit branch restores him 1:1.
        object.scale.setScalar(info?.riderScale||1);
        // A settled seat takes over from any in-flight blend.
        state.seatBlendOverride=false;
        // A vehicle declares its own pose: cars sit back, bikes straddle.
        play(clip || (vehicle?.type?.mount === 'straddle' ? 'rideIdle' : 'sitIdle'),
          { force:true });
      } else {
        state.seat=null;
        state.seatBlendOverride=false;
        object.scale.setScalar(1);
        play('idle',{ force:true });
      }
    },
    // Blend LOFI between the doorway (0) and the seat (1) while the entry clip
    // plays, so he steps in instead of teleporting. The clip pose supplies the
    // body shape; this only moves the whole character along the entry path.
    setSeatBlend(amount, vehicle) {
      if(!vehicle) return;
      // Hand transform control to the blend while a sequence is running.
      state.seatBlendOverride=true;
      const a=Math.min(1,Math.max(0,amount));
      const seat=vehicle.type.seat;
      const seatW=vehicle.worldPoint(seat.position[0],seat.position[2]);
      const doorW=vehicle.entryPoint();
      // Ease so most of the travel happens as he ducks in, not at the very end.
      const k=a*a*(3-2*a);
      const x=doorW.x+(seatW.x-doorW.x)*k;
      const z=doorW.z+(seatW.z-doorW.z)*k;
      // Height rises from the ground to the seat, matching the climb.
      const groundY=state.position.y;
      const seatY=vehicle.position.y+seat.position[1]+seat.bodyOffsetY;
      const y=groundY+(seatY-groundY)*k;
      state.position.x=x; state.position.y=y; state.position.z=z;
      const face=Math.atan2(seatW.x-doorW.x, seatW.z-doorW.z);
      const seatFacing=vehicle.heading+seat.facing;
      // Turn from facing the door to facing forward as he settles in.
      let d=((seatFacing-face+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI;
      state.facing=face+d*k;
      object.position.set(x,y,z);
      object.rotation.y=state.facing;
      // Keep the camera target with him so the view does not jump.
      cam.target.x=x; cam.target.y=y+cam.height; cam.target.z=z;
    },
    // Cross-fade to another authored vehicle clip while staying seated.
    setVehicleClip(name) {
      if(!state.seated) return;
      const map={ sitIdle:'sitIdle', sitLeft:'sitLeft', sitRight:'sitRight',
        sitAccel:'sitAccel', sitBrake:'sitBrake', entering:'entering',
        exiting:'exiting', rideIdle:'rideIdle' };
      const target=map[name];
      if(target) play(target);
    },
    // Progress of a one-shot vehicle clip, 0..1. Used to synchronize the door,
    // the camera hand-off and the control change with the actual animation.
    vehicleClipProgress() {
      const def=STATES[current.name];
      if(!def||def.loop) return 1;
      const action=actions.get(def.clip);
      if(!action) return 1;
      const dur=action.getClip()?.duration||0;
      if(dur<=0) return 1;
      return Math.min(1,Math.max(0,(action.time||0)/dur));
    },
    get vehicleClipName(){ return current.name; },
    get seated(){ return state.seated; },
    // Hide or restore the whole character. Enclosed vehicles hide LOFI while
    // driving so no part of him can clip the roof, windows or doors.
    setVisible(on) {
      object.visible = Boolean(on);
      state.hidden = !on;
    },
    get visible(){ return object.visible !== false; },
    // A short dismount hop: a brief vertical arc plus the landing clip, scaled by
    // how tall the vehicle is. Deliberately tiny - no cinematic sequence.
    playDismount(scale=1) {
      const s=Math.max(0,Math.min(1,scale));
      state.dismountHop={ phase:'rise', offset:0, peak:0.10+0.26*s, until:time+0.34 };
      play('landing',{ force:true });
    },
    get crouching(){ return state.crouching; },
    // Development-only triggers for clips whose gameplay does not exist yet.
    triggerHit(){ if(!state.dead) play('hit',{ force:true }); },
    triggerDeath(){ state.dead=true; play('death',{ force:true }); },
    revive(){ state.dead=false; play('idle',{ force:true }); },
    snapshot(){
      return {
        position:{ x:+state.position.x.toFixed(2), y:+state.position.y.toFixed(2), z:+state.position.z.toFixed(2) },
        velocity:{ x:+state.velocity.x.toFixed(2), y:+state.velocity.y.toFixed(2), z:+state.velocity.z.toFixed(2) },
        speed:+state.speed.toFixed(2), facing:+state.facing.toFixed(3),
        grounded:state.grounded, crouching:state.crouching, dead:state.dead,
        clip:current.name,
        scripted,
        camera:{ yaw:+cam.yaw.toFixed(3), pitch:+cam.pitch.toFixed(3), distance:+cam.distance.toFixed(2),
          aiming:cam.aimHeld,blend:+cam.aimBlend.toFixed(3),zoom:camera.zoom,
          position:camera.position.toArray?.(),
          bodyScreen:camera.isCamera?new THREE.Vector3(state.position.x,state.position.y+cam.height,state.position.z).project(camera).toArray():undefined },
        clips:[...actions.keys()],
      };
    },
    dispose() {
      mixer.stopAllAction();
      object.removeFromParent();
      scene.remove(object);
      actions.clear();
      character.dispose?.();
    },
  };
}
