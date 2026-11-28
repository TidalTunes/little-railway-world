import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as THREE from 'three';
import {compileMilitaryRig,createMilitaryBatch} from '../src/military-batch.js';
import {MILITARY_KINDS,MILITARY_ART,createMilitaryAsset} from '../src/military-assets.js';
import {militaryColors} from '../src/military-palette.js';

function fixture(t,capacity=16){
  const parent=new THREE.Group(),sibling=new THREE.Group();parent.add(sibling);
  const batch=createMilitaryBatch(parent,{capacity});t.after(()=>batch.dispose());return{batch,parent,sibling};
}
const unit=(id,kind='soldier',extra={})=>({id,kind,x:0,y:0,z:0,heading:0,scale:1,team:'teal',moving:1,phase:0,...extra});
function meshAt(batch,kind='soldier',low=false){return batch.root.getObjectByName(`${kind}-${low?'far':'near'}`);}
function shaderFor(material,depth=false){
  const library=THREE.ShaderLib[depth?'depth':'standard'],shader={vertexShader:library.vertexShader,fragmentShader:library.fragmentShader,uniforms:{}};
  material.onBeforeCompile(shader,{});return shader;
}
function closeArrays(actual,expected,tolerance=1e-6){assert.equal(actual.length,expected.length);for(let i=0;i<actual.length;i++)assert.ok(Math.abs(actual[i]-expected[i])<tolerance,`element ${i}: ${actual[i]} differs from ${expected[i]}`);}

for(const kind of MILITARY_KINDS)for(const low of[false,true]){
  test(`${kind} ${low?'distant':'detailed'} GPU clips are finite, bounded and return to neutral`,t=>{
    const rig=compileMilitaryRig(kind,{low});t.after(()=>rig.dispose());
    const{geometry,texture,frames,bones}=rig,data=texture.image.data,rowSize=bones*16;
    assert.ok(bones>1&&bones<=16);assert.equal(texture.image.width,bones*4);assert.equal(texture.image.height,frames*(kind==='soldier'?5:4));assert.ok(data.every(Number.isFinite));
    assert.ok(rig.triangles>0&&rig.triangles<3000);assert.equal(geometry.attributes.militaryBone.count,geometry.attributes.position.count);
    for(const attribute of Object.values(geometry.attributes))assert.ok(attribute.array.every(Number.isFinite));
    const row=(clip,frame)=>data.subarray((clip*frames+frame)*rowSize,(clip*frames+frame+1)*rowSize);
    closeArrays(row(3,0),row(0,0));closeArrays(row(3,frames-1),row(0,frames-1));
    for(let clip=0;clip<4;clip++)closeArrays(row(clip,0),row(clip,frames-1),2e-6);
    if(kind==='helicopter')for(let frame=0;frame<frames;frame++)closeArrays(row(3,frame),row(0,frame));
    else assert.ok([...row(3,Math.floor(frames*.32))].some((v,i)=>Math.abs(v-row(0,Math.floor(frames*.32))[i])>1e-5),'attack actually changes a rig transform');
    const point=new THREE.Vector3(),matrix=new THREE.Matrix4(),bounds=rig.bounds.clone().expandByScalar(1e-5),position=geometry.attributes.position,bone=geometry.attributes.militaryBone;
    for(let clip=0;clip<rig.clips;clip++)for(const frame of[0,Math.floor(frames/2),frames-1])for(let i=0;i<position.count;i++){
      matrix.fromArray(data,((clip*frames+frame)*bones+bone.getX(i))*16);point.fromBufferAttribute(position,i).applyMatrix4(matrix);
      assert.ok(bounds.containsPoint(point),'bounds include articulated vertices, including rotors and recoil');
    }
    assert.ok(rig.muzzle.toArray().every(Number.isFinite));
  });
}

