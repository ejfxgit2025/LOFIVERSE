// A bounded board-riding pose, not an additive rotation layer. Restore the
// mixer output before its next tick, including bones absent from that clip.
// This prevents unkeyed hips/limbs from accumulating rotations across frames.
const STANCE = {
  root: [0, 0, 0], hips: [0, 0, 0],
  spine: [0.04, 0, 0], chest: [0.03, 0, 0],
  neck: [0, 0, 0], head: [-0.07, -0.45, 0],
  'shoulder.L': [0, 0, 0], 'shoulder.R': [0, 0, 0],
  'upperArm.L': [-0.12, 0, 0.62], 'upperArm.R': [-0.12, 0, -0.62],
  'foreArm.L': [-0.18, 0, 0.08], 'foreArm.R': [-0.18, 0, -0.08],
  'hand.L': [0, 0, 0], 'hand.R': [0, 0, 0],
  'thigh.L': [0.24, 0, 0], 'thigh.R': [0.24, 0, 0],
  'shin.L': [-0.48, 0, 0], 'shin.R': [-0.48, 0, 0],
  'foot.L': [0.24, 0, 0], 'foot.R': [0.24, 0, 0],
  'toe.L': [0, 0, 0], 'toe.R': [0, 0, 0],
};
const normalize = name => String(name || '').replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();

export function createFrostPose({ THREE, player }) {
  const root = player?.object;
  const nodes = new Map();
  root?.traverse?.(node => nodes.set(normalize(node.name), node));
  const e = new THREE.Euler();
  const sway = new THREE.Quaternion();
  const bones = [];
  for (const [name, angles] of Object.entries(STANCE)) {
    const node = root?.getObjectByName?.(name) || nodes.get(normalize(name));
    if (!node || node === root) continue;
    const position = node.position.clone();
    // The supplied rig has 0.32 / 0.30 m legs. Symmetric knee flexion
    // shortens them by this amount; compensate at the hips, not at the feet.
    if (name === 'hips') {
      // Knee-bend compensation plus the hoverboard attachment sink so both
      // soles rest on the FrostGlider deck's upper surface through launch,
      // glide and landing without changing the riding pose itself.
      position.y -= 0.62 * (1 - Math.cos(0.24)) + 0.20;
      position.z += 0.02 * Math.sin(0.24);
    }
    bones.push({ name, node, position,
      target: new THREE.Quaternion().setFromEuler(e.set(...angles)),
      beforeQ: new THREE.Quaternion(), beforeP: new THREE.Vector3() });
  }
  let weight = 0, applied = false;
  function restore() {
    if (!applied) return;
    for (const b of bones) {
      b.node.quaternion.copy(b.beforeQ);
      b.node.position.copy(b.beforeP);
    }
    applied = false;
  }
  function update(time) {
    // Also safe when invoked twice without an intervening mixer tick.
    restore();
    if (weight <= 0.001 || !bones.length) return;
    for (const b of bones) {
      b.beforeQ.copy(b.node.quaternion);
      b.beforeP.copy(b.node.position);
      b.node.quaternion.slerp(b.target, weight);
      b.node.position.lerp(b.position, weight);
      // Upper body only: never move either foot off the deck for balance FX.
      if (b.name === 'chest') {
        e.set(0, 0, Math.sin(time * 1.6) * 0.012 * weight);
        b.node.quaternion.multiply(sway.setFromEuler(e));
      }
    }
    applied = true;
  }
  function reset() { restore(); weight = 0; }
  return {
    setWeight(w) { weight = Math.max(0, Math.min(1, w)); },
    getWeight: () => weight,
    setPhase() {}, restore, update, reset,
    snapshot: () => ({ weight: +weight.toFixed(2), bones: bones.length, applied }),
  };
}
