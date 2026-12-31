// Shared by Titan and handheld arcade VFX: camera-facing glow, no external assets.
export function createArcadeFlashTexture(THREE) {
  if(typeof document==='undefined')return null;
  const c=document.createElement('canvas');c.width=c.height=64;
  const g=c.getContext('2d');if(!g)return null;
  const grad=g.createRadialGradient(32,32,0,32,32,32);
  grad.addColorStop(0,'rgba(255,255,255,1)');
  grad.addColorStop(.22,'rgba(255,236,190,0.95)');
  grad.addColorStop(.5,'rgba(255,176,80,0.55)');
  grad.addColorStop(1,'rgba(255,120,20,0)');
  g.fillStyle=grad;g.fillRect(0,0,64,64);
  g.globalCompositeOperation='lighter';g.fillStyle='rgba(255,240,200,0.85)';g.beginPath();
  for(let i=0;i<8;i++){
    const a=i/8*Math.PI*2,r=i%2===0?31:7;
    const x=32+Math.cos(a)*r,y=32+Math.sin(a)*r;
    if(i===0)g.moveTo(x,y);else g.lineTo(x,y);
  }
  g.closePath();g.fill();
  const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;return tex;
}
