// One transient themed status line, bounded queue and per-key spam guards.
export function createInfectionFeedback({doc=globalThis.document,now=()=>Date.now()}={}){
 const el=doc?.createElement?.('div');
 if(el){el.className='infection-feedback';el.hidden=true;el.setAttribute('role','status');el.setAttribute('aria-live','polite');doc.querySelector?.('#survival')?.appendChild(el);}
 const recent=new Map(),queue=[];let timer=0,closed=false;
 function show(){
  if(closed||!el||!queue.length)return;
  el.textContent=queue.shift();el.hidden=false;
  timer=setTimeout(()=>{el.hidden=true;timer=0;show();},3400);
 }
 return {notify(event){
  if(closed)return;const key=`${event.region}:${event.kind}`,t=now();
  if(t-(recent.get(key)??-Infinity)<(event.kind==='enter'?90000:15000))return;
  recent.set(key,t);if(queue.length<4)queue.push(event.text);if(!timer)show();
 },suspend(){clearTimeout(timer);timer=0;queue.length=0;if(el)el.hidden=true;},
 dispose(){closed=true;clearTimeout(timer);queue.length=0;recent.clear();el?.remove();}};
}
