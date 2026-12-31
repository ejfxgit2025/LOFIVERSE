import {ACHIEVEMENTS} from './achievement-config.js';
import {frostIcon} from '../../ui/frost-ranking-art.js';
import {achievementValue,REGION_IDS} from './journal-state.js';
import {INFECTION_REGIONS,INFECTION_COLORS,infectionThreat} from '../infection/infection-config.js';

const n=v=>Math.floor(v||0).toLocaleString('en-US');
const duration=s=>`${Math.floor((s||0)/3600)}h ${Math.floor((s||0)%3600/60)}m`;
// Local linework only: no new asset or gameplay data. Each commendation has its own insignia.
const paths={
 footprints:'M7 4v5m-2-3h4m6 8v5m-2-3h4M5 12l4 2m6-9 4 2',
 route:'M4 18l5-12 6 12 5-12M4 18h4m8-12h4',
 compass:'M12 2v3m0 14v3M2 12h3m14 0h3M16 8l-3 5-5 3 3-5Z',
 perimeter:'M4 19V5h16v14M8 5v5m8-5v5M8 19v-5h8v5',
 peaks:'M2 19 9 5l4 8 3-5 6 11ZM6 11h6m2 1h4',
 flag:'M5 21V3l14 2-3 5 3 4-14-2',
 line:'M3 17h18M5 17V7h4v10m6 0V7h4v10M9 10h6',
 fortress:'M3 20V7h4v3h3V5h4v5h3V7h4v13ZM10 20v-5h4v5',
 shield:'M12 3 4 6v6l3 5 5 4 5-4 3-5V6ZM8 12l3 3 5-6',
 veteran:'M12 3 4 6v6l8 9 8-9V6ZM8 9l4 3 4-3m-8 5 4 3 4-3',
 horde:'M5 4v4m7-4v4m7-4v4M3 12h18M5 16v4m7-4v4m7-4v4',
 wolf:'M4 4l7 4h2l7-4-1 12-7 5-7-5ZM8 12h1m6 0h1m-6 4h4',
 armour:'M12 2 4 6v8l8 8 8-8V6ZM13 4l-4 7 6 2-4 7',
 clean:'M8 3h8m-6 0v6l-6 9v3h16v-3l-6-9V3M7 15h10',
 bearEye:'M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12ZM12 9v6m-3-3h6',
 kingEye:'M3 15V7l5 4 4-7 4 7 5-4v8ZM5 19h14',
 guardian:'M12 2 3 6v7l9 9 9-9V6ZM8 9l4-3 4 3v6l-4 3-4-3Z',
 crownFall:'M3 5l5 4 4-6 4 6 5-4-2 10H5ZM5 20l14-3',
 clock:'M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Zm0 3v6l4 2',
 winter:'M12 2v20M3 7l18 10M3 17 21 7M8 4l4 3 4-3M8 20l4-3 4 3',
 rank3:'M5 11l7-7 7 7M5 18l7-7 7 7',
 rank6:'M4 9l8-7 8 7M4 15l8-7 8 7M4 21l8-7 8 7',
 upgrade:'M14 3a6 6 0 0 0-7 7l-5 8 4 4 8-8a6 6 0 0 0 7-7l-5 4-3-3Z',
 basket:'M3 5h18M5 5l3 15h8l3-15M6 10h12M7 15h10M9 5l6 15M15 5 9 20',
 launch:'M3 16l18-9-6 14-3-8-9 3Zm9-3 9-6M3 21l4-4',
 skull:'M6 16v-3a8 8 0 1 1 12 0v3h-3v5H9v-5ZM8 10h1m6 0h1M12 16v5',
 pin:'M12 22s8-8 8-13a8 8 0 0 0-16 0c0 5 8 13 8 13Zm0-16v6m-3-3h6',
 trophy:'M7 3h10v7l-5 5-5-5ZM7 5H3v5l5 2m9-7h4v5l-5 2M12 15v5m-5 1h10',
};
const insignia=['footprints','route','compass','perimeter','peaks','flag','line','fortress','shield','veteran','horde','wolf','armour','clean','bearEye','kingEye','guardian','crownFall','clock','winter','rank3','rank6','upgrade','basket','launch'];
export const ACHIEVEMENT_ICONS=Object.freeze(Object.fromEntries(ACHIEVEMENTS.map((a,i)=>[a.id,insignia[i]])));
const icon=key=>`<svg class="dossier-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[key]||paths.compass}"/></svg>`;
export const JOURNAL_CATEGORIES=Object.freeze(['All',...new Set(ACHIEVEMENTS.map(a=>a.category))]);
const sectionHeading=(index,title,subtitle)=>`<header class="record-heading"><span>${index}</span><div><h3>${title}</h3><p>${subtitle}</p></div></header>`;
const stats=items=>`<dl class="record-stats">${items.map(([key,label,value])=>`<div>${icon(key)}<dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>`;

export function renderFieldNotes(save){
 const j=save.journal,discovered=REGION_IDS.filter(id=>j.regions[id]).length;
 return `<div class="field-records"><section class="record-survival">${sectionHeading('01','SURVIVAL RECORD','Endurance / combat / consequence')}${stats([
 ['clock','ACTIVE TIME',duration(j.seconds)],['shield','ENEMIES DEFEATED',n(j.defeats)],['flag','REGIONAL CLEARS',n(j.clears)],['bearEye','BOSS ENCOUNTERS',n((j.bosses.bear||0)+(j.bosses.king||0))],['skull','DEATHS',n(j.deaths)],
 ])}<div class="record-footnote"><b>ENCOUNTER LEDGER</b><div class="journal-enemies">${['runner','wolf','armored','toxic','bear','king'].map(type=>`<span>${type.toUpperCase()} <strong>${n(j.enemies[type])}</strong></span>`).join('')}</div></div></section>
 <section class="record-activity">${sectionHeading('02','ACTIVITY RECORD','Court logs / transit manifests')}${stats([
 ['basket','FROSTHOOPS RUNS',n(j.hoopsRuns)],['trophy','BASKETS SCORED',n(j.hoopsBaskets)],['rank3','BEST SCORE',n(j.hoopsBest)],['launch','FROSTLAUNCH TRIPS',n(j.launches)],
 ])}<p class="record-footnote">Total Hoops score <b>${n(j.hoopsScore)}</b> · Courts <b>${n(Object.keys(j.courts).length)}/3</b> · Launch stations <b>${n(Object.keys(j.launchStations).length)}/7</b></p></section>
 <section class="record-exploration">${sectionHeading('03','EXPLORATION RECORD',`${discovered} / ${REGION_IDS.length} destinations discovered`)}<div class="exploration-key">INFECTION ${Object.entries(INFECTION_COLORS).map(([label,color])=>`<span style="--threat:${color}"><i></i>${label}</span>`).join('')}<small>Checkpoint readings</small></div><div class="dossier-locations">${REGION_IDS.map((id,i)=>{
 const r=INFECTION_REGIONS[id],visited=!!j.regions[id],world=save.checkpoint?.infection?.regions?.find(row=>row.id===id);
 const infection=r.permanent?0:visited&&Number.isFinite(world?.infection)?world.infection:null;
 const threat=infection===null?null:infectionThreat(infection),color=INFECTION_COLORS[threat]||'#738797';
 return `<article class="dossier-location ${visited?'is-visited':''} ${r.permanent?'is-permanent':''}" style="--threat:${color}"><span class="location-index">${String(i+1).padStart(2,'0')}</span><div class="location-name"><h4>${r.name}</h4><span>${visited?'DISCOVERED':'NOT VISITED'}${r.permanent?' · PERMANENT SAFE ZONE':''}</span></div><div class="location-reading"><strong><i></i>${infection===null?'—':`${infection}%`}</strong><span>${r.permanent?'SAFE':infection===null?'UNRECORDED':`${threat.toUpperCase()} INFECTION`}</span></div><div class="location-clears"><strong>${n(j.regionClears[id])}</strong><span>CLEARS</span></div></article>`;
 }).join('')}</div></section></div><p class="record-disclaimer">LOCAL FIELD ARCHIVE · Recorded gameplay only. Earlier unrecorded activity is not estimated.</p>`;
}

export function renderAchievements(profile,category='All'){
 const receipts=profile.survivorSave.achievements||{},complete=ACHIEVEMENTS.filter(a=>receipts[a.id]).length;
 const visible=ACHIEVEMENTS.filter(a=>category==='All'||a.category===category);
 return `<section class="commendation-summary"><div class="summary-seal">${icon('trophy')}</div><div><small>YOUR SURVIVOR LEGACY</small><h3>${complete} <span>/ ${ACHIEVEMENTS.length} UNLOCKED</span></h3><p>Every milestone earned in the frost.</p></div><div class="summary-progress"><strong>${Math.round(complete/ACHIEVEMENTS.length*100)}<small>%</small></strong><progress aria-label="Overall achievement completion" max="${ACHIEVEMENTS.length}" value="${complete}"></progress></div></section><div class="achievement-list">${visible.map(a=>{
 const done=!!receipts[a.id],value=done?a.target:Math.min(a.target,achievementValue(profile,a.metric)),state=done?'earned':value>0?'progress':'locked';
 return `<article class="commendation is-${state}"><div class="commendation-medal">${icon(ACHIEVEMENT_ICONS[a.id])}<span>${String(ACHIEVEMENTS.indexOf(a)+1).padStart(2,'0')}</span><i class="medal-state">${done?frostIcon('personal'):frostIcon('lock')}</i></div><div class="commendation-detail"><div class="commendation-meta"><small>${a.category}</small><span>${done?'✓ UNLOCKED':value>0?'LOCKED · IN PROGRESS':'LOCKED'}</span></div><h3>${a.name}</h3><div class="commendation-counter"><span>${n(value)} / ${n(a.target)}${a.metric==='seconds'?' active seconds':''}</span><b>${Math.floor(value/a.target*100)}%</b></div><progress aria-label="${a.name}" max="${a.target}" value="${value}"></progress><div class="commendation-rewards"><span>+${n(a.xp)} <b>XP</b></span><span>+${n(a.gold)} <b>LG</b></span><small>${done?'REWARDED':'REWARD'}</small></div></div></article>`;
 }).join('')}</div>`;
}
