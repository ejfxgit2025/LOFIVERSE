// Presentation only. Never modifies terrain, routes, ribbons or collider heights.
import { TEST_AREA, hasTestTerrain } from './config.js';
import { loadCompatibleWorldTexture } from '../gltf-loader.js';
export const WINTER_BOUNDS=TEST_AREA;
export function winterWeight(x,z) {
  const d=Math.min(x-TEST_AREA.minX,TEST_AREA.maxX-x,z-TEST_AREA.minZ,TEST_AREA.maxZ-z);
  const t=Math.max(0,Math.min(1,d/24));return t*t*(3-2*t);
}
export const WINTER_MASK_GLSL=`
float b01Weight(vec2 p) {
  vec2 d=min(p-vec2(-1500.0,1000.0),vec2(-1000.0,1500.0)-p);
  return smoothstep(0.0,24.0,min(d.x,d.y));
}`;
export function createWinterSurfaces(THREE,{renderer,snow,road,wake=()=>{},loadTexture=loadCompatibleWorldTexture}) {
  let disposed=false,failed=false;
  const textures=[],materials=[],byName={};
  // Start once per runtime, not once per cell. Four shared maps with fallbacks.
  const ready=Promise.all(['snow-color','snow-normal','road-color','road-normal'].map(async name=>{
    const base=new URL(`./assets/survival/b01-winter/${name}`,document.baseURI).href;
    const texture=await loadTexture(renderer,`${base}.ktx2`,`${base}.webp`);
    if(disposed){texture.dispose();return;}
    textures.push(texture);byName[name]=texture;
    texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
    texture.colorSpace=name.endsWith('color')?THREE.SRGBColorSpace:THREE.NoColorSpace;
    texture.anisotropy=Math.min(4,renderer.capabilities?.getMaxAnisotropy?.()||1);
    texture.flipY=false; // Same world-UV orientation for KTX2 and image fallbacks.
    texture.magFilter=THREE.LinearFilter;texture.minFilter=THREE.LinearMipmapLinearFilter;
    texture.needsUpdate=true;
  })).then(()=>{
    if(disposed)return;
    for(const isRoad of [false,true]) {
      const m=(isRoad?road:snow).clone();m.name=isRoad?'B01 packed snow road':'B01 natural snow';
      m.bumpMap=null;m.normalMap=byName[isRoad?'road-normal':'snow-normal'];m.normalScale.set(.16,.16);
      m.roughness=isRoad?.91:.96;m.metalness=0;
      // Road coverage fades at the existing ribbon edge. No raised shoulders,
      // wider geometry, decals or additional overlapping road meshes.
      if(isRoad){m.transparent=true;m.depthWrite=false;}
      m.onBeforeCompile=shader=>{
        shader.uniforms.uWinterMap={value:byName[isRoad?'road-color':'snow-color']};
        shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 vWinterWorld;')
          .replace('#include <begin_vertex>','#include <begin_vertex>\nvWinterWorld=(modelMatrix*vec4(position,1.0)).xyz;');
        shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
          varying vec3 vWinterWorld;uniform sampler2D uWinterMap;
          ${WINTER_MASK_GLSL}`)
          .replace('#include <map_fragment>',`#include <map_fragment>
          float winterMask=b01Weight(vWinterWorld.xz);
          vec2 snowUV=vWinterWorld.xz*.20;
          vec3 winterDetail=texture2D(uWinterMap,snowUV).rgb;
          // A second rotated scale breaks the scan's repeating macro features.
          vec2 driftUV=vec2(-snowUV.y,snowUV.x)*.371+vec2(.31,.73);
          winterDetail=mix(winterDetail,texture2D(uWinterMap,driftUV).rgb,.23);
          float macro=sin(vWinterWorld.x*.047+sin(vWinterWorld.z*.031))*sin(vWinterWorld.z*.029);
          winterDetail*=1.0+macro*.025;
          ${isRoad?`
          float along=vMapUv.y*16.0;
          float u=vMapUv.x+sin(along*.13)*.009;
          float tracks=exp(-pow((u-.30)/.047,2.0))+exp(-pow((u-.70)/.047,2.0));
          float tread=.88+.12*sin(along*17.0);
          winterDetail*=1.0-tracks*.075*tread;
          // Small, matte dusty patches. No black asphalt or mirror-like ice.
          float dirt=smoothstep(.86,.98,sin(vWinterWorld.x*.21)*sin(vWinterWorld.z*.17));
          winterDetail=mix(winterDetail,winterDetail*vec3(.91,.88,.82),dirt*.18);
          float edge=smoothstep(0.0,.17,min(vMapUv.x,1.0-vMapUv.x));
          diffuseColor.rgb=mix(diffuseColor.rgb,diffuse* vColor.rgb*winterDetail,winterMask);
          diffuseColor.a*=mix(1.0,edge,winterMask);`
          :`diffuseColor.rgb=mix(diffuseColor.rgb,diffuse*vColor.rgb*winterDetail,winterMask);`}
          `)
          .replace('#include <normal_fragment_maps>',`
          vec3 mapN=texture2D(normalMap,vWinterWorld.xz*.20).xyz*2.0-1.0;
          mapN.xy*=normalScale*winterMask;
          mat3 winterTBN=getTangentFrame(-vViewPosition,normal,vWinterWorld.xz*.20);
          normal=normalize(winterTBN*normalize(mapN));`);
      };
      m.customProgramCacheKey=()=>`b01-winter-surface-v1-${isRoad?'road':'snow'}`;
      materials.push(m);
    }
    wake();
  }).catch(error=>{failed=true;console.warn('B-01 winter maps unavailable; retaining original surfaces.',error);});
  return {
    ready,
    snowFor:c=>hasTestTerrain(c)&&materials.length===2?materials[0]:snow,
    roadFor:c=>hasTestTerrain(c)&&materials.length===2?materials[1]:road,
    snapshot:()=>({ready:materials.length===2,failed,textures:textures.length,scope:'B01 500m only'}),
    dispose(){disposed=true;materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());materials.length=textures.length=0;},
  };
}
