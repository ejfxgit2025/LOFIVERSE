import { SURVIVAL_ASSETS } from './assets.js';
import { createCompatibleGLTFLoader } from './gltf-loader.js';
import { createLeaseCache, createGLTFResourceTracker, acquireAssetLease } from './asset-memory.js';
export { createLeaseCache as createAssetCache } from './asset-memory.js';
import { createLoadLimiter } from './world/frame-work.js';

// ---- Texture readiness repair -------------------------------------------
// glTF assets here store their colour maps as EXT_texture_webp, which means the
// texture entry has NO plain `source` - only `extensions.EXT_texture_webp.source`.
// A browser that cannot decode WebP through createImageBitmap (notably some iOS
// Safari versions) makes GLTFLoader fall back to the missing `source`, producing a
// Texture with no image. three.js then samples an empty texture, which renders
// pure black while materials without such a map still look correct - exactly the
// "some assets are black silhouettes" symptom.
//
// Rather than assume a platform, verify every texture actually has an image and
// repair any that do not by decoding the embedded bytes with an <img> element,
// which uses the browser's own WebP support independent of createImageBitmap.
const IMAGE_MIME = /^image\//;

function needsRepair(texture) {
  if (!texture) return false;
  const image = texture.image;
  if (!image) return true;
  // An ImageBitmap or canvas with no pixels is as unusable as a missing image.
  if (image.width === 0 || image.height === 0) return true;
  return false;
}

export function repairTextureImages(gltf, THREE) {
  const seen = new Set();
  let repaired = 0, broken = 0;
  const pending=[];
  const visit = (texture) => {
    if (!texture?.isTexture || seen.has(texture)) return;
    seen.add(texture);
    if (!needsRepair(texture)) return;
    // three.js keeps the raw bytes on source.data and the mime on userData when
    // the loader could not build an image. Accept either shape.
    const source = texture.source;
    const raw = source?.data;
    const data = raw?.data instanceof Uint8Array ? raw.data
      : (raw instanceof Uint8Array ? raw
        : (texture.image instanceof Uint8Array ? texture.image : null));
    const src = raw?.mimeType || texture.userData?.mimeType
      || (data ? 'image/webp' : '');
    broken++;
    if (data instanceof Uint8Array && IMAGE_MIME.test(src)) {
      const blob = new Blob([data], { type: src });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      const assign = () => {
        texture.image = img;
        texture.needsUpdate = true;
        URL.revokeObjectURL(url);
        repaired++;
      };
      if (img.decode) pending.push(img.decode().then(assign, () => URL.revokeObjectURL(url)));
      else pending.push(new Promise(resolve=>{
        img.onload=()=>{assign();resolve();};
        img.onerror=()=>{URL.revokeObjectURL(url);resolve();};
      }));
    }
  };
  for (const scene of gltf.scenes || [gltf.scene]) {
    scene?.traverse((node) => {
      for (const material of [].concat(node.material || [])) {
        for (const value of Object.values(material)) {
          if (value?.isTexture) visit(value);
          // Some maps live inside uniforms-free wrapper objects.
          else if (value && typeof value === 'object' && value.isTexture !== false) {
            for (const inner of Object.values(value)) if (inner?.isTexture) visit(inner);
          }
        }
      }
    });
  }
  return { checked: seen.size, broken, repaired, ready:Promise.allSettled(pending) };
}

export function disposeGLTF(gltf) {
  const resources=createGLTFResourceTracker();resources.retain(gltf);resources.release(gltf);
}

export function createGLBAssetCache({ manifest = SURVIVAL_ASSETS, load, clone, createLoader, ...memory } = {}) {
  let loader;
  const limiter=createLoadLimiter(3);
  const registry=new Map(Object.entries(manifest)),urls=new Map(),resources=createGLTFResourceTracker();
  const canonical=url=>new URL(url,globalThis.document?.baseURI||'http://asset.local/').href;
  function keyFor(id){
    const descriptor=registry.get(id);
    if(!descriptor)throw new RangeError(`Unregistered Survival asset: ${id}`);
    const key=canonical(descriptor.url);
    if(!urls.has(key))urls.set(key,{...descriptor,id});
    return key;
  }
  const cache = createLeaseCache({ ...memory, retain:resources.retain,dispose:resources.release,
    estimate:resources.bytesFor,residentBytes:()=>resources.snapshot().estimatedTextureBytes,
    load:(key,options) => limiter.run(async()=>{
      const {url,id,meshopt=true}=urls.get(key);
      if(load)return load(url,id);
      loader ||= (createLoader ? Promise.resolve(createLoader()) : createCompatibleGLTFLoader({meshopt}));
      try {
        const gltf=await (await loader).loadAsync(canonical(url));
        // Complete pending image repair before ownership/accounting is recorded.
        try { await repairTextureImages(gltf).ready; } catch { /* best-effort repair */ }
        return gltf;
      } catch(error){loader=undefined;throw error;}
    },options),
  });
  function acquire(id){return cache.acquire(keyFor(id));}
  function acquireURL(url){
    const id=`url:${canonical(url)}`;
    if(!registry.has(id))registry.set(id,{url});
    return acquire(id);
  }
  return {
    load(id){try{return cache.get(keyFor(id));}catch(error){return Promise.reject(error);}},
    acquire,acquireURL,
    async instantiate(id,{signal}={}) {
      const lease=acquireAssetLease({acquire},id,signal);
      try {
        const template=await lease.promise;
        const cloneScene=clone || (await import('three/addons/utils/SkeletonUtils.js')).clone;
        if(signal?.aborted)throw new Error('Asset instance cancelled');
        const scene=cloneScene(template.scene);let disposed=false;
        return {scene,animations:template.animations,release:lease.release,
          dispose(){if(disposed)return;disposed=true;scene.removeFromParent?.();
            const skeletons=new Set();scene.traverse?.(node=>{if(node.skeleton)skeletons.add(node.skeleton);});
            skeletons.forEach(skeleton=>skeleton.dispose?.());lease.release();},
        };
      }catch(error){lease.release();throw error;}
    },
    clear:cache.clear,sweep:cache.sweep,
    configure(options={}){if(options.maxConcurrentLoads!==undefined)limiter.configure(options.maxConcurrentLoads);return cache.configure(options);},
    snapshot:()=>({...cache.snapshot(),...resources.snapshot(),loading:limiter.snapshot()}),
  };
}

// Leased CPU/GPU templates survive short revisits; unused entries are budgeted
// and age out. No loader import/download occurs before an asset is requested.
export const survivalAssets = createGLBAssetCache();
