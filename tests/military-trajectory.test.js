import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,Vector3} from 'three';
import {createTpsRangeWorld} from '../src/tps-range-world.js';
import {generateWorld,worldSurface} from '../src/world-model.js';
import {surfaceCoordinates,surfaceDistance,surfacePoint} from '../src/world-surface.js';
import {createMilitarySimulation} from '../src/military-simulation.js';
import {createMilitaryTrajectory} from '../src/military-trajectory.js';

const source=generateWorld(createTpsRangeWorld(),{detail:'network'});
const globe={type:'sphere',radius:100,complete:true,origin:{longitude:0,latitude:0},projection:{type:'equirectangular',radius:100,centralLongitude:0,centralLatitude:0}};
const near=(a,b,tolerance=1e-5)=>assert.ok(Math.abs(a-b)<=tolerance,`${a} differs from ${b}`);
function fixture(surface){
  const world=surface?{...source,surface}:source,sim=createMilitarySimulation(world),parent=new Group(),guide=createMilitaryTrajectory(parent,world),unit=sim.units.find(u=>u.id==='range-artillery');
  sim.possess('teal',unit.id);
  for(let i=0;i<100;i++){sim.setDirectControl('teal',{aimYaw:0,aimAt:{x:unit.x,y:0,z:unit.z+28}});sim.update(.05);}
  const preview=sim.aimPreview('teal'),arc=guide.root.children.find(child=>child.isLine),ring=guide.root.children.find(child=>child.isMesh);
  return{world,sim,parent,guide,unit,preview,arc,ring,dispose(){guide.dispose();sim.dispose();}};
}

for(const [name,surface] of [['flat',undefined],['globe',globe]])test(`the ${name} artillery guide matches the authoritative endpoints, curved midpoint and splash radius`,()=>{
  const f=fixture(surface);
  try{
    assert.ok(f.preview.valid);f.guide.update(f.unit,f.preview,true);assert.equal(f.guide.root.visible,true);
    const positions=f.arc.geometry.getAttribute('position'),start=new Vector3().fromBufferAttribute(positions,0),middle=new Vector3().fromBufferAttribute(positions,32),end=new Vector3().fromBufferAttribute(positions,64);
    assert.equal(positions.count,65);
    for(const axis of ['x','y','z']){near(start[axis],f.preview.localFrom[axis]);near(end[axis],f.preview.localTo[axis]);}
    near(middle.x,(start.x+end.x)*.5);near(middle.z,(start.z+end.z)*.5);near(middle.y,(start.y+end.y)*.5+f.preview.arcHeight);
    assert.ok(start.applyMatrix4(f.arc.matrix).distanceTo(surfacePoint(f.world,f.preview.from.x,f.preview.from.y,f.preview.from.z))<1e-5);
    assert.ok(end.applyMatrix4(f.arc.matrix).distanceTo(surfacePoint(f.world,f.preview.to.x,f.preview.to.y,f.preview.to.z))<1e-5);
    const to=f.preview.to,terrain=worldSurface(f.world,to.x,to.z),expected=surfacePoint(f.world,to.x,Math.max(to.y,terrain.height)+.055,to.z),ringPosition=new Vector3().setFromMatrixPosition(f.ring.matrix),scale=new Vector3().setFromMatrixScale(f.ring.matrix);
    assert.ok(ringPosition.distanceTo(expected)<1e-8);for(const axis of ['x','y','z'])near(scale[axis],f.preview.splash,1e-8);
    const ringPoints=f.ring.geometry.getAttribute('position');let outerRadius=0;
    for(let i=0;i<ringPoints.count;i++)outerRadius=Math.max(outerRadius,new Vector3().fromBufferAttribute(ringPoints,i).applyMatrix4(f.ring.matrix).distanceTo(ringPosition));
    near(outerRadius,f.preview.splash,1e-6);
  }finally{f.dispose();}
});

