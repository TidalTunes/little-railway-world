import test from 'node:test';
import assert from 'node:assert/strict';
import {createEconomicBots} from '../src/economic-bots.js';
import {createLoopBots,loopBotRouteOptions} from '../src/loop-bots.js';
import {createAlignment} from '../src/alignments.js';
import {LOOP_ECONOMY_RULES} from '../src/loop-economy-rules.js';
import {MILITARY_RULES} from '../src/military-simulation.js';

const TRAIN=LOOP_ECONOMY_RULES.trainBase;

function fixture({resources=200,gold=50,houses=6,cost=20,planRoute,match=false,getRole,areAllied,military=false,loops=[{id:'loop',cost:TRAIN,length:50,cityIds:['own','farm'],departureGold:1}]}={}){
  const city={id:'own',ownerId:'blue',x:0,z:0,level:Math.floor(houses/3),houseCount:houses},farm={id:'farm',ownerId:'gray',x:65,z:0,level:2,houseCount:6};
  const game={ownerId:'blue',gold,logs:resources,cities:houses>=3?[city]:[],houses:Array(houses).fill({}),resourcesAt(){return {resources:this.logs,gold:this.gold};},spendResources(amount){if(this.resourcesAt().resources<amount)return {ok:false};this.logs-=amount;return {ok:true};}};
  const policies=[],bot={game,config:{id:'blue-bot'},setPolicy:policy=>policies.push(policy)};
  const calls=[],connections=[],trains=[],callbacks=[];
  const railways={revision:0,maxConnectionDistance:140,snapshot:()=>({cities:[city,farm],connections}),
    geometryKey(from,to){return `${from}>${to}:${this.revision}`;},
    adoptPreview(from,to,result,key){calls.push('adopt');return key===this.geometryKey(from,to)&&result?.siteValid;},
    preview(){calls.push('preview');return {siteValid:true,cost};},
    evaluate(){calls.push('evaluate');return {siteValid:true,valid:true,cost};},
    build(from,to,options){calls.push('build');assert.equal(options.ownerId,'blue');assert.equal(options.requireCached,true);
      if(!game.spendResources(cost).ok)return {ok:false,code:'not-enough-resources'};connections.push({from,to});this.revision++;return {ok:true,cost};},
  };
  const economy={trains,resourcesAt:()=>game.resourcesAt(),city(id){return id==='farm'?{...farm,resource:'food'}:{...city,resource:'resources',loops:connections.length===2?loops:[]};},
    buyTrain(cityId,loopId,ownerId){calls.push('train');assert.equal(cityId,'own');assert.equal(ownerId,'blue');
      const loop=loops.find(route=>route.id===loopId);assert.ok(loop);assert.ok(game.gold>=loop.departureGold,'the bot must fund a real departure before buying');
      if(!game.spendResources(loop.cost).ok)return {ok:false};game.gold-=loop.departureGold;trains.push({id:'train',ownerId,loopId});return {ok:true};},
  };
  const coordinator=createEconomicBots({gameplay:{economy:'loops',...(military?{military:{enabled:true}}:{}),...(match?{match:{}}:{})}},{session:{playerRole:getRole,areAllied},bots:[bot],railways,economy,planRoute,onRailBuild:result=>callbacks.push(result)});
  return {coordinator,game,city,policies,railways,economy,calls,connections,trains,callbacks};
}

test('loop bots grow a station, pay for both directed connections, buy a train, then grow to fifteen',()=>{
  const f=fixture();f.coordinator.update(1);assert.deepEqual(f.connections,[{from:'own',to:'farm'}]);
  f.coordinator.update(3);assert.deepEqual(f.connections,[{from:'own',to:'farm'},{from:'farm',to:'own'}]);
  assert.equal(f.game.logs,160);f.coordinator.update(3);assert.equal(f.game.logs,160-TRAIN);assert.equal(f.game.gold,49);assert.equal(f.trains.length,1);
  f.coordinator.update(3);assert.equal(f.policies.at(-1).targetHouses,6);assert.equal(f.coordinator.snapshot()[0].state,'mustering');
  assert.equal(f.callbacks.length,2);assert.equal(f.coordinator.stats.trains,1);assert.equal(f.game.logs,160-TRAIN);
});

test('rivals wait for six homes and never spend a partial-loop budget they cannot complete',()=>{
  const small=fixture({houses:3});small.coordinator.update(1);assert.equal(small.policies.at(-1).targetHouses,6);assert.equal(small.calls.length,0);
  const poor=fixture({resources:TRAIN+10});poor.coordinator.update(1);assert.equal(poor.connections.length,0);assert.equal(poor.game.logs,TRAIN+10);
  assert.equal(poor.coordinator.stats.validations,0);
});