test('one thousand animated units use at most eight draws and only advance shared uniforms between commands',t=>{
  const{batch}=fixture(t,1000),camera=new THREE.OrthographicCamera(-100,100,100,-100,.1,1000);camera.position.set(0,100,100);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  batch.setUnits(Array.from({length:1000},(_,i)=>unit(i,MILITARY_KINDS[i%4],{x:(i%40)-20,z:Math.floor(i/40)-12,phase:(i%17)/17})));
  batch.update(0,{camera,viewportHeight:720,forceDetail:true});const before=batch.stats;
  assert.equal(before.units,1000);assert.equal(before.visible,1000);assert.equal(before.near,1000);assert.ok(before.drawCalls<=8);assert.equal(before.poseWrites,1000);assert.ok(before.animationBytes<2_000_000);
  const state=batch.root.children.map(mesh=>({mesh,matrix:mesh.instanceMatrix,array:mesh.instanceMatrix.array,version:mesh.instanceMatrix.version,
    attributes:Object.entries(mesh.geometry.attributes).map(([name,attribute])=>({name,attribute,array:attribute.array,version:attribute.version})),shader:shaderFor(mesh.material),depth:shaderFor(mesh.customDepthMaterial,true)}));
  const time=state[0].shader.uniforms.militaryTime;for(const record of state){assert.equal(record.shader.uniforms.militaryTime,time);assert.equal(record.depth.uniforms.militaryTime,time);assert.equal(record.shader.uniforms.militaryClips.value,record.depth.uniforms.militaryClips.value,'shadow pass follows the same animation texture');}
  for(let frame=1;frame<=120;frame++)batch.update(frame/60,{camera,viewportHeight:720,forceDetail:true});
  assert.equal(time.value,2);assert.equal(batch.stats.poseWrites,before.poseWrites);assert.equal(batch.stats.uploads,before.uploads);
  for(const record of state){
    assert.equal(record.mesh.instanceMatrix,record.matrix);assert.equal(record.matrix.array,record.array);assert.equal(record.matrix.version,record.version);
    for(const{name,attribute,array,version}of record.attributes){assert.equal(record.mesh.geometry.attributes[name],attribute);assert.equal(attribute.array,array);assert.equal(attribute.version,version);}
  }
  const active=meshAt(batch),attackAttribute=active.geometry.attributes.militaryState,version=attackAttribute.version,poses=batch.stats.poseWrites;
  const shot=batch.attack(0);assert.equal(shot.projectile,'tracer');assert.equal(shot.fireDelay,0);assert.equal(attackAttribute.version,version+1);assert.ok(Math.abs(attackAttribute.getZ(0)-(2-MILITARY_ART.soldier.attackDuration*.18))<1e-6);assert.equal(batch.stats.poseWrites,poses);
  batch.update(2.1,{camera,viewportHeight:720,forceDetail:true});assert.equal(batch.stats.poseWrites,poses);assert.equal(batch.stats.uploads,before.uploads+1);
});

test('per-unit paint commands cannot recolor other units, rig colors, or other batches',t=>{
  const{batch}=fixture(t),other=fixture(t).batch;batch.setUnits([unit('a'),unit('b')]);other.setUnits([unit('other')]);batch.update(0);other.update(0);
  const mesh=meshAt(batch),body=mesh.geometry.attributes.militaryBody,source=mesh.geometry.attributes.color.array.slice(),otherColor=meshAt(other).geometry.attributes.militaryBody.array.slice(),before=body.array.slice();
  assert.equal(batch.setColor('a','coral'),true);batch.update(.2);const coral=militaryColors('coral').body;
  closeArrays(body.array.subarray(0,3),coral.toArray());closeArrays(body.array.subarray(3,6),before.subarray(3,6));assert.notDeepEqual(body.array.subarray(0,3),before.subarray(0,3));
  assert.deepEqual(mesh.geometry.attributes.color.array,source);assert.deepEqual(meshAt(other).geometry.attributes.militaryBody.array,otherColor);
  assert.equal(batch.setColor('unknown','blue'),false);assert.throws(()=>batch.setColor('b','unknown-team'),TypeError);batch.update(.4);closeArrays(body.array.subarray(3,6),before.subarray(3,6));
});

