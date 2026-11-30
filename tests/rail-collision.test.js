import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3} from 'three';
import {createRailCollisionWorld} from '../src/rail-collision.js';
import {createMilitaryNavigation} from '../src/military-navigation.js';
import {createMilitarySimulation} from '../src/military-simulation.js';
import {walkingRayDistance,walkingPlacementShapes,walkingContact} from '../src/walking-collision.js';

const dry=()=>({type:'ground',height:0});
const line={id:'track',points:[{x:0,y:.42,z:-20},{x:0,y:.42,z:20}]};
const train=(x=0,z=0,active=true)=>({id:'train',x,y:.42,z,angle:0,active,carPoses:[{x,y:.42,z,angle:0},{x,y:.42,z:z-2.6,angle:0}]});
function fixture(){let lines=[line],trains=[train()];const world={},rails=createRailCollisionWorld(world,{getLines:()=>lines,getTrains:()=>trains});
  return{world,rails,setTrains(value){trains=value;rails.refresh();},setLines(value){lines=value;rails.refresh();}};}

test('rail collision index gives active carriages solid height-aware bodies and skips queued trains',()=>{
  const {rails,setTrains}=fixture();
  assert.ok(rails.contact({x:0,z:0},.42,.24,.7));
  assert.ok(rails.contact({x:0,z:-2.6},.42,.24,.7));
  assert.equal(rails.contact({x:0,z:0},3,.24,.7),null);
  assert.equal(rails.segmentClear({x:-3,y:.42,z:0},{x:3,y:.42,z:0},.24),false);
  setTrains([train(0,0,false)]);assert.equal(rails.contact({x:0,z:0},.42,.24,.7),null);
  rails.dispose();
});

test('rail decks support ground units over water and catch low bullets without becoming a fence',()=>{
  const {world,rails,setTrains}=fixture();setTrains([]);
  const navigation=createMilitaryNavigation(world,{surfaceAt:dry,railCollisions:rails});
  for(let x=-2;x<2;x+=.1)assert.ok(navigation.segment({x,z:0},{x:x+.1,z:0},.24),`step across ballast at ${x}`);
  assert.equal(navigation.terrain(0,0).height,.42);
  const bridge=createMilitaryNavigation(world,{surfaceAt:()=>({type:'water',height:-.1}),railCollisions:rails});
  assert.ok(bridge.segment({x:0,y:.42,z:-10},{x:0,z:10},.24));
  assert.equal(bridge.clear({x:3,z:0},.24),false);
  const bodies=rails.queryBodies({x:0,z:0},4),origin=new Vector3(-3,.1,0),direction=new Vector3(1,0,0);
  assert.ok(walkingRayDistance(bodies,origin,direction,6,{includeSupports:true})<3);
  assert.equal(walkingRayDistance(bodies,origin,direction,6),6,'camera still treats the low track as a supporting slab');
  navigation.dispose();bridge.dispose();rails.dispose();
});

test('a passing train blocks execution without poisoning paths or rebuilding static scenery',()=>{
  const {world,rails,setTrains}=fixture(),placements=[],navigation=createMilitaryNavigation(world,{surfaceAt:dry,getPlacements:()=>placements,railCollisions:rails});
  const from={x:-4,z:0},to={x:4,z:0};
  assert.deepEqual(navigation.path(from,to,.24),[to],'static route crosses a currently occupied track');
  assert.equal(navigation.segment(from,to,.24),false,'execution waits for a train');
  const rebuilds=navigation.stats.colliderRebuilds,railRebuilds=rails.stats.railRebuilds;
  setTrains([train(0,8)]);navigation.refresh();
  assert.equal(navigation.segment(from,to,.24),true);assert.equal(navigation.stats.colliderRebuilds,rebuilds);
  assert.equal(rails.stats.railRebuilds,railRebuilds);rails.refresh();assert.equal(rails.stats.trainRebuilds,2);
  navigation.dispose();rails.dispose();
});

