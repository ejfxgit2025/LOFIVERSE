// B-01 local presentation adapter, driven by the existing paused environment
// clock. There was no ambient weather controller to replace. No day/night cycle.
import { winterWeight, WINTER_MASK_GLSL } from './winter-surface.js';
import { WINTER_GRASS_TIERS } from './winter-grass.js';
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
const windowAt=(t,a,b,fade)=>smooth(a,a+fade,t)*(1-smooth(b-fade,b,t));
export function winterWeatherAt(seconds) {
 const t=((seconds%720)+720)%720;
 return {snow:windowAt(t,110,185,16)*.45+windowAt(t,425,475,12)*.35,
  sleet:windowAt(t,295,320,8)*.18,gust:smooth(.82,1,.5+.5*Math.sin(seconds*.047))*.38};
}
export function createWinterAtmosphere(THREE,{scene,camera,renderer,clock,gust}) {
 const root=new THREE.Group();root.name='B01 winter sky and gentle weather';scene.add(root);
 const lights=[];scene.traverse(n=>{if(n.isHemisphereLight||n.isDirectionalLight)lights.push({node:n,color:n.color.clone(),intensity:n.intensity});});
 const fogColor=scene.fog?.color.clone(),coolHaze=new THREE.Color(0xb4d5eb),warmSun=new THREE.Color(0xfff2dc),skyAmbient=new THREE.Color(0xd1e8ff);
 const skyMaterial=new THREE.ShaderMaterial({side:THREE.BackSide,depthWrite:false,depthTest:false,
  uniforms:{uTime:clock,uWeight:{value:0},uBase:{value:scene.background?.clone?.()||new THREE.Color(0xa8cfe8)}},
  vertexShader:`varying vec3 vRay;void main(){vRay=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
  fragmentShader:`uniform float uTime,uWeight;uniform vec3 uBase;varying vec3 vRay;
  float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
  float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x),mix(hash(i+vec2(0.0,1.0)),hash(i+1.0),f.x),f.y);}
  void main(){vec3 ray=normalize(vRay);float horizon=pow(1.0-max(0.0,ray.y),3.0);
   vec3 sky=mix(vec3(.33,.62,.83),vec3(.72,.84,.92),horizon);
   vec2 uv=ray.xz/max(.2,ray.y+.28)*2.3+vec2(uTime*.0017,0.0);
   float n=noise(uv)*.57+noise(uv*2.03)*.28+noise(uv*4.07)*.15;
   float cloud=smoothstep(.56,.74,n)*smoothstep(.04,.20,ray.y);
   sky=mix(sky,vec3(.91,.95,.97),cloud*.58);
   gl_FragColor=vec4(mix(uBase,sky,uWeight),1.0);
   #include <tonemapping_fragment>
   #include <colorspace_fragment>
  }`});
 const skyGeo=new THREE.SphereGeometry(700,24,12),sky=new THREE.Mesh(skyGeo,skyMaterial);sky.name='B01 bright winter cloud dome';sky.renderOrder=-1000;sky.frustumCulled=false;root.add(sky);
 const count=112,positions=new Float32Array(count*3),seeds=new Float32Array(count);
 for(let i=0;i<count;i++){
  // Irrational sequences: stable, non-grid particles without runtime random work.
  positions[i*3]=((i*.754877666)%1)*44;positions[i*3+1]=((i*.569840291)%1)*22;positions[i*3+2]=((i*.438579021)%1)*44;seeds[i]=(i*.618033989)%1;
 }
 const particlesGeo=new THREE.BufferGeometry();particlesGeo.setAttribute('position',new THREE.BufferAttribute(positions,3));particlesGeo.setAttribute('seed',new THREE.BufferAttribute(seeds,1));
 const particleMaterial=new THREE.ShaderMaterial({transparent:true,depthWrite:false,
  uniforms:{uTime:clock,uGust:gust,uAmount:{value:0},uSleet:{value:0},uPixelHeight:{value:720}},
  vertexShader:`uniform float uTime,uGust,uSleet,uPixelHeight;attribute float seed;varying float vSeed,vDistance;varying vec3 vParticleWorld;
   void main(){vSeed=seed;vec3 p=position;
    p.y=mod(p.y-uTime*mix(.55+seed*.30,3.2,uSleet),22.0);
    p.x=mod(p.x+sin(uTime*.37+seed*19.0)*.7+uTime*.09+uGust*1.4,44.0)-22.0;
    p.z=mod(p.z+sin(uTime*.21+seed*11.0)*.4,44.0)-22.0;
    vParticleWorld=(modelMatrix*vec4(p,1.0)).xyz;vec4 mv=modelViewMatrix*vec4(p,1.0);vDistance=length(mv.xyz);
    gl_Position=projectionMatrix*mv;gl_PointSize=clamp(uPixelHeight*projectionMatrix[1][1]*(.018+seed*.015)/max(2.0,-mv.z),.65,2.7);
   }`,
  fragmentShader:`uniform float uAmount,uSleet;varying float vSeed,vDistance;varying vec3 vParticleWorld;
   ${WINTER_MASK_GLSL}
   void main(){vec2 p=gl_PointCoord-.5;p.x*=mix(1.0,2.8,uSleet);
    float alpha=(1.0-smoothstep(.12,.49,length(p)))*uAmount*(.45+.35*vSeed);
    alpha*=b01Weight(vParticleWorld.xz)*(1.0-smoothstep(16.0,32.0,vDistance));
    if(alpha<.008)discard;gl_FragColor=vec4(.88,.95,1.0,alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
   }`});
 const particles=new THREE.Points(particlesGeo,particleMaterial);particles.name='B01 sparse snow and light sleet';particles.frustumCulled=false;root.add(particles);
 let localWeight=0,state=winterWeatherAt(0),disposed=false;
 return {
  update(focus,quality,groundY=0){
   if(disposed)return;
   localWeight=winterWeight(focus.x,focus.z);state=winterWeatherAt(clock.value);gust.value=state.gust;
   root.visible=localWeight>0;
   if(root.visible){
    sky.position.copy(camera.position);skyMaterial.uniforms.uWeight.value=localWeight;
    particles.position.set(focus.x,groundY-.3,focus.z);
    const tier=WINTER_GRASS_TIERS[quality.name]||WINTER_GRASS_TIERS.low;
    particlesGeo.setDrawRange(0,tier.particles);
    particleMaterial.uniforms.uAmount.value=(state.snow+state.sleet)*localWeight;
    particleMaterial.uniforms.uSleet.value=state.sleet>0?1:0;
    particleMaterial.uniforms.uPixelHeight.value=renderer.domElement?.height||720;
    particles.visible=state.snow+state.sleet>.001;
   }
   // Preserve the existing lighting and fog verbatim outside the local area.
   for(const saved of lights){
    const n=saved.node;
    if(n.isHemisphereLight){n.color.copy(saved.color).lerp(skyAmbient,localWeight*.50);n.intensity=saved.intensity+localWeight*.10;}
    else if(saved.intensity>1){n.color.copy(saved.color).lerp(warmSun,localWeight*.5);n.intensity=saved.intensity+localWeight*.10;}
   }
   if(scene.fog&&fogColor)scene.fog.color.copy(fogColor).lerp(coolHaze,localWeight*.25);
  },
  snapshot:()=>({weight:+localWeight.toFixed(2),...state,particles:root.visible&&particles.visible?particlesGeo.drawRange.count:0,cycleSeconds:720}),
  dispose(){if(disposed)return;disposed=true;root.removeFromParent();skyGeo.dispose();skyMaterial.dispose();particlesGeo.dispose();particleMaterial.dispose();for(const s of lights){s.node.color.copy(s.color);s.node.intensity=s.intensity;}if(scene.fog&&fogColor)scene.fog.color.copy(fogColor);},
 };
}
