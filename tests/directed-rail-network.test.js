import test from 'node:test';
import assert from 'node:assert/strict';
import {combineAlignments} from '../src/alignments.js';
import {createDirectedRailNetwork} from '../src/directed-rail-network.js';
import {createCircuitConsist} from '../src/train-consist.js';
import {createLoopEconomy} from '../src/loop-economy.js';

const arc=(cx,r,a,sweep)=>({type:'arc',center:{x:cx,z:0},radius:r,startAngle:a,sweep,
  start:{x:cx+Math.cos(a)*r,y:0,z:Math.sin(a)*r},end:{x:cx+Math.cos(a+sweep)*r,y:0,z:Math.sin(a+sweep)*r},length:Math.abs(sweep)*r,curvature:1/r});
function sharedHub(count=2,radiusStep=10){
  const upper=combineAlignments([arc(0,20,0,Math.PI)]),lower=combineAlignments([arc(0,20,Math.PI,Math.PI)]);
  const lines=[{id:'upper',alignment:upper},{id:'lower',alignment:lower}],stations=[{id:'home-stop',cityId:'home',lineId:'upper',distance:10},{id:'hub-stop',cityId:'hub',lineId:'upper',distance:0}];
  const connections=[{lineId:'upper',fromJunction:{lineId:'lower',distance:lower.length},toJunction:{lineId:'lower',distance:0}}];
  for(let i=0;i<count;i++){
    const radius=30+i*radiusStep,id=`spur-${i}`,alignment=combineAlignments([arc(20-radius,radius,0,Math.PI*2)]);
    lines.push({id,alignment});stations.push({id:`farm-${i}-stop`,cityId:`farm-${i}`,lineId:id,distance:radius*Math.PI});
    connections.push({lineId:id,fromJunction:{lineId:'upper',distance:0},toJunction:{lineId:'upper',distance:0}});
  }
  return{revision:1,lines,stations,connections};
}
function parallelRoutes(count=30,{sameCity=false}={}){
  const upper=combineAlignments([arc(0,20,0,Math.PI)]),lower=combineAlignments([arc(0,20,Math.PI,Math.PI)]);
  const lines=[{id:'return',alignment:lower}],stations=[{id:'home-stop',cityId:'home',lineId:'return',distance:10}],connections=[];
  for(let i=0;i<count;i++){
    const id=`branch-${String(i).padStart(3,'0')}`;lines.push({id,alignment:upper});
    stations.push({id:`stop-${i}`,cityId:sameCity?'farm':`farm-${i}`,lineId:id,distance:upper.length/2});
    connections.push({lineId:id,fromJunction:{lineId:'return',distance:lower.length},toJunction:{lineId:'return',distance:0}});
  }
  return{revision:1,lines,stations,connections};
}
function assertContinuous(network,route){
  assert.ok(route.length>0);assert.equal(route.cityIds[0],'home');
  for(const segment of route.segments){
    const a=network.sample(route,segment.offset-.0001),b=network.sample(route,segment.offset+.0001);
    assert.ok(Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<.001);
    assert.ok(a.tangent.x*b.tangent.x+a.tangent.z*b.tangent.z>.9999);
  }
}

test('a valid round trip can revisit a hub to reach stations outside its simple home cycle',()=>{
  const network=createDirectedRailNetwork(sharedHub(1)),routes=network.loops('home'),food=routes.find(route=>route.cityIds.includes('farm-0'));
  assert.ok(food,'home → hub → farm → hub → home is reachable without constructing another line');
  assert.deepEqual(food.cityIds,['home','hub','farm-0']);assert.equal(food.stops.filter(stop=>stop.cityId==='hub').length,1);
  assert.ok(Math.abs(food.length-Math.PI*100)<1e-6);assertContinuous(network,food);
  const consist=createCircuitConsist(food,'home');assert.equal(consist.cars.length,3);assert.equal(consist.stops.length,2);
  assert.deepEqual(network.reachableCities('home').sort(),['farm-0','home','hub']);
  assert.equal(network.loops('home'),routes,'unchanged topology reuses the cached bounded searches');
});

