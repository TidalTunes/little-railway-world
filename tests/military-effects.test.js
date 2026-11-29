import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Group,Matrix4,Vector3} from 'three';
import {createMilitaryEffects} from '../src/military-effects.js';

const from={x:1,y:2,z:3},to={x:8,y:0,z:12};
function fixture(options){
  const parent=new Group(),effects=createMilitaryEffects(parent,options),root=parent.getObjectByName('military-effects');
  return {parent,effects,root,dispose:()=>effects.dispose()};
}
function renderState(root){
  return root.children.map(mesh=>({name:mesh.name,count:mesh.count,visible:mesh.visible,
    matrices:[...mesh.instanceMatrix.array.slice(0,mesh.count*16)],
    colors:[...(mesh.instanceColor?.array.slice(0,mesh.count*3)??[])],
    opacity:[...mesh.geometry.getAttribute('effectOpacity').array.slice(0,mesh.count)]}));
}
function positionAt(mesh,index=0){const matrix=new Matrix4();mesh.getMatrixAt(index,matrix);return new Vector3().setFromMatrixPosition(matrix);}
const near=(a,b,tolerance=1e-5)=>assert.ok(Math.abs(a-b)<tolerance,`${a} differs from ${b}`);

test('vehicle imprints and grass flattening share placement, fade and a bounded reusable mask',()=>{
  const f=fixture({maxMarks:2,maxParticles:0}),frame=new Matrix4(),tracks=f.effects.groundTracks,texture=tracks.texture,data=texture.image.data;
  try{
    f.effects.contact({kind:'vehicle-track',position:{x:4,y:0,z:2},heading:Math.PI/2,width:1,length:3,life:6,dust:false});
    f.effects.update(0);f.effects.updateGroundTracks(frame);
    const marks=f.root.getObjectByName('military-marks'),pose=new Matrix4();marks.getMatrixAt(0,pose);
    near(positionAt(marks).x,4);near(positionAt(marks).z,2);
    const scale=new Vector3().setFromMatrixScale(pose);near(scale.x,.5);near(scale.z,1.5);
    const pixel=(x,z)=>data[Math.floor((z+32)*4)*256+Math.floor((x+32)*4)];
    assert.ok(pixel(4,2)>150);assert.ok(pixel(5,2)>150,'mask follows the rotated long axis');assert.equal(pixel(4,3),0,'mask does not flatten the chassis-width surroundings');
    const initial=pixel(4,2),revision=tracks.revision;f.effects.update(.04);f.effects.updateGroundTracks(frame);assert.equal(tracks.revision,revision,'texture uploads are limited to 10Hz');
    f.effects.update(2.96);f.effects.updateGroundTracks(frame);assert.ok(pixel(4,2)>0&&pixel(4,2)<initial*.3,'grass recovers with the same quadratic mark fade');
    f.effects.update(3.1);f.effects.updateGroundTracks(frame);assert.ok(data.every(value=>value===0));assert.equal(marks.count,0);assert.equal(tracks.texture,texture);assert.equal(texture.image.data,data);
    for(let i=0;i<20;i++)f.effects.contact({kind:'vehicle-track',position:{x:i,y:0,z:0},dust:false});
    f.effects.update(0);f.effects.updateGroundTracks(frame);assert.equal(marks.count,2);assert.equal(data.length,256*256);assert.equal(f.effects.stats.drawCalls,1);
    f.effects.clear();f.effects.updateGroundTracks(frame);assert.ok(data.every(value=>value===0),'clearing effects also clears persistent flattened grass');
  }finally{f.dispose();}
});

test('ground-track masks agree in flat and rotated globe-local frames',()=>{
  const a=fixture({maxParticles:0}),b=fixture({maxParticles:0});
  try{
    const frame=new Matrix4().makeRotationY(.7).multiply(new Matrix4().makeRotationX(1.1));frame.setPosition(500,-200,800);
    const contact={kind:'vehicle-track',position:{x:2,y:0,z:-3},heading:.4,width:.8,length:2,dust:false};
    a.effects.contact(contact);b.effects.contact({...contact,transform:frame});
    a.effects.update(0);b.effects.update(0);a.effects.updateGroundTracks(new Matrix4());b.effects.updateGroundTracks(frame);
    assert.deepEqual(a.effects.groundTracks.texture.image.data,b.effects.groundTracks.texture.image.data);
    assert.ok(positionAt(b.root.getObjectByName('military-marks')).distanceTo(positionAt(a.root.getObjectByName('military-marks')).applyMatrix4(frame))<1e-4);
  }finally{a.dispose();b.dispose();}
});