test('controlled infantry stand on rails and cannot run through a train',()=>{
  const player={id:'teal',teamId:'teal',spawn:{x:-25,z:-25,heading:0}},world={seed:'rail-contact',players:[player],gameplay:{match:{localPlayerId:'teal',players:[player]},training:{units:[{id:'soldier',ownerId:'teal',kind:'soldier',x:0,z:-8,heading:0}]}}};
  let trains=[train()];const rails=createRailCollisionWorld(world,{getLines:()=>[line],getTrains:()=>trains});
  const sim=createMilitarySimulation(world,{surfaceAt:dry,railCollisions:rails});sim.possess('teal','soldier');const unit=sim.units.find(u=>u.id==='soldier');
  for(let i=0;i<80;i++){sim.setDirectControl('teal',{forward:1,aimYaw:0,aimPitch:0});sim.update(.05);}
  assert.ok(unit.z<-3.9&&unit.z>-5);assert.equal(unit.y,.42);
  trains=[];for(let i=0;i<40;i++){sim.setDirectControl('teal',{forward:1,aimYaw:0,aimPitch:0});sim.update(.05);}
  assert.ok(unit.z>0);sim.dispose();rails.dispose();
});

test('a passing carriage displaces a stationary unit to a clear flank',()=>{
  const player={id:'teal',teamId:'teal',spawn:{x:-25,z:-25,heading:0}},world={seed:'rail-yield',players:[player],gameplay:{match:{localPlayerId:'teal',players:[player]},training:{units:[{id:'soldier',ownerId:'teal',kind:'soldier',x:0,z:0,heading:0}]}}};
  let trains=[];const rails=createRailCollisionWorld(world,{getLines:()=>[line],getTrains:()=>trains});
  const sim=createMilitarySimulation(world,{surfaceAt:dry,railCollisions:rails});const unit=sim.units.find(u=>u.id==='soldier');
  trains=[train()];sim.update(.05);
  assert.ok(Math.abs(unit.x)>.8);assert.equal(rails.contact(unit,unit.y,unit.radius,.65),null);
  sim.dispose();rails.dispose();
});

test('ground units pass beneath an elevated railway without snapping to its deck',()=>{
  const world={},lines=[{points:[{x:0,y:8,z:-20},{x:0,y:8,z:20}]}],rails=createRailCollisionWorld(world,{getLines:()=>lines});
  const navigation=createMilitaryNavigation(world,{surfaceAt:dry,railCollisions:rails});
  assert.equal(navigation.terrain(0,0).height,0);
  assert.ok(navigation.segment({x:-3,y:0,z:0},{x:3,z:0},.24));
  assert.equal(navigation.terrain(0,0,8).height,8,'a unit already on the deck retains that support');
  navigation.dispose();rails.dispose();
});

test('a carriage uses its clear end when buildings block both flanks',()=>{
  const player={id:'teal',teamId:'teal',spawn:{x:-25,z:-25,heading:0}},world={seed:'rail-end-yield',players:[player],gameplay:{match:{localPlayerId:'teal',players:[player]},training:{units:[{id:'soldier',ownerId:'teal',kind:'soldier',x:0,z:0,heading:0}]}}};
  let trains=[];const rails=createRailCollisionWorld(world,{getLines:()=>[line],getTrains:()=>trains}),placements=[-1.8,1.8].map(x=>({kind:'house',x,z:0}));
  const sim=createMilitarySimulation(world,{surfaceAt:dry,getPlacements:()=>placements,railCollisions:rails});const unit=sim.units.find(u=>u.id==='soldier');
  trains=[train()];sim.update(.05);
  assert.ok(Math.abs(unit.z)>1.4);assert.equal(rails.contact(unit,unit.y,unit.radius,.65),null);
  sim.dispose();rails.dispose();
});

