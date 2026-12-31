// FrostHoops procedural pose layer for LOFI. The character GLB has no
// basketball clips, so authored clips (crouch/jump/idle) supply the full-body
// motion and this module layers small rotational offsets for holding, aiming,
// releasing, celebrating and missing. Offsets are purely rotational and
// weight-blended, so limbs never invert or snap. Same approach as frost-pose.

const BONE_OFFSETS = {
  // hold: two hands together in front of the CHEST, elbows clearly lifted so
  // the carry reads from behind the character.
  hold: {
    spine: { x: 0.10, y: 0, z: 0 },
    chest: { x: 0.06, y: 0, z: 0 },
    head: { x: -0.08, y: 0, z: 0 },
    'upperArm.L': { x: -1.22, y: 0.22, z: 0.40 },
    'upperArm.R': { x: -1.22, y: -0.22, z: -0.40 },
    'foreArm.L': { x: -1.35, y: 0.16, z: 0.08 },
    'foreArm.R': { x: -1.35, y: -0.16, z: -0.08 },
    'thigh.L': { x: -0.10, y: 0, z: 0.05 },
    'thigh.R': { x: -0.10, y: 0, z: -0.05 },
    'shin.L': { x: 0.16, y: 0, z: 0 },
    'shin.R': { x: 0.16, y: 0, z: 0 },
  },
  // aim: power-scaled athletic crouch with the ball carried high (scaled by
  // `power` in applyPose: legs bend, arms lift toward the release point).
  aim: {
    spine: { x: 0.16, y: 0, z: 0 },
    chest: { x: 0.05, y: 0, z: 0 },
    head: { x: -0.16, y: 0, z: 0 },
    'upperArm.L': { x: -1.55, y: 0.14, z: 0.26 },
    'upperArm.R': { x: -1.55, y: -0.14, z: -0.26 },
    'foreArm.L': { x: -1.05, y: 0.14, z: 0 },
    'foreArm.R': { x: -1.05, y: -0.14, z: 0 },
    'thigh.L': { x: -0.42, y: 0, z: 0.08 },
    'thigh.R': { x: -0.42, y: 0, z: -0.08 },
    'shin.L': { x: 0.62, y: 0, z: 0 },
    'shin.R': { x: 0.62, y: 0, z: 0 },
    'foot.L': { x: -0.14, y: 0, z: 0 },
    'foot.R': { x: -0.14, y: 0, z: 0 },
  },
  // release: full extension, arms up toward the rim, wrists forward.
  release: {
    spine: { x: -0.06, y: 0, z: 0 },
    chest: { x: -0.04, y: 0, z: 0 },
    head: { x: -0.10, y: 0, z: 0 },
    'upperArm.L': { x: -2.55, y: 0.10, z: 0.16 },
    'upperArm.R': { x: -2.55, y: -0.10, z: -0.16 },
    'foreArm.L': { x: -0.16, y: 0.06, z: 0 },
    'foreArm.R': { x: -0.16, y: -0.06, z: 0 },
    'thigh.L': { x: -0.06, y: 0, z: 0.03 },
    'thigh.R': { x: -0.06, y: 0, z: -0.03 },
    'shin.L': { x: 0.10, y: 0, z: 0 },
    'shin.R': { x: 0.10, y: 0, z: 0 },
  },
  // celebrate: both arms straight up, chest open.
  celebrate: {
    spine: { x: -0.10, y: 0, z: 0 },
    chest: { x: -0.06, y: 0, z: 0 },
    head: { x: -0.14, y: 0, z: 0 },
    'upperArm.L': { x: -2.9, y: 0.16, z: 0.22 },
    'upperArm.R': { x: -2.9, y: -0.16, z: -0.22 },
    'foreArm.L': { x: -0.10, y: 0, z: 0 },
    'foreArm.R': { x: -0.10, y: 0, z: 0 },
  },
  // reaction: missed shot slump.
  reaction: {
    spine: { x: 0.22, y: 0, z: 0 },
    head: { x: 0.18, y: 0, z: 0 },
    'upperArm.L': { x: 0.16, y: 0, z: 0.10 },
    'upperArm.R': { x: 0.16, y: 0, z: -0.10 },
    'foreArm.L': { x: -0.30, y: 0, z: 0 },
    'foreArm.R': { x: -0.30, y: 0, z: 0 },
  },
};

const POSE_NAMES = Object.keys(BONE_OFFSETS);
const ALL_BONES = [...new Set(POSE_NAMES.flatMap(n => Object.keys(BONE_OFFSETS[n])))];

function normalizeBoneName(name) {
  return String(name || '').replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();
}

