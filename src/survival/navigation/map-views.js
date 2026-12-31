// Phase 04.2K map views: the always-visible circular Mini Map and the
// interactive Full World Map overlay. Both draw from the single static layer
// cache in map-data.js, so nothing here rebuilds terrain, roads or buildings.
// Canvas 2D only; no Three.js, no second 3D scene, no extra GLB requests.
import {
  MAP_PALETTE, MAP_EXTENT, MAP_REGIONS, MAP_LANDMARKS, MAP_FISHING, MAP_RESERVED,
  worldToMap, mapToWorld, formatDistance, bearingDegrees, compassLabel, headingFromCamera,
  waypointInfo, cachedStaticLayer, drawPlayerIndicator, drawWaypointMarker, drawMarkerShape,
  layoutLabels, drawLabels, markerVisibleTier, MARKER_CATEGORIES, MAP_ZOOM_LEVELS,
  MAP_DATA_SUMMARY, mapArtImage, MAP_POND, MAP_CHECKPOINT, MAP_VILLAGE, MAP_CRASH_SITES,
  readVehicleMarkers, readFrostStations, readHoopsCourts,
} from './map-data.js';

import {drawInfectionOverlay,drawEncounterMarkers} from './infection-map.js';
import {createEnemyMarkerRedraw} from './enemy-marker-redraw.js';

const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
// Movement target is ~30 FPS (33 ms). When nothing has changed the loop drops to
// a rare idle tick, so a stationary player costs almost nothing.
const MINI_MOVE_MS=33;
const MINI_IDLE_MS=250;
// Metres visible across the circular Mini Map (a tight tactical neighbourhood).
export const MINI_SPAN_METRES=560;
export const MINI_MIN_PX=72;
export const MINI_MAX_PX=168;

// Waypoint state is shared by both views and lives here, not in the DOM.
export function createWaypointStore(onChange=()=>{}) {
  let point=null;
  return {
    get: () => point,
    set(x,z) {
      if(!Number.isFinite(x)||!Number.isFinite(z)) return null;
      point={ x:clamp(x,MAP_EXTENT.min,MAP_EXTENT.max), z:clamp(z,MAP_EXTENT.min,MAP_EXTENT.max) };
      onChange(point); return point;
    },
    clear() { if(!point) return; point=null; onChange(null); },
    info: from => point?waypointInfo(from,point):null,
  };
}

// ---------- Shared: markers for the visible area ----------
function visibleMarkers(scale,{ mini=false }={}) {
  const out=[];
  const push=(cat,label,x,z,priority,shape,extra=null)=>{
    if(!mini && !markerVisibleTier(cat,scale)) return;
    const def=MARKER_CATEGORIES[cat]||MARKER_CATEGORIES.region;
    out.push({ category:cat, label, x, z, priority, shape:shape||def.shape, color:def.color, ...(extra||{}) });
  };
  for(const region of MAP_REGIONS) push(region.category,region.name,region.x,region.z,10+MARKER_CATEGORIES[region.category].priority);
  for(const landmark of MAP_LANDMARKS) push(landmark.category,landmark.label,landmark.x,landmark.z,landmark.priority);
  for(const spot of MAP_FISHING) push('fishing',spot.label,spot.x,spot.z,6);
  // Pinewood Pond appears on the Mini Map like any other fishing landmark.
  push('fishing',MAP_POND.name,MAP_POND.x,MAP_POND.z,9);
  push('bunker',MAP_CHECKPOINT.name,MAP_CHECKPOINT.x,MAP_CHECKPOINT.z,11);
  push('town',MAP_VILLAGE.name,MAP_VILLAGE.x,MAP_VILLAGE.z,12);
  for(const c of MAP_CRASH_SITES) push('crash',c.name,c.x,c.z,14);
  // Live vehicles, read fresh: nearby ones appear on the Mini Map automatically
  // because the renderer culls anything outside the visible circle.
  for(const v of readVehicleMarkers()) {
    push('vehicle',v.label,v.x,v.z,v.priority,v.shape,{
      color:v.color, type:v.type, name:v.name, occupied:v.occupied, location:v.location,
    });
  }
  // FrostLaunch stations: live runtime entities; culling keeps only nearby ones
  // on the Mini Map, while the Full Map shows the complete station registry.
  for(const f of readFrostStations()) {
    push('frostlaunch',f.name,f.x,f.z,f.priority,f.shape,{
      color:f.color, stationId:f.stationId, status:f.status, cooldown:f.cooldown,
      name:f.name, kind:'landmark',
    });
  }
  // FrostHoops courts: live runtime entities, culled to the minimap circle.
  for(const c of readHoopsCourts()) {
    push('hoops',c.name,c.x,c.z,c.priority,c.shape,{
      color:c.color, courtId:c.courtId, difficulty:c.difficulty,
      name:c.name, kind:'landmark',
    });
  }
  return out;
}

