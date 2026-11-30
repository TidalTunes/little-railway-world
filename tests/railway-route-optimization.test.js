import test from 'node:test';
import assert from 'node:assert/strict';
import {alignmentCandidates,combineAlignments,straightSegment} from '../src/alignments.js';
import {createDirectedRailNetwork} from '../src/directed-rail-network.js';
import {createLoopEconomy} from '../src/loop-economy.js';
import {createRailTraffic} from '../src/rail-traffic.js';

const points=[{x:0,z:0},{x:70,z:8},{x:30,z:65},{x:115,z:80},{x:150,z:15}];
function railway(count=3){
  const data={revision:0,lines:[],stations:[],connections:[]},costs=Array.from({length:count},()=>Array(count).fill(Infinity));
  for(let i=0;i<count;i++){
    const p=points[i],alignment=combineAlignments([straightSegment(p,{x:p.x+8,z:p.z})]);
    data.lines.push({id:`station-line:${i}`,alignment});data.stations.push({id:`station:${i}`,cityId:`city:${i}`,lineId:`station-line:${i}`,distance:4});costs[i][i]=0;
  }
  function add(from,to,{long=false}={}){
    const a=points[from],b=points[to],candidates=alignmentCandidates({x:a.x+8,z:a.z,heading:0},{...b,heading:0},{radius:8});
    const alignment=long?candidates.at(-1):candidates[0],id=`edge:${from}:${to}:${data.lines.length}`;
    data.lines.push({id,alignment});data.connections.push({lineId:id,fromStationId:`station:${from}`,toStationId:`station:${to}`});data.revision++;
    costs[from][to]=Math.min(costs[from][to],alignment.length+8);return id;
  }
  return{data,costs,add};
}
const near=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<tolerance,`${a} ≠ ${b}`);
const poseNear=(a,b,tolerance=1e-6)=>{near(a.x,b.x,tolerance);near(a.y,b.y,tolerance);near(a.z,b.z,tolerance);};
function permutations(values){if(!values.length)return[[]];return values.flatMap((value,i)=>permutations(values.filter((_,j)=>i!==j)).map(rest=>[value,...rest]));}

test('the purchased service uses the globally shortest directed visit order, not greedy station order',()=>{
  const rails=railway(5);for(let i=0;i<5;i++)for(let j=0;j<5;j++)if(i!==j)rails.add(i,j,{long:(i+j)%3===0});
  const distance=rails.costs.map(row=>[...row]);for(let k=0;k<5;k++)for(let i=0;i<5;i++)for(let j=0;j<5;j++)distance[i][j]=Math.min(distance[i][j],distance[i][k]+distance[k][j]);
  const expected=Math.min(...permutations([1,2,3,4]).map(order=>[0,...order,0].slice(1).reduce((sum,id,i)=>sum+distance[[0,...order][i]][id],0)));
  const network=createDirectedRailNetwork(rails.data),ids=[0,4,1,3,2].map(i=>`city:${i}`),route=network.optimizeRoute('city:0',ids);
  assert.ok(route);near(route.length,expected);assert.deepEqual(new Set(route.cityIds),new Set(ids));assert.equal(route.stops.length,5);
  assert.equal(network.optimizeRoute('city:0',[...ids].reverse()),route,'station-set cache is independent of the purchase order');
  for(const piece of route.segments){const a=network.sample(route,piece.offset-.0001),b=network.sample(route,piece.offset+.0001);assert.ok(Math.hypot(a.x-b.x,a.z-b.z)<.001);}
});

test('unrequested stations are transit, and an unreachable requested destination is never silently dropped',()=>{
  const rails=railway();rails.add(0,1);rails.add(1,2);rails.add(2,0);
  const network=createDirectedRailNetwork(rails.data),route=network.optimizeRoute('city:0',['city:0','city:2']);
  assert.deepEqual(route.cityIds,['city:0','city:2']);assert.equal(route.stops.length,2);
  assert.ok(route.segments.some(piece=>piece.lineId==='station-line:1'),'the train may physically pass through the transit platform');
  assert.equal(network.optimizeRoute('city:0',['city:0','missing']),null);
});

