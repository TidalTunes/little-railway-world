import * as THREE from 'three';
import {createMilitaryAsset,MILITARY_KINDS,MILITARY_ART} from './military-assets.js';
import {createMilitaryPalette,militaryColors} from './military-palette.js';
import {applySceneStyle} from './scene-style.js';
import {MILITARY_WEAPONS,getMilitaryMuzzle,getMilitaryForward} from './military-kinematics.js';
import {surfacePoint,rigidSurfacePoseMatrix,chartHeadingForSurface} from './world-surface.js';
import {TANK_TREAD_PATH,TANK_TREAD_LENGTH,createTankTreadGeometry} from './military-vehicles.js';

export const INFANTRY_FALL_DURATION=.48;
const FRAMES=48,PAINT=['body','light','dark','roof','accent','trim'];
const matrix=new THREE.Matrix4(),rotation=new THREE.Quaternion(),scale=new THREE.Vector3(),up=new THREE.Vector3(0,1,0);

/** A distant silhouette still has an animated weapon/rotor. It costs a fraction
 * of a close rig's vertices; it never becomes a differently colored marker. */
function silhouette(parent,kind,palette){
  const root=new THREE.Group(),body=new THREE.Group();root.add(body);parent.add(root);
  const box=new THREE.BoxGeometry(1,1,1),cylinder=new THREE.CylinderGeometry(1,1,1,6),geometries=[box,cylinder];
  function part(x,y,z,w,h,d,role,geometry=box,container=body){const mesh=new THREE.Mesh(geometry,palette[role]);mesh.position.set(x,y,z);mesh.scale.set(w,h,d);container.add(mesh);return mesh;}
  const joint=(name,container,pivot)=>{const group=new THREE.Group();group.name=name;group.position.fromArray(pivot);container.add(group);return group;};
  const spec=MILITARY_WEAPONS[kind],aimGroups=[],pitchGroups=[];
  function weapon(container,pivot=spec.yawPivot,suffix=''){
    const aim=joint(`${kind}-aim${suffix}`,container,pivot),pitch=joint(`${kind}-elevation${suffix}`,aim,spec.pitchPivot.map((v,i)=>v-spec.yawPivot[i]));
    aimGroups.push(aim);pitchGroups.push(pitch);return{aim,pitch};
  }
  const localPart=(container,pivot,x,y,z,w,h,d,role,geometry=box)=>part(x-pivot[0],y-pivot[1],z-pivot[2],w,h,d,role,geometry,container);
  let rotor;const legs=[];
  if(kind==='soldier'){
    const {aim,pitch}=weapon(body);
    localPart(aim,spec.yawPivot,0,.39,0,.27,.29,.18,'body');localPart(aim,spec.yawPivot,0,.62,.012,.19,.17,.18,'skin');localPart(aim,spec.yawPivot,0,.72,0,.125,.07,.12,'body',cylinder);
    for(const x of [-.07,.07]){const leg=joint('soldier-leg',body,[x,.27,0]);part(0,-.13,0,.08,.26,.12,'dark',box,leg);legs.push(leg);}
    localPart(pitch,spec.pitchPivot,spec.muzzle[0],spec.muzzle[1],spec.muzzle[2]-.194,.06,.07,.388,'graphite');
  }else if(kind==='tank'){
    for(const x of [-.84,.84])part(x,.28,0,.36,.56,2.4,'rubber');
    const ribs=createTankTreadGeometry({spacing:.48});geometries.push(ribs);part(0,0,0,1,1,1,'graphite',ribs);
    part(0,.69,0,1.78,.47,2.50,'body');const{aim,pitch}=weapon(body);
    localPart(aim,spec.yawPivot,0,1.12,-.08,1.13,.46,1.21,'roof');localPart(pitch,spec.pitchPivot,0,1.15,1.10,.16,.16,1.46,'dark');
    localPart(pitch,spec.pitchPivot,0,1.15,1.79,.22,.21,.20,'steel');
  }else if(kind==='artillery'){
    for(const x of [-.65,.65]){const wheelRoot=joint(`artillery-wheel-${x<0?'right':'left'}`,body,[x,.36,0]);const wheel=part(0,0,0,.36,.19,.36,'rubber',cylinder,wheelRoot);wheel.rotation.z=Math.PI/2;part(x<0?-.11:.11,0,0,.025,.5,.06,'steel',box,wheelRoot);part(x*.6,.14,-.85,.13,.19,1.45,'dark');}
    const {aim,pitch}=weapon(body);localPart(aim,spec.yawPivot,0,1.06,.10,.96,.50,.22,'body');localPart(pitch,spec.pitchPivot,0,1.15,.8665,.15,.15,1.233,'dark');
  }else{
    part(0,.73,.1,.89,.86,1.60,'body');part(0,.83,.84,.72,.54,.55,'glass');part(0,.80,-1.42,.20,.19,1.65,'dark');
    part(0,1.1,-2.15,.13,.7,.55,'body');part(0,.56,-.12,2.07,.12,.34,'body');
    for(const x of [-.52,.52])part(x,.065,0,.09,.13,1.95,'graphite');
    for(const side of[-1,1]){const toe=-side*(spec.toeIn??0),gun=joint('helicopter-fixed-gun',body,[side*.46,.34,1.36]);gun.rotation.y=toe;part(0,0,-.54,.12,.12,.34,'dark',box,gun);part(0,0,-.19,.05,.05,.38,'graphite',box,gun);}
    rotor=part(0,1.42,-.1,4.4,.04,.14,'graphite');
  }
  const muzzle=new THREE.Object3D();muzzle.position.fromArray(spec.fixed?spec.muzzle:spec.muzzle.map((v,i)=>v-spec.pitchPivot[i]));(spec.fixed?body:pitchGroups[0]).add(muzzle);if(spec.fixed)muzzle.rotation.y=spec.toeIn??0;
  return {root,muzzle,pose({time=0,attack=0,moving=0,sprinting=false,aimYaw=0,elevation=0,fall=0}={}){
    body.position.z=kind!=='helicopter'&&attack>.18?-.08*Math.sin(Math.PI*(attack-.18)/.82):0;
    body.position.y=kind==='helicopter'?0:Math.abs(Math.sin(time*Math.PI*2))*.018*moving;
    for(const aim of aimGroups)aim.rotation.y=aimYaw;for(const pitch of pitchGroups)pitch.rotation.x=-elevation;
    legs.forEach((leg,i)=>{leg.rotation.x=Math.sin(time*Math.PI*2+i*Math.PI)*(sprinting?.64:.29)*moving;});
    if(kind==='soldier'){
      const fallen=THREE.MathUtils.clamp(fall,0,1),tilt=Math.PI*.5*THREE.MathUtils.smoothstep(fallen,.1,.85);
      body.rotation.x=-tilt;body.position.y+=.145*Math.sin(tilt);body.position.z-=.045*fallen;
      legs.forEach(leg=>{leg.rotation.x-=Math.sin(Math.min(1,fallen/.85)*Math.PI)*.12;});
    }
    if(rotor)rotor.rotation.y=time*Math.PI*6;
  },dispose(){geometries.forEach(g=>g.dispose());root.removeFromParent();}};
}