test('loop bot browser planning waits for one worker and applies its response only during update',async()=>{
  let resolve,requests=0;
  const f=fixture({planRoute:()=>{requests++;return new Promise(done=>resolve=done);}});
  f.coordinator.update(1);f.coordinator.update(1);assert.equal(requests,1);assert.equal(f.calls.includes('evaluate'),false);
  resolve({result:{siteValid:true,valid:true,cost:20}});await Promise.resolve();assert.equal(f.connections.length,0);
  f.coordinator.update(.1);assert.equal(f.connections.length,1);assert.deepEqual(f.calls,['preview','adopt','build']);
  assert.equal(f.coordinator.planning,false);
});

test('stale or disposed bot workers cannot purchase tracks',async()=>{
  for(const mode of ['stale','disposed']){
    let resolve;const f=fixture({planRoute:()=>new Promise(done=>resolve=done)});f.coordinator.update(1);
    if(mode==='stale')f.railways.revision++;else f.coordinator.dispose();
    resolve({result:{siteValid:true,valid:true,cost:20}});await Promise.resolve();f.coordinator.update(.1);
    assert.equal(f.connections.length,0);assert.equal(f.game.logs,200);
  }
});

test('return-route detours preserve editor node counts and exact station anchors',()=>{
  const from={x:0,z:0},to={x:110,z:20},baseline={waypointCount:2,handles:[{x:7,z:2},{x:103,z:18}]};
  assert.deepEqual(loopBotRouteOptions(from,to,'blue'),{ownerId:'blue'});
  const left=loopBotRouteOptions(from,to,'blue',1,baseline),right=loopBotRouteOptions(from,to,'blue',2,baseline),wider=loopBotRouteOptions(from,to,'blue',5,baseline);
  for(const options of [left,right,wider]){assert.equal(options.waypoints.length,2);assert.equal(options.controlCount,2);assert.equal(options.ownerId,'blue');}
  for(let i=0;i<2;i++){
    const t=(i+1)/3,center={x:7+96*t,z:2+16*t};
    assert.ok(Math.abs((left.waypoints[i].x+right.waypoints[i].x)/2-center.x)<1e-10);
    assert.ok(Math.abs((left.waypoints[i].z+right.waypoints[i].z)/2-center.z)<1e-10);
    assert.ok(Math.hypot(wider.waypoints[i].x-center.x,wider.waypoints[i].z-center.z)>Math.hypot(left.waypoints[i].x-center.x,left.waypoints[i].z-center.z));
  }
  assert.equal(loopBotRouteOptions(from,to,'blue',31,baseline),null,'candidate family is bounded');
  const turnaround=loopBotRouteOptions(from,to,'blue',7,baseline);
  assert.equal(turnaround.controlCount,2);assert.equal(turnaround.waypoints.length,2);
  assert.ok(turnaround.waypoints.some(p=>(p.x-7)*96+(p.z-2)*16<0),'a return can turn beyond the station rather than crossing its outward track');
});

test('a blocked return is reshaped on later decisions before spending on unrelated outward lines',()=>{
  const f=fixture(),originalSnapshot=f.railways.snapshot,originalBuild=f.railways.build,built=[];
  f.railways.snapshot=()=>{const snapshot=originalSnapshot();return{...snapshot,cities:[...snapshot.cities,{id:'other-farm',ownerId:'gray',x:50,z:0,level:2}]};};
  f.railways.preview=(from,to,options)=>{f.calls.push('preview');return from==='farm'&&!options.waypoints?{siteValid:false,code:'route-blocked',waypointCount:1,handles:[{x:25,z:0},{x:0,z:0}]}:{siteValid:true,cost:20};};
  f.railways.build=(from,to,options)=>{built.push({from,to,options});return originalBuild.call(f.railways,from,to,options);};
  f.coordinator.update(1);assert.equal(f.connections.length,1);
  const before=f.coordinator.stats.previews;f.coordinator.update(3);assert.equal(f.coordinator.stats.previews-before,1);assert.equal(f.connections.length,1);assert.equal(f.coordinator.snapshot()[0].state,'shaping-loop');
  f.coordinator.update(3);assert.equal(f.connections.length,2);assert.equal(built[1].from,'farm');assert.equal(built[1].to,'own');assert.equal(built[1].options.waypoints.length,1);assert.notEqual(built[1].options.waypoints[0].z,0);
  f.coordinator.update(3);assert.equal(f.trains.length,1);assert.equal(f.game.logs,160-TRAIN);assert.ok(f.connections.every(link=>!Object.values(link).includes('other-farm')));f.coordinator.dispose();
});