test('the artillery guide hides without a preview, without a unit or when its caller leaves artillery view',()=>{
  const f=fixture();
  try{
    assert.equal(f.guide.root.visible,false);f.guide.update(f.unit,f.preview,true);assert.equal(f.guide.root.visible,true);
    f.guide.update(f.unit,null,true);assert.equal(f.guide.root.visible,false);
    f.guide.update(null,f.preview,true);assert.equal(f.guide.root.visible,false);
    f.guide.update({...f.unit,kind:'tank'},f.preview,false);assert.equal(f.guide.root.visible,false);
    f.guide.update(f.unit,{localFrom:f.preview.localFrom},true);assert.equal(f.guide.root.visible,false);
    f.guide.update(f.unit,{...f.preview,localTo:{...f.preview.localTo,x:NaN}},true);assert.equal(f.guide.root.visible,false);
    f.guide.update(f.unit,{...f.preview,arcHeight:Infinity},true);assert.equal(f.guide.root.visible,false);
    f.guide.update(f.unit,f.preview,true);assert.equal(f.guide.root.visible,true,'a later valid aim restores the same guide');
  }finally{f.dispose();}
});

test('aim updates reuse the same meshes, geometry, material and position buffer',()=>{
  const f=fixture();
  try{
    const children=[...f.guide.root.children],geometries=children.map(child=>child.geometry),materials=children.map(child=>child.material),attribute=f.arc.geometry.getAttribute('position'),buffer=attribute.array,version=attribute.version;
    for(let i=0;i<120;i++){
      const dx=i*.001,preview={...f.preview,localTo:{...f.preview.localTo,x:f.preview.localTo.x+dx},to:{...f.preview.to,x:f.preview.to.x+dx},arcHeight:f.preview.arcHeight+dx,valid:i%2===0};
      f.guide.update(f.unit,preview,true);
    }
    assert.deepEqual(f.guide.root.children,children);assert.deepEqual(children.map(child=>child.geometry),geometries);assert.deepEqual(children.map(child=>child.material),materials);
    assert.equal(f.arc.geometry.getAttribute('position'),attribute);assert.equal(attribute.array,buffer);assert.equal(attribute.version,version+120);assert.equal(f.parent.children.length,1);
    assert.ok([...buffer].every(Number.isFinite));assert.equal(f.arc.frustumCulled,false);assert.equal(f.ring.frustumCulled,false);
  }finally{f.dispose();}
});

test('artillery keeps its ivory arc and brass landing ring through transient readiness changes',()=>{
  const f=fixture();
  try{
    f.guide.update(f.unit,f.preview,true);
    const arcColor=f.arc.material.color.clone(),ringColor=f.ring.material.color.clone(),attribute=f.arc.geometry.attributes.position,version=attribute.version;
    for(let i=0;i<120;i++){
      f.guide.update(f.unit,{...f.preview,valid:i%2===0},true);
      assert.equal(f.guide.root.visible,true);assert.ok(f.arc.material.color.equals(arcColor));assert.ok(f.ring.material.color.equals(ringColor));
    }
    assert.equal(f.arc.material.color.getHexString(),'e8efcd');assert.equal(f.ring.material.color.getHexString(),'ebc96f');
    assert.equal(attribute.version,version,'readiness alone does not upload unchanged trajectory vertices');
  }finally{f.dispose();}
});

test('a new cursor solution is displayed exactly on its first frame without endpoint easing',()=>{
  const f=fixture();
  try{
    f.guide.update(f.unit,f.preview,true);
    const preview={...f.preview,localTo:{...f.preview.localTo,x:f.preview.localTo.x+10,z:f.preview.localTo.z-5},to:{...f.preview.to,x:f.preview.to.x+10,z:f.preview.to.z-5},arcHeight:f.preview.arcHeight+.7,valid:false};
    f.guide.update(f.unit,preview,true);
    const attribute=f.arc.geometry.attributes.position,end=new Vector3().fromBufferAttribute(attribute,64),middle=new Vector3().fromBufferAttribute(attribute,32);
    for(const axis of ['x','y','z'])near(end[axis],preview.localTo[axis]);
    near(middle.y,(preview.localFrom.y+preview.localTo.y)*.5+preview.arcHeight);
    const actual=new Vector3().setFromMatrixPosition(f.ring.matrix),terrain=worldSurface(f.world,preview.to.x,preview.to.z),expected=surfacePoint(f.world,preview.to.x,Math.max(preview.to.y,terrain.height)+.055,preview.to.z);
    assert.ok(actual.distanceTo(expected)<1e-8);
  }finally{f.dispose();}
});

