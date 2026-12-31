import {UPGRADES} from './progression-config.js';
import {readHeaderProfile} from '../../ui/lobby-header.js';
const owners=new WeakMap();
export function createUpgradeUi({doc=globalThis.document,progression,allowed=()=>false,onOpen=()=>{}}={}){
 const root=doc?.querySelector?.('#survival');if(!root)return {update(){},close(){},dispose(){},get open(){return false;}};
 owners.get(root)?.dispose();
 const host=doc.createElement('div');host.className='survivor-workbench';
 host.innerHTML=`<button class="workbench-access" hidden type="button">B-01 · UPGRADES <span>LG WORKBENCH</span></button><section class="workbench-overlay" hidden><div class="workbench-panel" role="dialog" aria-modal="true" aria-labelledby="workbench-title" tabindex="-1"><header><div><small>SURVIVOR ENGINEERING</small><h2 id="workbench-title">B-01 WORKBENCH</h2></div><button type="button" data-close aria-label="Close upgrades">✕</button></header><p class="workbench-wallet"></p><p class="workbench-note">Permanent Survivor upgrades · LG only · benefits survive respawn</p><div class="workbench-list"></div><p class="workbench-status" role="status" aria-live="polite"></p></div></section>`;
 root.appendChild(host);const button=host.querySelector('.workbench-access'),overlay=host.querySelector('.workbench-overlay'),panel=host.querySelector('.workbench-panel'),list=host.querySelector('.workbench-list'),status=host.querySelector('.workbench-status');let open=false,last='',focusBefore=null;
 function render(){const profile=progression.profile,p=readHeaderProfile(profile),u=profile?.survivorProgress?.upgrades||{};const key=JSON.stringify([p.gold,p.level,u]);if(key===last)return;last=key;
  host.querySelector('.workbench-wallet').textContent=`LEVEL ${p.level}  ·  ${p.gold.toLocaleString('en-US')} LG available`;
  list.innerHTML=Object.entries(UPGRADES).map(([id,c])=>{const rank=Number.isSafeInteger(u[id])?u[id]:0,max=rank>=c.prices.length,current=c.base+rank*c.step,next=current+c.step,locked=!max&&p.level<c.unlock[rank];return `<article><div><small>${c.category} · ${rank}/${c.prices.length}</small><h3>${c.name}</h3><p>${current}${c.unit}${max?' · MAX':` → ${next}${c.unit}`}</p></div><button type="button" data-upgrade="${id}" data-rank="${rank}" ${max||locked||p.gold<c.prices[rank]?'disabled':''}>${max?'MAXED':locked?`LEVEL ${c.unlock[rank]} REQUIRED`:`${c.prices[rank]} LG · UPGRADE`}</button></article>`;}).join('');
 }
 function setOpen(value){if(value&&!allowed())return;if(open===value)return;open=value;overlay.hidden=!open;button.hidden=open||!allowed();if(open){focusBefore=doc.activeElement;render();doc.exitPointerLock?.();panel.focus();}else focusBefore?.focus?.({preventScroll:true});onOpen(open);}
 function click(event){const purchase=event.target.closest?.('[data-upgrade]');if(!purchase)return;
  if(!open||!allowed()){setOpen(false);return;}
  const result=progression.purchase(purchase.dataset.upgrade,Number(purchase.dataset.rank));status.textContent=result?'UPGRADE INSTALLED · Ready for the snow.':'Purchase unavailable. Check level and LG.';render();panel.focus();
 }
 function key(event){if(!open)return;if(event.code==='Escape'){event.preventDefault();event.stopPropagation();setOpen(false);}
  if(event.key==='Tab'){const items=[...panel.querySelectorAll('button:not(:disabled)')],first=items[0],last=items.at(-1);if(event.shiftKey&&(doc.activeElement===first||doc.activeElement===panel)){event.preventDefault();last?.focus();}else if(!event.shiftKey&&doc.activeElement===last){event.preventDefault();first?.focus();}}
 }
 const access=()=>setOpen(true),close=()=>setOpen(false);button.addEventListener('click',access);host.querySelector('[data-close]').addEventListener('click',close);list.addEventListener('click',click);doc.addEventListener('keydown',key,true);
 const owner={get open(){return open;},close,
  update(){if(open&&!allowed())setOpen(false);button.hidden=open||!allowed();if(open)render();},
  dispose(){close();button.removeEventListener('click',access);host.querySelector('[data-close]').removeEventListener('click',close);list.removeEventListener('click',click);doc.removeEventListener('keydown',key,true);host.remove();if(owners.get(root)===owner)owners.delete(root);},
 };owners.set(root,owner);return owner;
}