test('an impossible return exhausts its bounded candidates then cools down without draining the wallet',()=>{
  const f=fixture();f.coordinator.update(1);const resources=f.game.logs;
  f.railways.preview=()=>({siteValid:false,code:'route-blocked',waypointCount:1,handles:[{x:25,z:0},{x:0,z:0}]});
  for(let i=0;i<31;i++){const before=f.coordinator.stats.previews;f.coordinator.update(9);assert.equal(f.coordinator.stats.previews-before,1);}
  const count=f.coordinator.stats.previews;f.coordinator.update(3);assert.equal(f.coordinator.stats.previews,count);assert.equal(f.connections.length,1);assert.equal(f.game.logs,resources);f.coordinator.dispose();
});

test('resource savings unlock a complete loop and train while the opening Gold funds its departure',()=>{
  const f=fixture({resources:TRAIN+35});f.coordinator.update(1);
  assert.equal(f.connections.length,0);assert.equal(f.coordinator.snapshot()[0].state,'saving');
  f.game.logs+=5;f.coordinator.update(30);assert.equal(f.connections.length,1);
  f.coordinator.update(3);f.coordinator.update(3);
  assert.equal(f.trains.length,1);assert.equal(f.game.logs,0);assert.equal(f.game.gold,49);
  f.coordinator.update(3);assert.equal(f.policies.at(-1).targetHouses,6);
});

test('worker completion checks current spendable Resources and preserves the return plus train reserve',async()=>{
  let resolve;const f=fixture({resources:TRAIN+40,planRoute:()=>new Promise(done=>resolve=done)});
  f.coordinator.update(1);assert.equal(f.coordinator.planning,true);
  f.game.logs-=5;resolve({result:{siteValid:true,valid:true,cost:20,costResource:'resources'}});await Promise.resolve();f.coordinator.update(.1);
  assert.equal(f.connections.length,0,'a separate purchase can consume the complete-loop reserve while geometry is being checked');
  assert.equal(f.game.logs,TRAIN+35);assert.equal(f.coordinator.snapshot()[0].state,'saving');
  assert.deepEqual(f.calls,['preview','adopt']);
});

test('an unfunded rival keeps its engine budget until a supplier payment funds the first trip',()=>{
  const f=fixture({resources:500,gold:0,houses:15});
  f.connections.push({from:'own',to:'farm'},{from:'farm',to:'own'});
  for(let i=0;i<12;i++)f.coordinator.update(3);
  assert.equal(f.calls.includes('train'),false,'repeated decisions cannot buy engines that immediately explode');
  assert.equal(f.game.logs,500);assert.equal(f.game.gold,0);assert.equal(f.coordinator.stats.trains,0);
  assert.equal(f.coordinator.snapshot()[0].state,'saving-fare');assert.equal(f.coordinator.snapshot()[0].targetHouses,15);
  assert.deepEqual(f.policies.at(-1),{targetHouses:15,logReserve:TRAIN});
  f.game.gold=1;f.coordinator.update(3);
  assert.equal(f.trains.length,1);assert.equal(f.game.logs,500-TRAIN);assert.equal(f.game.gold,0);assert.equal(f.coordinator.stats.trains,1);
  f.trains.length=0;f.coordinator.update(3);
  assert.equal(f.coordinator.snapshot()[0].state,'saving-fare');assert.equal(f.coordinator.snapshot()[0].trains,0);
  assert.equal(f.game.logs,500-TRAIN,'a later train loss cannot start another purchase/explosion cycle');
  f.coordinator.dispose();
});

test('rivals choose a departure they can fund instead of buying the shortest unaffordable circuit',()=>{
  const f=fixture({gold:1,loops:[
    {id:'short-three-city',cost:TRAIN,length:50,cityIds:['own','farm','other-farm'],departureGold:2},
    {id:'long-two-city',cost:TRAIN,length:80,cityIds:['own','farm'],departureGold:1},
  ]});
  f.connections.push({from:'own',to:'farm'},{from:'farm',to:'own'});f.coordinator.update(1);
  assert.equal(f.trains.length,1);assert.equal(f.trains[0].loopId,'long-two-city');assert.equal(f.game.gold,0);
  assert.equal(f.game.logs,200-TRAIN);f.coordinator.dispose();
});

