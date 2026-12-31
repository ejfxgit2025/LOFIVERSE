// Lightweight route owner: no Three.js, asset requests or save writes on import.
export function createSurvivalFlow({ loadScene, showScreen, getProfile, setLobbyPaused,
  isBlocked = () => false, onState = () => {}, onSceneStatus = () => {}, startupTimeoutMs=120000 }) {
  // The loading veil lives in the Survival markup; hide it once a real frame has
  // rendered so the world and its HUD appear together.
  const loadingEl = () => (typeof document === 'undefined' ? null : document.querySelector('#survival-loading'));
  const setLoading = (visible, text) => {
    const el = loadingEl();
    if (!el) return;
    const label = el.querySelector('#survival-loading-text');
    if (text && label) label.textContent = text;
    if (visible) { el.classList.remove('is-done'); el.style.display = ''; }
    else el.classList.add('is-done');
  };
  const progress = state => {
    const el=loadingEl();
    if(!el)return;
    const bar=el.querySelector('progress');
    if(bar)bar.value=state.progress||0;
    const count=el.querySelector('#survival-loading-count');
    if(count)count.textContent=`${state.done||0} / ${state.total||0} resources ready`;
    const label=el.querySelector('#survival-loading-text');
    if(label)label.textContent=state.label||'Preparing the frozen world…';
  };
  let phase = 'idle', visit = 0, instance = null, controller, error = null;
  const api = {
    async enter() {
      if (phase !== 'idle' || isBlocked()) return;
      const ticket = ++visit;
      controller = new AbortController();
      const signal = controller.signal;
      phase = 'loading'; error = null;
      setLoading(true, 'Preparing the frozen world…');
      progress({progress:0,label:'Preparing the frozen world…'});
      const retry=loadingEl()?.querySelector('#survival-loading-retry');
      if(retry)retry.hidden=true;
      // Give the renderer a measurable viewport while the opaque veil owns it.
      // Hidden Base-era startup previously resized/rendered a zero-size canvas.
      setLobbyPaused(true);showScreen('survival');
      onState(phase);
      let timer;
      const deadline=new Promise((resolve,reject)=>{
        timer=setTimeout(()=>reject(new Error('Spawn loading timed out. Check your connection and retry.')),startupTimeoutMs);
        signal.addEventListener('abort',()=>reject(new Error('Survival entry cancelled')),{once:true});
      });
      const wait=promise=>Promise.race([promise,deadline]);
      try {
        const module = await wait(loadScene());
        if (signal.aborted) return;
        const pendingScene=Promise.resolve(module.mountSurvivalScene({ profile:getProfile(), signal,
          isBlocked, onStatus:status => { if (ticket === visit) onSceneStatus(status); } }));
        // Own late mounts even if a timeout/exit wins the race.
        pendingScene.then(scene=>{if(signal.aborted)scene?.dispose();},()=>{});
        const scene = await wait(pendingScene);
        if (ticket !== visit || signal.aborted) return;
        instance = scene;
        instance.setPaused(isBlocked());
        // Wait for one genuinely rendered frame (or a short timeout) before the
        // Base is swapped out, so the world and its HUD appear together.
        if (typeof scene.whenReady === 'function') {
          await wait(scene.whenReady({onProgress:state=>{if(ticket===visit)progress(state);}}));
          if(ticket!==visit||signal.aborted)return;
        } else if (typeof scene.whenFirstFrame === 'function') {
          await scene.whenFirstFrame(900);
          if (ticket !== visit || signal.aborted) { scene.dispose(); return; }
        }
        // The visible viewport remains veiled until a fully ready frame exists.
        // The veil fades on the first drawn frame, not a timer. Fall back to an
        // immediate hide where requestAnimationFrame does not exist (tests, SSR).
        const raf = typeof requestAnimationFrame === 'function'
          ? requestAnimationFrame : (fn => { fn(); });
        raf(() => {if(ticket===visit&&!signal.aborted)setLoading(false);});
        onState('ready');
        phase = 'ready';
      } catch (problem) {
        if (ticket !== visit || signal.aborted) return;
        error = problem.message; phase = 'error';
        instance?.dispose();instance=null;controller.abort();
        setLoading(true, `Could not prepare the spawn area: ${error}`);
        const retry=loadingEl()?.querySelector('#survival-loading-retry');
        if(retry)retry.hidden=false;
        onState(phase);
      } finally {clearTimeout(timer);}
    },
    leave() {
      if (phase === 'idle') return;
      ++visit; controller?.abort(); instance?.dispose(); instance = null;
      phase = 'idle'; error = null;
      setLoading(true);
      showScreen('survivor-base'); setLobbyPaused(isBlocked()); onState(phase);
    },
    retry() {
      if(phase!=='error')return;
      api.leave();return api.enter();
    },
    setPaused(value) { instance?.setPaused(value); },
    snapshot: () => ({ phase, error, scene:instance?.snapshot() || null }),
  };
  const retry=loadingEl()?.querySelector('#survival-loading-retry');
  if(retry)retry.onclick=()=>{void api.retry();};
  return api;
}
