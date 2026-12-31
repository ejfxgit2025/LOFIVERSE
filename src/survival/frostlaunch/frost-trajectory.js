// FrostLaunch trajectory + validation. Pure math so it can be unit tested with
// mock terrain and solids: no THREE dependency, no document access.
import { FROST_BALANCE, FROST_LIMITS, arcHeightFor, flightTimeFor } from './frost-config.js';

const _sample = { x: 0, y: 0, z: 0 };

export function pointOverlapsSolid(shape, x, z, radius) {
  if (!shape) return false;
  if (shape.r !== undefined) {
    const dx = x - shape.x, dz = z - shape.z;
    const rr = shape.r + radius;
    return dx * dx + dz * dz < rr * rr;
  }
  if (shape.halfW !== undefined) {
    const yaw = shape.yaw || 0;
    const cs = Math.cos(-yaw), sn = Math.sin(-yaw);
    const dx = x - shape.x, dz = z - shape.z;
    const lx = dx * cs - dz * sn;
    const lz = dx * sn + dz * cs;
    return Math.abs(lx) < shape.halfW + radius && Math.abs(lz) < shape.halfD + radius;
  }
  return false;
}

export function arcY(plan, u) {
  const base = plan.startY + (plan.endY - plan.startY) * u;
  return base + plan.arc * Math.sin(Math.PI * u);
}

export function samplePlan(plan, u, out = _sample) {
  const t = Math.max(0, Math.min(1, u));
  out.x = plan.startX + plan.dx * plan.distance * t;
  out.z = plan.startZ + plan.dz * plan.distance * t;
  out.y = arcY(plan, t);
  return out;
}

// Exact vertical slope of the parabola at time fraction u, used for board pitch.
export function planPitch(plan, u) {
  const t = Math.max(0, Math.min(1, u));
  const dydu = (plan.endY - plan.startY) + plan.arc * Math.PI * Math.cos(Math.PI * t);
  const horizontal = Math.max(0.001, plan.distance);
  return Math.atan2(dydu, horizontal);
}

export function planVelocity(plan, u) {
  const t = Math.max(0, Math.min(1, u));
  const inv = 1 / Math.max(0.2, plan.duration);
  const vy = ((plan.endY - plan.startY) + plan.arc * Math.PI * Math.cos(Math.PI * t)) * inv;
  const vh = plan.distance * inv;
  return { x: plan.dx * vh, y: vy, z: plan.dz * vh };
}

function terrainClear(context, x, z) {
  const y = context.heightAt(x, z);
  return Number.isFinite(y) ? y : null;
}

// Landing-only validation used by both the aim preview and safe recovery.
export function validateLanding(x, z, context) {
  const L = FROST_LIMITS;
  if (!Number.isFinite(x) || !Number.isFinite(z)) return { ok: false, reason: 'NO TARGET' };
  const min = -2000 + L.worldMargin, max = 2000 - L.worldMargin;
  if (x < min || x > max || z < min || z > max) return { ok: false, reason: 'OUTSIDE WORLD BOUNDS' };
  const ground = terrainClear(context, x, z);
  if (ground === null) return { ok: false, reason: 'UNLOADED TERRAIN' };
  if (context.isWater?.(x, z, ground)) return { ok: false, reason: 'WATER — CHOOSE LAND' };
  // Steep terrain check: height delta around the landing disc.
  const probe = 1.25;
  const h0 = ground;
  const hs = [
    terrainClear(context, x + probe, z), terrainClear(context, x - probe, z),
    terrainClear(context, x, z + probe), terrainClear(context, x, z - probe),
  ];
  if (hs.some(v => v === null)) return { ok: false, reason: 'UNLOADED TERRAIN' };
  let slope = 0;
  for (const h of hs) slope = Math.max(slope, Math.abs(h - h0) / probe);
  if (slope > L.landingSlopeMax) return { ok: false, reason: 'STEEP TERRAIN' };
  const solids = context.probeSolids?.(x, z, L.landingProbeRadius) || [];
  for (let i = 0; i < solids.length; i++) {
    const sh = solids[i];
    if (!pointOverlapsSolid(sh, x, z, L.landingProbeRadius)) continue;
    const base = sh.y ?? h0 - 5;
    const top = base + (sh.h ?? 3);
    if (base < h0 + 1.8 && top > h0 + 0.15) return { ok: false, reason: 'OBSTACLE AT LANDING' };
  }
  return { ok: true, reason: 'VALID', ground };
}

