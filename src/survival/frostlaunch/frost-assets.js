// FrostLaunch asset owner. Two GLBs, one download each, shared geometry and
// textures across every station; hoverboard is a single reused model.
import { FROST_ASSET_URLS } from './frost-config.js';
import { survivalAssets } from '../asset-cache.js';
import { createCompatibleGLTFLoader } from '../gltf-loader.js';

export function createFrostAssets({ THREE,runWork=fn=>Promise.resolve().then(fn) } = {}) {
  let loaderPromise = null;
  const templates = new Map();
  const promises = new Map();
  const leases = new Map();
  let disposed = false;

  function getLoader() {
    loaderPromise ||= createCompatibleGLTFLoader();
    return loaderPromise;
  }

  function loadKind(kind) {
    if (templates.has(kind)) return Promise.resolve(templates.get(kind));
    if (promises.has(kind)) return promises.get(kind);
    const url = FROST_ASSET_URLS[kind];
    if(disposed)return Promise.reject(new Error('disposed'));
    const lease=survivalAssets.acquireURL(url);leases.set(kind,lease);
    const p=lease.promise.then(gltf=>{
      if(disposed||leases.get(kind)!==lease)throw new Error('disposed');
      const scene=gltf.scene;
      scene.traverse(o=>{if(o.isMesh){o.castShadow=false;o.receiveShadow=false;o.frustumCulled=true;}});
      templates.set(kind,scene);return scene;
    }).catch(err=>{lease.release();if(leases.get(kind)===lease)leases.delete(kind);throw err;})
      .finally(()=>{if(promises.get(kind)===p)promises.delete(kind);});
    promises.set(kind, p);
    return p;
  }

  function preload() {
    return Promise.all([loadKind('launcher'), loadKind('hoverboard')]);
  }

  // One launcher per station: geometry + original PBR materials/textures are
  // reused exactly as authored. Cyan energy FX live in dedicated additive
  // meshes/lights (frost-fx.js), never as a tint or emissive wash on the model.
  async function instance(kind) {
    const template = await loadKind(kind);
    if (disposed) throw new Error('disposed');
    return runWork(()=>{
    if(disposed)throw new Error('disposed');
    const root = template.clone(true);
    const materials = [];
    root.traverse(o => {
      if (!o.isMesh) return;
      const mat = o.material?.clone?.() || o.material;
      // Supplied material is kept untouched (base colour, ORM, normal map).
      if (mat) materials.push(mat);
      o.material = mat;
      o.castShadow = false;
      o.receiveShadow = false;
    });
    return { root, materials };
    });
  }

  async function instantiateLauncher() {
    return instance('launcher');
  }

  async function instantiateHoverboard() {
    return instance('hoverboard');
  }

  function dispose() {
    disposed = true;
    for(const lease of leases.values())lease.release();
    leases.clear();
    templates.clear();
    promises.clear();
  }

  return { getLoader, preload, loadKind, instantiateLauncher, instantiateHoverboard, dispose };
}
