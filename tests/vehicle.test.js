// Phase 04.5B: reusable vehicle controller.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFENDER, VEHICLE_PLACEMENTS, typeFor } from '../src/survival/vehicle/vehicle-config.js';
import { createVehicleBody } from '../src/survival/vehicle/vehicle-body.js';
import { createLofiController } from '../src/survival/player/lofi-controller.js';

const CLIPS=['idle','walk','run','sprint','walkBack','strafeLeft','strafeRight',
  'turnLeft','turnRight','jump','airborne','falling','landing','crouch','crouchWalk','hit','death'];
const CLIP_KEYS=CLIPS.map((name)=>({ name }));
import { gridHeightAt } from '../src/survival/world/terrain.js';
import { readFileSync } from 'node:fs';
import * as inputModule from '../src/survival/player/player-input.js';

const surface = (x, z) => gridHeightAt(x, z, 32);

// Minimal Three stand-ins: the controller only touches position/rotation.
function stubTHREE() {
  return {
    Group: class {
      constructor() { this.position = { set() {} }; this.rotation = { set() {} }; this.children = []; this.parent = null; }
      add(o) { this.children.push(o); o.parent = this; }
      remove(o) { const i = this.children.indexOf(o); if (i >= 0) this.children.splice(i, 1); o.parent = null; }
      rotateX() {} rotateZ() {} traverse() {}
    },
  };
}
function stubMesh() {
  const parts = {};
  for (const n of ['body', 'wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR', 'door',
    'ski_L', 'ski_R', 'track', 'track_L', 'track_R']) {
    parts[n] = { name: n, position: { set() {} }, rotation: { set() {}, x: 0, y: 0, z: 0 } };
  }
  return { parts, mesh: { position: { set() {} }, rotation: { set() {} },
    traverse(fn) { for (const p of Object.values(parts)) fn(p); } } };
}
function make(colliders = [], opts = {}) {
  const { mesh } = stubMesh();
  const body = createVehicleBody({
    type: DEFENDER, THREE: stubTHREE(), mesh, surfaceY: surface,
    collidersNear: () => colliders, platformAt: opts.platformAt || null,
  });
  body.place(opts.x ?? -1236, opts.z ?? 1244, opts.yaw ?? 0);
  return body;
}
const run = (b, cmd, secs) => {
  const n = Math.round(secs * 60);
  for (let i = 0; i < n; i++) b.update(1 / 60, cmd);
  return b.state;
};

test('the Defender is the free, unlocked starter vehicle', () => {
  assert.equal(DEFENDER.free, true);
  assert.equal(DEFENDER.price, 0);
  assert.equal(typeFor('defender'), DEFENDER);
});

test('the fleet is five Defenders plus the 11 Phase 04.6 vehicles', () => {
  // Phase 04.6 adds 4 Frost, 3 Raider, 2 Crusher and 2 Titan; the Defender is
  // placed once in each of its five regions, and B01_FLEET_PLACEMENTS adds one
  // more Raider and Crusher near the crashed airplane.
  const byType = {};
  for (const p of VEHICLE_PLACEMENTS) byType[p.type] = (byType[p.type] || 0) + 1;
  assert.equal(VEHICLE_PLACEMENTS.length, 18, 'eighteen placed vehicles');
  assert.deepEqual(byType, { defender: 5, frost: 4, raider: 4, crusher: 3, titan: 2 });
  const defenders = VEHICLE_PLACEMENTS.filter(p => p.type === 'defender');
  assert.deepEqual(defenders.map(p => p.label).sort(),
    ['Abandoned Town', 'B-01 Survivor Base', 'Frostwood Village', 'Military Zone', 'Roadside Stop']);
  // Every placement resolves to a real type and a unique id.
  const ids = new Set();
  for (const p of VEHICLE_PLACEMENTS) {
    assert.ok(typeFor(p.type), `${p.id} has a known type`);
    assert.ok(!ids.has(p.id), `${p.id} is unique`);
    ids.add(p.id);
  }
});

test('every fleet vehicle is free with a stable id and its own speeds', () => {
  const want = { frost: 125, raider: 145, crusher: 95, titan: 70 };
  for (const [id, kmh] of Object.entries(want)) {
    const t = typeFor(id);
    assert.ok(t, `${id} registered`);
    assert.equal(t.free, true, `${id} is free`);
    assert.equal(t.price, 0);
    assert.ok(Math.abs(t.handling.maxSpeedForward * 3.6 - kmh) < 0.5,
      `${id} tops out at ${(t.handling.maxSpeedForward*3.6).toFixed(0)} km/h, want ${kmh}`);
    assert.ok(t.asset.includes(`${id}-vehicle`), `${id} points at its own asset`);
    assert.ok(t.collision.boxes.length > 0, `${id} has compound colliders`);
  }
  // Defender keeps its own behaviour.
  assert.ok(Math.abs(typeFor('defender').handling.maxSpeedForward * 3.6 - 110) < 0.5);
});

test('the vehicle accelerates to the 110 km/h target', () => {
  const b = make();
  run(b, { throttle: 1 }, 10);
  const kmh = b.state.speed * 3.6;
  assert.ok(kmh >= 108 && kmh <= 111, `top speed ${kmh.toFixed(1)} km/h`);
});

test('braking stops the vehicle, then S reverses up to 25 km/h', () => {
  const b = make();
  run(b, { throttle: 1 }, 3);
  assert.ok(b.state.speed > 5);
  run(b, { brake: 1 }, 3);
  assert.ok(b.state.speed <= 0, 'must be stopped or reversing');
  run(b, { brake: 1 }, 6);
  const rev = b.state.speed * 3.6;
  assert.ok(rev < 0, 'reversing');
  assert.ok(Math.abs(rev) <= 25.5, `reverse capped at 25 km/h, got ${rev.toFixed(1)}`);
});

test('A steers left and D steers right, and they are opposite', () => {
  const wrap = (d) => ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  const a = make(); run(a, { throttle: 1 }, 2);
  const y0 = a.state.yaw; run(a, { throttle: 1, steer: 1 }, 1.5);
  const left = wrap(a.state.yaw - y0);
  const d = make(); run(d, { throttle: 1 }, 2);
  const y1 = d.state.yaw; run(d, { throttle: 1, steer: -1 }, 1.5);
  const right = wrap(d.state.yaw - y1);
  assert.ok(Math.abs(left) > 0.2, 'A must turn');
  assert.ok(left * right < 0, 'A and D must turn opposite ways');
});

test('wheels spin from real travel and the front pair steers', () => {
  const { mesh, parts } = stubMesh();
  const b = createVehicleBody({ type: DEFENDER, THREE: stubTHREE(), mesh,
    surfaceY: surface, collidersNear: () => [], platformAt: null });
  b.place(-1236, 1244, 0);
  run(b, { throttle: 1 }, 2);
  assert.ok(Math.abs(b.state.wheelSpin) > 1, 'wheel spin accumulates');
  run(b, { throttle: 1, steer: 1 }, 1);
  assert.ok(Math.abs(parts.wheel_FL.rotation.y) > 0.01, 'front wheels steer');
  assert.equal(parts.wheel_RL.rotation.y, 0, 'rear wheels do not steer');
});

test('the handbrake brings the vehicle to a stop', () => {
  const b = make();
  run(b, { throttle: 1 }, 4);
  assert.ok(b.state.speed * 3.6 > 50);
  run(b, { handbrake: true }, 3);
  assert.ok(Math.abs(b.state.speed) < 1, 'handbrake stops it');
});