function economyFixture(){
  const rails=railway();rails.add(0,1,{long:true});rails.add(1,2,{long:true});rails.add(2,0,{long:true});
  const game={ownerId:'teal',logs:1000,food:0,gold:200,population:0,cities:[{id:'city:0',level:2}],
    spendLogs(n){if(this.logs<n)return{ok:false};this.logs-=n;return{ok:true};},addLogs(n){this.logs+=n;return{ok:true};},
    spendGold(n){if(this.gold<n)return{ok:false};this.gold-=n;return{ok:true};},creditGold(n){this.gold+=n;return{ok:true};},addFood(n){this.food+=n;return{ok:true};}};
  const world={gameplay:{economy:'loops',farmVillages:{ownerId:'gray',cities:[1,2].map(i=>({id:`city:${i}`,ownerId:'gray',level:2,houseCount:0,foodStock:20}))}}};
  let internal=[];let traffic;
  const economy=createLoopEconomy(world,{session:{player:game,bots:[]},railways:{get revision(){return rails.data.revision;},snapshot:()=>rails.data},
    trafficFactory:options=>{traffic=createRailTraffic(options);return{...traffic,step(trains,dt){internal=trains;return traffic.step(trains,dt);}};}});
  const initialNetwork=createDirectedRailNetwork(rails.data),route=initialNetwork.loops('city:0').find(loop=>loop.cityIds.length===3);
  assert.ok(economy.buyTrain('city:0',route.id,'teal').ok);
  return{rails,economy,game,initialNetwork,get internal(){return internal;},get traffic(){return traffic;}};
}
function until(f,condition,limit=250){for(let i=0;i<limit*30;i++){if(condition(f.economy.trains[0]))return f.economy.trains[0];f.economy.update(1/30);}assert.fail('Train did not reach expected state');}

test('new shortcuts are adopted only at home, without teleporting cars or changing their station assignments',()=>{
  const f=economyFixture();until(f,train=>train.simulationDistance>15);
  const travelling=f.economy.trains[0],oldRoute=f.internal[0].loop,oldOrigin=f.internal[0].origin;
  f.rails.add(0,2);f.rails.add(2,1);f.rails.add(1,0);
  const latest=createDirectedRailNetwork(f.rails.data),next=latest.optimizeRoute('city:0',travelling.serviceCityIds,{stationId:'station:0'});
  assert.ok(next.length<oldRoute.length);assert.deepEqual(next.cityIds,['city:0','city:2','city:1'],'the new shortest service reverses destination visit order');
  f.economy.update(.01);assert.equal(f.economy.trains[0].loopId,travelling.loopId);assert.equal(f.economy.trains[0].length,oldRoute.length);
  until(f,train=>train.laps===1);const home=f.economy.trains[0];assert.equal(home.length,oldRoute.length,'the incoming route survives the home dwell');
  until(f,train=>train.laps===1&&train.state==='moving');const departing=f.economy.trains[0];near(departing.length,next.length);
  assert.deepEqual(departing.cars.map(car=>car.cityId),travelling.cars.map(car=>car.cityId));
  departing.carPoses.forEach((pose,i)=>poseNear(pose,home.carPoses[i]));
  assert.ok(f.internal[0].previousRoute&&f.internal[0].trafficRoute,'traffic keeps an immutable old-tail prefix during handoff');
  let previous=departing;
  while(f.economy.trains[0].simulationDistance<12){
    f.economy.update(.01);const train=f.economy.trains[0];
    train.carPoses.forEach((pose,i)=>{
      assert.ok(Math.hypot(pose.x-previous.carPoses[i].x,pose.z-previous.carPoses[i].z)<=.051,'each car stays within its frame movement budget');
      const along=train.distance-train.cars[i].offset;
      if(along<0)poseNear(pose,f.initialNetwork.sample(oldRoute,oldOrigin+oldRoute.length+along));
    });previous=train;
  }
  assert.equal(f.internal[0].previousRoute,null,'old geometry is retired after the whole physical consist clears');
  until(f,train=>train.laps===2);
  assert.equal(f.game.food,8);const pickups=f.economy.drainEvents().filter(event=>event.type==='pickup');
  assert.deepEqual(pickups.map(event=>event.cityId),['city:1','city:2','city:2','city:1']);
  assert.deepEqual(pickups.map(event=>event.carIndex),[1,2,2,1]);
  assert.deepEqual(f.economy.snapshot().stats.withdrawn,{resources:0,food:4});
});

test('an interrupted purchased service waits at home without spending fares or dropping its unreachable city',()=>{
  const f=economyFixture();until(f,train=>train.simulationDistance>12);
  const removed=f.rails.data.connections.pop();f.rails.data.revision++;
  until(f,train=>train.state==='waiting-route');const waiting=f.economy.trains[0],gold=f.game.gold;
  assert.equal(waiting.laps,1);assert.equal(f.game.food,4);assert.deepEqual(waiting.serviceCityIds,['city:0','city:1','city:2']);
  f.economy.update(3);assert.equal(f.game.gold,gold);assert.deepEqual(f.economy.trains[0].carPoses,waiting.carPoses);
  f.rails.data.connections.push(removed);f.rails.data.revision++;
  until(f,train=>train.state==='moving');const resumed=f.economy.trains[0];
  resumed.carPoses.forEach((pose,i)=>poseNear(pose,waiting.carPoses[i]));assert.equal(f.game.gold,gold-2);
  until(f,train=>train.laps===2);assert.equal(f.game.food,8);
});

