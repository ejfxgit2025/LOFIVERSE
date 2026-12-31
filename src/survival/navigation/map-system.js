// Phase 04.2K.1 map system owner. Connects the shared cartography to the DOM
// HUD, owns the waypoint store, drives the full-map sidebar, and remains the
// single seam for a future character controller:
//   setPlayerActor({ getFocus, getHeading })
import { createWaypointStore, createMiniMap, waypointReadout } from './map-views.js';
import { createFullMapView } from './map-fullmap.js';
import { headingFromCamera, formatDistance, MAP_FILTER_GROUPS, ALL_FILTER_IDS,
  locationAt, preloadMapArt, clearLayerCache, initMapCartography } from './map-data.js';
import {infectionSelectionText} from './infection-map.js';
import { VEHICLE_ICON_SPECS, VEHICLE_ICON_IDS, vehicleIconMarkup } from './vehicle-icons.js';

export { headingFromCamera };

const MODAL_MOVE_MS=33;
const MODAL_IDLE_MS=200;

export function createMapSystem({ doc=globalThis.document, wake=()=>{}, query,fullMapFactory=createFullMapView,miniMapFactory=createMiniMap } = {}) {
  const find=query || (selector => doc?.querySelector(selector));

  let actor={ kind:'camera', view:'development-orbit', getFocus:()=>null, getHeading:()=>0 };
  const waypointStore=createWaypointStore(()=>onWaypointChanged());

  const miniWrap=find('#survival-minimap-wrap');
  const miniButton=find('#survival-minimap');
  const miniCanvas=find('.minimap-canvas');
  const miniWaypoint=find('#minimap-waypoint');
  const mapRoot=find('#world-map');
  const mapCanvas=find('#world-map-canvas');
  const mapPosition=find('#world-map-position');
  const mapDistance=find('#world-map-distance');
  const toolsPanel=find('#world-map-tools');
  const toolsToggle=find('#world-map-tools-toggle');
  const searchInput=find('#world-map-search');
  const resultsList=find('#world-map-results');
  const filtersBox=find('#world-map-filters');
  const vehicleFilterBox=find('#world-map-vehicle-filter');
  const selectionBox=find('#world-map-card');
  const selIcon=find('#world-map-sel-icon');
  const selName=find('#world-map-sel-name');
  const selMeta=find('#world-map-sel-meta');
  const waypointBar=find('#world-map-waypoint-bar');

  const safeFocus=()=>{
    const focus=actor.getFocus?.();
    return focus&&Number.isFinite(focus.x)&&Number.isFinite(focus.z)?focus:{ x:0, z:0 };
  };
  const safeHeading=()=>{
    const value=actor.getHeading?.();
    return Number.isFinite(value)?((value%360)+360)%360:0;
  };

  let active=false, visible=false, hidden=false, disposed=false, open=false;
  // Optional gameplay hook: pauses player input while the overlay is open.
  let openListener=null,encounterProvider=()=>null;
  const getEncounters=()=>encounterProvider?.()||null;
  // Existing enemy owner owns the scan; the map only asks it to begin one when
  // the full map opens, so every open starts a fresh scan with no cooldown.
  let encounterOpener=null;
  let scanWasActive=false;
  const beginScan=()=>{try{const started=encounterOpener?.(safeFocus());if(started)noteScan();}catch{/* map must still open */}};
  const selectedInfection=marker=>getEncounters()?.infection?.regions.find(r=>r.id===marker?.infectionId);

  const listeners=[];

  // Baked satellite artwork: start the fetch now, then adopt it once both views
  // exist, rebuilding the shared layer so they swap from the fallback
  // cartography to the real texture.
  const artReady=preloadMapArt().catch(()=>null);
  // Buildings, prop landmarks, paths and fishing attach once this resolves; the
  // roads/regions/bridges layer is already live, so the map is usable instantly.
  const cartoReady=initMapCartography().catch(()=>null);

  // ---- Mini map ----
  const mini=miniCanvas?miniMapFactory({
    canvas:miniCanvas, getFocus:safeFocus, getHeading:safeHeading,
    waypoint:waypointStore, onOpen:()=>openFull(),getEncounters,
  }):null;

  // ---- Full map view ----
  const full=mapCanvas?fullMapFactory({
    canvas:mapCanvas, getFocus:safeFocus, getHeading:safeHeading,
    waypoint:waypointStore, onSelect:marker=>showSelection(marker),getEncounters,
  }):null;

  // ---- Filter chips (built once from the shared filter groups) ----
  // Cleared first: this owner may be constructed more than once across a
  // session, and duplicated chips were a real defect in the previous phase.
  if(filtersBox) {
    filtersBox.replaceChildren();
    for(const group of MAP_FILTER_GROUPS) {
      const chip=doc.createElement('button');
      chip.type='button';
      chip.className='wm-chip is-on';
      chip.dataset.filter=group.id;
      chip.setAttribute('aria-pressed','true');
      chip.textContent=group.label;
      chip.addEventListener('click',()=>{
        const set=new Set(full?.filters||ALL_FILTER_IDS);
        if(set.has(group.id)) set.delete(group.id); else set.add(group.id);
        if(!set.size) set.add(group.id); // never leave the map empty
        full?.setFilters(set);
        chip.classList.toggle('is-on',set.has(group.id));
        chip.setAttribute('aria-pressed',String(set.has(group.id)));
        paint();
      });
      filtersBox.append(chip);
    }
  }

  // ---- Compact vehicle filter (built once; All Vehicles + each registry type) ----
  let activeVehicleFilter='all';
  const vehicleFilterOptions=[
    { id:'all', label:'All Vehicles' },
    ...VEHICLE_ICON_IDS.map(id=>({ id, label:VEHICLE_ICON_SPECS[id].name, color:VEHICLE_ICON_SPECS[id].color })),
  ];
  if(vehicleFilterBox) {
    vehicleFilterBox.replaceChildren();
    for(const option of vehicleFilterOptions) {
      const chip=doc.createElement('button');
      chip.type='button';
      chip.className=`wm-chip wm-vchip${option.id==='all'?' is-on':''}`;
      chip.dataset.vehicleFilter=option.id;
      chip.setAttribute('aria-pressed',String(option.id==='all'));
      if(option.color) chip.style.setProperty('--vf-color',option.color);
      chip.textContent=option.label;
      chip.addEventListener('click',()=>{
        activeVehicleFilter=option.id;
        full?.setVehicleFilter(option.id);
        for(const el of vehicleFilterBox.querySelectorAll('[data-vehicle-filter]')) {
          const on=el.dataset.vehicleFilter===activeVehicleFilter;
          el.classList.toggle('is-on',on);
          el.setAttribute('aria-pressed',String(on));
        }
        if(!full?.selected) showSelection(null);
        paint();
      });
      vehicleFilterBox.append(chip);
    }
  }

  // Adopt the baked texture as soon as it is decoded.
  const adopt=()=>{
    if(disposed) return;
    clearLayerCache();
    if(full) { full.resize(); full.setDirty(true); full.render(); }
    mini?.resize?.();
    mini?.invalidate();
    paint();
  };
  artReady.then(slot=>{ if(slot) adopt(); });
  cartoReady.then(()=>{ full?.refreshMarkers?.(); adopt(); });

  function onWaypointChanged() {
    const point=waypointStore.get();
    const text=point?waypointReadout(safeFocus(),point):'NO WAYPOINT';
    if(miniWaypoint) miniWaypoint.textContent=text;
    if(mapDistance) mapDistance.textContent=point
      ? `WAYPOINT ${formatDistance(Math.hypot(point.x-safeFocus().x,point.z-safeFocus().z))} · ${text.split('·').at(-1)?.trim()||''}`
      : 'No waypoint';
    if(waypointBar) waypointBar.classList.toggle('has-wp',Boolean(point));
    mini?.invalidate();
    if(full) { full.setDirty(true); paint(); }
    wake();
  }

  function positionLine() {
    const focus=safeFocus();
    return `X ${Math.round(focus.x)} · Z ${Math.round(focus.z)} m · HDG ${String(Math.round(safeHeading())).padStart(3,'0')}°`;
  }

  // ---- Selection panel ----
  function showSelection(marker) {
    full?.setSelected(marker);
    if(!selectionBox||!selName||!selMeta) return;
    if(!marker) { selectionBox.hidden=true; return; }
    const isVehicle=marker.category==='vehicle';
    if(selIcon) {
      if(isVehicle&&marker.type) {
        selIcon.innerHTML=vehicleIconMarkup(marker.type);
        selIcon.hidden=false;
      } else {
        selIcon.replaceChildren();
        selIcon.hidden=true;
      }
    }
    selName.textContent=isVehicle?(marker.name||marker.label):marker.label;
    const dist=formatDistance(Math.hypot(marker.x-safeFocus().x,marker.z-safeFocus().z));
    const regional=selectedInfection(marker);
    if(regional){selMeta.textContent=infectionSelectionText(regional);}
    else if(isVehicle) {
      const location=marker.location||locationAt(marker.x,marker.z);
      selMeta.textContent=`${location} · ${dist} from LOFI`;
    } else {
      const group=MAP_FILTER_GROUPS.find(g=>g.categories.includes(marker.category));
      selMeta.textContent=`${group?.label||'Location'} · ${dist} away`;
    }
    selectionBox.hidden=false;
    paint();
  }

  // ---- Search ----
  function renderResults() {
    if(!resultsList||!full) return;
    resultsList.replaceChildren();
    const matches=full.searchMatches();
    if(!searchInput?.value.trim()) { resultsList.hidden=true; return; }
    resultsList.hidden=false;
    if(!matches.length) {
      const li=doc.createElement('li');
      li.className='wm-result-empty';
      li.textContent='No matching location';
      resultsList.append(li);
      return;
    }
    for(const m of matches) {
      const li=doc.createElement('li');
      const btn=doc.createElement('button');
      btn.type='button';
      btn.className='wm-result';
      const name=doc.createElement('span');
      name.className='wm-result-name';
      name.textContent=m.category==='vehicle'?(m.name||m.label):m.label;
      const meta=doc.createElement('span');
      meta.className='wm-result-meta';
      meta.textContent=m.category==='vehicle'
        ? `${m.location||locationAt(m.x,m.z)} · ${formatDistance(Math.hypot(m.x-safeFocus().x,m.z-safeFocus().z))}`
        : formatDistance(Math.hypot(m.x-safeFocus().x,m.z-safeFocus().z));
      btn.append(name,meta);
      btn.addEventListener('click',()=>{
        full.centreOn(m.x,m.z,Math.max(full.zoom,2.6));
        showSelection(m);
        paint();
      });
      li.append(btn);
      resultsList.append(li);
    }
  }

  // Called when a scan is started from the map owner: the sweep animates, so
  // the redraw pump must resume without waiting for an idle tick.
  function noteScan() {
    scanWasActive=true;
    full?.setDirty(true);
    paint();
  }
  // ---- Render pump: only while open, only when something changed ----
  let raf=0, lastDraw=0, lastPosition='';
  function loop(time) {
    raf=0;
    if(!open||disposed) return;
    const encounterState=getEncounters();
    const markers=full?.markerFrame(encounterState);
    // A live scan sweep (line + pulsing dots) animates every frame.
    const scanning=Boolean(encounterState?.scan?.active);
    if(markers?.active||markers?.removed||scanning)full?.setDirty(true);
    // A scan that just ended clears its dots at once, even inside the throttle.
    if(scanWasActive&&!scanning)full?.setDirty(true);
    scanWasActive=scanning;
    const regional=encounterState?.infection?.regions.find(r=>r.id===full?.selected?.infectionId);
    if(regional&&selMeta){const text=infectionSelectionText(regional);if(selMeta.textContent!==text)selMeta.textContent=text;}
    // Redraw on change at ~30 FPS; when nothing is happening, idle cheaply.
    // A running sweep keeps the map redrawing so dots appear as the line passes
    // and clear the moment the scan expires.
    const due=markers?.removed||(scanning?time-lastDraw>=MODAL_MOVE_MS:full?.dirty?time-lastDraw>=MODAL_MOVE_MS:time-lastDraw>=MODAL_IDLE_MS);
    if(full&&due) {
      lastDraw=time;
      full.setDirty(false);
      full.render();
    }
    const line=positionLine();
    if(mapPosition&&line!==lastPosition) { lastPosition=line; mapPosition.textContent=line; }
    raf=globalThis.requestAnimationFrame(loop);
  }
  function paint() { if(open&&!raf&&!disposed) raf=globalThis.requestAnimationFrame(loop); }

  // ---- open / close ----
  function openFull() {
    if(!full||open||!active||hidden) return;
    open=true;
    if(mapRoot) { mapRoot.hidden=false; mapRoot.classList.add('is-open'); }
    miniButton?.setAttribute('aria-expanded','true');
    if(miniWrap) miniWrap.hidden=true;
    mini?.stop();
    // Tools always start closed: the map is the primary surface.
    if(toolsPanel) { toolsPanel.hidden=true; toolsToggle?.setAttribute('aria-expanded','false'); }
    full.resetForOpen();
    full.resize();
    // A fresh detection sweep on every full-map open, from anywhere in the
    // world (including inside B-01) and with no cooldown.
    beginScan();
    showSelection(null);
    lastPosition='';
    if(mapPosition) mapPosition.textContent=positionLine();
    onWaypointChanged();
    // Tell gameplay the map took over: releases pointer lock, clears held keys
    // and suspends movement/camera input while the overlay is up.
    openListener?.(true);
    paint();
    find('#world-map-close')?.focus({ preventScroll:true });
  }
  function closeFull(event=null) {
    if(!open) return;
    open=false;
    if(raf) { globalThis.cancelAnimationFrame(raf); raf=0; }
    if(mapRoot) { mapRoot.classList.remove('is-open'); mapRoot.hidden=true; }
    miniButton?.setAttribute('aria-expanded','false');
    openListener?.(false,event);
    // The Mini Map always returns when the full map closes.
    if(miniWrap) miniWrap.hidden=!(visible&&active&&!hidden);
    if(visible&&active&&!hidden) mini?.start();
    if(!openListener)miniButton?.focus({ preventScroll:true });
    wake();
  }

  function updateVisibility() {
    const show=visible&&active&&!hidden;
    if(miniWrap) miniWrap.hidden=show&&!open?false:true;
    if(!show) { mini?.stop(); if(open) closeFull(); return; }
    if(!open) mini?.start();
  }

  // ---- events ----
  const listen=(target,type,handler,opts)=>{ target?.addEventListener(type,handler,opts); listeners.push(()=>target?.removeEventListener(type,handler,opts)); };

  listen(doc,'visibilitychange',()=>{
    hidden=Boolean(doc?.hidden);
    if(hidden) { mini?.stop(); if(raf) { globalThis.cancelAnimationFrame(raf); raf=0; } return; }
    updateVisibility();
    paint();
  });

  listen(doc,'keydown',event=>{
    if(!visible||!active||hidden||event.repeat) return;
    const target=event.target;
    const typing=target&&(/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
    if(event.key==='Escape') {
      if(open) { event.preventDefault(); event.stopPropagation(); closeFull(event); }
      return;
    }
    if(!typing&&(event.key==='m'||event.key==='M')&&!event.ctrlKey&&!event.metaKey&&!event.altKey) {
      event.preventDefault(); event.stopPropagation();
      if(open) closeFull(event); else openFull();
    }
  },true);

  listen(mapCanvas,'pointerdown',e=>{ e.stopPropagation(); full?.onPointerDown(e); paint(); });
  listen(mapCanvas,'pointermove',e=>{ e.stopPropagation(); full?.onPointerMove(e); paint(); });
  listen(mapCanvas,'pointerup',e=>{ e.stopPropagation(); full?.onPointerUp(e); paint(); });
  listen(mapCanvas,'pointercancel',e=>{ full?.onPointerUp(e); paint(); });
  listen(mapCanvas,'wheel',e=>{
    e.preventDefault(); e.stopPropagation();
    if(!full) return;
    const rect=mapCanvas.getBoundingClientRect();
    full.setZoom(full.zoom*Math.exp(-e.deltaY*0.0016),{ x:e.clientX-rect.left, y:e.clientY-rect.top });
    paint();
  },{ passive:false });
  listen(mapCanvas,'contextmenu',e=>{ e.preventDefault(); e.stopPropagation(); });
  listen(mapRoot,'pointerdown',e=>e.stopPropagation());

  listen(find('#world-map-close'),'click',ev=>{ ev.stopPropagation(); closeFull(ev); });
  listen(find('#world-map-zoom-in'),'click',ev=>{ ev.stopPropagation(); full?.setZoom(full.zoom*1.5); paint(); });
  listen(find('#world-map-zoom-out'),'click',ev=>{ ev.stopPropagation(); full?.setZoom(full.zoom/1.5); paint(); });
  listen(find('#world-map-recenter'),'click',ev=>{
    ev.stopPropagation();
    const f=safeFocus();
    full?.centreOn(f.x,f.z,Math.max(full.zoom,2.4));
    paint();
  });
  listen(find('#world-map-reset'),'click',ev=>{ ev.stopPropagation(); full?.resetView(); paint(); });
  listen(find('#world-map-clear'),'click',ev=>{ ev.stopPropagation(); waypointStore.clear(); });
  listen(find('#world-map-set-waypoint'),'click',ev=>{
    ev.stopPropagation();
    const m=full?.selected;
    if(m) waypointStore.set(m.x,m.z);
  });
  listen(find('#world-map-focus'),'click',ev=>{
    ev.stopPropagation();
    const m=full?.selected;
    if(m) { full.centreOn(m.x,m.z,Math.max(full.zoom,3)); paint(); }
  });
  // Collapsible world camera panel: keeps the HUD tidy without losing controls.
  const worldPanelToggle=find('#world-panel-toggle');
  const worldPanelBody=find('#world-panel-body');
  listen(worldPanelToggle,'click',ev=>{
    ev.stopPropagation();
    if(!worldPanelBody) return;
    const collapsed=worldPanelBody.hidden;
    worldPanelBody.hidden=!collapsed;
    worldPanelToggle.setAttribute('aria-expanded',String(collapsed));
  });
  listen(toolsToggle,'click',ev=>{
    ev.stopPropagation();
    if(!toolsPanel) return;
    const showing=toolsPanel.hidden;
    toolsPanel.hidden=!showing;
    toolsToggle.setAttribute('aria-expanded',String(showing));
    toolsToggle.classList.toggle('is-on',showing);
    if(showing) searchInput?.focus({ preventScroll:true });
  });
  listen(find('#world-map-card-close'),'click',ev=>{ ev.stopPropagation(); showSelection(null); });
  listen(searchInput,'input',()=>{ full?.setSearch(searchInput.value); renderResults(); paint(); });
  listen(searchInput,'keydown',ev=>{
    if(ev.key==='Enter') { ev.preventDefault(); full?.searchMatches()[0] && (()=>{
      const m=full.searchMatches()[0];
      full.centreOn(m.x,m.z,Math.max(full.zoom,2.6)); showSelection(m); paint(); })(); }
    if(ev.key==='Escape') { ev.stopPropagation(); closeFull(ev); }
  });

  return {
    track(next) {
      if(!next||typeof next.getFocus!=='function') return actor;
      actor={ kind:next.kind||'actor', view:next.view||null,
        getFocus:next.getFocus, getHeading:next.getHeading||(()=>0) };
      onWaypointChanged();
      return actor;
    },
    get actor() { return actor; },
    waypoint:waypointStore,
    open:openFull,
    close:closeFull,
    setVisible(value) { visible=Boolean(value); updateVisibility(); },
    setOpenListener(fn) { openListener=fn; },
    setEncounterProvider(fn){encounterProvider=typeof fn==='function'?fn:()=>null;mini?.invalidate();full?.setDirty(true);paint();},
    // Optional: lets the enemy owner start its map scan. Same seam as the
    // provider, so detection stays a single system.
    setEncounterScan(fn){encounterOpener=typeof fn==='function'?fn:null;},
    setActive(value) { active=Boolean(value); updateVisibility(); },
    invalidate() { mini?.invalidate(); full?.setDirty(true); paint(); },
    snapshot:()=>({
      visible, active, hidden, open,
      tracked:actor.kind, view:actor.view,
      focus:safeFocus(), heading:Math.round(safeHeading()),
      mini:mini?.snapshot()||null,
      full:open?(full?.snapshot()||null):(full?{ open:false }:null),
      filters:full?.filters||null,
      selected:full?.selected?.label||null,
      waypoint:waypointStore.get(),
      waypointText:waypointStore.get()?waypointReadout(safeFocus(),waypointStore.get()):null,
      toolsOpen:Boolean(toolsPanel&&!toolsPanel.hidden),
    }),
    dispose() {
      if(disposed) return;
      disposed=true;
      if(raf) globalThis.cancelAnimationFrame(raf);
      raf=0; open=false;
      if(mapRoot){mapRoot.hidden=true;mapRoot.classList.remove('is-open');}
      if(miniWrap)miniWrap.hidden=true;if(toolsPanel)toolsPanel.hidden=true;
      miniButton?.setAttribute('aria-expanded','false');find('#survival')?.classList.remove('is-map-open');
      // Disposal must not notify close and reacquire gameplay/Pointer Lock.
      for(const remove of listeners) remove();
      full?.disposeObserver?.();
      mini?.dispose();
    },
  };
}