test('muzzles use the firing pose and follow unit scale, heading and parent transforms',t=>{
  const{batch,parent}=fixture(t),target=new THREE.Vector3();parent.position.set(4,2,-7);parent.rotation.y=.3;parent.scale.setScalar(1.2);batch.root.position.set(1,0,-2);
  const units=MILITARY_KINDS.map((kind,i)=>unit(kind,kind,{x:i*5,y:kind==='helicopter'?1.3:0,z:2,heading:.7,scale:1.4}));batch.setUnits(units);batch.update(0);parent.updateMatrixWorld(true);
  for(const record of units){
    const art=createMilitaryAsset(new THREE.Group(),{kind:record.kind});t.after(()=>art.dispose());art.pose({time:.18,attack:.18});art.root.updateMatrixWorld(true);
    const expected=art.muzzle.getWorldPosition(new THREE.Vector3()).multiplyScalar(record.scale).applyAxisAngle(new THREE.Vector3(0,1,0),record.heading).add(record).applyMatrix4(batch.root.matrixWorld);
    assert.equal(batch.muzzleAt(record.id,target),target);assert.ok(target.distanceTo(expected)<1e-7,`${record.kind} muzzle follows the same transforms as its instances`);
  }
  assert.equal(batch.muzzleAt('unknown',target),null);
});

test('commands validate capacity and geometry inputs without corrupting existing units',t=>{
  for(const capacity of[0,-1,1.5,NaN,Infinity,8193])assert.throws(()=>createMilitaryBatch(new THREE.Group(),{capacity}),RangeError);
  assert.throws(()=>compileMilitaryRig('unknown'),TypeError);
  const{batch}=fixture(t,2);batch.setUnits([unit('a')]);batch.update(0);const before=batch.muzzleAt('a').clone();
  assert.throws(()=>batch.setUnits([unit('a'),unit('b'),unit('c')]),RangeError);assert.throws(()=>batch.setUnits(null),RangeError);
  for(const invalid of[[unit('a'),unit('a')],[unit('bad','unknown')],[unit(null)],[unit('bad','soldier',{x:NaN})],[unit('bad','soldier',{heading:Infinity})],[unit('bad','soldier',{scale:0})]])assert.throws(()=>batch.setUnits(invalid),TypeError);
  assert.equal(batch.stats.units,1);assert.ok(batch.muzzleAt('a').equals(before));
  for(const pose of[{x:Infinity},{scale:-1},{heading:NaN}])assert.equal(batch.setPose('a',pose),false);
  assert.equal(batch.setPose('unknown',{x:1}),false);assert.equal(batch.attack('unknown'),null);
  assert.equal(batch.setPose('a',{x:3,z:-2,scale:2,moving:0}),true);batch.update(.2);const matrix=new THREE.Matrix4();meshAt(batch).getMatrixAt(0,matrix);assert.equal(matrix.elements[12],3);assert.equal(matrix.elements[14],-2);
  const stats=batch.stats;for(const time of[-1,NaN,Infinity])batch.update(time);assert.deepEqual(batch.stats,stats);
});

test('distance LOD and frustum culling preserve commands and can force nearby geometry',t=>{
  const{batch}=fixture(t),camera=new THREE.PerspectiveCamera(60,1,.1,2000);camera.position.set(0,15,130);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  batch.setUnits([unit('visible'),unit('outside','tank',{x:1000}),unit('behind','helicopter',{z:200}),unit('tiny','soldier',{z:-1200}),unit('beyond','tank',{z:-4000})]);
  batch.update(0,{camera});assert.equal(batch.stats.visible,1);assert.equal(batch.stats.far,1);assert.equal(batch.stats.near,0);assert.equal(meshAt(batch,'soldier',true).count,1);
  batch.attack('behind');assert.equal(batch.setPose('behind',{z:0,x:3}),true);batch.update(.01,{camera});assert.equal(batch.stats.visible,2);assert.equal(meshAt(batch,'helicopter',true).geometry.attributes.militaryState.getZ(0),-100,'aircraft does not start a recoil clip');
  const farTriangles=batch.stats.triangles;batch.update(.2,{camera,forceDetail:true});assert.equal(batch.stats.near,2);assert.equal(batch.stats.far,0);assert.ok(batch.stats.triangles>farTriangles*2,'far silhouettes reduce vertex work materially');
  camera.position.set(0,1,4);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);batch.update(.4,{camera});assert.ok(batch.stats.near>0);assert.equal(meshAt(batch).count,1);
  camera.lookAt(0,1,20);camera.updateMatrixWorld(true);batch.update(.6,{camera});assert.equal(meshAt(batch).count,0);
});

