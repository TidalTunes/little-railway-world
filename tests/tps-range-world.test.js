import test from 'node:test';
import assert from 'node:assert/strict';
import {createTpsRangeWorld} from '../src/tps-range-world.js';
import {generateWorld,generateWorldRegion,worldSurface,validateWorld} from '../src/world-model.js';
import {createMilitaryNavigation} from '../src/military-navigation.js';
import {MILITARY_RULES} from '../src/military-simulation.js';

const input=createTpsRangeWorld(),world=generateWorld(input,{detail:'network'});

test('the range is a tiny deterministic daytime world without autonomous city or army growth',()=>{
  assert.deepEqual(input,createTpsRangeWorld());
  assert.deepEqual(world.bounds,{width:180,depth:200});assert.equal(world.surface??null,null);
  assert.equal(world.gameplay.startSeconds,0);assert.equal(world.camera.startInDetail,true);
  assert.deepEqual(world.cities,[]);assert.deepEqual(world.lines,[]);assert.deepEqual(world.mountains,[]);assert.deepEqual(world.rivers,[]);
  assert.equal(world.traffic.trainCount,0);assert.equal(world.gameplay.playerBotCount,0);
  assert.deepEqual(world.gameplay.playerBots,[]);assert.equal(world.gameplay.farmVillageCount,0);
  assert.equal(world.gameplay.match.players.length,1);assert.equal(world.gameplay.match.players[0].id,'teal');
  assert.equal(world.gameplay.match.players[0].role,'hybrid');
  assert.deepEqual(world.players.map(player=>player.id),['teal','coral']);
  assert.equal(world.players.find(player=>player.id==='coral').teamId,'coral');
  assert.deepEqual(world.gameplay.military,{enabled:true,startResources:40,startFood:12,startGold:50});
});

test('four clear lanes provide unobstructed near and long-range targets within each weapon range',()=>{
  const {training,spawn,starterHouse}=world.gameplay;
  assert.equal(training.respawnSeconds,3);assert.equal(training.units.length,11);
  assert.equal(new Set(training.units.map(unit=>unit.id)).size,11);
  const friendly=[{...spawn,kind:'soldier'},...training.units.filter(unit=>unit.ownerId==='teal')];
  const targets=training.units.filter(unit=>unit.target);
  assert.deepEqual(friendly.map(unit=>unit.kind),['soldier','tank','artillery','helicopter']);
  assert.equal(targets.length,8);
  const distances={soldier:[25,45],tank:[25,85],artillery:[50,95],helicopter:[30,60]};
  const nav=createMilitaryNavigation(world,{surfaceAt:(x,z)=>worldSurface(world,x,z),getPlacements:()=>[starterHouse,...world.gameplay.guaranteedTrees]});
  for(const unit of friendly){
    const spec=MILITARY_RULES[unit.kind];
    const paired=targets.filter(candidate=>candidate.kind===unit.kind);assert.equal(paired.length,2);
    for(const [index,target]of paired.entries()){
      const range=Math.hypot(target.x-unit.x,target.z-unit.z);
      assert.equal(target.ownerId,'coral');assert.equal(unit.heading,0);assert.ok(Math.abs(range-distances[unit.kind][index])<1e-6);
      assert.ok(range>=(spec.minRange??0)&&range<=spec.range,`${unit.kind} can hit its paired target immediately`);
      for(const point of [unit,target])assert.deepEqual(worldSurface(world,point.x,point.z),{type:'ground',height:0});
      assert.equal(nav.segment(unit,target,spec.radius,unit.kind==='helicopter'),true,`${unit.kind} lane is free of physical obstacles`);
    }
    const [near,far]=paired,dx=far.x-unit.x,dz=far.z-unit.z;
    const lateral=Math.abs(dx*(near.z-unit.z)-dz*(near.x-unit.x))/Math.hypot(dx,dz);
    assert.ok(lateral>spec.radius*2+1,`${unit.kind}'s near target does not mask its far target`);
  }
  assert.ok(starterHouse.z<spawn.z-5,'the home is behind the firing line');
  nav.dispose();
});

test('seed variation cannot scatter scenery into the range and regional detail shares the same authored edge trees',()=>{
  for(const seed of ['tps-range-v1','another-range']){
    const source=createTpsRangeWorld({seed}),full=generateWorld(source),network=generateWorld(source,{detail:'network'});
    assert.deepEqual(validateWorld(full),[]);
    assert.equal(full.placements.length,12,'only the twelve authored edge trees are present');
    assert.ok(full.placements.every(tree=>tree.kind==='tree'&&(Math.abs(tree.x)>70||tree.z>65)));
    assert.deepEqual(full.placements.map(tree=>tree.id),source.gameplay.guaranteedTrees.map(tree=>tree.id));
    const regional=[[-1,-1],[-1,1],[1,-1],[1,1]].flatMap(([x,z])=>generateWorldRegion(network,{x,z,size:96}).placements);
    assert.deepEqual(regional.map(tree=>tree.id).sort(),full.placements.map(tree=>tree.id).sort());
    source.gameplay.training.units[0].x=999;
    assert.equal(createTpsRangeWorld({seed}).gameplay.training.units[0].x,-18,'fixtures are fresh per world');
  }
});
