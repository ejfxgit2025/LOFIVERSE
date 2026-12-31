// Estimated texture residency, not measured VRAM. Active leases are never evicted.
export const MiB=1024*1024;
export const ASSET_MEMORY_DEFAULTS=Object.freeze({budgetBytes:160*MiB,graceMs:15_000,idleMs:60_000,hysteresis:.8});
export function deviceTextureBudget({mobile=false,deviceMemory=globalThis.navigator?.deviceMemory}={}) {
  if(mobile)return (deviceMemory<=2?128:deviceMemory>4?192:160)*MiB;
  return (deviceMemory>=8?512:384)*MiB;
}

export function createLeaseCache({load,dispose=()=>{},retain=()=>{},estimate=()=>0,residentBytes,
  now=()=>performance.now(),schedule=true,...settings}) {
  const config={...ASSET_MEMORY_DEFAULTS,...settings},entries=new Map();
  let timer=null,pressure=false,loads=0,evictions=0;
  const total=()=>residentBytes?residentBytes():[...entries.values()].reduce((n,e)=>n+(e.ready?e.bytes:0),0);
  const unused=e=>e.ready&&!e.refs&&!e.legacy;
  function cancelTimer(){if(timer!==null){clearTimeout(timer);timer=null;}}
  function arm(){
    cancelTimer();if(!schedule)return;
    const time=now(),over=pressure||total()>config.budgetBytes;
    let delay=Infinity;
    for(const e of entries.values())if(unused(e))delay=Math.min(delay,
      Math.max(1,e.unusedSince+(over?config.graceMs:config.idleMs)-time));
    if(Number.isFinite(delay)){timer=setTimeout(()=>{timer=null;sweep();},delay);timer.unref?.();}
  }
  function drop(e){
    if(entries.get(e.key)!==e||!unused(e))return false;
    entries.delete(e.key);e.retired=true;dispose(e.value);e.value=null;e.promise=null;evictions++;return true;
  }
  function sweep(){
    const time=now();if(total()>config.budgetBytes)pressure=true;
    const target=config.budgetBytes*config.hysteresis;
    const candidates=[...entries.values()].filter(unused).sort((a,b)=>a.lastUsed-b.lastUsed);
    for(const e of candidates){
      const age=time-e.unusedSince;
      if(age>=config.idleMs || (pressure&&total()>target&&age>=config.graceMs))drop(e);
    }
    if(total()<=target)pressure=false;
    arm();return snapshot();
  }
  function entryFor(key){
    let e=entries.get(key);
    // Once a queued loader has observed abandonment, its rejection is already
    // committed. A new visit must not acquire that doomed pending promise.
    if(e?.cancelled){e.clearRequested=true;entries.delete(key);e=null;}
    if(e){e.lastUsed=now();e.clearRequested=false;return e;}
    e={key,refs:0,legacy:false,ready:false,bytes:0,lastUsed:now(),unusedSince:now(),clearRequested:false};
    entries.set(key,e);loads++;
    e.promise=Promise.resolve().then(()=>load(key,{isCancelled:()=>{if(!e.refs&&!e.legacy)e.cancelled=true;return Boolean(e.cancelled);}})).then(value=>{
      // Register resource ownership even for abandoned loads before disposing,
      // so shared images/materials in another template remain protected.
      retain(value);
      if(entries.get(key)!==e){dispose(value);throw new Error('Asset load cancelled');}
      e.value=value;e.bytes=estimate(value);e.ready=true;e.unusedSince=now();
      if(e.clearRequested&&!e.refs&&!e.legacy){drop(e);throw new Error('Asset load cancelled');}
      arm();return value;
    }).catch(error=>{
      // Never let an older completion delete a replacement entry.
      if(entries.get(key)===e)entries.delete(key);
      arm();throw error;
    });
    // A lease can be cancelled before its caller starts awaiting its promise.
    e.promise.catch(()=>{});
    return e;
  }
  function acquire(key){
    const e=entryFor(key);e.refs++;e.lastUsed=now();arm();
    let released=false;
    return {promise:e.promise,release(){
      if(released)return;released=true;e.refs=Math.max(0,e.refs-1);
      if(!e.refs){e.unusedSince=now();e.lastUsed=now();}
      if(e.clearRequested&&unused(e))drop(e);
      arm();
    }};
  }
  function get(key){
    // Compatibility callers without a release contract stay pinned until clear.
    // Production placements use acquire instead; raw load never risks eviction
    // while a legacy caller might still be rendering its template.
    const e=entryFor(key);e.legacy=true;arm();return e.promise;
  }
  function clear(){
    cancelTimer();
    for(const e of entries.values()){
      e.legacy=false;e.clearRequested=true;
      if(unused(e))drop(e);
      // Pending work stays indexed until settlement, preventing duplicate fetches.
      // Active leases stay valid and are disposed only after their final release.
    }
    arm();
  }
  function configure(next={}){
    for(const key of ['budgetBytes','graceMs','idleMs'])if(next[key]!==undefined){
      if(!Number.isFinite(next[key])||next[key]<0)throw new RangeError(`Invalid asset ${key}`);
      config[key]=next[key];
    }
    if(next.hysteresis!==undefined){
      if(!(next.hysteresis>0&&next.hysteresis<=1))throw new RangeError('Invalid asset hysteresis');
      config.hysteresis=next.hysteresis;
    }
    config.idleMs=Math.max(config.idleMs,config.graceMs);sweep();return {...config};
  }
  function snapshot(){
    const list=[...entries.values()];
    return {entries:list.length,ready:list.filter(e=>e.ready).length,pending:list.filter(e=>!e.ready).length,
      leases:list.reduce((n,e)=>n+e.refs,0),legacyPins:list.filter(e=>e.legacy).length,
      estimatedTextureBytes:total(),budgetBytes:config.budgetBytes,targetBytes:config.budgetBytes*config.hysteresis,
      overBudget:total()>config.budgetBytes,pressure,loads,evictions,
      graceMs:config.graceMs,idleMs:config.idleMs};
  }
  return {get,acquire,clear,sweep,configure,snapshot};
}