test('projectiles honor their travel times, reach the requested endpoint once, and leave only cosmetic records',()=>{
  const durations={tracer:Math.hypot(to.x-from.x,to.y-from.y,to.z-from.z)/180,shell:.7,arc:1.4,rocket:.8};
  for(const [kind,duration]of Object.entries(durations)){
    const f=fixture();
    try{
      const shot=f.effects.fire({kind,from,to,surface:'grass'});assert.deepEqual(shot,{ok:true,id:1,duration});
      assert.equal(f.effects.stats.projectiles,1);assert.equal(f.effects.stats.impacts,0);
      assert.equal(f.effects.stats.drawCalls,0,'bursts defer uploads to the explicit update');
      f.effects.update(0);assert.ok(f.effects.stats.drawCalls>0);
      f.effects.update(duration/2);
      const batch=f.root.getObjectByName(kind==='tracer'?'military-flashes':kind==='rocket'?'military-rockets':'military-shells');
      const midpoint=positionAt(batch);near(midpoint.x,(from.x+to.x)/2);near(midpoint.z,(from.z+to.z)/2);
      assert.ok(kind==='arc'?midpoint.y>(from.y+to.y)/2+1:Math.abs(midpoint.y-(from.y+to.y)/2)<1e-5);
      f.effects.update(duration/2);
      assert.equal(f.effects.stats.projectiles,0);assert.equal(f.effects.stats.impacts,1);
      assert.deepEqual(f.effects.stats.lastImpact,{id:shot.id,kind,surface:'grass',...to,time:duration});
      f.effects.update(20);assert.equal(f.effects.stats.impacts,1);assert.equal(f.effects.stats.active,0);assert.equal(f.effects.stats.drawCalls,0);
      assert.equal(f.parent.children.length,1,'no environment geometry is modified or added outside the effect group');
    }finally{f.dispose();}
  }
});

test('coincident endpoints remain finite and input positions are copied at emission',()=>{
  const f=fixture();
  try{
    const point={x:4,y:1,z:-2};
    for(const kind of ['tracer','shell','arc','rocket'])assert.equal(f.effects.fire({kind,from:point,to:point}).ok,true);
    point.x=NaN;point.y=Infinity;f.effects.update(.15);
    for(const batch of renderState(f.root))assert.ok(batch.matrices.every(Number.isFinite));
    f.effects.update(2);assert.equal(f.effects.stats.impacts,4);
    assert.equal(f.effects.stats.lastImpact.x,4);assert.equal(f.effects.stats.lastImpact.y,1);assert.equal(f.effects.stats.lastImpact.z,-2);
  }finally{f.dispose();}
});

test('fixed-time smoke, impacts, particle movement and recycling are independent of update chunk size',()=>{
  const a=fixture({maxProjectiles:8,maxParticles:23,maxMarks:4}),b=fixture({maxProjectiles:8,maxParticles:23,maxMarks:4});
  try{
    for(const f of [a,b]){
      for(const kind of ['rocket','shell','arc','tracer'])f.effects.fire({kind,from,to,surface:'sand'});
      f.effects.contact({kind:'rotor',position:to,heading:.7,strength:1.2,surface:'sand'});
      f.effects.update(0);
    }
    for(const end of [.5,1,1.5,2,5]){
      a.effects.update(end-a.effects.stats.time);
      while(b.effects.stats.time<end)b.effects.update(Math.min(.125,end-b.effects.stats.time));
      assert.deepEqual(a.effects.stats,b.effects.stats);assert.deepEqual(renderState(a.root),renderState(b.root));
    }
    assert.equal(a.effects.stats.impacts,4);assert.equal(a.effects.stats.active,0);
  }finally{a.dispose();b.dispose();}
});

test('all pools stay bounded during thousands of requests and recycle oldest shots instead of inventing impacts',()=>{
  const f=fixture({maxProjectiles:3,maxParticles:9,maxMarks:2});
  try{
    const meshes=[...f.root.children],geometries=meshes.map(mesh=>mesh.geometry),materials=meshes.map(mesh=>mesh.material);
    for(let i=0;i<2000;i++){
      assert.equal(f.effects.fire({kind:'tracer',from,to:{x:i/10,y:0,z:0}}).ok,true);
      f.effects.contact({kind:'track',position:{x:i/10,y:0,z:0}});
    }
    assert.equal(f.effects.stats.projectiles,3);assert.equal(f.effects.stats.particles,9);assert.equal(f.effects.stats.marks,2);
    assert.equal(f.effects.stats.recycled.projectiles,1997);assert.ok(f.effects.stats.recycled.particles>0);assert.ok(f.effects.stats.recycled.marks>0);
    assert.equal(f.effects.stats.impacts,0);assert.equal(f.effects.stats.drawCalls,0);
    f.effects.update(0);assert.ok(f.effects.stats.drawCalls<=6);
    assert.deepEqual(f.root.children,meshes);assert.deepEqual(f.root.children.map(mesh=>mesh.geometry),geometries);assert.deepEqual(f.root.children.map(mesh=>mesh.material),materials);
    for(const mesh of meshes)assert.ok(mesh.count<=mesh.instanceMatrix.count);
    f.effects.update(.5);assert.equal(f.effects.stats.impacts,3,'only the three retained projectiles arrive');
    near(f.effects.stats.lastImpact.x,199.9);
    f.effects.update(1000);assert.equal(f.effects.stats.active,0);assert.equal(f.effects.stats.impacts,3);
  }finally{f.dispose();}
});

