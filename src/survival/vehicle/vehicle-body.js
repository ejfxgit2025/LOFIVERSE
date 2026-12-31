// Phase 04.5B: reusable vehicle body.
//
// One instance per placed vehicle. Only the OCCUPIED vehicle is simulated each
// frame; a parked one keeps its position and its parts simply stay put.
//
// Arcade model, not a physics engine:
//  - a forward/lateral velocity split, so lateral grip can be tuned per surface
//  - steering is speed-dependent and applied to the heading
//  - the body follows the terrain normal for slope alignment and rolls in turns
//  - collisions reuse the world's streamed shape set (see runtime.collidersNear)
//
// Everything is integrated in seconds, so behaviour is frame-rate independent.

const DEG = Math.PI / 180;

import {audio} from '../../effects/audio-mixer.js';
import { CONTACT_MARGIN } from '../world/collision.js';

export function createVehicleBody({ type, THREE, mesh, surfaceY, collidersNear, platformAt,canMoveTo=()=>true,brakingScale=()=>1 }) {
  const H = type.handling;
  const W = type.wheels;

  // Parts are looked up once; the GLB names them explicitly.
  // Parts are looked up by name and resolved again when the model is attached,
  // because a body can exist (collision, camera, prompts) before its GLB arrives.
  const parts = {};
  if (mesh) mesh.traverse((o) => { if (o.name) parts[o.name] = o; });

  const root = new THREE.Group();
  if (mesh) root.add(mesh);

  // Swap in the real model once it has streamed in, re-resolving every part.
  function attachParts(newMesh) {
    for (const key of Object.keys(parts)) delete parts[key];
    if (newMesh) newMesh.traverse((o) => { if (o.name) parts[o.name] = o; });
    sync();
  }

  const state = {
    x: 0, z: 0, y: 0,
    yaw: 0,                 // heading, radians, +Z forward at 0
    speed: 0,               // signed forward speed, m/s
    lateral: 0,             // signed sideways speed, m/s
    steer: 0,               // current physics steering angle, radians
    visualSteer: 0,         // visual front-wheel angle, clamped to ±15°
    wheelSpin: 0,           // accumulated wheel rotation, radians
    roll: 0, pitch: 0,      // body attitude, radians
    grounded: true,
    doorAngle: 0,           // 0 closed .. 1 fully open
    engine: false,
    occupied: false,
  };

  // Contact points on the ground, in the vehicle's local frame [x, z, yOffset].
  // Derived from each type's real running gear so grounding follows the wheels,
  // skis or tracks rather than the model origin.
  const contactOffsets = (() => {
    const W = type.wheels;
    const out = [];
    if (type.skis?.length) {
      // Snowmobile: two skis up front, the track at the back.
      for (const ski of type.skis) out.push([W.front.x * (ski.endsWith('_L') ? -1 : 1), W.front.z, 0]);
      if (type.tracks?.rear?.length) out.push([0, W.rear.z, 0]);
      return out;
    }
    if (type.tracks?.rear?.length >= 2) {
      // Tracked: four corners of the track footprint, one per side.
      const x = W.front.x;
      for (const sx of [-x, x]) for (const sz of [W.front.z, W.rear.z]) out.push([sx, sz, 0]);
      return out;
    }
    // Wheels: the four axle contact points. Vehicles with measured per-corner
    // hubs keep their exact contact patch; the rest use the symmetric axles.
    if (W.corners) {
      for (const c of Object.values(W.corners)) out.push([c.x, c.z, 0]);
      return out;
    }
    for (const sx of [-W.front.x, W.front.x]) {
      out.push([sx, W.front.z, 0]);
      out.push([sx, W.rear.z, 0]);
    }
    return out;
  })();

  // ---------- placement ----------
  function place(x, z, yaw) {
    state.x = x; state.z = z; state.yaw = yaw;
    state.speed = 0; state.lateral = 0; state.steer = 0; state.visualSteer = 0;
    state.roll = 0; state.pitch = 0;
    state.y = groundAt(x, z, yaw);
    sync();
  }

  // Ground height under the vehicle, sampled at its REAL contact points rather
  // than the model origin. A car's wheels, a snowmobile's skis and a tracked
  // hull contact the snow at different places; using only the origin buried the
  // downhill side of anything on a slope.
  function groundAt(x, z, yaw) {
    const y = yaw ?? state.yaw;
    const pts = contactOffsets;
    if (!pts.length || !surfaceY) {
      const base = surfaceY ? surfaceY(x, z) : 0;
      if (platformAt) {
        const deck = platformAt(x, z, 1.6, base + 0.6);
        if (deck !== null && deck > base) return deck;
      }
      return base;
    }
    const s = Math.sin(y), c = Math.cos(y);
    // Highest contact point wins, so the chassis rides on the wheels that are
    // actually bearing weight instead of sinking into the slope.
    let best = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      const px = x + s * p[1] + c * p[0];
      const pz = z + c * p[1] - s * p[0];
      let h = surfaceY(px, pz);
      if (platformAt) {
        const deck = platformAt(px, pz, 1.2, h + 0.6);
        if (deck !== null && deck > h) h = deck;
      }
      // Each contact point may need a different ride height (big wheels, tracks).
      h += p[2] || 0;
      if (h > best) best = h;
    }
    return best;
  }

  // ---------- collision ----------
  // The vehicle is tested as a short chain of circles along its body. Circles are
  // cheap, rotation-safe and cannot slip between two adjacent box corners the way
  // a single point can.
  // Probes run the FULL length of the hull. With only the outer probes at 62% of
  // half-length the nose and tail stuck out ~0.84 m unprotected, so the bodywork
  // could visually overlap a trunk before any probe reached it. Five circles of
  // radius = half-width cover the rectangle end to end.
  // Slightly larger than the full hull half-width so the circle union covers the
  // whole rectangle: capping the radius at 1 m let wide hulls (Crusher, Titan)
  // clip trees and bridge railings by half a metre.
  const PROBE_R = type.collision.halfWidth * 1.02;
  // Inset by the probe radius so the union of circles never exceeds the hull.
  const END = Math.max(0.1, type.collision.halfLength - PROBE_R);
  const PROBE_Z = [END, END * 0.66, END * 0.33, 0, -END * 0.33, -END * 0.66, -END];

  function probePoints(x, z, yaw) {
    const s = Math.sin(yaw), c = Math.cos(yaw);
    const out = [];
    for (const pz of PROBE_Z) out.push([x + s * pz, z + c * pz]);
    return out;
  }

  function gapToShape(sh, px, pz) {
    const dx = px - sh.x, dz = pz - sh.z;
    if (sh.r !== undefined) return Math.sqrt(dx * dx + dz * dz) - sh.r;
    const cs = Math.cos(-(sh.yaw || 0)), sn = Math.sin(-(sh.yaw || 0));
    const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
    const ox = Math.abs(lx) - sh.halfW, oz = Math.abs(lz) - sh.halfD;
    // Outside distance to a box: clamp each axis to zero so a probe aligned with
    // a flat face measures only its perpendicular gap (not a phantom diagonal
    // distance that let wide hulls enter walls and bridge railings).
    if (ox > 0 || oz > 0) return Math.hypot(Math.max(ox, 0), Math.max(oz, 0));
    return Math.max(ox, oz);
  }

  // Smallest clearance from any body probe to any nearby solid shape.
  // Returns { gap, shape } for the worst overlap.
  function penetration(x, z, yaw) {
    if(!canMoveTo(x,z,Math.hypot(type.collision.halfWidth||1,type.collision.halfLength||2)))return {gap:-1,shape:{streaming:true}};
    const near = collidersNear ? collidersNear(x, z, 8) : null;
    if (!near || !near.length) return null;
    let worst = null;
    for (const [px, pz] of probePoints(x, z, yaw)) {
      for (const sh of near) {
        if (sh.standable) continue;
        if (sh.pushable) continue;       // movable barrels are pushed aside
        if (sh.collectible) continue;    // vehicles pass through coin/health/ammo boxes
        if (sh.source === state) continue;      // never collide with own hull
        if (sh.y !== undefined) {
          // Ignore shapes the hull passes over or under.
          const top = sh.y + (sh.h || 0);
          if (sh.y > state.y + type.collision.height) continue;
          if (top < state.y + 0.18) continue;
        }
        // Shared contact margin keeps the bodywork visibly clear of the
        // obstacle rather than resting exactly on its surface.
        const gap = gapToShape(sh, px, pz) - PROBE_R - CONTACT_MARGIN;
        if (gap < 0 && (!worst || gap < worst.gap)) worst = { gap, shape: sh };
      }
    }
    return worst;
  }

  // Move the body by (dx,dz), resolving against solids in short sub-steps so a
  // fast vehicle cannot tunnel through a thin fence on a long frame.
  function moveResolved(dx, dz) {
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-6) return 0;
    const steps = Math.min(10, Math.max(1, Math.ceil(dist / 0.28)));
    const sx = dx / steps, sz = dz / steps;
    let travelled = 0;
    let hit = false;
    for (let i = 0; i < steps; i++) {
      // Try the full step, then each axis alone so the hull slides along walls.
      let moved = false;
      if (!penetration(state.x + sx, state.z + sz, state.yaw)) {
        state.x += sx; state.z += sz; moved = true;
      } else if (!penetration(state.x + sx, state.z, state.yaw)) {
        state.x += sx; moved = true;
      } else if (!penetration(state.x, state.z + sz, state.yaw)) {
        state.z += sz; moved = true;
      }
      if (moved) travelled += Math.hypot(sx, sz);
      else {
        // Blocked: shed speed hard, and stop trying this frame.
        hit = true;
        break;
      }
    }
    if (hit) {
      if(Math.abs(state.speed)>2)audio.play('collision',{scope:'survival/vehicle-contact',volume:Math.min(.8,Math.abs(state.speed)/18),cooldown:.6,priority:2});
      // A head-on stop kills forward speed; a graze keeps some of it.
      const keep = travelled > dist * 0.55 ? 0.55 : 0.0;
      state.speed *= keep;
      state.lateral *= keep;
    }
    return travelled;
  }

  // ---------- simulation ----------
  function update(dt, cmd) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    stepDoor(dt);
    const step = Math.min(dt, 1 / 20);      // clamp long frames
    const throttle = cmd?.throttle || 0;     // 0..1
    const brake = cmd?.brake || 0;           // 0..1
    const steerIn = cmd?.steer || 0;         // -1 right .. +1 left
    const handbrake = Boolean(cmd?.handbrake);
    if((brake>.1||handbrake)&&Math.abs(state.speed)>3)audio.play('brake',{scope:'survival/vehicle-brake',volume:Math.min(.6,Math.abs(state.speed)/30),cooldown:.7});

    // --- steering ---
    // The lock available shrinks with speed, so a tap at 110 km/h is a gentle
    // lane change while the same tap at walking pace turns tightly.
    const speedFrac = Math.min(1, Math.abs(state.speed) / H.maxSpeedForward);
    // Quadratic falloff: still generous at low speed, strict at the top end.
    const speedLock = 1 - 0.72 * speedFrac * speedFrac;
    const steerLimit = W.maxSteerDeg * DEG * speedLock;
    // Reverse steering inverts so the vehicle turns the way the driver expects.
    const direction = state.speed < -0.4 ? -1 : 1;

    // Holding the input ramps the lock in over steerAttack seconds, so a brief
    // tap produces a small, controlled turn instead of full lock instantly.
    if (Math.abs(steerIn) > 0.01) {
      state.holdTime = (state.holdTime || 0) + step;
    } else {
      state.holdTime = 0;
    }
    const ramp = Math.min(1, (state.holdTime || 0) / Math.max(H.steerAttack, 0.01));
    // Ease the ramp so the first moments are especially gentle.
    const attack = ramp * ramp * (3 - 2 * ramp);
    const wantSteer = steerIn * steerLimit * direction * attack;

    // Move toward the wanted angle: quick to turn in, quicker to re-centre.
    const rate = Math.abs(steerIn) > 0.01 ? H.steerRate : H.steerReturn;
    const maxD = rate * steerLimit * step;
    const dSteer = wantSteer - state.steer;
    if (Math.abs(dSteer) <= maxD || maxD < 1e-6) state.steer = wantSteer;
    else state.steer += Math.sign(dSteer) * maxD;
    // Snap the last few degrees so the wheels settle dead centre.
    if (Math.abs(state.steer) < 0.004 && Math.abs(steerIn) < 0.01) state.steer = 0;

    // Visual front wheels follow steering input directly in both forward and
    // reverse, are capped at ±15°, and smoothly return to centre.
    const visualTarget = Math.max(-1, Math.min(1, steerIn)) * 15 * DEG;
    const visualRate = Math.abs(steerIn) > 0.01 ? H.steerRate : H.steerReturn;
    const visualMaxD = visualRate * 15 * DEG * step;
    const dVisual = visualTarget - state.visualSteer;
    if (Math.abs(dVisual) <= visualMaxD || visualMaxD < 1e-6) state.visualSteer = visualTarget;
    else state.visualSteer += Math.sign(dVisual) * visualMaxD;
    if (Math.abs(state.visualSteer) < 0.003 && Math.abs(steerIn) < 0.01) state.visualSteer = 0;

    // --- longitudinal: throttle, brake, reverse ---
    if (throttle > 0) {
      const accel = H.acceleration * (1 - 0.55 * speedFrac);
      state.speed += accel * throttle * step;
    }
    // Throttle wins when both are asserted, so the reverse branch cannot
    // fight forward acceleration and oscillate around the 0.15 m/s threshold.
    if (brake > 0 && throttle <= 0) {
      if (state.speed > 0.15) {
        state.speed -= H.brakeStrength * Math.max(1,Math.min(1.12,Number(brakingScale())||1)) * brake * step;
      } else {
        // Already stopped (or nearly): S becomes reverse.
        const accel = H.reverseAcceleration * (1 - 0.5 * Math.min(1, Math.abs(state.speed) / H.maxSpeedReverse));
        state.speed -= accel * brake * step;
      }
    }
    if (handbrake) {
      state.speed -= Math.sign(state.speed) * H.handbrakeBrake * step;
    }
    // Engine braking and rolling resistance when coasting.
    if (throttle === 0 && brake === 0) {
      const dec = H.engineBraking * step;
      if (Math.abs(state.speed) <= dec) state.speed = 0;
      else state.speed -= Math.sign(state.speed) * dec;
    }
    state.speed = Math.max(-H.maxSpeedReverse, Math.min(H.maxSpeedForward, state.speed));

    // --- heading from the front wheels (bicycle model) ---
    // yawRate = v * tan(steer) / wheelbase. At speed this is capped by the
    // lateral-acceleration budget: once the tyres are saturated, more steering
    // angle becomes slip, not rotation, which is what stops the spin-out.
    const absSpeed = Math.abs(state.speed);
    const gripNow = gripFor(handbrake);
    let turnRate = (state.speed / H.wheelbase) * Math.tan(state.steer);
    // Speed-independent ceiling on lateral acceleration (v^2 / R = v * yawRate).
    const maxYaw = absSpeed > 0.6
      ? (H.maxLateralG * (handbrake ? 0.55 : 1)) / absSpeed
      : Math.PI * 2;
    const wanted = turnRate;
    if (Math.abs(turnRate) > maxYaw) {
      turnRate = Math.sign(turnRate) * maxYaw;
    }
    const yawDelta = turnRate * step;
    const prevYaw = state.yaw;
    state.yaw += yawDelta;
    // Never rotate the compound hull into a solid: resolve before committing.
    if (yawDelta !== 0 && penetration(state.x, state.z, state.yaw)) {
      state.yaw = prevYaw;
    }

    // --- lateral slip ---
    // Slip is what the turn rate could not deliver as rotation, scaled by a small
    // gain: this keeps a trace of snow drift without the car sliding sideways.
    const slipExcess = Math.abs(wanted) - Math.abs(turnRate);
    state.lateral += Math.sign(wanted || 1) * slipExcess * absSpeed * H.slipGain * step;
    // Tyres kill sideways velocity; ice holds it much longer than tarmac.
    const gripKill = Math.min(1, gripNow * step);
    state.lateral -= state.lateral * gripKill;
    if (Math.abs(state.lateral) < 0.02) state.lateral = 0;

    // --- integrate with collision ---
    const s = Math.sin(state.yaw), c = Math.cos(state.yaw);
    // forward = (sin, cos); right = (cos·?, ...) derived as cross(F, up)
    const fx = s, fz = c;
    const rx = -fz, rz = fx;
    const dx = (fx * state.speed + rx * state.lateral) * step;
    const dz = (fz * state.speed + rz * state.lateral) * step;
    const before = { x: state.x, z: state.z };
    const requested = Math.hypot(dx, dz);
    moveResolved(dx, dz);
    const movedDist = Math.hypot(state.x - before.x, state.z - before.z);
    // A blocked vehicle keeps its throttle but cannot keep its speed: scale the
    // forward speed by the fraction of the requested motion that actually
    // happened, so driving into a wall reads as a stall rather than 110 km/h.
    if (requested > 1e-4) {
      const travelled = movedDist / requested;
      if (travelled < 0.98) {
        state.speed *= Math.max(0, travelled) ** 2;
        state.lateral *= Math.max(0, travelled) * 0.3;
      }
    }

    // --- wheels: spin from real movement, not from commanded speed ---
    // Wheel spin follows actual travel. Tracked vehicles accumulate left and
    // right independently so the inside track can turn more slowly.
    const spinDelta = (movedDist / Math.max(W.radius, 0.1)) * Math.sign(state.speed || 1);
    state.wheelSpin += spinDelta;
    if (type.tracks?.differential) {
      const bias = Math.max(-0.6, Math.min(0.6, state.steer * 0.8));
      state.wheelSpinLeft = (state.wheelSpinLeft || 0) + spinDelta * (1 - bias);
      state.wheelSpinRight = (state.wheelSpinRight || 0) + spinDelta * (1 + bias);
    }

    // --- ground following and attitude ---
    state.y = groundAt(state.x, state.z, state.yaw);
    const slope = slopeAt(state.x, state.z);
    // On a slope the body leans; going up pitches the nose up.
    const forwardSlope = (slope.fx * fx + slope.fz * fz);
    const wantPitch = -Math.atan(forwardSlope) * 0.85;
    const wantRoll = Math.max(-H.maxRoll, Math.min(H.maxRoll,
      -Math.atan(turnRate * state.speed) * H.bodyRollPerG * 6));
    const k = 1 - Math.exp(-H.suspensionStiffness * step);
    state.pitch += (wantPitch - state.pitch) * k;
    state.roll += (wantRoll - state.roll) * k;

    sync();
    if (groundFx) groundFx.update(dt, movedDist);
  }

  function gripFor(handbrake) {
    if (handbrake) return H.handbrakeGrip;
    // Surface under the front axle decides grip: roads and hard ground grip,
    // snow slips, ice barely holds.
    const surface = surfaceKindAt(state.x, state.z);
    if (surface === 'ice') return H.gripIce;
    if (surface === 'road') return H.gripRoad;
    return H.gripSnow;
  }

  // Terrain gradient, sampled once per frame from the same height field the
  // world uses. Two extra taps, no raycasts.
  function slopeAt(x, z) {
    if (!surfaceY) return { fx: 0, fz: 0 };
    const d = 0.9;
    return {
      fx: (surfaceY(x + d, z) - surfaceY(x - d, z)) / (2 * d),
      fz: (surfaceY(x, z + d) - surfaceY(x, z - d)) / (2 * d),
    };
  }

  let surfaceKindAt = () => 'snow';
  function setSurfaceSampler(fn) { surfaceKindAt = fn || (() => 'snow'); }

  // ---------- Snow ground FX: pooled spray + temporary track marks ----------
  // Reuses the approved Frost system for every tracked vehicle. Frost keeps its
  // single rear trail; Titan gets two separate trails aligned with its left and
  // right track centerlines. All buffers and meshes are created once and reused.
  const fxConfig = (() => {
    if (type.id === 'frost') {
      return {
        trails: [{ x: 0, z: W.rear.z }],
        markMax: 28, sprayMax: 56, markLife: 7.0, markFade: 1.6, markInterval: 0.48,
        markWidth: 0.56, markLength: 0.62,
        rateBase: 8, rateGain: 4.2, rateMax: 42,
        spraySpread: 0.6, iceParticles: false,
      };
    }
    if (type.id === 'titan') {
      const trackX = W.rear.x;
      const trackZ = W.rear.z - 0.28;
      return {
        trails: [{ x: -trackX, z: trackZ }, { x: trackX, z: trackZ }],
        markMax: 56, sprayMax: 64, markLife: 1.25, markFade: 0.9, markInterval: 0.85,
        markWidth: 0.66, markLength: 0.90,
        rateBase: 10, rateGain: 3.8, rateMax: 56,
        spraySpread: 0.62, iceParticles: true,
      };
    }
    return null;
  })();
  const groundFx = fxConfig ? createGroundFx(fxConfig) : null;
  function createGroundFx(cfg) {
    const SPRAY_MAX = cfg.sprayMax, MARK_MAX = cfg.markMax;
    const MARK_LIFE = cfg.markLife, MARK_FADE = cfg.markFade, MARK_INTERVAL = cfg.markInterval;
    let group = null, spray = null, sprayPos = null, sprayCol = null, sprayGeo = null, sprayMat = null;
    const pState = [];
    let cursor = 0, emitAcc = 0, markAcc = 0, emitSide = 0;
    const marks = [];
    let randSeed = 1337;
    const rnd = () => { randSeed = (randSeed * 1664525 + 1013904223) >>> 0; return randSeed / 4294967296; };

    function ensure() {
      const parent = root.parent;
      if (!parent) return false;
      if (group) return true;
      group = new THREE.Group();
      group.name = `${type.id}-ground-fx`;
      parent.add(group);
      sprayPos = new Float32Array(SPRAY_MAX * 3);
      sprayCol = new Float32Array(SPRAY_MAX * 3);
      for (let i = 0; i < SPRAY_MAX; i++) {
        sprayPos[i * 3 + 1] = -1000;
        sprayCol[i * 3] = 0.957; sprayCol[i * 3 + 1] = 0.984; sprayCol[i * 3 + 2] = 1.0;
        pState.push({ vx: 0, vy: 0, vz: 0, life: 0 });
      }
      sprayGeo = new THREE.BufferGeometry();
      sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3));
      sprayGeo.setAttribute('color', new THREE.BufferAttribute(sprayCol, 3));
      sprayMat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.13, sizeAttenuation: true,
        vertexColors: true, transparent: true, opacity: 0.72, depthWrite: false });
      spray = new THREE.Points(sprayGeo, sprayMat);
      spray.frustumCulled = false;
      group.add(spray);
      const markGeo = new THREE.PlaneGeometry(cfg.markWidth, cfg.markLength);
      markGeo.rotateX(-Math.PI / 2);
      for (let i = 0; i < MARK_MAX; i++) {
        const mat = new THREE.MeshBasicMaterial({ color: 0x7b90a3, transparent: true, opacity: 0,
          depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
        const mesh = new THREE.Mesh(markGeo, mat);
        mesh.visible = false;
        mesh.renderOrder = 1;
        group.add(mesh);
        marks.push({ mesh, mat, life: 0, base: 0 });
      }
      return true;
    }

    function pointAt(lx, lz) {
      const s = Math.sin(state.yaw), c = Math.cos(state.yaw);
      return { x: state.x + s * lz + c * lx, z: state.z + c * lz - s * lx };
    }

    function update(dt, movedDist) {
      if (!ensure()) return;
      for (let i = 0; i < SPRAY_MAX; i++) {
        const p = pState[i];
        if (p.life <= 0) continue;
        p.life -= dt;
        if (p.life <= 0) { sprayPos[i * 3 + 1] = -1000; continue; }
        p.vy -= 4.2 * dt;
        sprayPos[i * 3] += p.vx * dt;
        sprayPos[i * 3 + 1] += p.vy * dt;
        sprayPos[i * 3 + 2] += p.vz * dt;
        const floor = surfaceY ? surfaceY(sprayPos[i * 3], sprayPos[i * 3 + 2]) + 0.03 : -Infinity;
        if (sprayPos[i * 3 + 1] < floor) { sprayPos[i * 3 + 1] = floor; p.vy = 0; p.vx *= 0.7; p.vz *= 0.7; }
      }
      sprayGeo.attributes.position.needsUpdate = true;

      for (const m of marks) {
        if (m.life <= 0) continue;
        m.life -= dt;
        if (m.life <= 0) { m.mesh.visible = false; m.mat.opacity = 0; }
        else m.mat.opacity = m.base * Math.min(1, m.life / MARK_FADE);
      }

      const speed = Math.abs(state.speed);
      const surface = surfaceKindAt(state.x, state.z);
      const onFrozen = surface === 'snow' || surface === 'ice';
      if (!onFrozen || speed < 1.1 || movedDist <= 1e-4) { markAcc = 0; return; }
      const dir = Math.sign(state.speed) || 1;
      const fx = Math.sin(state.yaw) * dir, fz = Math.cos(state.yaw) * dir;
      const iceMode = cfg.iceParticles && surface === 'ice';

      markAcc += movedDist;
      if (markAcc >= MARK_INTERVAL) {
        markAcc %= MARK_INTERVAL;
        for (const trail of cfg.trails) {
          const m = marks.reduce((a, b) => (a.life <= b.life ? a : b), marks[0]);
          m.life = MARK_LIFE;
          m.base = surface === 'ice' ? 0.26 : 0.40;
          m.mat.opacity = m.base;
          m.mat.color.setHex(surface === 'ice' ? 0x8fb4cf : 0x7b90a3);
          const at = pointAt(trail.x, trail.z);
          const gy = surfaceY ? surfaceY(at.x, at.z) : 0;
          m.mesh.position.set(at.x, gy + 0.025, at.z);
          m.mesh.rotation.y = state.yaw;
          m.mesh.visible = true;
        }
      }

      let rate = Math.min(cfg.rateMax, cfg.rateBase + speed * cfg.rateGain);
      if (iceMode) rate *= 0.45;
      emitAcc += rate * dt;
      let colorsChanged = false;
      while (emitAcc >= 1) {
        emitAcc -= 1;
        const i = cursor; cursor = (cursor + 1) % SPRAY_MAX;
        const trail = cfg.trails[emitSide];
        emitSide = (emitSide + 1) % cfg.trails.length;
        const s = Math.sin(state.yaw), c = Math.cos(state.yaw);
        const lx = trail.x + (rnd() - 0.5) * cfg.spraySpread;
        const lz = trail.z - 0.12 - rnd() * 0.25;
        const px = state.x + s * lz + c * lx;
        const pz = state.z + c * lz - s * lx;
        const gy = surfaceY ? surfaceY(px, pz) : 0;
        sprayPos[i * 3] = px; sprayPos[i * 3 + 1] = gy + 0.06 + rnd() * 0.08; sprayPos[i * 3 + 2] = pz;
        const back = (0.55 + rnd() * 0.65 + speed * 0.045) * (iceMode ? 0.6 : 1);
        const side = (rnd() - 0.5) * (iceMode ? 0.7 : 1.1);
        const p = pState[i];
        p.vx = -fx * back + c * side;
        p.vy = (1.15 + rnd() * 1.15) * (iceMode ? 0.45 : 1);
        p.vz = -fz * back - s * side;
        p.life = (0.42 + rnd() * 0.36) * (iceMode ? 0.72 : 1);
        if (cfg.iceParticles) {
          if (iceMode) { sprayCol[i * 3] = 0.74; sprayCol[i * 3 + 1] = 0.86; sprayCol[i * 3 + 2] = 0.96; }
          else { sprayCol[i * 3] = 0.957; sprayCol[i * 3 + 1] = 0.984; sprayCol[i * 3 + 2] = 1.0; }
          colorsChanged = true;
        }
      }
      if (colorsChanged) sprayGeo.attributes.color.needsUpdate = true;
    }

    function clear() {
      for (const p of pState) p.life = 0;
      if (sprayPos) for (let i = 0; i < SPRAY_MAX; i++) sprayPos[i * 3 + 1] = -1000;
      if (sprayGeo) sprayGeo.attributes.position.needsUpdate = true;
      for (const m of marks) { m.life = 0; m.mesh.visible = false; m.mat.opacity = 0; }
      emitAcc = 0; markAcc = 0; emitSide = 0;
    }

    function dispose() {
      if (!group) return;
      group.parent?.remove(group);
      sprayGeo?.dispose();
      sprayMat?.dispose();
      marks[0]?.mesh.geometry?.dispose();
      for (const m of marks) m.mat.dispose();
      group = null;
    }
    return { update, clear, dispose };
  }

  // ---------- apply state to the scene graph ----------
  // The Defender's GLB has four real wheel nodes, each holding a `_spin` child.
  // Steering is applied to the parent (about the hub's Y axis) and rolling to
  // the child (about the wheel's own X axis), so a steered wheel rolls on its
  // own axle instead of on the vehicle's. Other vehicle types keep their single
  // wheel nodes and the original combined rotation.
  const wheelNames = type.wheelParts?.nodes
    ? Object.values(type.wheelParts.nodes)
    : ['wheel_FL', 'wheel_FR', 'wheel_RL', 'wheel_RR'];
  const spinSuffix = type.wheelParts?.spinSuffix || '_spin';
  const staticCore = type.wheelParts?.staticCore;

  // Split the inboard brake/hub core out of a rear spin mesh into a sibling of
  // the spin node. It shares the attributes/material and keeps the exact rest
  // pose; only the tyre and rim keep spinning.
  function detachStaticCore(spin, group, inboardSign) {
    const geo = spin.geometry;
    if (!geo?.index || spin.userData.staticCore) return;
    const pos = geo.getAttribute('position');
    if (!pos) return;
    const src = geo.index.array;
    const inCore = (v) =>
      pos.getX(v) * inboardSign > staticCore.inboardX &&
      Math.hypot(pos.getY(v), pos.getZ(v)) < staticCore.radius;
    const spinning = [], still = [];
    for (let i = 0; i < src.length; i += 3) {
      const a = src[i], b = src[i + 1], c = src[i + 2];
      (inCore(a) && inCore(b) && inCore(c) ? still : spinning).push(a, b, c);
    }
    if (!still.length || !spinning.length) return;
    spin.userData.staticCore = true;
    const stillGeo = geo.clone();
    stillGeo.setIndex(still);
    const stillMesh = new THREE.Mesh(stillGeo, spin.material);
    stillMesh.position.copy(spin.position);
    stillMesh.rotation.copy(spin.rotation);
    stillMesh.scale.copy(spin.scale);
    group.add(stillMesh);
    geo.setIndex(spinning);
  }

  function freezeWheelCores() {
    if (!staticCore) return;
    for (const axle of staticCore.axles) {
      const name = type.wheelParts?.nodes?.[axle];
      if (!name) continue;
      const group = parts[name];
      const spin = parts[name + spinSuffix];
      if (group && spin) detachStaticCore(spin, group, name.endsWith('_RL') ? 1 : -1);
    }
  }

  function syncWheels() {
    freezeWheelCores();
    for (const name of wheelNames) {
      const group = parts[name];
      if (!group) continue;
      const isFront = name.endsWith('_FL') || name.endsWith('_FR');
      const spin = parts[name + spinSuffix];
      if (spin) {
        group.rotation.set(0, isFront ? state.visualSteer : 0, 0);
        spin.rotation.set(state.wheelSpin, 0, 0);
      } else {
        group.rotation.set(0, 0, 0);
        if (isFront) group.rotation.y = state.visualSteer;
        group.rotation.x = state.wheelSpin;
      }
    }
  }

  function sync() {
    root.position.set(state.x, state.y, state.z);
    // Yaw, then slope pitch and body roll, using an intrinsic XYZ order that
    // keeps the vehicle upright on slopes without gimbal flipping.
    root.rotation.set(0, state.yaw, 0);
    root.rotateX(state.pitch || 0);
    root.rotateZ(state.roll || 0);

    // Wheels: only for vehicles that actually have wheels. A snowmobile has
    // skis and a track, and a tracked hull has tracks - running them through the
    // four-wheel path was what made their bodies appear to spin.
    if (!type.tracks && !type.skis?.length) syncWheels();

    // --- Phase 04.6 mechanical variation ---------------------------------
    // Front skis on a snowmobile steer exactly like front wheels.
    for (const name of type.skis || []) {
      const ski = parts[name];
      if (!ski) continue;
      ski.rotation.set(0, 0, 0);
      ski.rotation.y = state.steer;
    }
    // Tracks. These are long belt assemblies, not wheels: rotating their
    // geometry about a body pivot swung them like paddles and detached them from
    // the hull. Their motion is shown by scrolling the tread texture instead,
    // which cannot distort or displace the mesh. `scrollOnly` says so per type.
    const tr = type.tracks;
    // Frost's rear track is part of the body and stays completely static.
    if (tr && !tr.static) {
      const list = tr.rear || [];
      const trackParts = list.map((n) => parts[n]).filter(Boolean);
      const diff = tr.differential && trackParts.length >= 2;
      const leftSpin = diff ? (state.wheelSpinLeft ?? state.wheelSpin) : state.wheelSpin;
      const rightSpin = diff ? (state.wheelSpinRight ?? state.wheelSpin) : state.wheelSpin;
      for (let i = 0; i < trackParts.length; i++) {
        const p = trackParts[i];
        if (tr.scrollOnly) {
          // Offset the tread texture; the geometry never rotates.
          p.rotation.set(0, 0, 0);
          const mat = p.material;
          if (mat?.map) {
            mat.map.offset.y = (i === 1 ? rightSpin : leftSpin) * 0.12;
          }
        } else {
          p.rotation.set(0, 0, 0);
          p.rotation.x = i === 1 ? rightSpin : leftSpin;
        }
      }
    }

    // Door: 0 closed, 1 open, about its hinge.
    const door = type.door ? parts[type.door.part] : null;
    if (door) {
      door.rotation.set(0, 0, 0);
      door.rotation.y = state.doorAngle * type.door.openDeg * DEG * type.door.openSign;
    }
  }

  // ---------- doors ----------
  function setDoor(open) {
    state.doorAngle = open ? 1 : 0;
    sync();
    return true;
  }

  // Clear every mechanical transform before a new drive: no wheel can start a
  // session half-steered, half-turned or tilted from a previous one.
  function resetMechanics() {
    state.steer = 0;
    state.visualSteer = 0;
    state.wheelSpin = 0;
    state.wheelSpinLeft = 0;
    state.wheelSpinRight = 0;
    state.roll = 0;
    state.pitch = 0;
    state.doorAngle = 0;
    state.holdTime = 0;
    groundFx?.clear();
    sync();
  }

  // Smooth hinge. Starts a timed open/close; the angle is stepped in update()
  // so the door has real acceleration and deceleration instead of snapping.
  let doorTarget = 0;
  function openDoorSmooth() { doorTarget = 1; }
  function closeDoorSmooth() { doorTarget = 0; }

  function stepDoor(dt) {
    if (!type.door) return;                 // no door on this vehicle
    if (state.doorAngle === doorTarget) return;
    const speed = 1 / Math.max(type.door.openTime, 0.05);
    const d = doorTarget - state.doorAngle;
    const step = speed * dt;
    state.doorAngle += Math.abs(d) <= step ? d : Math.sign(d) * step;
    // Ease the visual angle too, so the swing accelerates then settles.
    const eased = state.doorAngle * state.doorAngle * (3 - 2 * state.doorAngle);
    const door = type.door ? parts[type.door.part] : null;
    if (door) {
      door.rotation.set(0, 0, 0);
      door.rotation.y = eased * type.door.openDeg * DEG * type.door.openSign;
    }
  }
  function isDoorMoving() { return state.doorAngle !== doorTarget; }

  // ---------- queries ----------
  function worldPoint(localX, localZ) {
    const s = Math.sin(state.yaw), c = Math.cos(state.yaw);
    return { x: state.x + s * localZ + c * localX, z: state.z + c * localZ - s * localX };
  }

  // The driver-side interaction point, in world space: where the prompt measures
  // from and where LOFI stands to mount. Vehicles with a real door use its hinge;
  // an open buggy, monster truck, tracked rig or snowmobile has none, so the
  // configured entry side is used instead.
  function doorPoint() {
    if (type.door?.hinge) {
      return worldPoint(type.door.hinge[0] + 0.15, type.door.hinge[2] + 0.2);
    }
    const e = type.entry?.offset || [-1.5, 0, 0];
    // Just outside the driver-side flank, at the front third of the body.
    return worldPoint(e[0] * 0.55, e[2] + (type.length || 3) * 0.12);
  }

  function entryPoint() {
    const e = type.entry.offset;
    return worldPoint(e[0], e[2]);
  }

  // A clear spot beside the vehicle for the player to stand after exiting.
  // Tries the configured side first, then further along and around the vehicle.
  function exitPoint(isFree) {
    const candidates = [
      [type.entry.offset[0], type.entry.offset[2]],
      [-2.5, 0.9], [-2.5, -1.2], [-2.9, 0.0],
      [2.4, 0.6], [2.4, -1.4], [0, -3.4], [0, 3.6],
    ];
    for (const [lx, lz] of candidates) {
      const p = worldPoint(lx, lz);
      if (!isFree || isFree(p.x, p.z)) return p;
    }
    return null;
  }

  function snapshot() {
    return {
      id: type.id,
      position: { x: +state.x.toFixed(2), y: +state.y.toFixed(2), z: +state.z.toFixed(2) },
      yaw: +state.yaw.toFixed(3),
      speed: +state.speed.toFixed(2),
      kmh: Math.round(state.speed * 3.6),
      steer: +state.steer.toFixed(3),
      wheelSpin: +state.wheelSpin.toFixed(2),
      door: +state.doorAngle.toFixed(2),
      occupied: state.occupied,
    };
  }

  function dispose() {
    groundFx?.dispose();
    if (mesh) root.remove(mesh);
    root.parent?.remove(root);
  }

  return {
    type, root, state, parts,
    place, update, sync, setDoor, setSurfaceSampler, attachParts,
    resetMechanics,
    openDoorSmooth, closeDoorSmooth, isDoorMoving,
    doorPoint, entryPoint, exitPoint, worldPoint,
    snapshot, dispose,
    get position() { return { x: state.x, y: state.y, z: state.z }; },
    get heading() { return state.yaw; },
  };
}
