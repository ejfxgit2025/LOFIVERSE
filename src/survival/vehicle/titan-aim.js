// Phase 04.5 follow-up: pure aim/turret math for the Titan arcade cannon.
// Kept separate from the renderer so the reticle clamping, shortest-arc turret
// smoothing and local/world direction transforms can be unit-tested directly.

export function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function wrapAngle(angle) {
  const TAU = Math.PI * 2;
  let a = (angle + Math.PI) % TAU;
  if (a < 0) a += TAU;
  return a - Math.PI;
}

// Rotate a vehicle-local vector by the hull heading (+Z forward at yaw 0).
export function localToWorld(lx, ly, lz, heading) {
  const c = Math.cos(heading), s = Math.sin(heading);
  return { x: lx * c + lz * s, y: ly, z: -lx * s + lz * c };
}

// Inverse of localToWorld: world vector -> vehicle-local vector.
export function worldToLocal(wx, wy, wz, heading) {
  const c = Math.cos(heading), s = Math.sin(heading);
  return { x: wx * c - wz * s, y: wy, z: wx * s + wz * c };
}

// Unit world direction for a local turret yaw (+ = right) and pitch (+ = up).
export function turretDirection(yaw, pitch, heading) {
  const cp = Math.cos(pitch);
  return localToWorld(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp, heading);
}

// Convert a local direction vector to turret yaw/pitch.
export function directionToAngles(lx, ly, lz) {
  const len = Math.hypot(lx, ly, lz) || 1;
  return {
    yaw: Math.atan2(lx / len, lz / len),
    pitch: Math.asin(clamp(ly / len, -1, 1)),
  };
}

// Smoothly turn the virtual turret toward its target. Exponential damping gives
// frame-rate independent easing; the angular-speed cap keeps fast flicks smooth.
export function stepTurret(current, target, dt, turnRate = 12, maxRate = 6.5) {
  const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const rate = Math.max(0.001, turnRate);
  const k = 1 - Math.exp(-rate * step);
  const dYaw = wrapAngle((target.yaw || 0) - (current.yaw || 0));
  const dPitch = (target.pitch || 0) - (current.pitch || 0);
  let yawStep = dYaw * k;
  let pitchStep = dPitch * k;
  if (Number.isFinite(maxRate) && maxRate > 0 && step > 0) {
    const cap = maxRate * step;
    yawStep = clamp(yawStep, -cap, cap);
    pitchStep = clamp(pitchStep, -cap, cap);
  }
  return {
    yaw: wrapAngle((current.yaw || 0) + yawStep),
    pitch: (current.pitch || 0) + pitchStep,
  };
}

// Local-space muzzle point: the configured rest muzzle orbits a fixed pivot
// under the turret yaw and pitch, so at yaw 0 / pitch 0 it matches CFG.muzzle.
export function turretMuzzleLocal(pivot, restMuzzle, yaw, pitch) {
  const oy = restMuzzle[1] - pivot[1];
  const oz = restMuzzle[2] - pivot[2];
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const py = oy * cp + oz * sp;
  const pz = oz * cp - oy * sp;
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  return {
    x: pivot[0] + pz * sy,
    y: pivot[1] + py,
    z: pivot[2] + pz * cy,
  };
}
