export function cancelled(){const error=new Error('Streaming work cancelled');error.name='AbortError';return error;}
// Cooperative CPU work. Callbacks run inside pump's measured budget, never in
// an unmeasured promise continuation. One texture upload is an indivisible unit.
export function createFrameWorkQueue({budgetMs=2,now=()=>performance.now(),wake=()=>{},cachePriorities=false}={}){
 const queue=[],service=['terrain','terrain','scenery','terrain','scenery','detail','background'];
 let closed=false,sequence=0,frames=0,steps=0,maxSliceMs=0,overruns=0,cursor=0;
 const priorityOf=job=>{
  if(cachePriorities&&job.priorityFrame===frames)return job.cachedPriority;
  const value=typeof job.priority==='function'?job.priority():job.priority;
  const priority=Number.isFinite(value)?value:0;
  if(cachePriorities){job.priorityFrame=frames;job.cachedPriority=priority;}
  return priority;
 };
 function run(fn,{signal,priority=0,lane=typeof priority==='number'&&priority<0?'terrain':typeof priority==='number'&&priority>=100?'scenery':'background',exclusive=false,iterator=null}={}){
  if(closed||signal?.aborted)return Promise.reject(cancelled());
  const promise=new Promise((resolve,reject)=>{
   const job={fn,signal,priority,lane:service.includes(lane)?lane:'background',exclusive,iterator,sequence:sequence++,lastServed:steps,resolve,reject,abort:null};
   job.abort=()=>{const i=queue.indexOf(job);if(i>=0){queue.splice(i,1);iterator?.return?.();reject(cancelled());}};
   signal?.addEventListener('abort',job.abort,{once:true});queue.push(job);wake();
  });return promise;
 }
 function generator(iterator,options={}){return run(()=>iterator.next(),{...options,iterator});}
 function pump(){
  if(closed||!queue.length)return false;
  const start=now();let count=0;
  while(queue.length&&(!count||now()-start<budgetMs)&&count<64){
   // Weighted round-robin persists across frames: even when one indivisible
   // step exhausts the slice, scenery gets service within seven selections.
   // Priority still chooses urgent work inside a lane; bounded aging also
   // prevents a persistent generator from starving its lower-priority peers.
   let index=-1,next=cursor;
   for(let offset=0;offset<service.length&&index<0;offset++){
    const slot=(cursor+offset)%service.length,lane=service[slot];
    let oldest=-1,best=-1;
    for(let i=0;i<queue.length;i++)if(queue[i].lane===lane){
     if(oldest<0||queue[i].lastServed<queue[oldest].lastServed||queue[i].lastServed===queue[oldest].lastServed&&queue[i].sequence<queue[oldest].sequence)oldest=i;
     if(best<0||priorityOf(queue[i])<priorityOf(queue[best])||priorityOf(queue[i])===priorityOf(queue[best])&&queue[i].sequence<queue[best].sequence)best=i;
    }
    if(best>=0){index=steps-queue[oldest].lastServed>=16?oldest:best;next=(slot+1)%service.length;}
   }
   // An upload gets its own frame, not the tail of an already busy slice.
   // Do not consume its turn until it actually executes next frame.
   if(count&&queue[index].exclusive)break;
   const [job]=queue.splice(index,1);cursor=next;
   if(job.signal?.aborted){job.iterator?.return?.();job.reject(cancelled());continue;}
   try{
    const value=job.fn();
    if(job.iterator&&!value.done){job.lastServed=steps+1;job.sequence=sequence++;queue.push(job);}
    else{job.signal?.removeEventListener('abort',job.abort);job.resolve(job.iterator?value.value:value);}
   }catch(error){job.signal?.removeEventListener('abort',job.abort);job.iterator?.return?.();job.reject(error);}
   count++;steps++;if(job.exclusive)break;
  }
  const elapsed=now()-start;frames++;maxSliceMs=Math.max(maxSliceMs,elapsed);if(elapsed>budgetMs)overruns++;
  return queue.length>0;
 }
 return {run,generator,pump,setBudget(value){if(Number.isFinite(value))budgetMs=Math.max(1,Math.min(6,value));},hasWork:()=>queue.length>0,
  snapshot:()=>({queued:queue.length,budgetMs,frames,steps,maxSliceMs:+maxSliceMs.toFixed(2),overruns,lanes:Object.fromEntries([...new Set(service)].map(lane=>[lane,queue.filter(job=>job.lane===lane).length]))}),
  dispose(){closed=true;for(const job of queue.splice(0)){job.signal?.removeEventListener('abort',job.abort);job.iterator?.return?.();job.reject(cancelled());}}};
}

// Limits physical jobs, including cancelled work that has already started.
export function createLoadLimiter(max=2){
 let active=0,closed=false;const queue=[];
 function drain(){
  while(!closed&&active<max&&queue.length){
   const job=queue.shift();if(job.isCancelled?.()){job.reject(cancelled());continue;}
   active++;
   Promise.resolve().then(job.fn).then(job.resolve,job.reject).finally(()=>{active--;drain();});
  }
 }
 return {run(fn,{isCancelled}={}){if(closed)return Promise.reject(cancelled());return new Promise((resolve,reject)=>{queue.push({fn,isCancelled,resolve,reject});drain();});},
  configure(value){if(!Number.isInteger(value)||value<1||value>8)throw new RangeError('Invalid load concurrency');max=value;drain();},
  snapshot:()=>({active,queued:queue.length,limit:max}),
  dispose(){closed=true;for(const job of queue.splice(0))job.reject(cancelled());}};
}