test('moving the batch parent updates world-space culling without rewriting unit poses',t=>{
  const{batch,parent}=fixture(t),camera=new THREE.PerspectiveCamera(60,1,.1,500);camera.position.set(100,4,15);camera.lookAt(100,0,0);camera.updateMatrixWorld(true);
  parent.position.set(100,0,0);batch.setUnits([unit('a')]);batch.update(0,{camera});assert.equal(batch.stats.visible,1,'a translated unit remains visible in its world-space position');
  batch.setPose('a',{x:12});batch.update(.2,{camera});assert.equal(batch.stats.visible,0);
  parent.rotation.y=Math.PI/2;batch.update(.4,{camera});assert.equal(batch.stats.visible,1,'parent rotation invalidates culling even without a unit command');
  parent.position.x=1000;batch.update(.6,{camera});assert.equal(batch.stats.visible,0);
  parent.position.x=100;batch.update(.8,{camera});assert.equal(batch.stats.visible,1);
});

test('paused animation still refreshes camera culling on an independent visibility clock',t=>{
  const{batch}=fixture(t),camera=new THREE.PerspectiveCamera(60,1,.1,500);camera.position.set(0,2,12);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  batch.setUnits([unit('a')]);batch.update(7,{camera,visibilityTime:100});assert.equal(batch.stats.visible,1);
  const shader=shaderFor(meshAt(batch).material),animationTime=shader.uniforms.militaryTime;assert.equal(animationTime.value,7);
  camera.lookAt(0,2,30);camera.updateMatrixWorld(true);batch.update(7,{camera,visibilityTime:100.2});assert.equal(batch.stats.visible,0);assert.equal(animationTime.value,7,'culling does not unpause animation');
  camera.lookAt(0,0,0);camera.updateMatrixWorld(true);batch.update(7,{camera,visibilityTime:100.4});assert.equal(batch.stats.visible,1);assert.equal(animationTime.value,7);
  const writes=batch.stats.poseWrites,uploads=batch.stats.uploads;batch.update(7,{camera,visibilityTime:101});assert.equal(batch.stats.poseWrites,writes);assert.equal(batch.stats.uploads,uploads,'an unchanged paused view still avoids instance uploads');
});

test('compiled rigs own their geometry and texture and dispose them only once',t=>{
  const a=compileMilitaryRig('soldier'),b=compileMilitaryRig('soldier');let geometry=0,texture=0,other=0;
  t.after(()=>{a.dispose();b.dispose();});
  a.geometry.addEventListener('dispose',()=>geometry++);a.texture.addEventListener('dispose',()=>texture++);b.geometry.addEventListener('dispose',()=>other++);
  assert.notEqual(a.geometry,b.geometry);assert.notEqual(a.texture,b.texture);assert.notEqual(a.texture.image.data,b.texture.image.data);
  a.dispose();a.dispose();assert.equal(geometry,1);assert.equal(texture,1);assert.equal(other,0);b.dispose();
});

