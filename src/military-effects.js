import * as THREE from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {C} from './palette.js';
import {applySceneStyle} from './scene-style.js';
import {militaryProjectileLocalPoint} from './military-abilities.js';

const DURATIONS=Object.freeze({tracer:.08,shell:.7,arc:1.4,rocket:.8,piercing:.7,helix:.8,bomb:1});
const SURFACES=new Set(['grass','sand','water','stone']);
const CONTACTS=new Set(['footstep','track','vehicle-track','rotor','charge','ram-impact']);
const TRAIL_STEP=.075,TAU=Math.PI*2;
const PIERCE=new THREE.Color('#dcf7ff');
const BOMB=new THREE.Color('#343d40'),RUSH=new THREE.Color('#f4cf7c');
const HOT=new THREE.Color('#fff3bd'),BULLET=new THREE.Color('#d5d2b9'),FLAME=new THREE.Color('#ff9b36'),EMBER=new THREE.Color('#e96c28');
const noise=n=>{const value=Math.sin(n*127.1+311.7)*43758.5453;return value-Math.floor(value);};
const clamp=(value,low,high)=>Math.max(low,Math.min(high,value));
const coordinate=value=>Number.isFinite(value)&&Math.abs(value)<=1e7;
const pointValid=point=>point&&coordinate(point.x)&&coordinate(point.y)&&coordinate(point.z);
function capacity(value,name,maximum){
  if(!Number.isSafeInteger(value)||value<0||value>maximum)throw new RangeError(`${name} must be an integer from 0 to ${maximum}`);
  return value;
}
// Three levels cover every allowed pool size (at most 16,384 slots).
// Lowest-free selection preserves stable instance ordering after expiration;
// the age list independently preserves oldest-first saturation recycling.
const firstBit=bits=>31-Math.clz32(bits&-bits);
function resetPool(target){
  target.active=0;target.head=target.tail=-1;target.freeTop=0;target.nextExpiry=Infinity;
  target.freeGroups.fill(0);
  for(let word=0;word<target.freeWords.length;word++){
    const remaining=Math.min(32,target.slots.length-word*32);
    target.freeWords[word]=remaining===32?0xffffffff:2**remaining-1;
    target.freeGroups[word>>>5]|=1<<(word&31);target.freeTop|=1<<(word>>>5);
  }
  for(const slot of target.slots){slot.active=false;slot.previous=slot.next=-1;}
}
function pool(size){
  const words=Math.ceil(size/32);
  const target={slots:Array.from({length:size},(_,index)=>({index,active:false,serial:0,previous:-1,next:-1})),recycled:0,
    freeWords:new Uint32Array(words),freeGroups:new Uint32Array(Math.ceil(words/32))};
  resetPool(target);return target;
}
function unlink(target,slot){
  if(slot.previous<0)target.head=slot.next;else target.slots[slot.previous].next=slot.next;
  if(slot.next<0)target.tail=slot.previous;else target.slots[slot.next].previous=slot.previous;
  slot.previous=slot.next=-1;
}
function release(target,slot){
  unlink(target,slot);slot.active=false;target.active--;
  const word=slot.index>>>5,group=word>>>5;
  target.freeWords[word]|=1<<(slot.index&31);target.freeGroups[group]|=1<<(word&31);target.freeTop|=1<<group;
}
function projectileGeometry(rocket){
  const body=new THREE.CylinderGeometry(.075,.075,.32,6).rotateX(Math.PI/2);
  const nose=new THREE.ConeGeometry(.075,.16,6).rotateX(Math.PI/2).translate(0,0,.24);
  const parts=[body,nose];
  if(rocket){
    parts.push(new THREE.BoxGeometry(.27,.016,.16).translate(0,0,-.12));
    parts.push(new THREE.BoxGeometry(.016,.27,.16).translate(0,0,-.12));
  }
  const geometry=mergeGeometries(parts);for(const part of parts)part.dispose();return geometry;
}
function opacityMaterial(basic=false){
  const material=basic?new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,depthWrite:false,toneMapped:false}):
    new THREE.MeshStandardMaterial({color:0xffffff,transparent:true,depthWrite:false,roughness:1,flatShading:true});
  material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute float effectOpacity; varying float vEffectOpacity;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvEffectOpacity = effectOpacity;');
    shader.fragmentShader='varying float vEffectOpacity;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\ndiffuseColor.a *= vEffectOpacity;');
  };
  material.customProgramCacheKey=()=>`military-effect-opacity-v1:${basic?'basic':'lit'}`;
  applySceneStyle(material,{kind:basic?'lamp':'asset'});return material;
}

/** Cosmetic only. Positions are world coordinates with an identity parent.
 * fire/contact enqueue into fixed pools; update(0) can flush a whole burst.
 * No scene queries, collisions, damage, timers, listeners, or animation loop.
 * Recycling a projectile cancels it without manufacturing an impact. */