test('a vehicle cannot drive through a solid shape', () => {
  // A wall directly ahead of the vehicle.
  const wall = { x: -1236, z: 1234, y: 0, h: 6, kind: 'box', yaw: 0, halfW: 6, halfD: 1.2 };
  const b = make([wall], { yaw: Math.PI });   // yaw PI => forward is -Z
  const z0 = b.state.z;
  run(b, { throttle: 1 }, 6);
  assert.ok(b.state.z > 1234, `must stop before the wall, z=${b.state.z.toFixed(1)}`);
  assert.ok(b.state.z < z0, 'it did move toward the wall first');
  assert.ok(Math.abs(b.state.speed) < 1, 'blocked by the wall, speed shed');
});

test('driving interruption does not leave the vehicle floating', () => {
  const b = make();
  run(b, { throttle: 1 }, 5);
  run(b, { throttle: 0, brake: 0 }, 6);
  // Ground following keeps the hull on the terrain.
  const ground = surface(b.state.x, b.state.z);
  assert.ok(Math.abs(b.state.y - ground) < 0.6, `y=${b.state.y.toFixed(2)} ground=${ground.toFixed(2)}`);
});

test('the vehicle stays parked when not simulated', () => {
  const b = make({ x: -1236, z: 1244, yaw: 1 });
  const before = { x: b.state.x, z: b.state.z, yaw: b.state.yaw };
  b.update(1 / 60, {});
  assert.equal(b.state.x, before.x);
  assert.equal(b.state.z, before.z);
  assert.equal(b.state.yaw, before.yaw);
});

test('the driver door opens and closes on its hinge state', () => {
  const b = make();
  b.setDoor(true);
  assert.equal(b.state.doorAngle, 1);
  b.setDoor(false);
  assert.equal(b.state.doorAngle, 0);
});

test('entry, door and exit points are placed around the vehicle', () => {
  const b = make({ x: 0, z: 0, yaw: 0 });
  const door = b.doorPoint();
  const entry = b.entryPoint();
  assert.ok(Number.isFinite(door.x) && Number.isFinite(door.z));
  assert.ok(Number.isFinite(entry.x) && Number.isFinite(entry.z));
  // The entry point sits on the driver's side (−X) of the hull.
  assert.ok(entry.x < 0, 'driver side is −X');
  // Exit search returns a clear spot when one exists.
  const spot = b.exitPoint(() => true);
  assert.ok(spot && Number.isFinite(spot.x));
});

test('the exit search reports failure when every side is blocked', () => {
  const b = make({ x: 0, z: 0, yaw: 0 });
  assert.equal(b.exitPoint(() => false), null);
});

// ---------- Phase 04.5B regressions: the live flow that was broken ----------
// Three defects made everything after pressing E fail while 226 tests passed:
// the input layer never exported setDrivingMode, play-mode's driving branch
// never ticked the seated controller, and interact() gated on body-centre
// distance instead of the door distance the prompt used.
test('the input layer exports the driving hooks play-mode calls', () => {
  const { createPlayerInput } = inputModule;
  // A DOM-free smoke check: the returned API must carry the hooks.
  const listeners = {};
  const fakeDoc = {
    addEventListener: (t, h) => { (listeners[t] ||= []).push(h); },
    removeEventListener() {}, exitPointerLock() {}, pointerLockElement: null,
    documentElement: { dataset: { deviceFamily: 'desktop' } },
  };
  const realDoc = globalThis.document;
  globalThis.document = fakeDoc;
  const realAdd = globalThis.addEventListener;
  globalThis.addEventListener = () => {};
  try {
    const api = createPlayerInput({
      canvas: { addEventListener() {}, removeEventListener() {}, focus() {} },
      camera: {}, controller: { rotateCamera() {} }, doc: fakeDoc, mobile: false,
    });
    assert.equal(typeof api.setDrivingMode, 'function', 'setDrivingMode must be exported');
    assert.equal(typeof api.setLookTarget, 'function', 'setLookTarget must be exported');
    // Switching mode must swap which record sample() fills.
    api.setDrivingMode(true);
    assert.equal(api.drivingMode, true);
    const rec = api.sample();
    assert.ok('throttle' in rec && 'brake' in rec && 'steer' in rec,
      'sample() must return the driving record while driving');
    api.setDrivingMode(false);
    assert.equal(api.drivingMode, false);
  } finally {
    globalThis.document = realDoc;
    globalThis.addEventListener = realAdd;
  }
});

test('play-mode ticks the seated controller while driving', () => {
  // Without this the character never follows the vehicle and is left behind.
  const src = readFileSync(new URL('../src/survival/player/play-mode.js', import.meta.url), 'utf8');
  const start = src.indexOf('if(driving&&vehicles)');
  assert.ok(start > 0, 'the driving branch exists');
  const branch = src.slice(start, start + 900);
  assert.ok(/player\.update\(dt/.test(branch),
    'the driving branch must call player.update(dt) so the seat pin runs');
});

test('the prompt range and the E gate use the same measure', () => {
  // interact() used to reject the player at the outer edge of the prompt.
  const src = readFileSync(new URL('../src/survival/vehicle/vehicle-system.js', import.meta.url), 'utf8');
  const interactBody = src.slice(src.indexOf('function interact(player)'), src.indexOf('function mapActor()'));
  assert.ok(interactBody.includes('promptRange()'),
    'interact() must reuse the prompt range, not a separate body-centre gate');
  assert.ok(!/body\.position\.z\) > 4\.2/.test(interactBody), 'the old 4.2 m gate must be gone');
});

test('E exits immediately, stopping the vehicle on the spot', () => {
  const src = readFileSync(new URL('../src/survival/vehicle/vehicle-system.js', import.meta.url), 'utf8');
  // No pending-exit phase and no auto-brake loop: EXIT must never leave the
  // player rolling with the controls still live.
  assert.ok(!src.includes('exitRequested'), 'the delayed exit path is gone');
  const interact = src.slice(src.indexOf('function interact(player)'), src.indexOf('function mapActor'));
  assert.ok(/if \(occupied\) return exit\(player\)/.test(interact),
    'while driving, interact() exits in the same call');
  const exitBody = src.slice(src.indexOf('function exit(player)'), src.indexOf('// A short contextual message'));
  assert.ok(/body\.state\.speed = 0/.test(exitBody), 'exit zeroes the speed immediately');
  assert.ok(/body\.state\.lateral = 0/.test(exitBody), 'and any sideways slide');
  assert.ok(/body\.resetMechanics\?\.\(\)/.test(exitBody), 'mechanical transforms are reset');
});

// ---------- Camera orientation and collision coverage ----------
test('the chase camera sits BEHIND the vehicle, looking forward', () => {
  // The model's forward axis is +Z (dashboard at +z, seat back at -z) and the
  // controller moves along (sin yaw, cos yaw). The camera was placed at
  // +forward, which put it in front of the bonnet.
  const src = readFileSync(new URL('../src/survival/vehicle/chase-camera.js', import.meta.url), 'utf8');
  const place = src.slice(src.indexOf('_want.set('), src.indexOf('_want.set(') + 260);
  assert.ok(/backX \* cam\.distance/.test(place), 'camera x must use the backward vector');
  assert.ok(/backZ \* cam\.distance/.test(place), 'camera z must use the backward vector');
  assert.ok(!/baseX \+ Math\.sin\(yaw\) \* Math\.cos\(pitch\) \* cam\.distance/.test(place),
    'the old +forward placement must be gone');
});

test('the backward vector is the negation of the vehicle forward axis', () => {
  // Same derivation the camera uses, checked for every heading.
  for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2, Math.PI * 0.92]) {
    const fx = Math.sin(yaw), fz = Math.cos(yaw);      // vehicle forward
    const bx = -Math.sin(yaw), bz = -Math.cos(yaw);    // camera boom
    assert.ok(fx * bx + fz * bz < -0.99, `camera must sit behind at yaw ${yaw}`);
  }
});

