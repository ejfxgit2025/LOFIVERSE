// Shared lazy glTF pipeline. Retired renderer contexts finish their in-flight
// transcodes before terminating workers, so scene exit cannot strand promises.
let activeRenderer=null, modulesPromise=null;
const contexts=new WeakMap();
export function setAssetRenderer(renderer) { activeRenderer=renderer; }
function disposeRetired(context){
  if(context.retired&&!context.users&&!context.disposed){
    context.disposed=true;context.ktx2?.dispose();context.ktx2=null;
  }
}
export function releaseAssetRenderer(renderer) {
  const context=contexts.get(renderer);
  if(context){context.retired=true;context.ready.then(()=>disposeRetired(context)).catch(()=>{});}
  contexts.delete(renderer);
  if(activeRenderer===renderer)activeRenderer=null;
}
export function supportsCompressedTextures(renderer) {
  return Boolean(renderer?.extensions?.has && [
    'WEBGL_compressed_texture_astc','EXT_texture_compression_bptc',
    'WEBGL_compressed_texture_etc','WEBGL_compressed_texture_s3tc',
  ].some(name=>renderer.extensions.has(name)));
}
async function modules() {
  return modulesPromise ||= Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
}
function contextFor(renderer) {
  if(!renderer || !supportsCompressedTextures(renderer))return {ktx2:null,users:0,ready:Promise.resolve()};
  if(!contexts.has(renderer)){
    const context={ktx2:null,users:0,retired:false,disposed:false,ready:null};
    contexts.set(renderer,context);
    context.ready=(async()=>{
      let ktx2;
      try {
        const {KTX2Loader}=await import('three/addons/loaders/KTX2Loader.js');
        ktx2=new KTX2Loader().setTranscoderPath(new URL('./assets/decoders/basis/',document.baseURI).href)
          .setWorkerLimit(2).detectSupport(renderer);
        await ktx2.init();context.ktx2=ktx2;
      } catch(error) {
        ktx2?.dispose();
        console.warn('Basis initialization failed; using original texture fallbacks.',error);
      }
    })();
  }
  return contexts.get(renderer);
}
// Standalone terrain maps reuse the SAME renderer-scoped Basis worker pool as
// GLBs. Original image fallbacks remain available on unsupported/failed devices.
export async function loadCompatibleWorldTexture(renderer, compressedURL, fallbackURL) {
  const context=contextFor(renderer);context.users++;
  try {
    await context.ready;
    if(context.ktx2) {
      try { return await context.ktx2.loadAsync(compressedURL); }
      catch(error) { console.warn('Winter texture fallback:',fallbackURL,error); }
    }
    const {TextureLoader}=await import('three');
    return await new TextureLoader().loadAsync(fallbackURL);
  } finally { context.users--;disposeRetired(context); }
}
export async function createCompatibleGLTFLoader({meshopt=true}={}) {
  const [{GLTFLoader},{MeshoptDecoder}]=await modules();
  function plainLoader() {
    const loader=new GLTFLoader();
    if(meshopt && MeshoptDecoder?.ready)loader.setMeshoptDecoder(MeshoptDecoder);
    return loader;
  }
  async function loadAsync(url,onProgress) {
    // Reserve before awaiting initialization: release may happen in this same turn.
    const context=contextFor(activeRenderer);context.users++;
    try {
      await context.ready;
      const {ktx2}=context,loader=plainLoader();
      if(ktx2)loader.setKTX2Loader(ktx2);
      try { return await loader.loadAsync(url,onProgress); }
      catch(error) {
        if(!ktx2)throw error;
        console.warn('Compressed glTF load failed; retrying original image fallbacks.',url,error);
        return await plainLoader().loadAsync(url,onProgress);
      }
    } finally {context.users--;disposeRetired(context);}
  }
  return {
    loadAsync,
    load(url,onLoad,onProgress,onError) { loadAsync(url,onProgress).then(onLoad,onError); },
  };
}