test('an unfunded train stays at its home position when a new shortcut becomes available',()=>{
  const f=economyFixture();until(f,train=>train.laps===1);const home=f.economy.trains[0];
  f.rails.add(0,2);f.rails.add(2,1);f.rails.add(1,0);f.game.gold=0;
  f.economy.drainEvents();f.economy.update(2);assert.equal(f.economy.trains.length,0);
  const destroyed=f.economy.drainEvents().find(event=>event.type==='train-destroyed');assert.ok(destroyed);
  destroyed.carPoses.forEach((pose,i)=>poseNear(pose,home.carPoses[i]));
});

test('a wrapped platform on a changed approach cannot collect while its wagon is still on the old tail',()=>{
  let version=0;
  const routes=[20,15].map((radius,i)=>({id:`circle:${i}`,radius,length:radius*Math.PI*2,cityIds:['home','farm'],
    stops:[{cityId:'home',stationId:'home-stop',distance:0},{cityId:'farm',stationId:'farm-stop',distance:i?radius*Math.PI*2-1:20}]}));
  const game={ownerId:'teal',logs:1000,food:0,gold:200,population:0,cities:[{id:'home',level:2}],
    spendLogs(n){this.logs-=n;return{ok:true};},addLogs(n){this.logs+=n;return{ok:true};},spendGold(n){this.gold-=n;return{ok:true};},creditGold(n){this.gold+=n;return{ok:true};},addFood(n){this.food+=n;return{ok:true};}};
  const economy=createLoopEconomy({gameplay:{farmVillages:{cities:[{id:'farm',ownerId:'gray',level:2,houseCount:0,foodStock:20}]}}},{
    session:{player:game,bots:[]},railways:{get revision(){return version;},snapshot:()=>({revision:version})},
    networkFactory:({revision})=>{const route=routes[revision];return{loops:()=>[route],optimizeRoute:()=>route,sample:(loop,d)=>{const angle=d/loop.radius;return{x:20-loop.radius+Math.cos(angle)*loop.radius,y:0,z:Math.sin(angle)*loop.radius,tangent:{x:-Math.sin(angle),y:0,z:Math.cos(angle)}};}};},
    trafficFactory:()=>({canSpawn:()=>true,canFit:()=>true,step:trains=>new Map(trains.map(train=>[train.id,{distance:train.distance+train.maxAdvance,speed:train.desiredSpeed,blocked:false}]))})});
  assert.ok(economy.buyTrain('home','circle:0','teal').ok);const f={economy};until(f,train=>train.laps===1);assert.equal(game.food,2);
  version=1;until(f,train=>train.laps===2);assert.equal(game.food,2,'the old incoming track never passed the new platform');
  assert.equal(game.gold,199,'the unserved transition fare is returned');
  until(f,train=>train.laps===3);assert.equal(game.food,4,'normal wrapped pickup resumes once the rear car follows the new circuit');
  assert.equal(economy.snapshot().stats.withdrawn.food,2);
});

test('a fleet sharing the same reroute also shares one immutable tail-transition traffic profile',()=>{
  const f=economyFixture(),chosen=f.economy.loops('city:0').find(route=>route.cityIds.length===3);
  assert.ok(f.economy.buyTrain('city:0',chosen.id,'teal').ok);
  for(let tick=0;tick<2000&&!f.economy.trains.every(train=>train.active&&train.simulationDistance>15);tick++)f.economy.update(1/30);
  assert.ok(f.economy.trains.every(train=>train.active));
  f.rails.add(0,2);f.rails.add(2,1);f.rails.add(1,0);
  const transitions=new Map();let waited=false;
  const clear=()=>{const [a,b]=f.economy.trains;for(const p of a.carPoses)for(const q of b.carPoses)assert.ok(Math.hypot(p.x-q.x,p.z-q.z)>1.8,'mixed route revisions keep every carriage apart');};
  for(let tick=0;tick<9000&&transitions.size<2;tick++){
    f.economy.update(1/30);clear();waited||=f.internal.some(train=>train.replanWaitingSince!=null);for(const train of f.internal)if(train.trafficRoute)transitions.set(train.id,train.trafficRoute);
  }
  assert.equal(transitions.size,2);assert.equal(...transitions.values(),'equivalent fleets reuse sampled geometry instead of multiplying crossing profiles');
  assert.ok(waited,'the new route waits for safe admission rather than adopting opposing crossing leases');
  assert.ok(f.economy.trains.every(train=>train.purchasedLoopId===chosen.id),'purchased service identity survives geometry changes');
  assert.equal(f.economy.loops('city:0').find(route=>route.id===f.economy.trains[0].loopId)?.trainCount,2);
  const laps=f.economy.trains.map(train=>train.laps);
  for(let tick=0;tick<6000&&!f.economy.trains.every((train,i)=>train.laps>laps[i]);tick++){f.economy.update(1/30);clear();}
  assert.ok(f.economy.trains.every((train,i)=>train.laps>laps[i]),'both trains keep completing trips after the old tails clear');
});
