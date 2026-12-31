// User-supplied local MP3. A single media element avoids decoding the entire
// soundtrack into an AudioBuffer and routes through the existing Music bus.
export function createLobbyMusic(context,output,{createElement=()=>globalThis.document?.createElement('audio'),schedule=setTimeout,cancel=clearTimeout}={}){
 let element=null,source=null,gain=null,pending=false,wanted=false,disposed=false,pauseTimer=null;
 function clearPause(){if(pauseTimer!==null){cancel(pauseTimer);pauseTimer=null;}}
 function fade(value,seconds){const t=context.currentTime;gain.gain.cancelScheduledValues(t);gain.gain.setTargetAtTime(value,t,Math.max(.01,seconds/4));}
 function prepare(){if(element)return true;if(disposed)return false;
  try{element=createElement();if(!element)return false;
   element.preload='none';element.loop=true;element.playsInline=true;
   element.src=`${import.meta.env?.BASE_URL||'./'}assets/audio/lofiverse-survivors-anthem.mp3`;
   source=context.createMediaElementSource(element);gain=context.createGain();gain.gain.value=0;
   source.connect(gain).connect(output);return true;
  }catch{source?.disconnect();gain?.disconnect();element?.pause();element=null;source=null;gain=null;return false;}
 }
 return {
  start(){if(disposed)return;wanted=true;clearPause();if(!prepare())return;fade(.85,.65);
   if(pending||!element.paused)return;
   try{pending=true;Promise.resolve(element.play()).catch(()=>{/* Retry on the next valid gesture, never block navigation. */}).finally(()=>{pending=false;if(disposed||(!wanted&&pauseTimer===null))element?.pause();});}catch{pending=false;}
  },
  stop(seconds=.65){wanted=false;clearPause();if(!element)return;fade(0,seconds);
   pauseTimer=schedule(()=>{pauseTimer=null;if(!wanted)element?.pause();},seconds*1000);
  },
  suspend(){wanted=false;clearPause();if(element){gain.gain.cancelScheduledValues(context.currentTime);gain.gain.value=0;element.pause();}},
  dispose(){disposed=true;wanted=false;clearPause();if(element){element.pause();element.removeAttribute('src');element.load();}source?.disconnect();gain?.disconnect();element=null;source=null;gain=null;},
 };
}