test('batch cleanup is idempotent and releases all textures, geometry and materials it owns',t=>{
  const{batch,parent,sibling}=fixture(t),counts=new Map();
  function watch(resource){if(counts.has(resource))return;counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1));}
  for(const mesh of batch.root.children){watch(mesh.geometry);watch(mesh.material);watch(mesh.customDepthMaterial);watch(shaderFor(mesh.material).uniforms.militaryClips.value);}
  batch.setUnits([unit('a')]);batch.update(0);batch.dispose();batch.dispose();assert.ok([...counts.values()].every(value=>value===1));assert.deepEqual(parent.children,[sibling]);assert.equal(batch.stats.disposed,true);assert.equal(batch.stats.units,0);
  const stats=batch.stats;batch.update(1);batch.setUnits([unit('ignored')]);assert.equal(batch.setPose('a',{x:2}),false);assert.equal(batch.setColor('a','blue'),false);assert.equal(batch.attack('a'),null);assert.equal(batch.muzzleAt('a'),null);assert.deepEqual(batch.stats,stats);
});

test('military preview sandbox remains outside the live game entry point',async()=>{
  const source=await readFile(new URL('../src/main.js',import.meta.url),'utf8');
  const imports=[...source.matchAll(/\b(?:import|export)\s+(?:[^;'"\n]*?\s+from\s*)?['"]([^'"]+)['"]/g)].map(match=>match[1]);
  assert.ok(imports.length>10);assert.ok(imports.every(path=>!path.includes('military-preview')));
});

test('purchasing another unit does not restart existing attack clips',t=>{
  const{batch}=fixture(t);batch.setUnits([unit('a')]);batch.update(4);batch.attack('a');
  batch.setUnits([unit('a'),unit('b')]);batch.update(4.1);
  const state=meshAt(batch).geometry.attributes.militaryState;
  assert.ok(Math.abs(state.getZ(0)-(4-MILITARY_ART.soldier.attackDuration*.18))<1e-6);assert.equal(state.getZ(1),-100);
});

test('independent aim matches visible muzzle geometry in both LODs and the shadow shader',t=>{
  const {batch}=fixture(t),records=MILITARY_KINDS.map((kind,i)=>unit(kind,kind,{x:i*3,heading:.45,aimYaw:.7,elevation:kind==='artillery'?.9:.24,pitch:kind==='helicopter'?.21:0,roll:kind==='helicopter'?-.17:0,moving:0}));
  batch.setUnits(records);batch.update(0);
  for(const record of records){
    const art=createMilitaryAsset(new THREE.Group(),{kind:record.kind});t.after(()=>art.dispose());
    art.pose({attack:.18,aimYaw:record.aimYaw,elevation:record.elevation,pitch:record.pitch,roll:record.roll});art.root.position.copy(record);art.root.rotation.y=record.heading;art.root.updateMatrixWorld(true);
    const expected=art.muzzle.getWorldPosition(new THREE.Vector3()),forward=new THREE.Vector3(0,0,1).transformDirection(art.muzzle.matrixWorld);
    assert.ok(batch.muzzleAt(record.id).distanceTo(expected)<1e-7,`${record.kind} rendered barrel matches simulation origin`);
    assert.ok(batch.forwardAt(record.id).distanceTo(forward)<1e-7,`${record.kind} projectile tangent follows actual aimed barrel`);
    const near=meshAt(batch,record.kind),aim=near.geometry.attributes.militaryAim,matrix=new THREE.Matrix4();near.getMatrixAt(0,matrix);
    closeArrays(Array.from(aim.array.subarray(0,4)),[record.aimYaw,record.elevation,record.pitch,record.roll]);
    const expectedBody=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),record.heading),actualBody=new THREE.Quaternion().setFromRotationMatrix(matrix);
    assert.ok(actualBody.angleTo(expectedBody)<.001,'turret and lean do not rotate the outer chassis transform');
    for(const low of[false,true]){
      const mesh=meshAt(batch,record.kind,low),shader=shaderFor(mesh.material),depth=shaderFor(mesh.customDepthMaterial,true);
      const articulation=source=>source.slice(source.indexOf('vec3 militaryArticulate('),source.indexOf('vec3 militaryArticulateNormal('));
      assert.equal(articulation(shader.vertexShader),articulation(depth.vertexShader),'shadows use the identical turret and body transforms');
      assert.match(shader.vertexShader,/transformed=militaryArticulate/);assert.match(depth.vertexShader,/transformed=militaryArticulate/);
      const masks=mesh.geometry.attributes.militaryJoints;
      assert.equal(Array.from({length:masks.count},(_,i)=>masks.getX(i)).some(v=>v===1),record.kind!=='helicopter');
      assert.ok(Array.from({length:masks.count},(_,i)=>masks.getX(i)).some(v=>v===0),'the hull stays outside the turret joint');
      if(record.kind==='helicopter')assert.ok(Array.from(masks.array).every(v=>v===0),'fixed guns have no independent weapon joint in either LOD');
    }
  }
  for(const record of records)batch.setPose(record.id,{aimYaw:-.6,elevation:.6});batch.update(.1);
  for(const record of records)assert.ok(Math.abs(meshAt(batch,record.kind).geometry.attributes.militaryAim.getX(0)+.6)<1e-6);
});

test('distant muzzle anchors and neutral clip baking agree with detailed weapons',t=>{
  for(const kind of MILITARY_KINDS){
    const a=compileMilitaryRig(kind),b=compileMilitaryRig(kind,{low:true});t.after(()=>{a.dispose();b.dispose();});
    assert.ok(a.muzzle.distanceTo(b.muzzle)<1e-8,`${kind} changing LOD does not move the firing point`);
    const art=createMilitaryAsset(new THREE.Group(),{kind});t.after(()=>art.dispose());art.pose({elevation:0,attack:.18});art.root.updateMatrixWorld(true);
    assert.ok(a.muzzle.distanceTo(art.muzzle.getWorldPosition(new THREE.Vector3()))<1e-8,'rest elevation is applied once by the instance shader');
  }
});


test('sprint has a separate articulated clip and firing preserves the locomotion pose',t=>{
  const{batch}=fixture(t),rig=compileMilitaryRig('soldier');t.after(()=>rig.dispose());
  const stride=rig.bones*16,frame=Math.floor(rig.frames*.15),data=rig.texture.image.data;
  const sample=clip=>data.subarray((clip*rig.frames+frame)*stride,(clip*rig.frames+frame+1)*stride);
  const walk=sample(1),sprint=sample(2),idle=sample(0),attack=sample(3);
  assert.ok(sprint.some((v,i)=>Math.abs(v-walk[i])>.2),'the sprint bends the rig differently at the same gait phase');
  assert.ok(walk.some((v,i)=>Math.abs(v-idle[i])>.05&&Math.abs(attack[i]-idle[i])<1e-7),'locomotion joints stay outside the recoil delta');
  batch.setUnits([unit('s','soldier',{sprinting:false})]);batch.update(0);
  const mesh=meshAt(batch),state=mesh.geometry.attributes.militaryState;assert.equal(state.getX(0),1);
  batch.setPose('s',{sprinting:true});batch.update(.01);assert.equal(state.getX(0),2);
  batch.attack('s');batch.update(.02);assert.equal(state.getX(0),2,'firing does not replace the sprint state');
  const shader=shaderFor(mesh.material),depth=shaderFor(mesh.customDepthMaterial,true);
  for(const source of[shader.vertexShader,depth.vertexShader]){
    assert.match(source,/pose\+=militarySample\(3\.0,attackFrame\)-militarySample\(0\.0,attackFrame\)/);
    assert.match(source,/militaryState\.x>1\.5\?2\.0/);
  }
});

test('alternating fixed helicopter barrels agree with visible muzzle anchors under body pitch and roll',t=>{
  const{batch}=fixture(t),record=unit('h','helicopter',{moving:0,y:5,pitch:.72,roll:-.23,heading:1.2});
  const art=createMilitaryAsset(new THREE.Group(),{kind:'helicopter'});t.after(()=>art.dispose());
  art.root.position.copy(record);art.root.rotation.y=record.heading;art.pose({pitch:record.pitch,roll:record.roll});art.root.updateMatrixWorld(true);
  batch.setUnits([record]);batch.update(0);
  for(let shotSequence=0;shotSequence<2;shotSequence++){
    batch.setPose('h',{shotSequence});batch.update(.1+shotSequence*.1);
    const muzzle=art.muzzles[shotSequence];
    assert.ok(batch.muzzleAt('h').distanceTo(muzzle.getWorldPosition(new THREE.Vector3()))<1e-8);
    assert.ok(batch.forwardAt('h').distanceTo(new THREE.Vector3(0,0,1).transformDirection(muzzle.matrixWorld))<1e-8);
  }
});


test('sustained helicopter fire never restarts its pose or uploads unchanged GPU buffers',t=>{
  const{batch}=fixture(t);batch.setUnits([unit('heli','helicopter',{moving:false})]);batch.update(1);
  const mesh=meshAt(batch,'helicopter'),state=mesh.geometry.attributes.militaryState,version=state.version,uploads=batch.stats.uploads;
  for(let shot=0;shot<40;shot++){assert.equal(batch.attack('heli').projectile,'tracer');batch.update(1+shot*.075);}
  assert.equal(state.getZ(0),-100);assert.equal(state.version,version);assert.equal(batch.stats.uploads,uploads);
});

test('signed left and right travel drive batched belts and wheels without rebaking or adding draws',t=>{
  const{batch}=fixture(t),records=[unit('t','tank',{moving:false,leftTravel:0,rightTravel:0}),unit('a','artillery',{x:4,moving:false,leftTravel:0,rightTravel:0})];
  batch.setUnits(records);batch.update(0,{forceDetail:true});const bytes=batch.stats.animationBytes;
  const snapshots=batch.root.children.map(mesh=>({mesh,position:mesh.geometry.attributes.position.array.slice(),texture:shaderFor(mesh.material).uniforms.militaryClips.value,geometry:mesh.geometry}));
  batch.setPose('t',{leftTravel:.84*Math.PI/2,rightTravel:-.84*Math.PI/2});batch.setPose('a',{leftTravel:-2,rightTravel:-2});batch.update(.2,{forceDetail:true});
  for(const[kind,left,right]of[['tank',.84*Math.PI/2,-.84*Math.PI/2],['artillery',-2,-2]]){
    const mesh=meshAt(batch,kind),travel=mesh.geometry.attributes.militaryTravel;
    assert.ok(Math.abs(travel.getX(0)-left)<1e-6);assert.ok(Math.abs(travel.getY(0)-right)<1e-6);
    assert.equal(mesh.geometry.attributes.militaryState.getX(0),0,'pivot/reverse travel does not depend on a forward walking clip');
    for(const low of[false,true]){
      const candidate=meshAt(batch,kind,low),metadata=candidate.geometry.attributes.militaryTrack,types=new Set();
      for(let i=0;i<metadata.count;i++)types.add(metadata.getW(i));
      if(kind==='tank'){assert.ok(types.has(-1)&&types.has(1),'both near and far tank belts retain conveyor coordinates');}
      else assert.ok(types.has(-3)&&types.has(3),'both artillery wheels carry independent rotation pivots');
      const color=shaderFor(candidate.material).vertexShader,depth=shaderFor(candidate.customDepthMaterial,true).vertexShader;
      for(const shader of[color,depth]){assert.match(shader,/militaryTrackPoint\(transformed\)/);assert.match(shader,/militaryTrack\.x-militaryWheelTravel\(\)/);}
    }
  }
  for(const s of snapshots){assert.equal(s.mesh.geometry,s.geometry);assert.deepEqual(s.mesh.geometry.attributes.position.array,s.position);assert.equal(shaderFor(s.mesh.material).uniforms.militaryClips.value,s.texture);}
  assert.equal(batch.stats.animationBytes,bytes);assert.ok(bytes<2_000_000);assert.ok(batch.stats.drawCalls<=8);
  const camera=new THREE.OrthographicCamera(-100,100,100,-100,.1,300);camera.position.set(0,50,50);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);batch.update(.4,{camera});
  assert.ok(meshAt(batch,'tank',true).count);assert.ok(Math.abs(meshAt(batch,'tank',true).geometry.attributes.militaryTravel.getY(0)+.84*Math.PI/2)<1e-6,'LOD changes preserve signed belt position');
  assert.equal(batch.setPose('t',{leftTravel:NaN}),false);assert.equal(batch.setPose('t',{rightTravel:Infinity}),false);
});

