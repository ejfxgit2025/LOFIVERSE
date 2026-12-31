import {LAKE_SHAPE,lakeMetric} from '../world/layout.js';
import {INFECTION_COLORS} from '../infection/infection-config.js';
// Zone overlay appearance: shape is chosen by infection threat level and both the
// translucent fill (25%) and the 2px border are clipped to that one path.
const ZONE_FILL_ALPHA=.25,ZONE_STROKE_ALPHA=.95,ZONE_BORDER_WIDTH=2,ZONE_SECURED_DASH=[4,3];
const ZONE_SHAPES=Object.freeze({Safe:'circle',Low:'circle',Medium:'hexagon',High:'polygon'});
export function zoneShapeFor(threat){return ZONE_SHAPES[threat]||'circle';}
// Stable pseudo-random wobble so the High zone keeps the same outline every redraw.
const hash01=(seed)=>{let h=Math.imul(seed^0x9e3779b9,0x85ebca6b)>>>0;h^=h>>>13;h=Math.imul(h,0xc2b2ae35)>>>0;h^=h>>>16;return (h>>>0)/4294967296;};
// Natural irregular polygon: vertices at equal angles, radius drifting 0.78-1.06 of the zone radius.
export function zonePolygonPoints(cx,cz,radius,count=13,seed=7){
 const pts=[];let drift=0;
 for(let i=0;i<count;i++){
  drift=drift*0.5+(hash01(seed+i*97)-0.5)*0.6;
  const wobble=0.82+0.20*hash01(seed*31+i*17)+drift;
  const r=radius*Math.max(0.78,Math.min(1.06,wobble));
  const a=(i/count)*Math.PI*2-0.35;
  pts.push({x:cx+Math.cos(a)*r,z:cz+Math.sin(a)*r});
 }
 return pts;
}
const zoneSeed=(row)=>{let h=2166136261;for(const ch of String(row?.id??'')){h^=ch.charCodeAt(0);h=Math.imul(h,16777619);}return h>>>0;};
// One outline per zone, in projected canvas space; fill and border both reuse it.
export function zoneOutline(project,row,ppm,sample=96){
 const shape=zoneShapeFor(row.threat);
 if(shape==='hexagon'){
  const r=row.radius;
  return Array.from({length:6},(_,i)=>{const a=(i/6)*Math.PI*2-Math.PI/6;return project(row.x+Math.cos(a)*r,row.z+Math.sin(a)*r);});
 }
 if(shape==='polygon'){
  return zonePolygonPoints(row.x,row.z,row.radius,13,zoneSeed(row)).map(p=>project(p.x,p.z));
 }
 if(row.permanent&&row.id==='lake'&&Array.isArray(lakeBoundary)&&lakeBoundary.length){
  return lakeBoundary.map(p=>project(p.x,p.z));
 }
 const c=project(row.x,row.z),pts=[];
 for(let i=0;i<sample;i++){const a=(i/sample)*Math.PI*2;pts.push({x:c.x+Math.cos(a)*row.radius*ppm,y:c.y+Math.sin(a)*row.radius*ppm});}
 return pts;
}
function drawZone(ctx,project,ppm,row){
 const pts=zoneOutline(project,row,ppm);
 ctx.save();
 ctx.beginPath();
 pts.forEach((q,i)=>{if(i===0)ctx.moveTo(q.x,q.y);else ctx.lineTo(q.x,q.y);});
 ctx.closePath();
 const color=INFECTION_COLORS[row.threat]||INFECTION_COLORS.Safe;
 ctx.fillStyle=color;ctx.globalAlpha=ZONE_FILL_ALPHA;ctx.fill();
 ctx.strokeStyle=color;ctx.globalAlpha=ZONE_STROKE_ALPHA;ctx.lineWidth=ZONE_BORDER_WIDTH;
 ctx.lineJoin='round';ctx.lineCap='round';
 if(row.secured)ctx.setLineDash(ZONE_SECURED_DASH);
 ctx.stroke();
 ctx.restore();
}
export {ZONE_FILL_ALPHA,ZONE_BORDER_WIDTH};
// Permanent-safe footprint exactly follows the retained grid + lake-shore
// protection, rather than suggesting only the tiny destination marker is safe.
const lakeBoundary=Array.from({length:96},(_,i)=>{
 const a=i*Math.PI*2/96;let lo=0,hi=1000;
 for(let n=0;n<20;n++){const mid=(lo+hi)/2;if(lakeMetric(LAKE_SHAPE.x+Math.cos(a)*mid,LAKE_SHAPE.z+Math.sin(a)*mid)<1.5)lo=mid;else hi=mid;}
 return {x:LAKE_SHAPE.x+Math.cos(a)*(lo+hi)/2,z:LAKE_SHAPE.z+Math.sin(a)*(lo+hi)/2};
});
export function infectionSelectionText(region){
 if(!region)return '';
 const status=region.permanent?'PERMANENT SAFE':region.secured?`TEMPORARILY SECURED · ${Math.ceil(region.graceRemaining)}s grace`:'INFECTED';
 return `${region.infection}% infection · ${region.threat} threat · ${region.remaining} enemies remaining · ${status}`;
}
export function drawInfectionAreas(ctx,project,ppm,rows){
 for(const r of rows||[])drawZone(ctx,project,ppm,r);
}
// One shared 1024² overlay, rebuilt only when the displayed status changes.
let layer=null,signature='';
export function drawInfectionOverlay(ctx,project,ppm,state){
 const rows=state?.infection?.regions;if(!rows)return;
 const key=rows.map(r=>`${r.id}:${r.infection}:${r.threat}:${r.secured}`).join('|');
 if(!layer){const canvas=globalThis.document?.createElement?.('canvas');if(!canvas)return;canvas.width=canvas.height=1024;layer=canvas;}
 if(key!==signature){const g=layer.getContext('2d');g.clearRect(0,0,1024,1024);drawInfectionAreas(g,(x,z)=>({x:(x+2000)*1024/4000,y:(z+2000)*1024/4000}),1024/4000,rows);signature=key;}
 const a=project(-2000,-2000);ctx.drawImage(layer,a.x,a.y,4000*ppm,4000*ppm);
}
// ---- Full-map scan overlay: big red dots with a white outline, a small
// pulse, drawn above every icon and label. Other icons dim slightly while the
// scan is live. Geometry is pure and testable without a canvas.
const SCAN_DOT={radius:5.6,minRadius:5,maxRadius:7,pulseMs:1100,outline:'#ffffff',outlineWidth:1.8,
  fill:'#ff2f3a',fillRim:'#b3141f',labelPad:4};
