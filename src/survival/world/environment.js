// Phase 04.7: ultra-lightweight environmental animation.
//
// Same technique as the flag wind: ONE shared uniform and a small vertex-shader
// bend applied through onBeforeCompile, so a whole forest sways in a single draw
// call with no CPU vertex work, no skeletons and no per-object animation loops.
//
// Everything is opt-in per material and idempotent, so patching a shared material
// twice cannot stack the effect.

import * as THREE from 'three';

// GLSL newline, kept out of template literals so shader strings stay readable.
const NL = String.fromCharCode(10);

// ---------------------------------------------------------------------------
// Shared clock. One Float32 uniform object reused by every patched material, so
// updating it once per frame animates the whole world.
// ---------------------------------------------------------------------------
const clock = { value: 0 };
// 0 = animation disabled (LOW/mobile far), 1 = full. Lets quality scale the
// effect without recompiling shaders.
const strength = { value: 1 };
// B-01 additions share the existing paused clock. No independent RAF/timers.
export const winterEnvironmentUniforms = Object.freeze({
  time:clock, gust:{value:0}, range:{value:70},
});

export function advanceEnvironment(dt) {
  clock.value += dt;
  return clock.value;
}
export function setEnvironmentStrength(value) {
  strength.value = Math.max(0, Math.min(1, value));
}
export function environmentSnapshot() {
  return { time: +clock.value.toFixed(2), strength: +strength.value.toFixed(2) };
}

// A trunk stays planted; only the crown moves. `heightRef` is the object height,
// so the bend ramps from 0 at the base to full at the top.
const TREE_SWAY_GLSL = `
// Height mask: 0 at the base, 1 at the crown. Keeps trunks, roots and flagpoles
// perfectly still while the canopy moves.
float lofiNodeH = clamp((position.y - uSwayBase) / max(uSwayHeight - uSwayBase, 0.001), 0.0, 1.0);
float lofiBend = pow(lofiNodeH, 1.7);
// Two out-of-phase waves plus a per-object offset give natural variation rather
// than every tree bending in lockstep.
float lofiPhase = uSwayPhase + position.x * 0.35 + position.z * 0.27;
float lofiWobble =
  sin(uSwayTime * 1.15 + lofiPhase) * 0.60 +
  sin(uSwayTime * 1.93 + lofiPhase * 1.7) * 0.28 +
  sin(uSwayTime * 0.57 + lofiPhase * 0.6) * 0.22;
float lofiAmp = uSwayAmount * lofiBend * uSwayStrength;
transformed.x += lofiWobble * lofiAmp;
transformed.z += cos(uSwayTime * 0.91 + lofiPhase) * lofiAmp * 0.55;
// Shipped trees have normalized [-1,1] local Y, scaled/translated by the
// instance matrix (not metre-space position.y). Correct only B-01, leaving
// every other region's presentation unchanged.
#ifdef USE_INSTANCING
  vec4 lofiOrigin=modelMatrix*instanceMatrix*vec4(0.0,0.0,0.0,1.0);
  float lofiScale=max(.001,length((instanceMatrix*vec4(1.0,0.0,0.0,0.0)).xyz));
#else
  vec4 lofiOrigin=modelMatrix*vec4(0.0,0.0,0.0,1.0);
  float lofiScale=1.0;
#endif
if(lofiOrigin.x>-1500.0&&lofiOrigin.x<-1000.0&&lofiOrigin.z>1000.0&&lofiOrigin.z<1500.0){
  float crown=smoothstep(.18,.98,position.y*.5+.5);
  float distanceMask=1.0-smoothstep(uWinterSwayRange*.68,uWinterSwayRange,distance(cameraPosition.xz,lofiOrigin.xz));
  float phase=lofiOrigin.x*.19+lofiOrigin.z*.13;
  float wave=sin(uSwayTime*.83+phase)*.68+sin(uSwayTime*1.37+phase*1.7)*.24;
  float amount=(.12+uWinterGust*.07)*crown*crown*distanceMask*uSwayStrength/lofiScale;
  transformed.x=position.x+wave*amount;
  transformed.z=position.z+cos(uSwayTime*.61+phase)*amount*.48;
}
`;