export function createMilitaryEffects(parent,{maxProjectiles=48,maxParticles=256,maxMarks=96,maxLights=0}={}){
  if(!parent?.isObject3D)throw new TypeError('Effects require a Three.js parent');
  capacity(maxProjectiles,'maxProjectiles',2048);capacity(maxParticles,'maxParticles',16384);capacity(maxMarks,'maxMarks',8192);
  capacity(maxLights,'maxLights',4);
  const projectiles=pool(maxProjectiles),particles=pool(maxParticles),marks=pool(maxMarks);
  const transientPools=[particles,marks],allPools=[projectiles,particles,marks];
  const root=new THREE.Group();root.name='military-effects';parent.add(root);
  // Constant shader light count, no shadow maps and no light per projectile.
  // Keep lamps out of the mesh group shared with the flat map's effect aliases.
  const lights=Array.from({length:maxLights},()=>{const light=new THREE.PointLight(0xffbe64,0,12,2);light.name='military-flash-light';light.castShadow=false;parent.add(light);return light;});
  let time=0,serial=0,disposed=false,dirty=false,fired=0,impacts=0,contacts=0,rejected=0,lastImpact=null,emissionTransform=null;
  const lightPosition=new THREE.Vector3();
  function transformed(input,operation){
    const transform=input?.transform;
    if(transform&&(!transform.isMatrix4||!transform.elements.every(Number.isFinite)))return reject('invalid-transform');
    const previous=emissionTransform;emissionTransform=transform??null;try{return operation();}finally{emissionTransform=previous;}
  }
  function stamp(slot){slot.transformed=!!emissionTransform;if(emissionTransform){slot.transform??=new THREE.Matrix4();slot.transform.copy(emissionTransform);}}
  const poseAhead=new THREE.Vector3(),poseBehind=new THREE.Vector3(),streakStart=new THREE.Vector3();
  const position=new THREE.Vector3(),direction=new THREE.Vector3(),scale=new THREE.Vector3(),rotation=new THREE.Quaternion(),matrix=new THREE.Matrix4();
  const forward=new THREE.Vector3(0,0,1),up=new THREE.Vector3(0,1,0),color=new THREE.Color(),inputColor=new THREE.Color();
  function batch(name,geometry,size,basic=false){
    const opacity=new THREE.InstancedBufferAttribute(new Float32Array(size),1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('effectOpacity',opacity);
    const material=opacityMaterial(basic),mesh=new THREE.InstancedMesh(geometry,material,size);
    mesh.name=`military-${name}`;mesh.count=0;mesh.visible=false;mesh.frustumCulled=false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.castShadow=false;mesh.receiveShadow=false;
    if(size){mesh.setColorAt(0,C.white);mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);}
    root.add(mesh);return {mesh,opacity,count:0};
  }
  const shellBatch=batch('shells',projectileGeometry(false),maxProjectiles);
  const rocketBatch=batch('rockets',projectileGeometry(true),maxProjectiles);
  const lightBatch=batch('flashes',new THREE.IcosahedronGeometry(1,0),maxProjectiles+maxParticles,true);
  const glowBatch=batch('glows',new THREE.SphereGeometry(1,12,8),maxProjectiles+maxParticles,true);
  glowBatch.mesh.material.blending=THREE.AdditiveBlending;
  const glowBefore=glowBatch.mesh.material.onBeforeCompile,glowKey=glowBatch.mesh.material.customProgramCacheKey();
  glowBatch.mesh.material.onBeforeCompile=(shader,renderer)=>{
    glowBefore(shader,renderer);
    shader.vertexShader='varying vec3 vGlowNormal;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvGlowNormal=normalize(normalMatrix*mat3(instanceMatrix)*normal);');
    shader.fragmentShader='varying vec3 vGlowNormal;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\ndiffuseColor.a*=pow(abs(normalize(vGlowNormal).z),3.0);');
  };
  glowBatch.mesh.material.customProgramCacheKey=()=>`${glowKey}:soft-glow-v1`;
  const streakBatch=batch('streaks',new THREE.BoxGeometry(1,1,1),maxProjectiles+maxParticles,true);
  const particleBatch=batch('particles',new THREE.IcosahedronGeometry(1,0),maxParticles);
  const markBatch=batch('marks',new THREE.CircleGeometry(1,8).rotateX(-Math.PI/2),maxMarks);
  const trackShape=new THREE.InstancedBufferAttribute(new Float32Array(maxMarks),1).setUsage(THREE.DynamicDrawUsage);markBatch.mesh.geometry.setAttribute('effectTrack',trackShape);
  const markBefore=markBatch.mesh.material.onBeforeCompile;
  markBatch.mesh.material.onBeforeCompile=(shader,renderer)=>{markBefore(shader,renderer);shader.vertexShader='attribute float effectTrack;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\ntransformed.xz=mix(transformed.xz,clamp(transformed.xz*2.0,-1.0,1.0),effectTrack);');};
  markBatch.mesh.material.customProgramCacheKey=()=> 'military-ground-marks-v2';
  // A local 64m window shares the actual mark pool. It is only rasterized for
  // nearby walking vegetation, at 10Hz; no terrain/grass instances are rebuilt.
  const maskSize=256,maskData=new Uint8Array(maskSize*maskSize),maskTexture=new THREE.DataTexture(maskData,maskSize,maskSize,THREE.RedFormat,THREE.UnsignedByteType);
  maskTexture.minFilter=maskTexture.magFilter=THREE.LinearFilter;maskTexture.generateMipmaps=false;maskTexture.needsUpdate=true;
  const groundTracks={texture:maskTexture,frameInverse:new THREE.Matrix4(),extent:32,revision:0};
  const maskCenter=new THREE.Vector3(),maskAxisX=new THREE.Vector3(),maskAxisZ=new THREE.Vector3();
  let maskAt=-Infinity,maskWasActive=false,maskDirty=false;
  function updateGroundTracks(frame){
    if(disposed||!frame?.isMatrix4||time<maskAt+.1)return;
    let active=false;for(const slot of marks.slots)if(slot.active&&slot.flatten){active=true;break;}
    if(!active&&!maskWasActive&&!maskDirty)return;
    maskAt=time;maskWasActive=active;maskDirty=false;groundTracks.frameInverse.copy(frame).invert();maskData.fill(0);
    const extent=groundTracks.extent,pixels=maskSize/(extent*2),inverse=groundTracks.frameInverse;
    for(const slot of marks.slots)if(slot.active&&slot.flatten){
      maskCenter.set(slot.x,slot.y,slot.z);maskAxisX.set(Math.cos(slot.heading),0,-Math.sin(slot.heading));maskAxisZ.set(Math.sin(slot.heading),0,Math.cos(slot.heading));
      if(slot.transformed){maskCenter.applyMatrix4(slot.transform);maskAxisX.transformDirection(slot.transform);maskAxisZ.transformDirection(slot.transform);}
      maskCenter.applyMatrix4(inverse);maskAxisX.transformDirection(inverse);maskAxisZ.transformDirection(inverse);
      const cx=maskCenter.x,cz=maskCenter.z,sx=slot.sx,sz=slot.sz,pad=1/pixels;
      const rx=Math.abs(maskAxisX.x)*sx+Math.abs(maskAxisZ.x)*sz+pad,rz=Math.abs(maskAxisX.z)*sx+Math.abs(maskAxisZ.z)*sz+pad;
      if(Math.abs(cx)>extent+rx||Math.abs(cz)>extent+rz)continue;
      const minX=Math.max(0,Math.floor((cx-rx+extent)*pixels)),maxX=Math.min(maskSize-1,Math.ceil((cx+rx+extent)*pixels));
      const minZ=Math.max(0,Math.floor((cz-rz+extent)*pixels)),maxZ=Math.min(maskSize-1,Math.ceil((cz+rz+extent)*pixels));
      const fade=(1-clamp((time-slot.born)/slot.life,0,1))**2;
      for(let z=minZ;z<=maxZ;z++)for(let x=minX;x<=maxX;x++){
        const dx=(x+.5)/pixels-extent-cx,dz=(z+.5)/pixels-extent-cz;
        const across=Math.abs(dx*maskAxisX.x+dz*maskAxisX.z),along=Math.abs(dx*maskAxisZ.x+dz*maskAxisZ.z);
        const edge=Math.min((sx+pad*.5-across)/pad,(sz+pad*.5-along)/pad),value=Math.round(255*fade*clamp(edge,0,1));
        const index=z*maskSize+x;if(value>maskData[index])maskData[index]=value;
      }
    }
    maskTexture.needsUpdate=true;groundTracks.revision++;
  }
  markBatch.mesh.material.polygonOffset=true;markBatch.mesh.material.polygonOffsetFactor=-1;markBatch.mesh.material.polygonOffsetUnits=-1;
  const batches=[shellBatch,rocketBatch,lightBatch,glowBatch,particleBatch,markBatch,streakBatch];
  function acquire(target){
    if(!target.slots.length)return null;
    let slot;
    if(target.freeTop){
      const group=firstBit(target.freeTop),word=group*32+firstBit(target.freeGroups[group]),index=word*32+firstBit(target.freeWords[word]);
      target.freeWords[word]&=~(1<<(index&31));
      if(!target.freeWords[word]){
        target.freeGroups[group]&=~(1<<(word&31));
        if(!target.freeGroups[group])target.freeTop&=~(1<<group);
      }
      slot=target.slots[index];target.active++;
    }else{slot=target.slots[target.head];unlink(target,slot);target.recycled++;}
    slot.previous=target.tail;slot.next=-1;
    if(target.tail<0)target.head=slot.index;else target.slots[target.tail].next=slot.index;
    target.tail=slot.index;slot.active=true;slot.serial=++serial;stamp(slot);dirty=true;return slot;
  }
  function reject(code){rejected++;return {ok:false,code};}
  function readColor(value,fallback){
    if(value===undefined){inputColor.copy(fallback);return true;}
    if(value?.isColor){
      if(![value.r,value.g,value.b].every(channel=>Number.isFinite(channel)&&channel>=0&&channel<=16))return false;
      inputColor.copy(value);return true;
    }
    if(Number.isInteger(value)&&value>=0&&value<=0xffffff){inputColor.setHex(value);return true;}
    if(typeof value==='string'&&(/^#(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(value)||Object.hasOwn(THREE.Color.NAMES,value.toLowerCase()))){inputColor.set(value.toLowerCase());return true;}
    return false;
  }
  function particle({born=time,life=.5,x,y,z,vx=0,vy=0,vz=0,gravity=0,size=.1,aspect=1,heading=0,spin=0,alpha=.5,tint=C.soilLight,mode='dust',glow=true,dx=0,dy=0,dz=1,length=0}){
    const slot=acquire(particles);if(!slot)return;
    Object.assign(slot,{born,life,x,y,z,vx,vy,vz,gravity,size,aspect,heading,spin,alpha,mode,glow,dx,dy,dz,length,r:tint.r,g:tint.g,b:tint.b});
    particles.nextExpiry=Math.min(particles.nextExpiry,born+life);
  }
  function mark({born=time,life=3,x,y,z,sx=.2,sz=.2,heading=0,alpha=.2,tint=C.soil,expand=0,flatten=false}){
    const slot=acquire(marks);if(!slot)return;
    Object.assign(slot,{born,life,x,y:y+.018,z,sx,sz,heading,alpha,expand,flatten,r:tint.r,g:tint.g,b:tint.b});
    marks.nextExpiry=Math.min(marks.nextExpiry,born+life);if(flatten)maskDirty=true;
  }
  function pose(shot,at){
    const u=clamp((at-shot.born)/shot.duration,0,1);
    if(shot.kind==='helix'){
      militaryProjectileLocalPoint(shot,u,position);
      militaryProjectileLocalPoint(shot,Math.min(1,u+.001),poseAhead);
      militaryProjectileLocalPoint(shot,Math.max(0,u-.001),poseBehind);
      direction.subVectors(poseAhead,poseBehind);
      if(direction.lengthSq()<1e-16)direction.copy(forward);else direction.normalize();
      return;
    }
    position.set(shot.fx+(shot.tx-shot.fx)*u,shot.fy+(shot.ty-shot.fy)*u+4*shot.height*u*(1-u),shot.fz+(shot.tz-shot.fz)*u);
    direction.set(shot.tx-shot.fx,shot.ty-shot.fy+4*shot.height*(1-2*u),shot.tz-shot.fz);
    if(direction.lengthSq()<1e-16){if(shot.kind==='bomb')direction.set(0,-1,0);else direction.copy(forward);}else direction.normalize();
  }
  function fire(input){
    if(disposed)return {ok:false,code:'disposed'};
    if(!input||!Object.hasOwn(DURATIONS,input.kind)||!pointValid(input.from)||!pointValid(input.to))return reject('invalid-projectile');
    const surface=input.surface??'grass';if(!SURFACES.has(surface)||!readColor(input.color,input.kind==='tracer'?C.gold:input.kind==='bomb'?BOMB:C.metal))return reject('invalid-appearance');
    if(input.duration!==undefined&&(!Number.isFinite(input.duration)||input.duration<=0||input.duration>10)
      ||input.arcHeight!==undefined&&(!Number.isFinite(input.arcHeight)||input.arcHeight<0||input.arcHeight>100)
      ||input.groundY!==undefined&&!coordinate(input.groundY)
      ||input.helixPhase!==undefined&&!Number.isFinite(input.helixPhase)
      ||input.helixRadius!==undefined&&(!Number.isFinite(input.helixRadius)||input.helixRadius<0||input.helixRadius>5)
      ||input.helixTurns!==undefined&&(!Number.isFinite(input.helixTurns)||input.helixTurns<0||input.helixTurns>12))return reject('invalid-trajectory');
    const shot=acquire(projectiles);if(!shot)return {ok:false,code:'capacity-zero'};
    const {from,to,kind}=input,distance=Math.hypot(to.x-from.x,to.y-from.y,to.z-from.z);
    Object.assign(shot,{kind,surface,born:time,duration:input.duration??(kind==='tracer'?clamp(distance/180,.025,.4):DURATIONS[kind]),fx:from.x,fy:from.y,fz:from.z,tx:to.x,ty:to.y,tz:to.z,
      height:input.arcHeight??(kind==='arc'?clamp(distance*.35,1.5,12):0),groundY:input.groundY??to.y,nextTrail:1,r:inputColor.r,g:inputColor.g,b:inputColor.b});
    shot.localFrom??={};shot.localTo??={};Object.assign(shot.localFrom,from);Object.assign(shot.localTo,to);
    shot.projectileId=input.projectileId??null;shot.terminalAt=Infinity;
    shot.arcHeight=shot.height;shot.helixPhase=input.helixPhase??0;shot.helixRadius=kind==='helix'?(input.helixRadius??.6):0;shot.helixTurns=input.helixTurns??3;
    // Sample enough points to preserve the spiral even for a short shot, but
    // bound each projectile's total emission work independently of frame rate.
    shot.trailStep=kind==='helix'?shot.duration/clamp(Math.ceil(Math.max(shot.duration*32,shot.helixTurns*18)),12,192):TRAIL_STEP;
    const id=shot.serial;fired++;
    const bullet=kind==='tracer',strength=bullet?.045:kind==='arc'?.42:.29;
    if(input.muzzle!==false&&kind!=='bomb'){
      particle({x:from.x,y:from.y,z:from.z,life:bullet?.045:.12,size:strength,aspect:1.3,tint:bullet?BULLET:HOT,alpha:bullet?.7:1,mode:'flash',glow:!bullet,heading:noise(id)*TAU});
      if(!bullet)particle({x:from.x,y:from.y,z:from.z,life:.20,size:strength*.9,tint:FLAME,alpha:.85,mode:'flash'});
    }
    return {ok:true,id,duration:shot.duration};
  }
  function impact(shot,point){
    if(shot.kind==='piercing')streak(shot,time,point);
    if(shot.kind==='helix')helixTrail(shot,time,point);
    if(point){shot.tx=point.x;shot.ty=point.y;shot.tz=point.z;}
    impacts++;lastImpact={id:shot.serial,kind:shot.kind,surface:shot.surface,x:shot.tx,y:shot.ty,z:shot.tz,time};
    const water=shot.surface==='water',stone=shot.surface==='stone',sand=shot.surface==='sand';
    const nonExplosive=shot.kind==='tracer'||shot.kind==='piercing';
    const heavy=shot.kind==='arc'||shot.kind==='bomb';
    const count=nonExplosive?3:heavy?12:8,force=nonExplosive?.38:heavy?1.3:1;
    const tint=water?C.foam:stone?C.rockLight:sand?C.sand:C.soilLight;
    for(let index=0;index<count;index++){
      const seed=shot.serial*31+index*7,angle=noise(seed)*TAU,speed=(.32+noise(seed+1)*.9)*force;
      particle({x:shot.tx,y:shot.ty+.035,z:shot.tz,born:time,life:water||stone?.45+noise(seed+2)*.35:.65+noise(seed+2)*.45,
        vx:Math.sin(angle)*speed,vz:Math.cos(angle)*speed,vy:(water?1.2:stone?.7:.25)*force+noise(seed+3)*.5,
        gravity:water||stone?3:0,size:(water?.045:stone?.06:.15)*( .7+noise(seed+4)*.6)*force,
        aspect:water?2.5:stone?1.3:.8,heading:angle,spin:stone?3:0,tint,alpha:water?.75:stone?.85:.42,mode:water?'splash':stone?'chip':'dust'});
    }
    if(!water){
      const explosive=!nonExplosive;
      if(explosive||stone)particle({x:shot.tx,y:shot.ty+.15,z:shot.tz,life:explosive?.22:.045,size:explosive?.7*force:.035,tint:explosive?HOT:BULLET,alpha:explosive?1:.6,mode:'flash',glow:explosive});
      if(explosive)for(let i=0;i<5;i++){
        const angle=noise(shot.serial*13+i)*TAU,speed=.5+noise(shot.serial+i)*1.2;
        particle({x:shot.tx,y:shot.ty+.15,z:shot.tz,vx:Math.sin(angle)*speed,vy:.9,vz:Math.cos(angle)*speed,life:.45+i*.045,size:.26*force,tint:i%2?FLAME:EMBER,alpha:.8,mode:'fire'});
      }
    }
    if(shot.ty<=shot.groundY+1.5)mark({x:shot.tx,y:shot.groundY,z:shot.tz,born:time,life:water?1:3.5,sx:.25*force,sz:.19*force,heading:noise(shot.serial+9)*TAU,
      alpha:water?.18:stone?.14:.22,tint:water?C.foam:stone?C.rockDark:C.soil,expand:water?3:.12});
    release(projectiles,shot);dirty=true;
  }
  function streak(shot,at,endPoint){
    const start=Math.max(shot.born,shot.born+(shot.nextTrail-1)*TRAIL_STEP);
    if(at<=start&&!endPoint)return;
    pose(shot,start);streakStart.copy(position);if(endPoint)position.copy(endPoint);else pose(shot,at);
    const length=position.distanceTo(streakStart);if(length<1e-7)return;
    direction.subVectors(position,streakStart).normalize();
    position.add(streakStart).multiplyScalar(.5);
    particle({x:position.x,y:position.y,z:position.z,born:at,life:.55,size:.035,length,dx:direction.x,dy:direction.y,dz:direction.z,tint:PIERCE,alpha:.85,mode:'streak',glow:false});
  }
  function trail(shot){
    if(shot.kind==='piercing'){streak(shot,time);shot.nextTrail++;return;}
    if(shot.kind==='helix'){helixTrail(shot,time);shot.nextTrail++;return;}
    pose(shot,time);const seed=shot.serial*67+shot.nextTrail*13;
    particle({x:position.x,y:position.y,z:position.z,born:time,life:.42+noise(seed)*.2,size:.09+noise(seed+1)*.035,
      vx:(noise(seed+2)-.5)*.12,vy:.16,vz:(noise(seed+3)-.5)*.12,tint:C.rockLight,alpha:.3,mode:'smoke'});
    shot.nextTrail++;
  }
  function helixTrail(shot,at,endPoint){
    const start=shot.born+(shot.nextTrail-1)*shot.trailStep;
    if(at<=start)return;
    pose(shot,start);streakStart.copy(position);if(endPoint)position.copy(endPoint);else pose(shot,at);
    const endX=position.x,endY=position.y,endZ=position.z,length=position.distanceTo(streakStart);if(length<1e-7)return;
    direction.subVectors(position,streakStart).normalize();position.add(streakStart).multiplyScalar(.5);
    // Short connected sections keep both corkscrews readable. The bright core
    // shrinks and cools first, leaving a wider, slower-drifting exhaust wake.
    particle({x:position.x,y:position.y,z:position.z,born:at,life:.48,size:.065,length,dx:direction.x,dy:direction.y,dz:direction.z,tint:HOT,alpha:.94,mode:'exhaust',glow:false});
    const seed=shot.serial*67+shot.nextTrail*13;
    if(shot.nextTrail%2===0)particle({x:endX,y:endY,z:endZ,born:at,life:.78+noise(seed)*.16,size:.1+noise(seed+1)*.025,
      vx:(noise(seed+2)-.5)*.08,vy:.10,vz:(noise(seed+3)-.5)*.08,tint:C.rockLight,alpha:.34,mode:'smoke'});
    if(shot.nextTrail%4===0)particle({x:endX,y:endY,z:endZ,born:at,life:.27,size:.035,vx:-direction.x*.7,vy:-direction.y*.7-.15,vz:-direction.z*.7,tint:EMBER,alpha:.85,mode:'fire',glow:false});
  }
  function contact(input){
    if(disposed)return {ok:false,code:'disposed'};
    if(!input||!CONTACTS.has(input.kind)||!pointValid(input.position))return reject('invalid-contact');
    const heading=input.heading??0,strength=input.strength??1,surface=input.surface??'grass';
    if(!Number.isFinite(heading)||!Number.isFinite(strength)||strength<0||!SURFACES.has(surface))return reject('invalid-contact');
    if(!strength)return {ok:true,id:null};
    const id=++serial,amount=clamp(strength,0,3),{x,y,z}=input.position,water=surface==='water',stone=surface==='stone';contacts++;
    const tint=water?C.foam:stone?C.gravel:surface==='sand'?C.sand:C.soilLight;
    if(input.kind==='charge'){
      // Kick dust out from both actual tread edges, with a low broad wake.
      // The same bounded contact budget serves every charging tank.
      const sn=Math.sin(heading),c=Math.cos(heading);
      for(const side of[-1,1]){
        const px=x+c*side*.95-sn*.8,pz=z-sn*side*.95-c*.8;
        particle({x:px,y:y+.33,z:pz,life:.18,size:.03,length:1.15,dx:sn,dy:0,dz:c,tint:RUSH,alpha:.62,mode:'streak',glow:false});
        particle({x:px,y:y+.06,z:pz,vx:c*side*.5-sn*1.3,vy:.22,vz:-sn*side*.5-c*1.3,size:.25,life:.52,aspect:.55,tint,alpha:.37,heading});
        particle({x:px-sn*.4,y:y+.035,z:pz-c*.4,vx:-sn*.65,vy:.08,vz:-c*.65,size:.22,life:.38,aspect:.3,tint,alpha:.23,heading});
      }
    }else if(input.kind==='ram-impact'){
      for(let i=0;i<9;i++){
        const seed=id*17+i*7,angle=heading+(noise(seed)-.5)*Math.PI*1.6,spark=i<4,speed=.7+noise(seed+1)*2;
        particle({x,y:y+.36,z,vx:Math.sin(angle)*speed,vy:.35+noise(seed+2),vz:Math.cos(angle)*speed,gravity:spark?5:0,
          size:spark?.035:.18,life:spark?.18:.45,aspect:spark?2:.6,tint:spark?RUSH:tint,alpha:spark?.95:.4,heading:angle,mode:spark?'flash':'dust',glow:false});
      }
    }else if(input.kind==='vehicle-track'){
      const width=input.width??.36,length=input.length??2.08,life=input.life??6;
      if(!Number.isFinite(width)||width<=0||width>4||!Number.isFinite(length)||length<=0||length>8||!Number.isFinite(life)||life<=0||life>30)return reject('invalid-track');
      if(!water&&!stone)mark({x,y,z,sx:width*.5,sz:length*.5,heading,life,alpha:.36,tint:surface==='sand'?C.desertRock:C.soil,flatten:true});
      if(input.dust!==false)particle({x,y:y+.035,z,vx:Math.sin(heading)*.08,vy:.1,vz:Math.cos(heading)*.08,size:.075*amount,life:.38,aspect:.7,tint,alpha:.17,heading});
    }else if(input.kind==='rotor'){
      const count=Math.ceil(8*amount),radius=1.1+amount*.5;
      for(let index=0;index<count;index++){
        const seed=id*13+index*11,angle=index/count*TAU+noise(seed)*.3;
        particle({x:x+Math.sin(angle)*radius,y:y+.04,z:z+Math.cos(angle)*radius,
          vx:Math.sin(angle)*(1+amount*.5),vz:Math.cos(angle)*(1+amount*.5),vy:.1+noise(seed+1)*.14,
          size:.12+noise(seed+2)*.15,life:.65+noise(seed+3)*.4,aspect:.55,tint,alpha:water?.2:.28,heading:angle});
      }
    }else{
      const tracked=input.kind==='track',count=tracked?3:2;
      for(let index=0;index<count;index++){
        const seed=id*17+index*5,angle=heading+(noise(seed)-.5)*2;
        particle({x,y:y+.035,z,vx:Math.sin(angle)*.2*amount,vy:.12*amount,vz:Math.cos(angle)*.2*amount,
          size:(tracked?.13:.07)*amount,life:.35+noise(seed+1)*.25,aspect:.75,tint,alpha:water?.25:.28,heading:angle});
      }
      if(!water&&!stone){
        const count=tracked?2:1;
        for(let index=0;index<count;index++){
          const side=tracked?(index?1:-1)*.23*amount:0;
          mark({x:x+Math.cos(heading)*side,y,z:z-Math.sin(heading)*side,life:tracked?3:1.5,
            sx:(tracked?.11:.055)*amount,sz:(tracked?.3:.11)*amount,heading,alpha:tracked?.18:.12,tint:surface==='sand'?C.desertRock:C.field});
        }
      }
    }
    return {ok:true,id};
  }
  /** A bounded destruction burst shares the projectile pools. Infantry leave
   * a small puff; vehicles scatter painted fragments, with no persistent wreck. */
  function burst({position:origin,kind='tank',color:paint,surface='grass'}={}){
    if(disposed)return {ok:false,code:'disposed'};
    if(!pointValid(origin)||!SURFACES.has(surface)||!['soldier','tank','artillery','helicopter'].includes(kind)||!readColor(paint,C.metal))return reject('invalid-burst');
    const tint=inputColor.clone(),id=++serial,small=kind==='soldier',amount=small?7:18;
    for(let i=0;i<amount;i++){
      const seed=id*19+i*13,angle=noise(seed)*TAU,chip=!small&&i%3===0,speed=(.4+noise(seed+1)*1.8)*(small?.45:1);
      particle({x:origin.x,y:origin.y+(small?.22:.55),z:origin.z,life:chip?.8:.65+noise(seed+2)*.65,
        vx:Math.sin(angle)*speed,vy:chip?1.8+noise(seed+3):.35+noise(seed+3)*.5,vz:Math.cos(angle)*speed,
        gravity:chip?5:0,size:small?.075:chip?.1:.18,aspect:chip?.65:1,spin:chip?5:0,heading:angle,
        tint:chip?tint:C.rockLight,alpha:chip?.95:.5,mode:chip?'chip':'smoke'});
    }
    if(!small){
      particle({x:origin.x,y:origin.y+.6,z:origin.z,life:.26,size:1.15,aspect:.8,tint:HOT,alpha:1,mode:'flash'});
      for(let i=0;i<7;i++){const angle=noise(id+i*17)*TAU;particle({x:origin.x,y:origin.y+.5,z:origin.z,vx:Math.sin(angle)*1.2,vz:Math.cos(angle)*1.2,vy:.7+i*.1,life:.55+i*.03,size:.36,tint:i%2?FLAME:EMBER,alpha:.85,mode:'fire'});}
    }
    return {ok:true,id};
  }
  function expire(){
    for(const target of transientPools)if(time>=target.nextExpiry){
      // Recycled records can leave an earlier lower bound, but never a late
      // one. Recompute only when that bound is reached, not for every event.
      target.nextExpiry=Infinity;
      for(const slot of target.slots)if(slot.active){
        const expiry=slot.born+slot.life;
        if(time>=expiry){release(target,slot);dirty=true;}
        else target.nextExpiry=Math.min(target.nextExpiry,expiry);
      }
    }
  }
  function write(target,slot,opacity,tint){
    const index=target.count++;matrix.compose(position,rotation,scale);if(slot.transformed)matrix.premultiply(slot.transform);target.mesh.setMatrixAt(index,matrix);
    if(tint)color.copy(tint);else color.setRGB(slot.r,slot.g,slot.b);target.mesh.setColorAt(index,color);target.opacity.setX(index,opacity);
  }
  function draw(){
    for(const target of batches)target.count=0;
    for(const shot of projectiles.slots)if(shot.active){
      pose(shot,time);rotation.setFromUnitVectors(forward,direction);
      if(shot.kind==='tracer'){scale.set(.012,.012,.46);write(lightBatch,shot,.76,BULLET);}
      else if(shot.kind==='piercing'){
        scale.set(.035,.035,.9);write(lightBatch,shot,1,PIERCE);
        const end=time,start=Math.max(shot.born,shot.born+(shot.nextTrail-1)*TRAIL_STEP);
        pose(shot,start);streakStart.copy(position);pose(shot,end);const length=position.distanceTo(streakStart);
        if(length>1e-7){position.add(streakStart).multiplyScalar(.5);scale.set(.035,.035,length);write(streakBatch,shot,.85,PIERCE);}
      }
      else if(shot.kind==='bomb'){
        scale.set(2,2,1.65);write(rocketBatch,shot,1);
        position.addScaledVector(direction,.48);scale.setScalar(.05);write(lightBatch,shot,.9,RUSH);
      }
      else{const rocket=shot.kind==='rocket'||shot.kind==='helix';scale.setScalar(rocket?1.45:shot.kind==='arc'?1.2:1);write(rocket?rocketBatch:shellBatch,shot,1);}
      if(shot.kind==='helix'){
        position.addScaledVector(direction,-.42);scale.set(.085,.085,.48);write(lightBatch,shot,1,HOT);
        scale.set(.23,.23,.65);write(glowBatch,shot,.55,FLAME);
        // Fill the fractional interval between the last fixed trail sample and
        // the missile; otherwise the exhaust visibly disconnects at high fps.
        pose(shot,shot.born+(shot.nextTrail-1)*shot.trailStep);streakStart.copy(position);pose(shot,time);
        const length=position.distanceTo(streakStart);
        if(length>1e-7){direction.subVectors(position,streakStart).normalize();rotation.setFromUnitVectors(forward,direction);position.add(streakStart).multiplyScalar(.5);scale.set(.065,.065,length);write(streakBatch,shot,.94,HOT);}
      }else if(shot.kind!=='tracer'&&shot.kind!=='piercing'&&shot.kind!=='bomb'){scale.setScalar(shot.kind==='rocket'?.43:.32);write(glowBatch,shot,.5,HOT);}
    }
    for(const slot of particles.slots)if(slot.active){
      const age=time-slot.born,u=clamp(age/slot.life,0,1),fade=(1-u)*(1-u);
      if(slot.mode==='streak'||slot.mode==='exhaust'){
        position.set(slot.x,slot.y,slot.z);direction.set(slot.dx,slot.dy,slot.dz);rotation.setFromUnitVectors(forward,direction);
        const width=slot.size*(slot.mode==='exhaust'?Math.max(.15,1-u*.85):1+u*.3);
        scale.set(width,width,slot.length);
        if(slot.mode==='exhaust')color.copy(HOT).lerp(FLAME,Math.min(1,u*2)).lerp(EMBER,u*.45);
        write(streakBatch,slot,slot.alpha*fade,slot.mode==='exhaust'?color:null);continue;
      }
      position.set(slot.x+slot.vx*age,Math.max(slot.y,slot.y+slot.vy*age-.5*slot.gravity*age*age),slot.z+slot.vz*age);
      rotation.setFromAxisAngle(up,slot.heading+slot.spin*age);
      const size=slot.size*(slot.mode==='flash'?1+u*.6:slot.mode==='chip'||slot.mode==='splash'?1-u*.25:1+u*1.8);
      scale.set(size,size*slot.aspect,size);
      const luminous=slot.mode==='flash'||slot.mode==='fire';
      write(luminous?lightBatch:particleBatch,slot,slot.alpha*fade);
      if(luminous&&slot.glow){scale.multiplyScalar(slot.mode==='flash'?3.6:2.4);write(glowBatch,slot,slot.alpha*fade*.55);}
    }
    for(const slot of marks.slots)if(slot.active){
      const u=clamp((time-slot.born)/slot.life,0,1);position.set(slot.x,slot.y,slot.z);rotation.setFromAxisAngle(up,slot.heading);
      scale.set(slot.sx*(1+u*slot.expand),1,slot.sz*(1+u*slot.expand));trackShape.setX(markBatch.count,slot.flatten?1:0);write(markBatch,slot,slot.alpha*(1-u)*(1-u));
    }
    for(const target of batches){
      const {mesh,count,opacity}=target;mesh.count=count;mesh.visible=count>0;
      if(count){mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;opacity.needsUpdate=true;}
    }
    if(markBatch.count)trackShape.needsUpdate=true;dirty=false;
  }
  function updateLights({focus={x:0,z:0},mapBlend=0,reducedMotion=false}={}){
    if(!lights.length)return;
    const candidates=[];
    const choose=(x,y,z,strength,radius,slot)=>{
      lightPosition.set(x,y,z);if(slot.transformed)lightPosition.applyMatrix4(slot.transform);x=lightPosition.x;y=lightPosition.y;z=lightPosition.z;
      const distance=Math.hypot(x-focus.x,y-(focus.y??y),z-focus.z);if(distance>90)return;
      const score=strength/(4+distance*.2),candidate={x,y,z,strength,radius,score};
      let i=0;while(i<candidates.length&&candidates[i].score>=score)i++;if(i<lights.length){candidates.splice(i,0,candidate);if(candidates.length>lights.length)candidates.pop();}
    };
    if(mapBlend<.99&&!reducedMotion){
      for(const shot of projectiles.slots)if(shot.active&&shot.kind!=='tracer'&&shot.kind!=='bomb'){pose(shot,time);choose(position.x,position.y,position.z,7,7,shot);}
      for(const slot of particles.slots)if(slot.active&&slot.glow&&(slot.mode==='flash'||slot.mode==='fire')){
        const age=time-slot.born,fade=(1-clamp(age/slot.life,0,1))**2;
        choose(slot.x+slot.vx*age,slot.y+slot.vy*age,slot.z+slot.vz*age,slot.size*55*fade,Math.min(15,5+slot.size*7),slot);
      }
    }
    for(let i=0;i<lights.length;i++){
      const light=lights[i],source=candidates[i];light.intensity=source?source.strength*(1-mapBlend):0;
      if(source){light.position.set(source.x,source.y+.15,source.z);light.distance=source.radius;}
    }
  }
  function update(dt,options={}){
    if(disposed)return;
    if(Number.isFinite(dt)&&dt>0){
      const end=Number.isFinite(time+dt)?time+dt:Number.MAX_VALUE;
      // Fixed emission times, in chronological order, make pooling and poses
      // independent of frame size. Work is bounded by active shots, not dt.
      while(true){
        let next=null,at=Infinity,isTrail=false;
        for(const shot of projectiles.slots)if(shot.active){
          const impactAt=Math.min(shot.born+shot.duration,shot.terminalAt),trailAt=(shot.kind==='rocket'||shot.kind==='helix'||shot.kind==='piercing')&&shot.nextTrail*shot.trailStep<shot.duration?shot.born+shot.nextTrail*shot.trailStep:Infinity;
          const eventAt=Math.min(impactAt,trailAt);
          if(eventAt<=end&&(eventAt<at||eventAt===at&&shot.serial<(next?.serial??Infinity))){next=shot;at=eventAt;isTrail=trailAt<impactAt;}
        }
        if(!next)break;
        time=at;expire();transformed({transform:next.transformed?next.transform:null},()=>{if(isTrail)trail(next);else impact(next,Number.isFinite(next.terminalAt)?next.terminalPoint:null);});
      }
      time=end;expire();
      for(const target of allPools)if(count(target)){dirty=true;break;}
    }
    if(dirty)draw();
    updateLights(options);
  }
  function finish(input){
    if(disposed)return{ok:false,code:'disposed'};
    if(input?.projectileId==null||!pointValid(input.position))return reject('invalid-impact');
    const shot=projectiles.slots.find(slot=>slot.active&&slot.projectileId===input.projectileId);
    if(!shot)return{ok:false,code:'not-active'};
    if(input.defer){
      // Curved falling shots carry their authoritative flight progress.
      // Straight/helix legacy events can recover it by axial projection.
      const dx=shot.tx-shot.fx,dy=shot.ty-shot.fy,dz=shot.tz-shot.fz,length=dx*dx+dy*dy+dz*dz;
      const p=input.position,u=Number.isFinite(input.flightProgress)?clamp(input.flightProgress,0,1):length>1e-12?clamp(((p.x-shot.fx)*dx+(p.y-shot.fy)*dy+(p.z-shot.fz)*dz)/length,0,1):0;
      shot.terminalAt=Math.max(time,shot.born+shot.duration*u);shot.terminalPoint??={};Object.assign(shot.terminalPoint,p);return{ok:true};
    }
    return transformed({transform:shot.transformed?shot.transform:null},()=>{impact(shot,input.position);return{ok:true};});
  }
  function clear(){
    if(disposed)return;
    for(const target of allPools)resetPool(target);
    lastImpact=null;dirty=true;draw();maskData.fill(0);maskTexture.needsUpdate=true;maskWasActive=maskDirty=false;groundTracks.revision++;
    for(const light of lights)light.intensity=0;
  }
  function count(target){return target.active;}
  return {root,groundTracks,updateGroundTracks,fire:input=>transformed(input,()=>fire(input)),contact:input=>transformed(input,()=>contact(input)),burst:input=>transformed(input,()=>burst(input)),update,clear,finish,
    get stats(){
      const active={projectiles:count(projectiles),particles:count(particles),marks:count(marks)};let drawCalls=0;
      for(const target of batches)if(target.mesh.visible&&target.mesh.count)drawCalls++;
      return {...active,active:active.projectiles+active.particles+active.marks,capacity:{projectiles:maxProjectiles,particles:maxParticles,marks:maxMarks},
        drawCalls,batches:batches.length,lights:lights.length,activeLights:lights.filter(light=>light.intensity>.01).length,fired,impacts,contacts,rejected,recycled:{projectiles:projectiles.recycled,particles:particles.recycled,marks:marks.recycled},
        time,disposed,lastImpact:lastImpact?{...lastImpact}:null};
    },
    dispose(){
      if(disposed)return;clear();disposed=true;root.removeFromParent();
      for(const {mesh}of batches){mesh.dispose();mesh.geometry.dispose();mesh.material.dispose();}
      for(const light of lights){light.removeFromParent();light.dispose();}maskTexture.dispose();
    },
  };
}
