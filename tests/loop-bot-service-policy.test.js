import test from 'node:test';
import assert from 'node:assert/strict';
import {createLoopBots} from '../src/loop-bots.js';
import {loopTrainCost} from '../src/loop-economy-rules.js';

const route=(id,cityIds,length=150)=>({id,cityIds,length,cost:loopTrainCost(cityIds.length),departureGold:cityIds.length-1});
const service=(id,loop,{ownerId='blue',homeCityId='own',...extra}={})=>({id,ownerId,homeCityId,loopId:loop.id,
  cars:loop.cityIds.map(cityId=>({cityId})),carCount:loop.cityIds.length,length:loop.length,laps:0,state:'moving',blocked:false,...extra});

function fixture({loops=[],trains=[],connections=[],gold=1000,food=0,population=6}={}){
  const cities=[{id:'own',ownerId:'blue',x:0,z:0,level:2,houseCount:6},
    {id:'ally',ownerId:'green',x:60,z:20,level:2,houseCount:6},
    {id:'farm',ownerId:'gray',neutral:true,x:70,z:-20,level:2,houseCount:population}];
  const game={ownerId:'blue',houses:Array(6).fill({}),cities:[cities[0]],logs:2000,gold,food};
  const wallet=()=>({resources:game.logs,gold:game.gold,food:game.food});
  const policies=[],builds=[],purchases=[];
  const bot={game,config:{id:'blue'},setPolicy:policy=>policies.push(policy)};
  const railways={revision:0,maxConnectionDistance:140,snapshot:()=>({cities,connections}),geometryKey:()=>'',
    preview:()=>({siteValid:true,valid:true,cost:10}),evaluate:()=>({siteValid:true,valid:true,cost:10}),
    build(from,to){builds.push({from,to});game.logs-=10;connections.push({from,to});this.revision++;return {ok:true};}};
  const economy={trains,resourcesAt:wallet,
    city(id){const city=cities.find(city=>city.id===id);return {...city,resource:id==='farm'?'food':'resources',loops:id==='own'?loops:[]};},
    buyTrain(cityId,loopId,ownerId){const loop=loops.find(loop=>loop.id===loopId);assert.equal(cityId,'own');assert.equal(ownerId,'blue');
      if(game.logs<loop.cost)return {ok:false};game.logs-=loop.cost;game.gold-=loop.departureGold;purchases.push(loopId);
      trains.push(service(`purchased-${purchases.length}`,loop));return {ok:true};},
  };
  const coordinator=createLoopBots({gameplay:{economy:'loops',military:{enabled:true},match:{players:[
    {id:'blue',teamId:'one'},{id:'green',teamId:'one'},
  ]}}},{session:{},bots:[bot],railways,economy});
  return {coordinator,game,cities,loops,trains,connections,builds,purchases,policies};
}

test('a complete three-city physical circuit never receives redundant pairwise reverse tracks',()=>{
  for(const running of [false,true]){
    const loop=route('shared-circle',['own','ally','farm'],240);
    const connections=[{from:'own',to:'ally'},{from:'ally',to:'farm'},{from:'farm',to:'own'}];
    const f=fixture({loops:[loop],connections,gold:0,trains:running?[service('existing',loop)]:[]});
    for(let i=0;i<12;i++)f.coordinator.update(3);
    assert.equal(f.builds.length,0,'existing complete physical coverage is sufficient even before a train can be funded');
    assert.equal(f.connections.length,3);assert.equal(f.coordinator.stats.previews,0);assert.equal(f.game.logs,2000);
    f.coordinator.dispose();
  }
});

test('abstract directed city connections alone do not claim physically usable train coverage',()=>{
  const f=fixture({connections:[{from:'own',to:'ally'},{from:'ally',to:'farm'},{from:'farm',to:'own'}]});
  f.coordinator.update(1);assert.equal(f.builds.length,1,'without a physical itinerary the bot may still repair an unusable connection');
  f.coordinator.dispose();
});

