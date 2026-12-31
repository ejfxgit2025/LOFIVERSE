import {cellAt} from './config.js';
// Conservative footprint coverage (including boundary-adjacent cells). The
// caller only marks a cell ready after terrain, roads and collision attach.
export function areaReady(x,z,radius,isReady){
 if(!Number.isFinite(x)||!Number.isFinite(z))return false;
 const r=Math.max(0,radius||0);
 for(const dx of [-r,0,r])for(const dz of [-r,0,r]){const cell=cellAt(x+dx,z+dz);if(!cell||!isReady(cell.key))return false;}
 return true;
}