test('disposing the aiming guide detaches it and releases each owned geometry and material',()=>{
  const f=fixture(),resources=f.guide.root.children.flatMap(child=>[child.geometry,child.material]),counts=new Map(resources.map(resource=>[resource,0]));
  for(const resource of resources)resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1));
  f.guide.update(f.unit,f.preview,true);f.dispose();
  assert.equal(f.guide.root.parent,null);assert.equal(f.parent.children.length,0);assert.equal(resources.length,6);assert.ok([...counts.values()].every(count=>count===1));
});

test('bombing uses only the impact footprint and restores the full artillery guide on switching',()=>{
  const f=fixture();
  try{
    const range=f.guide.root.getObjectByName('artillery-range'),children=[...f.guide.root.children];
    f.guide.update(f.unit,{...f.preview,range:80},true);assert.equal(range.visible,true);
    f.guide.update({...f.unit,kind:'helicopter'},{...f.preview,splash:4,range:80,footprintOnly:true},true);
    assert.equal(f.guide.root.visible,true);assert.equal(f.arc.visible,false);assert.equal(range.visible,false);assert.equal(f.ring.visible,true);
    near(new Vector3().setFromMatrixScale(f.ring.matrix).x,4);
    f.guide.update(f.unit,{...f.preview,range:80},true);assert.equal(f.arc.visible,true);assert.equal(range.visible,true);
    assert.deepEqual(f.guide.root.children,children,'one guide is reused for both unit types');
  }finally{f.dispose();}
});

for(const [name,surface] of [['flat',undefined],['globe',globe]])test(`the ${name} bombing marker uses the smoothed launch pose without consuming the ability`,()=>{
  const f=fixture(surface);
  try{
    const helicopter=f.sim.units.find(u=>u.id==='range-helicopter');assert.ok(helicopter);f.sim.possess('teal',helicopter.id,{human:true});
    const pose={...helicopter,x:helicopter.x+.12,y:helicopter.y+.1,z:helicopter.z+.08,velocityX:2,velocityZ:3};
    const before=f.sim.stats,preview=f.sim.bombPreview('teal',{pose});assert.ok(preview&&preview.valid);
    f.guide.update(pose,{...preview,footprintOnly:true},true);assert.equal(f.arc.visible,false);
    const start=new Vector3().fromBufferAttribute(f.arc.geometry.attributes.position,0).applyMatrix4(f.arc.matrix);
    assert.ok(start.distanceTo(surfacePoint(f.world,preview.from.x,preview.from.y,preview.from.z))<1e-5);
    const to=preview.to,ground=worldSurface(f.world,to.x,to.z),expected=surfacePoint(f.world,to.x,Math.max(to.y,ground.height)+.055,to.z);
    assert.ok(new Vector3().setFromMatrixPosition(f.ring.matrix).distanceTo(expected)<1e-5);
    near(new Vector3().setFromMatrixScale(f.ring.matrix).x,4);
    assert.equal(f.sim.stats.projectiles,before.projectiles);assert.equal(f.sim.stats.shots,before.shots);assert.equal(f.sim.abilityState('teal').ready,true);
  }finally{f.dispose();}
});

for(const [name,surface] of [['flat',undefined],['globe',globe]])test(`the ${name} range circle follows the ground at the actual weapon limit and caches stationary updates`,()=>{
  const f=fixture(surface);
  try{
    const preview={...f.preview,range:80};f.guide.update(f.unit,preview,true);
    const range=f.guide.root.getObjectByName('artillery-range'),positions=range.geometry.attributes.position;
    assert.equal(range.visible,true);assert.equal(positions.count,258);
    for(let i=1;i<positions.count;i+=2){
      const physical=new Vector3().fromBufferAttribute(positions,i),chart=surface?surfaceCoordinates(f.world,physical):{x:physical.x,z:physical.z,elevation:physical.y};
      near(surfaceDistance(f.world,f.unit,chart),80,1e-4);near(chart.elevation,worldSurface(f.world,chart.x,chart.z).height+.08,1e-4);
    }
    const version=positions.version;f.guide.update(f.unit,preview,true);assert.equal(positions.version,version,'stationary aiming does not rebuild the range geometry');
    f.guide.update({...f.unit,x:f.unit.x+.2},preview,true);assert.equal(positions.version,version+1);
  }finally{f.dispose();}
});