test('the authoritative economy Gold balance takes precedence over a stale game fallback',()=>{
  const f=fixture({gold:50});f.connections.push({from:'own',to:'farm'},{from:'farm',to:'own'});
  f.economy.resourcesAt=()=>({resources:f.game.logs,gold:0});f.coordinator.update(1);
  assert.equal(f.calls.includes('train'),false);assert.equal(f.coordinator.snapshot()[0].state,'saving-fare');
  f.economy.resourcesAt=()=>({resources:f.game.logs,gold:1});f.coordinator.update(3);
  assert.equal(f.trains.length,1);assert.equal(f.game.logs,200-TRAIN);f.coordinator.dispose();
});

test('TPS role changes discard an in-flight rail plan and prevent subsequent route or train purchases',async()=>{
  let role='hybrid',resolve;const f=fixture({match:true,getRole:()=>role,planRoute:()=>new Promise(done=>resolve=done)});
  f.coordinator.update(1);assert.equal(f.coordinator.planning,true);role='tps';f.coordinator.update(.1);assert.equal(f.coordinator.planning,false);
  resolve({result:{siteValid:true,valid:true,cost:20}});await Promise.resolve();f.coordinator.update(3);
  assert.equal(f.connections.length,0);assert.equal(f.trains.length,0);assert.equal(f.game.logs,200);assert.equal(f.coordinator.snapshot()[0].state,'tps');assert.ok(!f.calls.includes('adopt'));
});

test('large matches never validate multiple impossible route candidates in the same decision',()=>{
  const f=fixture({match:true});f.railways.snapshot=()=>({connections:[],cities:[f.city,...Array.from({length:143},(_,index)=>({id:`farm-${index}`,ownerId:'gray',neutral:true,x:20+index*.1,z:10,level:2}))]});
  f.railways.preview=()=>({siteValid:false,code:'station-blocked'});
  for(let i=0;i<20;i++){const before=f.coordinator.stats.previews;f.coordinator.update(3);assert.ok(f.coordinator.stats.previews-before<=1);}
  assert.equal(f.connections.length,0);assert.ok(f.coordinator.stats.previews>1,'the budget is fair to later candidates rather than retrying one forever');
});


function rosterFixture({count=144,match=true,planRoute}={}){
  const farm={id:'food-village',x:30,z:0,level:2},previews=[],built=[];
  const bots=Array.from({length:count},(_,i)=>({config:{id:`rival-${i}`},game:{ownerId:`owner-${i}`,houses:Array(6).fill({}),cities:[{id:`city-${i}`,ownerId:`owner-${i}`,x:0,z:0,level:2}],logs:500},setPolicy(){}}));
  const railways={revision:0,maxConnectionDistance:140,snapshot:()=>({cities:[farm],connections:[]}),preview(from,to,{ownerId}){previews.push(ownerId);return planRoute?{siteValid:true,cost:10}:{siteValid:false,code:'route-blocked'};},geometryKey:()=> 'same',adoptPreview:()=>true,build(from,to,options){built.push(options.ownerId);return{ok:true};}};
  const economy={trains:[],resourcesAt:()=>({resources:500,gold:50}),city:id=>({id,resource:id===farm.id?'food':'resources',loops:[]})};
  const coordinator=createLoopBots({gameplay:{economy:'loops',...(match?{match:{}}:{})}},{session:{},bots,railways,economy,planRoute});
  return{coordinator,previews,built};
}

test('a 144-player match shares a bounded planning cadence and fairly visits every rival',()=>{
  const f=rosterFixture();let simulated=0;
  for(let frame=0;frame<600;frame++){simulated+=1/60;f.coordinator.update(1/60);}
  assert.equal(simulated>9.99,true);assert.ok(f.previews.length>=60&&f.previews.length<=67,'ten simulation seconds allow at most one decision per 150 ms');
  for(let frame=0;frame<750;frame++)f.coordinator.update(1/60);
  assert.equal(new Set(f.previews).size,144,'the cursor reaches every rival instead of favoring the earliest city');
  assert.equal(f.previews.slice(0,144).length,144);assert.equal(new Set(f.previews.slice(0,144)).size,144);
  f.coordinator.dispose();
});

test('large-match worker results commit immediately inside the next planning cooldown',async()=>{
  let resolve;const f=rosterFixture({planRoute:()=>new Promise(done=>resolve=done)});
  f.coordinator.update(.01);assert.equal(f.coordinator.planning,true);
  resolve({result:{siteValid:true,valid:true,cost:10}});await Promise.resolve();f.coordinator.update(.001);
  assert.deepEqual(f.built,['owner-0']);assert.equal(f.coordinator.planning,false);assert.equal(f.previews.length,1);
  f.coordinator.update(.01);assert.equal(f.previews.length,1,'completion does not start another expensive preview during cooldown');f.coordinator.dispose();
});