export function createHoopsPose({ THREE, player } = {}) {
  const bones = [];
  let allBones = null;
  const collectBones = () => {
    if (allBones) return allBones;
    allBones = [];
    player?.object?.traverse?.(node => { if (node?.isBone || node?.isObject3D) allBones.push(node); });
    return allBones;
  };
  for (const name of ALL_BONES) {
    let node = player?.object?.getObjectByName?.(name);
    if (!node) {
      const wanted = normalizeBoneName(name);
      for (const n of collectBones()) {
        if (normalizeBoneName(n.name) === wanted) { node = n; break; }
      }
    }
    if (node?.isBone || node?.isObject3D) bones.push({ name, node, base: node.quaternion.clone(), written: false });
  }

  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  // Per-pose weights (0..1). `applied` tracks whether anything was written so
  // reset() can stop cleanly without one extra write.
  const weights = Object.fromEntries(POSE_NAMES.map(n => [n, 0]));
  let applied = false;
  let aimPower = 0;

  function setWeight(pose, w) { if (pose in weights) weights[pose] = Math.max(0, Math.min(1.2, w)); }
  function getWeight(pose) { return weights[pose] || 0; }
  function setAimPower(p) { aimPower = Math.max(0, Math.min(1, p)); }
  function clear() {
    for (const b of bones) if (b.written) { b.node.quaternion.copy(b.base); b.written = false; }
  }
  function reset() { clear(); for (const n of POSE_NAMES) weights[n] = 0; aimPower = 0; applied = false; }
  const handL = collectBones().find(n => normalizeBoneName(n.name) === 'handl');
  const handR = collectBones().find(n => normalizeBoneName(n.name) === 'handr');
  const left = new THREE.Vector3(), right = new THREE.Vector3();
  function handAnchor(out) {
    if (!handL || !handR) return false;
    player.object.updateMatrixWorld(true);
    handL.getWorldPosition(left); handR.getWorldPosition(right);
    out.x = (left.x+right.x)/2; out.y = (left.y+right.y)/2 + 0.04; out.z = (left.z+right.z)/2;
    return true;
  }

  // Run AFTER player.update(): the mixer has written the clip pose this frame.
  function update(time) {
    applied = false;
    for (const name of ALL_BONES) {
      let ox = 0, oy = 0, oz = 0, w = 0;
      for (const pose of POSE_NAMES) {
        const pw = weights[pose];
        const off = BONE_OFFSETS[pose][name];
        if (!(pw > 0) || !off) continue;
        let scale = pw;
        if (pose === 'aim') {
          // Power drives the crouch depth and the arm lift inside the aim pose.
          const leg = name.startsWith('thigh') || name.startsWith('shin') || name.startsWith('foot');
          scale = pw * (leg ? 0.35 + 0.65 * aimPower : 0.55 + 0.45 * aimPower);
        }
        ox += off.x * scale; oy += (off.y || 0) * scale; oz += (off.z || 0) * scale;
        w = Math.min(1.2, w + pw);
      }
      if (w <= 0.001) continue;
      applied = true;
      // Subtle live balance so holds do not look frozen.
      if (name === 'upperArm.L' || name === 'upperArm.R') ox += Math.sin(time * 1.7) * 0.03 * w;
      if (name === 'spine') oy += Math.sin(time * 1.1) * 0.02 * w;
      e.set(ox, oy, oz, 'XYZ');
      q.setFromEuler(e);
      const bone = bones.find(b => b.name === name);
      if (bone) {
        if (bone.written) bone.node.quaternion.copy(bone.base);
        bone.base.copy(bone.node.quaternion);
        bone.node.quaternion.multiply(q);
        bone.written = true;
      }
    }
  }

  function snapshot() {
    return {
      bones: bones.length,
      applied,
      weights: Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, +v.toFixed(2)])),
      aimPower: +aimPower.toFixed(2),
    };
  }

  return { setWeight, getWeight, setAimPower, update, clear, reset, handAnchor, snapshot, boneNames: ALL_BONES,
    // Live weights object (no per-frame allocation for callers).
    get weights() { return weights; } };
}

// Where the held ball sits, in LOFI's local space (feet origin, +Z forward),
// as a function of pose weights and aim power. The system converts to world.
export function heldBallLocal(weights, aimPower) {
  const aim = weights.aim || 0, hold = weights.hold || 0, release = weights.release || 0;
  // Between the hands: chest-high at hold, rising toward the release point as
  // the aim deepens and full release height during the throw.
  const height = 1.12 + 0.95 * aim * aimPower + 1.15 * release;
  const ahead = 0.34 + 0.10 * aim - 0.06 * release;
  const side = 0.22;                          // carried on the shooting-hand side
  const w = Math.max(hold, aim, release);
  return { x: side * Math.min(1.2, w), y: height * Math.min(1.2, w), z: ahead * Math.min(1.2, w) };
}