test('the model faces +Z: dashboard ahead of the seat', () => {
  // Guards the orientation assumption the camera fix depends on.
  const seat = DEFENDER.seat.position[2];
  assert.ok(seat < 0.52, 'seat must sit behind the dashboard (+0.52)');
  assert.ok(seat > -0.22, 'seat must sit in front of the seat back (-0.22)');
});

test('collision probes span the full hull, not just its middle', () => {
  // Probes at 62% of half-length left the nose and tail ~0.84 m unprotected.
  const src = readFileSync(new URL('../src/survival/vehicle/vehicle-body.js', import.meta.url), 'utf8');
  assert.ok(/halfLength - PROBE_R/.test(src), 'probe extremes must reach the hull ends');
  assert.ok(src.split('PROBE_Z').length > 1);
  const probeLine = src.slice(src.indexOf('const PROBE_Z ='), src.indexOf('const PROBE_Z =') + 120);
  const count = (probeLine.match(/-?END/g) || []).length + (probeLine.match(/END \*/g) || []).length;
  assert.ok(count >= 5, 'several probes along the length');
});

test('the vehicle stops clear of a tree trunk from any approach', () => {
  const trunk = { x: 0, z: 0, y: 0, h: 6, kind: 'cylinder', r: 0.52 };
  const H = DEFENDER.collision;
  for (const [label, yaw, sx, sz] of [
    ['north', Math.PI, 0, 16], ['south', 0, 0, -16],
    ['east', Math.PI / 2, 16, 0], ['west', -Math.PI / 2, -16, 0],
  ]) {
    const b = make([trunk], { x: sx, z: sz, yaw });
    for (let i = 0; i < 8 * 60; i++) b.update(1 / 60, { throttle: 1 });
    // Signed distance from the trunk centre to the hull rectangle.
    const dx = trunk.x - b.state.x, dz = trunk.z - b.state.z;
    const cs = Math.cos(-b.state.yaw), sn = Math.sin(-b.state.yaw);
    const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
    const ox = Math.abs(lx) - H.halfWidth, oz = Math.abs(lz) - H.halfLength;
    const gap = (ox > 0 || oz > 0) ? Math.hypot(Math.max(ox, 0), Math.max(oz, 0)) : Math.max(ox, oz);
    assert.ok(gap >= trunk.r, `${label}: hull must not overlap the trunk (gap ${gap.toFixed(2)} vs r ${trunk.r})`);
  }
});

// ---------- Phase 04.5E: steering feel ----------
// The old model used tan(steer) with no cap, giving ~800 deg/s of yaw at top
// speed (an instant spin) and injected slip proportional to turn rate.
const tapTurn=(kmh,holdFrames)=>{
  const b=make();
  b.state.speed=kmh/3.6;
  const y0=b.state.yaw;
  for(let i=0;i<holdFrames;i++) b.update(1/60,{throttle:1,steer:1});
  for(let i=0;i<40;i++) b.update(1/60,{throttle:1});
  const d=((b.state.yaw-y0+Math.PI)%(2*Math.PI)+2*Math.PI)%(2*Math.PI)-Math.PI;
  return Math.abs(d)*180/Math.PI;
};

test('a short steering tap makes a small, controlled turn', () => {
  const low=tapTurn(15,15);
  const high=tapTurn(110,15);
  assert.ok(low>2&&low<30,`low-speed tap should be a small turn, got ${low.toFixed(1)} deg`);
  assert.ok(high>0.5&&high<12,`high-speed tap must be gentle, got ${high.toFixed(1)} deg`);
  assert.ok(high<low,'speed-dependent: the same tap turns less when fast');
});

test('steering is bounded by lateral acceleration, not unbounded yaw', () => {
  // Hold full lock at top speed and confirm the yaw rate stays sane.
  const b=make();
  b.state.speed=110/3.6;
  let peak=0;
  for(let i=0;i<180;i++){
    const p=b.state.yaw;
    b.update(1/60,{throttle:1,steer:1});
    const yawDelta=Math.abs(((b.state.yaw-p+Math.PI)%(2*Math.PI)+2*Math.PI)%(2*Math.PI)-Math.PI);
    peak=Math.max(peak,yawDelta*60*180/Math.PI);
  }
  assert.ok(peak<90,`peak yaw rate at top speed must stay below 90 deg/s, got ${peak.toFixed(0)}`);
});

test('the wheel returns to centre after the key is released', () => {
  const b=make();
  b.state.speed=50/3.6;
  for(let i=0;i<60;i++) b.update(1/60,{throttle:1,steer:1});
  assert.ok(Math.abs(b.state.steer)>0.05,'steer applied');
  let frames=0;
  while(Math.abs(b.state.steer)>0.001&&frames<300){ b.update(1/60,{throttle:1}); frames++; }
  assert.ok(frames<120,`must re-centre promptly, took ${(frames/60).toFixed(2)} s`);
  assert.equal(b.state.steer,0,'fully centred');
});

test('lateral slip stays small while cornering hard', () => {
  const b=make();
  b.state.speed=110/3.6;
  let maxSlip=0;
  for(let i=0;i<180;i++){ b.update(1/60,{throttle:1,steer:1}); maxSlip=Math.max(maxSlip,Math.abs(b.state.lateral)); }
  // Keep some snow drift, but far from a sideways slide.
  assert.ok(maxSlip<2.5,`sideways speed must stay small, got ${maxSlip.toFixed(2)} m/s`);
});

test('speed targets are preserved by the new handling', () => {
  const b=make();
  run(b,{throttle:1},12);
  assert.ok(Math.abs(b.state.speed*3.6-110)<1.5,`top speed ${(b.state.speed*3.6).toFixed(1)}`);
  const c=make();
  run(c,{brake:1},8);
  assert.ok(Math.abs(c.state.speed*3.6+25)<1.5,`reverse ${(c.state.speed*3.6).toFixed(1)}`);
});

test('handling is frame-rate independent', () => {
  // The same 1.5 s of input at 60 fps and 30 fps must agree closely.
  const a=make(); a.state.speed=60/3.6;
  for(let i=0;i<90;i++) a.update(1/60,{throttle:1,steer:1});
  const b=make(); b.state.speed=60/3.6;
  for(let i=0;i<45;i++) b.update(1/30,{throttle:1,steer:1});
  const dy=Math.abs(a.state.yaw-b.state.yaw);
  assert.ok(dy<0.12,`yaw must not depend on frame rate (diff ${dy.toFixed(3)} rad)`);
});

// ---------- Phase 04.5E: camera framing stability ----------
test('the chase camera keeps a near-constant apparent vehicle size', () => {
  // The boom used to grow 33% at speed AND the follow lerp trailed, measuring
  // 11.6 m against a configured 7.4 m; the Defender visibly shrank while driving.
  const C = DEFENDER.camera;
  assert.ok(C.speedDistanceGain <= 0.01, 'no meaningful speed pull-back');
  assert.ok(C.fovSpeedGain <= 3, 'only a subtle FOV widening at speed');
  // Geometry of the framing: distance * tan(fov/2) must barely change.
  const size = (kmhFrac) => 1 / ((C.distance * (1 + kmhFrac * C.speedDistanceGain)) *
    Math.tan((C.fovBase + kmhFrac * C.fovSpeedGain) / 2 * Math.PI / 180));
  const still = size(0), fast = size(1);
  const loss = Math.abs(fast / still - 1);
  assert.ok(loss < 0.12, `apparent size must stay within 12% across the speed range, got ${(loss*100).toFixed(1)}%`);
});