test('small match rosters keep their existing per-frame decision behavior',()=>{
  const f=rosterFixture({count:24});f.coordinator.update(3);
  for(let frame=0;frame<5;frame++)f.coordinator.update(.001);
  assert.equal(f.previews.length,6);f.coordinator.dispose();
});


test('founders actively gather a complete railway budget instead of idling at six homes',()=>{
  const f=fixture({resources:0});f.coordinator.update(1);
  assert.deepEqual(f.policies.at(-1),{targetHouses:6,logReserve:TRAIN+40});
  const policy=f.coordinator.strategy('blue');
  assert.equal(policy.resourceReserve,TRAIN+40);assert.equal(policy.foodReserve,0);assert.equal(policy.state,'saving');
  assert.equal(f.coordinator.strategy('unknown'),null);assert.equal(f.connections.length,0);
  f.coordinator.dispose();
});

test('an incoming allied leg is closed immediately with only the missing-leg and engine budget',()=>{
  const f=fixture({resources:TRAIN+20,match:true,areAllied:(a,b)=>a==='blue'&&b==='gray'});
  f.connections.push({from:'farm',to:'own'});f.coordinator.update(1);
  assert.deepEqual(f.connections,[{from:'farm',to:'own'},{from:'own',to:'farm'}]);
  assert.equal(f.game.logs,TRAIN);f.coordinator.update(3);assert.equal(f.trains.length,1);assert.equal(f.game.logs,0);
  f.coordinator.dispose();
});

test('unrelated railway revisions do not restart the bounded detour search',()=>{
  const f=fixture({match:true}),attempts=[];
  f.railways.preview=(from,to,options)=>{attempts.push(options.waypoints?.[0]?.z??0);return {siteValid:false,code:'route-blocked',waypointCount:1,handles:[{x:0,z:0},{x:65,z:0}]};};
  for(let i=0;i<5;i++){f.railways.revision++;f.coordinator.update(9);}
  assert.deepEqual(attempts,[0,28,-28,44,-44]);assert.equal(f.game.logs,200);
  f.coordinator.dispose();
});

test('a food train does not stop allied railway expansion or reciprocal resource trains',()=>{
  const loops=[{id:'food-loop',cost:TRAIN,length:100,cityIds:['own','farm'],departureGold:1},
    {id:'ally-loop',cost:TRAIN,length:70,cityIds:['own','ally'],departureGold:1}];
  const f=fixture({resources:500,houses:12,match:true,areAllied:(a,b)=>a==='blue'&&b==='green',loops});
  const ally={id:'ally',ownerId:'green',x:40,z:0,level:2,houseCount:6};
  f.railways.snapshot=()=>({connections:f.connections,cities:[f.city,{id:'farm',ownerId:'gray',x:65,z:0,level:2},ally]});
  f.connections.push({from:'own',to:'farm'},{from:'farm',to:'own'});
  f.coordinator.update(1);assert.equal(f.trains[0].loopId,'food-loop');
  f.coordinator.update(3);assert.equal(f.trains.length,2);assert.equal(f.trains[1].loopId,'ally-loop');
  assert.equal(f.game.logs,500-2*TRAIN);assert.equal(f.coordinator.strategy('blue').hasFoodRoute,true);
  f.coordinator.update(3);assert.equal(f.coordinator.strategy('blue').hasAlliedRoute,true);
  f.coordinator.dispose();
});

test('a first food train is followed by a paid allied connection instead of permanent one-train idling',()=>{
  const f=fixture({resources:300,match:true,areAllied:(a,b)=>a==='blue'&&b==='green'});
  const ally={id:'ally',ownerId:'green',x:40,z:0,level:2,houseCount:6};
  f.railways.snapshot=()=>({connections:f.connections,cities:[f.city,{id:'farm',ownerId:'gray',x:65,z:0,level:2},ally]});
  f.connections.push({from:'own',to:'farm'},{from:'farm',to:'own'});
  f.trains.push({ownerId:'blue',id:'existing',loopId:'loop',cars:[{cityId:'own'},{cityId:'farm'}]});
  f.coordinator.update(1);
  assert.deepEqual(f.connections.at(-1),{from:'own',to:'ally'});assert.equal(f.game.logs,280);
  assert.equal(f.coordinator.strategy('blue').hasFoodRoute,true);assert.equal(f.coordinator.strategy('blue').hasAlliedRoute,false);
  f.coordinator.dispose();
});

