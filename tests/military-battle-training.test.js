import test from 'node:test';
import assert from 'node:assert/strict';
import {createTpsRangeWorld} from '../src/tps-range-world.js';
import {generateWorld,worldSurface} from '../src/world-model.js';
import {createMilitarySimulation,MILITARY_RULES} from '../src/military-simulation.js';

// The actual terrain and canonical collision placements matter here: an empty
// plane would miss a formation permanently stuck behind the lake or its allies.
test('both full battle armies advance, trade fire and replenish for three minutes within a fixed unit cap',()=>{
  const world=generateWorld(createTpsRangeWorld()),placements=[world.gameplay.starterHouse,...world.placements];
  const sim=createMilitarySimulation(world,{getPlacements:()=>placements,getAccount:()=>{throw Error('Range respawns must not buy units');}});
  const fixtures=new Map(world.gameplay.training.units.map(unit=>[unit.id,unit])),initial=new Map(sim.units.map(unit=>[unit.id,{x:unit.x,z:unit.z}]));
  const advance={teal:0,coral:0},moved={teal:new Set(),coral:new Set()},shots={teal:0,coral:0},kills={teal:0,coral:0},respawns={teal:0,coral:0},firedKinds={teal:new Set(),coral:new Set()};
  let firstShot=Infinity,peak=sim.units.length,lateKills=0,lowestPopulation=sim.units.length;
  assert.equal(sim.units.length,199);sim.drainEvents();
  try{
    for(let step=0;step<3600;step++){
      sim.update(.05);peak=Math.max(peak,sim.units.length);lowestPopulation=Math.min(lowestPopulation,sim.units.length);
      assert.equal(new Set(sim.units.map(unit=>unit.id)).size,sim.units.length,'only one live body exists for each respawning slot');
      for(const unit of sim.units){
        const origin=initial.get(unit.id);if(!origin)continue;
        const distance=(unit.z-origin.z)*(unit.ownerId==='teal'?1:-1);advance[unit.ownerId]=Math.max(advance[unit.ownerId],distance);
        if(distance>5)moved[unit.ownerId].add(unit.id);
      }
      for(const event of sim.drainEvents()){
        if(event.type==='shot'){firstShot=Math.min(firstShot,event.time);shots[event.ownerId]++;firedKinds[event.ownerId].add(event.kind);}
        if(event.type==='destroyed'){kills[event.ownerId]++;if(event.time>120)lateKills++;}
        if(event.type==='spawned'){
          const fixture=fixtures.get(event.unitId);if(!fixture)continue;
          respawns[event.ownerId]++;
          assert.ok(Math.hypot(event.position.x-fixture.x,event.position.z-fixture.z)<6,'reinforcements return to a safe rear slot');
          assert.equal(worldSurface(world,event.position.x,event.position.z).type,'ground');
          const unit=sim.units.find(unit=>unit.id===event.unitId);assert.equal(unit.hp,MILITARY_RULES[unit.kind].health);
        }
      }
    }
    assert.ok(firstShot>1&&firstShot<20,'there is a visible approach, then combat without a long wait');
    assert.equal(peak,199);assert.ok(lowestPopulation>40,'both fronts remain populated between replenishments');
    assert.ok(lateKills>100,'the final minute remains an active battle instead of settling into a stalled formation');
    for(const side of ['teal','coral']){
      assert.ok(advance[side]>40);assert.ok(moved[side].size>=40,`${side}: most of the army clears its rear line`);
      assert.ok(shots[side]>1000);assert.ok(kills[side]>100);assert.ok(respawns[side]>100);
      assert.deepEqual([...firedKinds[side]].sort(),['artillery','helicopter','soldier','tank']);
    }
    assert.ok(sim.stats.navigation.searches<3600,'navigation stays below its one-search-per-step budget');
    assert.ok(sim.stats.navigation.terrainCacheSize<20000,'the tiny map uses a bounded shared terrain cache');
  }finally{sim.dispose();}
});

test('possessing and releasing a battle fixture gives manual input priority and then resumes the advance',()=>{
  const world=generateWorld(createTpsRangeWorld(),{detail:'network'}),sim=createMilitarySimulation(world);
  try{
    const unit=sim.units.find(unit=>unit.id==='range-tank'),start={x:unit.x,z:unit.z};
    assert.equal(sim.possess('teal',unit.id).ok,true);
    for(let i=0;i<30;i++){sim.setDirectControl('teal',{aimYaw:0,forward:0});sim.update(.05);}
    assert.deepEqual({x:unit.x,z:unit.z},start,'the battle order cannot move a possessed tank');
    sim.release('teal');for(let i=0;i<200;i++)sim.update(.05);
    assert.ok(unit.z>start.z+5,'the released fixture rejoins its forward push');
  }finally{sim.dispose();}
});

for(const kind of ['soldier','tank','artillery','helicopter'])test(`a controlled ${kind} respawns in the same form at its rear instead of taking over a frontline ally`,()=>{
  const world=generateWorld(createTpsRangeWorld(),{detail:'network'}),sim=createMilitarySimulation(world);
  try{
    const original=kind==='soldier'?sim.controlledUnit('teal'):sim.units.find(unit=>unit.id===`range-${kind}`),start={x:original.x,z:original.z};
    sim.possess('teal',original.id);original.x=0;original.z=0;original.hp=0;sim.update(.05);
    for(let i=0;i<75;i++)sim.update(.05);
    assert.equal(sim.controlledUnit('teal'),null,'there is a short visible respawn interval');
    for(let i=0;i<10;i++)sim.update(.05);
    const replacement=sim.controlledUnit('teal');assert.ok(replacement);assert.notEqual(replacement,original);assert.equal(replacement.kind,kind);
    assert.ok(Math.hypot(replacement.x-start.x,replacement.z-start.z)<6,'control resumes at the original rear slot');
    assert.equal(replacement.hp,replacement.maxHp);assert.ok(sim.drainEvents().some(event=>event.type==='player-respawned'&&event.unitId===replacement.id));
  }finally{sim.dispose();}
});

test('choosing another unit during the respawn interval cancels the pending automatic return',()=>{
  const world=generateWorld(createTpsRangeWorld(),{detail:'network'}),sim=createMilitarySimulation(world);
  try{
    const dead=sim.units.find(unit=>unit.id==='range-tank');sim.possess('teal',dead.id);dead.hp=0;sim.update(.05);
    assert.equal(sim.possess('teal','range-helicopter').ok,true);for(let i=0;i<100;i++)sim.update(.05);
    assert.equal(sim.controlledUnit('teal').id,'range-helicopter');assert.ok(sim.units.some(unit=>unit.id==='range-tank'));
  }finally{sim.dispose();}
});