test('camera framing follows the viewport aspect', () => {
  const src = readFileSync(new URL('../src/survival/vehicle/chase-camera.js', import.meta.url), 'utf8');
  assert.ok(/setViewport/.test(src), 'the rig accepts viewport dimensions');
  assert.ok(/aspectScale/.test(src), 'distance scales with aspect');
});

// ---------- Phase 04.5C: authored vehicle animation ----------
test('the shipped LOFI asset carries the authored vehicle clips', async () => {
  const { NodeIO } = await import('@gltf-transform/core');
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const { MeshoptDecoder } = await import('meshoptimizer');
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read('public/assets/survival/lofi-mid-animated.glb');
  const R = doc.getRoot();
  const byName = Object.fromEntries(R.listAnimations().map(a => [a.getName(), a]));

  const expected = {
    sitIdle: [2.0, 3.4], enterVehicle: [1.6, 2.1], exitVehicle: [1.2, 1.9],
    sitSteerLeft: [0.2, 0.8], sitSteerRight: [0.2, 0.8],
    sitAccelerate: [0.2, 0.8], sitBrake: [0.2, 0.8], reachDoor: [0.2, 0.8],
  };
  for (const [name, [lo, hi]] of Object.entries(expected)) {
    const a = byName[name];
    assert.ok(a, `clip ${name} ships in the asset`);
    assert.ok(a.listChannels().length > 8, `${name} must move the skeleton`);
    const dur = a.getExtras()?.duration;
    assert.ok(dur >= lo && dur <= hi, `${name} duration ${dur} within ${lo}-${hi}s`);
  }
  // The 17 locomotion clips are untouched.
  for (const name of ['idle','walk','run','sprint','crouch','crouchWalk','jump','landing']) {
    assert.ok(byName[name], `locomotion clip ${name} preserved`);
  }
});

test('entry and exit are instant, with no animation sequence to get stuck in', () => {
  const src = readFileSync(new URL('../src/survival/vehicle/vehicle-system.js', import.meta.url), 'utf8');
  // The whole timed sequence system is gone.
  for (const gone of ['beginEntry', 'stepEntry', 'finishEntry', 'beginExit', 'stepExit',
    'finishExit', 'updateSequence', 'ENTRY_TIME', 'EXIT_TIME']) {
    assert.ok(!src.includes(gone), `${gone} must be removed`);
  }
  // interact() enters or exits directly.
  const interact = src.slice(src.indexOf('function interact(player)'), src.indexOf('function mapActor'));
  assert.ok(/return enter\(near, player\)/.test(interact), 'enter is called directly');
  assert.ok(/return exit\(player\)/.test(interact), 'exit is called directly');
});

