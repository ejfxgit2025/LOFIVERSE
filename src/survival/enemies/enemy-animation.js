// Per-instance animation ownership. Clips/geometries/materials remain shared
// cache resources; only actions, bone poses and mixer time are instance-local.
export function createEnemyAnimation({THREE,root,animations,config}){
  const mixer=new THREE.AnimationMixer(root),actions=new Map();
  const available=new Map(animations.map(clip=>[clip.name,clip]));
  for(const state of ['idle','move','chase','attack','death']){
    const name=config.clips[state];
    if(!name||!available.has(name))throw Error(`Enemy ${config.id}: missing required ${state} clip (${name||'unset'})`);
  }
  for(const [name,meta] of Object.entries(config.clipMetadata)){
    const clip=available.get(name);if(!clip)throw Error(`Enemy ${config.id}: configured clip unavailable: ${name}`);
    const action=mixer.clipAction(clip);
    action.setLoop(meta.loop?THREE.LoopRepeat:THREE.LoopOnce,meta.loop?Infinity:1);
    action.clampWhenFinished=!meta.loop;actions.set(name,action);
  }
  let current=null,currentName=null,lastState=null,lastTime=0,disposed=false;
  function update(state,dt=0,distance=0){
    if(disposed)return;
    const step=Math.min(.2,Math.max(0,dt||0)),speed=step>0?distance/step:0;
    let key=state.state;
    // Match cadence to distance actually travelled, not requested velocity.
    // Blocked/stopped actors therefore idle rather than walking in place.
    if(key==='move'||key==='chase'||(key==='idle'&&speed>.03)){
      key=speed>.03?(key==='chase'&&speed>config.walkSpeed*1.15?'chase':'move'):'idle';
    }
    // Wolf has no supplied hit reaction. Hold its actual current pose briefly;
    // do not invent a humanoid clip, restart locomotion or slide the body.
    if(key==='hit'&&!config.clips.hit){if(current)current.paused=true;lastState=state.state;lastTime=state.time;return;}
    const name=config.clips[key]||config.clips.idle,action=actions.get(name);
    const restarted=state.state===lastState&&state.time+1e-6<lastTime&&!config.clipMetadata[name].loop;
    if(action!==current||state.state!==lastState||restarted){
      const previous=current;
      if(action!==current){
        action.stopFading().reset().setEffectiveWeight(1).setEffectiveTimeScale(1).play();
        if(previous){previous.stopFading().fadeOut(.14);action.fadeIn(.14);}
      }else if(restarted||!config.clipMetadata[name].loop){action.stopFading().reset().setEffectiveWeight(1).play();}
      action.paused=false;
      if(!config.clipMetadata[name].loop){
        const duration=available.get(name).duration;
        action.time=Math.min(Math.max(0,state.time),duration);
        if(state.time>=duration)action.paused=true;
      }
      current=action;currentName=name;
    }
    current.paused=false;
    if(!config.clipMetadata[name].loop&&state.time>=available.get(name).duration)current.paused=true;
    let rate=1;
    if((key==='move'||key==='chase')&&speed>.03){
      const nativeSpeed=config.clipMetadata[name].unitHeightSpeed*config.height;
      if(!(nativeSpeed>0))throw Error(`Enemy ${config.id}: uncalibrated gait ${name}`);
      rate=Math.min(config.maxGaitRate,Math.max(.05,speed/nativeSpeed));
    }
    current.setEffectiveTimeScale(rate);
    // One-shots follow the engine's elapsed action time, including a reload or
    // a batched distant tick. Do not add dt twice on entry: strike windup and
    // the displayed Attack must refer to the same clip clock.
    const oneShot=!config.clipMetadata[name].loop;
    const mixStep=oneShot?Math.min(step,Math.max(0,state.time)):step;
    if(oneShot)current.time=Math.min(available.get(name).duration,Math.max(0,state.time-(current.paused?0:mixStep)));
    mixer.update(mixStep);
    lastState=state.state;lastTime=state.time;
  }
  return {update,snapshot:()=>({clip:currentName,time:current?.time||0,rate:current?.getEffectiveTimeScale()||0}),
    dispose(){if(disposed)return;disposed=true;mixer.stopAllAction();mixer.uncacheRoot(root);actions.clear();current=null;},
  };
}