const swayUniforms = {
  uSwayTime: clock,
  uSwayStrength: strength,
};

/**
 * Patch a material so its geometry sways above `base` up to `height`.
 * `amount` is the peak horizontal displacement in metres at the crown.
 */
export function patchSwayMaterial(material, { height = 6, base = 0, amount = 0.14, phase = 0 } = {}) {
  if (!material) return material;
  material.userData ||= {};
  if (material.userData.lofiSway) return material;
  material.userData.lofiSway = true;

  material.userData.uSwayBase = { value: base };
  material.userData.uSwayHeight = { value: height };
  material.userData.uSwayAmount = { value: amount };
  material.userData.uSwayPhase = { value: phase };

  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    shader.uniforms.uSwayTime = swayUniforms.uSwayTime;
    shader.uniforms.uSwayStrength = swayUniforms.uSwayStrength;
    shader.uniforms.uSwayBase = material.userData.uSwayBase;
    shader.uniforms.uSwayHeight = material.userData.uSwayHeight;
    shader.uniforms.uSwayAmount = material.userData.uSwayAmount;
    shader.uniforms.uSwayPhase = material.userData.uSwayPhase;
    shader.uniforms.uWinterGust = winterEnvironmentUniforms.gust;
    shader.uniforms.uWinterSwayRange = winterEnvironmentUniforms.range;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uSwayTime;
uniform float uSwayStrength;
uniform float uSwayBase;
uniform float uSwayHeight;
uniform float uSwayAmount;
uniform float uSwayPhase;
uniform float uWinterGust;
uniform float uWinterSwayRange;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
${TREE_SWAY_GLSL}`);
  };
  // Distinct cache key per effect variant so tree and bush shaders do not clash.
  material.customProgramCacheKey = () => 'lofiverse-sway-b01-v2';
  material.needsUpdate = true;
  return material;
}

/**
 * Patch every material under `object` once. Sway amount and height are taken from
 * the asset so a 6.5 m pine moves less than an 8.6 m dead tree.
 */
export function patchSwayObject(object, { height = 6, amount = 0.14, base = 0 } = {}) {
  const seen = new Set();
  object?.traverse((node) => {
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (!material || seen.has(material)) continue;
      seen.add(material);
      // Vary the phase per material so neighbouring groves differ.
      const phase = ((material.id * 2654435761) % 1000) / 1000 * Math.PI * 2;
      patchSwayMaterial(material, { height, amount, base, phase });
    }
  });
}

// ---------------------------------------------------------------------------
// Where the lamp glass actually is.
//
// Measured on the shipped streetlight GLBs (world-streetlight-mid/far.glb). The
// authored mesh is ONE welded mesh with ONE material and its local axes are
// rotated by the node (local +Z points DOWN in world space), so the mask below
// is expressed in LOCAL mesh space, the same space the vertex shader reads
// `position` in. Decoded bounds: x -0.460..0.460, y -0.224..0.224, z -1..1.
//
//   arm + hook           local z -1.00..-0.63
//   roof brim / snow cap local z -0.63..-0.51, radius up to 0.224  (NOT lit)
//   LANTERN GLASS        local z -0.512..-0.295, radius <= 0.176   (only this)
//   pole / base / snow   everywhere else                          (NOT lit)
//
// The lantern hangs on an axis at (x 0.22, y 0.00) and tapers from radius 0.176
// at its top ring to 0.05 at the bottom finial, so a cylinder plus a Z band
// isolates exactly the octagonal glass body and nothing else.
export const LAMP_GLASS = Object.freeze({
  axisX: 0.22,      // lantern axis, local X
  axisY: 0.00,      // lantern axis, local Y
  radius: 0.19,     // 0.176 measured max, small margin
  zMin: -0.512,     // top of the glass: just below the roof brim underside
  zMax: -0.295,     // bottom finial, above the very tip
});

// ---------------------------------------------------------------------------
// Streetlight flicker: emissive intensity only. No dynamic lights are created,
// so this costs nothing beyond one uniform per lamp material.
// ---------------------------------------------------------------------------
const lampClock = { value: 0 };
const lampStrength = { value: 1 };

export function advanceLamps(dt) {
  lampClock.value += dt;
}
export function setLampStrength(value) {
  lampStrength.value = Math.max(0, Math.min(1, value));
}
/** Read-only lamp clock, used by the deterministic playtest bridge. */
export function lampSnapshot() {
  return { time: +lampClock.value.toFixed(2), strength: +lampStrength.value.toFixed(2) };
}

/**
 * Give a lamp material an occasional flicker by modulating emissiveIntensity.
 * Each lamp gets its own seed so they do not blink together.
 */
export function patchLampMaterial(material, opts = {}) {
  if (!material) return material;
  if (material.transparent) return material;      // never touch glass materials
  material.userData ||= {};
  if (material.userData.lofiLamp) return material;
  material.userData.lofiLamp = true;

  // The lamp model is ONE merged mesh with ONE material, so setting
  // material.emissive lit the pole, arm, housing, base and snow: the whole model
  // glowed. The glass is isolated GEOMETRICALLY instead (see LAMP_GLASS), and
  // emissive light is added ONLY to fragments inside the lantern. Every other
  // fragment keeps its original texture, colour and lighting untouched.
  const G = LAMP_GLASS;

  material.userData.uLampTime = lampClock;
  material.userData.uLampStrength = lampStrength;

  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    shader.uniforms.uLampTime = lampClock;
    shader.uniforms.uLampStrength = lampStrength;

    // The per-instance phase is derived from instanceMatrix, which only exists
    // in the VERTEX stage. Reading it in the fragment stage (as an earlier
    // attempt did) cannot compile, so the seed is computed here and passed down.
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>' + NL +
        'varying vec3 vLampLocal;' + NL + 'varying float vLampSeed;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>' + NL + `vLampLocal = position;
#ifdef USE_INSTANCING
  vec4 lampOrigin = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
#else
  vec4 lampOrigin = modelMatrix * vec4(0.0, 0.0, 0.0, 1.0);
#endif
vLampSeed = fract(sin(dot(lampOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453);`);

    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uLampTime;
uniform float uLampStrength;
varying vec3 vLampLocal;
varying float vLampSeed;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  // Lantern-only mask: a cylinder around the lantern axis plus the Z band the
  // measured glass occupies. Pole, arm, roof cap, base and snow fall outside.
  float lampRadius = length(vLampLocal.xy - vec2(${G.axisX.toFixed(3)}, ${G.axisY.toFixed(3)}));
  float inGlass = step(lampRadius, ${G.radius.toFixed(3)})
                * step(${G.zMin.toFixed(3)}, vLampLocal.z)
                * step(vLampLocal.z, ${G.zMax.toFixed(3)});
  if (inGlass > 0.5 && uLampStrength > 0.001) {
    // Per-instance phase: every streetlight shares one material, so the seed
    // comes from this instance's world position and no two lamps blink together.
    float lampPhase = vLampSeed * 6.28318530718;
    float lampTime = uLampTime * (0.85 + fract(vLampSeed * 6.13) * 0.4) + lampPhase;
    // A tired bulb: long, mostly steady, with rare brief dips - not a strobe.
    float lampSlow = sin(lampTime * 0.9) * 0.5 + 0.5;
    float lampDip = smoothstep(0.86, 1.0, lampSlow);
    float lampFast = sin(lampTime * 26.0 + lampPhase * 3.0) * 0.5 + 0.5;
    float lampFlicker = 1.0 - lampDip * (0.30 + 0.25 * lampFast);
    // Warm glass glow added on top of the original texture, scaled by quality.
    totalEmissiveRadiance += vec3(1.0, 0.78, 0.48) * (0.68 * lampFlicker) * uLampStrength;
  }
}`);
  };
  material.customProgramCacheKey = () => 'lofiverse-lamp-lens-v1';
  material.needsUpdate = true;
  return material;
}

/** Patch every material under a lamp object. Phase is per instance, not per material. */
export function patchLampObject(object) {
  const seen = new Set();
  object?.traverse((node) => {
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (!material || seen.has(material)) continue;
      seen.add(material);
      patchLampMaterial(material);
    }
  });
}