/** Compile only articulated transforms, not per-vertex animation. Every unit
 * of a kind shares this small texture. No Object3D skeletons are posed per frame. */
export function compileMilitaryRig(kind,{low=false,frames=FRAMES}={}){
  if(!MILITARY_KINDS.includes(kind))throw new TypeError('Unknown unit kind');
  if(!Number.isSafeInteger(frames)||frames<8||frames>120)throw new RangeError('Animation clips require 8–120 frames');
  const clips=kind==='soldier'?5:4,palette=createMilitaryPalette('teal'),parent=new THREE.Group();
  const art=low?silhouette(parent,kind,palette.materials):createMilitaryAsset(parent,{kind,palette:palette.materials});
  const nodes=[],meshes=[];art.root.traverse(node=>{nodes.push(node);if(node.isMesh)meshes.push(node);});
  const reset=()=>{art.pose({time:0,moving:0,sprinting:false,attack:0,aimYaw:0,elevation:0,leftTravel:0,rightTravel:0});art.root.updateMatrixWorld(true);};reset();
  const baseline=nodes.map(node=>node.matrix.clone()),animated=new Set();
  for(const pose of [{time:.19,moving:1,attack:0},{time:.63,moving:1,attack:0},{time:.13,moving:1,sprinting:true,attack:0},{time:.43,moving:1,sprinting:true,attack:0},{time:.13,attack:.18},{time:.25,attack:.3},{time:.31,attack:.55},...(kind==='soldier'?[{fall:.4},{fall:1}]:[])]){
    art.pose({moving:0,sprinting:false,attack:0,aimYaw:0,elevation:0,leftTravel:0,rightTravel:0,...pose});art.root.updateMatrixWorld(true);
    nodes.forEach((node,i)=>{if(node!==art.root&&node.matrix.elements.some((v,j)=>Math.abs(v-baseline[i].elements[j])>1e-7))animated.add(node);});
  }
  reset();const bones=[art.root,...animated],indices=new Map(bones.map((node,i)=>[node,i]));
  const positions=[],normals=[],colors=[],paints=[],boneIds=[],joints=[],tracks=[],indicesData=[],inverse=new THREE.Matrix4(),local=new THREE.Matrix4(),restPoint=new THREE.Vector3();
  for(const mesh of meshes){
    let bone=mesh;while(!indices.has(bone))bone=bone.parent;
    inverse.copy(bone.matrixWorld).invert();local.multiplyMatrices(inverse,mesh.matrixWorld);
    const geometry=mesh.geometry.index?mesh.geometry.toNonIndexed():mesh.geometry.clone();geometry.applyMatrix4(local);
    let yaw=0,pitch=0,offset=0,wheel=null;
    for(let ancestor=mesh;ancestor&&ancestor!==art.root;ancestor=ancestor.parent){
      if(new RegExp(`^${kind}-wheel-(?:left|right)(?:-|$)`).test(ancestor.name)&&ancestor.isGroup)wheel=ancestor;
      if(ancestor.name.startsWith(`${kind}-aim`)){yaw=1;if(kind==='helicopter'&&ancestor.name.endsWith('right'))offset=1.64;}
      if(ancestor.name.startsWith(`${kind}-elevation`)||ancestor.name==='soldier-rifle')pitch=1;
    }
    const arm=kind==='soldier'&&/^soldier-(?:right|left)-arm$/.test(mesh.name);
    const p=geometry.attributes.position,n=geometry.attributes.normal,track=geometry.attributes.militaryTrack;
    if(wheel)restPoint.setFromMatrixPosition(wheel.matrixWorld).applyMatrix4(inverse);
    let group=0;
    for(let i=0;i<p.count;i++){
      while(group<geometry.groups.length-1&&i>=geometry.groups[group].start+geometry.groups[group].count)group++;
      const material=Array.isArray(mesh.material)?mesh.material[geometry.groups[group]?.materialIndex??0]:mesh.material;
      const paint=PAINT.findIndex(role=>palette.materials[role]===material);
      positions.push(p.getX(i),p.getY(i),p.getZ(i));normals.push(n.getX(i),n.getY(i),n.getZ(i));
      colors.push(material.color.r,material.color.g,material.color.b);paints.push(paint);boneIds.push(indices.get(bone));indicesData.push(paint,indices.get(bone));
      if(track)tracks.push(track.getX(i),track.getY(i),track.getZ(i),track.getW(i));
      else if(wheel)tracks.push(-1,restPoint.y,restPoint.z,(wheel.name.includes('left')?1:-1)*(kind==='tank'?2:3));
      else tracks.push(0,0,0,0);
      let bend=pitch;
      if(arm){
        // Keep the shoulder planted while the mitten follows the pitched
        // rifle. One weighted transform bends the single stylized sleeve.
        const right=mesh.name.includes('right'),spec=MILITARY_WEAPONS.soldier,sx=right?-.145:.17,sy=right?.487:.407,sz=right?0:.14,hx=spec.pitchPivot[0]+(right?0:.006),hy=spec.pitchPivot[1]-(right?.039:.036),hz=spec.pitchPivot[2]+(right?-.05:.13);
        restPoint.fromBufferAttribute(p,i).applyMatrix4(bone.matrixWorld);const dx=hx-sx,dy=hy-sy,dz=hz-sz;
        bend=THREE.MathUtils.clamp(((restPoint.x-sx)*dx+(restPoint.y-sy)*dy+(restPoint.z-sz)*dz)/(dx*dx+dy*dy+dz*dz),0,1);
      }
      joints.push(yaw,bend,offset);
    }
    geometry.dispose();
  }
  const geometry=new THREE.BufferGeometry();
  for(const [name,data,size]of [['position',positions,3],['normal',normals,3],['color',colors,3],['militaryPaint',paints,1],['militaryBone',boneIds,1],['militaryJoints',joints,3],['militaryTrack',tracks,4],['militaryIndex',indicesData,2]])geometry.setAttribute(name,new THREE.Float32BufferAttribute(data,size));
  const width=bones.length*4,height=frames*clips,data=new Float32Array(width*height*4),bounds=new THREE.Box3(),point=new THREE.Vector3();
  for(let clip=0;clip<clips;clip++)for(let frame=0;frame<frames;frame++){
    const t=frame/(frames-1);art.pose({time:t,moving:clip===1||clip===2?1:0,sprinting:clip===2,attack:clip===3?t:0,fall:clip===4?t:0,aimYaw:0,elevation:0,leftTravel:0,rightTravel:0});art.root.updateMatrixWorld(true);
    for(let bone=0;bone<bones.length;bone++)bones[bone].matrixWorld.toArray(data,((clip*frames+frame)*bones.length+bone)*16);
    // Include animated bounds, not only the neutral figure (rotors and recoil).
    for(let i=0;i<positions.length/3;i++){
      point.fromArray(positions,i*3).applyMatrix4(bones[boneIds[i]].matrixWorld);bounds.expandByPoint(point);
    }
  }
  art.pose({time:.18,moving:0,attack:.18,aimYaw:0,elevation:0,leftTravel:0,rightTravel:0});art.root.updateMatrixWorld(true);
  const muzzle=art.muzzle.getWorldPosition(new THREE.Vector3());
  const texture=new THREE.DataTexture(data,width,height,THREE.RGBAFormat,THREE.FloatType);texture.needsUpdate=true;texture.magFilter=texture.minFilter=THREE.NearestFilter;texture.generateMipmaps=false;
  geometry.boundingBox=bounds;geometry.boundingSphere=bounds.getBoundingSphere(new THREE.Sphere());
  art.dispose();palette.dispose();
  let disposed=false;
  return {kind,geometry,texture,muzzle,bones:bones.length,frames,clips,width,height,triangles:positions.length/9,bounds,
    dispose(){if(disposed)return;disposed=true;geometry.dispose();texture.dispose();}};
}