test('large pools reuse partially expired slots deterministically across bitset boundaries',()=>{
  const a=fixture({maxProjectiles:3,maxParticles:1057,maxMarks:1057}),b=fixture({maxProjectiles:3,maxParticles:1057,maxMarks:1057});
  try{
    for(const f of [a,b]){
      for(let i=0;i<3;i++)f.effects.fire({kind:'arc',from,to});
      for(let i=0;i<1200;i++)f.effects.contact({kind:'footstep',position:{x:i,y:0,z:0}});
      assert.equal(f.effects.stats.particles,1057);assert.equal(f.effects.stats.marks,1057);
      assert.equal(f.effects.stats.recycled.marks,143);
    }
    a.effects.update(2);for(let i=0;i<16;i++)b.effects.update(.125);
    assert.deepEqual(a.effects.stats,b.effects.stats);assert.deepEqual(renderState(a.root),renderState(b.root));
    assert.equal(a.effects.stats.projectiles,0);assert.equal(a.effects.stats.marks,3);
    for(const f of [a,b]){
      for(let i=0;i<40;i++)f.effects.contact({kind:'track',position:{x:i,y:0,z:1}});
      for(let i=0;i<3;i++)f.effects.fire({kind:'shell',from,to});
      f.effects.update(0);assert.equal(f.effects.stats.marks,83);assert.equal(f.effects.stats.projectiles,3);
    }
    assert.deepEqual(a.effects.stats,b.effects.stats);assert.deepEqual(renderState(a.root),renderState(b.root));
    for(const f of [a,b]){
      f.effects.clear();assert.equal(f.effects.stats.active,0);
      f.effects.contact({kind:'track',position:to});f.effects.update(0);assert.equal(f.effects.stats.marks,2);
    }
    assert.deepEqual(renderState(a.root),renderState(b.root));
  }finally{a.dispose();b.dispose();}
});

test('oldest recycling retains newer firing requests across staggered times',()=>{
  const f=fixture({maxProjectiles:2});
  try{
    f.effects.fire({kind:'arc',from,to:{x:10,y:0,z:0}});f.effects.update(.1);
    f.effects.fire({kind:'arc',from,to:{x:20,y:0,z:0}});f.effects.update(.1);
    const newest=f.effects.fire({kind:'arc',from,to:{x:30,y:0,z:0}});f.effects.update(2);
    assert.equal(f.effects.stats.impacts,2);assert.equal(f.effects.stats.lastImpact.id,newest.id);
    assert.equal(f.effects.stats.lastImpact.x,30);assert.equal(f.effects.stats.recycled.projectiles,1);
  }finally{f.dispose();}
});

test('water impacts splash, stone impacts chip, and only rockets leave a smoke trail',()=>{
  const a=fixture(),b=fixture(),water=fixture(),stone=fixture();
  try{
    a.effects.fire({kind:'shell',from,to});b.effects.fire({kind:'rocket',from,to});a.effects.update(.4);b.effects.update(.4);
    assert.equal(a.effects.stats.particles,0,'shell muzzle flashes expire without generating smoke');assert.ok(b.effects.stats.particles>=4);
    for(const [f,surface]of [[water,'water'],[stone,'stone']]){
      f.effects.fire({kind:'shell',from,to,surface});f.effects.update(.7);
      assert.equal(f.effects.stats.impacts,1);assert.equal(f.effects.stats.marks,1);assert.equal(f.effects.stats.lastImpact.surface,surface);
      const mesh=f.root.getObjectByName('military-particles');assert.equal(mesh.count,8);
      f.effects.update(.2);for(let i=0;i<mesh.count;i++)assert.ok(positionAt(mesh,i).y>=to.y,'debris never drops beneath its contact surface');
    }
    assert.notDeepEqual(renderState(water.root),renderState(stone.root),'surface-specific colors, silhouettes and lifetimes remain distinct');
  }finally{a.dispose();b.dispose();water.dispose();stone.dispose();}
});

test('footsteps, track pairs and rotor downwash honor heading, surface, and bounded strength',()=>{
  const f=fixture();
  try{
    assert.equal(f.effects.contact({kind:'footstep',position:to,heading:0}).ok,true);assert.equal(f.effects.stats.marks,1);
    f.effects.clear();f.effects.contact({kind:'track',position:to,heading:Math.PI/2,strength:1});f.effects.update(0);
    const marks=f.root.getObjectByName('military-marks');assert.equal(marks.count,2);
    const left=positionAt(marks,0),right=positionAt(marks,1);near(left.x,to.x);near(right.x,to.x);near(Math.abs(left.z-right.z),.46);
    f.effects.clear();f.effects.contact({kind:'track',position:to,surface:'water'});f.effects.update(0);
    assert.equal(f.effects.stats.marks,0,'water contacts leave no persistent wheel print');assert.ok(f.effects.stats.particles>0);
    f.effects.clear();f.effects.contact({kind:'rotor',position:to,strength:1e100,surface:'sand'});f.effects.update(0);
    assert.equal(f.effects.stats.particles,24,'art strength is clamped before allocating particles');assert.equal(f.effects.stats.marks,0);
    const particle=f.root.getObjectByName('military-particles');
    for(let i=0;i<particle.count;i++)assert.ok(positionAt(particle,i).distanceTo(new Vector3(to.x,to.y,to.z))>2);
    f.effects.update(5);assert.equal(f.effects.stats.active,0);
  }finally{f.dispose();}
});

