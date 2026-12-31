// FrostHoops assets. Two GLBs (hoop, ball), one download each, geometry,
// materials and textures shared verbatim across all three courts — clones
// reuse the same GPU resources, so courts two and three cost draws only.
import { survivalAssets } from '../asset-cache.js';
import { createCompatibleGLTFLoader } from '../gltf-loader.js';

export const HOOPS_ASSET_URLS = Object.freeze({
  hoop: './assets/survival/hoops-hoop.glb',
  ball: './assets/survival/hoops-ball.glb',
});

export function createHoopsAssets({ THREE,runWork=fn=>Promise.resolve().then(fn) } = {}) {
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
    const url = HOOPS_ASSET_URLS[kind];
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

  function preload() { return Promise.all([loadKind('hoop'), loadKind('ball')]); }

  // Supplied PBR materials are kept byte-for-byte: no emissive overrides, no
  // tinting. plain clone(true) shares geometry + materials across instances.
  async function instance(kind) {
    const template = await loadKind(kind);
    if (disposed) throw new Error('disposed');
    return runWork(()=>{
    if(disposed)throw new Error('disposed');
    const root = template.clone(true);
    root.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = false;
      o.receiveShadow = false;
    });
    return root;
    });
  }

  const instantiateHoop = () => instance('hoop');
  const instantiateBall = async () => {
    // Optimized GLB is floor-anchored; physics and hand anchors use its centre.
    const root = new THREE.Group();
    const mesh = await instance('ball');
    mesh.position.y -= 0.15;
    root.add(mesh);
    return root;
  };

  function dispose() {
    disposed = true;
    for(const lease of leases.values())lease.release();
    leases.clear();
    templates.clear();
    promises.clear();
  }

  return { getLoader, preload, loadKind, instantiateHoop, instantiateBall, dispose };
}