// Builds a complete, validated flight plan for one aim state.
export function createFlightPlan({ start, dirX, dirZ, distance, context }) {
  const B = FROST_BALANCE, L = FROST_LIMITS;
  const len = Math.hypot(dirX, dirZ);
  const dx = len > 1e-6 ? dirX / len : 0;
  const dz = len > 1e-6 ? dirZ / len : 1;
  const dist = Math.max(0, Math.min(2000, distance));
  const startY = terrainClear(context, start.x, start.z);
  const endX = start.x + dx * dist, endZ = start.z + dz * dist;
  const plan = {
    startX: start.x, startZ: start.z, startY: startY ?? 0,
    endX, endZ, endY: startY ?? 0,
    dx, dz, distance: dist,
    duration: flightTimeFor(Math.max(B.minDistance, Math.min(B.maxDistance, dist))),
    arc: arcHeightFor(Math.max(B.minDistance, Math.min(B.maxDistance, dist))),
    valid: false, reason: 'DRAG TO AIM', targetValid: false, terrain: [],
  };
  if (startY === null) { plan.reason = 'UNLOADED TERRAIN'; return plan; }
  const landing = validateLanding(endX, endZ, context);
  plan.targetValid = landing.ok;
  plan.endY = landing.ground ?? startY;
  if (dist < B.minDistance) { plan.reason = `TOO CLOSE · MIN ${B.minDistance} M`; return plan; }
  if (dist > B.maxDistance) { plan.reason = `TOO FAR · MAX ${B.maxDistance} M`; return plan; }
  if (!landing.ok) { plan.reason = landing.reason; return plan; }
  // Terrain + obstacle clearance along the arc.
  const samples = L.pathSamples;
  for (let i = 1; i < samples; i++) {
    const u = i / samples;
    samplePlan(plan, u, _sample);
    const ground = terrainClear(context, _sample.x, _sample.z);
    if (ground === null) { plan.reason = 'UNLOADED TERRAIN'; return plan; }
    if (_sample.y - ground < L.pathClearance) { plan.reason = 'TERRAIN BLOCKED'; return plan; }
    const solids = context.probeSolids?.(_sample.x, _sample.z, L.solidClearance) || [];
    for (let k = 0; k < solids.length; k++) {
      const sh = solids[k];
      if (!pointOverlapsSolid(sh, _sample.x, _sample.z, L.solidClearance)) continue;
      const base = sh.y ?? ground - 5;
      const top = base + (sh.h ?? 3);
      if (base < _sample.y + 0.7 && top > _sample.y - 0.7) {
        plan.reason = 'OBSTACLE IN PATH';
        return plan;
      }
    }
  }
  plan.valid = true;
  plan.reason = 'VALID';
  return plan;
}

// Safe recovery if a landing site has become invalid mid-flight: test rings
// around the intended target, nearest first, and fall back to the original
// target (validated at selection) when nothing closer passes.
export function findSafeLanding(targetX, targetZ, context, startX = 0, startZ = 0) {
  const L = FROST_LIMITS;
  const first = validateLanding(targetX, targetZ, context);
  if (first.ok) return { x: targetX, z: targetZ, ground: first.ground, adjusted: false };
  let best = null, bestD = Infinity;
  const baseAngle = Math.atan2(targetX - startX, targetZ - startZ);
  for (let ring = 1; ring <= L.safeRecoveryRings; ring++) {
    const radius = (L.safeRecoveryRadius * ring) / L.safeRecoveryRings;
    const steps = 8;
    for (let s = 0; s < steps; s++) {
      // Bias search forward from the travel direction.
      const angle = baseAngle + ((s % 2 ? -1 : 1) * Math.ceil(s / 2) * Math.PI * 2) / steps;
      const x = targetX + Math.sin(angle) * radius;
      const z = targetZ + Math.cos(angle) * radius;
      const res = validateLanding(x, z, context);
      if (!res.ok) continue;
      const d = Math.hypot(x - targetX, z - targetZ);
      if (d < bestD) { bestD = d; best = { x, z, ground: res.ground, adjusted: true }; }
    }
    if (best) break;
  }
  if (best) return best;
  return { x: targetX, z: targetZ, ground: first.ground ?? null, adjusted: false, fallback: true };
}