test('invalid inputs and nonpositive or nonfinite dt cannot advance or corrupt active effects',()=>{
  const f=fixture();
  try{
    for(const input of [null,{}, {kind:'beam',from,to},{kind:'shell',from:{x:0,y:NaN,z:0},to},
      {kind:'shell',from,to:{x:Infinity,y:0,z:0}},{kind:'shell',from,to,surface:'lava'},
      {kind:'shell',from,to,color:'not-a-color'},{kind:'shell',from,to,color:new Color(NaN,0,0)}])assert.equal(f.effects.fire(input).ok,false);
    for(const input of [null,{}, {kind:'rotor',position:from,heading:Infinity},{kind:'track',position:from,strength:-1},
      {kind:'track',position:from,strength:NaN},{kind:'footstep',position:from,surface:'sky'}])assert.equal(f.effects.contact(input).ok,false);
    assert.equal(f.effects.stats.active,0);assert.equal(f.effects.stats.fired,0);assert.equal(f.effects.stats.contacts,0);
    f.effects.fire({kind:'rocket',from,to,color:'#aabbcc'});f.effects.update(0);const before=f.effects.stats,render=renderState(f.root);
    for(const dt of [0,-1,NaN,Infinity,-Infinity,undefined]){f.effects.update(dt);assert.deepEqual(f.effects.stats,before);assert.deepEqual(renderState(f.root),render);}
    f.effects.update(1e100);assert.equal(f.effects.stats.active,0);assert.equal(f.effects.stats.impacts,1);assert.ok(Number.isFinite(f.effects.stats.time));
    f.effects.update(Number.MAX_VALUE);assert.ok(Number.isFinite(f.effects.stats.time));
  }finally{f.dispose();}
});

test('zero budgets disable optional layers, and unsafe capacities are rejected before attaching anything',()=>{
  const f=fixture({maxProjectiles:1,maxParticles:0,maxMarks:0});
  try{
    assert.equal(f.effects.fire({kind:'arc',from,to}).ok,true);f.effects.update(0);assert.equal(f.effects.stats.drawCalls,2);
    assert.equal(f.effects.stats.particles,0);f.effects.update(5);assert.equal(f.effects.stats.impacts,1);assert.equal(f.effects.stats.active,0);
  }finally{f.dispose();}
  const disabled=fixture({maxProjectiles:0,maxParticles:0,maxMarks:0});
  try{assert.equal(disabled.effects.fire({kind:'shell',from,to}).code,'capacity-zero');disabled.effects.contact({kind:'rotor',position:from});disabled.effects.update(1);assert.equal(disabled.effects.stats.active,0);}finally{disabled.dispose();}
  const parent=new Group();
  for(const options of [{maxProjectiles:-1},{maxParticles:1.5},{maxMarks:Infinity},{maxParticles:100000000}])assert.throws(()=>createMilitaryEffects(parent,options),RangeError);
  assert.equal(parent.children.length,0);assert.throws(()=>createMilitaryEffects(null),TypeError);
});

test('materials compose per-instance fade with the shared scene styling',()=>{
  const f=fixture();
  try{
    for(const mesh of f.root.children){
      assert.equal(mesh.isInstancedMesh,true);assert.ok(mesh.material.isMeshStandardMaterial||mesh.material.isMeshBasicMaterial);
      assert.equal(mesh.material.userData.sceneStyle,mesh.material.isMeshBasicMaterial?'lamp':'asset');assert.equal(mesh.material.depthWrite,false);
      const shader={uniforms:{},vertexShader:'#include <begin_vertex>\n#include <project_vertex>',fragmentShader:'#include <color_fragment>\n#include <opaque_fragment>'};
      mesh.material.onBeforeCompile(shader,null);
      assert.match(shader.vertexShader,/effectOpacity/);assert.match(shader.fragmentShader,/diffuseColor.a \*= vEffectOpacity/);
      assert.ok(shader.uniforms.worldNight);assert.ok(shader.uniforms.worldTime);
    }
  }finally{f.dispose();}
});

test('authored ballistic timing and apex reach the same landing point without early impact',()=>{
  const f=fixture();
  try{
    assert.equal(f.effects.fire({kind:'arc',from,to,duration:2.4,arcHeight:7}).duration,2.4);
    f.effects.update(1.2);near(positionAt(f.root.getObjectByName('military-shells')).y,8);
    f.effects.update(1);assert.equal(f.effects.stats.impacts,0);
    f.effects.update(.2);assert.equal(f.effects.stats.impacts,1);assert.equal(f.effects.stats.lastImpact.time,2.4);
    for(const input of [{duration:0},{duration:NaN},{arcHeight:-1},{arcHeight:Infinity}])assert.equal(f.effects.fire({kind:'arc',from,to,...input}).ok,false);
  }finally{f.dispose();}
});