test('equivalent itineraries select the shortest service and never buy duplicates just because their route IDs differ',()=>{
  const f=fixture({loops:[route('long',['own','ally','farm'],450),route('short',['own','farm','ally'],240)]});
  f.coordinator.update(1);assert.deepEqual(f.purchases,['short']);
  for(let i=0;i<10;i++)f.coordinator.update(3);
  assert.deepEqual(f.purchases,['short']);assert.equal(f.builds.length,0);
  f.coordinator.dispose();
});

test('the first direct food service is preserved when an allied service already exists',()=>{
  const materials=route('materials',['own','ally'],150),food=route('food',['own','farm'],150),tour=route('long-tour',['own','ally','farm'],400);
  const f=fixture({loops:[tour,materials,food],trains:[service('existing',materials)]});
  f.coordinator.update(1);assert.deepEqual(f.purchases,['food']);assert.equal(f.builds.length,0);
  assert.equal(f.coordinator.strategy('blue').hasFoodRoute,true);
  f.coordinator.dispose();
});

test('queued or blocked traffic shared with an ally delays fleet expansion until the intersection has cleared',()=>{
  for(const blockage of [{state:'queued'}, {blocked:true}, {waitReason:'traffic'}]){
    const loop=route('food',['own','ally','farm'],200);
    const other=service('ally-train',loop,{ownerId:'green',homeCityId:'ally',...blockage});
    const f=fixture({loops:[loop],trains:[other]});
    f.coordinator.update(1);assert.equal(f.purchases.length,0);assert.equal(f.builds.length,0);
    Object.assign(other,{state:'moving',blocked:false,waitReason:null});
    f.coordinator.update(3);assert.equal(f.purchases.length,0,'one clear frame is not evidence the queue has recovered');
    f.coordinator.update(12);assert.deepEqual(f.purchases,['food']);
    f.coordinator.dispose();
  }
});

test('another food train requires completed trips, continuing demand, and supply capacity',()=>{
  const loop=route('food',['own','farm'],150),f=fixture({loops:[loop]});
  f.coordinator.update(1);assert.equal(f.purchases.length,1);
  f.coordinator.update(60);assert.equal(f.purchases.length,1,'a timer cannot substitute for actually completing trips');
  f.trains[0].laps=2;f.game.food=12;f.coordinator.update(3);assert.equal(f.purchases.length,1,'a stocked city does not need another food train');
  f.game.food=0;f.coordinator.update(3);assert.equal(f.purchases.length,2,'proven useful service can expand before the city has twelve homes');
  f.coordinator.update(60);assert.equal(f.purchases.length,2,'the new train must itself complete service before another expansion');
  f.coordinator.dispose();
});

test('all owners share a food supplier budget, preventing short routes from consuming more than it produces',()=>{
  const loop=route('short',['own','farm'],50);
  const f=fixture({loops:[loop],trains:[service('ally-food',loop,{ownerId:'green',homeCityId:'ally'})]});
  f.coordinator.update(1);assert.equal(f.purchases.length,0,'two quick services would exceed six food withdrawals a minute');
  f.cities.find(city=>city.id==='farm').houseCount=12;
  f.coordinator.update(3);assert.equal(f.purchases.length,1,'increased actual production supports another service');
  f.coordinator.dispose();
});

test('long, uncongested services can expand beyond the former arbitrary per-owner fleet cap',()=>{
  const loop=route('long-food',['own','farm'],500);
  const f=fixture({loops:[loop],trains:Array.from({length:6},(_,i)=>service(`existing-${i}`,loop,{laps:2}))});
  f.coordinator.update(60);assert.equal(f.purchases.length,0);
  f.coordinator.update(60);assert.equal(f.purchases.length,1,'seven spaced trains remain below both platform and supplier capacity');
  f.coordinator.dispose();
});

test('trains based at a lost city do not claim coverage or food supply for the newly assigned city',()=>{
  const loop=route('food',['own','farm'],150),previous=route('previous',['old-home','farm'],150);
  const f=fixture({loops:[loop],trains:[service('old-train',previous,{homeCityId:'old-home'})]});
  f.coordinator.update(1);assert.deepEqual(f.purchases,['food']);
  assert.equal(f.coordinator.strategy('blue').trains,1,'strategy counts the trains delivering to this city');
  f.coordinator.dispose();
});
