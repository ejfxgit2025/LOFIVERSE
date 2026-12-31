// Explicit presentation preferences. Adapt detail/streaming, never silently
// rewrite the player's quality, render scale or chosen FPS cap.
export const RENDER_SCALE_MIN=0.8,RENDER_SCALE_MAX=1;
export function createRenderAdaptive({mobile=false,scale=1,fps=30}={}){
  let renderScale=Math.max(RENDER_SCALE_MIN,Math.min(1,scale)),limit=fps===60?60:30;
  return {
    get scale(){return renderScale;},get pacing(){return limit===30;},get manual(){return true;},
    set(value){if(Number.isFinite(Number(value)))renderScale=Math.max(RENDER_SCALE_MIN,Math.min(1,Number(value)));},
    setFps(value){limit=value===60?60:30;},
    sample(){return null;},
    snapshot:()=>({scale:renderScale,manual:true,pacing:limit===30,fps:limit,mobile}),
  };
}
