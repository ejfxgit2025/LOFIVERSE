// Metres, right-handed Y-up: +X east, +Z south. Half-open X/Z bounds.
export const WORLD = Object.freeze({ min:-2000, max:2000, size:4000, chunkSize:125, cells:32 });
export const B01 = Object.freeze({ x:-1250, z:1250 });
export const TEST_AREA = Object.freeze({ minX:-1500,maxX:-1000,minZ:1000,maxZ:1500 });
const names = [
  ['dead-zone','Dead Zone'],['crystal-mountains','Crystal Mountains'],['military-outpost','Military Outpost'],
  ['dead-forest','Dead Forest'],['frozen-lake','Frozen Lake'],['toxic-wasteland','Toxic Wasteland'],
  ['b01','B-01 Survivor Base'],['frozen-city','Frozen City'],['abandoned-highway','Abandoned Highway'],
];
const span=WORLD.size/3;
export const REGIONS = Object.freeze([
  ...names.map(([id,name],index) => Object.freeze({ id,name,layer:'surface',
    minX:WORLD.min+(index%3)*span,maxX:WORLD.min+(index%3+1)*span,
    minZ:WORLD.min+Math.floor(index/3)*span,maxZ:WORLD.min+(Math.floor(index/3)+1)*span,
    minY:-20,maxY:1500 })),
  Object.freeze({ id:'ice-caves',name:'Underground Ice Caves',layer:'underground',
    minX:WORLD.min+span,maxX:WORLD.min+span*2,minZ:WORLD.min,maxZ:WORLD.min+span,minY:-300,maxY:-20 }),
]);
export const REGION_LINKS = Object.freeze([
  ...names.flatMap(([id],i) => [i%3<2 ? [id,names[i+1][0]] : null,i<6 ? [id,names[i+3][0]] : null].filter(Boolean)),
  ['crystal-mountains','ice-caves'],
].map(link => Object.freeze(link)));
export function regionAt(x,z,y=0) {
  return REGIONS.find(r => x>=r.minX && x<r.maxX && z>=r.minZ && z<r.maxZ && y>=r.minY && y<r.maxY) || null;
}
export function cellAt(x,z) {
  if (x<WORLD.min || z<WORLD.min || x>=WORLD.max || z>=WORLD.max) return null;
  return cell(Math.floor((x-WORLD.min)/WORLD.chunkSize),Math.floor((z-WORLD.min)/WORLD.chunkSize));
}
export function cell(x,z) {
  const minX=WORLD.min+x*WORLD.chunkSize,minZ=WORLD.min+z*WORLD.chunkSize;
  return { key:`${x}:${z}`,x,z,minX,minZ,maxX:minX+WORLD.chunkSize,maxZ:minZ+WORLD.chunkSize,
    centerX:minX+WORLD.chunkSize/2,centerZ:minZ+WORLD.chunkSize/2 };
}
export function distanceToCell(position,c) {
  return Math.hypot(Math.max(c.minX-position.x,0,position.x-c.maxX),Math.max(c.minZ-position.z,0,position.z-c.maxZ));
}
export function nearbyCells(position,radius) {
  const loX=Math.max(0,Math.floor((position.x-radius-WORLD.min)/WORLD.chunkSize));
  const hiX=Math.min(WORLD.cells-1,Math.floor((position.x+radius-WORLD.min)/WORLD.chunkSize));
  const loZ=Math.max(0,Math.floor((position.z-radius-WORLD.min)/WORLD.chunkSize));
  const hiZ=Math.min(WORLD.cells-1,Math.floor((position.z+radius-WORLD.min)/WORLD.chunkSize));
  const result=[];
  for (let z=loZ;z<=hiZ;z++) for (let x=loX;x<=hiX;x++) {
    const c=cell(x,z); if (distanceToCell(position,c)<=radius) result.push(c);
  }
  return result.sort((a,b) => Math.hypot(a.centerX-position.x,a.centerZ-position.z)-Math.hypot(b.centerX-position.x,b.centerZ-position.z));
}
export function hasTestTerrain(c) {
  return c.minX>=TEST_AREA.minX && c.maxX<=TEST_AREA.maxX && c.minZ>=TEST_AREA.minZ && c.maxZ<=TEST_AREA.maxZ;
}
export const SURVEY_ROAD = Object.freeze([
  { x:-1430,z:1330 },{ x:-1330,z:1260 },{ x:-1250,z:1250 },{ x:-1130,z:1190 },
]);
// All logical cells now support terrain. Actual scenery is resolved lazily
// in content.js; this metadata does not allocate geometry or fetch models.
export function contentForCell(c) {
  return c&&c.x>=0&&c.z>=0&&c.x<WORLD.cells&&c.z<WORLD.cells ? { terrain:true } : null;
}