test("worker planning does not freeze another rival's city growth policy",()=>{
  const a=fixture();let resolve;
  const first={config:{id:'first'},game:{ownerId:'one',houses:Array(6).fill({}),cities:[{id:'one-city',ownerId:'one',x:0,z:0,level:2}],logs:500},setPolicy(){}};
  const policies=[],second={config:{id:'second'},game:{ownerId:'two',houses:Array(3).fill({}),cities:[{id:'two-city',ownerId:'two',x:10,z:0,level:1}],logs:100},setPolicy:policy=>policies.push(policy)};
  const coordinator=createLoopBots({gameplay:{economy:'loops'}},{session:{},bots:[first,second],railways:a.railways,economy:{trains:[],resourcesAt:()=>({resources:500,gold:50}),city:()=>({resource:'food',loops:[]})},planRoute:()=>new Promise(done=>resolve=done)});
  coordinator.update(1);assert.equal(coordinator.planning,true);const before=policies.length;
  coordinator.update(1);assert.ok(policies.length>before);assert.equal(policies.at(-1).targetHouses,6);
  coordinator.dispose();a.coordinator.dispose();resolve({stale:true});
});


test('housing advances in three-home bursts with food left for an army between milestones',()=>{
  const f=fixture({resources:500});f.connections.push({from:'own',to:'farm'},{from:'farm',to:'own'});
  f.coordinator.update(1);assert.equal(f.trains.length,1);
  assert.equal(f.policies.at(-1).targetHouses,6);assert.equal(f.coordinator.strategy('blue').foodReserve,0);
  f.coordinator.update(46);assert.equal(f.policies.at(-1).targetHouses,9);assert.equal(f.coordinator.strategy('blue').foodReserve,2);
  f.game.houses=Array(9).fill({});f.city.houseCount=9;f.city.level=3;f.coordinator.update(3);
  assert.equal(f.policies.at(-1).targetHouses,9);assert.equal(f.coordinator.strategy('blue').phase,'muster');assert.equal(f.coordinator.strategy('blue').foodReserve,0);
  f.coordinator.update(60);assert.equal(f.policies.at(-1).targetHouses,9);
  f.coordinator.update(16);assert.equal(f.policies.at(-1).targetHouses,12);assert.equal(f.coordinator.strategy('blue').phase,'growth');
  f.coordinator.dispose();
});

test('exhausted partial loops cool down while the bot tries a different useful partner',()=>{
  const f=fixture({resources:500});const original=f.railways.snapshot;
  f.railways.snapshot=()=>({...original(),cities:[...original().cities,{id:'other',ownerId:'green',x:40,z:40,level:2}]});
  f.connections.push({from:'own',to:'farm'});
  f.railways.preview=(from,to)=>from==='farm'?{siteValid:false,code:'route-blocked'}:{siteValid:true,cost:20};
  for(let i=0;i<31;i++)f.coordinator.update(3);
  f.coordinator.update(3);assert.ok(f.connections.some(link=>link.from==='own'&&link.to==='other'));
  f.coordinator.dispose();
});


test('an occupied station throat branches from its existing directed approach before trying large detours',()=>{
  const f=fixture({resources:500,match:true,areAllied:(a,b)=>a==='blue'&&b==='green'});
  const ally={id:'ally',ownerId:'green',x:40,z:40,level:2,houseCount:6};
  const alignment=createAlignment({x:0,z:0,heading:0},{x:65,z:0,heading:0});
  f.connections.push({from:'own',to:'farm',lineId:'outbound'},{from:'farm',to:'own'});
  f.trains.push({ownerId:'blue',id:'existing',cars:[{cityId:'own'},{cityId:'farm'}]});
  f.railways.snapshot=()=>({connections:f.connections,cities:[f.city,{id:'farm',ownerId:'gray',x:65,z:0,level:2},ally],lines:[{id:'outbound',alignment,length:alignment.length}]});
  const attempts=[];f.railways.preview=(from,to,options)=>{attempts.push(options);return options.attachments?{siteValid:true,cost:20}:{siteValid:false,code:'route-blocked'};};
  f.coordinator.update(1);assert.equal(f.connections.length,2);f.coordinator.update(3);
  assert.equal(f.connections.length,3);assert.deepEqual(f.connections.at(-1),{from:'own',to:'ally'});
  assert.equal(attempts[1].attachments.from.kind,'track');assert.equal(attempts[1].attachments.from.lineId,'outbound');assert.equal(attempts[1].attachments.from.direction,1);
  assert.equal(attempts[1].waypoints,undefined,'the planner can draw the direct curve between real switch sites');
  f.coordinator.dispose();
});