test('bright shots and explosions share four unshadowed lights that clear, cull and dispose',()=>{
  const f=fixture({maxLights:4}),lights=f.parent.children.filter(node=>node.isPointLight);
  try{
    assert.equal(lights.length,4);assert.ok(lights.every(light=>!light.castShadow));
    for(let i=0;i<30;i++)f.effects.fire({kind:'shell',from:{x:i,y:1,z:0},to:{x:i+10,y:0,z:0}});
    f.effects.update(.02,{focus:{x:0,z:0}});assert.equal(f.effects.stats.activeLights,4);assert.ok(lights.some(light=>light.intensity>5));
    const glow=f.root.getObjectByName('military-glows');assert.ok(glow.count>0);assert.equal(glow.material.toneMapped,false);
    f.effects.update(.7,{focus:{x:20,z:0}});assert.ok(f.effects.stats.activeLights>0);assert.ok(f.root.getObjectByName('military-flashes').count>0,'landings create bright expanding fireballs');
    f.effects.update(0,{focus:{x:1000,z:1000}});assert.equal(f.effects.stats.activeLights,0);
    f.effects.update(0,{focus:{x:20,z:0},mapBlend:1});assert.equal(f.effects.stats.activeLights,0);
    f.effects.update(0,{focus:{x:20,z:0},reducedMotion:true});assert.equal(f.effects.stats.activeLights,0);
    f.effects.clear();assert.equal(f.effects.stats.activeLights,0);assert.deepEqual(f.parent.children.filter(node=>node.isPointLight),lights);
  }finally{f.dispose();}
  assert.equal(f.parent.children.length,0);
});

test('rapid bullets have thin tracers and no glow spheres, point lights or explosive impact flashes',()=>{
  const f=fixture({maxLights:4});
  try{
    const shot=f.effects.fire({kind:'tracer',from:{x:0,y:1,z:0},to:{x:0,y:0,z:45},surface:'grass'});
    near(shot.duration,Math.hypot(45,1)/180,1e-12);
    f.effects.update(.02,{focus:{x:0,z:0}});
    const flashes=f.root.getObjectByName('military-flashes'),matrix=new Matrix4(),size=new Vector3();
    flashes.getMatrixAt(0,matrix);size.setFromMatrixScale(matrix);
    assert.ok(size.x<.02&&size.y<.02&&size.z<.5,'rounds remain a slender streak at ground scale');
    assert.equal(f.root.getObjectByName('military-glows').count,0);assert.equal(f.effects.stats.activeLights,0);
    f.effects.update(shot.duration-.02,{focus:{x:0,z:45}});
    assert.equal(f.effects.stats.impacts,1);assert.equal(flashes.count,0,'grass impacts create dust instead of a fireball');
    assert.equal(f.root.getObjectByName('military-particles').count,3);assert.equal(f.effects.stats.activeLights,0);
    f.effects.clear();f.effects.fire({kind:'tracer',from,to,surface:'stone',duration:.09});f.effects.update(.09,{focus:to});
    assert.equal(f.root.getObjectByName('military-glows').count,0);assert.equal(f.effects.stats.activeLights,0,'stone sparks do not occupy the heavy impact light pool');
    assert.equal(f.effects.stats.lastImpact.time,shot.duration+.09,'authoritative shot timing still wins over the visual default');
  }finally{f.dispose();}
});

test('impact marks sit on terrain and airborne explosions leave no floating decal',()=>{
  const f=fixture();
  try{
    f.effects.fire({kind:'shell',from,to:{x:10,y:.6,z:0},groundY:.1});f.effects.update(.7);
    assert.equal(f.effects.stats.marks,1);near(positionAt(f.root.getObjectByName('military-marks')).y,.118);
    f.effects.clear();f.effects.fire({kind:'rocket',from,to:{x:10,y:5,z:0},groundY:.1});f.effects.update(.8);
    assert.equal(f.effects.stats.marks,0);assert.ok(f.effects.stats.particles>0);
    assert.equal(f.effects.fire({kind:'shell',from,to,groundY:NaN}).ok,false);
  }finally{f.dispose();}
});

test('clear cancels pending effects and disposal releases every owned GPU resource exactly once',()=>{
  const f=fixture(),resources=new Set(f.root.children.flatMap(mesh=>[mesh,mesh.geometry,mesh.material])),counts=new Map();
  for(const resource of resources){counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1));}
  f.effects.fire({kind:'rocket',from,to});f.effects.update(.1);assert.ok(f.effects.stats.active>0);
  f.effects.clear();assert.equal(f.effects.stats.active,0);assert.equal(f.effects.stats.drawCalls,0);f.effects.update(5);assert.equal(f.effects.stats.impacts,0);
  f.effects.fire({kind:'shell',from,to});f.effects.update(0);f.effects.dispose();f.effects.dispose();
  assert.equal(f.effects.stats.disposed,true);assert.equal(f.effects.stats.active,0);assert.equal(f.parent.children.length,0);
  for(const value of counts.values())assert.equal(value,1);
  assert.equal(f.effects.fire({kind:'shell',from,to}).code,'disposed');assert.equal(f.effects.contact({kind:'rotor',position:to}).code,'disposed');
  const before=f.effects.stats;f.effects.update(10);f.effects.clear();assert.deepEqual(f.effects.stats,before);
});

