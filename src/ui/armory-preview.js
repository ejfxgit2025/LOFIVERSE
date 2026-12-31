// Menu-only renderer. Cached original GLBs/materials; only the model pivot rotates.
import * as THREE from 'three';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {survivalAssets} from '../survival/asset-cache.js';
import {setAssetRenderer,releaseAssetRenderer} from '../survival/gltf-loader.js';
export function createArmoryPreview(host,{kind='vehicles',onStatus=()=>{}}={}){
 const vehicle=kind==='vehicles',renderer=new THREE.WebGLRenderer({alpha:true,antialias:true,powerPreference:'low-power'});
 renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio||1,1.5));renderer.outputColorSpace=THREE.SRGBColorSpace;
 renderer.toneMapping=THREE.ACESFilmicToneMapping;renderer.toneMappingExposure=1.4;
 renderer.shadowMap.enabled=vehicle;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
 host.prepend(renderer.domElement);setAssetRenderer(renderer);
 const canvas=renderer.domElement;canvas.setAttribute('aria-label','360-degree model preview. Drag or swipe to rotate; scroll or pinch to zoom. Arrow keys rotate, plus and minus zoom.');canvas.tabIndex=0;
 const scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(38,1,.01,100),direction=new THREE.Vector3(vehicle ? .62 : .12,vehicle ? .18 : .08,vehicle ? .74 : 1).normalize();
 scene.add(new THREE.HemisphereLight(0xc9efff,0x1c3345,3));
 for(const [color,power,pos] of [[0xe4f5ff,4,[4,6,5]],[0x38bbff,3,[-4,3,-3]],[0xffbe65,1.5,[3,2,-4]]]){
  const l=new THREE.DirectionalLight(color,power);l.position.set(...pos);if(vehicle&&pos[0]===4){l.castShadow=true;l.shadow.mapSize.set(512,512);Object.assign(l.shadow.camera,{left:-3,right:3,top:3,bottom:-3});l.shadow.bias=-.001;}scene.add(l);
 }
 const pivot=new THREE.Group(),stage=new THREE.Group();scene.add(pivot);if(vehicle)scene.add(stage);
 const owned=[];const mesh=(geometry,material)=>{owned.push(geometry,material);const m=new THREE.Mesh(geometry,material);stage.add(m);return m;};
 if(vehicle){
  const deck=mesh(new THREE.CylinderGeometry(2.15,2.24,.14,96),new THREE.MeshStandardMaterial({color:0x080f17,metalness:.4,roughness:.7}));deck.position.y=-.08;deck.receiveShadow=true;
  for(const r of [2.02,2.2]){const ring=mesh(new THREE.TorusGeometry(r,.009,6,96),new THREE.MeshBasicMaterial({color:0x79c9df,transparent:true,opacity:.55}));ring.rotation.x=-Math.PI/2;ring.position.y=r>2.1?-.13:.002;}
  const c=document.createElement('canvas');c.width=c.height=64;const ctx=c.getContext('2d'),g=ctx.createRadialGradient(32,32,1,32,32,32);g.addColorStop(0,'rgba(0,0,0,.7)');g.addColorStop(1,'rgba(0,0,0,0)');ctx.fillStyle=g;ctx.fillRect(0,0,64,64);const t=new THREE.CanvasTexture(c);owned.push(t);
  const contact=mesh(new THREE.PlaneGeometry(3.4,2.4),new THREE.MeshBasicMaterial({map:t,transparent:true,depthWrite:false}));contact.rotation.x=-Math.PI/2;contact.position.y=.006;
 }
 let disposed=false,object=null,lease=null,wanted=null,loading=false,serial=0,radius=2,zoomFactor=1,fitPoints=[];
 function frame(){const hf=THREE.MathUtils.degToRad(camera.fov/2),target=new THREE.Vector3(0,vehicle ? stage.position.y+.4 : 0,0);let distance=radius/Math.sin(Math.min(hf,Math.atan(Math.tan(hf)*camera.aspect)))*1.08;
  if(vehicle&&fitPoints.length){const right=new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0),direction).normalize(),up=new THREE.Vector3().crossVectors(direction,right);distance=0;for(const point of fitPoints){const p=point.clone().sub(target),z=p.dot(direction);distance=Math.max(distance,Math.abs(p.dot(right))/(Math.tan(hf)*camera.aspect)+z,Math.abs(p.dot(up))/Math.tan(hf)+z);}distance*=1.06;}
  camera.position.copy(direction).multiplyScalar(distance*zoomFactor).add(target);camera.lookAt(target);
 }
 function render(){if(!disposed&&!document.hidden&&host.clientWidth&&host.clientHeight)renderer.render(scene,camera);}
 function resize(){if(disposed)return;const w=Math.max(1,host.clientWidth),h=Math.max(1,host.clientHeight);renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();frame();render();}
 function clear(){if(object){object.removeFromParent();const skeletons=new Set();object.traverse(n=>{if(n.skeleton)skeletons.add(n.skeleton);});skeletons.forEach(s=>s.dispose());object=null;}lease?.release();lease=null;}
 async function drain(){
  if(loading||disposed||!wanted)return;loading=true;const {asset,ticket}=wanted;wanted=null;clear();onStatus('Loading 3D preview…');const next=survivalAssets.acquireURL(new URL(asset,document.baseURI).href);lease=next;
  try{const template=await next.promise;if(disposed||ticket!==serial){next.release();if(lease===next)lease=null;return;}
   object=clone(template.scene);object.updateMatrixWorld(true);const box=new THREE.Box3().setFromObject(object),size=box.getSize(new THREE.Vector3()),center=box.getCenter(new THREE.Vector3()),length=Math.max(size.x,size.y,size.z);
   if(!Number.isFinite(length)||length<1e-6)throw Error('Invalid model bounds');const scale=3/length;object.scale.multiplyScalar(scale);object.position.sub(center.multiplyScalar(scale));object.traverse(n=>{if(n.isMesh)n.castShadow=vehicle;});pivot.add(object);pivot.rotation.set(0,vehicle?-.45:-Math.PI/2,0);stage.position.y=-size.y*scale/2-.008;
   radius=size.length()*scale/2;fitPoints=[];if(vehicle){pivot.updateMatrixWorld(true);const posed=new THREE.Box3().setFromObject(pivot);for(const x of [posed.min.x,posed.max.x])for(const y of [posed.min.y,posed.max.y])for(const z of [posed.min.z,posed.max.z])fitPoints.push(new THREE.Vector3(x,y,z));for(let a=0;a<Math.PI*2;a+=Math.PI/16)for(const y of [stage.position.y-.15,stage.position.y])fitPoints.push(new THREE.Vector3(Math.cos(a)*2.24,y,Math.sin(a)*2.24));}zoomFactor=1;frame();onStatus('');render();
  }catch{if(!disposed&&ticket===serial){clear();onStatus('3D preview unavailable. Selection and purchases remain available.');}}
  finally{loading=false;if(wanted&&!disposed)void drain();}
 }
 function rotate(amount){pivot.rotation.y+=amount*Math.PI/8;render();}
 function zoom(amount){zoomFactor=THREE.MathUtils.clamp(zoomFactor*Math.exp(amount*.14),.65,1.7);frame();render();}
 const pointers=new Map();let pinch=0;
 const down=e=>{pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});canvas.setPointerCapture(e.pointerId);pinch=0;};
 const move=e=>{const prev=pointers.get(e.pointerId);if(!prev)return;const dx=e.clientX-prev.x;pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pointers.size===2){const [a,b]=[...pointers.values()],d=Math.hypot(a.x-b.x,a.y-b.y);if(pinch)zoom(Math.log(pinch/d)/.14);pinch=d;}else{pivot.rotation.y+=dx*.012;render();}};
 const up=e=>{pointers.delete(e.pointerId);pinch=0;};const wheel=e=>{e.preventDefault();zoom(Math.sign(e.deltaY)*.5);};
 const key=e=>{if(['ArrowLeft','ArrowRight','+','=','-'].includes(e.key)){e.preventDefault();if(e.key.startsWith('Arrow'))rotate(e.key==='ArrowLeft'?-1:1);else zoom(e.key==='-'?1:-1);}};
 const lost=e=>{e.preventDefault();onStatus('Graphics paused — close and reopen to restore the preview.');};
 const events={pointerdown:down,pointermove:move,pointerup:up,pointercancel:up,wheel,keydown:key,webglcontextlost:lost};for(const [name,fn]of Object.entries(events))canvas.addEventListener(name,fn,{passive:false});
 const observer=new ResizeObserver(resize);observer.observe(host);document.addEventListener('visibilitychange',render);resize();
 return {setItem(asset){serial++;wanted={asset,ticket:serial};clear();void drain();},rotate,zoom,
 dispose(){if(disposed)return;disposed=true;serial++;wanted=null;observer.disconnect();document.removeEventListener('visibilitychange',render);for(const [name,fn]of Object.entries(events))canvas.removeEventListener(name,fn);clear();owned.forEach(r=>r.dispose());scene.clear();releaseAssetRenderer(renderer);renderer.dispose();canvas.remove();}};
}
