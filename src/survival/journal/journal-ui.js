import {ACHIEVEMENTS} from './achievement-config.js';
import {frostIcon} from '../../ui/frost-ranking-art.js';
import './achievements.css';
import {JOURNAL_CATEGORIES,renderFieldNotes,renderAchievements} from './dossier-view.js';
export function createJournalUi({doc=globalThis.document,progression,allowed=()=>false,onOpen=()=>{},flush=()=>{},io:provided,root:providedRoot,viewportAchievements=false}={}){
 const root=providedRoot||doc?.querySelector?.('#survival');if(!root)return {update(){},close(){},dispose(){},get open(){return false;}};
 const host=doc.createElement('div');host.className='survivor-journal';
 host.innerHTML=`<section class="journal-overlay" hidden><div class="journal-panel" role="dialog" aria-modal="true" aria-labelledby="${root.id||'survival'}-journal-title" tabindex="-1"><header><div><small>LOFIVERSE / EXPEDITION ARCHIVE</small><h2 id="${root.id||'survival'}-journal-title">FIELD JOURNAL</h2></div><button data-close aria-label="Close journal">✕</button></header><nav class="dossier-tabs" aria-label="Journal pages"><button data-page="journal"><span aria-hidden="true">01 /</span> FIELD NOTES</button><button data-page="achievements">${frostIcon('personal')} MY ACHIEVEMENTS</button><span class="dossier-classification" aria-hidden="true">SURVIVOR DOSSIER / FIELD COPY</span></nav><div class="dossier-filters" role="group" aria-label="Achievement categories" hidden>${JOURNAL_CATEGORIES.map(category=>`<button data-filter="${category}" aria-pressed="${category==='All'}">${category}</button>`).join('')}</div><div class="journal-content" tabindex="0" aria-label="Field journal records"></div><p class="journal-status" role="status" aria-live="polite"></p></div></section><div class="achievement-notice" role="status" aria-live="polite" hidden></div>`;
 root.appendChild(host);const overlay=host.querySelector('.journal-overlay'),panel=host.querySelector('.journal-panel'),content=host.querySelector('.journal-content'),status=host.querySelector('.journal-status'),notice=host.querySelector('.achievement-notice'),filters=host.querySelector('.dossier-filters');
 let open=false,page='journal',category='All',previousFocus=null,timer=0,disposed=false;const known=new Set(Object.keys(progression.profile?.survivorSave?.achievements||{})),queue=[];
 const inertStates=new Map();
 function syncViewport(){
  const standalone=viewportAchievements&&open&&page==='achievements';
  if(standalone&&!host.classList.contains('is-viewport-achievements')){
   doc.body.appendChild(host);host.classList.add('is-viewport-achievements','frost-modal');
   for(const node of doc.body.children){if(node===host)continue;inertStates.set(node,node.inert);node.inert=true;}
  }else if(!standalone&&host.classList.contains('is-viewport-achievements')){
   for(const [node,value]of inertStates)node.inert=value;inertStates.clear();
   host.classList.remove('is-viewport-achievements','frost-modal');root.appendChild(host);
  }
 }
 const io=provided||((kind,raw)=>{const detail={kind,raw};doc.dispatchEvent(new CustomEvent('lofiverse:save-io',{detail}));if(detail.error)throw Error(detail.error);return detail.result;});
 function render(){syncViewport();const p=progression.profile,s=p?.survivorSave,j=s?.journal;if(!j)return;
  for(const button of host.querySelectorAll('[data-page]')){const selected=button.dataset.page===page;button.setAttribute('aria-pressed',String(selected));}
  host.classList.toggle('is-achievements',page==='achievements');
  host.querySelector('h2').textContent=page==='achievements'?'MY ACHIEVEMENTS':'FIELD JOURNAL';
  const closeLabel=viewportAchievements&&page==='achievements'?'Back to lobby':'Close journal';
  host.querySelector('[data-close]').setAttribute('aria-label',closeLabel);host.querySelector('[data-close]').title=closeLabel;
  content.setAttribute('aria-label',page==='achievements'?'Your achievements':'Field journal records');
  filters.hidden=page!=='achievements';
  for(const button of host.querySelectorAll('[data-filter]'))button.setAttribute('aria-pressed',String(button.dataset.filter===category));
  content.innerHTML=page==='achievements'?renderAchievements(p,category):renderFieldNotes(s);
 }
 function setOpen(next){if(next&&!allowed(page))return;if(next===open)return;open=next;overlay.hidden=!open;if(open){flush();previousFocus=doc.activeElement;doc.exitPointerLock?.();render();panel.focus();}else{syncViewport();const focus=viewportAchievements?doc.querySelector('#orientation-overlay:not([hidden])')||previousFocus:previousFocus;focus?.focus?.({preventScroll:true});}onOpen(open);}
 function showNotice(){if(disposed||timer||!queue.length||!allowed()||open)return;const a=queue.shift();notice.textContent=`ACHIEVEMENT · ${a.name} · +${a.xp} XP / +${a.gold} LG`;notice.hidden=false;timer=setTimeout(()=>{timer=0;notice.hidden=true;showNotice();},3200);}
 function changed(){const earned=progression.profile?.survivorSave?.achievements||{};for(const a of ACHIEVEMENTS)if(earned[a.id]&&!known.has(a.id)){known.add(a.id);if(queue.length<4)queue.push(a);}if(open)render();showNotice();}
 function click(e){if(e.target.closest?.('[data-close]'))setOpen(false);
  const tab=e.target.closest?.('[data-page]');if(tab&&allowed(tab.dataset.page)){page=tab.dataset.page;render();content.scrollTop=0;panel.focus();}
  const filter=e.target.closest?.('[data-filter]');if(filter&&JOURNAL_CATEGORIES.includes(filter.dataset.filter)){category=filter.dataset.filter;render();content.scrollTop=0;}
 }
 function key(e){if(!open)return;if(e.code==='Escape'){e.preventDefault();e.stopPropagation();setOpen(false);}if(e.key==='Tab'){const items=[...panel.querySelectorAll('button:not(:disabled), [tabindex="0"]')].filter(item=>!item.closest('[hidden]')),first=items[0],last=items.at(-1);if(e.shiftKey&&(doc.activeElement===panel||doc.activeElement===first)){e.preventDefault();last?.focus();}else if(!e.shiftKey&&doc.activeElement===last){e.preventDefault();first?.focus();}}}
 const saveStatus=e=>{status.textContent=e.detail?.message||'';};host.addEventListener('click',click);doc.addEventListener('keydown',key,true);doc.addEventListener('lofiverse:profile-changed',changed);doc.addEventListener('lofiverse:save-status',saveStatus);
 return {get open(){return open;},show(nextPage='journal'){page=['journal','achievements'].includes(nextPage)?nextPage:'journal';setOpen(true);if(open)render();},close:()=>setOpen(false),update(){if(open&&!allowed(page))setOpen(false);if(!allowed()){notice.hidden=true;}else if(timer)notice.hidden=false;showNotice();},
  dispose(){disposed=true;setOpen(false);clearTimeout(timer);host.removeEventListener('click',click);doc.removeEventListener('keydown',key,true);doc.removeEventListener('lofiverse:profile-changed',changed);doc.removeEventListener('lofiverse:save-status',saveStatus);host.remove();},
 };
}
