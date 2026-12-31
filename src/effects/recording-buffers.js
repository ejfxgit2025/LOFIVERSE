// AudioBuffer preparation only: original MP3 files stay byte-identical locally.
// Bounded chunks yield to rendering; no OfflineAudioContext / second context.
export async function prepareRecordingBuffer(context,raw,asset,{signal,yieldTask=()=>new Promise(resolve=>setTimeout(resolve,0))}={}){
 if(signal?.aborted)throw Error('Audio preparation cancelled');
 const rate=Math.min(32000,raw.sampleRate),channels=asset.kind==='ambience'?Math.min(2,raw.numberOfChannels):1;
 const overlap=asset.kind==='ambience'?Math.min(.25,raw.duration/8):0,attack=asset.kind==='fire'?.001:.008;
 const frames=Math.floor((raw.duration-overlap)*rate),blend=Math.floor(overlap*rate);
 if(frames<1)throw Error('Empty recording');
 const output=context.createBuffer(channels,frames,rate),ratio=raw.sampleRate/rate;
 const inputs=Array.from({length:raw.numberOfChannels},(_,c)=>raw.getChannelData(c));
 function sample(data,at){const i=Math.min(data.length-1,Math.max(0,Math.floor(at))),f=at-i;return data[i]*(1-f)+data[Math.min(i+1,data.length-1)]*f;}
 function pair(data,at){return (sample(data,at)+sample(data,Math.min(data.length-1,at+ratio*.5)))*.5;}
 function read(channel,at){if(channels!==1)return pair(inputs[channel],at);let value=0;for(const data of inputs)value+=pair(data,at);return value/inputs.length;}
 for(let start=0;start<frames;start+=16384){
  if(signal?.aborted)throw Error('Audio preparation cancelled');const end=Math.min(frames,start+16384);
  for(let c=0;c<channels;c++){
   const data=output.getChannelData(c);
   for(let i=start;i<end;i++){
    let value=read(c,(i+blend)*ratio);
    if(blend&&i>=frames-blend){const t=(i-(frames-blend))/blend;value=value*(1-t)+read(c,(i-(frames-blend))*ratio)*t;}
    // Preserve firing transients with a shorter leading edge than vocalizations.
    const edge=blend?1:Math.max(0,Math.min(1,i/(rate*attack),(frames-1-i)/(rate*.025)));
    data[i]=Math.max(-.95,Math.min(.95,value*asset.normalization*edge));
   }
  }
  if(end<frames)await yieldTask();
 }
 return output;
}
export function recordingBytes(buffer){return buffer.length*buffer.numberOfChannels*4;}
export function voiceSpatial(position,listener,heading=0,range=38){
 if(!position||!listener)return {gain:0,pan:0,distance:Infinity};
 const dx=position.x-listener.x,dz=position.z-listener.z,dy=(position.y||0)-(listener.y||0),distance=Math.hypot(dx,dz,dy*.5);
 if(!Number.isFinite(distance)||distance>=range)return {gain:0,pan:0,distance};
 const t=Math.max(0,(distance-4)/(range-4));
 return {gain:Math.cos(t*Math.PI/2)**2,pan:Math.max(-1,Math.min(1,(dx*Math.cos(heading)-dz*Math.sin(heading))/Math.max(4,Math.hypot(dx,dz)))),distance};
}
