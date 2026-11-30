import test from 'node:test';
import assert from 'node:assert/strict';
import {createMilitarySimulation} from '../src/military-simulation.js';
import {createMilitaryNavigation} from '../src/military-navigation.js';
import {surfaceOffset} from '../src/world-surface.js';

const ground=()=>({type:'ground',height:0});
function fixture({placements=[],surface,training=true}={}){
  const players=[{id:'a',teamId:'green',spawn:{x:-25,z:-25}},{id:'ally',teamId:'green',spawn:{x:25,z:-25}},{id:'enemy',teamId:'red',spawn:{x:25,z:25}}];
  const world={seed:'tank-crush',surface,players,gameplay:{match:{localPlayerId:'a',players},...(training?{training:{units:[{id:'tank',ownerId:'a',kind:'tank',x:0,z:0,heading:0},{id:'enemy-infantry',ownerId:'enemy',kind:'soldier',x:0,z:7},{id:'allied-infantry',ownerId:'ally',kind:'soldier',x:0,z:11}]}}:{})}};
  let scenery=placements;
  const sim=createMilitarySimulation(world,{surfaceAt:ground,getPlacements:()=>scenery,getCities:()=>players.map((p,i)=>({id:p.id,ownerId:p.id,x:-25+i*25,z:-25,radius:3,level:5})),getAccount:()=>({logs:500,food:100,spendResources:()=>({ok:true}),spendFood:()=>({ok:true})})});
  const tank=training?sim.units.find(u=>u.id==='tank'):sim.buy('a','tank').unit;tank.x=tank.z=tank.heading=0;tank.y=0;sim.possess('a',tank.id);sim.drainEvents();
  return{world,sim,tank,setPlacements(value){scenery=value;}};
}
function tick(f,seconds,input={forward:1}){for(let t=0;t<seconds-1e-8;t+=.05){for(const unit of f.sim.units)unit.nextShotAt=999;f.sim.setDirectControl('a',{aimYaw:0,...input});f.sim.update(.05);}}
const tree=(id,x,z,kind='tree')=>({id,kind,x,y:0,z,scale:1});

test('tank drive crushes tree trunks and enemy infantry, preserving allied infantry',()=>{
  const f=fixture({placements:[tree('tree',0,3),tree('cactus',0,5,'cactus'),tree('beside',1.6,4)]}),enemy=f.sim.units.find(u=>u.id==='enemy-infantry'),friend=f.sim.units.find(u=>u.id==='allied-infantry');
  tick(f,5);const events=f.sim.drainEvents(),crushed=events.filter(e=>e.type==='scenery-crushed');
  assert.deepEqual(crushed.map(e=>e.itemId).sort(),['cactus','tree']);assert.ok(crushed.every(e=>Math.abs(e.heading)<.001));
  assert.equal(enemy.hp,0);assert.ok(events.some(e=>e.type==='destroyed'&&e.unitId===enemy.id&&e.cause==='run-over'));assert.equal(friend.hp,friend.maxHp);
  assert.ok(f.tank.z>7&&f.tank.z<10,'allied infantry still blocks the tank instead of being crushed');f.sim.dispose();
});

test('reverse tread motion sweeps trees once, falling in the actual travel direction',()=>{
  const f=fixture({placements:[tree('reverse',0,-4)]});tick(f,4,{forward:-1});const events=f.sim.drainEvents().filter(e=>e.type==='scenery-crushed');
  assert.equal(events.length,1);assert.ok(Math.abs(Math.abs(events[0].heading)-Math.PI)<.001);assert.ok(f.tank.z<-5);f.sim.dispose();
});

test('removed and regrown trees can be crushed again without duplicate pending events',()=>{
  const item=tree('regrowth',0,3),f=fixture({placements:[item]});tick(f,2);assert.equal(f.sim.drainEvents().filter(e=>e.type==='scenery-crushed').length,1);
  tick(f,.3);assert.equal(f.sim.drainEvents().filter(e=>e.type==='scenery-crushed').length,0);
  f.setPlacements([]);tick(f,.05,{forward:0});f.setPlacements([item]);f.tank.x=f.tank.z=f.tank.heading=f.tank.driveSpeed=f.tank.speed=0;tick(f,2);
  assert.equal(f.sim.drainEvents().filter(e=>e.type==='scenery-crushed').length,1);f.sim.dispose();
});

