import {survivorRank} from '../account/rules.js';
import {frostIcon,frostTrophy} from './frost-ranking-art.js';
import '../styles/frost-rankings.css';
let context;
export function configureFrostUi(value){context=value;}
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function dialog(title,body){
 const host=document.createElement('div');host.className='frost-modal';host.innerHTML=`<section class="frost-card" role="dialog" aria-modal="true" aria-label="${esc(title)}" tabindex="-1"><header><h2>${esc(title)}</h2><button data-close aria-label="Close">✕</button></header><div class="frost-body">${body}</div><p data-status role="status" aria-live="polite"></p></section>`;
 const previous=document.activeElement;document.body.append(host);const card=host.firstElementChild;card.focus();
 const states=[...document.body.children].filter(x=>x!==host).map(x=>[x,x.inert]);for(const [x] of states)x.inert=true;
 const key=e=>{e.stopImmediatePropagation();if(e.key==='Escape'){e.preventDefault();close();}if(e.key==='Tab'){const items=[...card.querySelectorAll('button,input,textarea,[tabindex="0"]')].filter(x=>!x.disabled&&!x.closest('[hidden]'));const a=items[0],b=items.at(-1);if(e.shiftKey&&(document.activeElement===a||document.activeElement===card)){e.preventDefault();b?.focus();}else if(!e.shiftKey&&document.activeElement===b){e.preventDefault();a?.focus();}}};document.addEventListener('keydown',key,true);
 let closing=()=>{},locked=false;
 function close(){if(locked)return;for(const [x,state]of states)x.inert=state;document.removeEventListener('keydown',key,true);host.remove();previous?.focus?.();closing();}
 host.querySelector('[data-close]').onclick=close;
 return {host,close,status:m=>host.querySelector('[data-status]').textContent=m,onClose:f=>closing=f,lock:value=>{locked=value;host.querySelector('[data-close]').disabled=value;}};
}
export async function protectFrostAccount(){
 const {account}=context;
 const d=dialog('PROTECT YOUR FROST ID','<p>A login code is the only key to your survivor. No email or phone is required. Lost codes may make recovery impossible.</p><p>Keep it in a password manager. Never send it to another player or support agent.</p><button data-generate>GENERATE LOGIN CODE</button><div data-secret hidden><label>Your secret login code<textarea readonly rows="3" spellcheck="false" autocomplete="off"></textarea></label><button data-copy>COPY CODE</button><label class="frost-check"><input type="checkbox" data-saved> I stored this code securely.</label><p>Activating replaces your old code and signs out other device sessions when their current tokens expire.</p><button data-activate disabled>ACTIVATE &amp; BIND</button></div>');
 return new Promise((resolve,reject)=>{
  let complete=false;d.onClose(()=>{d.host.querySelector('textarea').value='';if(!complete)reject(Error('Code setup cancelled. Existing account protection unchanged.'));});
  const generate=d.host.querySelector('[data-generate]'),activate=d.host.querySelector('[data-activate]'),area=d.host.querySelector('textarea');
  generate.onclick=async()=>{generate.disabled=true;d.lock(true);try{area.value=await account.stage();d.host.querySelector('[data-secret]').hidden=false;generate.hidden=true;d.status('Code expires in 10 minutes unless activated.');}catch(e){d.status(e.message);generate.disabled=false;}finally{d.lock(false);}};
  d.host.querySelector('[data-copy]').onclick=async()=>{try{await navigator.clipboard.writeText(area.value);d.status('Copied. Store it securely.');}catch{area.select();d.status('Copy manually from the selected field.');}};
  d.host.querySelector('[data-saved]').onchange=e=>activate.disabled=!e.target.checked;
  activate.onclick=async()=>{activate.disabled=true;d.lock(true);try{await account.commit(area.value);complete=true;area.value='';d.lock(false);d.close();resolve();}catch(e){d.status(e.message+' Keep this code and retry; do not generate another until you know the result. If activation already took effect, log in with this displayed code.');activate.disabled=false;d.lock(false);}};
 });
}
export async function loginFrostAccount(){const {account}=context;
 const d=dialog('LOGIN WITH FROST ID','<p>Your current local save will be retained in device recovery storage, not merged into this account. Logging in loads this Frost ID’s cloud save.</p><form><label>Secret login code<textarea name="code" rows="3" required autocomplete="off" spellcheck="false"></textarea></label><button type="submit">LOGIN &amp; RESTORE</button></form>');
 return new Promise((resolve,reject)=>{let done=false;d.onClose(()=>{if(!done)reject(Error('Login cancelled.'));});d.host.querySelector('form').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;d.lock(true);try{const p=await account.login(e.target.elements.code.value.trim());done=true;e.target.elements.code.value='';d.lock(false);d.close();resolve(p);}catch(error){d.status(error.message);button.disabled=false;d.lock(false);}};});
}
export function mountAccountSlot(slot){if(!slot||!context)return ()=>{};const {account,store}=context;
 function render(){const s=account.snapshot(),p=store.load(),rank=survivorRank(p?.level||p?.progress?.level||1),bound=s.owned&&s.type==='frost';
  slot.innerHTML=`<h3>ACCOUNT / FROST ID</h3><dl class="frost-details"><dt>Nickname</dt><dd>${esc(s.owned?s.profile?.nickname:p?.nickname||'Not registered')}</dd><dt>Survivor UID</dt><dd>${esc(s.uid)}</dd><dt>Current level</dt><dd>${esc(p?.level||p?.progress?.level||1)} · <span style="color:${rank.color}">${rank.icon} ${rank.title}</span></dd><dt>Account type</dt><dd>${bound?'Frost ID':'Guest'}</dd><dt>Account protection</dt><dd>${bound?'Bound · secret login code':'Not bound'}</dd><dt>Cloud save</dt><dd>${esc(s.status)}</dd><dt>Last successful sync</dt><dd>${esc(s.lastSync?new Date(s.lastSync).toLocaleString():'Not yet synchronized')}</dd></dl><div class="frost-actions">${bound?'<button data-sync>SYNC PROGRESS</button><button data-code>MANAGE LOGIN CODE</button>':'<button data-code>BIND ACCOUNT</button>'}<button data-login>LOGIN WITH FROST ID</button>${s.user?'<button data-logout>LOG OUT</button>':''}</div>${s.conflict?'<div class="frost-conflict"><h4>DEVICE SAVE CONFLICT</h4><p>Choose one complete save. Balances and inventories will never be combined. The replaced local save is kept in recovery storage.</p><button data-local>KEEP THIS DEVICE SAVE</button><button data-cloud>USE CLOUD SAVE</button></div>':''}<p>Automatic local saves and recovery backups remain active. Offline names and identities are provisional until registered. Client saves are unverified and cannot enter competitive rankings.</p><p data-account-status role="status"></p>`;
 }
 async function click(e){const button=e.target.closest('button');if(!button)return;button.disabled=true;try{
  if(button.hasAttribute('data-code'))await protectFrostAccount();
  if(button.hasAttribute('data-login')){await loginFrostAccount();location.reload();}
  if(button.hasAttribute('data-sync'))await account.sync();
  if(button.hasAttribute('data-local')&&confirm('Replace the cloud save with this device’s complete save? No balances will be merged.'))await account.resolve('local');
  if(button.hasAttribute('data-cloud')&&confirm('Load the complete cloud save? Current local progress is retained in recovery storage.')){await account.resolve('cloud');location.reload();}
  if(button.hasAttribute('data-logout')&&confirm(account.snapshot().dirty?'Unsynchronized progress exists. It will be retained locally but is not available on other devices. Log out?':'Log out? Your local save will be retained.')){await account.logout();location.reload();}
 }catch(error){slot.querySelector('[data-account-status]').textContent=error.message;}finally{button.disabled=false;}}
 render();slot.addEventListener('click',click);document.addEventListener('lofiverse:account-changed',render);return()=>{slot.removeEventListener('click',click);document.removeEventListener('lofiverse:account-changed',render);};
}
export function showFrostRankings(onAchievements){
 const {account}=context;
 const categories=[['overall','Overall'],['wealth','Wealth'],['combat','Combat'],['boss','Boss Hunter'],['achievements','Achievements']];
 const metrics={overall:['level','LEVEL'],wealth:['lg_earned','LG EARNED'],combat:['enemies','DEFEATED'],boss:['bosses','BOSSES'],achievements:['achievements','COMPLETED']};
 const number=value=>value!==null&&value!==undefined&&Number.isFinite(Number(value))?Number(value).toLocaleString('en-US'):'—';
 let category='overall',page=0,token=0,rows=[],personal=null,loading=false;
 const d=dialog('GLOBAL FROST RANKINGS',`<nav class="rank-navigation" aria-label="Frost rankings categories">${categories.map(([id,label])=>`<button data-tab="${id}" aria-pressed="false">${frostIcon(id)}<span>${label}</span></button>`).join('')}<button data-existing>${frostIcon('personal')}<span>My Achievements</span></button></nav><div class="rank-content" tabindex="0" aria-label="Scrollable rankings"><div class="rank-caption"><span data-category-title>OVERALL</span><small>GLOBAL SURVIVORS / TOP 100</small></div><p class="rank-disclosure" data-ranking-note>Casual rankings · Player-reported cloud progress.</p><div data-results aria-live="polite" aria-busy="true"></div><nav class="rank-pagination" aria-label="Leaderboard pages" hidden><button data-prev aria-label="Previous 20 survivors">‹ <span>PREVIOUS</span></button><span data-page></span><button data-next aria-label="Next 20 survivors"><span>NEXT</span> ›</button></nav></div>`);
 d.host.classList.add('frost-rankings');
 d.host.querySelector('[data-close]').setAttribute('aria-label','Back to lobby');
 d.host.querySelector('[data-close]').title='Back to lobby';
 const heading=d.host.querySelector('header h2');heading.insertAdjacentHTML('beforebegin','<small class="rank-brand">LOFIVERSE / HALL OF FROST</small>');
 const out=d.host.querySelector('[data-results]'),pagination=d.host.querySelector('.rank-pagination');
 const score=p=>`<strong>${esc(number(p[metrics[category][0]]))}</strong><small>${category==='wealth'?(p.wealth_complete?'LIFETIME LG':'RECORDED LG'):metrics[category][1]}</small>`;
 const emblem=p=>{const rank=survivorRank(p.level);return `<span class="rank-emblem" style="--emblem:${rank.color}" title="${rank.title}" aria-label="${rank.title}">${rank.icon}</span>`;};
 const row=(p,mine=false)=>`<tr class="${p.is_me||mine?'is-me':''}"><td class="rank-position">${esc(p.rank)}</td><th scope="row"><div class="rank-identity">${emblem(p)}<span><b>${esc(p.nickname)}${p.is_me||mine?'<i>YOU</i>':''}</b><small>${esc(p.survivor_uid)}</small></span></div></th><td class="rank-level">LV. ${esc(number(p.level))}<small>${survivorRank(p.level).title}</small></td><td class="rank-xp">${esc(number(p.total_xp))}<small>XP</small></td><td class="rank-score">${score(p)}</td></tr>`;
 const table=(players,mine=false)=>`<div class="rank-table-wrap"><table><caption class="rank-sr-only">${mine?'Your personal ranking':`${categories.find(c=>c[0]===category)[1]} rankings`}</caption><thead><tr><th scope="col">RANK</th><th scope="col">SURVIVOR</th><th scope="col">LEVEL / EMBLEM</th><th scope="col" class="rank-xp">TOTAL XP</th><th scope="col">${metrics[category][1]}</th></tr></thead><tbody>${players.map(p=>row(p,mine)).join('')}</tbody></table></div>`;
 function empty(title,message,retry=false){pagination.hidden=true;out.innerHTML=`<section class="rank-empty">${frostIcon('overall')}<small>HALL OF FROST</small><h3>${title}</h3><p>${message}</p>${retry?'<button data-retry>TRY AGAIN</button>':''}</section>`;}
 function render(){
  const top=rows.filter(p=>Number(p.rank)<=3),rest=rows.filter(p=>Number(p.rank)>=4&&Number(p.rank)<=100),pages=Math.ceil(rest.length/20);
  page=Math.min(page,Math.max(0,pages-1));
  out.innerHTML=`${top.length?`<section class="victory-podium" aria-label="Top three survivors">${top.map(p=>`<article class="victory-place place-${Number(p.rank)} ${p.is_me?'is-me':''}" aria-label="Rank ${esc(p.rank)}: ${esc(p.nickname)}">${frostTrophy(Number(p.rank))}<div class="victory-name">${emblem(p)}<strong>${esc(p.nickname)}</strong>${p.is_me?'<i>YOU</i>':''}<small>LEVEL ${esc(number(p.level))} · ${survivorRank(p.level).title}</small></div><div class="victory-plinth"><b class="victory-position">0${esc(p.rank)}</b><div class="victory-score">${score(p)}</div>${category==='overall'?`<small>${esc(number(p.total_xp))} TOTAL XP</small>`:''}</div></article>`).join('')}</section>`:''}${personal?`<section class="personal-ranking"><h3>${frostIcon('personal')}YOUR RANKING</h3>${table([personal],true)}</section>`:''}${rest.length?`<section class="rank-roster"><h3>SURVIVOR STANDINGS <small>${Number(rest[page*20].rank)}–${Number(rest[Math.min(rest.length-1,page*20+19)].rank)}</small></h3>${table(rest.slice(page*20,page*20+20))}</section>`:''}`;
  pagination.hidden=pages<=1;d.host.querySelector('[data-prev]').disabled=page===0;d.host.querySelector('[data-next]').disabled=page>=pages-1;d.host.querySelector('[data-page]').textContent=`${page+1} / ${pages}`;
 }
 async function load(){
  const ticket=++token,selected=category;loading=true;page=0;rows=[];personal=null;pagination.hidden=true;out.setAttribute('aria-busy','true');
  for(const b of d.host.querySelectorAll('[data-tab]'))b.setAttribute('aria-pressed',String(b.dataset.tab===category));
  d.host.querySelector('[data-category-title]').textContent=categories.find(c=>c[0]===category)[1].toUpperCase();
  d.host.querySelector('[data-ranking-note]').textContent=category==='wealth'?'Casual · Player-reported LG earned. Partial records exclude older unrecorded earnings.':'Casual rankings · Player-reported cloud progress. Missing historical statistics are not estimated.';
  out.innerHTML='<div class="rank-loading" role="status">Gathering survivor standings…</div>';
  try{
   // Read the existing five protected pages; only regroup their real rows for presentation.
   const first=await account.rankings(selected,0);
   if(ticket!==token||!d.host.isConnected)return;
   if(!first.enabled){empty('The hall awaits its champions','Global rankings are not available yet. Your survivor progress is safe.');return;}
   const results=[first];
   for(let serverPage=1;serverPage<5&&results.at(-1).rows.length===20;serverPage++){
    const next=await account.rankings(selected,serverPage);
    if(ticket!==token||!d.host.isConnected)return;
    if(!next.enabled){empty('Standings are taking a break','Check back soon. Your survivor progress is safe.');return;}
    results.push(next);
   }
   rows=[...new Map(results.flatMap(r=>r.rows).filter(p=>Number(p.rank)>=1&&Number(p.rank)<=100).map(p=>[Number(p.rank),p])).values()].sort((a,b)=>Number(a.rank)-Number(b.rank));personal=first.personal;
   if(rows.length||personal)render();else empty('No standings yet','Bound Frost ID survivors appear after an eligible cloud save. Unrecorded statistics are not estimated.');
  }catch{if(ticket===token&&d.host.isConnected)empty('Standings unavailable','We couldn’t load the rankings. Check your connection and try again.',true);}
  finally{if(ticket===token){loading=false;out.setAttribute('aria-busy','false');}}
 }
 let lastSync=account.snapshot().lastSync,refreshTimer;
 const refreshAfterSync=()=>{const next=account.snapshot().lastSync;if(next&&next!==lastSync){lastSync=next;clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>{if(d.host.isConnected)void load();},300);}};
 document.addEventListener('lofiverse:account-changed',refreshAfterSync);
 d.onClose(()=>{token++;clearTimeout(refreshTimer);document.removeEventListener('lofiverse:account-changed',refreshAfterSync);});
 d.host.addEventListener('click',e=>{
  const tab=e.target.closest('[data-tab]');if(tab&&tab.dataset.tab!==category){category=tab.dataset.tab;void load();}
  if(e.target.closest('[data-retry]')&&!loading)void load();
  if(e.target.closest('[data-prev]')&&!loading&&page>0){page--;render();d.host.querySelector('.rank-roster')?.scrollIntoView({block:'start'});}
  if(e.target.closest('[data-next]')&&!loading&&!d.host.querySelector('[data-next]').disabled){page++;render();d.host.querySelector('.rank-roster')?.scrollIntoView({block:'start'});}
  if(e.target.closest('[data-existing]')){d.close();onAchievements?.();}
 });void load();
}