const SCAN_DIM=0.55;
const scanPulse=t=>1+0.09*Math.sin((t/SCAN_DOT.pulseMs)*Math.PI*2);
const scanRadius=t=>Math.max(SCAN_DOT.minRadius,Math.min(SCAN_DOT.maxRadius,SCAN_DOT.radius*scanPulse(t)));
const isScanMarker=m=>m?.scan===true;
// Dot geometry in world metres: the line sweeps west -> east across the full
// 4000 m world in ~1 s, so each dot appears as the line reaches its x.
export function scanSweepGeometry(progress){
  const p=Math.max(0,Math.min(1,Number(progress)||0));
  const minX=-2000,maxX=2000;
  return { progress:p, x:minX+(maxX-minX)*p, bandWidth:maxX-minX, top:-2000, bottom:2000,
    visible:p>0&&p<1 };
}
// Dots that the sweep has already passed, with a pulse. No canvas needed.
export function scanDotPositions(state,time=0){
  const scan=state?.scan;
  if(!scan?.active)return [];
  const p=Math.max(0,Math.min(1,Number(scan.progress)||0));
  return (state.detected||[]).filter(isScanMarker)
    .filter(m=>(m.sweep??0)<=p+1e-9)
    .map(m=>({ id:m.id, type:m.type, boss:!!m.boss, area:m.area, x:m.x, z:m.z,
      radius:scanRadius(time), pulse:scanPulse(time), alpha:m.alpha??1 }));
}
export function drawMapScan(ctx,project,ppm,state,time=0){
  const scan=state?.scan;
  if(!scan?.active)return;
  const dots=(state.detected||[]).filter(isScanMarker).filter(m=>(m.sweep??0)<=(scan.progress||0)+1e-9);
  const line=scanSweepGeometry(scan.progress);
  if(line.visible){
    const a=project(line.x,line.top),b=project(line.x,line.bottom);
    ctx.save();
    ctx.globalAlpha=.55;ctx.strokeStyle='rgba(255,255,255,0.85)';ctx.lineWidth=1.2;
    ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
    ctx.restore();
  }
  for(const m of dots){
    const p=project(m.x,m.z);
    const r=scanRadius(time);
    ctx.save();ctx.globalAlpha=m.alpha??1;
    // subtle outer halo, then white ring, then red fill so the dot reads over
    // any terrain or label colour
    ctx.beginPath();ctx.arc(p.x,p.y,r+2.4,0,Math.PI*2);
    ctx.fillStyle='rgba(255,47,58,0.22)';ctx.fill();
    ctx.beginPath();ctx.arc(p.x,p.y,r+SCAN_DOT.outlineWidth,0,Math.PI*2);
    ctx.fillStyle=SCAN_DOT.outline;ctx.fill();
    ctx.beginPath();ctx.arc(p.x,p.y,r,0,Math.PI*2);
    ctx.fillStyle=SCAN_DOT.fill;ctx.fill();
    ctx.restore();
  }
}
export {SCAN_DOT,SCAN_DIM};
// Draw all other icons and labels at a slightly reduced alpha while a scan is
// live; dots are drawn afterwards at full strength on top.
export function withScanDim(ctx,state,draw){
  const dim=state?.scan?.active;
  if(!dim){draw();return;}
  ctx.save();ctx.globalAlpha=(ctx.globalAlpha??1)*SCAN_DIM;draw();ctx.restore();
}
function bossIcon(ctx,type,x,y,size,color){
 ctx.save();ctx.translate(x,y);ctx.beginPath();
 if(type==='king'){
  ctx.moveTo(-size,size*.65);ctx.lineTo(-size,-size*.6);ctx.lineTo(-size*.4,-size*.1);ctx.lineTo(0,-size);ctx.lineTo(size*.4,-size*.1);ctx.lineTo(size,-size*.6);ctx.lineTo(size,size*.65);
 }else{ctx.moveTo(0,-size);ctx.lineTo(size,0);ctx.lineTo(0,size);ctx.lineTo(-size,0);}
 ctx.closePath();ctx.fillStyle=color;ctx.strokeStyle='#172129';ctx.lineWidth=1.5;ctx.fill();ctx.stroke();
 ctx.fillStyle='#101b23';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font=`800 ${Math.max(7,size)}px Arial`;ctx.fillText(type==='king'?'K':'B',0,0);ctx.restore();
}
export function drawEncounterMarkers(ctx,project,state,{mini=false,layer='all'}={}){
 if(!state)return;
 if(!mini&&layer!=='detected')for(const m of state.bosses||[]){const p=project(m.x,m.z);bossIcon(ctx,m.type,p.x,p.y,8,'#ffc071');}
 if(layer==='bosses')return;
 for(const m of state.detected||[]){
  // Full-map reveal is not a minimap detection event; its own top layer draws it.
  if(m.scan)continue;
  const p=project(m.x,m.z);ctx.save();ctx.globalAlpha=m.alpha;
  if(m.boss)bossIcon(ctx,m.type,p.x,p.y,mini?5:7,'#ff595d');
  else{ctx.beginPath();ctx.arc(p.x,p.y,mini?2.7:3.3,0,Math.PI*2);ctx.fillStyle='#ff5057';ctx.strokeStyle='#40181d';ctx.lineWidth=1;ctx.fill();ctx.stroke();}
  ctx.restore();
 }
}
