// Equipment-only presentation. No animation clips, source geometry, shared
// materials, pickup state or display transforms are modified here.
const PI=Math.PI;
// Metres after longest-axis normalization; radians. Grips/supports are measured
// in the centered model's source axes. Cryo's muzzle is +Z; the others are -Z.
// Palm offsets are relative to the wrist bone, not the character's origin.
export const WEAPON_FITS=Object.freeze({
  'frost-viper': {
    length:.36,heldScale:1.24,grip:[0,-.040,.112],hand:[-.022,-.058,.012],rotation:[.12,PI+.12,-.06],
    wrist:[-.275,-.19,.21],wristRotation:[-.04,.02,.06],
    back:[.025,-.075,-.240],backRotation:[0,-PI/2,.96],depth:.081,
    arm:[-.38,.04,-.12],forearm:[-.72,.05,.03],
  },
  'frost-rage': {
    length:.84,heldScale:1.21,grip:[0,-.084,.143],hand:[-.024,-.055,.016],rotation:[.06,PI+.50,-.035],
    wrist:[-.12,-.07,.17],wristRotation:[-.02,.03,.04],support:[-.034,-.067,-.025],
    back:[.005,-.035,-.257],backRotation:[0,-PI/2,1.03],depth:.123,
    arm:[-.54,.12,-.18],forearm:[-1.02,.04,.06],
  },
  'frost-cryo': {
    length:.72,heldScale:1.23,grip:[0,-.094,-.166],hand:[-.021,-.057,.014],rotation:[-.045,.43,.025],
    wrist:[-.135,-.065,.175],wristRotation:[.025,-.025,.05],support:[.036,-.065,.010],
    back:[-.010,-.020,-.272],backRotation:[0,PI/2,.90],depth:.151,
    arm:[-.58,.10,-.16],forearm:[-1.08,.02,.05],
  },
  'frost-havoc': {
    length:.78,heldScale:1.22,grip:[0,-.078,.156],hand:[-.026,-.060,.015],rotation:[.085,PI+.56,-.045],
    wrist:[-.13,-.085,.155],wristRotation:[-.025,.04,.065],support:[-.044,-.054,-.016],
    back:[.015,-.045,-.292],backRotation:[0,-PI/2,.94],depth:.194,
    arm:[-.57,.14,-.20],forearm:[-1.12,.06,.07],
  },
  'frost-reaper': {
    length:.68,heldScale:1.20,grip:[0,.034,.238],hand:[-.028,-.052,.018],rotation:[.14,PI+.62,-.025],
    wrist:[-.15,-.10,.17],wristRotation:[-.045,.055,.035],support:[-.075,-.050,.020],
    back:[0,-.060,-.355],backRotation:[0,-PI/2,1.10],depth:.321,
    arm:[-.66,.16,-.22],forearm:[-1.16,.08,.08],
  },
});