function animateMaterial(material,rig,time,duration,{depth=false}={}){
  const weapon=MILITARY_WEAPONS[rig.kind],vector=a=>`vec3(${a.map(v=>Number(v).toFixed(6)).join(',')})`;
  const previous=material.onBeforeCompile;
  // Closed belt evaluation is generated once, shared by color and depth shaders.
  let cumulative=0;const segments=TANK_TREAD_PATH.slice(0,-1).map(([z,y],i)=>{
    const [nz,ny]=TANK_TREAD_PATH[i+1],length=Math.hypot(nz-z,ny-y),start=cumulative;cumulative+=length;
    return `if(d<${cumulative.toFixed(9)}){float t=(d-${start.toFixed(9)})/${length.toFixed(9)};return vec3(${y.toFixed(9)}+${(ny-y).toFixed(9)}*t,${z.toFixed(9)}+${(nz-z).toFixed(9)}*t,${Math.atan2(y-ny,nz-z).toFixed(9)});}`;
  }).join('');
  material.onBeforeCompile=(shader,renderer)=>{
    previous.call(material,shader,renderer);Object.assign(shader.uniforms,{militaryTime:time,militaryClips:{value:rig.texture}});
    shader.vertexShader=`attribute vec2 militaryIndex; attribute vec3 militaryState; attribute vec3 militaryJoints; attribute vec4 militaryAim; attribute vec4 militaryTrack; attribute vec2 militaryTravel;
      uniform float militaryTime; uniform sampler2D militaryClips; mat4 militaryRig;
      ${depth?'':'attribute vec3 militaryColors; vec3 militaryColor(float p){return vec3(floor(p/65536.0),mod(floor(p/256.0),256.0),mod(p,256.0))/255.0;}'}
      vec3 militaryRotateX(vec3 p,float a){float c=cos(a),s=sin(a);return vec3(p.x,c*p.y-s*p.z,s*p.y+c*p.z);}
      vec3 militaryRotateY(vec3 p,float a){float c=cos(a),s=sin(a);return vec3(c*p.x+s*p.z,p.y,c*p.z-s*p.x);}
      vec3 militaryRotateZ(vec3 p,float a){float c=cos(a),s=sin(a);return vec3(c*p.x-s*p.y,s*p.x+c*p.y,p.z);}
      vec3 militaryBelt(float distance){float d=mod(distance,${TANK_TREAD_LENGTH.toFixed(9)});${segments}return vec3(.018,-1.04,0.0);}
      float militaryWheelTravel(){return militaryTrack.w>0.0?militaryTravel.x:militaryTravel.y;}
      vec3 militaryTrackPoint(vec3 p){
        float type=abs(militaryTrack.w);if(type<.5)return p;
        if(type<1.5){vec3 tread=militaryBelt(militaryTrack.x-militaryWheelTravel());vec3 v=militaryRotateX(vec3(0.0,militaryTrack.y,militaryTrack.z),tread.z);p.y=max(.0005,tread.x+v.y);p.z=tread.y+v.z;return p;}
        vec3 pivot=vec3(p.x,militaryTrack.y,militaryTrack.z);return militaryRotateX(p-pivot,militaryWheelTravel()/(type<2.5?.232:.36))+pivot;
      }
      vec3 militaryTrackNormal(vec3 n){
        float type=abs(militaryTrack.w);if(type<.5)return n;
        float angle=type<1.5?militaryBelt(militaryTrack.x-militaryWheelTravel()).z-militaryBelt(militaryTrack.x).z:militaryWheelTravel()/(type<2.5?.232:.36);
        return militaryRotateX(n,angle);
      }
      vec3 militaryArticulate(vec3 p){
        vec3 pitchPivot=${vector(weapon.pitchPivot)}+vec3(militaryJoints.z,0.0,0.0);
        vec3 yawPivot=${vector(weapon.yawPivot)}+vec3(militaryJoints.z,0.0,0.0);
        p=mix(p,militaryRotateX(p-pitchPivot,-militaryAim.y)+pitchPivot,militaryJoints.y);
        p=mix(p,militaryRotateY(p-yawPivot,militaryAim.x)+yawPivot,militaryJoints.x);
        p-=${vector(weapon.bodyPivot)};p=militaryRotateZ(p,militaryAim.w);p=militaryRotateX(p,militaryAim.z);return p+${vector(weapon.bodyPivot)};
      }
      vec3 militaryArticulateNormal(vec3 n){
        n=mix(n,militaryRotateX(n,-militaryAim.y),militaryJoints.y);
        n=mix(n,militaryRotateY(n,militaryAim.x),militaryJoints.x);
        return militaryRotateX(militaryRotateZ(n,militaryAim.w),militaryAim.z);
      }
      mat4 militaryFrame(float row){float x=militaryIndex.y*4.0;
        return mat4(texture2D(militaryClips,vec2((x+.5)/${rig.width}.0,(row+.5)/${rig.height}.0)),
          texture2D(militaryClips,vec2((x+1.5)/${rig.width}.0,(row+.5)/${rig.height}.0)),
          texture2D(militaryClips,vec2((x+2.5)/${rig.width}.0,(row+.5)/${rig.height}.0)),
          texture2D(militaryClips,vec2((x+3.5)/${rig.width}.0,(row+.5)/${rig.height}.0)));}
      mat4 militarySample(float clip,float f){
        float row=clip*${rig.frames}.0+floor(f);float next=min(row+1.0,(clip+1.0)*${rig.frames}.0-1.0);
        return militaryFrame(row)*(1.0-fract(f))+militaryFrame(next)*fract(f);}
      mat4 militaryPose(){
        ${rig.kind==='soldier'?`if(militaryState.x<-.5)return militarySample(4.0,clamp((militaryTime-militaryState.y)/${INFANTRY_FALL_DURATION},0.0,1.0)*${rig.frames-1}.0);`:''}
        float elapsed=militaryTime-militaryState.z;
        float locomotion=militaryState.x>1.5?2.0:(militaryState.x>.05?1.0:0.0);
        float f=fract(militaryTime*(militaryState.x>1.5?1.8:1.0)+militaryState.y)*${rig.frames-1}.0;
        mat4 pose=militarySample(locomotion,f);
        if(elapsed>=0.0&&elapsed<${duration}){
          float attackFrame=elapsed/${duration}*${rig.frames-1}.0;
          // Recoil overlays locomotion rather than replacing the whole pose.
          // A firing soldier keeps striding; helicopter rotors never rewind.
          pose+=militarySample(3.0,attackFrame)-militarySample(0.0,attackFrame);
        }
        return pose;}
      \n`+shader.vertexShader;
    if(!depth)shader.vertexShader=shader.vertexShader.replace('#include <beginnormal_vertex>',`#include <beginnormal_vertex>
      militaryRig=militaryPose();objectNormal=militaryArticulateNormal(mat3(militaryRig)*militaryTrackNormal(objectNormal));`);
    shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
      ${depth?'militaryRig=militaryPose();':''}transformed=militaryArticulate((militaryRig*vec4(militaryTrackPoint(transformed),1.0)).xyz);
      ${rig.kind==='soldier'?`if(militaryState.x<-.5)transformed.y-=militaryState.z*smoothstep(0.0,1.0,clamp((militaryTime-militaryState.y)/${INFANTRY_FALL_DURATION},0.0,1.0));`:''}`);
    if(!depth)shader.vertexShader=shader.vertexShader.replace('#include <color_vertex>',`#include <color_vertex>
      if(militaryIndex.x>-.5){
        vec3 militaryBody=militaryColor(militaryColors.x),militaryLight=militaryColor(militaryColors.y),militaryDark=militaryColor(militaryColors.z);
        vColor.rgb=militaryIndex.x<.5?militaryBody:militaryIndex.x<1.5?militaryLight:militaryIndex.x<2.5?militaryDark:
          militaryIndex.x<3.5?mix(militaryBody,militaryDark,.30):militaryIndex.x<4.5?mix(militaryBody,militaryLight,.22):vec3(.83,.85,.77);
      }`);
  };
  material.customProgramCacheKey=()=>`military-rig-motion-v6:${rig.kind}:${rig.width}:${rig.height}:${duration}:${depth}`;
  return material;
}

/** Two instanced draws per kind at most. Commands touch instance buffers; ordinary
 * animation advances one uniform. LOD/culling repacks at most six times a second. */
export function createMilitaryBatch(parent,{capacity=2048,world}={}){
  if(!Number.isSafeInteger(capacity)||capacity<1||capacity>8192)throw new RangeError('Military capacity must be 1–8192');
  const packedColor=c=>(Math.round(THREE.MathUtils.clamp(c.r,0,1)*255)*65536+Math.round(THREE.MathUtils.clamp(c.g,0,1)*255)*256+Math.round(THREE.MathUtils.clamp(c.b,0,1)*255));
  const root=new THREE.Group();root.name='military-assets';parent.add(root);
  const time={value:0},batches=[],byKind=new Map(),units=[],lookup=new Map(),colorCache=new Map();
  let disposed=false,dirty=true,lodAt=-Infinity,poseWrites=0,uploads=0,lastCamera=null,lastHeight=0,lastDetail=false;
  const worldMatrix=new Float64Array(16),worldPoint=new THREE.Vector3(),viewMatrix=new Float64Array(16),projectionMatrix=new Float64Array(16),clipMatrix=new THREE.Matrix4(),frustum=new THREE.Frustum(),sphere=new THREE.Sphere();
  for(const kind of MILITARY_KINDS){
    const pair=[];
    for(const low of [false,true]){
      const rig=compileMilitaryRig(kind,{low}),geometry=rig.geometry;
      for(const name of ['militaryState','militaryBody','militaryColors'])geometry.setAttribute(name,new THREE.InstancedBufferAttribute(new Float32Array(capacity*3),3).setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute('militaryTravel',new THREE.InstancedBufferAttribute(new Float32Array(capacity*2),2).setUsage(THREE.DynamicDrawUsage));
      geometry.setAttribute('militaryAim',new THREE.InstancedBufferAttribute(new Float32Array(capacity*4),4).setUsage(THREE.DynamicDrawUsage));
      const material=animateMaterial(applySceneStyle(new THREE.MeshStandardMaterial({name:`${kind}-${low?'far':'near'}`,vertexColors:true,roughness:1,flatShading:true})),rig,time,MILITARY_ART[kind].attackDuration);
      const mesh=new THREE.InstancedMesh(geometry,material,capacity);mesh.name=material.name;mesh.count=0;mesh.frustumCulled=false;mesh.castShadow=!low;mesh.receiveShadow=true;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const depth=animateMaterial(new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking}),rig,time,MILITARY_ART[kind].attackDuration,{depth:true});mesh.customDepthMaterial=depth;
      root.add(mesh);const batch={kind,low,rig,mesh,depth,count:0};batches.push(batch);pair.push(batch);
    }
    byKind.set(kind,pair);
  }
  function shades(team){const key=typeof team==='string'?team:JSON.stringify(team??'teal');if(!colorCache.has(key)){const colors=militaryColors(team);if(colorCache.size>=64)colorCache.delete(colorCache.keys().next().value);colorCache.set(key,colors);}return colorCache.get(key);}
  function setUnits(values){
    if(disposed)return; if(!Array.isArray(values)||values.length>capacity)throw new RangeError('Military unit capacity exceeded');
    const ids=new Set();
    for(const unit of values){
      const invalid=[];
      if(unit?.id==null||ids.has(unit.id))invalid.push('id');if(!MILITARY_KINDS.includes(unit?.kind))invalid.push('kind');
      for(const key of ['x','y','z'])if(!Number.isFinite(unit?.[key]))invalid.push(key);
      for(const key of ['heading','aimYaw','elevation','pitch','roll','leftTravel','rightTravel','deathStart','deathDrop'])if(!Number.isFinite(unit?.[key]??0))invalid.push(key);
      if(!Number.isFinite(unit?.scale??1)||(unit?.scale??1)<=0)invalid.push('scale');
      if(invalid.length)throw new TypeError(`Invalid military unit ${String(unit?.id??'<missing>')}: ${invalid.join(', ')}`);
      ids.add(unit.id);shades(unit.team);
    }
    const attacks=new Map(units.map(unit=>[unit.id,unit.attackStart]));units.length=0;lookup.clear();
    for(const unit of values){const record={...unit,heading:unit.heading??0,aimYaw:unit.aimYaw??0,elevation:unit.elevation??MILITARY_WEAPONS[unit.kind].restElevation,pitch:unit.pitch??0,roll:unit.roll??0,scale:unit.scale??1,leftTravel:unit.leftTravel??0,rightTravel:unit.rightTravel??0,moving:unit.moving?1:0,sprinting:!!unit.sprinting,phase:Number.isFinite(unit.phase)?unit.phase:0,attackStart:attacks.get(unit.id)??-100,batch:null,slot:-1,colors:shades(unit.team)};units.push(record);lookup.set(record.id,record);}dirty=true;
  }
  function setPose(id,pose){
    const unit=lookup.get(id);if(disposed||!unit)return false;
    for(const key of ['x','y','z','heading','scale','aimYaw','elevation','pitch','roll','leftTravel','rightTravel'])if(pose[key]!==undefined&&(!Number.isFinite(pose[key])||key==='scale'&&pose[key]<=0))return false;
    for(const key of ['x','y','z','heading','scale','moving','sprinting','shotSequence','aimYaw','elevation','pitch','roll','leftTravel','rightTravel'])if(pose[key]!==undefined)unit[key]=key==='moving'?Number(!!pose[key]):pose[key];dirty=true;return true;
  }
  function setColor(id,team){const unit=lookup.get(id);if(disposed||!unit)return false;unit.colors=shades(team);unit.team=team;dirty=true;return true;}
  function attack(id){
    const unit=lookup.get(id);if(disposed||!unit)return null;
    // Machine-gun flashes live in the effect pool. A burst must not restart
    // the aircraft animation or upload an otherwise unchanged instance.
    if(unit.kind==='helicopter')return {duration:MILITARY_ART[unit.kind].attackDuration,fireDelay:0,projectile:MILITARY_ART[unit.kind].projectile};
    unit.attackStart=time.value-MILITARY_ART[unit.kind].attackDuration*.18;
    if(unit.batch){const attr=unit.batch.mesh.geometry.attributes.militaryState;attr.setZ(unit.slot,unit.attackStart);attr.needsUpdate=true;uploads++;}
    return {duration:MILITARY_ART[unit.kind].attackDuration,fireDelay:0,projectile:MILITARY_ART[unit.kind].projectile};
  }
  function muzzleAt(id,target=new THREE.Vector3()){
    const unit=lookup.get(id);if(!unit)return null;root.updateWorldMatrix(true,false);
    if(world?.surface){rigidSurfacePoseMatrix(world,unit.x,unit.y,unit.z,chartHeadingForSurface(world,unit.x,unit.z,0),matrix);return target.copy(getMilitaryMuzzle({...unit,x:0,y:0,z:0})).applyMatrix4(matrix).applyMatrix4(root.matrixWorld);}
    return target.copy(getMilitaryMuzzle(unit)).applyMatrix4(root.matrixWorld);
  }
  function forwardAt(id,target=new THREE.Vector3()){const unit=lookup.get(id);if(!unit)return null;root.updateWorldMatrix(true,false);target.copy(getMilitaryForward(unit));if(world?.surface){rigidSurfacePoseMatrix(world,unit.x,unit.y,unit.z,chartHeadingForSurface(world,unit.x,unit.z,0),matrix);target.transformDirection(matrix);}return target.transformDirection(root.matrixWorld);}
  function update(elapsed,{camera,viewportHeight=720,forceDetail=false,visibilityTime=elapsed}={}){
    if(disposed||!Number.isFinite(elapsed)||elapsed<0)return;time.value=elapsed;root.updateWorldMatrix(true,false);
    if(!Number.isFinite(visibilityTime))visibilityTime=elapsed;
    if(!dirty&&visibilityTime-lodAt<1/6)return;
    lodAt=visibilityTime;
    const changed=dirty||root.matrixWorld.elements.some((v,i)=>v!==worldMatrix[i])||camera!==lastCamera||viewportHeight!==lastHeight||forceDetail!==lastDetail||camera&&(camera.matrixWorld.elements.some((v,i)=>v!==viewMatrix[i])||camera.projectionMatrix.elements.some((v,i)=>v!==projectionMatrix[i]));
    if(!changed)return;worldMatrix.set(root.matrixWorld.elements);dirty=false;lastCamera=camera;lastHeight=viewportHeight;lastDetail=forceDetail;
    if(camera){viewMatrix.set(camera.matrixWorld.elements);projectionMatrix.set(camera.projectionMatrix.elements);frustum.setFromProjectionMatrix(clipMatrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));}
    for(const batch of batches)batch.count=0;
    for(const unit of units){
      let pixels=Infinity,visible=true;
      if(camera){
        const h=unit.kind==='soldier'?.78:unit.kind==='helicopter'?3:1.7;
        surfacePoint(world,unit.x,unit.y,unit.z,worldPoint).applyMatrix4(root.matrixWorld);const distance=camera.position.distanceTo(worldPoint);
        pixels=camera.isOrthographicCamera?h*unit.scale*viewportHeight*camera.zoom/(camera.top-camera.bottom):h*unit.scale*viewportHeight/(2*Math.tan(camera.fov*Math.PI/360)*Math.max(1,distance));
        surfacePoint(world,unit.x,unit.y+h*.5,unit.z,sphere.center);sphere.radius=(unit.kind==='helicopter'?3:unit.kind==='soldier'?.55:2.4)*unit.scale;sphere.applyMatrix4(root.matrixWorld);
        visible=distance<(camera.far??Infinity)&&pixels>1.0&&frustum.intersectsSphere(sphere);
      }
      if(!visible){unit.batch=null;unit.slot=-1;continue;}
      const batch=byKind.get(unit.kind)[!forceDetail&&pixels<38?1:0],i=batch.count++,mesh=batch.mesh;unit.batch=batch;unit.slot=i;
      scale.setScalar(unit.scale);
      if(world?.surface)rigidSurfacePoseMatrix(world,unit.x,unit.y,unit.z,chartHeadingForSurface(world,unit.x,unit.z,unit.heading),matrix).scale(scale);
      else{rotation.setFromAxisAngle(up,unit.heading);matrix.compose(unit,rotation,scale);}
      mesh.setMatrixAt(i,matrix);poseWrites++;
      const falling=unit.kind==='soldier'&&Number.isFinite(unit.deathStart);
      mesh.geometry.attributes.militaryState.setXYZ(i,falling?-1:unit.moving?(unit.sprinting?2:1):0,falling?unit.deathStart:unit.phase,falling?(unit.deathDrop??0):unit.attackStart);
      mesh.geometry.attributes.militaryAim.setXYZW(i,unit.aimYaw,unit.elevation,unit.pitch,unit.roll);
      mesh.geometry.attributes.militaryTravel.setXY(i,unit.leftTravel,unit.rightTravel);
      const color=unit.colors.body;mesh.geometry.attributes.militaryBody.setXYZ(i,color.r,color.g,color.b);
      mesh.geometry.attributes.militaryColors.setXYZ(i,packedColor(color),packedColor(unit.colors.light),packedColor(unit.colors.dark));
    }
    for(const batch of batches){batch.mesh.count=batch.count;batch.mesh.visible=batch.count>0;if(!batch.count)continue;batch.mesh.instanceMatrix.needsUpdate=true;for(const name of ['militaryState','militaryBody','militaryColors','militaryAim','militaryTravel'])batch.mesh.geometry.attributes[name].needsUpdate=true;uploads++;}
  }
  function stats(){return {units:units.length,visible:batches.reduce((n,b)=>n+b.count,0),near:batches.filter(b=>!b.low).reduce((n,b)=>n+b.count,0),far:batches.filter(b=>b.low).reduce((n,b)=>n+b.count,0),drawCalls:batches.filter(b=>b.count).length,triangles:batches.reduce((n,b)=>n+b.count*b.rig.triangles,0),poseWrites,uploads,capacity,
    animationBytes:batches.reduce((n,b)=>n+b.rig.texture.image.data.byteLength,0),disposed};}
  return {root,setUnits,setPose,setColor,attack,muzzleAt,forwardAt,update,get stats(){return stats();},
    dispose(){if(disposed)return;disposed=true;root.removeFromParent();for(const batch of batches){batch.rig.dispose();batch.mesh.material.dispose();batch.depth.dispose();batch.mesh.dispose();}lookup.clear();units.length=0;colorCache.clear();}};
}