test('nearby spokes combine into a compact multi-stop tour with one car and pickup per town',()=>{
  const network=createDirectedRailNetwork(sharedHub(2)),routes=network.loops('home'),tour=routes.find(route=>route.cityIds.length===4);
  assert.ok(tour,'one train can serve both spokes through the shared hub');
  assert.deepEqual(new Set(tour.cityIds),new Set(['home','hub','farm-0','farm-1']));
  assert.equal(tour.stops.length,4);assert.equal(new Set(tour.stops.map(stop=>stop.cityId)).size,4);
  assert.ok(Math.abs(tour.length-Math.PI*180)<1e-6);assertContinuous(network,tour);
  assert.equal(createCircuitConsist(tour,'home').cars.length,4);
});

test('two to five separate circles meeting at home combine even beyond the old stretch cutoff',()=>{
  for(const radiusStep of[0,5])for(let count=2;count<=5;count++){
    const snapshot=sharedHub(count,radiusStep);
    snapshot.stations=snapshot.stations.filter(station=>station.cityId!=='hub');snapshot.stations[0].distance=0;
    const network=createDirectedRailNetwork(snapshot),routes=network.loops('home'),tour=routes.find(route=>route.cityIds.length===count+1);
    assert.ok(tour,`all ${count} destinations combine without building another railway`);
    const shortest=routes.filter(route=>route.cityIds.length===2);
    assert.equal(shortest.length,count,'individual shortest shuttles remain selectable');
    assert.ok(Math.abs(tour.length-shortest.reduce((sum,route)=>sum+route.length,0))<1e-6);
    assert.ok(tour.length>1.8*Math.max(...shortest.map(route=>route.length)),'this valid tour exceeds the removed heuristic cutoff');
    assert.equal(tour.stops.filter(stop=>stop.cityId==='home').length,1,'passing home during a tour does not create another transaction');
    assert.equal(createCircuitConsist(tour,'home').cars.length,count+1);assertContinuous(network,tour);
  }
});

test('destination coverage is independent of the old twenty-four-cycle cutoff and input order',()=>{
  const snapshot=parallelRoutes(36),network=createDirectedRailNetwork(snapshot),routes=network.loops('home');
  for(let i=0;i<36;i++)assert.ok(routes.some(route=>route.cityIds.includes(`farm-${i}`)),`farm-${i} has a physically valid return path`);
  assert.equal(routes.filter(route=>route.cityIds.length===2).length,36,'every individual shortest service remains available');
  assert.equal(routes.length,37,'only one bounded combined tour is added');
  assert.equal(Math.max(...routes.map(route=>route.cityIds.length)),12,'the combined tour has a bounded number of cities');
  assert.equal(network.reachableCities('home').length,37);
  const reverse=createDirectedRailNetwork({...snapshot,lines:[...snapshot.lines].reverse(),stations:[...snapshot.stations].reverse(),connections:[...snapshot.connections].reverse()});
  assert.deepEqual(reverse.reachableCities('home').sort(),network.reachableCities('home').sort());
});

test('a long shared circuit is one itinerary per home, with every station retained',()=>{
  const snapshot=sharedHub(0),count=144,length=snapshot.lines[0].alignment.length;
  snapshot.stations=Array.from({length:count},(_,i)=>({id:`stop-${i}`,cityId:`city-${i}`,lineId:i<count/2?'upper':'lower',distance:((i%(count/2))+.5)*length/(count/2)}));
  const network=createDirectedRailNetwork(snapshot);
  for(let i=0;i<count;i++){
    const routes=network.loops(`city-${i}`);
    assert.equal(routes.length,1,'do not duplicate the same full circuit once per destination');
    assert.equal(routes[0].cityIds.length,count);assert.equal(routes[0].cityIds[0],`city-${i}`);
    assert.equal(routes[0].stops.length,count);assert.equal(network.loops(`city-${i}`),routes);
  }
  const large=network.optimizeRoute('city-0',snapshot.stations.map(station=>station.cityId));
  assert.equal(large.cityIds.length,count,'the bounded large-service fallback keeps every purchased destination');
  assert.ok(Math.abs(large.length-length*2)<1e-6,'the fallback follows the same shortest complete ring');
});

