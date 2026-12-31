// Recovery-event work only. No stat scaling, new actors, timers or frame loop.
// Templates are weighted as whole groups, keeping regional identities deliberate.
const groups={
 roadside:[['runner'],['runner','runner'],['runner','wolf'],['runner','toxic']],
 radio:[['runner'],['runner','runner'],['runner','toxic'],['runner','armored']],
 town:[['runner','runner'],['runner','runner','runner'],['runner','runner','toxic'],['runner','toxic','wolf','runner'],['runner','toxic','armored','runner','toxic']],
 forest:[['wolf'],['wolf','wolf'],['wolf','runner','wolf'],['wolf','runner','toxic','wolf'],['wolf','bear','runner']],
 military:[['armored'],['armored','toxic'],['armored','toxic','runner'],['armored','toxic','wolf','armored'],['armored','armored','toxic','runner','toxic']],
 // Existing one-enemy cap: keep the King identity without inventing escorts.
 peaks:[['runner'],['king'],['toxic'],['king'],['king']],
};
const weights=[ [30,55,10,4,1], [20,35,25,15,5], [15,20,30,25,10], [12,15,28,25,20] ];
export const encounterKey=types=>types.slice().sort().join(',');
export function encounterAllowedType(region,type){
 return !!groups[region]?.some(group=>group.includes(type));
}
export function recoveryEncounter(region,level=1,previous=[],random=null,generation=0){
 if(region.permanent||!groups[region.id])return [];
 const tier=level>=20?3:level>=10?2:level>=5?1:0;
 const choices=groups[region.id].map((types,i)=>({types,weight:weights[tier][i]}))
  .filter(c=>c.types.length<=region.caps[2]);
 const alternatives=choices.filter(c=>encounterKey(c.types)!==encounterKey(previous));
 const pool=alternatives.length?alternatives:choices;
 if(!pool.length)return [];
 // Stable at a given saved boundary, even if the last autosave preceded
 // recovery completion. Leaving, dying and reloading cannot reroll a cycle.
 let seed=2166136261;
 for(const char of `${region.id}:${generation}:${encounterKey(previous)}`)seed=Math.imul(seed^char.charCodeAt(0),16777619)>>>0;
 const sample=random?random():((Math.imul(seed^seed>>>16,2246822507)>>>0)/4294967296);
 let roll=Math.max(0,Math.min(.999999,sample))*pool.reduce((sum,c)=>sum+c.weight,0);
 for(const c of pool){roll-=c.weight;if(roll<0)return c.types.slice();}
 return pool.at(-1).types.slice();
}
