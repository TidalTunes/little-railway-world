import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createMilitaryWorldArt} from '../src/military-world-art.js';
import {militaryColors} from '../src/military-palette.js';
import {createMilitaryFounderArt} from '../src/military-founder-art.js';
import {createTravellerArt,poseTravellerArt,TRAVELLER_SWING_DURATION} from '../src/traveller-art.js';
import {M} from '../src/palette.js';
import {rigidSurfacePoseMatrix,chartHeadingForSurface} from '../src/world-surface.js';

const teal={id:'teal',color:{l:.64,c:.13,h:178}},red={id:'red',color:{l:.65,c:.16,h:29}};
const world={players:[teal,red],gameplay:{ownerId:'teal'}};
const founder=(id='founder',extra={})=>({id,kind:'soldier',founder:true,ownerId:'teal',x:0,y:.035,z:0,groundY:0,heading:0,moving:false,hp:1,maxHp:2,shielded:true,...extra});
function setup(t){
  const root=new THREE.Group(),mapRoot=new THREE.Group(),art=createMilitaryWorldArt(root,mapRoot,world,{capacity:16});t.after(()=>art.dispose());
  const camera=new THREE.OrthographicCamera(-18,18,18,-18,.1,200);camera.position.set(0,30,25);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  return{art,camera};
}

test('founders keep the team-painted axe traveller and triangle instead of an infantry rig or health bar',t=>{
  const{art,camera}=setup(t),units=[founder(),founder('other',{x:3,ownerId:'red'}),{...founder('army',{x:-3}),founder:false}],simulation={units,membershipRevision:1};
  art.update(0,{simulation,camera,mapBlend:.5,walkingWeight:1});
  assert.equal(art.stats.art.units,1,'only actual infantry enter the military animation batch');
  assert.equal(art.stats.founders.visible,2);assert.equal(art.stats.founders.batches,5,'all players share a fixed number of shape batches');
  assert.equal(art.stats.healthBars,1);assert.equal(art.stats.protected,1,'founders have no military protection or health overlay');
  const map=art.mapRoot.getObjectByName('military-map-founder'),soldiers=art.mapRoot.getObjectByName('military-map-soldier');
  assert.equal(map.count,2);assert.equal(soldiers.count,1);assert.equal(map.geometry.attributes.position.count,3,'founders are triangular');
  const actual=new THREE.Color();map.getColorAt(1,actual);assert.ok(actual.toArray().every((v,i)=>Math.abs(v-militaryColors(red).body.toArray()[i])<1e-6));
  const batches=art.root.getObjectByName('military-founders').children;
  assert.equal(batches.filter(mesh=>mesh.name.startsWith('founder-shape-')&&mesh.visible).length,4);
  assert.ok(batches.every(mesh=>mesh.isInstancedMesh));
  art.update(0,{simulation,camera,mapBlend:1});assert.equal(art.stats.founders.visible,0);assert.equal(map.count,2);
});

test('the instanced founder uses the existing precise traveller gait and right-hand axe sweep',t=>{
  const parent=new THREE.Group(),art=createMilitaryFounderArt(parent,world,{capacity:2,colorFor:unit=>militaryColors(unit.ownerId==='red'?red:teal)});t.after(()=>art.dispose());
  const template=createTravellerArt(new THREE.Group(),{coatMaterial:M.teal,capMaterial:M.teal,trouserMaterial:M.roofBlue});t.after(()=>template.dispose());
  const unit=founder('s',{x:3,z:-4,heading:1.2,moving:true,sprinting:true,gait:1.4,speed:3,swingTime:.3});unit.source=unit;
  art.begin();art.add(unit);art.end();
  poseTravellerArt(template,{gait:1.4,moving:1,running:1,grounded:true,swingElapsed:TRAVELLER_SWING_DURATION-.3});template.root.updateMatrixWorld(true);
  const expected=rigidSurfacePoseMatrix(world,unit.x,unit.y,unit.z,chartHeadingForSurface(world,unit.x,unit.z,unit.heading)).multiply(template.root.getObjectByName('axe-head').matrixWorld);
  const blade=art.root.getObjectByName('founder-shape-3'),matrix=new THREE.Matrix4();blade.getMatrixAt(0,matrix);
  assert.ok(matrix.elements.every((value,i)=>Math.abs(value-expected.elements[i])<1e-6),'held axe follows the original traveller hierarchy and world pose');
  const old=matrix.clone();unit.swingTime=0;art.begin();art.add(unit);art.end();blade.getMatrixAt(0,matrix);assert.notDeepEqual(matrix.elements,old.elements,'source swing time directly controls animation');
  unit.ownerId='red';art.begin();art.add(unit);art.end();const tint=new THREE.Color();art.root.getObjectByName('founder-shape-0').getColorAt(0,tint);
  assert.ok(tint.toArray().every((value,i)=>Math.abs(value-militaryColors(red).body.toArray()[i])<1e-6));
});

