import { loadThreeFoundation } from '../engine/foundation.js';
import { readHeaderProfile } from '../ui/lobby-header.js';
import { survivalAssets } from './asset-cache.js';
import { setAssetRenderer, releaseAssetRenderer } from './gltf-loader.js';
import { deviceTextureBudget, MiB } from './asset-memory.js';
import { createRenderAdaptive } from './scene-perf.js';
import { createMobileFramePacer } from './mobile-performance.js';
import { preferences, subscribeSettings, renderPixelRatio } from '../settings.js';
import { createWorldRuntime } from './world/runtime.js';

export async function mountSurvivalScene({ profile, signal, isBlocked = () => false,
  onStatus = () => {}, container = document.querySelector('#survival-viewport'),
  mobile = document.documentElement.dataset.deviceFamily === 'mobile-tablet',
  loadThree = loadThreeFoundation, createRenderer, createWorld = createWorldRuntime, textureBudgetMiB } = {}) {
  const THREE = await loadThree();
  if (signal?.aborted) throw new Error('Survival entry cancelled');
  const player = readHeaderProfile(profile);
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0x93c6e8);
  scene.fog=new THREE.Fog(0xa8cfe8,160,560);
  const playerAnchor = new THREE.Group(); playerAnchor.name = 'survival-player-anchor';
  scene.add(playerAnchor, new THREE.HemisphereLight(0xd8eeff,0x3c5b7e,1.55));
  const sun = new THREE.DirectionalLight(0xfff0d8,2.2); sun.position.set(-120,170,95); scene.add(sun);
  const fill = new THREE.DirectionalLight(0x9ed9ff,.55); fill.position.set(120,90,-140); scene.add(fill);
  // A 0.2 m near plane clipped anything the boom passed within 20 cm of, which
  // made assets appear to turn transparent as LOFI walked up to them. 0.05 m is
  // still far enough to avoid depth precision loss at 900 m (ratio 18000:1).
  const camera = new THREE.PerspectiveCamera(55,1,.05,900);
  const renderer = createRenderer ? createRenderer() : new THREE.WebGLRenderer({
    antialias:!mobile, alpha:false, powerPreference:mobile ? 'low-power' : 'default',
  });
  setAssetRenderer(renderer);
  survivalAssets.configure({budgetBytes:textureBudgetMiB===undefined?deviceTextureBudget({mobile}):textureBudgetMiB*MiB});
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  const canvas = renderer.domElement;
  canvas.className = 'survival-canvas'; canvas.setAttribute('aria-label','Snow terrain development camera');
  container.append(canvas);
  let disposed=false,paused=isBlocked(),contextLost=false,renders=0,frame=0,lastTime=0;
  // Resolution and presentation pacing belong to explicit preferences on all devices.
  const initial=preferences.get();
  const renderAdaptive=createRenderAdaptive({mobile,scale:initial.renderScale,fps:initial.fps});
  const mobilePacer=mobile?createMobileFramePacer():null;
  let presentation=initial;
  const unsubscribeSettings=subscribeSettings(value=>{
    const changed=value.renderScale!==presentation.renderScale||value.fps!==presentation.fps||value.mobileDensity!==presentation.mobileDensity;
    presentation=value;
    if(mobile){world?.setPerfVisible?.(value.mobilePerf);if(!changed)return;mobilePacer.reset();}
    renderAdaptive.set(value.renderScale);renderAdaptive.setFps(value.fps);lastPresent=0;resize();
  });
  let lastPresent=0;
  // Resolves once the renderer has presented a frame, so the caller can keep
  // Survivor Base visible until there is genuinely something to show.
  let firstFrameDone=false;
  const firstFrameWaiters=[];
  const markFirstFrame=()=>{
    if(firstFrameDone) return;
    firstFrameDone=true;
    for(const resolve of firstFrameWaiters.splice(0)) resolve();
  };
  let world;
  function render() {
    if (disposed || paused || contextLost) return;
    // The opaque loading veil owns the screen. Avoid drawing the temporary
    // orbit/fleet scene while cooperative construction and uploads are pending.
    if(mobile){
      // Once revealed, readiness is monotonic. Do not census the entire world
      // (scenery, navigation, textures and streaming) on every presented frame.
      const startup=!firstFrameDone?world?.startupSnapshot?.():null;
      if(startup&&!startup.ready)return;
      renderer.render(scene,camera);renders++;
      if(!firstFrameDone&&(startup?startup.ready&&world.cameraMode==='third-person':(world?.snapshot?.().chunks?.loaded||0)>0))markFirstFrame();
      return;
    }
    if(world?.startupSnapshot && !world.startupSnapshot().ready)return;
    renderer.render(scene,camera); renders++;
    // Count it as the first real frame only when world geometry is present.
    const loaded=world?.snapshot?.().chunks?.loaded||0;
    if (loaded>0 && (!world.startupSnapshot ||
      (world.startupSnapshot().ready && world.cameraMode==='third-person'))) markFirstFrame();
  }
  function wake() {
    if (!disposed && !paused && !contextLost && !frame) frame=requestAnimationFrame(tick);
  }
  function tick(time) {
    frame=0;
    if (disposed || paused || contextLost) return;
    const ms=lastTime ? time-lastTime : 0;
    const perfAction=renderAdaptive.sample(ms);
    if (perfAction==='scale-down'||perfAction==='scale-up'||perfAction==='pacing-on'||perfAction==='pacing-off') resize();
    // 30 FPS pacing: skip the expensive update+render until the next present
    // slot while keeping the requestAnimationFrame loop alive.
    if (mobile ? !mobilePacer.due(time,presentation.fps) : lastPresent && time-lastPresent<(renderAdaptive.pacing?31:15.5)) { frame=requestAnimationFrame(tick); return; }
    lastPresent=time;
    const dt=lastTime ? Math.min((time-lastTime)/1000,.05) : 0; lastTime=time;
    const again=world.update(dt,time); render();
    if (again) wake(); else { lastTime=0; lastPresent=0; mobilePacer?.reset(); }
  }
  function resize() {
    if (disposed) return;
    const { width,height } = container.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setPixelRatio(mobile?renderPixelRatio(globalThis.devicePixelRatio,renderAdaptive.scale,{mobile:true,densityCap:presentation.mobileDensity}):renderPixelRatio(globalThis.devicePixelRatio,renderAdaptive.scale));
    renderer.setSize(width,height,false);
    camera.aspect=width/height; camera.updateProjectionMatrix(); render(); wake();
  }
  function suspend() { cancelAnimationFrame(frame); frame=0; lastTime=0; lastPresent=0; mobilePacer?.reset(); }
  function lost(event) {
    event.preventDefault(); contextLost=true; suspend(); world?.setPaused(true); onStatus('context-lost');
  }
  function restored() { contextLost=false; world?.setPaused(paused); resize(); onStatus('ready'); }
  canvas.addEventListener('webglcontextlost',lost);
  canvas.addEventListener('webglcontextrestored',restored);
  const observer=new ResizeObserver(resize);
  function dispose() {
    if (disposed) return;
    disposed=true; unsubscribeSettings(); signal?.removeEventListener('abort',dispose); suspend(); observer.disconnect(); world?.map?.setVisible(false); world?.dispose();
    survivalAssets.clear();
    canvas.removeEventListener('webglcontextlost',lost);
    canvas.removeEventListener('webglcontextrestored',restored);
    releaseAssetRenderer(renderer);
    scene.clear(); renderer.dispose(); renderer.forceContextLoss?.(); canvas.remove();
  }
  try {
    world=createWorld({ THREE,scene,camera,renderer,canvas,assets:survivalAssets,mobile,wake,
      onQuality:()=>{ resize(); } });
    if(mobile)world.setPerfVisible?.(presentation.mobilePerf);
    if (world.spawn) playerAnchor.position.copy(world.spawn);
    world.setPaused(paused); observer.observe(container); resize();
    signal?.addEventListener('abort',dispose,{once:true});
    if(signal?.aborted)dispose();
    // The mini map appears only while Survival actually owns the screen.
    world.map?.setVisible(true);
  } catch (error) { dispose(); throw error; }
  return {
    scene,camera,playerAnchor,assets:survivalAssets,render,
    // Resource completion, not a timer or a nonempty renderer, owns reveal.
    async whenReady({timeoutMs=120000,onProgress=()=>{}}={}) {
      const started=performance.now();
      while(true){
        if(disposed||signal?.aborted)throw new Error('Survival entry cancelled');
        const state=world.startupSnapshot?.()||{ready:firstFrameDone,progress:firstFrameDone?1:0};
        onProgress(state);
        if(state.error)throw new Error(state.error);
        if(state.ready&&firstFrameDone)return true;
        if(performance.now()-started>=timeoutMs)throw new Error('Spawn loading timed out. Check your connection and retry.');
        wake();await new Promise(resolve=>setTimeout(resolve,100));
      }
    },
    // Await one presented frame; resolves immediately if it already happened.
    whenFirstFrame(timeoutMs=800) {
      if(firstFrameDone) return Promise.resolve(true);
      return new Promise(resolve=>{
        const timer=setTimeout(()=>resolve(false),timeoutMs);
        firstFrameWaiters.push(()=>{ clearTimeout(timer); resolve(true); });
      });
    },
    get firstFramePresented() { return firstFrameDone; },
    get frameStats() { return { renders, firstFrame:firstFrameDone }; },
    // Navigation visibility follows the actual page, not a manual toggle.
    setNavigationVisible(value) { world.map?.setVisible(value); },
    setPaused(value) {
      if (paused!==value) { paused=value; world.setPaused(value || contextLost); if (paused) suspend(); else resize(); }
    },
    snapshot:()=>({ initialized:!disposed,paused,contextLost,renders,camera:'development-orbit',player,
      assets:survivalAssets.snapshot(),worldLoaded:true,world:world.snapshot(),canvasSize:[canvas.width,canvas.height],
      renderAdaptive:renderAdaptive.snapshot(),
      geometries:renderer.info.memory.geometries,textures:renderer.info.memory.textures,
      drawCalls:renderer.info.render?.calls || 0,triangles:renderer.info.render?.triangles || 0 }),
    // QA seam obeys the same 80–100% preference boundaries.
    setRenderScale(value) { renderAdaptive.set(value); resize(); return renderAdaptive.scale; },
    dispose,
  };
}