test('military musters wait for a real recruit and gather above the protected wallet reserve',()=>{
  const f=fixture({resources:500,military:true,gold:10});f.connections.push({from:'own',to:'farm'},{from:'farm',to:'own'});
  f.coordinator.update(1);f.coordinator.update(60);f.coordinator.update(60);
  assert.equal(f.coordinator.strategy('blue').phase,'muster');assert.equal(f.policies.at(-1).targetHouses,6);
  assert.equal(f.coordinator.strategy('blue').foodReserve,0);assert.equal(f.coordinator.strategy('blue').resourceReserve,40);
  assert.equal(f.policies.at(-1).logReserve,40+MILITARY_RULES.soldier.resources*3,'the founder earns troop resources even during night');
  f.coordinator.recordRecruitment('blue','soldier');f.coordinator.update(3);
  assert.equal(f.policies.at(-1).targetHouses,9);assert.equal(f.coordinator.strategy('blue').phase,'growth');
  assert.equal(f.coordinator.strategy('blue').foodReserve,2);
  f.coordinator.dispose();
});

test('higher-level muster gathering covers an unlocked vehicle plus the next house',()=>{
  for(const [houses,kind]of [[9,'helicopter'],[12,'tank'],[15,'artillery']]){
    const f=fixture({resources:500,houses,military:true,gold:10});f.connections.push({from:'own',to:'farm'},{from:'farm',to:'own'});
    f.coordinator.update(1);f.coordinator.update(60);f.coordinator.update(60);
    assert.equal(f.coordinator.strategy('blue').phase,'muster');
    assert.equal(f.policies.at(-1).logReserve,LOOP_ECONOMY_RULES.houseResources+MILITARY_RULES[kind].resources);
    f.coordinator.dispose();
  }
});

test('a station-level military town does not duplicate a food train before it has completed a trip',()=>{
  const f=fixture({resources:500,military:true});f.connections.push({from:'own',to:'farm'},{from:'farm',to:'own'});
  f.coordinator.update(1);f.coordinator.update(3);assert.equal(f.trains.length,1);
  f.coordinator.update(60);assert.equal(f.trains.length,1,'a low Food wallet alone does not prove a second service is useful');
  f.coordinator.dispose();
});

test('fully validated blocked candidates advance without a long retry penalty',()=>{
  const f=fixture();const options=[];
  f.railways.evaluate=(from,to,option)=>{options.push(option);return options.length<3?{siteValid:false,code:'route-blocked'}:{siteValid:true,cost:20};};
  f.coordinator.update(1);f.coordinator.update(3);f.coordinator.update(3);
  assert.equal(options.length,3);assert.equal(f.connections.length,1);assert.equal(options[0].waypoints,undefined);
  assert.notDeepEqual(options[1].waypoints,options[2].waypoints);
  f.coordinator.dispose();
});

test('mature strategy decisions reuse unchanged railway geometry snapshots',()=>{
  const f=fixture({gold:0,houses:15});let reads=0;const snapshot=f.railways.snapshot;
  f.railways.snapshot=()=>{reads++;return snapshot();};f.connections.push({from:'own',to:'farm'},{from:'farm',to:'own'});
  for(let i=0;i<10;i++)f.coordinator.update(3);assert.equal(reads,1);
  f.railways.revision++;f.coordinator.update(3);assert.equal(reads,2);
  f.coordinator.dispose();
});

test('a new incoming approach is tried on the next decision even while old detours are cooling down',()=>{
  const f=fixture({resources:500,match:true}),lines=[],snapshot=f.railways.snapshot,attempts=[];
  f.railways.snapshot=()=>({...snapshot(),lines});
  f.railways.preview=(from,to,options)=>{attempts.push(options);return options.attachments?.to?{siteValid:true,cost:20}:{siteValid:false,code:'route-blocked',waypointCount:1,handles:[{x:0,z:0},{x:65,z:0}]};};
  f.coordinator.update(1);f.coordinator.update(3);f.coordinator.update(3);
  assert.equal(attempts.length,3);assert.equal(f.connections.length,0);
  const alignment=createAlignment({x:65,z:-65,heading:Math.PI/2},{x:65,z:0,heading:Math.PI/2});
  lines.push({id:'new-approach',alignment,length:alignment.length});f.connections.push({from:'ally',to:'farm',lineId:'new-approach'});f.railways.revision++;
  f.coordinator.update(3);assert.equal(attempts.length,4,'a relevant new approach bypasses the old nine-second geometry cooldown');
  assert.equal(attempts[3].attachments.to.lineId,'new-approach');assert.equal(attempts[3].attachments.to.direction,1);
  assert.deepEqual(f.connections.at(-1),{from:'own',to:'farm'});assert.equal(f.game.logs,480);
  f.coordinator.dispose();
});

