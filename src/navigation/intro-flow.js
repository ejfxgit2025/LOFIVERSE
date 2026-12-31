// Owns the single-use entry flow independently of DOM presentation.
export function createIntroFlow({ video, source, navigate, fade, fullscreen,
  clickSound, onLeaving, onTrailer, onComplete, timeoutMs = 15000 }) {
  let state = 'landing';
  let exiting = false;
  let watchdog;
  let finishTask;
  let suspended = false;
  const unbind = () => {
    clearTimeout(watchdog);
    for (const event of ['ended', 'error', 'abort']) video.removeEventListener(event, finish);
    video.removeEventListener('playing', playing);
    video.removeEventListener('waiting', waiting);
  };
  const release = () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
  };
  function waiting() {
    clearTimeout(watchdog);
    if (!suspended && !exiting) watchdog = setTimeout(finish, timeoutMs);
  }
  function playing() {
    clearTimeout(watchdog);
    // A pending play() may resolve after an orientation/visibility change.
    if (suspended || exiting) video.pause();
  }
  function setSuspended(value) {
    if (suspended === value) return;
    suspended = value;
    if (state !== 'trailer' || exiting) return;
    if (suspended) {
      clearTimeout(watchdog);
      video.pause();
    } else {
      // Keep currentTime and source intact; re-arm failure handling only when active.
      waiting();
      try { Promise.resolve(video.play()).catch(() => { if (!suspended) finish(); }); }
      catch { finish(); }
    }
  }
  function finish() {
    if (state !== 'trailer' || exiting) return finishTask;
    exiting = true;
    unbind();
    video.pause();
    finishTask = (async () => {
      await fade.out();
      release();
      navigate('main-menu');
      state = 'main-menu';
      onComplete?.();
      await fade.in();
    })();
    return finishTask;
  }
  function start() {
    if (state !== 'landing' || suspended) return false;
    state = 'transition'; // Lock synchronously, before any browser promises.
    onLeaving?.();
    fullscreen();
    clickSound();
    if (!source) {
      (async () => {
        await fade.out();
        navigate('main-menu');
        state = 'main-menu';
        onComplete?.();
        await fade.in();
      })();
      return true;
    }
    // play() stays in the activation call stack for mobile audio/autoplay policy.
    video.src = source;
    video.muted = false;
    video.volume = 1;
    state = 'trailer';
    for (const event of ['ended', 'error', 'abort']) video.addEventListener(event, finish);
    video.addEventListener('playing', playing);
    video.addEventListener('waiting', waiting);
    waiting();
    // Fade away the landing, then reveal the already-starting video.
    const reveal = fade.out().then(() => {
      if (exiting) return;
      navigate('trailer');
      onTrailer?.();
      return fade.in();
    });
    try {
      Promise.resolve(video.play()).catch(() => { if (!suspended && !exiting) reveal.then(finish); });
    } catch { reveal.then(finish); }
    return true;
  }
  return { start, skip: finish, setSuspended,
    snapshot: () => ({ state, exiting, suspended, hasTrailer: Boolean(source) }) };
}
