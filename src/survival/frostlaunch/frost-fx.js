// FrostLaunch visual effects. Pooled particles, shared additively-blended
// geometry and per-station independent FX meshes (the station body itself is
// never rotated or moved as an animation hack).
import { FROST_COLORS, FROST_FX } from './frost-config.js';

const _v = { x: 0, y: 0, z: 0 };

export function createFrostFx({ THREE, scene, quality = () => 'high' }) {
  let disposed = false;
  const lowQuality = () => quality() === 'low';

  // ---------- shared geometry + materials ----------
  const glowGeo = new THREE.RingGeometry(0.72, 1.0, 48);
  glowGeo.rotateX(-Math.PI / 2);
  const discGeo = new THREE.CircleGeometry(0.72, 40);
  discGeo.rotateX(-Math.PI / 2);
  const ringGeo = new THREE.TorusGeometry(1.0, 0.028, 8, 48);
  ringGeo.rotateX(Math.PI / 2);
  const iconGeo = new THREE.OctahedronGeometry(1, 0);
  const burstGeo = new THREE.RingGeometry(0.88, 1.0, 48);
  burstGeo.rotateX(-Math.PI / 2);
  const thrusterGeo = new THREE.SphereGeometry(0.11, 10, 8);

  const trailCount = FROST_FX.trailPool;
  const trailGeo = new THREE.BufferGeometry();
  const trailPos = new Float32Array(trailCount * 3);
  const trailCol = new Float32Array(trailCount * 3);
  for (let i = 0; i < trailCount; i++) trailPos[i * 3 + 1] = -9999;
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
  trailGeo.setAttribute('color', new THREE.BufferAttribute(trailCol, 3));
  const trailMat = new THREE.PointsMaterial({
    size: 0.26, transparent: true, opacity: 0.85, depthWrite: false,
    blending: THREE.AdditiveBlending, vertexColors: true, sizeAttenuation: true,
  });
  const trail = new THREE.Points(trailGeo, trailMat);
  trail.frustumCulled = false;
  trail.visible = false;
  scene.add(trail);
  let trailHead = 0, trailLife = 0;

  const snowCount = FROST_FX.snowPool;
  const snowGeo = new THREE.BufferGeometry();
  const snowPos = new Float32Array(snowCount * 3);
  const snowVel = new Float32Array(snowCount * 3);
  const snowLife = new Float32Array(snowCount);
  for (let i = 0; i < snowCount; i++) snowPos[i * 3 + 1] = -9999;
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  const snowMat = new THREE.PointsMaterial({
    color: 0xeaf7ff, size: 0.2, transparent: true, opacity: 0.8,
    depthWrite: false, sizeAttenuation: true,
  });
  const snow = new THREE.Points(snowGeo, snowMat);
  snow.frustumCulled = false;
  scene.add(snow);
  let snowCursor = 0;

  // ---------- station visuals ----------
  function buildStation(station) {
    const root = station.root;
    const mkGlowMat = (opacity) => new THREE.MeshBasicMaterial({
      color: FROST_COLORS.cyan, transparent: true, opacity,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const glow = new THREE.Mesh(glowGeo, mkGlowMat(0.35));
    glow.position.y = 0.045;
    glow.scale.setScalar(FROST_FX.glowRadius);
    root.add(glow);
    const disc = new THREE.Mesh(discGeo, mkGlowMat(0.06));
    disc.position.y = 0.035;
    disc.scale.setScalar(FROST_FX.glowRadius);
    root.add(disc);

    const chargeMatA = new THREE.MeshBasicMaterial({
      color: FROST_COLORS.cyan, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const chargeMatB = chargeMatA.clone();
    const ringA = new THREE.Mesh(ringGeo, chargeMatA);
    const ringB = new THREE.Mesh(ringGeo, chargeMatB);
    ringA.visible = ringB.visible = false;
    ringA.position.y = 0.55; ringB.position.y = 0.9;
    root.add(ringA, ringB);

    const iconMat = new THREE.MeshBasicMaterial({
      color: FROST_COLORS.cyan, transparent: true, opacity: 0.82,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const icon = new THREE.Mesh(iconGeo, iconMat);
    icon.scale.set(FROST_FX.iconSize, FROST_FX.iconSize * 1.55, FROST_FX.iconSize);
    icon.position.y = FROST_FX.iconHeight;
    root.add(icon);
    const iconHalo = new THREE.Mesh(ringGeo, iconMat.clone());
    iconHalo.material.color.setHex(FROST_COLORS.cyan);
    iconHalo.scale.setScalar(FROST_FX.iconSize * 1.5);
    iconHalo.rotation.x = Math.PI / 2;
    iconHalo.position.y = FROST_FX.iconHeight;
    root.add(iconHalo);

    const burstMat = new THREE.MeshBasicMaterial({
      color: FROST_COLORS.cyan, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const burst = new THREE.Mesh(burstGeo, burstMat);
    burst.position.y = 0.07;
    burst.visible = false;
    root.add(burst);

    let light = null;
    if (!lowQuality()) {
      light = new THREE.PointLight(FROST_COLORS.cyan, FROST_FX.stationPointLight.intensity, FROST_FX.stationPointLight.distance, FROST_FX.stationPointLight.decay);
      light.position.set(0, 1.4, 0);
      root.add(light);
    }
    station.fx = { glow, disc, ringA, ringB, icon, iconHalo, burst, light, burstT: -1, charge: 0 };
  }

  // Visual state → per-station material/FX update (no allocations).
  function updateStation(station, time, dt, visual) {
    const f = station.fx;
    if (!f) return;
    const mode = visual.mode || 'idle';
    const charge = Math.max(0, Math.min(1, visual.charge || 0));
    const near = Math.max(0, Math.min(1, visual.proximity || 0));
    let baseIntensity = FROST_FX.idleIntensity;
    let glowOpacity = 0.28 + 0.10 * Math.sin(time * 2.1 + station.index * 1.3);
    let iconOpacity = 0.72 + 0.16 * Math.sin(time * 2.6 + station.index);
    let iconY = FROST_FX.iconHeight + Math.sin(time * 1.6 + station.index) * FROST_FX.iconBob;
    if (mode === 'near') {
      baseIntensity = FROST_FX.proximityIntensity;
      glowOpacity = 0.5 + 0.16 * Math.sin(time * 4.2);
      iconOpacity = 0.95;
    } else if (mode === 'charge' || mode === 'launch') {
      baseIntensity = FROST_FX.chargeIntensity * (mode === 'launch' ? 1.4 : (0.35 + charge));
      glowOpacity = mode === 'launch' ? 0.95 : 0.55 + charge * 0.35;
      iconOpacity = 1;
      iconY += mode === 'launch' ? 0.25 : 0;
    } else if (mode === 'cooldown') {
      baseIntensity = FROST_FX.cooldownIntensity;
      glowOpacity = 0.06;
      iconOpacity = 0.16;
      iconY -= 0.25;
    }
    f.glow.material.opacity = glowOpacity;
    f.disc.material.opacity = mode === 'cooldown' ? 0.015 : 0.05 + glowOpacity * 0.12;
    f.icon.material.opacity = iconOpacity;
    f.iconHalo.material.opacity = iconOpacity * 0.55;
    f.icon.position.y = iconY;
    f.icon.rotation.y = time * FROST_FX.iconSpin + station.index;
    f.iconHalo.rotation.z = time * 0.5;
    if (f.light) f.light.intensity = FROST_FX.stationPointLight.intensity * (0.25 + baseIntensity * 0.75);

    // Charging rings: independent meshes rising above the pad, never rotating station.
    const showRings = (mode === 'charge' || mode === 'launch') && charge > 0.02;
    f.ringA.visible = f.ringB.visible = showRings;
    if (showRings) {
      const phase = (time * 1.9) % 1;
      const ph2 = (phase + 0.5) % 1;
      const s1 = 1.0 + ph2 * 0.75;
      f.ringA.scale.set(s1, 1, s1);
      f.ringA.position.y = 0.25 + ph2 * 1.7;
      f.ringA.material.opacity = (1 - ph2) * 0.85 * Math.max(0.15, charge);
      const s2 = 1.0 + phase * 0.75;
      f.ringB.scale.set(s2, 1, s2);
      f.ringB.position.y = 0.25 + phase * 1.7;
      f.ringB.material.opacity = (1 - phase) * 0.75 * Math.max(0.15, charge);
    }
    // Launch burst ring.
    if (f.burstT >= 0) {
      f.burstT += dt;
      const t = f.burstT / 0.62;
      if (t >= 1) {
        f.burstT = -1; f.burst.visible = false;
      } else {
        const s = 1.5 + t * 3.6;
        f.burst.scale.set(s, 1, s);
        f.burst.material.opacity = (1 - t) * 0.9;
      }
    }
  }

  function triggerLaunchBurst(station) {
    const f = station.fx;
    if (!f) return;
    f.burstT = 0;
    f.burst.visible = true;
    f.burst.scale.set(1.5, 1, 1.5);
    f.burst.material.opacity = 0.9;
  }

  // ---------- hoverboard FX ----------
  let board = null;
  const thrusters = [];
  function attachBoard(boardRoot) {
    board = boardRoot;
    const mat = new THREE.MeshBasicMaterial({
      color: FROST_COLORS.cyan, transparent: true, opacity: 0.85,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    for (const [x, y, z] of FROST_FX.thrusterOffsets) {
      const m = new THREE.Mesh(thrusterGeo, mat);
      m.position.set(x, y, z);
      m.scale.set(1.4, 0.8, 2.2);
      boardRoot.add(m);
      thrusters.push(m);
    }
  }
  function setThrusterLevel(level) {
    for (const m of thrusters) {
      m.visible = level > 0.01;
      m.material.opacity = 0.2 + level * 0.75;
    }
  }

  // Trail: fixed ring buffer of recent board rear positions, faded by age.
  function updateTrail(dt, gliding, boardX, boardY, boardZ, yaw, active) {
    trailLife += dt;
    if (gliding && active) {
      const backX = boardX - Math.sin(yaw) * 0.62;
      const backZ = boardZ - Math.cos(yaw) * 0.62;
      const idx = trailHead;
      trailPos[idx * 3] = backX;
      trailPos[idx * 3 + 1] = boardY + 0.2;
      trailPos[idx * 3 + 2] = backZ;
      trailCol[idx * 3] = 0.22; trailCol[idx * 3 + 1] = 0.9; trailCol[idx * 3 + 2] = 1;
      trailHead = (trailHead + 1) % trailCount;
      trail.visible = true;
    } else if (trail.visible) {
      // Fade out quickly; clear all once dark so nothing lingers after landing.
      let any = false;
      for (let i = 0; i < trailCount; i++) {
        const base = i * 3;
        trailCol[base] *= 0.86; trailCol[base + 1] *= 0.86; trailCol[base + 2] *= 0.86;
        if (trailCol[base + 2] > 0.03) any = true;
      }
      trailGeo.attributes.color.needsUpdate = true;
      if (!any) {
        trail.visible = false;
        for (let i = 0; i < trailCount; i++) { trailPos[i * 3 + 1] = -9999; trailCol[i * 3] = 0; trailCol[i * 3 + 1] = 0; trailCol[i * 3 + 2] = 0; }
        trailHead = 0;
      }
    }
    trailGeo.attributes.position.needsUpdate = true;
  }
  function clearTrail() {
    trail.visible = false;
    for (let i = 0; i < trailCount; i++) {
      trailPos[i * 3 + 1] = -9999;
      trailCol[i * 3] = 0; trailCol[i * 3 + 1] = 0; trailCol[i * 3 + 2] = 0;
    }
    trailHead = 0;
    trailGeo.attributes.position.needsUpdate = true;
    trailGeo.attributes.color.needsUpdate = true;
  }

  // Snow burst (launch displacement + landing puff), pooled.
  function snowBurst(x, y, z, count, power, dirX = 0, dirZ = 0, upBias = 1) {
    if (lowQuality()) count = Math.ceil(count * 0.55);
    for (let n = 0; n < count; n++) {
      const i = snowCursor;
      snowCursor = (snowCursor + 1) % snowCount;
      const a = Math.random() * Math.PI * 2;
      const spread = 0.5 + Math.random() * 1.6;
      snowPos[i * 3] = x + Math.cos(a) * 0.4 * spread;
      snowPos[i * 3 + 1] = y + 0.06 + Math.random() * 0.14;
      snowPos[i * 3 + 2] = z + Math.sin(a) * 0.4 * spread;
      snowVel[i * 3] = Math.cos(a) * power * spread * 0.55 + dirX * power * 0.45;
      snowVel[i * 3 + 1] = (1.4 + Math.random() * 2.2) * power * 0.55 * upBias;
      snowVel[i * 3 + 2] = Math.sin(a) * power * spread * 0.55 + dirZ * power * 0.45;
      snowLife[i] = 0.45 + Math.random() * 0.5;
    }
  }

  function updateSnow(dt) {
    let dirty = false;
    for (let i = 0; i < snowCount; i++) {
      if (snowLife[i] <= 0) continue;
      snowLife[i] -= dt;
      const base = i * 3;
      if (snowLife[i] <= 0) {
        snowPos[base + 1] = -9999;
        dirty = true;
        continue;
      }
      snowVel[base + 1] -= 6.5 * dt;
      snowPos[base] += snowVel[base] * dt;
      snowPos[base + 1] += snowVel[base + 1] * dt;
      snowPos[base + 2] += snowVel[base + 2] * dt;
      if (snowPos[base + 1] < -50) { snowLife[i] = 0; snowPos[base + 1] = -9999; }
      dirty = true;
    }
    if (dirty) snowGeo.attributes.position.needsUpdate = true;
  }

  function clearSnow() {
    for (let i = 0; i < snowCount; i++) {
      snowLife[i] = 0;
      snowPos[i * 3 + 1] = -9999;
    }
    snowGeo.attributes.position.needsUpdate = true;
  }

  function update(dt) {
    if (disposed) return;
    updateSnow(dt);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    scene.remove(trail);
    scene.remove(snow);
    trailGeo.dispose(); trailMat.dispose();
    snowGeo.dispose(); snowMat.dispose();
    glowGeo.dispose(); discGeo.dispose(); ringGeo.dispose();
    iconGeo.dispose(); burstGeo.dispose(); thrusterGeo.dispose();
    thrusters.length = 0;
    board = null;
  }

  return {
    buildStation, updateStation, triggerLaunchBurst,
    attachBoard, setThrusterLevel,
    updateTrail, clearTrail,
    snowBurst, clearSnow, update, dispose,
  };
}