export function createEquipmentVisuals({THREE,player,bone,hand,back}){
  const names=['upperArm.R','foreArm.R','hand.R','upperArm.L','foreArm.L','hand.L'];
  const pose=names.map(name=>({name,node:bone(name)})).filter(p=>p.node)
    .map(p=>({...p,base:p.node.quaternion.clone(),written:false}));
  const chains=['R','L'].map(side=>{
    const upper=bone(`upperArm.${side}`),lower=bone(`foreArm.${side}`),wrist=bone(`hand.${side}`);
    if(!upper||!lower||!wrist||lower.parent!==upper||wrist.parent!==lower)return null;
    return {upper,lower,wrist,axisUpper:lower.position.clone().normalize(),axisLower:wrist.position.clone().normalize(),
      lengthUpper:lower.position.length(),lengthLower:wrist.position.length()};
  });
  const chestQ=new THREE.Quaternion(),inverse=new THREE.Quaternion(),wristQ=new THREE.Quaternion();
  const euler=new THREE.Euler(),rightTarget=new THREE.Vector3(),leftTarget=new THREE.Vector3(),poleTarget=new THREE.Vector3();
  const a=new THREE.Vector3(),direction=new THREE.Vector3(),pole=new THREE.Vector3(),elbow=new THREE.Vector3();
  const local=new THREE.Vector3(),endpoint=new THREE.Vector3(),scale=new THREE.Vector3();
  const palmLeft=new THREE.Vector3(.022,-.055,.014);
  let activeEntry=null,secondaryEntry=null;

  // One texture-free, double-sided ribbon around shoulder/torso. It follows the
  // chest bone, with a small outer bend over the holstered model. Only refit on
  // switching; never rebuild geometry, allocate or scan meshes every frame.
  const segments=64,positions=new Float32Array((segments+1)*6),indices=[];
  for(let i=0;i<segments;i++){const a=i*2;indices.push(a,a+1,a+2,a+1,a+3,a+2);}
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));geometry.setIndex(indices);
  const leather=new THREE.MeshStandardMaterial({color:0x30221b,roughness:.94,metalness:0,side:THREE.DoubleSide});
  const strap=new THREE.Mesh(geometry,leather);strap.name='equipment-leather-sling';strap.visible=false;
  strap.castShadow=false;strap.receiveShadow=false;back?.add(strap);
  const ribbonPoint=new THREE.Vector3(),tangent=new THREE.Vector3(),normal=new THREE.Vector3(),across=new THREE.Vector3();
  function fitStrap(fit){
    const outer=fit.back[2]-fit.depth/2-.012;
    const points=[[-.23,.22,0],[-.23,.19,-.16],[-.16,.08,outer],[.10,-.19,outer],
      [.26,-.37,-.12],[.29,-.37,.04],[.22,-.32,.18],[.02,-.13,.23],[-.18,.12,.18],[-.23,.22,.04]];
    const curve=new THREE.CatmullRomCurve3(points.map(p=>new THREE.Vector3(...p)),true,'centripetal');
    for(let i=0;i<=segments;i++){
      curve.getPoint(i/segments,ribbonPoint);curve.getTangent(i/segments,tangent);
      normal.set(ribbonPoint.x*1.5,0,ribbonPoint.z).normalize();
      across.crossVectors(tangent,normal).normalize().multiplyScalar(.023);
      const offset=i*6;
      positions[offset]=ribbonPoint.x-across.x;positions[offset+1]=ribbonPoint.y-across.y;positions[offset+2]=ribbonPoint.z-across.z;
      positions[offset+3]=ribbonPoint.x+across.x;positions[offset+4]=ribbonPoint.y+across.y;positions[offset+5]=ribbonPoint.z+across.z;
    }
    geometry.attributes.position.needsUpdate=true;geometry.computeVertexNormals();geometry.computeBoundingSphere();
  }
  function clearPose(){
    for(const p of pose)if(p.written){p.node.quaternion.copy(p.base);p.written=false;}
  }
  function attach(entry,held){
    const fit=WEAPON_FITS[entry.id],socket=entry.socket,pivot=socket.children[0];
    (held?hand:back).add(socket);
    socket.position.fromArray(held?fit.hand:fit.back);
    // Enlarge around the palm/grip origin, not the model center. The support
    // hand already follows this socket's scaled transform. Reset on holstering
    // so back dimensions, clearance and the leather sling remain unchanged.
    socket.scale.setScalar(held?fit.heldScale:1);
    // ZYX places the thin source X axis along body depth, then rotates the long
    // axis diagonally in the back's XY plane. No pitch through the torso.
    const r=held?fit.rotation:fit.backRotation;
    socket.rotation.set(r[0],r[1],r[2],held?'XYZ':'ZYX');
    // The back uses the model center; a wrist grip pivot is inappropriate there.
    if(held)pivot.position.set(-fit.grip[0],-fit.grip[1],-fit.grip[2]);
    else pivot.position.set(0,0,0);
    if(held)activeEntry=entry;
    else {secondaryEntry=entry;fitStrap(fit);}
  }
  function solve(chain,target,polePoint,wristRotation){
    if(!chain)return;
    const {upper,lower,wrist,axisUpper,axisLower}=chain;
    upper.getWorldPosition(a);upper.getWorldScale(scale);
    const l1=chain.lengthUpper*scale.x,l2=chain.lengthLower*scale.x;
    direction.subVectors(target,a);const distance=direction.length();
    if(distance<1e-6||l1<1e-6||l2<1e-6)return;
    direction.multiplyScalar(1/distance);
    const d=THREE.MathUtils.clamp(distance,Math.abs(l1-l2)+.002,l1+l2-.003);
    const along=(l1*l1-l2*l2+d*d)/(2*d),height=Math.sqrt(Math.max(0,l1*l1-along*along));
    pole.subVectors(polePoint,a);pole.addScaledVector(direction,-pole.dot(direction));
    if(pole.lengthSq()<1e-8)pole.set(1,0,0).addScaledVector(direction,-direction.x);
    pole.normalize();elbow.copy(a).addScaledVector(direction,along).addScaledVector(pole,height);
    endpoint.copy(a).addScaledVector(direction,d);
    upper.parent.getWorldQuaternion(inverse).invert();
    local.subVectors(elbow,a).normalize().applyQuaternion(inverse);
    upper.quaternion.setFromUnitVectors(axisUpper,local);
    lower.getWorldPosition(local);
    local.subVectors(endpoint,local).normalize();upper.getWorldQuaternion(inverse).invert();local.applyQuaternion(inverse);
    lower.quaternion.setFromUnitVectors(axisLower,local);
    lower.getWorldQuaternion(inverse).invert();
    wrist.quaternion.copy(inverse).multiply(chestQ).multiply(wristRotation);
  }
  function update(id,hasSecondary){
    strap.visible=Boolean(hasSecondary&&secondaryEntry);
    if(!id||!activeEntry||!back)return;
    clearPose();
    // Save the mixer's current pose, then solve only the carrying arms. Torso,
    // breathing, legs, jumping and root motion stay owned by the original clips.
    for(const p of pose){p.base.copy(p.node.quaternion);p.written=true;}
    const fit=WEAPON_FITS[id];back.getWorldQuaternion(chestQ);
    rightTarget.fromArray(fit.wrist);back.localToWorld(rightTarget);
    poleTarget.set(-.46,-.25,.07);back.localToWorld(poleTarget);
    wristQ.setFromEuler(euler.set(...fit.wristRotation));
    if(chains[0])solve(chains[0],rightTarget,poleTarget,wristQ);
    else {
      // Test/custom rigs without a linked arm chain still get a relaxed pose.
      const upper=bone('upperArm.R'),lower=bone('foreArm.R');
      upper?.quaternion.setFromEuler(euler.set(...fit.arm));lower?.quaternion.setFromEuler(euler.set(...fit.forearm));
    }
    if(fit.support&&chains[1]){
      // Support is on the actual scaled model, so both palms track the selected
      // weapon even when the chest leans or a jump/switch changes the base pose.
      leftTarget.fromArray(fit.support).sub(local.fromArray(fit.grip));
      activeEntry.socket.localToWorld(leftTarget);
      leftTarget.sub(local.copy(palmLeft).applyQuaternion(chestQ));
      poleTarget.set(.46,-.24,.06);back.localToWorld(poleTarget);
      wristQ.identity();solve(chains[1],leftTarget,poleTarget,wristQ);
    }else{
      // One-handed Viper leaves the free arm's authored animation intact.
      for(const p of pose)if(p.name.endsWith('.L')){p.node.quaternion.copy(p.base);p.written=false;}
    }
  }
  return {attach,clearPose,update,
    suspend(){clearPose();strap.visible=false;},
    dispose(){clearPose();strap.removeFromParent();geometry.dispose();leather.dispose();activeEntry=secondaryEntry=null;},
  };
}
