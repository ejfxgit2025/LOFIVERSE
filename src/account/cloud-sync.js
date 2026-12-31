import {retryDelay} from './rules.js';
export class CloudConflict extends Error { constructor(remote){super('Another device has a different save. Choose which complete save to keep.');this.remote=remote;} }
// Single-flight optimistic concurrency. The adapter is the only network boundary.
export function createCloudSync({adapter,readLocal,restoreLocal,canRestore=()=>true,loadMeta,saveMeta,onStatus=()=>{},schedule=setTimeout,cancel=clearTimeout}){
 let timer=null,flight=null,failures=0,stopped=false,conflict=null;
 const notify=(status,extra={})=>onStatus({status,conflict,...extra});
 function queue(){if(stopped||conflict)return;cancel(timer);timer=schedule(()=>{void sync().catch(()=>{});},2500);}
 async function run(){
  if(stopped)return;notify('Synchronizing…');
  try{
   const meta=loadMeta(),local=readLocal();if(!local)return;
   const raw=JSON.stringify(local),remote=await adapter.read();
   // Unknown/new devices never silently replace local progress.
   if(meta.pending){
    const recovered=await adapter.write(meta.pending);
    if(recovered.conflict){conflict=remote;notify('Conflict — choose a save');throw new CloudConflict(remote);}
    const next={...meta,revision:recovered.revision,baseline:JSON.stringify(meta.pending.profile),lastSync:recovered.updated_at||new Date().toISOString(),pending:null};
    saveMeta(next);failures=0;notify('Up to date');if(raw!==next.baseline)queue();return;
   }
   if((remote?.revision||0)!==(meta.revision||0)){ 
    if(meta.baseline===raw&&remote&&canRestore()){await restoreLocal(remote.profile);saveMeta({...meta,revision:remote.revision,baseline:JSON.stringify(readLocal()),lastSync:remote.updated_at,pending:null});notify('Cloud restored');failures=0;return;}
    conflict=remote;notify('Conflict — choose a save');throw new CloudConflict(remote);
   }
   if(meta.baseline===raw&&!meta.pending){notify('Up to date');return;}
   // Persist request before sending; retry the exact payload/id after a lost response.
   const pending=meta.pending||{id:crypto.randomUUID(),profile:local,expected:meta.revision||0};
   saveMeta({...meta,pending});
   const result=await adapter.write(pending);
   if(result.conflict){conflict=await adapter.read();notify('Conflict — choose a save');throw new CloudConflict(conflict);}
   const next={...loadMeta(),revision:result.revision,baseline:JSON.stringify(pending.profile),lastSync:result.updated_at||new Date().toISOString(),pending:null};
   saveMeta(next);failures=0;notify('Up to date');
   if(JSON.stringify(readLocal())!==next.baseline)queue();
  }catch(error){if(error instanceof CloudConflict)throw error;notify('Offline / sync pending — local progress retained');if(++failures<=5&&!stopped){cancel(timer);timer=schedule(()=>{void sync().catch(()=>{});},retryDelay(failures));}throw error;}
 }
 function sync(){if(!flight)flight=run().finally(()=>{flight=null;});return flight;}
 return {queue,sync,get conflict(){return conflict;},get dirty(){const m=loadMeta();return !!m.pending||JSON.stringify(readLocal())!==m.baseline;},
 async resolve(choice){if(!conflict)throw Error('No current conflict.');const remote=await adapter.read();if(remote?.revision!==conflict?.revision)throw Error('Cloud changed again. Retry synchronization.');
  const m=loadMeta();if(choice==='cloud'){if(!remote)throw Error('Cloud save unavailable');await restoreLocal(remote.profile);saveMeta({...m,revision:remote.revision,baseline:JSON.stringify(readLocal()),lastSync:remote.updated_at,pending:null});conflict=null;notify('Cloud restored');}
  else if(choice==='local'){saveMeta({...m,revision:remote?.revision||0,baseline:null,pending:null});conflict=null;return sync();}
  else throw Error('Choose local or cloud');
 },async pause(){stopped=true;cancel(timer);try{await flight;}catch{}},stop(){stopped=true;cancel(timer);},resume(){stopped=false;failures=0;queue();}};
}
