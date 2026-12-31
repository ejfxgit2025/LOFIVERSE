// Phase 04.2K.1 Full World Map view: view transform, screen-space overlays and
// pointer interaction. Shares the cartography and static layer cache with the
// Mini Map; this module owns only view state and interaction.
import {
  MAP_PALETTE, MAP_EXTENT, MAP_REGIONS, MAP_LANDMARKS, MAP_FISHING, MAP_RESERVED,
  drawPlayerIndicator, drawWaypointMarker, drawMarkerShape, layoutLabels, drawLabels,
  markerVisibleTier, MARKER_CATEGORIES, cachedStaticLayer, WORLD_FIT_MARGIN,
  ALL_FILTER_IDS, matchesFilter, MAP_POND, MAP_CHECKPOINT, MAP_VILLAGE, MAP_CRASH_SITES,
  readVehicleMarkers, readFrostStations, readHoopsCourts,
} from './map-data.js';
import { vehicleIconSpec } from './vehicle-icons.js';
import {drawInfectionOverlay,drawEncounterMarkers,drawMapScan} from './infection-map.js';
import {createEnemyMarkerRedraw} from './enemy-marker-redraw.js';

const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const MIN_ZOOM=1, MAX_ZOOM=7;
// Pulse clock for scan dots: wall time, so the pulse animates between frames.
const scanTime=()=> (globalThis.performance?.now?.() ?? 0);

// Markers are derived once from the shared cartography (no per-frame rebuild).
export function buildMapMarkers() {
  const out=[];
  for(const r of MAP_REGIONS) out.push({ id:`region-${r.id}`, kind:'region', category:r.category,
    label:r.name, sub:r.purpose, infectionId:r.id, x:r.x, z:r.z, priority:30+MARKER_CATEGORIES[r.category].priority });
  for(const l of MAP_LANDMARKS) out.push({ id:l.id, kind:'landmark', category:l.category,
    label:l.label, sub:null, x:l.x, z:l.z, priority:l.priority });
  // Two aircraft crash sites: searchable, selectable, waypoint-capable.
  for(const c of MAP_CRASH_SITES) out.push({ id:c.id, kind:'landmark', category:'crash',
    label:c.name, sub:'Aircraft wreck', x:c.x, z:c.z, priority:14 });
  // Frostwood Village: a searchable, selectable settlement landmark.
  out.push({ id:'frostwood-village', kind:'landmark', category:'town',
    label:MAP_VILLAGE.name, sub:'Abandoned village',
    x:MAP_VILLAGE.x, z:MAP_VILLAGE.z, priority:13 });
  // Dead Zone Checkpoint: a searchable, selectable landmark.
  out.push({ id:'dead-zone-checkpoint', kind:'landmark', category:'bunker',
    label:MAP_CHECKPOINT.name, sub:'Abandoned checkpoint',
    x:MAP_CHECKPOINT.x, z:MAP_CHECKPOINT.z, priority:12 });
  // Pinewood Pond: searchable, selectable, waypoint-capable like any landmark.
  out.push({ id:'pinewood-pond', kind:'landmark', category:'fishing',
    label:MAP_POND.name, sub:'Freshwater pond', x:MAP_POND.x, z:MAP_POND.z, priority:9 });
  for(const f of MAP_FISHING) out.push({ id:f.id, kind:'fishing', category:'fishing',
    label:f.label, sub:f.kind==='dock'?'Dock':f.kind==='spot'?'Shore spot':'Cabin',
    x:f.x, z:f.z, priority:7 });
  return out;
}