test('surface-local trajectories, debris and lights retain their copied rigid emission frame',t=>{
  const parent=new Group(),effects=createMilitaryEffects(parent,{maxProjectiles:2,maxParticles:32,maxMarks:4,maxLights:4});t.after(()=>effects.dispose());
  const transform=new Matrix4().makeRotationZ(Math.PI/2).setPosition(100,-20,10),original=transform.clone();
  effects.fire({kind:'arc',from:{x:0,y:0,z:0},to:{x:0,y:0,z:10},duration:1,arcHeight:2,groundY:0,transform});
  transform.identity();effects.update(.5,{focus:{x:100,y:-20,z:15}});
  const matrix=new Matrix4(),point=new Vector3();effects.root.getObjectByName('military-shells').getMatrixAt(0,matrix);point.setFromMatrixPosition(matrix);
  assert.ok(point.distanceTo(new Vector3(0,2,5).applyMatrix4(original))<1e-6,'the parabola rises along local radial up, not global Y');
  assert.ok(effects.stats.activeLights>0);
  effects.update(.5,{focus:{x:100,y:-20,z:20}});const marks=effects.root.getObjectByName('military-marks');marks.getMatrixAt(0,matrix);
  assert.ok(new Vector3().setFromMatrixPosition(matrix).distanceTo(new Vector3(0,.018,10).applyMatrix4(original))<1e-5,'impact decals retain the curved-world frame');
  assert.equal(effects.stats.impacts,1);
});

test('paired helix missiles use the authority curve, opposite phases and their copied surface frame',async t=>{
  const {militaryProjectileLocalPoint}=await import('../src/military-abilities.js');
  const f=fixture({maxProjectiles:2,maxParticles:64,maxMarks:0});t.after(()=>f.dispose());
  const a={x:1,y:3,z:2},b={x:18,y:4,z:25},frame=new Matrix4().makeRotationX(.8).setPosition(500,-20,100),saved=frame.clone();
  for(const helixPhase of [0,Math.PI])f.effects.fire({kind:'helix',from:a,to:b,duration:1,helixPhase,helixRadius:.6,helixTurns:3,transform:frame});
  frame.identity();f.effects.update(0);const rockets=f.root.getObjectByName('military-rockets');
  for(let i=0;i<2;i++)assert.ok(positionAt(rockets,i).distanceTo(new Vector3().copy(a).applyMatrix4(saved))<1e-5);
  for(const at of [.125,.375,.5,.875]){
    f.effects.update(at-f.effects.stats.time);
    for(let i=0;i<2;i++){
      const expected=militaryProjectileLocalPoint({localFrom:a,localTo:b,helixRadius:.6,helixTurns:3,helixPhase:i*Math.PI},at,new Vector3()).applyMatrix4(saved);
      assert.ok(positionAt(rockets,i).distanceTo(expected)<3e-5,'visible missile follows the exact collision curve');
    }
    const centre=positionAt(rockets,0).add(positionAt(rockets,1)).multiplyScalar(.5),line=new Vector3().lerpVectors(a,b,at).applyMatrix4(saved);
    assert.ok(centre.distanceTo(line)<3e-5,'paired phases twist symmetrically about the firing line');
  }
  f.effects.update(.125);assert.equal(f.effects.stats.impacts,2);assert.equal(rockets.count,0);assert.deepEqual(f.effects.stats.lastImpact,{id:4,kind:'helix',surface:'grass',...b,time:1});
});

test('helix exhaust joins the actual spiral, tapers as it cools and leaves a short smoke wake',async t=>{
  const {militaryProjectileLocalPoint}=await import('../src/military-abilities.js');
  const f=fixture({maxProjectiles:1,maxParticles:256,maxMarks:0});t.after(()=>f.dispose());
  const shot={kind:'helix',from:{x:0,y:4,z:0},to:{x:0,y:4,z:60},duration:1,helixRadius:.6,helixTurns:3,helixPhase:.4};
  f.effects.fire(shot);f.effects.update(.2);
  const streaks=f.root.getObjectByName('military-streaks'),smoke=f.root.getObjectByName('military-particles'),matrix=new Matrix4(),p=new Vector3(),expected=new Vector3();
  assert.ok(streaks.count>8,'continuous sections make the winding trail visible');assert.ok(smoke.count>2);
  const before=[];
  for(let i=0;i<streaks.count;i++){
    streaks.getMatrixAt(i,matrix);before.push({center:new Vector3().setFromMatrixPosition(matrix),width:new Vector3().setFromMatrixScale(matrix).x,opacity:streaks.geometry.attributes.effectOpacity.getX(i)});
    for(const z of[-.5,.5]){
      p.set(0,0,z).applyMatrix4(matrix);const u=p.z/60;
      assert.ok(u>=-1e-6&&u<=.200001,'a trail only exists behind the missile');
      militaryProjectileLocalPoint({localFrom:shot.from,localTo:shot.to,...shot},u,expected);
      assert.ok(p.distanceTo(expected)<1e-4,'both endpoints lie on the real helix, not its straight firing axis');
    }
  }
  f.effects.update(.1);let cooled=0;
  for(let i=0;i<streaks.count;i++){
    streaks.getMatrixAt(i,matrix);p.setFromMatrixPosition(matrix);const prior=before.find(value=>value.center.distanceTo(p)<1e-5);
    if(!prior)continue;cooled++;assert.ok(new Vector3().setFromMatrixScale(matrix).x<prior.width);assert.ok(streaks.geometry.attributes.effectOpacity.getX(i)<prior.opacity);
  }
  assert.ok(cooled>5);f.effects.update(.7);assert.equal(f.effects.stats.projectiles,0);assert.ok(streaks.count>0,'the twist lingers briefly after impact');
  f.effects.update(.5);assert.equal(streaks.count,0,'hot cores fade before their smoke');assert.ok(smoke.count>0);f.effects.update(2);assert.equal(f.effects.stats.active,0);
});