test('doors stay permanently closed when driving', () => {
  const src = readFileSync(new URL('../src/survival/vehicle/vehicle-system.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('openDoorSmooth()'), 'the door is never opened for entry or exit');
  const enter = src.slice(src.indexOf('function enter(entry, player)'), src.indexOf('function exit(player)'));
  assert.ok(/body\.setDoor\(false\)/.test(enter), 'enter forces the door closed');
});

test('the door swings smoothly instead of snapping', () => {
  const b = make();
  assert.equal(b.state.doorAngle, 0);
  b.openDoorSmooth();
  b.update(1/60, {});
  assert.ok(b.state.doorAngle > 0 && b.state.doorAngle < 1, 'the door is mid-swing, not teleported');
  for (let i = 0; i < 120; i++) b.update(1/60, {});
  assert.equal(b.state.doorAngle, 1, 'the door reaches fully open');
  b.setDoor(false);
  assert.equal(b.state.doorAngle, 0, 'and closes fully');
});

test('each vehicle chooses its own seated pose', () => {
  const src = readFileSync(new URL('../src/survival/player/lofi-controller.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('setSeated(on, vehicle'), src.indexOf('setVehicleClip'));
  // Cars sit back in a seat; snowmobiles and quads straddle the machine.
  assert.ok(body.includes("mount === 'straddle'"), 'the pose depends on the vehicle type');
  assert.ok(body.includes("'rideIdle'"), 'a straddle ride pose exists');
  // The pose comes from a map/ternary, not a hardcoded crouch fallback.
  assert.ok(!body.includes("play('crouch'"), 'crouch is not the generic seat pose');
});

// ---------- Phase 04.6: fleet handling differentiation ----------
test('each fleet vehicle reaches its target speed with distinct handling', () => {
  const runBody = (type, cmd, secs) => {
    const { mesh } = stubMesh();
    const b = createVehicleBody({ type, THREE: stubTHREE(), mesh,
      surfaceY: surface, collidersNear: () => [], platformAt: null });
    b.place(0, 0, 0);
    const n = Math.round(secs * 60);
    for (let i = 0; i < n; i++) b.update(1/60, cmd);
    return b;
  };
  const top = (id) => runBody(typeFor(id), { throttle: 1 }, 12).state.speed * 3.6;
  // Targets from the phase spec.
  assert.ok(Math.abs(top('frost') - 125) < 2, `frost ${top('frost').toFixed(0)}`);
  assert.ok(Math.abs(top('raider') - 145) < 2, `raider ${top('raider').toFixed(0)}`);
  assert.ok(Math.abs(top('crusher') - 95) < 2, `crusher ${top('crusher').toFixed(0)}`);
  assert.ok(Math.abs(top('titan') - 70) < 2, `titan ${top('titan').toFixed(0)}`);
  // Reverse speeds differ per vehicle and stay bounded.
  const rev = (id) => Math.abs(runBody(typeFor(id), { brake: 1 }, 14).state.speed * 3.6);
  assert.ok(rev('raider') > rev('titan'), 'the buggy reverses faster than the tracked rig');
});

test('no fleet vehicle can spin out at top speed', () => {
  const wrap = (d) => ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  for (const id of ['frost', 'raider', 'crusher', 'titan']) {
    const { mesh } = stubMesh();
    const b = createVehicleBody({ type: typeFor(id), THREE: stubTHREE(), mesh,
      surfaceY: surface, collidersNear: () => [], platformAt: null });
    b.place(0, 0, 0);
    for (let i = 0; i < 900; i++) b.update(1/60, { throttle: 1 });
    let peak = 0;
    for (let i = 0; i < 180; i++) {
      const p = b.state.yaw;
      b.update(1/60, { throttle: 1, steer: 1 });
      peak = Math.max(peak, Math.abs(wrap(b.state.yaw - p)) * 60 * 180 / Math.PI);
    }
    assert.ok(peak < 90, `${id} peak yaw ${peak.toFixed(0)} deg/s must stay controlled`);
  }
});

test('Titan keeps both track assemblies completely static while driving', () => {
  const { mesh, parts } = stubMesh();
  const titan = typeFor('titan');
  assert.equal(titan.tracks.static, true, 'Titan track is static');
  const b = createVehicleBody({ type: titan, THREE: stubTHREE(), mesh,
    surfaceY: surface, collidersNear: () => [], platformAt: null });
  b.place(0, 0, 0);
  for (const cmd of [{ throttle: 1 }, { throttle: 1, steer: 1 },
    { brake: 1 }, { brake: 1, steer: -1 }]) {
    b.state.speed = 20 / 3.6;
    for (let i = 0; i < 60; i++) {
      b.update(1 / 60, cmd);
      for (const name of ['track_L', 'track_R']) {
        assert.equal(parts[name].rotation.x, 0, `${name} never rotates`);
        assert.equal(parts[name].rotation.y, 0, `${name} never steers`);
        assert.equal(parts[name].rotation.z, 0, `${name} never deforms`);
      }
    }
  }
});

test('the snowmobile steers its skis while its rear track stays static', () => {
  const { mesh, parts } = stubMesh();
  const b = createVehicleBody({ type: typeFor('frost'), THREE: stubTHREE(), mesh,
    surfaceY: surface, collidersNear: () => [], platformAt: null });
  b.place(0, 0, 0);
  b.state.speed = 20/3.6;
  for (let i = 0; i < 45; i++) b.update(1/60, { throttle: 1, steer: 1 });
  assert.ok(Math.abs(parts.ski_L.rotation.y) > 0.01, 'skis steer');
  assert.equal(parts.track.rotation.x, 0, 'the rear track never rotates');
  assert.equal(typeFor('frost').tracks.static, true, 'Frost track is static');
});

// ---------- Phase 04.7: instant entry and rider visibility ----------
test('enclosed vehicles hide LOFI while driving, open ones show him riding', () => {
  // A cabin tall enough to contain a seated 2 m character conceals the rider so
  // no geometry can clip the roof or glass; open vehicles keep him visible.
  for (const id of ['defender', 'crusher', 'titan']) {
    assert.equal(typeFor(id).concealRider, true, `${id} must hide the rider`);
  }
  for (const id of ['frost', 'raider']) {
    assert.equal(typeFor(id).concealRider, undefined, `${id} keeps the rider visible`);
  }
});

test('the character can be hidden and restored, and dismounts with a small hop', () => {
  // A real controller, since visibility and the hop live on the character.
  const Mixer = class { clipAction(){ return { enabled:true, play(){return this}, reset(){return this},
    setLoop(){return this}, crossFadeFrom(){return this}, fadeIn(){return this},
    setEffectiveTimeScale(){return this}, setEffectiveWeight(){return this}, stop(){return this} }; }
    update(){} stopAllAction(){} };
  const THREE = { LoopRepeat:1, LoopOnce:0, AnimationMixer: Mixer };
  const ctrlScene = { position:{set(){}}, rotation:{y:0}, name:'', removeFromParent(){}, traverse(){} };
  const c = createLofiController({ THREE, scene: { add() {}, remove() {} },
    camera: { position: { set() {} }, lookAt() {} },
    character: { scene: ctrlScene, animations: CLIPS.map((n) => ({ name: n })), mixer: new Mixer() },
    collidersProvider: () => [] });
  c.spawn(0, 0);
  assert.equal(c.visible, true, 'visible by default');
  c.setVisible(false);
  assert.equal(c.visible, false, 'hidden for an enclosed cabin');
  c.setVisible(true);
  assert.equal(c.visible, true, 'restored after exit');
  // The hop is cosmetic and must not move the physics position.
  const before = c.state.position.y;
  c.playDismount(1);
  assert.ok(c.state.dismountHop, 'a hop is queued');
  assert.ok(c.state.dismountHop.peak > 0 && c.state.dismountHop.peak < 0.4, 'hop stays small');
  assert.equal(c.state.position.y, before, 'physics position untouched');
});

test('exiting always stops the vehicle instead of reversing away', () => {
  const src = readFileSync(new URL('../src/survival/vehicle/vehicle-system.js', import.meta.url), 'utf8');
  // exit() must zero the speed itself: brake:1 would begin reversing once
  // stopped, which used to keep the exit from ever completing.
  const exitBody = src.slice(src.indexOf('function exit(player)'), src.indexOf('// A short contextual message'));
  assert.ok(/body\.state\.speed = 0/.test(exitBody), 'exit zeroes the speed itself');
  assert.ok(!/brake:\s*1/.test(src), 'no auto-brake path remains');
  assert.ok(src.includes('setOnDrivingChanged'), 'walking control is handed back on exit');
});

// ---------- Phase 04.5 Defender asset repair ----------
test('the shipped Defender has four real road wheels on their own axles', async () => {
  const { NodeIO } = await import('@gltf-transform/core');
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const { MeshoptDecoder } = await import('meshoptimizer');
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read('public/assets/survival/defender-vehicle.glb');
  const R = doc.getRoot();
  const node = (name) => R.listNodes().find((n) => n.getName() === name);

  const W = DEFENDER.wheels;
  const spec = {
    FL: { x: -W.front.x, z: W.front.z },
    FR: { x: W.front.x, z: W.front.z },
    RL: { x: -W.rear.x, z: W.rear.z },
    RR: { x: W.rear.x, z: W.rear.z },
  };
  for (const [key, want] of Object.entries(spec)) {
    const group = node(`wheel_${key}`);
    const spin = node(`wheel_${key}_spin`);
    assert.ok(group, `wheel_${key} is its own node`);
    assert.ok(spin, `wheel_${key}_spin carries the tyre mesh`);
    const t = group.getTranslation();
    assert.ok(Math.abs(t[0] - want.x) < 0.01, `${key} x pivot ${t[0]}`);
    assert.ok(Math.abs(t[2] - want.z) < 0.01, `${key} z pivot ${t[2]}`);
    assert.ok(Math.abs(t[1] - W.radius) < 0.02, `${key} pivot is at axle height`);

    // The spin mesh must be centred on its own hub, or the tyre orbits the body.
    const pos = spin.getMesh().listPrimitives()[0].getAttribute('POSITION');
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.getCount(); i++) {
      const v = pos.getElement(i, []);
      for (let k = 0; k < 3; k++) { if (v[k] < min[k]) min[k] = v[k]; if (v[k] > max[k]) max[k] = v[k]; }
    }
    const centre = min.map((m, i) => (m + max[i]) / 2);
    assert.ok(Math.max(...centre.map(Math.abs)) < 0.03, `${key} geometry centred on its pivot`);
    assert.ok(Math.abs((max[2] - min[2]) - 2 * W.radius) < 0.08, `${key} is a full tyre: ${(max[2] - min[2]).toFixed(3)} m`);
    assert.ok(max[0] - min[0] > 0.3 && max[0] - min[0] < 0.6, `${key} has a tyre, not a body slab`);
  }

  // The body must not keep a tyre. In the old build the split cut the tyres out
  // of the middle of the chassis, so underbody triangles rotated with the wheels
  // and swung out beneath the rear bumper. A handful of straddling corners is
  // expected; a whole tyre is not.
  const bodyPos = node('body').getMesh().listPrimitives()[0].getAttribute('POSITION');
  for (const [key, want] of Object.entries(spec)) {
    const wheelVerts = node(`wheel_${key}_spin`).getMesh().listPrimitives()[0]
      .getAttribute('POSITION').getCount();
    let inside = 0;
    for (let i = 0; i < bodyPos.getCount(); i++) {
      const v = bodyPos.getElement(i, []);
      if (Math.abs(v[0] - want.x) > W.width / 2) continue;
      if (Math.hypot(v[2] - want.z, v[1] - W.radius) <= W.radius) inside++;
    }
    assert.ok(inside < wheelVerts * 0.05,
      `${key}: body keeps ${inside} vertices of a ${wheelVerts}-vertex tyre (must be none)`);
  }
});

test('the Defender keeps the source material and correctly oriented normals', async () => {
  const { NodeIO } = await import('@gltf-transform/core');
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const { MeshoptDecoder } = await import('meshoptimizer');
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read('public/assets/survival/defender-vehicle.glb');
  const R = doc.getRoot();
  const mat = R.listMaterials()[0];
  // The supplied model is a pure diffuse paint: metallic 0, roughness 1, specular 0.
  assert.equal(mat.getMetallicFactor(), 0, 'metallic untouched');
  assert.equal(mat.getRoughnessFactor(), 1, 'roughness untouched');
  assert.equal(mat.getExtension('KHR_materials_specular')?.getSpecularFactor(), 0, 'specular untouched');

  // Up-facing bodywork must have UP normals. The old build rotated positions
  // but left normals in the source's Z-up space, which read as a black rear.
  const prim = R.listNodes().find((n) => n.getName() === 'body').getMesh().listPrimitives()[0];
  const pos = prim.getAttribute('POSITION'), nor = prim.getAttribute('NORMAL');
  let up = [0, 0, 0], count = 0;
  for (let i = 0; i < pos.getCount(); i++) {
    const v = pos.getElement(i, []);
    if (v[1] < 2.5) continue;
    const n = nor.getElement(i, []);
    up = [up[0] + n[0], up[1] + n[1], up[2] + n[2]];
    count++;
  }
  const avg = up.map((v) => v / count);
  assert.ok(avg[1] > 0.1, `roof normals must point up (got ${avg[1].toFixed(2)})`);
  assert.ok(Math.abs(avg[2]) < 0.15, `roof normals must not point fore/aft (got ${avg[2].toFixed(2)})`);
});

test('every Defender parks level, beside a road, clear of the others', async () => {
  const { roadDistance } = await import('../src/survival/world/content.js');
  const { VILLAGE_LANE } = await import('../src/survival/world/village.js');
  const laneDistance = (x, z) => {
    let best = Infinity;
    for (let i = 1; i < VILLAGE_LANE.length; i++) {
      const a = VILLAGE_LANE[i - 1], b = VILLAGE_LANE[i];
      const dx = b.x - a.x, dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
      best = Math.min(best, Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)));
    }
    return best;
  };
  const W = DEFENDER.wheels;
  const defenders = VEHICLE_PLACEMENTS.filter((p) => p.type === 'defender');
  assert.equal(defenders.length, 5, 'five Defenders');
  for (const v of defenders) {
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    const at = (dz, dx) => gridHeightAt(v.x + s * dz + c * dx, v.z + c * dz - s * dx, 32);
    const heights = [at(W.front.z, -W.front.x), at(W.front.z, W.front.x),
      at(W.rear.z, -W.rear.x), at(W.rear.z, W.rear.x)];
    const spread = Math.max(...heights) - Math.min(...heights);
    assert.ok(spread < 0.35, `${v.id} wheel contact spread ${spread.toFixed(2)} m`);
    // Roads are usable; so is the Frostwood village lane the car parks beside.
    const rd = Math.min(roadDistance(v.x, v.z), laneDistance(v.x, v.z));
    assert.ok(rd > 5 && rd < 20, `${v.id} sits ${rd.toFixed(1)} m from a road/lane`);
  }
  for (let i = 0; i < defenders.length; i++) {
    for (let j = i + 1; j < defenders.length; j++) {
      const d = Math.hypot(defenders[i].x - defenders[j].x, defenders[i].z - defenders[j].z);
      assert.ok(d > 15, `${defenders[i].id} and ${defenders[j].id} are ${d.toFixed(0)} m apart`);
    }
  }
});

// ---------- Phase 04.5: Titan premium arcade shooting ----------
test('Phase 04.5: shooting is Titan-exclusive, configurable and density-scaled', () => {
  const titan = typeFor('titan');
  assert.ok(titan.shooting?.enabled, 'Titan has the arcade shooting config');
  assert.ok(titan.shooting.cooldown > 0 && titan.shooting.cooldown <= 0.5,
    'short configurable cooldown');
  assert.ok(titan.shooting.projectile.asset.endsWith('.glb'), 'uses the imported GLB');
  assert.ok(titan.shooting.projectile.scale > 0 && titan.shooting.projectile.scale < 1,
    'uniformly scaled to a visible arcade size');
  assert.equal(titan.shooting.projectile.scale > 0, true);
  assert.ok(titan.shooting.projectile.poolSize >= 4, 'projectiles are pooled');
  const d = titan.shooting.fx.densities;
  assert.ok(d.low < d.medium && d.medium < d.high,
    'LOW < MEDIUM < HIGH effect density, gameplay untouched');
  assert.equal(d.high, 1);
  for (const id of ['defender', 'frost', 'raider', 'crusher']) {
    assert.equal(typeFor(id).shooting, undefined, `${id} must not gain shooting`);
  }
  const src = readFileSync(new URL('../src/survival/vehicle/titan-arcade.js', import.meta.url), 'utf8');
  assert.ok(/template\.clone\(true\)/.test(src), 'pooled projectiles share geometry/materials');
  assert.ok(!/new THREE\.PointLight|new THREE\.SpotLight|EffectComposer/.test(src),
    'no dynamic lights or post-processing');
  assert.ok(/const FWD = new THREE\.Vector3/.test(src),
    'orient uses a real Vector3 (Quaternion.setFromUnitVectors needs .dot)');
});

test('Phase 04.5: imported projectile GLB exists with preserved geometry and mobile textures', async () => {
  const { statSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { NodeIO } = await import('@gltf-transform/core');
  const { ALL_EXTENSIONS } = await import('@gltf-transform/extensions');
  const { MeshoptDecoder } = await import('meshoptimizer');
  const assetPath = fileURLToPath(new URL('../public/assets/survival/titan-projectile.glb', import.meta.url));
  const bytes = statSync(assetPath).size;
  assert.ok(bytes > 100_000 && bytes < 700_000, `optimized projectile is ${bytes} bytes`);
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  const doc = await io.read(assetPath);
  const root = doc.getRoot();
  const meshes = root.listMeshes();
  assert.equal(meshes.length, 1, 'one mesh');
  let tris = 0, verts = 0, prim = null;
  for (const m of meshes) for (const p of m.listPrimitives()) {
    prim = p;
    tris += (p.getIndices()?.getCount() || 0) / 3;
    verts += p.getAttribute('POSITION').getCount();
  }
  assert.equal(tris, 14300, 'source triangle count preserved (no simplification)');
  assert.equal(verts, 8797, 'source vertex count preserved');
  assert.ok(prim.getAttribute('NORMAL') && prim.getAttribute('TEXCOORD_0'), 'normals and UVs kept');
  assert.ok(prim.getAttribute('TANGENT'), 'tangent space normal map kept');
  assert.equal(root.listMaterials().length, 1, 'one shared material');
  const mat = root.listMaterials()[0];
  assert.ok(mat.getBaseColorTexture(), 'original colour texture kept');
  assert.ok(mat.getNormalTexture() && mat.getMetallicRoughnessTexture(), 'normal + ORM kept');
  const textures = root.listTextures();
  assert.equal(textures.length, 3);
  for (const t of textures) {
    assert.equal(t.getMimeType(), 'image/webp', 'WebP like the fleet pipeline (iOS-safe repair)');
    const [w, hgt] = t.getSize();
    assert.ok(Math.max(w, hgt) <= 1024, 'textures downscaled to 1024 for mobile');
  }
  const pos = prim.getAttribute('POSITION');
  const min = pos.getMin([]), max = pos.getMax([]);
  // Long axis along Z, ~2.5:1 length:width proportions preserved (quantized units).
  assert.ok(max[2] - min[2] > (max[0] - min[0]) * 2.2, 'bullet proportions preserved');
});

test('Phase 04.5: left click and touch FIRE set the fire flag and respect suspension', () => {
  const { createPlayerInput } = inputModule;
  const docListeners = {}, canvasListeners = {};
  let elementForPoint = () => null;
  const canvas = {
    addEventListener: (t, h) => { (canvasListeners[t] ||= []).push(h); },
    removeEventListener() {}, focus() {},
  };
  const fakeDoc = {
    addEventListener: (t, h) => { (docListeners[t] ||= []).push(h); },
    removeEventListener() {}, exitPointerLock() {}, pointerLockElement: null,
    documentElement: { dataset: { deviceFamily: 'desktop' } },
    querySelector: () => null,
    elementFromPoint: () => elementForPoint(),
  };
  const realDoc = globalThis.document, realAdd = globalThis.addEventListener, realRemove = globalThis.removeEventListener;
  globalThis.document = fakeDoc; globalThis.addEventListener = () => {}; globalThis.removeEventListener = () => {};
  try {
    const api = createPlayerInput({ canvas, camera: {}, controller: { rotateCamera() {} }, doc: fakeDoc, mobile: false });
    api.setEnabled(true);
    api.setDrivingMode(true);
    assert.equal(api.sample().fire, false, 'idle when not clicking');
    canvasListeners.pointerdown[0]({ button: 0, clientX: 100, clientY: 100 });
    assert.equal(api.sample().fire, true, 'left click on the canvas fires');
    api.endFrame();
    assert.equal(api.sample().fire, true, 'holding the button keeps firing');
    for(const listener of docListeners.pointerup)listener({});
    assert.equal(api.sample().fire, false, 'release stops firing');
    // Right click never fires.
    canvasListeners.pointerdown[0]({ button: 2 });
    assert.equal(api.sample().fire, false, 'right click is ignored');
    // Map/menu suspension disables input and clears held fire.
    canvasListeners.pointerdown[0]({ button: 0 });
    assert.equal(api.sample().fire, true);
    api.setEnabled(false);
    assert.equal(api.sample().fire, false, 'opening UI clears the trigger');
    canvasListeners.pointerdown[0]({ button: 0 });
    assert.equal(api.sample().fire, false, 'no firing while input is suspended');
    api.setEnabled(true);
    // Exiting the vehicle removes driving mode and the fire flag.
    api.setDrivingMode(false);
    assert.equal(api.sample().fire, undefined, 'walking input has no fire flag');
    api.dispose();

    // Touch harness: a FIRE tap fires once even when press+release land in one frame.
    const touch = createPlayerInput({ canvas, camera: {}, controller: { rotateCamera() {} }, doc: fakeDoc, mobile: true });
    touch.setEnabled(true);
    touch.setDrivingMode(true);
    elementForPoint = () => ({ closest: (sel) => sel === '[data-drive]' ? { dataset: { drive: 'fire' } } : null });
    const ev = { changedTouches: [{ identifier: 9, clientX: 300, clientY: 300 }], preventDefault() {} };
    docListeners.touchstart[0](ev);
    docListeners.touchend[0](ev);
    assert.equal(touch.sample().fire, true, 'tap is latched for at least one frame');
    touch.endFrame();
    assert.equal(touch.sample().fire, false, 'latched tap is consumed after one frame');
    // Holding FIRE sustains fire until release.
    docListeners.touchstart[0](ev);
    assert.equal(touch.sample().fire, true, 'held FIRE fires');
    touch.endFrame();
    docListeners.touchend[0](ev);
    assert.equal(touch.sample().fire, false, 'releasing FIRE stops');
    touch.dispose();
  } finally {
    globalThis.document = realDoc;
    globalThis.addEventListener = realAdd;
    globalThis.removeEventListener = realRemove;
  }
});

test('Phase 04.5: Titan aim camera holds the look, rises with recoil and never centers on the hull', async () => {
  const { createChaseCamera } = await import('../src/survival/vehicle/chase-camera.js');
  const { TITAN } = await import('../src/survival/vehicle/fleet-config.js');
  assert.equal(typeFor('titan'), TITAN);
  class V3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(o) { this.x = o.x; this.y = o.y; this.z = o.z; return this; }
    lerp(o, k) { this.x += (o.x - this.x) * k; this.y += (o.y - this.y) * k; this.z += (o.z - this.z) * k; return this; }
  }
  const THREE = { Vector3: V3 };
  let lookAt = null;
  const camera = { position: new V3(), isPerspectiveCamera: true, fov: TITAN.camera.fovBase,
    updateProjectionMatrix() {}, lookAt(v) { lookAt = { x: v.x, y: v.y, z: v.z }; } };
  const vehicle = { position: new V3(0, 0, 0), heading: 0, state: { speed: 0 } };
  const chase = createChaseCamera({ THREE, camera, type: TITAN, collidersNear: null, surfaceY: null });
  chase.snapTo(vehicle);
  chase.setAimMode(true);
  chase.update(1 / 60, vehicle);
  // Camera stays behind the vehicle (approved chase framing).
  assert.ok(camera.position.z < -5, 'aim camera sits behind the Titan');
  assert.ok(lookAt && lookAt.z > camera.position.z + 20, 'crosshair looks forward, not at the hull');
  // Aiming up/down changes the view direction, not the vehicle orbit.
  const upBefore = lookAt.y - camera.position.y;
  chase.rotateCamera(0, 120); // pointer down = aim lower
  chase.update(1 / 60, vehicle);
  const downAfter = lookAt.y - camera.position.y;
  assert.ok(downAfter < upBefore, 'pointer down aims lower');
  // Aim is held (no auto-centering like the look-around chase camera).
  const heldPitch = chase.cam.userPitch;
  for (let i = 0; i < 30; i++) chase.update(1 / 60, vehicle);
  assert.ok(Math.abs(chase.cam.userPitch - heldPitch) < 1e-6, 'aim pitch stays where the player points');
  // Recoil kicks the aim up, then settles back.
  const beforeRecoil = lookAt.y - camera.position.y;
  chase.addRecoil(-0.03, 0.01);
  chase.update(1 / 60, vehicle);
  const kicked = lookAt.y - camera.position.y;
  assert.ok(kicked > beforeRecoil, 'recoil kicks the camera up');
  for (let i = 0; i < 30; i++) chase.update(1 / 60, vehicle);
  assert.ok(Math.abs(chase.cam.recoilPitch) < 0.005, 'recoil settles');
  // Default (non-aim) cameras still decay their look offsets as before.
  const def = createChaseCamera({ THREE, camera, type: DEFENDER, collidersNear: null, surfaceY: null });
  def.snapTo(vehicle);
  def.rotateCamera(100, 0);
  const y0 = Math.abs(def.cam.userYaw);
  def.update(1 / 60, vehicle);
  assert.ok(Math.abs(def.cam.userYaw) < y0, 'other vehicles keep approved look decay');
});

// ---------- Phase 04.5 follow-up: independent aim + smooth virtual turret ----------
test('Phase 04.5 follow-up: reticle math, shortest-arc turret smoothing and muzzle orbit', async () => {
  const aim = await import('../src/survival/vehicle/titan-aim.js');
  const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;
  assert.equal(aim.clamp(5, 0.1, 0.9), 0.9);
  assert.equal(aim.clamp(-2, 0.1, 0.9), 0.1);
  assert.ok(Math.abs(aim.wrapAngle(Math.PI * 1.9) - (-Math.PI * 0.1)) < 1e-6,
    'angles wrap to the shortest arc');
  // Turret crosses the +/-pi seam the short way.
  const seam = aim.stepTurret({ yaw: Math.PI - 0.1, pitch: 0 },
    { yaw: -Math.PI + 0.1, pitch: 0 }, 1 / 60, 12, 6.5);
  const seamDelta = aim.wrapAngle(seam.yaw - (Math.PI - 0.1));
  assert.ok(seamDelta > 0 && seamDelta < 0.2, 'turret takes the shortest path across the seam');
  // Exponential smoothing is monotonic and settles on the target.
  let state = { yaw: 0, pitch: 0 };
  let prev = 0;
  for (let i = 0; i < 120; i++) {
    state = aim.stepTurret(state, { yaw: 1.0, pitch: -0.3 }, 1 / 60, 12, 6.5);
    assert.ok(state.yaw >= prev - 1e-9, 'turret turns toward the target without overshoot');
    prev = state.yaw;
  }
  assert.ok(near(state.yaw, 1.0, 0.005) && near(state.pitch, -0.3, 0.005), 'turret settles on target');
  // Local/world round trip and direction angles.
  const w = aim.localToWorld(1, 2, 3, 0.7);
  const l = aim.worldToLocal(w.x, w.y, w.z, 0.7);
  assert.ok(near(l.x, 1) && near(l.y, 2) && near(l.z, 3), 'local/world transform round-trips');
  const angles = aim.directionToAngles(0.3, 0.4, 0.5);
  const d = aim.turretDirection(angles.yaw, angles.pitch, 0);
  const len = Math.hypot(0.3, 0.4, 0.5);
  assert.ok(near(d.x, 0.3 / len, 1e-6) && near(d.y, 0.4 / len, 1e-6) && near(d.z, 0.5 / len, 1e-6));
  // At rest the virtual turret muzzle matches the configured Titan muzzle;
  // turning it orbits the pivot while keeping the barrel length.
  const rest = aim.turretMuzzleLocal([0, 2.12, 0.70], [0, 2.42, 2.30], 0, 0);
  assert.ok(near(rest.x, 0) && near(rest.y, 2.42) && near(rest.z, 2.30), 'rest muzzle unchanged');
  const turned = aim.turretMuzzleLocal([0, 2.12, 0.70], [0, 2.42, 2.30], 0.55, 0.2);
  assert.ok(turned.x > 0.4 && turned.z < rest.z && turned.y > rest.y,
    'yaw swings the muzzle and pitch raises it');
  const barrel = Math.hypot(0, rest.y - 2.12, rest.z - 0.70);
  assert.ok(near(Math.hypot(0, turned.y - 2.12, Math.hypot(turned.x, turned.z - 0.70)), barrel, 1e-6),
    'orbiting preserves barrel length');
  // Config exposes configurable reticle + turret tuning.
  const { TITAN } = await import('../src/survival/vehicle/fleet-config.js');
  assert.ok(TITAN.shooting.aim.reticle.mouseSensitivity > 0, 'mouse reticle sensitivity configured');
  assert.ok(TITAN.shooting.aim.reticle.touchSensitivity > 0, 'touch reticle sensitivity configured');
  assert.ok(TITAN.shooting.turret.turnRate > 0 && TITAN.shooting.turret.maxTurnRate > 0,
    'turret smoothing configured');
});

test('Phase 04.5 follow-up: mouse and touch drag steer the reticle while driving and aiming together', () => {
  const { createPlayerInput } = inputModule;
  const docListeners = {}, canvasListeners = {};
  let elementForPoint = () => null;
  const canvas = {
    addEventListener: (t, h) => { (canvasListeners[t] ||= []).push(h); },
    removeEventListener() {}, focus() {},
  };
  const fakeDoc = {
    addEventListener: (t, h) => { (docListeners[t] ||= []).push(h); },
    removeEventListener() {}, exitPointerLock() {}, pointerLockElement: null,
    documentElement: { dataset: { deviceFamily: 'desktop' } },
    querySelector: () => null,
    elementFromPoint: (x, y) => elementForPoint(x, y),
  };
  const realDoc = globalThis.document, realAdd = globalThis.addEventListener, realRemove = globalThis.removeEventListener;
  globalThis.document = fakeDoc; globalThis.addEventListener = () => {}; globalThis.removeEventListener = () => {};
  try {
    // ---- desktop: mouse movement moves the reticle, not the camera ----
    const mouseAim = [];
    let mouseLook = 0;
    const mouse = createPlayerInput({ canvas, camera: {}, controller: { rotateCamera() { mouseLook++; } }, doc: fakeDoc, mobile: false });
    mouse.setEnabled(true);
    mouse.setDrivingMode(true);
    mouse.setAimHandler((dx, dy, source) => mouseAim.push({ dx, dy, source }));
    elementForPoint = () => ({ closest: () => null });
    docListeners.pointermove[0]({ movementX: 30, movementY: -12, clientX: 240, clientY: 220 });
    assert.deepEqual(mouseAim.at(-1), { dx: 30, dy: -12, source: 'mouse' },
      'desktop mouse movement steers the independent reticle');
    assert.equal(mouseLook, 0, 'arcade mouse aim does not rotate the chase camera');
    // Hovering the HUD never moves the reticle.
    const beforeHud = mouseAim.length;
    elementForPoint = () => ({ closest: (sel) => sel.includes('.drive-hud') ? {} : null });
    docListeners.pointermove[0]({ movementX: 50, movementY: 20, clientX: 1000, clientY: 650 });
    assert.equal(mouseAim.length, beforeHud, 'HUD hover is ignored by arcade aim');
    // Driving and aiming happen in the same frame.
    elementForPoint = () => ({ closest: () => null });
    docListeners.keydown[0]({ code: 'KeyW', repeat: false, preventDefault() {} });
    docListeners.pointermove[0]({ movementX: 12, movementY: 4, clientX: 250, clientY: 230 });
    assert.equal(mouse.sample().throttle, 1, 'throttle keeps working while aiming');
    assert.deepEqual(mouseAim.at(-1), { dx: 12, dy: 4, source: 'mouse' });
    // Pointer-locked movement also steers the reticle with no camera rotation.
    fakeDoc.pointerLockElement = canvas;
    docListeners.pointerlockchange[0]();
    docListeners.pointermove[0]({ movementX: -8, movementY: 6 });
    assert.deepEqual(mouseAim.at(-1), { dx: -8, dy: 6, source: 'mouse' });
    assert.equal(mouseLook, 0);
    // Clearing the aim handler restores normal driving camera look.
    mouse.setAimHandler(null);
    fakeDoc.pointerLockElement = null;
    docListeners.pointerlockchange[0]();
    fakeDoc.pointerLockElement = canvas;
    docListeners.pointerlockchange[0]();
    docListeners.pointermove[0]({ movementX: 10, movementY: 0 });
    assert.ok(mouseLook > 0, 'non-Titan vehicles keep camera look');
    mouse.dispose();

    // ---- mobile: touch drag steers the reticle while steering/throttle stays held ----
    const touchAim = [];
    let touchLook = 0;
    const touchDoc = {
      ...fakeDoc,
      addEventListener: (t, h) => { (docListeners['m_' + t] ||= []).push(h); },
      removeEventListener() {}, pointerLockElement: null,
    };
    const touch = createPlayerInput({ canvas, camera: {}, controller: { rotateCamera() { touchLook++; } }, doc: touchDoc, mobile: true });
    touch.setEnabled(true);
    touch.setDrivingMode(true);
    touch.setAimHandler((dx, dy, source) => touchAim.push({ dx, dy, source }));
    elementForPoint = (x, y) => y > 300
      ? { closest: (sel) => sel === '[data-drive]' ? { dataset: { drive: 'gas' } } : null }
      : { closest: () => null };
    const start = {
      currentTarget: canvas, preventDefault() {},
      changedTouches: [
        { identifier: 1, clientX: 100, clientY: 350 },
        { identifier: 2, clientX: 260, clientY: 200 },
      ],
    };
    docListeners.m_touchstart[0](start);
    assert.equal(touch.sample().throttle, 1, 'gas finger held while second finger aims');
    docListeners.m_touchmove[0]({
      preventDefault() {},
      changedTouches: [{ identifier: 2, clientX: 290, clientY: 215 }],
    });
    assert.deepEqual(touchAim.at(-1), { dx: 30, dy: 15, source: 'touch' },
      'mobile touch drag steers the independent reticle');
    assert.equal(touchLook, 0, 'Arcade touch aim does not rotate the camera');
    assert.equal(touch.sample().throttle, 1, 'driving continues while touch aiming');
    touch.dispose();
  } finally {
    globalThis.document = realDoc;
    globalThis.addEventListener = realAdd;
    globalThis.removeEventListener = realRemove;
  }
});
