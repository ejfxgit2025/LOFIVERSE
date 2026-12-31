import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import {
  FLAG_WIND, FLAG_WIND_VERTEX_GLSL, flagWindUniforms, flagWindRangeFor,
  resetFlagWind, setFlagWindRange, advanceFlagWind, patchFlagMaterial, patchFlagObject,
} from '../src/survival/world/flag-wind.js';

const fract = value => value - Math.floor(value);
// JS mirror of the shader expression, used only to check its numeric bounds.
function flagOffset(px, pz, time, seed, distance = 0, range = 0) {
  const mask = Math.min(1, Math.max(0, (px - FLAG_WIND.attachX) / (FLAG_WIND.freeX - FLAG_WIND.attachX)));
  if (mask <= 0) return { y: 0, z: 0, mask };
  let fade = 1;
  if (range > 0) {
    const t = Math.min(1, Math.max(0, (distance - range * FLAG_WIND.fadeStart) / (range * (1 - FLAG_WIND.fadeStart))));
    fade = 1 - t * t * (3 - 2 * t);
  }
  if (fade <= 0) return { y: 0, z: 0, mask };
  const phase = seed * 6.28318530718;
  const tempo = 1 + fract(seed * 7.31) * 0.35;
  const power = 0.78 + fract(seed * 3.17) * 0.44;
  const localTime = time * tempo + phase;
  const bend = mask * (0.30 + 0.70 * mask);
  const gust = 0.86 + 0.14 * Math.sin(time * 0.42 + phase * 2.3);
  const wave = Math.sin(px * 7.4 - localTime * 3.8 + pz * 1.1) * 0.62
    + Math.sin(px * 11.3 - localTime * 5.7 + pz * 1.9 + phase) * 0.24
    + Math.sin(pz * 2.6 + localTime * 1.5) * 0.14;
  const gain = bend * fade * power * gust;
  return {
    y: gain * FLAG_WIND.amplitudeY * wave,
    z: gain * FLAG_WIND.amplitudeZ * Math.sin(px * 5.1 - localTime * 2.9 + phase + pz * 0.7),
    mask,
  };
}

test('supplied flag levels keep their geometry/UVs and pole sits outside the fabric wind mask', async () => {
  await MeshoptDecoder.ready;
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  for (const file of ['public/assets/survival/world-flag-mid.glb', 'public/assets/survival/world-flag-far.glb']) {
    const doc = await io.read(file), primitive = doc.getRoot().listMeshes()[0].listPrimitives()[0];
    const pos = primitive.getAttribute('POSITION'), uv = primitive.getAttribute('TEXCOORD_0');
    const a = pos.getArray(), normalized = pos.getNormalized();
    assert.equal(normalized, true, 'KHR_mesh_quantization keeps normalized positions for the shader');
    assert.equal(uv.getCount(), pos.getCount(), 'UV mapping intact');
    let poleMax = -Infinity, fabricMin = Infinity, fabricMax = -Infinity, fabricCount = 0;
    for (let i = 0; i < a.length; i += 3) {
      const x = a[i] / 32767, z = a[i + 2] / 32767;
      // Below the hanging banner only the stationary pole exists.
      if (z > -0.27) poleMax = Math.max(poleMax, x);
      if (x > FLAG_WIND.attachX) {
        fabricCount++;
        fabricMin = Math.min(fabricMin, x); fabricMax = Math.max(fabricMax, x);
        assert.ok(z > -0.97 && z < -0.29, 'fabric vertices stay in the banner band');
      }
    }
    assert.ok(poleMax <= FLAG_WIND.attachX - 0.005, `${file}: pole max ${poleMax} stays fixed`);
    assert.ok(fabricCount > 1200 && fabricMin >= FLAG_WIND.attachX && fabricMax <= FLAG_WIND.freeX + 1e-6, `${file}: fabric range`);
    // The repaired production GLBs were not regenerated.
    assert.equal(fs.statSync(file).size, file.includes('-mid') ? 127064 : 84208);
  }
});

test('wind moves only the free fabric edge smoothly with bounded deformation and varied timing', () => {
  assert.equal(flagOffset(-0.55, 0, 3.2, 0.37).y, 0, 'pole is exactly stationary');
  assert.equal(flagOffset(FLAG_WIND.attachX, -0.6, 3.2, 0.37).y, 0, 'attached edge is fixed');
  let peak = 0, lowest = 0, minFree = Infinity, maxFree = -Infinity;
  let previous = flagOffset(FLAG_WIND.freeX, -0.6, 4, 0.37).y;
  for (let i = 1; i <= 600; i++) {
    const t = 4 + i * 0.016;
    const value = flagOffset(FLAG_WIND.freeX, -0.6, t, 0.37).y;
    peak = Math.max(peak, value); lowest = Math.min(lowest, value);
    minFree = Math.min(minFree, value); maxFree = Math.max(maxFree, value);
    assert.ok(Math.abs(value - previous) < 0.01, 'no temporal jumps at 60 Hz');
    previous = value;
  }
  assert.ok(peak > 0.02 && lowest < -0.02, 'free edge flutters both ways');
  assert.ok(Math.max(Math.abs(peak), Math.abs(lowest)) < 0.22, 'deformation stays too subtle to wreck the logo');
  // Mid-fabric moves less than the free edge, keeping the print readable.
  const mid = Math.max(...Array.from({ length: 120 }, (_, i) => Math.abs(flagOffset(-0.1, -0.6, i * 0.05, 0.37).y)));
  assert.ok(mid > 0 && mid < Math.max(Math.abs(peak), Math.abs(lowest)) * 0.35);
  // Different instances receive different phases/strengths.
  const series = seed => Array.from({ length: 40 }, (_, i) => flagOffset(FLAG_WIND.freeX, -0.5, i * 0.1, seed).y);
  assert.notDeepEqual(series(0.11), series(0.62));
});

