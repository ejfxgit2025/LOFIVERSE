// Phase 04.5 — Titan Premium Arcade Shooting System.
//
// Exclusive to the Titan tracked vehicle (see TITAN.shooting in fleet-config.js).
// The attached bullet.glb is loaded ONCE, its geometry/materials are shared by
// every pooled projectile mesh, and every temporary effect (trail embers, smoke,
// muzzle/impact flashes, impact bursts) lives in reusable pools that are recycled
// automatically on expiry, impact or exit.
//
// Visual density follows the active LOW / MEDIUM / HIGH graphics tier; gameplay
// (cooldown, speed, collision, lifetime) is identical across tiers.
//
// Integration hook for future zombie combat:
//   const hooks = arcade.setHooks({ onFire(event), onImpact(event) })
//   arcade.spawnImpact(x, y, z, nx, ny, nz, kind)   // call from combat code
// onImpact receives { x, y, z, nx, ny, nz, kind, id, distance }.
import { repairTextureImages } from '../asset-cache.js';
import { createArcadeFlashTexture } from './arcade-flash-texture.js';
import { createCompatibleGLTFLoader } from '../gltf-loader.js';
import { createArcadeAudio } from '../../effects/arcade-audio.js';
import {
  clamp, worldToLocal, localToWorld, directionToAngles, stepTurret,
  turretDirection, turretMuzzleLocal,
} from './titan-aim.js';

const TMP = { x: 0, y: 0, z: 0 };