test('packed team paint reserves WebGL attribute headroom for instancing and scene styling',t=>{
  const{batch}=fixture(t);batch.setUnits([unit('paint','tank')]);batch.update(0);
  for(const mesh of batch.root.children){
    const shader=shaderFor(mesh.material).vertexShader,attributes=[...shader.matchAll(/attribute\s+(\w+)\s+(\w+)\s*;/g)];
    // Three also supplies position, normal, uv, vertex/instance color and a
    // four-location matrix. Leave those nine locations even when optimized out.
    assert.ok(attributes.length+9<=16,`${mesh.name} must fit the minimum 16 vertex attributes`);
    assert.ok(attributes.some(match=>match[2]==='militaryColors'));assert.ok(!attributes.some(match=>match[2]==='militaryDark'));
  }
  const mesh=meshAt(batch,'tank'),packed=mesh.geometry.attributes.militaryColors,colors=militaryColors('teal');
  for(const[i,key]of['body','light','dark'].entries()){
    const encoded=packed.array[i],decoded=[Math.floor(encoded/65536),Math.floor(encoded/256)%256,encoded%256].map(v=>v/255);
    assert.ok(decoded.every((v,j)=>Math.abs(v-colors[key].toArray()[j])<=1/255),'palette quantization stays below one 8-bit channel step');
  }
});


