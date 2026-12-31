// Phase 04.7: environmental animation and rendering-stability contracts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import {
  advanceEnvironment, setEnvironmentStrength, environmentSnapshot,
  patchSwayMaterial, advanceLamps, setLampStrength, patchLampObject, LAMP_GLASS,
} from '../src/survival/world/environment.js';

const src = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('the environment clock advances and can be frozen', () => {
  setEnvironmentStrength(1);
  const a = advanceEnvironment(0.5);
  const b = advanceEnvironment(0.25);
  assert.ok(b > a, 'time advances');
  // Freezing strength stops all sway without touching the clock.
  setEnvironmentStrength(0);
  assert.equal(environmentSnapshot().strength, 0);
  setEnvironmentStrength(1);
  assert.equal(environmentSnapshot().strength, 1);
  advanceLamps(0.5);
  setLampStrength(0.35);
  assert.ok(true);
});

test('sway is a vertex-shader effect with one shared time uniform', () => {
  const material = { userData: {}, needsUpdate: false };
  const out = patchSwayMaterial(material, { height: 6.5, amount: 0.1 });
  assert.equal(out, material);
  assert.equal(material.userData.lofiSway, true, 'patched once');
  assert.equal(typeof material.onBeforeCompile, 'function');
  // Patching again must not stack the effect.
  patchSwayMaterial(material, { height: 6.5, amount: 0.1 });
  assert.equal(material.userData.uSwayAmount.value, 0.1);

  // The shader bends only above the base, so trunks and roots stay still.
  const shader = {
    uniforms: {},
    vertexShader: '#include <common>\nvoid main(){\n#include <begin_vertex>\n}',
    fragmentShader: '',
  };
  material.onBeforeCompile(shader, {});
  assert.ok(shader.uniforms.uSwayTime, 'time uniform bound');
  assert.ok(shader.uniforms.uSwayStrength, 'strength uniform bound');
  assert.ok(shader.vertexShader.includes('uniform float uSwayBase'), 'base mask declared');
  // The bend is masked from the base upward: no CPU vertex work anywhere.
  assert.ok(/lofiBend\s*=\s*pow\(lofiNodeH/.test(shader.vertexShader), 'height-masked bend');
  assert.ok(!/for\s*\(/.test(shader.vertexShader), 'no loops in the vertex shader');
});

test('the runtime animates trees, bushes and lamps from the shared clock', () => {
  const runtime = src('../src/survival/world/runtime.js');
  assert.ok(runtime.includes('patchSwayObject'), 'trees are patched for sway');
  assert.ok(runtime.includes("if(id==='streetlight') patchLampObject"), 'lamps flicker');
  assert.ok(runtime.includes('advanceEnvironment(dt)'), 'environment clock advances');
  assert.ok(runtime.includes('advanceLamps(dt)'), 'lamp clock advances');
  // Suspended while Survival is inactive or the tab is hidden.
  assert.ok(/setEnvironmentStrength\(0\); setLampStrength\(0\)/.test(runtime),
    'animation freezes when inactive');
});

test('lamp flicker uses emissive only, never dynamic lights', () => {
  const env = src('../src/survival/world/environment.js');
  const lampSection = env.slice(env.indexOf('export function patchLampMaterial'));
  assert.ok(lampSection.includes('totalEmissiveRadiance'), 'modulates emissive');
  assert.ok(!lampSection.includes('PointLight'), 'no dynamic light created');
  assert.ok(!lampSection.includes('SpotLight'), 'no dynamic light created');
});

test('solid assets are never given camera-dependent opacity', () => {
  // The proximity "ghost" defect must never be re-introduced by fading assets.
  for (const file of [
    '../src/survival/world/placement.js',
    '../src/survival/world/scenery.js',
    '../src/survival/world/environment.js',
    '../src/survival/vehicle/vehicle-body.js',
  ]) {
    const text = src(file);
    assert.ok(!/material\.opacity\s*=/.test(text), `${file} must not fade materials`);
    assert.ok(!/\.transparent\s*=\s*true/.test(text), `${file} must not force transparency`);
  }
});

test('the walking camera tests every solid shape, not only tall ones', () => {
  const ctrl = src('../src/survival/player/lofi-controller.js');
  // The dead code that made prop avoidance unreachable is gone.
  const fn = ctrl.slice(ctrl.indexOf('function resolveCameraDistance'), ctrl.indexOf('function updateCamera'));
  const returns = (fn.match(/return /g) || []).length;
  assert.ok(returns <= 2, `camera distance resolver should have a single exit path, found ${returns}`);
  assert.ok(!/if\(!\(c\.h>2\.2\)\) continue/.test(ctrl),
    'short solids must count as camera obstructions');
  assert.ok(/function cameraHitsSolid\(list,px,py,pz,margin/.test(ctrl), 'margin is configurable');
});

test('the camera near plane stays small enough to avoid clipping', () => {
  const scene = src('../src/survival/scene.js');
  const m = scene.match(/PerspectiveCamera\(55,1,([\d.]+),900\)/);
  assert.ok(m, 'camera construction found');
  const near = Number(m[1]);
  assert.ok(near <= 0.06, `near plane ${near} must not clip nearby geometry`);
  assert.ok(near > 0.01, 'near plane must stay above zero');
});

test('adaptive quality samples frames during play and scales the build budget', () => {
  const runtime = src('../src/survival/world/runtime.js');
  const start = runtime.indexOf('const playing=playMode.update(');
  const playBranch = runtime.slice(start, runtime.indexOf('flushDistant();', start));
  assert.ok(playBranch.includes('quality.sample('), 'frame time sampled while playing');
  const quality = src('../src/survival/world/quality.js');
  assert.ok(quality.includes('buildPerFrame'), 'build budget is adaptive');
});

// ---------------------------------------------------------------------------
// Streetlight repair: the glow must land on the lantern glass and nowhere else.
// These checks run against the REAL shipped GLB vertex positions, which are the
// exact values the vertex/fragment shaders receive.
// ---------------------------------------------------------------------------
const lampMask = (x, y, z) => (
  Math.hypot(x - LAMP_GLASS.axisX, y - LAMP_GLASS.axisY) <= LAMP_GLASS.radius
  && z >= LAMP_GLASS.zMin && z <= LAMP_GLASS.zMax ? 1 : 0);

test('lamp glow is masked to the measured lantern glass on both LODs', async () => {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  for (const file of ['public/assets/survival/world-streetlight-mid.glb',
    'public/assets/survival/world-streetlight-far.glb']) {
    const doc = await io.read(file);
    const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
    const pos = prim.getAttribute('POSITION');
    assert.equal(pos.getNormalized(), true, 'quantized positions decoded like the GPU sees them');
    const a = pos.getArray();
    let lit = 0, poleLit = 0, baseLit = 0, brimLit = 0, total = 0;
    let glassMinZ = Infinity, glassMaxZ = -Infinity, glassMaxR = 0;
    for (let i = 0; i < a.length; i += 3) {
      const x = a[i] / 32767, y = a[i + 1] / 32767, z = a[i + 2] / 32767;
      total++;
      const m = lampMask(x, y, z);
      if (!m) continue;
      lit++;
      const r = Math.hypot(x - LAMP_GLASS.axisX, y - LAMP_GLASS.axisY);
      glassMinZ = Math.min(glassMinZ, z); glassMaxZ = Math.max(glassMaxZ, z);
      glassMaxR = Math.max(glassMaxR, r);
      // Pole/arm/column sit at local x <= -0.06; nothing there may glow.
      if (x < -0.06) poleLit++;
      // Everything from the base up to the arm (z > -0.25) is pole/base/snow.
      if (z > -0.25) baseLit++;
      // The roof brim and its snow cap (z -0.63..-0.52) must stay dark.
      if (z < -0.512 && z > -0.64) brimLit++;
    }
    assert.equal(poleLit, 0, `${file}: pole/housing must never receive lamp emission`);
    assert.equal(baseLit, 0, `${file}: base and snow must never receive lamp emission`);
    assert.equal(brimLit, 0, `${file}: roof brim must stay outside the glow`);
    assert.ok(lit > 0, `${file}: the lantern glass must actually glow`);
    assert.ok(lit < total * 0.1, `${file}: only the lantern glass may glow, got ${lit}/${total}`);
    assert.ok(glassMaxR <= LAMP_GLASS.radius, 'glass vertices stay inside the cylinder');
    assert.ok(glassMinZ >= LAMP_GLASS.zMin && glassMaxZ <= LAMP_GLASS.zMax, 'glass band respected');
  }
});

test('the lamp shader isolates glass in the vertex stage and adds emissive only', () => {
  const material = new THREE.MeshStandardMaterial();
  patchLampObject(new THREE.Mesh(new THREE.BufferGeometry(), material));
  assert.equal(material.userData.lofiLamp, true);
  const shader = {
    uniforms: {},
    vertexShader: '#include <common>\nvoid main(){\n#include <begin_vertex>\n}',
    fragmentShader: '#include <common>\nvoid main(){\n#include <emissivemap_fragment>\n}',
  };
  material.onBeforeCompile(shader, null);
  // instanceMatrix only exists in the vertex stage: reading it in the fragment
  // stage cannot compile, which is what killed the previous lamp shader.
  const fragment = shader.fragmentShader;
  assert.ok(!fragment.includes('instanceMatrix'), 'fragment stage must not touch instanceMatrix');
  assert.ok(shader.vertexShader.includes('instanceMatrix'), 'per-instance phase from the vertex stage');
  assert.ok(fragment.includes('totalEmissiveRadiance +='), 'glow is added emissive light');
  assert.ok(fragment.includes('vLampLocal'), 'mask uses local geometry space');
  assert.ok(!/uLampBox|uLampYMax|uLampSeed/.test(fragment), 'the old whole-head box is gone');
  assert.ok(!/material\.emissive\s*=/.test(src('../src/survival/world/environment.js')),
    'the lamp must never set the material emissive itself');
});