test('the final helix trail segment clips exactly at an early authoritative collision',async t=>{
  const {militaryProjectileLocalPoint}=await import('../src/military-abilities.js');
  const f=fixture({maxProjectiles:1,maxParticles:256,maxMarks:0});t.after(()=>f.dispose());
  const from={x:0,y:4,z:0},to={x:0,y:4,z:60},flightProgress=.21,hit=militaryProjectileLocalPoint({localFrom:from,localTo:to,helixRadius:.6,helixTurns:3},flightProgress,new Vector3());
  f.effects.fire({projectileId:'clip-helix',kind:'helix',from,to,duration:1,helixRadius:.6,helixTurns:3});f.effects.update(.1);
  f.effects.finish({projectileId:'clip-helix',position:hit,flightProgress,defer:true});f.effects.update(.25);
  const streaks=f.root.getObjectByName('military-streaks'),matrix=new Matrix4(),point=new Vector3();let reachesHit=false;
  for(let i=0;i<streaks.count;i++)for(const z of[-.5,.5]){
    streaks.getMatrixAt(i,matrix);point.set(0,0,z).applyMatrix4(matrix);assert.ok(point.z<=hit.z+1e-5,'no hot wake continues through the obstacle');
    if(point.distanceTo(hit)<1e-5)reachesHit=true;
  }
  assert.ok(reachesHit);assert.equal(f.effects.stats.impacts,1);near(f.effects.stats.lastImpact.time,flightProgress);
});

test('piercing rounds leave a thin aerial streak only behind the round and fade shortly after arrival',t=>{
  const f=fixture({maxProjectiles:1,maxParticles:64,maxMarks:0,maxLights:4});t.after(()=>f.dispose());
  f.effects.fire({kind:'piercing',from:{x:0,y:3,z:0},to:{x:0,y:3,z:60},duration:.5});
  f.effects.update(.04);const streaks=f.root.getObjectByName('military-streaks');assert.equal(streaks.count,1);
  const matrix=new Matrix4(),position=new Vector3(),scale=new Vector3();streaks.getMatrixAt(0,matrix);position.setFromMatrixPosition(matrix);scale.setFromMatrixScale(matrix);
  near(position.y,3);near(position.z,2.4);near(scale.z,4.8);assert.ok(scale.x<.05&&scale.y<.05);
  f.effects.update(.46);assert.equal(f.effects.stats.projectiles,0);assert.equal(f.effects.stats.impacts,1);assert.ok(streaks.count>4);
  assert.equal(f.root.getObjectByName('military-glows').count,0,'piercing terminal does not manufacture an explosion');
  for(let i=0;i<streaks.count;i++){streaks.getMatrixAt(i,matrix);position.setFromMatrixPosition(matrix);scale.setFromMatrixScale(matrix);near(position.y,3);assert.ok(position.z+scale.z*.5<=60.00001);}
  f.effects.update(.56);assert.equal(streaks.count,0,'trail lasts just over half a second at most');
});

test('ability trails are deterministic and use bounded pools under saturation',t=>{
  const a=fixture({maxProjectiles:4,maxParticles:12,maxMarks:3,maxLights:4}),b=fixture({maxProjectiles:4,maxParticles:12,maxMarks:3,maxLights:4});t.after(()=>{a.dispose();b.dispose();});
  for(const f of [a,b]){
    for(let i=0;i<80;i++)f.effects.fire({kind:i%2?'helix':'piercing',from,to,duration:.75,helixPhase:i*Math.PI});
    f.effects.update(0);
  }
  a.effects.update(.5);for(let i=0;i<4;i++)b.effects.update(.125);
  assert.deepEqual(a.effects.stats,b.effects.stats);assert.deepEqual(renderState(a.root),renderState(b.root));
  for(const mesh of a.root.children)assert.ok(mesh.count<=mesh.instanceMatrix.count);
  assert.equal(a.effects.stats.projectiles,4);assert.ok(a.effects.stats.particles<=12);assert.ok(a.effects.stats.activeLights<=4);
  a.effects.update(10);b.effects.update(10);assert.equal(a.effects.stats.active,0);assert.equal(a.effects.stats.impacts,4);
  a.effects.clear();assert.ok(a.root.children.every(mesh=>mesh.count===0));
});