// ---------- Mini Map ----------
export function createMiniMap({ canvas, getFocus, getHeading, waypoint, onOpen,
  onCleanup=()=>{},getEncounters=()=>null }) {
  const ctx=canvas.getContext('2d');
  let size=160, dpr=1, running=false, raf=0, lastDraw=0, lastFrame=0;
  let cachedLayer=null;
  const markerRedraw=createEnemyMarkerRedraw();
  let dirty=true;
  // Last drawn pose, so an unchanged frame can be skipped entirely.
  let lastPose=null;

  function resize() {
    const rect=canvas.getBoundingClientRect();
    // The button is square by CSS; use the smaller edge so the disc always
    // fills its frame symmetrically with no letterboxing.
    const cssSize=Math.max(MINI_MIN_PX,Math.min(MINI_MAX_PX,Math.round(Math.min(rect.width||160,rect.height||160))));
    const ratio=Math.min(globalThis.devicePixelRatio||1,2);
    // Prefer the dedicated mini texture (1024 px, tuned for this scale); the
    // shared layer is the fallback while artwork loads. Refresh even at an
    // unchanged size once the texture arrives, or first entry stays on the
    // dark fallback until the next real resize.
    const miniArt=mapArtImage('mini');
    const wantsArt=Boolean(miniArt);
    const hasArt=cachedLayer?.key==='art-mini';
    if(cssSize===size&&ratio===dpr&&canvas.width&&wantsArt===hasArt) return;
    size=cssSize; dpr=ratio;
    const backing=Math.round(cssSize*ratio);
    canvas.width=backing; canvas.height=backing;
    cachedLayer=miniArt
      ? { canvas:miniArt, width:miniArt.naturalWidth||1024, key:'art-mini' }
      : cachedStaticLayer(512,512);
    dirty=true;
  }

  function draw(time) {
    if(!running) return;
    const rect=canvas.getBoundingClientRect();
    if(!rect.width||!rect.height) { raf=requestAnimationFrame(draw); return; }
    if(rect.width!==size||canvas.width!==Math.round(size*dpr)) resize();
    const focus=getFocus();
    const heading=getHeading();
    const wp=waypoint.get();
    // Pose signature: position (sub-metre), heading (whole degree) and waypoint.
    const pose=`${Math.round(focus.x)}|${Math.round(focus.z)}|${Math.round(heading)}|${wp?Math.round(wp.x)+','+Math.round(wp.z):'-'}`;
    const moved=pose!==lastPose;
    const encounters=getEncounters();
    const markers=markerRedraw.check(encounters);
    if(markers.active||markers.removed)dirty=true;
    if(!moved&&!dirty&&time-lastDraw<MINI_IDLE_MS) { raf=requestAnimationFrame(draw); return; }
    // Expiry/death clears on the next frame, even inside the 30 Hz throttle.
    if(!markers.removed&&(moved||dirty)&&time-lastDraw<MINI_MOVE_MS) { raf=requestAnimationFrame(draw); return; }
    lastDraw=time; lastPose=pose; dirty=false;
    // Work in backing-store pixels so the disc is crisp at any DPR.
    drawMini(ctx,{ size:Math.round(size*dpr), focus, heading, waypoint:wp, layer:cachedLayer, time,encounters });
    markerRedraw.painted(encounters);
    raf=requestAnimationFrame(draw);
  }

  function start() {
    if(running) return;
    running=true; dirty=true; lastDraw=0;
    canvas.hidden=false;
    raf=requestAnimationFrame(draw);
  }
  function stop() {
    running=false;
    if(raf) cancelAnimationFrame(raf);
    raf=0;
  }
  function invalidate() { dirty=true; }

  const removeListeners=[];
  const addListen=(target,type,handler,opts)=>{ target.addEventListener(type,handler,opts); removeListeners.push(()=>target.removeEventListener(type,handler,opts)); };
  const activate=event=>{
    event.preventDefault(); event.stopPropagation();
    onOpen&&onOpen();
  };
  addListen(canvas,'click',activate);
  addListen(canvas,'keydown',event=>{
    if(event.key==='Enter'||event.key===' '){ event.preventDefault(); onOpen&&onOpen(); }
  });
  let lastFrameSize=0;
  const observer=typeof ResizeObserver!=='undefined'?new ResizeObserver(()=>{ const r=canvas.getBoundingClientRect(); if(Math.abs(r.width-lastFrameSize)>1){ lastFrameSize=r.width; resize(); dirty=true; } }):null;
  observer?.observe(canvas);

  return {
    start, stop, invalidate, resize,
    snapshot:()=>({ running, size, dpr, minIntervalMs:MINI_MOVE_MS, layerKey:cachedLayer?.key||null,
      focus:getFocus(), heading:getHeading(), waypoint:waypoint.get(),
      cadenceMs:{move:MINI_MOVE_MS,idle:MINI_IDLE_MS} }),
    dispose() {
      stop(); observer?.disconnect();
      for(const remove of removeListeners) remove();
      onCleanup();
    },
  };
}

