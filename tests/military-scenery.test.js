import test from 'node:test';
import assert from 'node:assert/strict';
import {createSettlementWorld} from '../src/settlement-world.js';
import {generateWorld,generateWorldRegion} from '../src/world-model.js';
import {prepareMilitaryScenery,createMilitaryCollisionSource,crushMilitaryTree} from '../src/military-scenery.js';
import {streamedWoodSourceId} from '../src/harvestable-wood.js';

test('offscreen military scenery matches canonical detail even far from all homes',()=>{
  const world=generateWorld(createSettlementWorld(),{detail:'network'});
  const catalogue=prepareMilitaryScenery(world,generateWorldRegion);
  const homes=[world.gameplay.starterHouse,...world.gameplay.playerBots.map(bot=>bot.starterHouse)];
  const remote=catalogue.find(item=>item.kind==='tree'&&homes.every(home=>Math.hypot(item.x-home.x,item.z-home.z)>55));
  assert.ok(remote,'the catalogue includes trees beyond every starter catchment');
  const visible=generateWorldRegion(world,{x:remote.x,z:remote.z,size:192}).placements.find(item=>streamedWoodSourceId(item)===remote.id);
  assert.ok(visible);assert.deepEqual({...visible,id:streamedWoodSourceId(visible)},remote);
  assert.ok(catalogue.length>500&&catalogue.length<5000,'small CPU-only placement catalogue');
});

test('military colliders persist across camera streaming and invalidate for actual world changes',()=>{
  const tree={id:'tree:remote',kind:'tree',x:100,z:100},home={id:'home',kind:'house',x:0,z:0};
  const removed=new Set(),cleared=new Set(),session={spatialRevision:0,buildings:[home],shared:{removedTreeIds:removed,isSceneryRemoved:item=>cleared.has(item.id)}};
  const world={gameplay:{militaryScenery:[tree],guaranteedTrees:[tree]},placements:[],stations:[]};
  let extra=[],extraRevision=0;
  const get=createMilitaryCollisionSource(world,{session,getExtraPlacements:()=>extra,getExtraRevision:()=>extraRevision});
  const initial=get();assert.deepEqual(initial,[tree,home]);
  world.placements=[{id:'new-camera-region',kind:'tree',x:-100,z:-100}];
  assert.equal(get(),initial,'streaming a camera region cannot rebuild or change military bodies');
  removed.add(tree.id);session.spatialRevision++;assert.deepEqual(get(),[home]);
  const building={id:'new-home',kind:'house',x:3,z:3};session.buildings.push(building);session.spatialRevision++;
  assert.ok(get().includes(building));
  extra=[{id:'ore',kind:'rock',x:8,z:8}];extraRevision++;assert.ok(get().includes(extra[0]));
  cleared.add('ore');session.spatialRevision++;assert.ok(!get().some(item=>item.id==='ore'));
});

test('saved art worlds do not generate a combat scenery catalogue',()=>{
  const world={gameplay:{military:{enabled:false}}};
  assert.deepEqual(prepareMilitaryScenery(world,()=>assert.fail('must not generate')),[]);
  assert.equal(world.gameplay.militaryScenery,undefined);
});

test('tank clearing removes shared collision once, falls trees and schedules regrowth without awarding resources',()=>{
  const tree={id:'tree:crushed',kind:'tree',x:2,y:0,z:4},home={id:'home',kind:'house',x:8,z:8};
  const session={spatialRevision:0,buildings:[home],shared:{removedTreeIds:new Set(),isSceneryRemoved:()=>false,touchTrees(){session.spatialRevision++;}}};
  const get=createMilitaryCollisionSource({gameplay:{militaryScenery:[tree]}},{session});
  const calls=[],detail={fellTree(id,options){calls.push(['fall',id,options]);return true;},removeTree(){assert.fail('resident tree should fall');}};
  const resourceWork={trackTree(item){calls.push(['regrow',item]);}},direction={x:0,z:1};
  assert.deepEqual(get(),[tree,home]);
  assert.equal(crushMilitaryTree({session,detail,resourceWork,placement:tree,direction}),true);
  assert.deepEqual(get(),[home]);assert.equal(session.spatialRevision,1);
  assert.deepEqual(calls,[['regrow',tree],['fall',tree.id,{direction}]]);
  assert.equal(crushMilitaryTree({session,detail,resourceWork,placement:tree,direction}),false);
  assert.equal(crushMilitaryTree({session,detail,placement:home,direction}),false);assert.equal(calls.length,2);
  session.shared.removedTreeIds.delete(tree.id);session.shared.touchTrees();
  assert.deepEqual(get(),[tree,home],'regrowth restores the same canonical collision');
});

test('offscreen or reduced-motion tank clearing persists with canonical cactus IDs',()=>{
  for(const animate of [true,false]){
    const placement={kind:'cactus',x:12,y:0,z:5},id=streamedWoodSourceId(placement),removed=[];
    const session={shared:{removedTreeIds:new Set(),isSceneryRemoved:()=>false,touchTrees(){}}};
    const detail={fellTree(){assert.equal(animate,true);return false;},removeTree(id){removed.push(id);}};
    assert.equal(crushMilitaryTree({session,detail,placement,animate}),true);
    assert.equal(session.shared.removedTreeIds.has(id),true);assert.deepEqual(removed,[id]);
  }
});
