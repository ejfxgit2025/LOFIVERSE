// Share the right-hand HUD lane without moving the established HUD markup.
// Actual card/topbar heights (including wrapped mobile hints) own the spacing.
const owners=new WeakMap();
export function createEquipmentHudSpacing({root,host,card,resizeObserver=globalThis.ResizeObserver}={}){
 if(!root||!card)return {update(){},dispose(){}};
 const previous=owners.get(root);if(previous){previous.dispose();if(previous.host!==host)previous.host?.remove?.();}
 const topbar=root.querySelector?.('.survival-topbar');let disposed=false;
 function update(){if(disposed)return;
  const bar=topbar?.getBoundingClientRect?.(),frame=root.getBoundingClientRect?.();
  if(bar&&frame&&bar.height>0)root.style?.setProperty('--context-hud-top',`${Math.max(60,bar.bottom-frame.top+8)}px`);
  const height=host?.hidden||card.hidden?0:card.getBoundingClientRect?.().height||0;
  root.style?.setProperty('--equipment-hud-clearance',`${height>0?height+8:0}px`);
 }
 const observer=resizeObserver?new resizeObserver(update):null;observer?.observe(card);if(topbar)observer?.observe(topbar);
 globalThis.addEventListener?.('resize',update);
 const owner={host,update,dispose(){if(disposed)return;disposed=true;observer?.disconnect();globalThis.removeEventListener?.('resize',update);
  if(owners.get(root)===owner){owners.delete(root);root.style?.removeProperty('--equipment-hud-clearance');root.style?.removeProperty('--context-hud-top');}}};
 owners.set(root,owner);return owner;
}
export function ammoFeedbackState({equipped=false,energy=0,reserve=0,reloading=false,mobile=false}={}){
 if(!equipped)return {text:'',kind:'',reload:false};
 if(reloading)return {text:'RELOADING...',kind:'reloading',reload:false};
 if(energy>0)return {text:'',kind:'',reload:false};
 if(reserve>0)return {text:mobile?'RELOAD · TAP ↻':'RELOAD [R]',kind:'reload',reload:true};
 return {text:'NO AMMO',kind:'empty',reload:false};
}