test('tank path profile crosses forests but retains buildings, rocks, water and ordinary infantry paths',()=>{
  const treeWall=Array.from({length:9},(_,i)=>tree(`tree${i}`,(i-4)*.5,3)),nav=createMilitaryNavigation({},{surfaceAt:ground,getPlacements:()=>treeWall});
  assert.equal(nav.segment({x:0,z:0},{x:0,z:7},1.35,false),false);assert.equal(nav.segment({x:0,z:0},{x:0,z:7},1.35,false,true),true);
  const route=nav.path({x:0,z:0},{x:0,z:7},1.35,false,{crushTrees:true});assert.equal(route.length,1);assert.equal(route[0].x,0);nav.dispose();
  for(const item of [{kind:'house',buildingType:'wall',x:0,y:0,z:3,width:10,depth:1,height:3},{kind:'rock',x:0,y:0,z:3,scale:2}]){
    const blocked=createMilitaryNavigation({},{surfaceAt:ground,getPlacements:()=>[item]});assert.equal(blocked.segment({x:0,z:0},{x:0,z:7},1.35,false,true),false);blocked.dispose();
  }
  const wet=createMilitaryNavigation({},{surfaceAt:(x,z)=>({type:z>2&&z<4?'water':'ground',height:0})});assert.equal(wet.segment({x:0,z:0},{x:0,z:7},1.35,false,true),false);wet.dispose();
});

test('RTS tank orders use the same forest clearing as direct control',()=>{
  const f=fixture({training:false,placements:[tree('route-tree',0,4)]});f.sim.release('a');assert.equal(f.sim.command('a',[f.tank.id],{type:'move',x:0,z:12}).ok,true);
  tick(f,6,{});assert.ok(f.tank.z>11.5);assert.ok(Math.abs(f.tank.x)<.01);assert.equal(f.sim.drainEvents().filter(e=>e.type==='scenery-crushed').length,1);f.sim.dispose();
});

test('a tank cannot clear scenery through a blocking building or another vehicle',()=>{
  for(const vehicle of [false,true]){
    const f=fixture({placements:[tree('behind',0,6),...vehicle?[]:[{kind:'house',buildingType:'wall',x:0,y:0,z:3,width:10,depth:1,height:3}]]});
    if(vehicle){const other=f.sim.buy('enemy','tank').unit;other.x=0;other.z=3;other.y=0;}
    tick(f,4);assert.ok(f.tank.z<2);assert.equal(f.sim.drainEvents().filter(e=>e.type==='scenery-crushed').length,0);f.sim.dispose();
  }
});

test('tank sweep follows physical globe coordinates across the longitude seam',()=>{
  const surface={type:'sphere',radius:200,complete:true,origin:{longitude:0,latitude:0},projection:{type:'equirectangular',radius:200,centralLongitude:0,centralLatitude:0}},f=fixture({surface});
  f.tank.x=Math.PI*200-1;f.tank.z=0;f.tank.heading=Math.PI/2;const point=surfaceOffset(f.world,f.tank.x,f.tank.z,4,0);f.setPlacements([tree('seam',point.x,point.z)]);
  tick(f,2.5,{forward:1,aimYaw:Math.PI/2});assert.equal(f.sim.drainEvents().filter(e=>e.type==='scenery-crushed').length,1);assert.ok(f.tank.x<0);f.sim.dispose();
});

test('running over an enemy infantry is decisive inside its spawn shield',()=>{
  const f=fixture(),enemy=f.sim.units.find(u=>u.id==='enemy-infantry');for(const unit of f.sim.units)if(unit.ownerId==='ally'){unit.x=100;unit.z=100;}f.tank.x=enemy.x=25;f.tank.z=-30;enemy.z=-25;tick(f,3);
  assert.equal(enemy.hp,0);const damage=f.sim.drainEvents().find(e=>e.type==='damage'&&e.unitId===enemy.id);assert.equal(damage.cause,'run-over');assert.equal(damage.amount,enemy.maxHp);f.sim.dispose();
});