export function textureBytes(texture){
  if(texture.isCompressedTexture){
    const sum=levels=>levels.reduce((n,m)=>n+(m.data?.byteLength||0),0);
    if(texture.mipmaps?.length)return sum(texture.mipmaps);
    if(Array.isArray(texture.image))return texture.image.reduce((n,face)=>n+sum(face.mipmaps||[]),0);
  }
  const images=Array.isArray(texture.image)?texture.image:[texture.image];let result=0;
  for(const image of images){
    let w=image?.width||0,h=image?.height||0;if(!w||!h)continue;
    const bpp=texture.type===1015?16:texture.type===1016?8:4;
    do{result+=w*h*bpp;if(!texture.generateMipmaps||(w===1&&h===1))break;w=Math.max(1,w>>1);h=Math.max(1,h>>1);}while(true);
  }
  return result;
}
export function collectGLTFResources(gltf){
  const resources={geometries:new Set(),materials:new Set(),textures:new Set(),images:new Set()};
  Object.defineProperty(resources,'imageBytes',{value:new Map()});
  const seen=new Set();
  function visit(value,deep=false){
    if(!value||typeof value!=='object'||seen.has(value))return;
    seen.add(value);
    if(value.isTexture){resources.textures.add(value);const image=value.source?.data||value.image;
      for(const data of [].concat(image||[]))if(data&&typeof data==='object'){
        resources.images.add(data);
        // Compressed mip arrays are encoded source storage, not decoded RGBA.
        const bytes=value.isCompressedTexture?0:(data.data?.byteLength||((data.width||0)*(data.height||0)*4));
        resources.imageBytes.set(data,Math.max(resources.imageBytes.get(data)||0,bytes));
      }
      return;
    }
    // Maps and ShaderMaterial uniforms; avoid following scene graphs/material metadata.
    if(Array.isArray(value)){value.forEach(child=>visit(child,deep));return;}
    if(ArrayBuffer.isView(value))return;
    for(const [key,child] of Object.entries(value))if(deep||child?.isTexture||key==='uniforms'||key==='value')visit(child,deep||key==='uniforms');
  }
  for(const scene of gltf.scenes||[gltf.scene])scene?.traverse(node=>{
    if(node.geometry)resources.geometries.add(node.geometry);
    for(const material of [].concat(node.material||[])){if(!material)continue;resources.materials.add(material);visit(material);}
  });
  return resources;
}
function geometryBytes(geometry){
  const buffers=new Set();
  for(const attr of [geometry.index,...Object.values(geometry.attributes||{}),...Object.values(geometry.morphAttributes||{}).flat()]){
    const array=attr?.array||attr?.data?.array;if(array)buffers.add(array);
  }
  return [...buffers].reduce((n,b)=>n+b.byteLength,0);
}
export function createGLTFResourceTracker(){
  const maps=Object.fromEntries(['geometries','materials','textures','images'].map(kind=>[kind,new Map()]));
  const retained=new WeakMap();
  function retain(gltf){
    const existing=retained.get(gltf);if(existing){existing.users++;return;}
    const resources=collectGLTFResources(gltf);retained.set(gltf,{resources,users:1});
    for(const [kind,set] of Object.entries(resources))for(const resource of set){
      const entry=maps[kind].get(resource);
      if(entry)entry.refs++;else maps[kind].set(resource,{refs:1,bytes:kind==='textures'?textureBytes(resource):kind==='geometries'?geometryBytes(resource):kind==='images'?resources.imageBytes.get(resource)||0:0});
    }
  }
  function release(gltf){
    const record=retained.get(gltf);if(!record||--record.users)return;
    retained.delete(gltf);
    // Dispose GPU objects first, then close decoded images after every texture
    // and every distinct template sharing the same source has released it.
    for(const [kind,set] of Object.entries(record.resources))for(const resource of set){
      const entry=maps[kind].get(resource);if(!entry||--entry.refs)continue;
      maps[kind].delete(resource);
      if(kind==='images'){
        if(resource.close)resource.close();
        else if(resource.tagName==='IMG')resource.removeAttribute?.('src');
      }else resource.dispose?.();
    }
    // GLTFParser caches can otherwise keep the original binary payload alive.
    // It is safe to detach this cache-owned glTF only after its last owner exits.
  }
  function snapshot(){
    const bytes=kind=>[...maps[kind].values()].reduce((n,r)=>n+r.bytes,0);
    return {estimatedTextureBytes:bytes('textures'),estimatedGeometryBytes:bytes('geometries'),estimatedDecodedImageBytes:bytes('images'),
      geometries:maps.geometries.size,materials:maps.materials.size,textures:maps.textures.size,images:maps.images.size};
  }
  return {retain,release,snapshot,bytesFor:gltf=>[...collectGLTFResources(gltf).textures].reduce((n,t)=>n+textureBytes(t),0)};
}

// Acquire before awaiting so cancellation/build races cannot leave a template unpinned.
export function acquireAssetLease(cache,id,signal){
  if(signal?.aborted)throw new Error('Chunk placement cancelled');
  const lease=cache.acquire?cache.acquire(id):{promise:cache.load(id),release(){}};
  let released=false;
  const release=()=>{if(released)return;released=true;signal?.removeEventListener('abort',release);lease.release();};
  signal?.addEventListener('abort',release,{once:true});
  const promise=lease.promise.then(value=>{if(signal?.aborted)throw new Error('Chunk placement cancelled');return value;});
  promise.catch(()=>{});
  return {promise,release};
}
