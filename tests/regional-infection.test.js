import test from 'node:test';
import assert from 'node:assert/strict';
import {DESTINATIONS} from '../src/survival/world/layout.js';
import {INFECTION_REGIONS,INFECTION_SETTINGS,infectionThreat,infectionCapacity} from '../src/survival/infection/infection-config.js';
import {createRegionalInfection,infectionRegionAt} from '../src/survival/infection/regional-infection.js';
import {encounterCandidates} from '../src/survival/infection/encounter-candidates.js';
import {createInfectionFeedback} from '../src/survival/infection/infection-feedback.js';
import {drawInfectionAreas,drawEncounterMarkers,infectionSelectionText} from '../src/survival/navigation/infection-map.js';
const away={x:1600,z:0};
const advance=(s,n,p=away)=>{for(let i=0;i<n;i++)s.update(1,p);};
test('infection reuses exactly the eight authored destination IDs and boundaries',()=>{
 assert.deepEqual(Object.keys(INFECTION_REGIONS).sort(),Object.keys(DESTINATIONS).sort());
 for(const r of Object.values(INFECTION_REGIONS))for(const key of ['x','z','radius'])assert.equal(r[key],DESTINATIONS[r.id][key]);
 assert.deepEqual([0,1,30,31,70,71,100].map(infectionThreat),['Safe','Low','Low','Medium','Medium','High','High']);
 const s=createRegionalInfection().snapshot();
 assert.deepEqual(Object.fromEntries(s.regions.map(r=>[r.id,r.threat])),{b01:'Safe',lake:'Safe',roadside:'Low',radio:'Low',town:'Low',forest:'Medium',military:'High',peaks:'High'});
});
test('permanent safety includes existing broad grid regions and real lake shore; outside destinations stays unclassified',()=>{
 for(const [x,z,id] of [[-1900,700,'b01'],[-1250,1250,'b01'],[0,0,'lake'],[420,-390,'lake'],[180,-220,'lake']])assert.equal(infectionRegionAt(x,z),id);
 assert.equal(infectionRegionAt(-250,-1250),'peaks');assert.equal(infectionRegionAt(0,1125),'town');
 assert.equal(infectionRegionAt(1600,0),null);
 const s=createRegionalInfection();s.defeat('b01',0,'runner');s.defeat('lake',0,'runner');advance(s,2000);
 assert.ok(s.snapshot().regions.filter(r=>r.permanent).every(r=>r.infection===0&&r.remaining===0));
});
test('defeats progressively reduce infection; last enemy secures, grace holds, return only advances while away',()=>{
 const events=[],s=createRegionalInfection({settings:{graceSeconds:3,returnInterval:2,respawnSeconds:2},notify:e=>events.push(e)});
 s.setCount('town',3);s.defeat('town',2,'runner');assert.equal(s.level('town'),16);
 s.defeat('town',1,'runner');assert.equal(s.level('town'),8);
 s.defeat('town',0,'runner');assert.equal(s.level('town'),0);assert.equal(s.capacity('town'),0);
 advance(s,3);assert.equal(s.level('town'),0);advance(s,2);assert.equal(s.level('town'),1);
 assert.equal(events.filter(e=>e.kind==='secured').length,1);assert.equal(events.filter(e=>e.kind==='return'&&e.region==='town').length,1);
 const level=s.level('town');advance(s,20,DESTINATIONS.town);assert.equal(s.level('town'),level);
 advance(s,2);assert.equal(s.level('town'),level+1);
});
test('ordinary recovery and longer boss recovery use session time, with no wall-clock catch-up',()=>{
 const s=createRegionalInfection({settings:{spawnDelay:1,respawnSeconds:2,graceSeconds:0,returnInterval:1,returnPoints:100,bearRecovery:8,kingRecovery:12}});
 s.defeat('forest',1,'bear');s.defeat('peaks',0,'king');assert.equal(s.bossAvailable('forest'),false);assert.equal(s.bossAvailable('peaks'),false);
 s.update(999999,away);assert.equal(s.now(),1);assert.equal(s.canSpawn('forest'),false);
 advance(s,1);assert.equal(s.canSpawn('forest'),true);assert.equal(s.bossAvailable('forest'),false);
 advance(s,6);assert.equal(s.bossAvailable('forest'),true);assert.equal(s.bossAvailable('peaks'),false);
 advance(s,4);assert.equal(s.bossAvailable('peaks'),true);
 assert.ok(INFECTION_SETTINGS.kingRecovery>INFECTION_SETTINGS.respawnSeconds&&INFECTION_SETTINGS.bearRecovery>INFECTION_SETTINGS.respawnSeconds);
});
test('population thresholds are configurable and entry notifications do not repeat on idle ticks or quick re-entry',()=>{
 const events=[],s=createRegionalInfection({notify:e=>events.push(e)});
 advance(s,4,DESTINATIONS.forest);assert.equal(events.filter(e=>e.kind==='enter').length,1);
 advance(s,1);advance(s,3,DESTINATIONS.forest);assert.equal(events.filter(e=>e.kind==='enter').length,1);
 assert.deepEqual([0,20,50,90].map(n=>infectionCapacity(INFECTION_REGIONS.military,n)),[0,2,3,5]);
 assert.deepEqual([20,50,90].map(n=>infectionCapacity(INFECTION_REGIONS.peaks,n)),[0,0,1]);
});
test('state is serializable and cached between one-second ticks; candidate patterns vary and stay in bounds',()=>{
 const s=createRegionalInfection(),before=s.snapshot();assert.equal(s.snapshot(),before);s.update(.2,away);assert.equal(s.snapshot(),before);
 advance(s,1);assert.notEqual(s.snapshot(),before);assert.deepEqual(JSON.parse(JSON.stringify(s.snapshot())),s.snapshot());
 const a=encounterCandidates(INFECTION_REGIONS.forest,0),b=encounterCandidates(INFECTION_REGIONS.forest,1);
 assert.notDeepEqual(a,b);assert.equal(a.length,INFECTION_SETTINGS.attempts);
 for(const p of [...a,...b])assert.ok(Math.hypot(p.x+1250,p.z-170)<60);
});
test('boss availability is announced once per recovery, not again after ordinary repopulation',()=>{
 const events=[],s=createRegionalInfection({notify:e=>events.push(e)});
 s.announceBoss('forest');s.spawned('forest');s.announceBoss('forest');s.spawned('forest');s.announceBoss('forest');
 assert.equal(events.filter(e=>e.kind==='boss').length,1);
 s.defeat('forest',2,'bear');advance(s,900);s.spawned('forest',true);s.announceBoss('forest');
 assert.equal(events.filter(e=>e.kind==='boss').length,2);
});
test('feedback has a bounded queue, per-key cooldowns and complete suspend/dispose cleanup',t=>{
 let time=0,id=0,removed=false;const callbacks=new Map(),texts=[];
 t.mock.method(globalThis,'setTimeout',fn=>{callbacks.set(++id,fn);return id;});
 t.mock.method(globalThis,'clearTimeout',key=>callbacks.delete(key));
 const el={hidden:true,setAttribute(){},remove(){removed=true;},set textContent(v){texts.push(v);}};
 const feedback=createInfectionFeedback({now:()=>time,doc:{createElement:()=>el,querySelector:()=>({appendChild(){}})}});
 const event={kind:'enter',region:'town',text:'Town entry'};feedback.notify(event);feedback.notify(event);
 assert.deepEqual(texts,['Town entry']);assert.equal(callbacks.size,1);
 for(let i=0;i<8;i++)feedback.notify({kind:'boss',region:`r${i}`,text:`boss ${i}`});
 while(callbacks.size){const [key,fn]=callbacks.entries().next().value;callbacks.delete(key);fn();}
 assert.equal(texts.length,5);assert.equal(el.hidden,true);
 time=90001;feedback.notify(event);assert.equal(texts.at(-1),'Town entry');assert.equal(el.hidden,false);
 feedback.suspend();assert.equal(el.hidden,true);assert.equal(callbacks.size,0);
 feedback.dispose();assert.equal(removed,true);feedback.notify({kind:'secured',region:'town',text:'ignored'});assert.equal(callbacks.size,0);
});
function context(){const calls=[];const ctx=new Proxy({calls},{get(o,k){if(k in o)return o[k];return (...args)=>calls.push([k,...args]);},set(o,k,v){o[k]=v;return true;}});return ctx;}
test('map uses real world bounds/circles and distinct permanent/temporary safe selection text',()=>{
 const s=createRegionalInfection();s.defeat('town',0,'runner');
 const rows=s.snapshot().regions,ctx=context();
 drawInfectionAreas(ctx,(x,z)=>({x,y:z}),1,rows);
 // No zone is ever drawn as a rectangle: no fillRect/strokeRect calls at all.
 assert.equal(ctx.calls.filter(c=>/Rect$/.test(c[0])).length,0);
 // Safe + Low zones are circles centred on their region centre with the zone radius.
 const park=(id,threat)=>{
  const row=rows.find(r=>r.id===id);row.threat=threat;const c2=context();drawInfectionAreas(c2,(x,z)=>({x,y:z}),1,[row]);
  const pts=c2.calls.filter(c=>c[0]==='moveTo'||c[0]==='lineTo').map(c=>[c[1],c[2]]);
  const cx=pts.reduce((a,p)=>a+p[0],0)/pts.length,cz=pts.reduce((a,p)=>a+p[1],0)/pts.length;
  const radii=pts.map(p=>Math.hypot(p[0]-cx,p[1]-cz));
  assert.ok(Math.abs(cx-row.x)<1e-6&&Math.abs(cz-row.z)<1e-6,`${id} circle centred on region`);
  assert.ok(Math.max(...radii)-Math.min(...radii)<1e-6,`${id} circle has constant radius`);
  assert.ok(Math.abs(radii[0]-row.radius)<1e-6,`${id} circle keeps zone radius`);
 };
 park('b01','Safe');park('roadside','Low');
 // Medium is a regular hexagon: six vertices, equal radius, equal angles about the centre.
 {
  const row={...rows.find(r=>r.id==='forest'),threat:'Medium'},c2=context();drawInfectionAreas(c2,(x,z)=>({x,y:z}),1,[row]);
  const pts=c2.calls.filter(c=>c[0]==='moveTo'||c[0]==='lineTo').map(c=>[c[1],c[2]]);
  assert.equal(pts.length,6);
  const radius=pts.map(p=>Math.hypot(p[0]-row.x,p[1]-row.z));
  assert.ok(Math.max(...radius)-Math.min(...radius)<1e-6&&Math.abs(radius[0]-row.radius)<1e-6);
  const angles=pts.map(p=>Math.atan2(p[1]-row.z,p[0]-row.x)).sort((a,b)=>a-b);
  const gaps=angles.map((a,i)=>i? a-angles[i-1]:0).slice(1);
  assert.ok(Math.max(...gaps)-Math.min(...gaps)<1e-6,'hexagon angles are evenly spaced');
 }
 // High is a natural irregular polygon: many vertices, not regular, contained by the zone radius.
 {
  const row={...rows.find(r=>r.id==='military'),threat:'High'},c2=context();drawInfectionAreas(c2,(x,z)=>({x,y:z}),1,[row]);
  const pts=c2.calls.filter(c=>c[0]==='moveTo'||c[0]==='lineTo').map(c=>[c[1],c[2]]);
  assert.ok(pts.length>=8);
  const radius=pts.map(p=>Math.hypot(p[0]-row.x,p[1]-row.z));
  assert.ok(Math.max(...radius)-Math.min(...radius)>row.radius*0.08,'outline is irregular');
  assert.ok(Math.max(...radius)<=row.radius*1.08);
  assert.ok(pts.some(p=>p[0]<row.x)&&pts.some(p=>p[0]>row.x)&&pts.some(p=>p[1]<row.z)&&pts.some(p=>p[1]>row.z),'still centred on the region');
  const cx=pts.reduce((a,p)=>a+p[0],0)/pts.length,cz=pts.reduce((a,p)=>a+p[1],0)/pts.length;
  assert.ok(Math.hypot(cx-row.x,cz-row.z)<row.radius*0.12,'outline centroid sits on the region centre');
 }
 // Fill and border share one single path, drawn at 25% fill and a 2px coloured border.
 {
  const row={...rows.find(r=>r.id==='town'),threat:'Low'},c2=context();drawInfectionAreas(c2,(x,z)=>({x,y:z}),1,[row]);
  assert.equal(c2.calls.filter(c=>c[0]==='beginPath').length,1);
  assert.equal(c2.calls.filter(c=>c[0]==='closePath').length,1);
  assert.equal(c2.calls.filter(c=>c[0]==='fill').length,1);
  assert.equal(c2.calls.filter(c=>c[0]==='stroke').length,1);
  assert.equal(ctx.calls.some(c=>c[0]==='fillRect'),false);
 }
 assert.ok(ctx.calls.some(c=>c[0]==='setLineDash'));
 assert.match(infectionSelectionText(rows.find(r=>r.id==='b01')),/PERMANENT SAFE/);
 assert.match(infectionSelectionText(rows.find(r=>r.id==='town')),/TEMPORARILY SECURED/);
 assert.match(infectionSelectionText(rows.find(r=>r.id==='military')),/85% infection.*High threat/);
});
test('detected dots use real positions and alpha; boss locations have distinct B/K symbols and stay off the minimap unless detected',()=>{
 const ctx=context(),state={bosses:[{type:'king',x:-230,z:-1225},{type:'bear',x:-1250,z:145}],detected:[{x:10,z:20,alpha:.5}]};
 drawEncounterMarkers(ctx,(x,z)=>({x:x*2,y:z*2}),state);
 assert.ok(ctx.calls.some(c=>c[0]==='arc'&&c[1]===20&&c[2]===40));
 assert.ok(ctx.calls.some(c=>c[0]==='fillText'&&c[1]==='K'));assert.ok(ctx.calls.some(c=>c[0]==='fillText'&&c[1]==='B'));
 const mini=context();drawEncounterMarkers(mini,(x,z)=>({x,y:z}),state,{mini:true});assert.ok(!mini.calls.some(c=>c[0]==='fillText'));
});