test('helicopter landing skids reach the same ground plane in both detail levels',t=>{
  for(const low of[false,true]){
    const rig=compileMilitaryRig('helicopter',{low});t.after(()=>rig.dispose());
    assert.ok(Math.abs(rig.bounds.min.y)<1e-6,`${low?'far':'near'} skid bottom lands at unit.y without a hidden altitude offset`);
    assert.ok(rig.bounds.max.y>1,'fuselage and rotor remain above the landing plane');
  }
});


test('infantry death clip bends then falls backward above the ground in both LODs',t=>{
  for(const low of [false,true]){
    const rig=compileMilitaryRig('soldier',{low});t.after(()=>rig.dispose());
    const point=new THREE.Vector3(),matrix=new THREE.Matrix4(),position=rig.geometry.attributes.position,bone=rig.geometry.attributes.militaryBone,data=rig.texture.image.data;
    let lastBounds;
    for(let frame=0;frame<rig.frames;frame++){
      const bounds=new THREE.Box3();
      for(let i=0;i<position.count;i++){
        matrix.fromArray(data,((4*rig.frames+frame)*rig.bones+bone.getX(i))*16);point.fromBufferAttribute(position,i).applyMatrix4(matrix);bounds.expandByPoint(point);
      }
      assert.ok(bounds.min.y>=-1e-6,`fall frame ${frame} must stay above the ground (${bounds.min.y})`);lastBounds=bounds;
    }
    assert.ok(lastBounds.min.z<-.7,'the head falls behind the feet');assert.ok(lastBounds.max.y<.65,'the body settles on its back instead of disappearing upright');
  }
});

test('falling infantry use the existing shared animation uniform with no extra vertex attributes',t=>{
  const{batch}=fixture(t);batch.setUnits([unit('fallen','soldier',{moving:false,deathStart:3})]);batch.update(3);
  const mesh=meshAt(batch),state=mesh.geometry.attributes.militaryState,shader=shaderFor(mesh.material),depth=shaderFor(mesh.customDepthMaterial,true),before=batch.stats;
  assert.equal(state.getX(0),-1);assert.equal(state.getY(0),3);
  for(const source of[shader.vertexShader,depth.vertexShader])assert.match(source,/militarySample\(4\.0,clamp\(\(militaryTime-militaryState\.y\)/);
  for(let frame=1;frame<30;frame++)batch.update(3+frame/60);
  assert.equal(batch.stats.poseWrites,before.poseWrites);assert.equal(batch.stats.uploads,before.uploads,'a whole army can fall without per-frame instance uploads');
});
