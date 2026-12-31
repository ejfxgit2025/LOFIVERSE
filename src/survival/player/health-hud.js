const cross='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9.2 3.4h5.6v5.8h5.8v5.6h-5.8v5.8H9.2v-5.8H3.4V9.2h5.8z"/></svg>';

// Static markup for the Survival health HUD: bar, regen chip, floating combat
// feedback, wound overlay and a full-screen damage vignette. All state updates
// go through update(); the markup itself never changes.
export function healthHudMarkup(){
  return `<div class="health-hud-bar" role="progressbar" aria-label="Health" aria-valuemin="0" aria-valuemax="100" aria-valuenow="100">
    <span class="health-hud-icon" aria-hidden="true">${cross}</span>
    <span class="health-hud-track"><span class="health-hud-ghost"></span><span class="health-hud-fill"></span></span>
    <span class="health-hud-value"><span class="health-hud-current">100</span><small>/ 100</small></span>
  </div>
  <span class="health-hud-regen" hidden aria-live="polite">REGENERATING</span>
  <div class="health-hud-floats" aria-live="polite"></div>
  <div class="health-hud-death" hidden role="alert">
    <p class="health-hud-death-title">WOUNDED</p>
    <p class="health-hud-death-copy">Recovering at B-01 Survivor Base…</p>
  </div>
  <div class="health-hud-vignette" aria-hidden="true"></div>`;
}

// DOM owner of the health HUD. Reuses the frost equipment surface language:
// quiet charcoal panels, ice borders, tabular numerals, safe-area aware.
export function createHealthHud({doc=document,mobile=false}={}){
  const root=doc?.createElement?.('div');
  if(root){
    root.className='health-hud';
    if(mobile)root.classList.add('is-mobile');
    root.hidden=true;
    root.innerHTML=healthHudMarkup();
    doc?.querySelector?.('#survival')?.appendChild(root);
  }
  const bar=root?.querySelector('.health-hud-bar'),fill=root?.querySelector('.health-hud-fill'),
    ghost=root?.querySelector('.health-hud-ghost'),current=root?.querySelector('.health-hud-current'),
    value=root?.querySelector('.health-hud-value'),regen=root?.querySelector('.health-hud-regen'),
    floats=root?.querySelector('.health-hud-floats'),death=root?.querySelector('.health-hud-death'),
    vignette=root?.querySelector('.health-hud-vignette');
  let lastPercent=-1,ghostPercent=100,shown=false,lowFlashing=false;
  function update({current:hp,max=100,dead=false,regenerating=false}={}){
    if(!root)return;
    const percent=Math.max(0,Math.min(100,max>0?hp/max*100:0));
    const visible=!dead||true; // bar stays visible; the overlay takes focus on death
    root.hidden=!visible;
    if(!shown){shown=true;}
    // Trailing ghost bar only ever falls; heals snap the fill directly.
    if(percent>ghostPercent)ghostPercent=percent;
    else if(percent<ghostPercent)ghostPercent=percent;
    if(percent!==lastPercent){
      lastPercent=percent;
      if(fill)fill.style.width=`${percent}%`;
      if(current)current.textContent=String(Math.round(hp));
      bar?.setAttribute('aria-valuenow',String(Math.round(hp)));
      bar?.classList.toggle('is-low',percent<=25&&!dead);
      bar?.classList.toggle('is-mid',percent>25&&percent<=55&&!dead);
      bar?.classList.toggle('is-dead',dead);
      value?.classList.toggle('is-low',percent<=25&&!dead);
    }
    if(ghost)ghost.style.width=`${ghostPercent}%`;
    const flashing=percent<=25&&!dead;
    if(flashing!==lowFlashing){lowFlashing=flashing;root.classList.toggle('is-low-health',flashing);}
    if(regen)regen.hidden=!regenerating||dead;
    root.classList.toggle('is-regenerating',Boolean(regenerating)&&!dead);
    if(death)death.hidden=!dead;
    root.classList.toggle('is-dead',dead);
  }
  // Rising combat feedback, e.g. "+25 HP". Detached automatically.
  function float(text,kind='heal'){
    if(!floats)return;
    const node=doc.createElement('span');
    node.className=`health-hud-float is-${kind}`;
    node.textContent=text;
    floats.appendChild(node);
    node.addEventListener('animationend',()=>node.remove());
    setTimeout(()=>node.remove(),2400);
  }
  function flashDamage(){
    if(!vignette)return;
    vignette.classList.remove('is-flash');
    // Restart the CSS animation even when hits land on consecutive frames.
    void vignette.offsetWidth;
    vignette.classList.add('is-flash');
  }
  function suspend(){if(root){root.hidden=true;shown=false;}}
  function dispose(){
    root?.remove();
  }
  return {element:root,update,float,flashDamage,suspend,dispose,
    snapshot:()=>({visible:shown,current:lastPercent,dead:root?.classList.contains('is-dead')===true})};
}