test('mobile LOW range fades distant flags to static while desktop ranges animate all visible flags', () => {
  assert.equal(flagWindRangeFor({ name: 'low' }), FLAG_WIND.lowRange);
  assert.equal(flagWindRangeFor({ name: 'medium' }), 0);
  assert.equal(flagWindRangeFor({ name: 'high' }), 0);
  const active = flagOffset(FLAG_WIND.freeX, -0.6, 7.3, 0.42, 40, FLAG_WIND.lowRange);
  const far = flagOffset(FLAG_WIND.freeX, -0.6, 7.3, 0.42, FLAG_WIND.lowRange + 1, FLAG_WIND.lowRange);
  assert.ok(Math.abs(active.y) > 0.001, 'nearby flag animates on LOW');
  assert.equal(far.y, 0, 'distant flag is exactly static on LOW');
  assert.equal(far.z, 0);
  resetFlagWind(); setFlagWindRange(FLAG_WIND.lowRange);
  advanceFlagWind(0.5); advanceFlagWind(0.25);
  assert.equal(flagWindUniforms.time.value, 0.75);
  assert.equal(flagWindUniforms.range.value, FLAG_WIND.lowRange);
  resetFlagWind();
  assert.equal(flagWindUniforms.time.value, 0);
  assert.equal(flagWindUniforms.range.value, 0);
});

test('material patch injects one shared vertex-shader path without touching UV or texture inputs', () => {
  assert.match(FLAG_WIND_VERTEX_GLSL, /#ifdef USE_INSTANCING/);
  assert.match(FLAG_WIND_VERTEX_GLSL, /instanceMatrix/);
  assert.doesNotMatch(FLAG_WIND_VERTEX_GLSL, /\buv\b|map\b|vUv/);
  const material = new THREE.MeshStandardMaterial({ map: new THREE.Texture() });
  patchFlagMaterial(material); patchFlagMaterial(material);
  assert.equal(material.customProgramCacheKey(), 'lofiverse-flag-wind-v1');
  const shader = {
    uniforms: {},
    vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n}',
    fragmentShader: '#include <common>',
  };
  material.onBeforeCompile(shader, null);
  assert.equal(shader.uniforms.uFlagWindTime, flagWindUniforms.time);
  assert.equal(shader.uniforms.uFlagWindRange, flagWindUniforms.range);
  assert.match(shader.vertexShader, /uniform float uFlagWindTime;/);
  assert.match(shader.vertexShader, /uniform float uFlagWindRange;/);
  assert.match(shader.vertexShader, /transformed\.y \+=/);
  assert.equal((shader.vertexShader.match(/#include <begin_vertex>/g) || []).length, 1);
  assert.equal(shader.fragmentShader, '#include <common>', 'fragment shader unchanged');
  // A second LOD material binds the same uniform objects, so no per-chunk allocations exist.
  const farMaterial = new THREE.MeshStandardMaterial();
  const object = new THREE.Group();
  object.add(new THREE.Mesh(new THREE.BufferGeometry(), material), new THREE.Mesh(new THREE.BufferGeometry(), farMaterial));
  patchFlagObject(object);
  const farShader = { uniforms: {}, vertexShader: '#include <common>\n#include <begin_vertex>\n', fragmentShader: '' };
  farMaterial.onBeforeCompile(farShader, null);
  assert.equal(farShader.uniforms.uFlagWindTime, flagWindUniforms.time);
  assert.equal(farMaterial.customProgramCacheKey(), material.customProgramCacheKey());
});

test('the wind clock advances in real gameplay, not only in the orbit camera', () => {
  const runtime = fs.readFileSync(new URL('../src/survival/world/runtime.js', import.meta.url), 'utf8');
  const start = runtime.indexOf('const playing=playMode.update(');
  assert.ok(start > 0, 'play branch found');
  const playBranch = runtime.slice(start, runtime.indexOf('// Preserve very short taps', start));
  // The play branch returns before the orbit code, so the wind advance has to
  // live inside it; that omission is exactly why flags froze once LOFI spawned.
  assert.ok(playBranch.includes('advanceFlagWind(dt)'), 'wind advances while the player plays');
  assert.ok(playBranch.includes('flagWindActive=flagsAnimating()'), 'wind activity is tracked while playing');
  // And the flag materials really are patched for every streamed chunk.
  assert.ok(/if\s*\(\s*id\s*===?\s*'flag'\s*\)\s*\{\s*patchFlagObject\(item\.object\)/.test(runtime),
    'every streamed flag chunk patches its instanced material');
});