export function createTitanArcade({ THREE, scene, camera, doc = null,
  surfaceY, collidersNear, quality = () => 'high', type = null }) {
  const CFG = type?.shooting || null;
  if (!CFG) return null;
  // Real Vector3: Three.js Quaternion.setFromUnitVectors calls vFrom.dot(),
  // so a plain literal here threw on the very first shot.
  const FWD = new THREE.Vector3(0, 0, 1);
  const P = CFG.projectile;
  const FX = CFG.fx;
  const GLOW_CAP = 190, SMOKE_CAP = 140, FLASH_MAX = 6;

  let loaderPromise = null;
  function getLoader() {
    loaderPromise ||= createCompatibleGLTFLoader();
    return loaderPromise;
  }

  // ---- shared runtime state ------------------------------------------------
  let root = null;                 // group holding pooled projectile meshes
  let template = null;
  let loading = null;
  let loaded = false;
  let loadFailed = false;
  let active = false;
  let boundBody = null;
  let cooldownLeft = 0;
  let flashTimer = 0;
  const stats = { shots: 0, impacts: 0, active: 0, recycled: 0 };
  let hooks = { onFire: null, onImpact: null };
  const audio = createArcadeAudio();

  const crosshair = doc?.querySelector?.('#titan-crosshair');
  const rootEl = doc?.querySelector?.('#survival');
  const canvasEl = doc?.querySelector?.('.survival-canvas');

  // Independent screen-space reticle (0..1, V down) + smooth virtual turret.
  // Camera keeps its approved chase framing; only the reticle and cannon move.
  const RETICLE = CFG.aim?.reticle || {};
  const TURRET = CFG.turret || {};
  const PIVOT = TURRET.pivot || [0, 2.12, 0.70];
  const MUZZLE_REST = CFG.muzzle || [0, 2.42, 2.3];
  const reticle = { u: 0.5, v: 0.5, styleU: -1, styleV: -1 };
  const turret = { yaw: 0, pitch: 0, targetYaw: 0, targetPitch: 0 };
  let raycaster = null, aimNdc = null;

  const projectiles = [];          // pooled { mesh, active, pos, vel, life, ... }
  let cursor = 0;

  // ---- procedural sprite textures (no external files) ----------------------
  const makeFlashTexture=()=>createArcadeFlashTexture(THREE);

  // ---- particle systems: one additive glow layer + one soft smoke layer -----
  const PARTICLE_VS = `
    attribute float aSize;
    attribute float aAlpha;
    attribute vec3 aColor;
    uniform float uPixelScale;
    varying vec3 vColor;
    varying float vAlpha;
    void main() {
      vColor = aColor; vAlpha = aAlpha;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = clamp(aSize * uPixelScale / max(0.15, -mv.z), 0.0, 256.0);
      gl_Position = projectionMatrix * mv;
    }`;
  const PARTICLE_FS_GLOW = `
    varying vec3 vColor; varying float vAlpha;
    void main() {
      vec2 d = gl_PointCoord - 0.5;
      float r = length(d) * 2.0;
      if (r > 1.0) discard;
      float a = smoothstep(1.0, 0.12, r);
      float core = smoothstep(0.55, 0.0, r);
      gl_FragColor = vec4(vColor * (0.85 + core * 0.95), a * vAlpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;
  const PARTICLE_FS_SMOKE = `
    varying vec3 vColor; varying float vAlpha;
    void main() {
      vec2 d = gl_PointCoord - 0.5;
      float r = length(d) * 2.0;
      if (r > 1.0) discard;
      float a = smoothstep(1.0, 0.28, r);
      gl_FragColor = vec4(vColor, a * vAlpha);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`;

  function makeParticleLayer(cap, fragmentShader, additive) {
    const pos = new Float32Array(cap * 3);
    const col = new Float32Array(cap * 3);
    const size = new Float32Array(cap);
    const alpha = new Float32Array(cap);
    for (let i = 0; i < cap; i++) pos[i * 3 + 1] = -9999;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    const mat = new THREE.ShaderMaterial({
      vertexShader: PARTICLE_VS, fragmentShader,
      uniforms: { uPixelScale: { value: 600 } },
      transparent: true, depthWrite: false, depthTest: true,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = additive ? 7 : 6;
    points.visible = false;
    const state = {
      cap, pos, col, size, alpha, geo, mat, points, cursor: 0, alive: 0, colDirty: false,
      vx: new Float32Array(cap), vy: new Float32Array(cap), vz: new Float32Array(cap),
      life: new Float32Array(cap), maxLife: new Float32Array(cap),
      s0: new Float32Array(cap), s1: new Float32Array(cap),
      a0: new Float32Array(cap), grav: new Float32Array(cap), drag: new Float32Array(cap),
    };
    return state;
  }

  let glow = null, smoke = null;
  let flashMeshes = [];

  function ensureEffects() {
    if (glow || !scene) return;
    root = new THREE.Group();
    root.name = 'titan-arcade-fx';
    scene.add(root);
    glow = makeParticleLayer(GLOW_CAP, PARTICLE_FS_GLOW, true);
    smoke = makeParticleLayer(SMOKE_CAP, PARTICLE_FS_SMOKE, false);
    root.add(smoke.points, glow.points);
    // Pooled flash sprites (muzzle + impact).
    const tex = makeFlashTexture();
    for (let i = 0; i < FLASH_MAX; i++) {
      const mat = new THREE.SpriteMaterial({
        map: tex, color: 0xffb347, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.AdditiveBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sprite.renderOrder = 8;
      root.add(sprite);
      flashMeshes.push({ sprite, mat, life: 0, maxLife: 0, s0: 0, s1: 1 });
    }
  }

  function emit(layer, x, y, z, vx, vy, vz, s0, s1, r, g, b, alpha, life, grav = 0, drag = 0) {
    if (!layer) return;
    const i = layer.cursor;
    layer.cursor = (layer.cursor + 1) % layer.cap;
    layer.pos[i * 3] = x; layer.pos[i * 3 + 1] = y; layer.pos[i * 3 + 2] = z;
    layer.col[i * 3] = r; layer.col[i * 3 + 1] = g; layer.col[i * 3 + 2] = b;
    layer.size[i] = s0; layer.alpha[i] = alpha;
    layer.vx[i] = vx; layer.vy[i] = vy; layer.vz[i] = vz;
    layer.life[i] = life; layer.maxLife[i] = life;
    layer.s0[i] = s0; layer.s1[i] = s1; layer.a0[i] = alpha;
    layer.grav[i] = grav; layer.drag[i] = drag;
    layer.colDirty = true;
    layer.points.visible = true;
  }

  function updateParticleLayer(layer, dt) {
    // Hidden = no live particles: skip all CPU work and GPU buffer uploads.
    if (!layer || !layer.points.visible) return;
    let any = false, changed = false;
    const { cap, pos, size, alpha, life, maxLife } = layer;
    for (let i = 0; i < cap; i++) {
      let l = life[i];
      if (l <= 0) continue;
      changed = true;
      l -= dt;
      if (l <= 0) {
        life[i] = 0;
        alpha[i] = 0;
        pos[i * 3 + 1] = -9999;
        continue;
      }
      any = true;
      life[i] = l;
      const d = Math.max(0, 1 - layer.drag[i] * dt);
      layer.vx[i] *= d; layer.vy[i] = layer.vy[i] * d + layer.grav[i] * dt; layer.vz[i] *= d;
      pos[i * 3] += layer.vx[i] * dt;
      pos[i * 3 + 1] += layer.vy[i] * dt;
      pos[i * 3 + 2] += layer.vz[i] * dt;
      const q = l / maxLife[i];
      const t = 1 - q;
      size[i] = layer.s0[i] + (layer.s1[i] - layer.s0[i]) * t;
      alpha[i] = layer.a0[i] * q * (0.35 + 0.65 * q);
    }
    if (changed) {
      layer.geo.attributes.position.needsUpdate = true;
      layer.geo.attributes.aSize.needsUpdate = true;
      layer.geo.attributes.aAlpha.needsUpdate = true;
    }
    // Colours are written once on emit, never per frame.
    if (layer.colDirty) {
      layer.geo.attributes.aColor.needsUpdate = true;
      layer.colDirty = false;
    }
    if (!any) layer.points.visible = false;
  }

  function clearParticles() {
    for (const layer of [glow, smoke]) {
      if (!layer) continue;
      layer.life.fill(0);
      layer.alpha.fill(0);
      for (let i = 0; i < layer.cap; i++) layer.pos[i * 3 + 1] = -9999;
      layer.geo.attributes.position.needsUpdate = true;
      layer.geo.attributes.aAlpha.needsUpdate = true;
      layer.colDirty = true;
      layer.points.visible = false;
    }
    for (const f of flashMeshes) { f.life = 0; f.sprite.visible = false; f.mat.opacity = 0; }
  }

  function spawnFlash(x, y, z, s0, s1, life, color) {
    let pick = flashMeshes[0];
    for (const f of flashMeshes) {
      if (f.life <= 0) { pick = f; break; }
      if (f.life < pick.life) pick = f;
    }
    if (!pick) return;
    pick.life = life; pick.maxLife = life; pick.s0 = s0; pick.s1 = s1;
    pick.sprite.position.set(x, y, z);
    pick.sprite.scale.setScalar(s0);
    pick.mat.color.setHex(color);
    pick.mat.rotation = Math.random() * Math.PI * 2;
    pick.mat.opacity = 1;
    pick.sprite.visible = true;
  }

  function updateFlashes(dt) {
    for (const f of flashMeshes) {
      if (f.life <= 0) continue;
      f.life -= dt;
      if (f.life <= 0) { f.sprite.visible = false; f.mat.opacity = 0; continue; }
      const q = f.life / f.maxLife;
      const s = f.s1 + (f.s0 - f.s1) * q;
      f.sprite.scale.setScalar(s);
      f.mat.opacity = q * Math.sqrt(q);
    }
  }

  // ---- projectile template + pool -------------------------------------------
  function buildPool() {
    if (projectiles.length || !template) return;
    for (let i = 0; i < (P.poolSize || 8); i++) {
      const mesh = template.clone(true);      // shares geometry + materials
      mesh.scale.multiplyScalar(P.scale ?? 0.42); // uniform: proportions preserved
      mesh.visible = false;
      mesh.traverse?.((o) => {
        if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; o.frustumCulled = false; }
      });
      root.add(mesh);
      projectiles.push({
        mesh, active: false, life: 0, id: 0,
        pos: new THREE.Vector3(), vel: new THREE.Vector3(),
        roll: 0, glowAcc: 0, smokeTimer: 0,
      });
    }
  }

  function preload() {
    if (loaded || loading || loadFailed) return loading || Promise.resolve(loaded);
    loading = getLoader().then((loader) => loader.loadAsync(P.asset)).then((gltf) => {
      try { repairTextureImages(gltf, THREE); } catch { /* best-effort */ }
      template = gltf.scene || gltf.scenes?.[0] || null;
      if (!template) throw new Error('Projectile asset has no scene');
      template.traverse?.((o) => {
        if (o.isMesh) { o.castShadow = false; o.receiveShadow = false; o.frustumCulled = false; }
      });
      ensureEffects();
      buildPool();
      loaded = true;
      return true;
    }).catch(() => {
      loadFailed = true; loading = null;
      return false;
    });
    return loading;
  }

  function recycle(p) {
    if (!p.active) return;
    p.active = false;
    p.life = 0;
    p.mesh.visible = false;
    stats.recycled++;
  }

  function recycleAll() {
    for (const p of projectiles) recycle(p);
    stats.active = 0;
    clearParticles();
    if (active && boundBody) resetCooldown();
  }

  function resetCooldown() { cooldownLeft = 0; }

  // ---- independent reticle + smooth virtual turret -------------------------
  function placeCrosshair(force = false) {
    if (!crosshair) return;
    const u = Math.round(reticle.u * 10000) / 10000;
    const v = Math.round(reticle.v * 10000) / 10000;
    if (!force && u === reticle.styleU && v === reticle.styleV) return;
    reticle.styleU = u; reticle.styleV = v;
    crosshair.style.left = `${(u * 100).toFixed(2)}%`;
    crosshair.style.top = `${(v * 100).toFixed(2)}%`;
  }

  // Desktop mouse movement and mobile touch drag both call this. The reticle is
  // clamped inside the frame so it can never be dragged under the HUD or lost.
  function moveAim(dx, dy, source = 'mouse') {
    if (!active) return false;
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
    const sens = source === 'touch'
      ? (RETICLE.touchSensitivity ?? 0.0022)
      : (RETICLE.mouseSensitivity ?? 0.0016);
    reticle.u = clamp(reticle.u + dx * sens, RETICLE.minX ?? 0.045, RETICLE.maxX ?? 0.955);
    reticle.v = clamp(reticle.v + dy * sens, RETICLE.minY ?? 0.090, RETICLE.maxY ?? 0.910);
    placeCrosshair();
    return true;
  }

  function bodyPose(body) {
    const p = body.position || body.state || { x: 0, y: 0, z: 0 };
    const heading = Number.isFinite(body.heading) ? body.heading : (body.state?.yaw || 0);
    return { x: p.x, y: p.y, z: p.z, heading };
  }

  function turretMuzzleWorld(body) {
    const pose = bodyPose(body);
    const local = turretMuzzleLocal(PIVOT, MUZZLE_REST, turret.yaw, turret.pitch);
    const w = localToWorld(local.x, local.y, local.z, pose.heading);
    return { x: pose.x + w.x, y: pose.y + w.y, z: pose.z + w.z };
  }

  function updateTurret(dt, body) {
    const pose = bodyPose(body);
    const aim = computeAimPoint(CFG.aim?.range ?? 170);
    const pivot = localToWorld(PIVOT[0], PIVOT[1], PIVOT[2], pose.heading);
    const ox = pose.x + pivot.x, oy = pose.y + pivot.y, oz = pose.z + pivot.z;
    const dx = aim.x - ox, dy = aim.y - oy, dz = aim.z - oz;
    const dist = Math.hypot(dx, dy, dz);
    let ld;
    if (dist < 0.5 || !Number.isFinite(dist)) {
      camera.getWorldDirection(_camDir);
      ld = worldToLocal(_camDir.x, _camDir.y, _camDir.z, pose.heading);
    } else {
      ld = worldToLocal(dx, dy, dz, pose.heading);
    }
    const angles = directionToAngles(ld.x, ld.y, ld.z);
    turret.targetYaw = angles.yaw;
    turret.targetPitch = clamp(angles.pitch,
      -(TURRET.maxPitchDown ?? 0.42), TURRET.maxPitchUp ?? 0.95);
    const next = stepTurret(turret,
      { yaw: turret.targetYaw, pitch: turret.targetPitch },
      dt, TURRET.turnRate ?? 12, TURRET.maxTurnRate ?? 6.5);
    turret.yaw = next.yaw;
    turret.pitch = next.pitch;
  }

  // ---- aim + shot -----------------------------------------------------------
  const _camPos = new THREE.Vector3();
  const _camDir = new THREE.Vector3();
  const _aim = new THREE.Vector3();
  function computeAimPoint(range) {
    if (!raycaster) {
      raycaster = new THREE.Raycaster();
      aimNdc = new THREE.Vector2();
    }
    // Use the active camera matrices so the ray matches the frame being drawn.
    camera.updateMatrixWorld?.();
    aimNdc.set(reticle.u * 2 - 1, 1 - reticle.v * 2);
    raycaster.setFromCamera(aimNdc, camera);
    const ray = raycaster.ray;
    _camPos.copy(ray.origin);
    _camDir.copy(ray.direction);
    let t = 7;
    const stepLen = 4;
    for (; t <= range; t += stepLen) {
      const x = _camPos.x + _camDir.x * t;
      const y = _camPos.y + _camDir.y * t;
      const z = _camPos.z + _camDir.z * t;
      const gy = surfaceY ? surfaceY(x, z) : -Infinity;
      if (y <= gy) {
        // Back up one coarse step and refine the hit distance.
        let t0 = Math.max(6, t - stepLen), t1 = t;
        for (let k = 0; k < 4; k++) {
          const tm = (t0 + t1) * 0.5;
          const ym = _camPos.y + _camDir.y * tm;
          const gym = surfaceY ? surfaceY(_camPos.x + _camDir.x * tm, _camPos.z + _camDir.z * tm) : -Infinity;
          if (ym <= gym) t1 = tm; else t0 = tm;
        }
        t = t1;
        break;
      }
    }
    _aim.set(_camPos.x + _camDir.x * t, _camPos.y + _camDir.y * t, _camPos.z + _camDir.z * t);
    return _aim;
  }

  function fireShot(body, chase) {
    if (!loaded || !projectiles.length) return false;
    // Pick a free pooled projectile, otherwise recycle the oldest one.
    let p = null, oldest = null;
    for (let i = 0; i < projectiles.length; i++) {
      const c = projectiles[(cursor + i) % projectiles.length];
      if (!c.active) { p = c; cursor = (cursor + i + 1) % projectiles.length; break; }
      if (!oldest || c.life < oldest.life) oldest = c;
    }
    if (!p) { p = oldest; recycle(p); }
    if (!p) return false;

    const mp = turretMuzzleWorld(body);
    const ox = mp.x, oy = mp.y, oz = mp.z;

    const range = CFG.aim?.range ?? 170;
    const aim = computeAimPoint(range);
    let dx = aim.x - ox, dy = aim.y - oy, dz = aim.z - oz;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 6 || !Number.isFinite(dist)) {
      // Keep the shot aligned with the turret when the reticle target is too
      // close or behind the muzzle.
      const fallback = turretDirection(turret.yaw, turret.pitch, bodyPose(body).heading);
      dx = fallback.x; dy = fallback.y; dz = fallback.z;
    } else { dx /= dist; dy /= dist; dz /= dist; }

    p.active = true;
    p.life = P.lifetime ?? 1.7;
    p.pos.set(ox + dx * 0.45, oy + dy * 0.45, oz + dz * 0.45);
    p.vel.set(dx * P.speed, dy * P.speed, dz * P.speed);
    p.roll = Math.random() * Math.PI * 2;
    p.glowAcc = 0; p.smokeTimer = 0;
    p.mesh.position.copy(p.pos);
    p.mesh.visible = true;
    orient(p, dx, dy, dz);

    cooldownLeft = CFG.cooldown ?? 0.28;
    const shotId=++stats.shots;
    p.id=shotId;
    const density = FX.densities[quality()] ?? 1;

    // Muzzle flash: brief orange sprite + sparks + wisp of smoke.
    ensureEffects();
    spawnFlash(ox + dx * 0.2, oy + dy * 0.2, oz + dz * 0.2,
      0.85, 1.7, 0.085, 0xffb04a);
    const nSpark = Math.max(2, Math.round(6 * density));
    for (let i = 0; i < nSpark; i++) {
      const spread = 0.75;
      const vx = dx * (5 + Math.random() * 7) + (Math.random() - 0.5) * spread * 8;
      const vy = dy * (5 + Math.random() * 7) + (Math.random() - 0.35) * spread * 6;
      const vz = dz * (5 + Math.random() * 7) + (Math.random() - 0.5) * spread * 8;
      emit(glow, ox + dx * 0.3, oy + dy * 0.3, oz + dz * 0.3, vx, vy, vz,
        0.24, 0.03, 1.0, 0.62 + Math.random() * 0.25, 0.18, 0.95, 0.10 + Math.random() * 0.10, -1.5, 2.2);
    }
    for (let i = 0, n = Math.max(1, Math.round(3 * density)); i < n; i++) {
      emit(smoke, ox, oy, oz,
        dx * 1.6 + (Math.random() - 0.5) * 0.6, 0.35 + Math.random() * 0.3, dz * 1.6 + (Math.random() - 0.5) * 0.6,
        0.16, 0.62, 0.78, 0.75, 0.72, 0.34, 0.32 + Math.random() * 0.16, 0.5, 1.4);
    }

    // Subtle camera feedback + arcade sound.
    chase?.addRecoil?.(
      -(CFG.aim?.recoilPitch ?? 0.03) * (0.85 + Math.random() * 0.35),
      (Math.random() - 0.5) * 2 * (CFG.aim?.recoilYaw ?? 0.014));
    audio.fire();
    flashTimer = 0.1;
    crosshair?.classList.add('is-firing');

    hooks.onFire?.({ x: ox, y: oy, z: oz, dx, dy, dz, speed: P.speed, id: shotId });
    return true;
  }

  const _fwd = new THREE.Vector3();
  const _q = new THREE.Quaternion();
  const _qRoll = new THREE.Quaternion();
  function orient(p, dx, dy, dz) {
    _fwd.set(dx, dy, dz).normalize();
    _q.setFromUnitVectors(FWD, _fwd);
    _qRoll.setFromAxisAngle(FWD, p.roll);
    p.mesh.quaternion.copy(_q).multiply(_qRoll);
  }

  // ---- impact ---------------------------------------------------------------
  function spawnImpact(x, y, z, nx = 0, ny = 1, nz = 0, kind = 'terrain') {
    ensureEffects();
    if (!glow) return;
    const density = FX.densities[quality()] ?? 1;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len; ny /= len; nz /= len;
    stats.impacts++;
    // Cartoon burst: saturated starburst + orange/yellow sparks + snow puffs.
    spawnFlash(x + nx * 0.25, y + ny * 0.25, z + nz * 0.25, 0.7, 2.5, 0.17, 0xffc266);
    const sparks = Math.max(3, Math.round(12 * density));
    for (let i = 0; i < sparks; i++) {
      // Random direction biased around the surface normal.
      const a = Math.random() * Math.PI * 2, r = Math.random();
      const sx = Math.cos(a) * r, sz = Math.sin(a) * r;
      const sp = 2.2 + Math.random() * 6.5;
      const vx = (nx * 0.85 + sx) * sp, vy = (ny * 0.9 + Math.random() * 0.55) * sp, vz = (nz * 0.85 + sz) * sp;
      const hot = Math.random();
      emit(glow, x + nx * 0.15, y + ny * 0.15 + 0.05, z + nz * 0.15, vx, vy, vz,
        0.2 + Math.random() * 0.14, 0.02,
        1.0, 0.5 + hot * 0.42, 0.12 + hot * 0.3, 1.0, 0.18 + Math.random() * 0.22, -5.5, 1.8);
    }
    const puffs = Math.max(2, Math.round((kind === 'terrain' ? 8 : 5) * density));
    for (let i = 0; i < puffs; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 0.9 + Math.random() * 2.6;
      const vx = (nx * 0.6 + Math.cos(a) * 0.7) * sp, vy = (ny * 0.8 + Math.random() * 0.8) * sp, vz = (nz * 0.6 + Math.sin(a) * 0.7) * sp;
      const snowy = kind === 'terrain';
      emit(smoke, x + nx * 0.2, y + ny * 0.2 + 0.08, z + nz * 0.2, vx, vy, vz,
        0.22 + Math.random() * 0.14, 0.72 + Math.random() * 0.35,
        snowy ? 0.90 : 0.82, snowy ? 0.95 : 0.70, snowy ? 1.0 : 0.52,
        snowy ? 0.55 : 0.4, 0.36 + Math.random() * 0.3, -1.6, 2.4);
    }
    // A single quick cartoon ring-pop spark for extra punch on high/medium.
    if (density > 0.5) {
      emit(glow, x + nx * 0.2, y + ny * 0.2 + 0.05, z + nz * 0.2, 0, 0.6, 0,
        0.55, 1.5, 1.0, 0.78, 0.42, 0.75, 0.12, 0, 0);
    }
  }

  // ---- collision probe ------------------------------------------------------
  function collide(pos, radius) {
    const gy = surfaceY ? surfaceY(pos.x, pos.z) : null;
    if (gy != null && pos.y <= gy + 0.06) {
      const e = 0.8;
      const hx = surfaceY ? (surfaceY(pos.x + e, pos.z) - surfaceY(pos.x - e, pos.z)) / (2 * e) : 0;
      const hz = surfaceY ? (surfaceY(pos.x, pos.z + e) - surfaceY(pos.x, pos.z - e)) / (2 * e) : 0;
      const nx = -hx, ny = 1, nz = -hz;
      const l = Math.hypot(nx, ny, nz) || 1;
      return { x: pos.x, y: gy + 0.05, z: pos.z, nx: nx / l, ny: ny / l, nz: nz / l, kind: 'terrain' };
    }
    if (!collidersNear) return null;
    const near = collidersNear(pos.x, pos.z, radius + 2);
    if (!near?.length) return null;
    for (const sh of near) {
      if (sh.standable) continue;
      if (sh.y !== undefined) {
        const top = sh.y + (sh.h || 0);
        if (pos.y > top + 0.2 || pos.y < sh.y - 0.2) continue;
      }
      const dx = pos.x - sh.x, dz = pos.z - sh.z;
      if (sh.r !== undefined) {
        const d = Math.hypot(dx, dz);
        if (d < sh.r + radius * 0.6) {
          const inv = d > 1e-3 ? 1 / d : 0;
          return { x: pos.x, y: pos.y, z: pos.z, nx: dx * inv, ny: 0.35, nz: dz * inv, kind: 'prop' };
        }
      } else if (sh.halfW !== undefined) {
        const cs = Math.cos(-(sh.yaw || 0)), sn = Math.sin(-(sh.yaw || 0));
        const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
        const ox = sh.halfW + radius * 0.6, oz = sh.halfD + radius * 0.6;
        if (Math.abs(lx) < ox && Math.abs(lz) < oz) {
          const px = ox - Math.abs(lx), pz = oz - Math.abs(lz);
          let nlx = 0, nlz = 0;
          if (px < pz) nlx = Math.sign(lx) || 1; else nlz = Math.sign(lz) || 1;
          const c2 = Math.cos(sh.yaw || 0), s2 = Math.sin(sh.yaw || 0);
          const nx = c2 * nlx + s2 * nlz, nz = -s2 * nlx + c2 * nlz;
          return { x: pos.x, y: pos.y, z: pos.z, nx, ny: 0.28, nz, kind: 'prop' };
        }
      }
    }
    return null;
  }

  // ---- per-frame update -----------------------------------------------------
  let pixelScaleCache = -1;
  function updateProjectiles(dt) {
    const density = FX.densities[quality()] ?? 1;
    let aliveCount = 0;
    const radius = P.radius ?? 0.35;
    for (const p of projectiles) {
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) { recycle(p); continue; }

      // Advance; substep long frames so fast projectiles cannot tunnel.
      const speed = p.vel.length();
      const travel = speed * dt;
      const steps = Math.max(1, Math.min(4, Math.ceil(travel / 2.5)));
      const h = dt / steps;
      let hit = null;
      let fromX = p.pos.x, fromY = p.pos.y, fromZ = p.pos.z;
      for (let s = 0; s < steps; s++) {
        fromX = p.pos.x; fromY = p.pos.y; fromZ = p.pos.z;
        p.vel.y -= (P.gravity ?? 4.5) * h;
        TMP.x = p.pos.x + p.vel.x * h;
        TMP.y = p.pos.y + p.vel.y * h;
        TMP.z = p.pos.z + p.vel.z * h;
        p.pos.set(TMP.x, TMP.y, TMP.z);
        hit = collide(p.pos, radius);
        if (hit) break;
      }

      // Glowing trail ribbon: additive embers shed from the projectile head.
      p.glowAcc += density;
      const dirLen = Math.max(0.001, speed);
      const vx = p.vel.x / dirLen, vy = p.vel.y / dirLen, vz = p.vel.z / dirLen;
      while (p.glowAcc >= 1) {
        p.glowAcc -= 1;
        const back = 0.15 + Math.random() * 0.4;
        const jx = (Math.random() - 0.5) * 0.1, jy = (Math.random() - 0.5) * 0.1, jz = (Math.random() - 0.5) * 0.1;
        const hot = Math.random();
        emit(glow, p.pos.x - vx * back + jx, p.pos.y - vy * back + jy, p.pos.z - vz * back + jz,
          -vx * 0.8 + jx * 4, -vy * 0.8 + jy * 4 + 0.2, -vz * 0.8 + jz * 4,
          0.34 + hot * 0.16, 0.05,
          1.0, 0.55 + hot * 0.32, 0.16 + hot * 0.2,
          0.9, 0.16 + Math.random() * 0.1, 0.25, 1.2);
      }
      // Subtle smoke puffs.
      p.smokeTimer -= dt;
      if (p.smokeTimer <= 0) {
        p.smokeTimer = 0.045 / Math.max(0.3, density);
        emit(smoke, p.pos.x - vx * 0.35, p.pos.y - vy * 0.35, p.pos.z - vz * 0.35,
          (Math.random() - 0.5) * 0.35, 0.3 + Math.random() * 0.25, (Math.random() - 0.5) * 0.35,
          0.16, 0.62, 0.72, 0.68, 0.64, 0.26, 0.45 + Math.random() * 0.2, 0.35, 1.6);
      }

      if (hit) {
        spawnImpact(hit.x, hit.y, hit.z, hit.nx, hit.ny, hit.nz, hit.kind);
        audio.impact(hit.kind !== 'terrain');
        hooks.onImpact?.({
          x: hit.x, y: hit.y, z: hit.z, nx: hit.nx, ny: hit.ny, nz: hit.nz,
          fromX, fromY, fromZ, kind: hit.kind, id: p.id, velocity: speed,
        });
        recycle(p);
        continue;
      }

      p.roll += dt * 11;
      p.mesh.position.copy(p.pos);
      orient(p, p.vel.x, p.vel.y, p.vel.z);
      aliveCount++;
    }
    stats.active = aliveCount;
  }

  function update(dt, body, chase, cmd = {}) {
    if (!active || !body) return;
    if (!Number.isFinite(dt) || dt <= 0) return;
    cooldownLeft = Math.max(0, cooldownLeft - dt);
    if (flashTimer > 0) {
      flashTimer -= dt;
      if (flashTimer <= 0) crosshair?.classList.remove('is-firing');
    }
    // The turret eases toward the reticle ray every frame, independent of the
    // hull's steering, so driving and aiming happen at the same time.
    if (!cmd.suspended) updateTurret(dt, body);
    if (cmd.fire && !cmd.suspended) {
      if (!loaded) void preload();
      else if (cooldownLeft <= 0) fireShot(body, chase);
    }
    // Keep point-size scale in physical pixels for the current camera/canvas.
    if (glow) {
      const h = canvasEl?.height || 720;
      const scale = h * (camera.projectionMatrix?.elements?.[5] || 1.7) * 0.5;
      if (Math.abs(scale - pixelScaleCache) > 0.5) {
        pixelScaleCache = scale;
        glow.mat.uniforms.uPixelScale.value = scale;
        smoke.mat.uniforms.uPixelScale.value = scale;
      }
    }
    updateProjectiles(dt);
    updateParticleLayer(glow, dt);
    updateParticleLayer(smoke, dt);
    updateFlashes(dt);
  }

  function attach(body) {
    ensureEffects();
    boundBody = body;
    active = true;
    cooldownLeft = 0;
    pixelScaleCache = -1;
    reticle.u = 0.5; reticle.v = 0.5;
    turret.yaw = 0; turret.pitch = 0; turret.targetYaw = 0; turret.targetPitch = 0;
    placeCrosshair(true);
    void preload();
  }

  function detach() {
    active = false;
    boundBody = null;
    flashTimer = 0;
    crosshair?.classList.remove('is-firing');
    reticle.u = 0.5; reticle.v = 0.5;
    turret.yaw = 0; turret.pitch = 0; turret.targetYaw = 0; turret.targetPitch = 0;
    placeCrosshair(true);
    for (const p of projectiles) recycle(p);
    stats.active = 0;
    clearParticles();
    cooldownLeft = 0;
  }

  function setHooks(next) {
    hooks = { ...hooks, ...(next || {}) };
    return hooks;
  }

  function snapshot() {
    return {
      active, loaded, loading: Boolean(loading && !loaded), failed: loadFailed,
      cooldown: CFG.cooldown ?? 0.28, cooldownLeft: Math.round(cooldownLeft * 1000) / 1000,
      shots: stats.shots, impacts: stats.impacts, activeProjectiles: stats.active,
      recycled: stats.recycled, pool: projectiles.length,
      particleCapacity: { glow: GLOW_CAP, smoke: SMOKE_CAP },
      quality: quality(),
      aim: { x: Math.round(reticle.u * 10000) / 10000, y: Math.round(reticle.v * 10000) / 10000 },
      turret: {
        yaw: Math.round(turret.yaw * 10000) / 10000,
        pitch: Math.round(turret.pitch * 10000) / 10000,
        targetYaw: Math.round(turret.targetYaw * 10000) / 10000,
        targetPitch: Math.round(turret.targetPitch * 10000) / 10000,
      },
    };
  }

  function dispose() {
    active = false;
    boundBody = null;
    for (const p of projectiles) { p.mesh?.parent?.remove?.(p.mesh); }
    projectiles.length = 0;
    for (const layer of [glow, smoke]) if (layer) { layer.geo.dispose(); layer.mat.dispose(); }
    for (const f of flashMeshes) { f.mat.map?.dispose?.(); f.mat.dispose(); }
    flashMeshes = [];
    root?.parent?.remove?.(root);
    template = null;
    audio.dispose();
  }

  return {
    preload, attach, detach, update, snapshot, dispose,
    setHooks, spawnImpact, moveAim,
    get active() { return active; },
    get loaded() { return loaded; },
    get cooldown() { return CFG.cooldown ?? 0.28; },
    get crosshairElement() { return crosshair; },
  };
}