test('new switch candidates do not restart the original detour progress',()=>{
  const f=fixture({resources:500,match:true}),lines=[],snapshot=f.railways.snapshot,attempts=[];
  f.railways.snapshot=()=>({...snapshot(),lines});
  f.railways.preview=(from,to,options)=>{attempts.push(options);return {siteValid:false,code:'route-blocked',waypointCount:1,handles:[{x:0,z:0},{x:65,z:0}]};};
  f.coordinator.update(1);f.coordinator.update(3);f.coordinator.update(3);
  const alignment=createAlignment({x:65,z:-65,heading:Math.PI/2},{x:65,z:0,heading:Math.PI/2});
  lines.push({id:'new-approach',alignment,length:alignment.length});f.connections.push({from:'ally',to:'farm',lineId:'new-approach'});f.railways.revision++;
  for(let i=0;i<7;i++)f.coordinator.update(9);
  assert.equal(attempts.length,10);assert.ok(attempts.slice(3,9).every(option=>option.attachments?.to?.lineId==='new-approach'));
  assert.equal(attempts[9].attachments,undefined);assert.equal(attempts[9].waypoints[0].z,44,'the fourth original candidate follows the bounded new switch queue');
  f.coordinator.dispose();
});

test('allied towns close three-city food circuits in either direction with just the missing-edge budget',()=>{
  for(const incoming of [false,true]){
    const f=fixture({resources:TRAIN+20,match:true,loops:[],areAllied:(a,b)=>a==='blue'&&b==='green'});
    const ally={id:'ally',ownerId:'green',x:80,z:15,level:2},snapshot=f.railways.snapshot;
    f.railways.snapshot=()=>({...snapshot(),cities:[...snapshot().cities,ally]});
    f.connections.push(...(incoming?[{from:'own',to:'farm'},{from:'farm',to:'ally'}]:[{from:'ally',to:'farm'},{from:'farm',to:'own'}]));
    f.coordinator.update(1);
    assert.deepEqual(f.connections.at(-1),incoming?{from:'ally',to:'own'}:{from:'own',to:'ally'},'complete the shared food circuit instead of struggling to build a separate food return');
    assert.equal(f.game.logs,TRAIN,'the existing directed path already paid for the return');
    assert.equal(f.coordinator.stats.previews,1);assert.equal(f.coordinator.stats.validations,1);f.coordinator.dispose();
  }
});

test('a food return through an enemy city cannot entice an allied closing edge',()=>{
  const f=fixture({resources:TRAIN+20,match:true,loops:[],areAllied:(a,b)=>a==='blue'&&b==='green'}),snapshot=f.railways.snapshot;
  const ally={id:'ally',ownerId:'green',x:80,z:15,level:2},enemy={id:'enemy',ownerId:'red',x:40,z:15,level:2};
  f.railways.snapshot=()=>({...snapshot(),cities:[...snapshot().cities,ally,enemy]});
  f.connections.push({from:'own',to:'farm'},{from:'farm',to:'enemy'},{from:'enemy',to:'ally'});
  f.coordinator.update(1);assert.deepEqual(f.connections.at(-1),{from:'farm',to:'own'});f.coordinator.dispose();
});

test('an allied resource train preserves food for the first useful food route',()=>{
  const f=fixture({resources:0,match:true,loops:[]});
  f.trains.push({id:'allied-train',ownerId:'blue',cars:[{cityId:'own'},{cityId:'ally'}]});
  f.coordinator.update(1);assert.equal(f.coordinator.strategy('blue').hasFoodRoute,false);
  assert.equal(f.coordinator.strategy('blue').targetHouses,6);f.coordinator.dispose();
});

test('captured houses above the founder cap cannot crash freeze or saving policies',()=>{
  const f=fixture({houses:77,resources:TRAIN+20,match:true});f.city.level=2;
  f.coordinator.update(1);
  assert.equal(f.coordinator.snapshot()[0].state,'saving');assert.equal(f.coordinator.strategy('blue').targetHouses,64);
  assert.equal(f.policies.at(-1).targetHouses,64);
  assert.ok(f.policies.every(policy=>policy.targetHouses===undefined||policy.targetHouses>=1&&policy.targetHouses<=64));
  f.coordinator.dispose();
});