test('authoritative early missile impact removes its flight once at the actual point',t=>{
  const f=fixture({maxProjectiles:2,maxParticles:40,maxMarks:0});t.after(()=>f.dispose());
  f.effects.fire({projectileId:'early',kind:'helix',from,to,duration:2,helixRadius:.6});f.effects.update(.2);
  const hit={x:2,y:2.5,z:4};assert.equal(f.effects.finish({projectileId:'early',position:hit}).ok,true);f.effects.update(0);
  assert.equal(f.effects.stats.projectiles,0);assert.equal(f.effects.stats.impacts,1);assert.equal(f.effects.stats.lastImpact.x,hit.x);assert.equal(f.effects.stats.lastImpact.y,hit.y);
  assert.equal(f.effects.finish({projectileId:'early',position:hit}).code,'not-active');f.effects.update(5);assert.equal(f.effects.stats.impacts,1);
  for(const input of [{helixRadius:NaN},{helixTurns:Infinity},{helixRadius:6},{helixPhase:NaN}])assert.equal(f.effects.fire({kind:'helix',from,to,...input}).code,'invalid-trajectory');
});

test('an early piercing collision clips the lingering streak before the frame advances past it',t=>{
  const f=fixture({maxProjectiles:1,maxParticles:64,maxMarks:0});t.after(()=>f.dispose());
  f.effects.fire({projectileId:'clip',kind:'piercing',from:{x:0,y:2,z:0},to:{x:0,y:2,z:100},duration:1});
  f.effects.update(.05);
  assert.equal(f.effects.finish({projectileId:'clip',position:{x:0,y:2,z:12},defer:true}).ok,true);
  f.effects.update(.15);assert.equal(f.effects.stats.projectiles,0);assert.equal(f.effects.stats.lastImpact.time,.12);
  const streaks=f.root.getObjectByName('military-streaks'),matrix=new Matrix4();assert.ok(streaks.count>0);
  for(let i=0;i<streaks.count;i++){streaks.getMatrixAt(i,matrix);const p=new Vector3().setFromMatrixPosition(matrix),s=new Vector3().setFromMatrixScale(matrix);assert.ok(p.z+s.z*.5<=12.00001,'no trail gets emitted beyond the blocking surface');}
  f.effects.update(2);assert.equal(f.effects.stats.impacts,1);
});

test('gravity bombs fall from the release point without a gun flash and explode once on the ground',()=>{
  const f=fixture({maxLights:4});
  try{
    f.effects.fire({kind:'bomb',projectileId:'drop',from:{x:0,y:9,z:0},to:{x:0,y:0,z:8},duration:1,arcHeight:2.25,muzzle:false});
    f.effects.update(0);assert.equal(f.effects.stats.particles,0,'no muzzle explosion or smoke at release');
    assert.equal(f.effects.stats.activeLights,0,'a falling bomb is not a rocket torch');
    const bombs=f.root.getObjectByName('military-rockets');assert.equal(bombs.count,1);near(positionAt(bombs).y,9);
    f.effects.update(.5);near(positionAt(bombs).y,6.75);near(positionAt(bombs).z,4);
    const point={x:0,y:3.9375,z:6};
    f.effects.finish({projectileId:'drop',position:point,flightProgress:.75,defer:true});f.effects.update(.25);
    assert.equal(f.effects.stats.projectiles,0);assert.equal(f.effects.stats.impacts,1);near(f.effects.stats.lastImpact.time,.75);
    assert.equal(f.effects.stats.lastImpact.y,point.y);assert.ok(f.effects.stats.activeLights>0,'the impact lights the environment');
    f.effects.update(5);assert.equal(f.effects.stats.impacts,1);assert.equal(f.effects.stats.active,0);
  }finally{f.dispose();}
});

test('charge streaks and ram sparks share fixed pools and fade without light emitters or scorch marks',()=>{
  const f=fixture({maxParticles:12,maxLights:4});
  try{
    f.effects.contact({kind:'charge',position:{x:0,y:0,z:0},heading:0});f.effects.update(0);
    const streaks=f.root.getObjectByName('military-streaks');assert.equal(streaks.count,2);
    near(Math.abs(positionAt(streaks).x),.95);near(positionAt(streaks).z,-.8);
    const dust=f.root.getObjectByName('military-particles');assert.equal(dust.count,4,'each tread emits a broad wake plus a kicked-up plume');
    const rushMatrix=new Matrix4();streaks.getMatrixAt(0,rushMatrix);assert.ok(new Vector3().setFromMatrixScale(rushMatrix).z>1);
    assert.equal(f.effects.stats.activeLights,0);assert.equal(f.effects.stats.marks,0);
    for(let i=0;i<100;i++)f.effects.contact({kind:'ram-impact',position:{x:i*.01,y:0,z:0},heading:Math.PI*.5});
    f.effects.update(0);assert.equal(f.effects.stats.particles,12);assert.equal(f.effects.stats.projectiles,0);assert.equal(f.effects.stats.activeLights,0);
    f.effects.update(1);assert.equal(f.effects.stats.active,0);assert.equal(f.effects.stats.drawCalls,0);
  }finally{f.dispose();}
});
