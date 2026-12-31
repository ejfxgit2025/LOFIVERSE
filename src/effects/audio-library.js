// Original procedural material only. No recordings, borrowed melodies or network URLs.
// Mono 22.05 kHz buffers are synthesized lazily and cached by the shared mixer.
export const AUDIO_RATE=22050;
export const WEAPON_SOUNDS=Object.freeze({
 'frost-viper':[1400,180,.13,.40,3200], 'frost-rage':[220,55,.24,.58,850],
 'frost-cryo':[2600,1900,.28,.24,5100], 'frost-havoc':[100,30,.55,.65,420],
 'frost-reaper':[380,150,.12,.42,2400], 'titan':[170,45,.25,.55,1300],
});
export const ENGINE_PITCH=Object.freeze({frost:90,titan:42,defender:62,crusher:36,raider:112});
const ENGINE_TIMBRES={frost:[3,.035,.04],defender:[2,.045,.06],raider:[4,.05,.035],crusher:[1.5,.065,.1],titan:[.5,.075,.08]};
export const ENEMY_PITCH=Object.freeze({runner:180,armored:78,wolf:260,toxic:130,bear:47,king:92});
const recipes={click:[700,320,.075,.12,0],transition:[400,950,.18,.1,1400],confirm:[750,1200,.24,.16,0],
 purchase:[1200,1800,.38,.22,2000],notification:[820,940,.2,.12,0],achievement:[950,1500,.6,.18,0],level:[650,1900,.65,.2,0],region:[540,1400,.7,.19,0],
 step:[95,45,.16,.08,1600],jump:[180,310,.18,.09,900],land:[110,42,.28,.19,900],breath:[110,90,.65,.025,650],
 damage:[170,70,.25,.18,1100],heal:[480,980,.35,.13,0],death:[130,28,.9,.22,500],
 swap:[450,900,.13,.09,1800],recharge:[220,1400,.55,.12,2300],empty:[180,100,.08,.09,2100],impact:[330,85,.16,.16,1800],
 coin:[2100,2800,.2,.1,0],pickup:[620,1560,.25,.13,1300],start:[85,160,.65,.14,450],shutdown:[100,28,.55,.13,360],
 brake:[800,180,.35,.09,1700],collision:[120,32,.4,.23,850],discover:[880,1320,.3,.1,0],select:[520,760,.18,.09,1600],
 deploy:[190,620,.3,.12,1500],launch:[96,42,.6,.3,2000],retract:[320,160,.28,.08,900],
 bounce:[200,58,.18,.2,650],release:[240,190,.15,.07,1200],rim:[1180,860,.3,.1,0],board:[300,170,.15,.13,850],
 swish:[80,60,.3,.02,2100],score:[784,1175,.4,.13,0],combo:[660,990,.25,.1,0],tick:[880,880,.08,.06,0],buzzer:[220,210,.7,.12,0],complete:[523,1047,.7,.13,0]};
export function makeAudioBuffer(ctx,id){
 const music=id==='music-lobby'||id==='music-boss';
 let r=WEAPON_SOUNDS[id]||recipes[id];
 if(id.startsWith('enemy-')){const [,type,action]=id.split('-'),f=ENEMY_PITCH[type]||130;r=[f, f*(action==='death'?.28:action==='attack'?1.5:.65),action==='roar'?1.4:.45,.18,action==='step'?700:380];}
 const engine=id.startsWith('engine-');
 const loop=engine||['wind','snow','sleet','forest','machinery','engine','glide','idle','charge','travel'].includes(id);
 if(!r&&!music&&!loop)r=recipes.notification;
 const seconds=music?16:loop?2:r[2],n=Math.ceil(seconds*AUDIO_RATE);
 const buffer=ctx.createBuffer(1,n,AUDIO_RATE),out=buffer.getChannelData(0);
 let seed=0x517cc1,low=0,phase=0;
 const noise=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/2147483648-1;};
 // An original, sparse D-minor winter texture; boss uses a distinct pulse and darker register.
 const pitches=music?(id==='music-boss'?[73.416,87.307,110,130.813]:[146.832,174.614,220,261.626]):null;
 for(let i=0;i<n;i++){
  const t=i/AUDIO_RATE;
  if(music){const edge=Math.min(1,t/1.5,(seconds-t)/1.5);let v=0;
   for(let j=0;j<4;j++)v+=Math.sin(2*Math.PI*pitches[j]*t+Math.sin(t*.31+j)*.15)*(.023/(j+1))*(.7+.3*Math.sin(t*.4+j));
   const beat=t%(id==='music-boss'?.5:2);v+=Math.sin(2*Math.PI*(id==='music-boss'?48:293.665)*t)*Math.exp(-beat*(id==='music-boss'?20:4))*.035;
   out[i]=v*Math.max(0,edge);continue;
  }
  const white=noise();low+=.12*(white-low);
  if(loop){
   const gust=.7+.25*Math.sin(t*Math.PI);
   const h=ENGINE_TIMBRES[id.slice(7)]||ENGINE_TIMBRES.defender;
   out[i]=engine||id==='engine'?(.12*Math.sin(t*2*Math.PI*60)+h[1]*Math.sin(t*2*Math.PI*60*h[0])+low*h[2]):
    id==='machinery'||id==='idle'?(.06*Math.sin(t*2*Math.PI*60)+.025*Math.sin(t*2*Math.PI*120)+low*.04):
    id==='charge'?(.07*Math.sin(t*2*Math.PI*(110+t*90))+low*.03):
    id==='sleet'?white*.08*(Math.sin(t*117)> .75?1:.04):
    id==='snow'?low*.055:id==='forest'?low*.12+Math.sin(t*2*Math.PI*720)*.002:
    low*(id==='travel'?.28:.17)*gust;
   continue;
  }
  const [f0,f1,duration,level,filter]=r;
  phase+=2*Math.PI*(f0*Math.pow(f1/f0,t/duration))/AUDIO_RATE;
  const env=Math.min(1,t/.006)*Math.pow(Math.max(0,1-t/duration),2);
  const grit=filter?(filter>1800?white-low:low):0;
  const metallic=id==='rim'||id==='coin'||id==='frost-cryo';
  out[i]=(Math.sin(phase)*.65+(metallic?Math.sin(phase*2.71)*.2:grit*.9))*env*level;
 }
 return buffer;
}
