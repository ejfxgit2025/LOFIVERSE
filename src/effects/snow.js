export function mountSnow(canvas) {
  const context = canvas.getContext('2d', { alpha: true });
  if (!context) return { stop() {}, setPaused() {} };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let width = 0, height = 0, flakes = [], frame = 0, last = 0, stopped = false, paused = false;
  function resize() {
    const bounds = canvas.getBoundingClientRect();
    width = bounds.width; height = bounds.height;
    const dpr = Math.min(devicePixelRatio || 1, 1.5);
    canvas.width = width * dpr; canvas.height = height * dpr;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.min(105, Math.max(28, Math.floor(width * height / 15000)));
    flakes = Array.from({ length: count }, () => ({
      x: Math.random() * width, y: Math.random() * height,
      r: .65 + Math.random() ** 3 * 3.2, speed: 17 + Math.random() * 38,
      alpha: .13 + Math.random() * .35, phase: Math.random() * Math.PI * 2,
    }));
  }
  function draw(time) {
    frame = 0;
    if (stopped || paused || document.hidden || reduced.matches) return;
    const dt = Math.min((time - (last || time)) / 1000, .05);
    last = time;
    context.clearRect(0, 0, width, height);
    for (const f of flakes) {
      f.y += f.speed * dt;
      f.x += (5 + Math.sin(time / 3000 + f.phase) * 5) * dt;
      if (f.y > height + 4) { f.y = -4; f.x = Math.random() * width; }
      if (f.x > width + 4) f.x = -4;
      context.fillStyle = `rgba(222,246,255,${f.alpha})`;
      context.beginPath(); context.arc(f.x, f.y, f.r, 0, Math.PI * 2); context.fill();
    }
    frame = requestAnimationFrame(draw);
  }
  function resume() {
    cancelAnimationFrame(frame); last = 0;
    context.clearRect(0, 0, width, height);
    if (!stopped && !paused && !document.hidden && !reduced.matches) frame = requestAnimationFrame(draw);
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  document.addEventListener('visibilitychange', resume);
  reduced.addEventListener('change', resume);
  resize(); resume();
  return {
    setPaused(value) { paused = value; resume(); },
    stop() {
      stopped = true; cancelAnimationFrame(frame); observer.disconnect();
      document.removeEventListener('visibilitychange', resume);
      reduced.removeEventListener('change', resume);
      context.clearRect(0, 0, width, height);
    },
  };
}