function drawMini(ctx,{ size, focus, heading, waypoint, layer,encounters }) {
  const P=MAP_PALETTE;
  // Client pixels are the canvas' own pixels here: the caller sets the backing
  // store size, so everything below is in one uniform coordinate space.
  const px=size;
  const cx=px/2, cy=px/2;
  const ringW=Math.max(1.6,px*0.016);
  const radius=px/2-ringW;              // map fills the frame symmetrically
  const scale=px/160;

  ctx.setTransform(1,0,0,1,0,0);
  ctx.clearRect(0,0,px,px);

  // --- clipped map content ---
  ctx.save();
  ctx.beginPath(); ctx.arc(cx,cy,radius,0,Math.PI*2); ctx.clip();
  ctx.fillStyle=P.terrainDeep; ctx.fillRect(0,0,px,px);

  // Metres visible across the circle: a tight tactical neighbourhood.
  const spanMetres=MINI_SPAN_METRES;
  const pxPerMetre=px/spanMetres;
  if(layer) {
    const layerPx=layer.width;
    const { u, v } = worldToMap(focus.x,focus.z);
    const spanU=(spanMetres/MAP_EXTENT.size)*layerPx;
    const sx=Math.max(0,Math.min(layerPx-spanU,u*layerPx-spanU/2));
    const sy=Math.max(0,Math.min(layerPx-spanU,v*layerPx-spanU/2));
    ctx.imageSmoothingEnabled=true;
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(layer.canvas,sx,sy,spanU,spanU,0,0,px,px);
  }

  // Markers share the same world -> mini transform as the layer above.
  const toLocal=(wx,wz)=>{
    const p=worldToMap(wx,wz);
    return { x:(p.u-worldToMap(focus.x,focus.z).u)*MAP_EXTENT.size*pxPerMetre+cx,
             y:(p.v-worldToMap(focus.x,focus.z).v)*MAP_EXTENT.size*pxPerMetre+cy };
  };
  drawInfectionOverlay(ctx,toLocal,pxPerMetre,encounters);
  for(const marker of visibleMarkers(scale,{ mini:true })) {
    const p=toLocal(marker.x,marker.z);
    if(p.x<-14||p.y<-14||p.x>px+14||p.y>px+14) continue;
    // Vehicle silhouettes are drawn a touch larger so each model reads on a
    // phone. Mini Map markers stay unlabeled to avoid clutter.
    const mSize=marker.category==='vehicle'
      ? Math.max(5.6,5.1*scale)
      : marker.category==='frostlaunch'
        ? Math.max(5.4,4.9*scale)
        : Math.max(3.6,3.4*scale);
    drawMarkerShape(ctx,marker.shape,p.x,p.y,mSize,marker.color,{ occupied:marker.occupied });
  }

  // Waypoint: in view when near, otherwise an amber edge arrow that points at it.
  let wpArrow=null;
  if(waypoint) {
    const w=toLocal(waypoint.x,waypoint.z);
    const dx=w.x-cx, dy=w.y-cy, dist=Math.hypot(dx,dy);
    const inside=dist<=radius-9*scale;
    if(inside) drawWaypointMarker(ctx,w.x,w.y,Math.max(4.6,4.8*scale));
    else wpArrow={ angle:Math.atan2(dy,dx) };
  }

  // Player arrow, always exactly centred on the map origin.
  drawPlayerIndicator(ctx,cx,cy,heading,Math.max(7,6.6*scale));
  // At tactical scale a detected enemy can be underneath LOFI's arrow.
  drawEncounterMarkers(ctx,toLocal,encounters,{mini:true});
  ctx.restore();

  // --- metallic frame ring (thin, two-tone) ---
  ctx.beginPath(); ctx.arc(cx,cy,radius+ringW/2,0,Math.PI*2);
  ctx.strokeStyle=P.frame; ctx.lineWidth=ringW+1.4; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx,cy,radius+ringW*0.15,0,Math.PI*2);
  ctx.strokeStyle=P.frameEdge; ctx.lineWidth=Math.max(1,ringW*.7); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx,cy,radius-ringW*0.6,0,Math.PI*2);
  ctx.strokeStyle='rgba(95,215,232,0.34)'; ctx.lineWidth=1; ctx.stroke();

  // --- outer waypoint arrow ---
  if(wpArrow) {
    const r=radius-4*scale;
    const ax=cx+Math.cos(wpArrow.angle)*r, ay=cy+Math.sin(wpArrow.angle)*r;
    ctx.save();
    ctx.translate(ax,ay); ctx.rotate(wpArrow.angle);
    ctx.beginPath();
    ctx.moveTo(6*scale,0); ctx.lineTo(-3.5*scale,3.4*scale); ctx.lineTo(-3.5*scale,-3.4*scale);
    ctx.closePath();
    ctx.fillStyle=P.waypoint; ctx.strokeStyle=P.landmarkDark; ctx.lineWidth=1; ctx.fill(); ctx.stroke();
    ctx.restore();
  }

  // --- compass ring: N/E/S/W ticks, N emphasised (map stays north-up) ---
  ctx.textAlign='center'; ctx.textBaseline='middle';
  const tickR=radius-ringW*0.5;
  for(let i=0;i<4;i++) {
    const a=i*Math.PI/2-Math.PI/2;
    const major=i===0;
    const x1=cx+Math.cos(a)*(tickR-(major?0:0)), y1=cy+Math.sin(a)*tickR;
    const len=major?5*scale:3*scale;
    ctx.beginPath();
    ctx.moveTo(x1,y1);
    ctx.lineTo(cx+Math.cos(a)*(tickR-len),cy+Math.sin(a)*(tickR-len));
    ctx.strokeStyle=major?P.regionText:'rgba(180,205,216,0.65)';
    ctx.lineWidth=major?1.8:1;
    ctx.stroke();
  }
  const nR=radius-8.5*scale;
  ctx.beginPath();
  ctx.moveTo(cx,cy-nR-4.6*scale); ctx.lineTo(cx+3.1*scale,cy-nR+.6*scale); ctx.lineTo(cx-3.1*scale,cy-nR+.6*scale);
  ctx.closePath(); ctx.fillStyle=P.regionText; ctx.fill();
  ctx.font=`700 ${Math.round(7.4*scale)}px 'Segoe UI', Arial, sans-serif`;
  ctx.fillStyle=P.regionText; ctx.fillText('N',cx,cy-nR+6.2*scale);
  for(const [label,a] of [['E',0],['S',Math.PI/2],['W',-Math.PI/2]]) {
    ctx.fillStyle='rgba(190,214,224,0.72)';
    ctx.fillText(label,cx+Math.cos(a)*(radius-ringW-3.4*scale),cy+Math.sin(a)*(radius-ringW-3.4*scale));
  }

  // --- scale bar inside the lower part of the disc ---
  const barMetres=miniBarMetres(pxPerMetre);
  const barPx=barMetres*pxPerMetre;
  const bx=cx-barPx/2, by=cy+radius-7.5*scale;
  ctx.strokeStyle='rgba(10,20,26,0.85)'; ctx.lineWidth=3;
  ctx.beginPath(); ctx.moveTo(bx,by); ctx.lineTo(bx+barPx,by); ctx.stroke();
  ctx.strokeStyle='rgba(226,240,246,0.92)'; ctx.lineWidth=1.3;
  ctx.beginPath(); ctx.moveTo(bx,by); ctx.lineTo(bx+barPx,by); ctx.stroke();
  for(const x of [bx,bx+barPx]) { ctx.beginPath(); ctx.moveTo(x,by-2.4*scale); ctx.lineTo(x,by+2.4*scale); ctx.stroke(); }
  ctx.font=`600 ${Math.round(6.8*scale)}px 'Segoe UI', Arial, sans-serif`;
  ctx.textAlign='center'; ctx.textBaseline='bottom';
  ctx.fillStyle='rgba(226,240,246,0.92)';
  ctx.fillText(barMetres>=1000?`${barMetres/1000} km`:`${barMetres} m`,cx,by-3*scale);
}

// A round metre length close to a third of the mini map, for the scale bar.
function miniBarMetres(pxPerMetre) {
  const target=MINI_SPAN_METRES*0.32;
  const nice=[25,50,100,200,250,500,1000,2000];
  let best=nice[0];
  for(const v of nice) if(Math.abs(v-target)<Math.abs(best-target)) best=v;
  return best;
}

// Distance readout text shared by both HUD elements.
export function waypointReadout(from,waypoint) {
  const info=waypointInfo(from,waypoint);
  if(!info) return 'NO WAYPOINT';
  return `${info.text} · ${info.compass} ${Math.round(info.bearing)}°`;
}
