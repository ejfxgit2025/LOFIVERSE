// GPU wind for the supplied blue Sui flag. The repaired flag GLB is one shared
// quantized mesh: the pole occupies local x <= -0.528 and the banner fabric
// runs from its fixed attachment edge near x = -0.52 to the free edge at
// x = +0.602. KHR_mesh_quantization keeps POSITION as normalized int16, so the
// shader sees that [-1, 1] range directly. Displacement is along local +Y (the
// fabric normal) before the existing instanceMatrix applies the authored node
// scale/rotation and world placement; geometry, UVs, textures and materials'
// colour inputs are untouched.
// Measured from the shipped flag GLB (positions are KHR_mesh_quantization
// normalized int16, so the shader sees the [-1,1] range directly):
//   pole   x -0.60..-0.45, spanning z -1.00..+1.00 (a vertical column)
//   fabric x -0.45..+0.60, z -0.92..-0.32 (a flat banner off the pole)
// The banner therefore separates cleanly on X. The previous mask started at
// -0.52, which is INSIDE the pole, so the pole moved and the fabric barely did -
// and it displaced along local Y, where the banner is only 0.04 thick, so the
// flutter had almost no visible amplitude.
export const FLAG_WIND = Object.freeze({
  // Measured: the pole ends at x = -0.528 and the fabric begins at x = -0.449,
  // leaving a clear gap. -0.52 sits in that gap, just past the pole.
  attachX: -0.52,          // pole/fabric boundary: this edge stays pinned
  freeX: 0.602,            // free edge of the banner (measured max)
  lowRange: 110,
  fadeStart: 0.78,
  // The banner is a nearly flat sheet in the XZ plane, so it is displaced along
  // its normal (Y) and rippled across its width (Z).
  amplitudeY: 0.16,
  amplitudeZ: 0.03,
});

// Shared uniform objects stay bound to the cache-owned flag materials across
// Survival visits, so no per-chunk material or shader variant is created.
const timeUniform = { value: 0 };
const rangeUniform = { value: 0 };
export const flagWindUniforms = Object.freeze({ time: timeUniform, range: rangeUniform });

export const FLAG_WIND_VERTEX_GLSL = `
#ifdef USE_INSTANCING
  float flagMask = clamp((position.x - (${FLAG_WIND.attachX})) / (${FLAG_WIND.freeX} - (${FLAG_WIND.attachX})), 0.0, 1.0);
  if (flagMask > 0.0) {
    vec4 flagOrigin = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float flagRangeFade = 1.0;
    if (uFlagWindRange > 0.0) {
      flagRangeFade = 1.0 - smoothstep(uFlagWindRange * ${FLAG_WIND.fadeStart}, uFlagWindRange, distance(flagOrigin.xyz, cameraPosition));
    }
    if (flagRangeFade > 0.0) {
      float flagSeed = fract(sin(dot(flagOrigin.xz, vec2(12.9898, 78.233))) * 43758.5453);
      float flagPhase = flagSeed * 6.28318530718;
      float flagTempo = 1.0 + fract(flagSeed * 7.31) * 0.35;
      float flagPower = 0.78 + fract(flagSeed * 3.17) * 0.44;
      float flagTime = uFlagWindTime * flagTempo + flagPhase;
      float flagBend = flagMask * (0.30 + 0.70 * flagMask);
      float flagGust = 0.86 + 0.14 * sin(uFlagWindTime * 0.42 + flagPhase * 2.3);
      // Waves travel from the pinned edge toward the free edge, so the phase is
      // driven by the distance across the banner (X) with a cross-wave in Z.
      float flagWave = sin(flagMask * 6.0 - flagTime * 3.8 + position.z * 4.2) * 0.62
                     + sin(flagMask * 11.0 - flagTime * 5.7 + position.z * 2.1 + flagPhase) * 0.26
                     + sin(position.z * 3.4 + flagTime * 1.5) * 0.16;
      float flagGain = flagBend * flagRangeFade * flagPower * flagGust;
      transformed.y += flagGain * ${FLAG_WIND.amplitudeY} * flagWave;
      transformed.z += flagGain * ${FLAG_WIND.amplitudeZ} * sin(position.x * 5.1 - flagTime * 2.9 + flagPhase + position.z * 0.7);
    }
  }
#endif
`;

export function flagWindRangeFor(settings) {
  return settings?.name === 'low' ? FLAG_WIND.lowRange : 0;
}

export function resetFlagWind() {
  timeUniform.value = 0;
  rangeUniform.value = 0;
}

export function setFlagWindRange(value) {
  rangeUniform.value = value > 0 ? value : 0;
}

export function advanceFlagWind(dt) {
  if (dt > 0) timeUniform.value += dt;
}

/** Read-only wind clock, used by the deterministic playtest bridge. */
export function flagWindSnapshot() {
  return { time: timeUniform.value, range: rangeUniform.value };
}

export function patchFlagMaterial(material) {
  if (!material) return material;
  material.userData ||= {};
  if (material.userData.flagWind) return material;
  material.userData.flagWind = true;
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous?.call(material, shader, renderer);
    shader.uniforms.uFlagWindTime = timeUniform;
    shader.uniforms.uFlagWindRange = rangeUniform;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uFlagWindTime;\nuniform float uFlagWindRange;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${FLAG_WIND_VERTEX_GLSL}`);
  };
  material.customProgramCacheKey = () => 'lofiverse-flag-wind-v1';
  material.needsUpdate = true;
  return material;
}

export function patchFlagObject(object) {
  const seen = new Set();
  object?.traverse(node => {
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (!material || seen.has(material)) continue;
      seen.add(material);
      patchFlagMaterial(material);
    }
  });
  return object;
}
