import {audio} from '../effects/audio-mixer.js';
import {ARMORY_CATALOG} from './armory-catalog.js';
import {lgBalance,ownsItem,selectedItem} from '../player/economy.js';
const money=n=>n.toLocaleString('en-US');
export function createArmoryMenu({root,store,allowed=()=>true,onOpen=()=>{},doc=document,loadPreview=()=>import('./armory-preview.js')}={}){
 const host=doc.createElement('section');host.className='armory-menu';host.hidden=true;host.setAttribute('role','dialog');host.setAttribute('aria-modal','true');host.setAttribute('aria-labelledby','armory-title');
 host.innerHTML=`<header class="armory-top"><button type="button" data-back>← SURVIVOR BASE</button><div><small>LOFIVERSE / B-01</small><h2 id="armory-title"></h2></div><div class="armory-account"><p class="armory-wallet" aria-live="polite"></p><button type="button" data-close aria-label="Close armory">×</button></div></header>
 <div class="armory-body"><div class="armory-showcase"><div class="armory-preview"></div><p class="armory-preview-status" role="status"></p><div class="armory-preview-tools"><span class="armory-360">360°</span><div><button type="button" data-zoom="1" aria-label="Zoom out">−</button><strong class="armory-drag">DRAG TO ROTATE</strong><button type="button" data-zoom="-1" aria-label="Zoom in">+</button></div><small class="armory-zoom-hint">Scroll to zoom</small></div></div>
 <aside class="armory-details"><small class="armory-category"></small><h3 class="armory-name"></h3><p class="armory-ownership"></p><dl class="armory-stats"></dl><p class="armory-note"></p><div class="armory-purchase"><p class="armory-price"></p><button type="button" data-primary></button></div><p class="armory-status" role="status" aria-live="polite"></p></aside></div>
 <nav class="armory-strip" aria-label="Select an item to preview"></nav>
 <div class="armory-confirm" hidden><section role="alertdialog" aria-modal="true" aria-labelledby="armory-confirm-title"><small>LG PURCHASE CONFIRMATION</small><h3 id="armory-confirm-title"></h3><p class="armory-confirm-copy"></p><div><button type="button" data-cancel>CANCEL</button><button type="button" data-confirm>CONFIRM PURCHASE</button></div></section></div>`;
 root.append(host);
 const $=s=>host.querySelector(s),strip=$('.armory-strip'),primary=$('[data-primary]'),confirm=$('.armory-confirm'),previewHost=$('.armory-preview'),ui=root.querySelector('.lobby-ui');
 let kind='vehicles',current=null,profile=null,preview=null,open=false,epoch=0,previousFocus=null,confirmation=null,committing=false;
 function render(){
  profile=store.load();if(!profile)throw Error('No saved guest profile.');
  const owned=ownsItem(profile,kind,current.id),selected=selectedItem(profile,kind)===current.id;
  $('.armory-wallet').textContent=`${money(lgBalance(profile))} LG`;
  $('.armory-category').textContent=current.subtitle;$('.armory-name').textContent=current.name;
  $('.armory-ownership').textContent=owned?(selected?(kind==='vehicles'?'SELECTED':'EQUIPPED'):'OWNED'):'LOCKED';
  $('.armory-price').textContent=current.price?`${money(current.price)} LG`:'FREE STARTER';
  host.dataset.item=current.id;
  host.style.setProperty('--armory-environment',`url("${current.background||'./assets/armory/inspection-chamber.webp'}")`);
  $('.armory-stats').innerHTML=current.stats.map(([label,value],index)=>{const max=Math.max(...ARMORY_CATALOG[kind].map(i=>parseFloat(i.stats[index]?.[1])||0));return `<div><dt>${label}</dt><dd>${value}</dd><span class="armory-stat-track" aria-hidden="true"><i style="width:${Math.max(4,parseFloat(value)/max*100)}%"></i></span></div>`;}).join('');
  $('.armory-note').textContent=current.note;
  primary.textContent=owned?(selected?(kind==='vehicles'?'SELECTED':'EQUIPPED'):(kind==='vehicles'?'SELECT':'EQUIP')):'BUY';
  primary.disabled=committing||(owned&&selected);primary.dataset.purchase=String(!owned);
  for(const b of strip.querySelectorAll('[data-item]')){
   const item=ARMORY_CATALOG[kind].find(i=>i.id===b.dataset.item),isOwned=ownsItem(profile,kind,item.id);
   b.setAttribute('aria-pressed',String(item.id===current.id));b.querySelector('small').textContent=item.price?`${money(item.price)} LG`:'FREE STARTER';b.querySelector('.armory-card-state').textContent=selectedItem(profile,kind)===item.id?(kind==='vehicles'?'SELECTED':'EQUIPPED'):isOwned?'OWNED':'LOCKED';
  }
 }
 function cancelConfirm(){confirmation=null;confirm.hidden=true;primary.focus({preventScroll:true});}
 function choose(id){
  const item=ARMORY_CATALOG[kind].find(i=>i.id===id);if(!item)return;
  confirmation=null;confirm.hidden=true;current=item;$('.armory-status').textContent='';render();preview?.setItem(current.asset);
 }
 function close(){
  if(!open)return;open=false;epoch++;confirmation=null;confirm.hidden=true;preview?.dispose();preview=null;previewHost.replaceChildren();host.hidden=true;if(ui)ui.inert=false;onOpen(false);previousFocus?.focus?.({preventScroll:true});
 }
 async function show(nextKind){
  if(!allowed()||!ARMORY_CATALOG[nextKind])return;
  if(open)close();previousFocus=doc.activeElement;kind=nextKind;
  $('.armory-status').textContent='';$('.armory-preview-status').textContent='Preparing 3D preview…';
  host.dataset.kind=kind;
  $('.armory-top h2').textContent=kind==='vehicles'?'GARAGE':'WEAPONS';
  strip.innerHTML=ARMORY_CATALOG[kind].map(i=>`<button type="button" data-item="${i.id}" aria-pressed="false"><span class="armory-thumb">${i.thumbnail}</span><strong>${i.name}</strong><small></small><span class="armory-card-state"></span></button>`).join('');
  current=ARMORY_CATALOG[kind].find(i=>i.id===selectedItem(store.load(),kind))||ARMORY_CATALOG[kind][0];render();
  open=true;host.hidden=false;if(ui)ui.inert=true;onOpen(true);$('[data-back]').focus({preventScroll:true});
  const ticket=++epoch;
  try{const module=await loadPreview();if(!open||ticket!==epoch)return;
   preview=module.createArmoryPreview(previewHost,{kind,onStatus:text=>{if(open&&ticket===epoch)$('.armory-preview-status').textContent=text;}});preview.setItem(current.asset);
  }catch{if(open&&ticket===epoch)$('.armory-preview-status').textContent='3D preview unavailable. Selection and purchases remain available.';}
 }
 function transaction(action){
  if(committing||!allowed())return;committing=true;
  try{const result=store.armoryTransaction(action);audio.play(result.ok?(action.operation==='buy'?'purchase':'confirm'):'empty',{scope:'ui',volume:kind==='vehicles'?.8:.65,priority:3});$('.armory-status').textContent=result.ok?(action.operation==='buy'?'PURCHASE COMPLETE — SAVED':kind==='vehicles'?'VEHICLE SELECTED — SAVED':'WEAPON EQUIPPED — SAVED'):result.code;render();}
  catch(error){$('.armory-status').textContent=error.message||'Unable to save. Nothing purchased.';}
  finally{committing=false;try{render();}catch{primary.disabled=false;}}
 }
 const click=event=>{
  const b=event.target.closest('button');if(!b||!host.contains(b)||!open)return;
  if(b.hasAttribute('data-back')||b.hasAttribute('data-close'))return close();
  if(b.hasAttribute('data-cancel'))return cancelConfirm();
  if(b.hasAttribute('data-confirm')){
   const action=confirmation;if(!action)return;confirmation=null;confirm.hidden=true;transaction({...action,confirmed:true});primary.focus({preventScroll:true});return;
  }
  if(!confirm.hidden)return;
  if(b.dataset.item)return choose(b.dataset.item);
  if(b.dataset.zoom)return preview?.zoom(Number(b.dataset.zoom));
  if(b.hasAttribute('data-primary')){
   render();
   if(ownsItem(profile,kind,current.id))return transaction({operation:'select',kind,id:current.id});
   if(lgBalance(profile)<current.price){$('.armory-status').textContent='NOT ENOUGH LG';return;}
   confirmation={operation:'buy',kind,id:current.id};$('.armory-confirm h3').textContent=`Buy ${current.name}?`;
   $('.armory-confirm-copy').textContent=`Spend ${money(current.price)} LG · Balance after purchase: ${money(lgBalance(profile)-current.price)} LG. Ownership is permanent in your local save.`;
   confirm.hidden=false;$('[data-cancel]').focus({preventScroll:true});
  }
 };
 const key=event=>{
  if(!open)return;
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();if(!confirm.hidden)cancelConfirm();else close();return;}
  if(event.key==='Tab'){
   const scope=confirm.hidden?host:confirm,buttons=[...scope.querySelectorAll('button:not([disabled]),canvas[tabindex]')].filter(b=>!b.closest('[hidden]'));
   const first=buttons[0],last=buttons.at(-1);
   if((event.shiftKey&&doc.activeElement===first)||(!event.shiftKey&&doc.activeElement===last)){event.preventDefault();(event.shiftKey?last:first)?.focus();}
  }
 };
 const refresh=()=>{if(open){try{render();}catch{close();}}};
 const imported=()=>close();
 host.addEventListener('click',click);host.addEventListener('keydown',key);
 doc.addEventListener('lofiverse:profile-changed',refresh);doc.addEventListener('lofiverse:profile-restored',refresh);doc.addEventListener('lofiverse:save-imported',imported);
 return {show,close,get isOpen(){return open;},destroy(){close();host.removeEventListener('click',click);host.removeEventListener('keydown',key);doc.removeEventListener('lofiverse:profile-changed',refresh);doc.removeEventListener('lofiverse:profile-restored',refresh);doc.removeEventListener('lofiverse:save-imported',imported);host.remove();}};
}
