// Phase 04.3: load the optimized animated LOFI and build a playable instance.
//
// Reuses the existing GLB cache (deduplicated loads) and the SkeletonUtils
// clone path already used elsewhere, so the character never re-downloads and
// never duplicates textures between entries.
import { survivalAssets } from '../asset-cache.js';
import { createLofiController, LOFI_HEIGHT, LOFI_RADIUS } from './lofi-controller.js';

// Registered lazily: only Survival uses LOFI, and only the near LOD is needed
// for a third-person character (the far LOD would never be seen up close).
export const LOFI_ASSET_KEY='lofi:mid';

export async function loadLofiCharacter({ THREE, quality='high', signal }={}) {
  // survivalAssets.instantiate handles load + clone + animations.
  const instance=await survivalAssets.instantiate('lofi:mid',{signal});
  const { scene, animations }=instance;
  try {
  scene.traverse(node=>{
    if(!node.isMesh) return;
    node.castShadow=false;      // LOFI uses the cheap contact decal, not a shadow map
    node.receiveShadow=false;
    node.frustumCulled=true;
    // Fur/normal detail is the identity here; keep it stable across qualities.
    const mat=node.material;
    if(mat) {
      mat.side=THREE.FrontSide;
      mat.envMapIntensity=quality==='low'?0.4:0.7;
      mat.needsUpdate=true;
    }
  });

  const mixer=new THREE.AnimationMixer(scene);let disposed=false;
  return { scene, animations, mixer,dispose(){
    if(disposed)return;disposed=true;mixer.stopAllAction();mixer.uncacheRoot?.(scene);instance.dispose?.();
  }};
  }catch(error){instance.dispose?.();throw error;}
}

export function createPlayer({ THREE, scene, camera, canvas, character, collidersProvider, platformProvider, canMoveTo, groundHeight, quality,movementScale }) {
  return createLofiController({
    THREE, scene, camera, canvas,
    character,
    collidersProvider,
    platformProvider,
    canMoveTo, groundHeight,
    quality,movementScale,
  });
}

export { LOFI_HEIGHT, LOFI_RADIUS };
