import {readHeaderProfile} from './lobby-header.js';
// Display only. Exact balances, no parallel counters and no frame-loop polling.
export function mountSurvivalProgression(root){
  const gold=root?.querySelector('#survival-gold'),xp=root?.querySelector('#survival-xp');
  const level=root?.querySelector('#survival-level'),next=root?.querySelector('#survival-xp-next'),bar=root?.querySelector('#survival-xp-progress'),toast=root?.querySelector('#survival-level-up');
  const format=new Intl.NumberFormat('en-US');let previous=null,phase4=false,timer=0;
  function value(node,next,before,label){
    if(!node||next===before)return;
    node.textContent=format.format(next);node.setAttribute('aria-label',`${format.format(next)} ${label}`);
    if(before!==undefined&&next>before&&!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      node.animate?.([{transform:'translateY(1px)',opacity:.65},{transform:'translateY(0)',opacity:1}],{duration:280,easing:'ease-out'});
  }
  return {update(profile){
    const p=readHeaderProfile(profile);
    value(gold,p.gold,previous?.gold,'LG');value(xp,p.xp,previous?.xp,'XP');
    if(level)level.textContent=`LEVEL ${String(p.level).padStart(2,'0')}`;
    if(next)next.textContent=`/ ${format.format(p.xpRequired)} XP`;
    if(bar){bar.max=p.xpRequired;bar.value=p.xp;bar.setAttribute('aria-valuetext',`${p.xp} of ${p.xpRequired} XP to level ${p.level+1}`);}
    if(toast&&phase4&&p.level>(previous?.level??p.level)&&root?.classList?.contains?.('is-playing')){
      toast.querySelector('[data-level-up]').textContent=`LEVEL ${String(p.level).padStart(2,'0')}`;
      toast.hidden=false;toast.classList.remove('is-leveling');void toast.offsetWidth;toast.classList.add('is-leveling');
      clearTimeout(timer);timer=setTimeout(()=>{toast.hidden=true;toast.classList.remove('is-leveling');},3600);
    }
    phase4=Boolean(profile?.survivorProgress);previous=p;
  },snapshot:()=>previous,dispose(){clearTimeout(timer);if(toast)toast.hidden=true;}};
}
