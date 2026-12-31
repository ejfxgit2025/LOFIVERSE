// Captures only on a save boundary, never on each render frame.
export function createSurvivorAutosave({save,delay=750,maxWait=5000,onStatus=()=>{}}){
 let seconds=0,age=0,quiet=null,deadline=null,disposed=false;
 const clear=()=>{clearTimeout(quiet);clearTimeout(deadline);quiet=deadline=null;};
 function flush(){if(disposed)return false;clear();try{const result=save();onStatus(result?'Saved locally':'Save pending — local storage unavailable');return !!result;}catch{onStatus('Save pending — local storage unavailable');return false;}}
 function mark(){if(disposed)return;clearTimeout(quiet);quiet=setTimeout(flush,delay);deadline??=setTimeout(flush,maxWait);}
 return {mark,flush,peek:()=>seconds,ack:value=>{seconds=Math.max(0,seconds-value);},
  tick(dt){if(disposed||!Number.isFinite(dt)||dt<=0)return;const elapsed=Math.min(1,dt);seconds=Math.min(60,seconds+elapsed);age+=elapsed;if(age>=5){age=0;mark();}},
  dispose(flushFirst=true){if(disposed)return;if(flushFirst)flush();disposed=true;clear();},
 };
}
