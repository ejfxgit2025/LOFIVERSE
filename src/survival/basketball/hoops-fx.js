// FrostHoops FX: one pooled additive particle system for score bursts and a
// tiny snow puff on hard bounces. No per-frame allocation: points live in a
// fixed buffer for the whole session and are recycled.
export function createHoopsFx({ THREE, scene, quality = () => 'high' } = {}) {
  const POOL = 64;
  const positions = new Float32Array(POOL * 3);
  const seeds = new Float32Array(POOL * 4);      // vx, vy, vz, life
  const alive = new Uint8Array(POOL);
  let cursor = 0;
  let active = 0;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0x9fe8ff, size: 0.16, sizeAttenuation: true,
    transparent: true, opacity: 0.95, depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geometry, material);
  points.name = 'hoops-fx';
  points.frustumCulled = false;
  points.visible = false;
  scene.add(points);

  function spawn(x, y, z, count, spread, up, tint) {
    if (tint !== undefined) material.color.setHex(tint);
    let q = 'high';
    try { const v = quality(); q = typeof v === 'string' ? v : (v?.name || 'high'); } catch { /* default */ }
    const scale = q === 'low' ? 0.5 : q === 'medium' ? 0.75 : 1;
    const n = Math.max(2, Math.round(count * scale));
    for (let i = 0; i < n; i++) {
      const idx = cursor;
      cursor = (cursor + 1) % POOL;
      const a = (i / n) * Math.PI * 2;
      const r = spread * (0.4 + 0.6 * ((i * 2654435761 % 1024) / 1024));
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      seeds[idx * 4] = Math.cos(a) * r;
      seeds[idx * 4 + 1] = up * (0.6 + 0.8 * ((i * 40503 % 977) / 977));
      seeds[idx * 4 + 2] = Math.sin(a) * r;
      seeds[idx * 4 + 3] = 0.9 + ((i * 6971 % 313) / 313) * 0.5;
      alive[idx] = 1;
    }
    active = POOL;
    points.visible = true;
  }

  function update(dt) {
    if (!active) return;
    let any = false;
    for (let i = 0; i < POOL; i++) {
      if (!alive[i]) continue;
      seeds[i * 4 + 3] -= dt;
      if (seeds[i * 4 + 3] <= 0) { alive[i] = 0; continue; }
      any = true;
      seeds[i * 4 + 1] -= 4.4 * dt;                    // gravity
      positions[i * 3] += seeds[i * 4] * dt;
      positions[i * 3 + 1] += seeds[i * 4 + 1] * dt;
      positions[i * 3 + 2] += seeds[i * 4 + 2] * dt;
    }
    geometry.attributes.position.needsUpdate = true;
    if (!any) { active = 0; points.visible = false; }
  }

  // API used by the system module.
  function scoreBurst(x, y, z) { spawn(x, y, z, 26, 2.4, 3.4, 0x9fe8ff); }
  function recordBurst(x, y, z) { spawn(x, y, z, 34, 2.8, 4.0, 0xffc24d); }
  function snowPuff(x, y, z, strength = 1) { spawn(x, y, z, Math.round(8 * strength), 1.1 * strength, 1.1, 0xeaf7ff); }

  function dispose() {
    scene.remove(points);
    geometry.dispose();
    material.dispose();
    active = 0;
  }

  return { update, scoreBurst, recordBurst, snowPuff, dispose, get active() { return active > 0; } };
}