test('founder detail is culled at distance and retirement never creates an armed casualty',t=>{
  const{art,camera}=setup(t),units=[founder()],simulation={units,membershipRevision:1};
  camera.left=camera.bottom=-200;camera.right=camera.top=200;camera.far=500;camera.updateProjectionMatrix();
  art.update(0,{simulation,camera,walkingWeight:0});assert.equal(art.stats.founders.visible,0);
  assert.equal(art.root.getObjectByName('military-overview-founder').count,1,'unreadable founders keep a strategy pointer');
  art.update(0,{simulation,camera,walkingWeight:1,focus:{x:100,y:0,z:0}});assert.equal(art.stats.founders.visible,0,'ground view only draws nearby founders');
  units.length=0;simulation.membershipRevision++;
  art.update(0,{simulation,camera,events:[{type:'destroyed',unitId:'founder',kind:'soldier',position:{x:0,y:.035,z:0}}]});
  assert.equal(art.stats.fallingInfantry,0);assert.equal(art.stats.art.units,0);assert.equal(art.stats.founders.visible,0);
});

test('direct and externally walked founders share the same sole clearance without changing their physics',t=>{
  const{art,camera}=setup(t),direct=founder('direct',{x:-3,y:0}),external=founder('external',{x:3,y:.035}),simulation={units:[direct,external],membershipRevision:1};
  art.update(0,{simulation,camera,walkingWeight:1});
  assert.equal(art.poseFor('direct').founderSoleOffset,.035);assert.equal(art.poseFor('external').founderSoleOffset,0);
  assert.equal(direct.y,0);assert.equal(external.y,.035,'render correction does not mutate either movement source');
  const coats=art.root.getObjectByName('founder-shape-0'),partsPerFounder=coats.count/2,a=new THREE.Matrix4(),b=new THREE.Matrix4();coats.getMatrixAt(0,a);coats.getMatrixAt(partsPerFounder,b);
  assert.ok(Math.abs(a.elements[13]-b.elements[13])<1e-7,'both figures sit at the same visible height');
  direct.y=direct.jumpHeight=1;art.update(.5,{simulation,camera,walkingWeight:1});assert.ok(Math.abs(art.poseFor('direct').founderSoleOffset-.035)<1e-8,'jumping preserves the clearance rather than burying the boots');
  const shadow=art.root.getObjectByName('founder-contact-shadows');shadow.getMatrixAt(0,a);assert.ok(Math.abs(a.elements[13]-.036)<1e-7,'jumping contact shadow remains on the ground');
});

test('a large match retains one reusable founder batch for all 144 players',t=>{
  const players=Array.from({length:144},(_,i)=>({...teal,id:`p${i}`})),largeWorld={...world,players};
  const art=createMilitaryFounderArt(new THREE.Group(),largeWorld,{capacity:players.length,colorFor:()=>militaryColors(teal)});t.after(()=>art.dispose());
  const meshes=[...art.root.children],geometries=meshes.map(mesh=>mesh.geometry);
  for(let frame=0;frame<3;frame++){
    art.begin();for(let i=0;i<144;i++)art.add(founder(`p${i}`,{x:i,speed:1,moving:true,founderGait:frame}));art.end();
    assert.equal(art.stats.visible,144);assert.equal(art.stats.batches,5);assert.deepEqual(art.root.children,meshes);assert.deepEqual(meshes.map(mesh=>mesh.geometry),geometries);
  }
  art.dispose();art.dispose();assert.equal(art.root.parent,null);
});
