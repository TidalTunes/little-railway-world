import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createWorldLampField,WORLD_LAMP_FIELD_LIMITS,worldLampUniforms} from '../src/world-lamp-field.js';
import {createLocalLighting} from '../src/local-lighting.js';
import {applySceneStyle} from '../src/scene-style.js';
import {surfacePoint,surfaceChartCoordinates} from '../src/world-surface.js';

const fixture=(id,x,z=0)=>({id,position:new THREE.Vector3(x,1,z),radius:6,bounce:1});

test('distant houses illuminate actual surfaces independently of the local lamp pool and camera',()=>{
  const scene=new THREE.Scene(),lighting=createLocalLighting(scene,{bounds:{width:400,depth:240},gameplay:{}});
  const placements=[{id:'remote',kind:'house',x:120,z:20}];
  lighting.update(1,{placements,focus:{x:0,z:0},night:1});
  assert.equal(lighting.stats.active,0,'the house is outside the real PointLight search radius');
  assert.ok(lighting.field.sample(new THREE.Vector3(120,0,22))>.25,'its surroundings remain illuminated');
  const bakes=lighting.stats.field.bakes,version=lighting.field.texture.version;
  lighting.update(1,{placements,focus:{x:90,z:20},night:1});
  lighting.update(1,{placements,focus:{x:120,z:20},night:1,mapBlend:1});
  lighting.update(1,{placements,focus:{x:120,z:20},night:0});
  assert.equal(lighting.stats.field.bakes,bakes);assert.equal(lighting.field.texture.version,version);
  assert.equal(scene.children.length,8,'global illumination adds no draw calls, lights, or shadow passes');
  lighting.dispose();assert.equal(worldLampUniforms.worldLampEnabled.value,0);
});

test('incremental fixture updates remove old light while preserving overlapping neighbors',()=>{
  const world={bounds:{width:300,depth:250}},field=createWorldLampField(world),a=fixture('a',0),b=fixture('b',3);
  field.update([a,b]);const initial=field.sample(new THREE.Vector3(0,0,0)),version=field.texture.version;
  assert.equal(field.update([{...a,position:a.position.clone()},{...b,position:b.position.clone()}]),false);
  assert.equal(field.texture.version,version,'unchanged fixtures do not upload the texture');
  field.update([b]);assert.ok(field.sample(new THREE.Vector3(0,0,0))<initial);
  const reference=createWorldLampField(world);reference.update([b]);
  assert.deepEqual(field.texture.image.data,reference.texture.image.data,'subtracting a source equals a fresh bake of the remaining lights');
  field.update([fixture('b',80)]);assert.equal(field.sample(new THREE.Vector3(3,0,0)),0);
  assert.ok(field.sample(new THREE.Vector3(80,0,0))>.4);
  assert.ok(field.stats.dirtyTexels<field.stats.width*field.stats.height*.01,'moving a fixture touches only its old and new footprints');
  field.dispose();reference.dispose();
});

test('scenery-only revisions never rebake persistent settlement lights',()=>{
  const lighting=createLocalLighting(new THREE.Scene(),{bounds:{width:200,depth:150},gameplay:{}});
  const house={id:'house',kind:'house',x:0,z:0};
  lighting.update(.1,{placements:[house,{kind:'tree',x:10,z:0}],revision:1,night:1});
  const bakes=lighting.stats.field.bakes;
  lighting.update(.1,{placements:[{...house}],revision:2,night:1});
  assert.equal(lighting.stats.field.bakes,bakes);lighting.dispose();
});

test('globe illumination wraps across the date line and respects arbitrary origin latitude',()=>{
  const radius=1600,world={surface:{type:'sphere',radius,complete:true,origin:{longitude:0,latitude:38},
    projection:{type:'equirectangular',radius,centralLongitude:0,centralLatitude:0}}};
  const position=(longitude,latitude)=>{const p=surfaceChartCoordinates(world,longitude,latitude);return surfacePoint(world,p.x,1,p.z);};
  const field=createWorldLampField(world);
  field.update([{id:'seam',position:position(179.95,0),radius:18,bounce:1},{id:'polar',position:position(0,89.9),radius:18,bounce:1}]);
  assert.ok(field.sample(position(-179.95,0))>.3,'the light footprint reaches the neighboring side of the seam');
  assert.ok(field.sample(position(180,89.9))>.3,'a light overlapping a pole reaches every longitude');
  assert.equal(field.sample(position(0,0)),0,'the opposite hemisphere stays dark');
  assert.equal(field.texture.wrapS,THREE.RepeatWrapping);
  assert.ok(field.stats.width<=WORLD_LAMP_FIELD_LIMITS.maxSize);assert.ok(field.stats.bytes<=8*1024*1024);
  field.dispose();
});

test('authored cities keep their distant light when high-detail cells are absent',()=>{
  const lighting=createLocalLighting(new THREE.Scene(),{bounds:{width:300,depth:200},cities:[{id:'town',x:100,z:30,radius:12}]});
  lighting.update(.1,{placements:[],night:1});
  assert.equal(lighting.stats.sources,0);assert.equal(lighting.stats.field.fixtures,1);
  assert.ok(lighting.field.sample(new THREE.Vector3(100,0,30))>.15);lighting.dispose();
});

test('a lamp near a pole retains the wide longitude lobes of its circular footprint',()=>{
  const radius=1600,world={surface:{type:'sphere',radius,complete:true,origin:{longitude:0,latitude:0},
    projection:{type:'equirectangular',radius,centralLongitude:0,centralLatitude:0}}};
  const position=(longitude,latitude)=>{const p=surfaceChartCoordinates(world,longitude,latitude);return surfacePoint(world,p.x,1,p.z);};
  const field=createWorldLampField(world);
  field.update([{id:'polar-edge',position:position(0,89.3),radius:18,bounce:1}]);
  // This point is less than 18 physical units from the lamp, but lies outside
  // the ~53-degree longitude span predicted by the planar tangent approximation.
  assert.ok(field.sample(position(60,89.736))>0,'the outer lobe is illuminated');
  assert.equal(field.sample(position(100,89.736)),0,'great-circle distance still clips beyond the physical footprint');
  field.dispose();
});

test('lit terrain, buildings, units and map ground share one atlas while water and symbols remain clean',()=>{
  for(const kind of ['terrain','asset','map','water','map-symbol']){
    const basic=['map','map-symbol'].includes(kind),material=applySceneStyle(basic?new THREE.MeshBasicMaterial():new THREE.MeshStandardMaterial(),{kind});
    const library=basic?THREE.ShaderLib.basic:THREE.ShaderLib.standard;
    const shader={uniforms:{},vertexShader:library.vertexShader,fragmentShader:library.fragmentShader};material.onBeforeCompile(shader);
    if(['water','map-symbol'].includes(kind))assert.equal(shader.uniforms.worldLampTexture,undefined);
    else{
      assert.equal(shader.uniforms.worldLampTexture,worldLampUniforms.worldLampTexture);
      assert.match(shader.fragmentShader,/outgoingLight \+= worldLampIrradiance/);
      assert.match(shader.fragmentShader,/diffuseColor.rgb/);
      assert.equal((shader.fragmentShader.match(/texture2D\(worldLampTexture/g)??[]).length,1);
    }
    material.dispose();
  }
});