test('units below a bridge do not collide with ground units standing on its deck',()=>{
  const player={id:'teal',teamId:'teal',spawn:{x:-25,z:-25,heading:0}},world={seed:'bridge-units',players:[player],gameplay:{match:{localPlayerId:'teal',players:[player]},training:{units:[
    {id:'under',ownerId:'teal',kind:'soldier',x:-4,z:0,heading:Math.PI/2},{id:'over',ownerId:'teal',kind:'tank',x:0,z:0,heading:0},
  ]}}};
  const lines=[{points:[{x:0,y:8,z:-20},{x:0,y:8,z:20}]}],rails=createRailCollisionWorld(world,{getLines:()=>lines});
  const sim=createMilitarySimulation(world,{surfaceAt:dry,railCollisions:rails}),under=sim.units.find(u=>u.id==='under'),over=sim.units.find(u=>u.id==='over');over.y=8;
  sim.possess('teal','under');
  for(let i=0;i<45;i++){sim.setDirectControl('teal',{forward:1,aimYaw:Math.PI/2});sim.update(.05);}
  assert.ok(under.x>2,`unit below bridge passes the upper tank: x=${under.x}`);assert.equal(under.y,0);assert.equal(over.y,8);
  sim.dispose();rails.dispose();
});

test('a carriage cannot push a landed helicopter through buildings on either flank',()=>{
  const player={id:'teal',teamId:'teal',spawn:{x:-25,z:-25,heading:0}},world={seed:'aircraft-train-yield',players:[player],gameplay:{match:{localPlayerId:'teal',players:[player]},training:{units:[{id:'aircraft',ownerId:'teal',kind:'helicopter',x:0,z:0,heading:0}]}}};
  let trains=[];const lines=[line],rails=createRailCollisionWorld(world,{getLines:()=>lines,getTrains:()=>trains}),placements=[-2.1,2.1].map(x=>({kind:'house',x,z:0}));
  const sim=createMilitarySimulation(world,{surfaceAt:dry,getPlacements:()=>placements,railCollisions:rails}),unit=sim.units.find(u=>u.id==='aircraft');unit.y=unit.flightHeight=.42;
  const carriage=train();carriage.carPoses.length=1;trains=[carriage];sim.update(.05);
  assert.ok(Math.abs(unit.z)>2,`aircraft escapes past the carriage end: ${unit.x}, ${unit.z}`);
  assert.equal(walkingContact(world,placements.flatMap(item=>walkingPlacementShapes(world,item)),unit,unit.y,unit.radius,1.1),null);
  assert.equal(rails.contact(unit,unit.y,unit.radius,1.1),null);sim.dispose();rails.dispose();
});

test('aircraft deck contacts preserve passage underneath and support landing from above',()=>{
  const world={},lines=[{points:[{x:0,y:8,z:-20},{x:0,y:8,z:20}]}],rails=createRailCollisionWorld(world,{getLines:()=>lines});
  assert.equal(rails.deckContact({x:0,z:0},5,.9,1.1),null,'enough clearance beneath the bridge');
  assert.ok(rails.deckContact({x:0,z:0},7.3,.9,1.1),'airframe intersects the bridge slab');
  assert.equal(rails.deckContact({x:0,z:0},8,.9,1.1),null,'skids resting on top are clear');
  assert.equal(rails.contact({x:0,z:0},7.3,.9,1.1),null,'ground navigation still treats the deck as support');rails.dispose();
});

for(const [direction,initial,expected]of [[-1,10,8],[1,5,6.48]])test(`helicopter ${direction<0?'descent':'ascent'} stops at the bridge ${direction<0?'top':'underside'}`,()=>{
  const player={id:'teal',teamId:'teal',spawn:{x:-25,z:-25,heading:0}},world={seed:'aircraft-deck',players:[player],gameplay:{match:{localPlayerId:'teal',players:[player]},training:{units:[{id:'aircraft',ownerId:'teal',kind:'helicopter',x:0,z:0,heading:0}]}}};
  const lines=[{points:[{x:0,y:8,z:-20},{x:0,y:8,z:20}]}],rails=createRailCollisionWorld(world,{getLines:()=>lines}),sim=createMilitarySimulation(world,{surfaceAt:dry,railCollisions:rails});
  sim.possess('teal','aircraft');const unit=sim.units.find(u=>u.id==='aircraft');unit.y=unit.flightHeight=initial;
  for(let i=0;i<60;i++){sim.setDirectControl('teal',{vertical:direction});sim.update(.05);}
  assert.ok(Math.abs(unit.y-expected)<.01,`expected ${expected}, actual ${unit.y}`);assert.equal(rails.deckContact(unit,unit.y,unit.radius,1.1),null);
  sim.dispose();rails.dispose();
});
