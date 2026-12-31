import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderFieldNotes,renderAchievements,ACHIEVEMENT_ICONS,JOURNAL_CATEGORIES} from '../src/survival/journal/dossier-view.js';
import {freshJournal,REGION_IDS} from '../src/survival/journal/journal-state.js';
import {ACHIEVEMENTS} from '../src/survival/journal/achievement-config.js';
import {INFECTION_REGIONS,INFECTION_COLORS} from '../src/survival/infection/infection-config.js';

test('field records render saved statistics, all destinations and permanent safety without changing data',()=>{
 const journal=freshJournal();Object.assign(journal,{seconds:7380,defeats:137,clears:12,deaths:7,hoopsRuns:19,hoopsBaskets:33,hoopsBest:42,launches:9,bosses:{bear:3,king:2},regions:{town:true,forest:true,military:true,peaks:true},regionClears:{town:6}});
 const save={journal,checkpoint:{infection:{regions:[{id:'town',infection:0},{id:'forest',infection:25},{id:'military',infection:55},{id:'peaks',infection:90}]}}};
 const before=JSON.stringify(save),html=renderFieldNotes(save);
 for(const text of ['SURVIVAL RECORD','ACTIVITY RECORD','EXPLORATION RECORD','2h 3m','137','4 / 8 destinations discovered','0%','25%','55%','90%'])assert.ok(html.includes(text),text);
 for(const id of REGION_IDS)assert.ok(html.includes(INFECTION_REGIONS[id].name));
 for(const color of Object.values(INFECTION_COLORS))assert.ok(html.includes(color));
 assert.equal((html.match(/PERMANENT SAFE ZONE/g)||[]).length,2);
 assert.equal(JSON.stringify(save),before);
 assert.doesNotThrow(()=>renderFieldNotes({journal,checkpoint:null}));
 assert.doesNotThrow(()=>renderFieldNotes({journal,checkpoint:{}}));
 assert.match(renderFieldNotes({journal,checkpoint:null}),/UNRECORDED/);
});

test('all 25 medals have individual icons, real rewards, receipt-aware states and working category views',()=>{
 const profile={survivorSave:{journal:freshJournal(),achievements:{'first-steps':{xp:20,gold:5}}}};
 profile.survivorSave.journal.defeats=3;
 const before=JSON.stringify(profile),html=renderAchievements(profile);
 assert.equal(Object.keys(ACHIEVEMENT_ICONS).length,25);assert.equal(new Set(Object.values(ACHIEVEMENT_ICONS)).size,25);
 assert.equal((html.match(/class="commendation is-/g)||[]).length,25);
 assert.match(html,/1 <span>\/ 25 UNLOCKED<\/span>/);assert.match(html,/is-earned/);assert.match(html,/is-progress/);assert.match(html,/is-locked/);
 for(const a of ACHIEVEMENTS){assert.ok(html.includes(a.name));assert.ok(html.includes(`+${a.xp} `));assert.ok(html.includes(`+${a.gold.toLocaleString('en-US')} `));}
 for(const category of JOURNAL_CATEGORIES.slice(1))assert.equal((renderAchievements(profile,category).match(/class="commendation is-/g)||[]).length,ACHIEVEMENTS.filter(a=>a.category===category).length);
 assert.equal(JSON.stringify(profile),before);
});

test('dossier styles remain Journal-only with full-frame layout and short-landscape handling',()=>{
 const css=readFileSync('src/survival/journal/dossier.css','utf8');
 assert.match(css,/\.survivor-journal \.journal-panel\{[^}]*width:100%;height:100%/);
 assert.match(css,/@media\(max-height:500px\)/);
 assert.match(css,/min-height:44px/);assert.match(css,/overflow-y:auto;overflow-x:hidden/);
 assert.doesNotMatch(css,/\.survivor-settings/);
 const ui=readFileSync('src/survival/journal/journal-ui.js','utf8');
 assert.match(ui,/filters.hidden=page!=='achievements'/);assert.match(ui,/JOURNAL_CATEGORIES.includes\(filter.dataset.filter\)/);
 assert.match(ui,/filter\(item=>!item.closest\('\[hidden\]'\)\)/);
});
