import test from 'node:test';
import assert from 'node:assert/strict';
import {createTpsRangeWorld} from '../src/tps-range-world.js';
import {generateWorld,generateWorldRegion,worldSurface,validateWorld} from '../src/world-model.js';
import {createMilitaryNavigation} from '../src/military-navigation.js';
import {MILITARY_RULES} from '../src/military-simulation.js';
import {dayCycleAt} from '../src/day-cycle.js';
import {biomeAt} from '../src/biomes.js';

const input=createTpsRangeWorld(),world=generateWorld(input,{detail:'network'});

test('the range is a compact deterministic nighttime battle without city growth',()=>{
  assert.deepEqual(input,createTpsRangeWorld());
  assert.deepEqual(world.bounds,{width:180,depth:200});assert.equal(world.surface??null,null);
  assert.equal(dayCycleAt(world.gameplay.startSeconds).phase,'night');
  assert.equal(dayCycleAt(world.gameplay.startSeconds).night,1);assert.equal(world.camera.startInDetail,true);
  assert.deepEqual(world.cities,[]);assert.deepEqual(world.lines,[]);
  assert.equal(world.traffic.trainCount,0);assert.equal(world.gameplay.playerBotCount,0);
  assert.deepEqual(world.gameplay.playerBots,[]);assert.equal(world.gameplay.farmVillageCount,0);
  assert.equal(world.gameplay.match.players.length,1);assert.equal(world.gameplay.match.players[0].id,'teal');
  assert.equal(world.gameplay.match.players[0].role,'hybrid');
  assert.deepEqual(world.players.map(player=>player.id),['teal','coral']);
  assert.equal(world.players.find(player=>player.id==='coral').teamId,'coral');
  assert.deepEqual(world.gameplay.military,{enabled:true,startResources:40,startFood:12,startGold:50});
});

test('two bounded combined-arms forces deploy at opposite clear rear lines',()=>{
  const {training,spawn,starterHouse}=world.gameplay;
  assert.equal(training.battle,true);assert.equal(training.respawnSeconds,4);assert.equal(training.units.length,198);
  assert.equal(new Set(training.units.map(unit=>unit.id)).size,198);
  const nav=createMilitaryNavigation(world,{surfaceAt:(x,z)=>worldSurface(world,x,z),getPlacements:()=>[starterHouse,...world.gameplay.guaranteedTrees]});
  for(const ownerId of ['teal','coral']){
    const force=training.units.filter(unit=>unit.ownerId===ownerId),sign=ownerId==='teal'?-1:1;
    assert.equal(force.length,99);
    assert.deepEqual(force.reduce((counts,unit)=>(counts[unit.kind]=(counts[unit.kind]??0)+1,counts),{}),{soldier:96,tank:1,artillery:1,helicopter:1});
    for(const unit of force){
      assert.ok(unit.z*sign>=64&&unit.z*sign<=86,'every unit starts at its rear');
      assert.ok(unit.goal.z*sign<0,'orders lead toward the opposing half');
      assert.equal(unit.heading,sign<0?0:Math.PI);
      assert.deepEqual(worldSurface(world,unit.x,unit.z),{type:'ground',height:0});
      assert.equal(nav.clear(unit,MILITARY_RULES[unit.kind].radius,unit.kind==='helicopter'),true,`${unit.id} has a clear spawn`);
    }
  }
  for(const kind of ['tank','artillery','helicopter'])assert.ok(training.units.some(unit=>unit.id===`range-${kind}`&&unit.kind===kind&&unit.ownerId==='teal'),'the four-form possession hotkeys retain their fixtures');
  assert.ok(spawn.z<-64);assert.ok(starterHouse.z<spawn.z);
  nav.dispose();
});

test('seed variation preserves authored tree clumps and regional detail shares their exact positions',()=>{
  for(const seed of ['tps-range-v1','another-range']){
    const source=createTpsRangeWorld({seed}),full=generateWorld(source),network=generateWorld(source,{detail:'network'});
    assert.deepEqual(validateWorld(full),[]);
    assert.equal(full.placements.length,source.gameplay.guaranteedTrees.length,'only authored trees are present');
    assert.ok(full.placements.length>24&&full.placements.length<=64,'small clumps add variety without crowding the compact range');
    assert.ok(full.placements.every(tree=>tree.kind==='tree'&&worldSurface(full,tree.x,tree.z).height===tree.y));
    assert.deepEqual(full.placements.map(tree=>tree.id),source.gameplay.guaranteedTrees.map(tree=>tree.id));
    const regional=[[-1,-1],[-1,1],[1,-1],[1,1]].flatMap(([x,z])=>generateWorldRegion(network,{x,z,size:96}).placements);
    assert.deepEqual(regional.map(tree=>tree.id).sort(),full.placements.map(tree=>tree.id).sort());
    source.gameplay.training.units[0].x=999;
    assert.equal(createTpsRangeWorld({seed}).gameplay.training.units[0].x,-42,'fixtures are fresh per world');
  }
});

test('the compact landscape retains hills, a flank ridge, lake, stream, dunes and trees to crush',()=>{
  assert.equal(world.mountains.length,2);assert.equal(world.rivers.length,1);
  const hill=worldSurface(world,-70,2),ridge=worldSurface(world,-64,60);
  assert.equal(hill.type,'mountain');assert.ok(hill.height>3&&hill.height<7);
  assert.equal(ridge.type,'mountain');assert.ok(ridge.height>8&&ridge.height<13);
  assert.equal(worldSurface(world,45,43).type,'ocean','the lake is real water shared by rendering and navigation');
  assert.equal(worldSurface(world,64,40).type,'water','the brook drains the lake to the coast');
  assert.equal(worldSurface(world,77,30).type,'ocean','the east coast has a sheltered inlet');
  assert.equal(biomeAt(world,75,3),'desert');assert.equal(biomeAt(world,-74,33),'forest');
  assert.equal(biomeAt(world,0,-67),'plains');
  assert.ok(world.gameplay.guaranteedTrees.some(tree=>tree.x>-35&&tree.x<0&&tree.z<-40),'the approach crosses crushable tree clumps');
  const nav=createMilitaryNavigation(world,{surfaceAt:(x,z)=>worldSurface(world,x,z)});
  assert.equal(nav.clear({x:45,z:43},MILITARY_RULES.tank.radius),false);
  assert.equal(nav.clear({x:45,z:43},MILITARY_RULES.helicopter.radius,true),true);
  nav.dispose();
});