export function createFullMapView({ canvas, getFocus, getHeading, waypoint, onSelect=()=>{},getEncounters=()=>null }) {
  const ctx=canvas.getContext('2d');
  const markerRedraw=createEnemyMarkerRedraw();
  let cssW=0, cssH=0, dpr=1, layer=null;
  let zoom=1, panX=MAP_EXTENT.centre, panY=MAP_EXTENT.centre;
  let dragging=false, lastPointer=null, pointerMoved=0, pointerDownAt=0;
  let pinchDist=0, pinchCenter=null;
  const pointers=new Map();
  let dirty=true, selected=null, searchTerm='';
  let disposeObserver=()=>{};
  let activeFilters=new Set(ALL_FILTER_IDS);
  let vehicleFilter='all';
  let MARKERS=buildMapMarkers();
  // Vehicles are live: their markers are read fresh each render so a driven and
  // re-parked Defender shows at its real position. Static landmarks stay cached.
  const staticMarkers=()=>MARKERS;
  function allMarkersNow() {
    const base=staticMarkers().map(m=>({...m,kind:'landmark'}));
    const vehicles=readVehicleMarkers();
    const stations=readFrostStations();
    const courts=readHoopsCourts();
    if(!vehicles.length&&!stations.length&&!courts.length) return base;
    // The currently occupied vehicle is included with `occupied: true` so the
    // renderer can outline it in cyan beneath the player direction arrow.
    // FrostLaunch stations and FrostHoops courts are live entities too, sourced
    // from the same seam.
    return [...base,
      ...stations.map(f=>({...f,kind:'landmark'})),
      ...courts.map(c=>({...c,kind:'landmark'})),
      ...vehicles.map(v=>({...v,kind:'landmark'}))];
  }

  function canvasSize() {
    const rect=canvas.getBoundingClientRect();
    return { w:Math.max(160,rect.width), h:Math.max(140,rect.height) };
  }
  function resize() {
    const { w,h }=canvasSize();
    const ratio=Math.min(globalThis.devicePixelRatio||1,2);
    if(w===cssW&&h===cssH&&ratio===dpr) return false;
    cssW=w; cssH=h; dpr=ratio;
    canvas.width=Math.round(w*ratio); canvas.height=Math.round(h*ratio);
    // One square cached layer at the largest display dimension.
    layer=cachedStaticLayer(Math.max(w,h));
    dirty=true;
    return true;
  }

  // Metres per CSS pixel at zoom 1: the whole 4000 m world fits inside the
  // SHORT viewport axis with a small margin, so no aspect ratio can crop or
  // distort it. World screen size = shortAxis * WORLD_FIT_MARGIN (< 1).
  const fitPpm=()=>Math.min(cssW,cssH)*WORLD_FIT_MARGIN/MAP_EXTENT.size;
  const ppmNow=()=>fitPpm()*zoom;
  const project=(x,z)=>{ const ppm=ppmNow();
    return { x:cssW/2+(x-panX)*ppm, y:cssH/2+(z-panY)*ppm }; };
  const unproject=(px,py)=>{ const ppm=ppmNow();
    return { x:panX+(px-cssW/2)/ppm, z:panY+(py-cssH/2)/ppm }; };

  function clampPan() {
    const halfVisible=(Math.min(cssW,cssH)/2)/ppmNow();
    const limit=Math.max(0,MAP_EXTENT.size/2-halfVisible+60);
    panX=clamp(panX,-limit,limit); panY=clamp(panY,-limit,limit);
  }
  function resetView() { zoom=MIN_ZOOM; panX=MAP_EXTENT.centre; panY=MAP_EXTENT.centre; dirty=true; }
  function centreOn(x,z,nextZoom=Math.max(zoom,2.4)) {
    zoom=clamp(nextZoom,MIN_ZOOM,MAX_ZOOM);
    panX=clamp(x,MAP_EXTENT.min,MAP_EXTENT.max);
    panY=clamp(z,MAP_EXTENT.min,MAP_EXTENT.max);
    clampPan(); dirty=true;
  }
  function setZoom(next,anchor) {
    const px=anchor?anchor.x:cssW/2, py=anchor?anchor.y:cssH/2;
    const before=unproject(px,py);
    zoom=clamp(next,MIN_ZOOM,MAX_ZOOM);
    const after=unproject(px,py);
    panX+=before.x-after.x; panY+=before.z-after.z;
    clampPan(); dirty=true;
  }

  function filteredMarkers() {
    return allMarkersNow().filter(m=>matchesFilter(m.category,activeFilters)
      &&(m.category!=='vehicle'||vehicleFilter==='all'||m.type===vehicleFilter));
  }
  function searchMatches() {
    const q=searchTerm.trim().toLowerCase();
    if(!q) return [];
    return filteredMarkers()
      .filter(m=>(m.label||'').toLowerCase().includes(q)||(m.sub||'').toLowerCase().includes(q))
      .slice(0,7);
  }

  // ---- rendering ----
  function render() {
    if(!cssW||!cssH) resize();
    const ppm=ppmNow();
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.fillStyle='#0a1014'; ctx.fillRect(0,0,cssW,cssH);

    if(layer) {
      const sizePx=MAP_EXTENT.size*ppm;
      const tl=project(MAP_EXTENT.min,MAP_EXTENT.min);
      ctx.imageSmoothingEnabled=true; ctx.imageSmoothingQuality='high';
      ctx.drawImage(layer.canvas,tl.x,tl.y,sizePx,sizePx);
      ctx.strokeStyle='rgba(120,160,178,0.35)'; ctx.lineWidth=1;
      ctx.strokeRect(tl.x,tl.y,sizePx,sizePx);
    }

    const encounters=getEncounters();
    drawInfectionOverlay(ctx,project,ppm,encounters);

    for(const spot of MAP_RESERVED) {
      const p=project(spot.x,spot.z);
      const w=spot.rx*2*ppm, h=spot.rz*2*ppm;
      if(p.x+w<0||p.y+h<0||p.x-w>cssW||p.y-h>cssH) continue;
      ctx.save();
      ctx.setLineDash([3,4]);
      ctx.strokeStyle='rgba(126,148,160,0.40)'; ctx.lineWidth=1;
      ctx.strokeRect(p.x-w/2,p.y-h/2,w,h);
      ctx.restore();
    }

    // Pinewood Pond shoreline: a small teal ring so the pond is legible at any zoom.
    {
      const c=project(MAP_POND.x,MAP_POND.z);
      const rr=MAP_POND.radius*ppm*1.1;
      if(c.x+rr>0&&c.y+rr>0&&c.x-rr<cssW&&c.y-rr<cssH){
        ctx.beginPath();
        MAP_POND.shoreline.forEach((p,i)=>{ const q=project(p.x,p.z);
          if(i===0) ctx.moveTo(q.x,q.y); else ctx.lineTo(q.x,q.y); });
        ctx.closePath();
        ctx.fillStyle='rgba(30,92,110,0.92)'; ctx.fill();
        ctx.strokeStyle='rgba(176,214,226,0.9)'; ctx.lineWidth=Math.max(1,1.4*zoom*0.7); ctx.stroke();
      }
    }
    // Aircraft crash sites: a wreck-cross marking oriented along the fuselage.
    for(const site of MAP_CRASH_SITES) {
      const p=project(site.x,site.z);
      const reach=site.radius*ppm*0.9;
      if(p.x+reach<0||p.y+reach<0||p.x-reach>cssW||p.y-reach>cssH) continue;
      ctx.save();
      ctx.translate(p.x,p.y); ctx.rotate(site.yaw);
      const L=site.span*ppm*0.6, W=L*0.32;
      ctx.beginPath(); ctx.moveTo(-L,-W*0.14); ctx.lineTo(L,-W*0.14);
      ctx.lineTo(L,W*0.14); ctx.lineTo(-L,W*0.14); ctx.closePath();
      ctx.fillStyle='rgba(150,158,170,0.95)'; ctx.fill();
      ctx.strokeStyle='rgba(60,52,44,0.85)'; ctx.lineWidth=0.8; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-L*0.1,-W); ctx.lineTo(L*0.22,-W);
      ctx.lineTo(L*0.06,0); ctx.lineTo(-L*0.22,0); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
    }
    // Frostwood Village: its lane and the 11 building footprints.
    {
      const c=project(MAP_VILLAGE.x,MAP_VILLAGE.z);
      const rr=MAP_VILLAGE.radius*ppm*1.2;
      if(c.x+rr>0&&c.y+rr>0&&c.x-rr<cssW&&c.y-rr<cssH){
        ctx.beginPath();
        MAP_VILLAGE.lane.forEach((p,i)=>{ const q=project(p.x,p.z);
          if(i===0) ctx.moveTo(q.x,q.y); else ctx.lineTo(q.x,q.y); });
        ctx.strokeStyle='rgba(203,180,137,0.95)';
        ctx.lineWidth=Math.max(1.2,2.2*zoom*0.55);
        ctx.lineCap='round'; ctx.lineJoin='round'; ctx.stroke();
        for(const h of MAP_VILLAGE.homes){
          const p=project(h.x,h.z);
          const w=Math.max(2,h.w*ppm), d=Math.max(2,h.d*ppm);
          ctx.save(); ctx.translate(p.x,p.y); ctx.rotate(-h.yaw);
          ctx.fillStyle='#c9b79a'; ctx.fillRect(-w/2,-d/2,w,d);
          ctx.strokeStyle='rgba(74,64,52,0.85)'; ctx.lineWidth=0.8;
          ctx.strokeRect(-w/2,-d/2,w,d);
          ctx.restore();
        }
      }
    }
    // Dead Zone Checkpoint: a pale clearing with its structures marked.
    {
      const c=project(MAP_CHECKPOINT.x,MAP_CHECKPOINT.z);
      const rr=MAP_CHECKPOINT.radius*ppm*1.15;
      if(c.x+rr>0&&c.y+rr>0&&c.x-rr<cssW&&c.y-rr<cssH){
        ctx.beginPath();
        ctx.ellipse(c.x,c.y,MAP_CHECKPOINT.radius*ppm,MAP_CHECKPOINT.radius*0.78*ppm,0,0,Math.PI*2);
        ctx.fillStyle='rgba(178,186,196,0.30)'; ctx.fill();
        ctx.strokeStyle='rgba(220,196,140,0.72)'; ctx.lineWidth=Math.max(1,1.3*zoom*.7); ctx.stroke();
        // entrance stub toward the road
        const e=project(MAP_CHECKPOINT.entrance.x,MAP_CHECKPOINT.entrance.z);
        ctx.beginPath(); ctx.moveTo(c.x,c.y); ctx.lineTo(e.x,e.y);
        ctx.setLineDash([3,3]); ctx.strokeStyle='rgba(210,190,150,0.7)'; ctx.stroke(); ctx.setLineDash([]);
      }
    }
    const visible=filteredMarkers();
    const tierScale=zoom*2.2;
    const markerSize=clamp(3.6+zoom*1.1,3.6,8.5);

    for(const m of visible) {
      if(m.kind==='landmark'&&!markerVisibleTier(m.category,tierScale)) continue;
      if(m.kind==='fishing'&&!markerVisibleTier('fishing',tierScale)) continue;
      const p=project(m.x,m.z);
      if(p.x<-20||p.y<-20||p.x>cssW+20||p.y>cssH+20) continue;
      if(selected&&selected.id===m.id) {
        ctx.beginPath(); ctx.arc(p.x,p.y,markerSize+5,0,Math.PI*2);
        ctx.strokeStyle=MAP_PALETTE.accent; ctx.lineWidth=1.6; ctx.stroke();
      }
      const def=MARKER_CATEGORIES[m.category]||MARKER_CATEGORIES.region;
      const isVehicle=m.category==='vehicle';
      const shape=isVehicle&&m.shape?m.shape:def.shape;
      const color=isVehicle&&m.color?m.color:def.color;
      drawMarkerShape(ctx,shape,p.x,p.y,isVehicle?markerSize*1.18:markerSize,color,
        { occupied:isVehicle&&m.occupied });
    }

    // Full-map scan: dim every icon/label slightly while the sweep is live, and
    // draw the scan dots last so they sit above all icons and labels.
    const scanState=encounters?.scan;
    if(scanState?.active) ctx.globalAlpha=0.55;
    drawEncounterMarkers(ctx,project,encounters,{layer:'bosses'});
    const wp=waypoint.get();
    if(wp) { const p=project(wp.x,wp.z); drawWaypointMarker(ctx,p.x,p.y,clamp(5.5+zoom*.8,5.5,10)); }
    const focus=getFocus();
    const pp=project(focus.x,focus.z);
    drawPlayerIndicator(ctx,pp.x,pp.y,getHeading(),clamp(7+zoom*.7,7,12));

    const items=[];
    for(const m of visible) {
      if(m.kind==='landmark'&&!markerVisibleTier(m.category,tierScale)) continue;
      if(m.kind==='fishing'&&!markerVisibleTier('fishing',tierScale)) continue;
      const p=project(m.x,m.z);
      if(p.x<0||p.y<0||p.x>cssW||p.y>cssH) continue;
      const isRegion=m.kind==='region';
      const isSelected=selected&&selected.id===m.id;
      const labelText=m.category==='vehicle'?(m.name||m.label):m.label;
      items.push({ x:p.x, y:p.y+(isRegion?10:8), text:labelText, category:m.category,
        priority:m.priority+(isSelected?100:0),
        color:isSelected?MAP_PALETTE.accent:(isRegion?MAP_PALETTE.regionText:MAP_PALETTE.label),
        font:isRegion
          ? `800 ${Math.round(clamp(11+zoom*.5,11,16))}px 'Segoe UI', Arial, sans-serif`
          : `600 ${Math.round(clamp(9+zoom*.35,9,12.5))}px 'Segoe UI', Arial, sans-serif`,
        labelPriority:1 });
    }
    const labels=layoutLabels(items,{ measure:(text,font)=>{ ctx.font=font; return ctx.measureText(text).width; },
      scale:tierScale, width:cssW, height:cssH });
    drawLabels(ctx,labels);
    // Nearby detections must survive overlap with player arrows and labels.
    drawEncounterMarkers(ctx,project,encounters,{layer:'detected'});
    if(scanState?.active){
      // Restore full opacity before the scan overlay so dots and the sweep line
      // read at full strength above the dimmed icons and labels.
      ctx.globalAlpha=1;
      drawMapScan(ctx,project,ppm,encounters,scanTime());
    }
    markerRedraw.painted(encounters);

    drawNorthBadge(ctx,cssW-30,30);
    drawMapScale(ctx,ppm,cssW*0.5-60,16);
  }

  function drawNorthBadge(ctx,x,y) {
    ctx.save();
    ctx.beginPath(); ctx.arc(x,y,13,0,Math.PI*2);
    ctx.fillStyle='rgba(8,16,21,0.82)'; ctx.fill();
    ctx.strokeStyle='rgba(120,160,178,0.45)'; ctx.lineWidth=1; ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x,y-8); ctx.lineTo(x+4,y+3); ctx.lineTo(x,y+1); ctx.lineTo(x-4,y+3);
    ctx.closePath(); ctx.fillStyle='#eef8fc'; ctx.fill();
    ctx.font="800 8px 'Segoe UI', Arial, sans-serif";
    ctx.textAlign='center'; ctx.textBaseline='top';
    ctx.fillStyle='#eef8fc'; ctx.fillText('N',x,y+3);
    ctx.restore();
  }

  function drawMapScale(ctx,ppm,x,y) {
    const nice=[50,100,200,250,500,1000,2000,4000];
    let metres=nice[0];
    for(const v of nice) { if(v*ppm<=130) metres=v; }
    const w=metres*ppm;
    ctx.save();
    ctx.strokeStyle='rgba(6,12,16,0.9)'; ctx.lineWidth=4;
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x+w,y); ctx.stroke();
    ctx.strokeStyle='rgba(232,244,250,0.95)'; ctx.lineWidth=1.6;
    ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(x+w,y); ctx.stroke();
    for(const sx of [x,x+w]) { ctx.beginPath(); ctx.moveTo(sx,y-4); ctx.lineTo(sx,y+4); ctx.stroke(); }
    ctx.font="700 10px 'Segoe UI', Arial, sans-serif";
    ctx.textAlign='left'; ctx.textBaseline='bottom';
    ctx.fillStyle='rgba(232,244,250,0.95)';
    ctx.fillText(metres>=1000?`${metres/1000} km`:`${metres} m`,x,y-6);
    ctx.restore();
  }

  // ---- pointer interaction ----
  function localPoint(event) {
    const rect=canvas.getBoundingClientRect();
    return { x:event.clientX-rect.left, y:event.clientY-rect.top };
  }
  function markerAt(px,py) {
    const hitR=Math.max(15,clamp(6+zoom*1.3,6,12)+9);
    let best=null,bestD=hitR;
    for(const m of filteredMarkers()) {
      if(m.kind==='landmark'&&!markerVisibleTier(m.category,zoom*2.2)) continue;
      if(m.kind==='fishing'&&!markerVisibleTier('fishing',zoom*2.2)) continue;
      const p=project(m.x,m.z);
      const d=Math.hypot(p.x-px,p.y-py);
      if(d<bestD) { bestD=d; best=m; }
    }
    return best;
  }
  function onPointerDown(event) {
    canvas.setPointerCapture?.(event.pointerId);
    pointers.set(event.pointerId,localPoint(event));
    pointerMoved=0; pointerDownAt=performance.now();
    if(pointers.size===1) { dragging=true; lastPointer=localPoint(event); }
    else if(pointers.size===2) {
      dragging=false;
      const [a,b]=[...pointers.values()];
      pinchDist=Math.hypot(a.x-b.x,a.y-b.y);
      pinchCenter={ x:(a.x+b.x)/2, y:(a.y+b.y)/2 };
    }
  }
  function onPointerMove(event) {
    if(!pointers.has(event.pointerId)) return;
    const p=localPoint(event);
    pointers.set(event.pointerId,p);
    if(pointers.size>=2) {
      const [a,b]=[...pointers.values()];
      const dist=Math.hypot(a.x-b.x,a.y-b.y);
      const center={ x:(a.x+b.x)/2, y:(a.y+b.y)/2 };
      if(pinchDist>0) setZoom(zoom*(dist/pinchDist),center);
      if(pinchCenter) { panX-=(center.x-pinchCenter.x)/ppmNow(); panY-=(center.y-pinchCenter.y)/ppmNow(); clampPan(); }
      pinchDist=dist; pinchCenter=center;
      pointerMoved+=10; dirty=true;
      return;
    }
    if(dragging&&lastPointer) {
      const dx=p.x-lastPointer.x, dy=p.y-lastPointer.y;
      if(dx||dy) {
        pointerMoved+=Math.hypot(dx,dy);
        panX-=dx/ppmNow(); panY-=dy/ppmNow();
        clampPan(); lastPointer=p; dirty=true;
      }
    }
  }
  function onPointerUp(event) {
    const had=pointers.size;
    pointers.delete(event.pointerId);
    canvas.releasePointerCapture?.(event.pointerId);
    if(pointers.size===0) {
      const tap=had===1&&pointerMoved<8&&performance.now()-pointerDownAt<700;
      dragging=false; lastPointer=null; pinchDist=0; pinchCenter=null;
      if(tap&&event.type==='pointerup') {
        const p=localPoint(event);
        const marker=markerAt(p.x,p.y);
        if(marker) { selected=marker; onSelect(marker); dirty=true; return; }
        const w=unproject(p.x,p.y);
        if(w.x>=MAP_EXTENT.min&&w.x<=MAP_EXTENT.max&&w.z>=MAP_EXTENT.min&&w.z<=MAP_EXTENT.max) {
          waypoint.set(w.x,w.z); dirty=true;
        }
      }
    } else if(pointers.size===1) {
      lastPointer=[...pointers.values()][0]; pinchDist=0; pinchCenter=null;
    }
  }

  // Keep the backing store in step with the stage: any aspect or size change
  // rebuilds the canvas so the map is never stretched.
  if(typeof ResizeObserver!=='undefined') {
    const ro=new ResizeObserver(()=>{ if(resize()) render(); });
    ro.observe(canvas);
    disposeObserver=()=>ro.disconnect();
  }

  return {
    resize, render, resetView, centreOn, setZoom, clampPan, markerAt,
    onPointerDown, onPointerMove, onPointerUp,
    markerFrame:state=>markerRedraw.check(state),
    get dirty() { return dirty; },
    setDirty(v) { dirty=v; },
    get zoom() { return zoom; },
    get selected() { return selected; },
    setSelected(m) { selected=m; dirty=true; },
    setFilters(set) {
      activeFilters=new Set(set);
      if(selected&&!matchesFilter(selected.category,activeFilters)) selected=null;
      dirty=true;
    },
    get filters() { return [...activeFilters]; },
    setVehicleFilter(type) {
      vehicleFilter=type&&vehicleIconSpec(type)?type:'all';
      if(selected&&selected.category==='vehicle'&&vehicleFilter!=='all'&&selected.type!==vehicleFilter) {
        selected=null;
        onSelect(null);
      }
      dirty=true;
    },
    get vehicleFilter() { return vehicleFilter; },
    setSearch(text) { searchTerm=text; dirty=true; },
    searchMatches, filteredMarkers, allMarkers:()=>MARKERS,
    // Rebuild the marker set after deferred cartography (buildings/landmarks)
    // attaches, without rebuilding any rendered artwork.
    refreshMarkers() { MARKERS=buildMapMarkers(); dirty=true; },
    resetForOpen() { resetView(); selected=null; },
    disposeObserver,
    snapshot:()=>({ zoom:Math.round(zoom*100)/100, panX:Math.round(panX), panY:Math.round(panY),
      css:[Math.round(cssW),Math.round(cssH)], dpr, layerKey:layer?.key||null,
      ppm:Math.round(ppmNow()*1000)/1000,
      worldFill:Math.round(MAP_EXTENT.size*ppmNow()/Math.min(cssW,cssH)*1000)/1000,
      filters:[...activeFilters], vehicleFilter, selected:selected?.label||null,
      markers:filteredMarkers().length }),
  };
}