test('one-way spurs and displaced joins never become purchasable round trips',()=>{
  const snapshot=sharedHub(1);snapshot.connections[1].toJunction={lineId:'upper',distance:12};
  const network=createDirectedRailNetwork(snapshot);
  assert.ok(network.loops('home').every(route=>!route.cityIds.includes('farm-0')));
  assert.equal(network.routeThrough('home',{lineId:'spur-0',distance:30}),null);
  assert.equal(network.routeThrough('missing',{lineId:'upper',distance:20}),null);
  assert.equal(network.routeThrough('home',{lineId:'upper',distance:Infinity}),null);
});

test('a closed track around only the home city is routing geometry, not a purchasable service',()=>{
  const snapshot=sharedHub(0);snapshot.stations=snapshot.stations.filter(station=>station.cityId==='home');
  const network=createDirectedRailNetwork(snapshot);
  assert.deepEqual(network.loops('home'),[]);
  assert.equal(network.routeThrough('home',{lineId:'lower',distance:20}),null);
  assert.deepEqual(network.loops('home'),[],'selecting home-only geometry does not register a meaningless train route');
});

test('a clicked parallel track lazily registers its actual route without expanding all duplicates',()=>{
  const network=createDirectedRailNetwork(parallelRoutes(36,{sameCity:true})),listed=network.loops('home');
  assert.equal(listed.length,1,'one shortest itinerary is enough until a particular corridor is selected');
  const lineId=Array.from({length:36},(_,i)=>`branch-${String(i).padStart(3,'0')}`).find(id=>!listed[0].segments.some(segment=>segment.lineId===id));
  const chosen=network.routeThrough('home',{lineId,distance:20});assert.ok(chosen);
  assert.ok(chosen.segments.some(segment=>segment.lineId===lineId));assert.ok(network.loops('home').some(route=>route.id===chosen.id));
  assert.equal(listed.length,2);assert.equal(network.routeThrough('home',{lineId,distance:21}),chosen,'nearby cursor positions reuse the split-arc cache');
  assert.equal(listed.length,2);assertContinuous(network,chosen);
});

test('a shared-hub tour loads each destination once and pays only its unique-city fares',()=>{
  const snapshot=sharedHub(2),network=createDirectedRailNetwork(snapshot),route=network.loops('home').find(loop=>loop.cityIds.length===4);
  const game={ownerId:'teal',logs:200,food:0,gold:50,population:0,cities:[{id:'home',level:2}],
    spendLogs(n){if(this.logs<n)return{ok:false};this.logs-=n;return{ok:true};},addLogs(n){this.logs+=n;return{ok:true};},
    spendGold(n){if(this.gold<n)return{ok:false};this.gold-=n;return{ok:true};},creditGold(n){this.gold+=n;return{ok:true};},addFood(n){this.food+=n;return{ok:true};}};
  const world={gameplay:{economy:'loops',farmVillages:{ownerId:'gray',cities:['hub','farm-0','farm-1'].map(id=>({id,ownerId:'gray',level:2,houseCount:0,foodStock:1}))}}};
  const economy=createLoopEconomy(world,{session:{player:game,bots:[]},railways:{revision:1,snapshot:()=>snapshot},
    trafficFactory:()=>({canSpawn:()=>true,step:trains=>new Map(trains.map(train=>[train.id,{distance:train.distance+train.maxAdvance,speed:train.desiredSpeed,blocked:false}]))})});
  assert.ok(economy.buyTrain('home',route.id,'teal').ok);
  for(let step=0;step<6000&&economy.trains[0].laps<1;step++)economy.update(1/30);
  assert.equal(economy.trains[0].laps,1);assert.equal(game.food,6);assert.equal(game.gold,47);
  const events=economy.drainEvents().filter(event=>event.type==='pickup');assert.equal(events.length,3);
  assert.equal(new Set(events.map(event=>event.cityId)).size,3);assert.deepEqual(economy.snapshot().stats.withdrawn,{resources:0,food:3});
});
