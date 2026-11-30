import test from 'node:test';
import assert from 'node:assert/strict';
import {createMilitarySimulation,MILITARY_RULES} from '../src/military-simulation.js';
import {createRailCollisionWorld} from '../src/rail-collision.js';
import {surfaceChartCoordinates,surfaceOffset,surfaceDistance} from '../src/world-surface.js';

const flat=()=>({type:'ground',height:0});
function fixture(kind='tank',{placements=[],range=40,surface,origin={x:0,z:0},railCollisions,targetKind='tank'}={}){
  const world={seed:'projectile-cover',...(surface?{surface}:{}),players:[]};
  const at=(x,z)=>surfaceOffset(world,origin.x,origin.z,x,z);
  const cities=[{id:'a',ownerId:'a',...at(-100,0),level:5,radius:4},{id:'b',ownerId:'b',...at(100,0),level:5,radius:4}];
  const wallet=()=>({logs:10000,food:100,spendResources(){return{ok:true};},spendFood(){return{ok:true};}});
  let current=placements;
  const sim=createMilitarySimulation(world,{getCities:()=>cities,getPlacements:()=>current,getAccount:wallet,surfaceAt:flat,railCollisions});
  const shooter=sim.buy('a',kind).unit,target=sim.buy('b',targetKind).unit;
  assert.ok(shooter&&target);
  Object.assign(shooter,at(0,0),{y:kind==='helicopter'?5:0,heading:0,aimYaw:0,nextShotAt:0,nextTargetAt:0});
  Object.assign(target,at(0,range),{y:targetKind==='helicopter'?5:0,nextShotAt:Infinity});
  sim.drainEvents();
  return{sim,shooter,target,world,at,setPlacements(value){current=value;}};
}
function firstShot(f){
  for(let i=0;i<100;i++){
    f.sim.update(.05);const shot=f.sim.drainEvents().find(e=>e.type==='shot'&&e.unitId===f.shooter.id);
    if(shot){f.shooter.nextShotAt=Infinity;return shot;}
  }
  assert.fail('weapon never fired');
}
function finish(f,shot){
  for(let i=0;i<150;i++){
    f.sim.update(.05);const impact=f.sim.drainEvents().find(e=>e.type==='impact'&&e.projectileId===shot.projectileId);
    if(impact)return impact;
  }
  assert.fail('projectile never resolved');
}

for(const kind of ['soldier','tank'])test(`automatic ${kind} fire stops on a house instead of damaging a target behind it`,()=>{
  const f=fixture(kind,{placements:[{kind:'house',id:'cover',x:0,y:0,z:12,rotation:.4,scale:2}]});
  try{
    const shot=firstShot(f),impact=finish(f,shot);
    assert.ok(impact.position.z<12);assert.ok(impact.flightProgress<.5);
    assert.equal(f.target.hp,MILITARY_RULES.tank.health);assert.equal(impact.hit,false);
  }finally{f.sim.dispose();}
});

test('artillery clears a low house but impacts a tall building along its actual arc',()=>{
  for(const height of [1,14]){
    const f=fixture('artillery',{placements:[{kind:'house',buildingType:'cover',x:0,y:0,z:20,width:8,depth:2,height}]});
    try{
      const shot=firstShot(f),impact=finish(f,shot);
      assert.equal(shot.blocked,height===14);
      if(height===14){assert.ok(impact.position.z<=19.01);assert.equal(f.target.hp,MILITARY_RULES.tank.health);}
      else{assert.ok(impact.position.z>35);assert.ok(f.target.hp<MILITARY_RULES.tank.health);}
    }finally{f.sim.dispose();}
  }
});

test('a building erected during flight intercepts the projectile before its old planned endpoint',()=>{
  const f=fixture('tank',{range:70});
  try{
    const shot=firstShot(f);assert.equal(shot.blocked,false);
    f.setPlacements([{kind:'house',id:'new-cover',x:0,y:0,z:25,rotation:0,scale:2}]);
    const impact=finish(f,shot);
    assert.ok(impact.position.z<25);assert.ok(impact.flightProgress<.5);
    assert.equal(f.target.hp,MILITARY_RULES.tank.health);
  }finally{f.sim.dispose();}
});

test('a moving train intercepts an already launched shell without invalidating static scenery',()=>{
  let cars=[];
  const railCollisions=createRailCollisionWorld({},{getLines:()=>[],getTrains:()=>cars});
  const f=fixture('tank',{range:70,railCollisions});
  try{
    const shot=firstShot(f);assert.equal(shot.blocked,false);
    cars=[{active:true,carPoses:[{x:0,y:0,z:25,angle:Math.PI/2}]}];
    const impact=finish(f,shot);
    assert.ok(impact.position.z<25);assert.ok(impact.flightProgress<.5);
    assert.equal(f.target.hp,MILITARY_RULES.tank.health);
  }finally{f.sim.dispose();railCollisions.dispose();}
});

test('a solid wall shields an enemy from splash immediately behind the impact',()=>{
  const f=fixture('tank',{range:11.3,placements:[{kind:'house',buildingType:'wall',x:0,y:0,z:10,width:10,depth:.3,height:3}]});
  try{
    const shot=firstShot(f),impact=finish(f,shot);
    assert.ok(impact.position.z>9.7&&impact.position.z<10);
    assert.ok(Math.hypot(impact.position.x-f.target.x,impact.position.z-f.target.z)<MILITARY_RULES.tank.splash);
    assert.equal(f.target.hp,MILITARY_RULES.tank.health,'splash cannot pass through the same wall that stopped the shell');
  }finally{f.sim.dispose();}
});

test('friendly bodies block direct fire without receiving friendly damage',()=>{
  const f=fixture('soldier',{range:30});
  try{
    const ally=f.sim.buy('a','tank').unit;Object.assign(ally,{x:0,y:0,z:10,nextShotAt:Infinity});
    const shot=firstShot(f),impact=finish(f,shot);
    assert.ok(impact.position.z<10);assert.equal(ally.hp,MILITARY_RULES.tank.health);assert.equal(f.target.hp,MILITARY_RULES.tank.health);
  }finally{f.sim.dispose();}
});

test('height-aware projectiles can pass above roofs without invisible vertical walls',()=>{
  const f=fixture('helicopter',{targetKind:'helicopter',placements:[{kind:'house',id:'low',x:0,y:0,z:15,scale:2,rotation:0}]});
  try{
    const shot=firstShot(f),impact=finish(f,shot);
    assert.equal(shot.blocked,false);assert.ok(impact.position.z>35);assert.ok(f.target.hp<MILITARY_RULES.helicopter.health);
  }finally{f.sim.dispose();}
});

test('house collision remains physical across the globe seam at high latitude',()=>{
  const surface={type:'sphere',radius:1600,complete:true,origin:{longitude:0,latitude:0},projection:{type:'equirectangular',radius:1600,centralLongitude:0,centralLatitude:0}};
  const world={surface},origin=surfaceChartCoordinates(world,179.999,75),cover=surfaceOffset(world,origin.x,origin.z,0,12);
  const f=fixture('tank',{surface,origin,placements:[{kind:'house',id:'cover',...cover,y:0,scale:2,rotation:0,rotationSpace:'surface'}]});
  try{
    const shot=firstShot(f),impact=finish(f,shot);
    assert.ok(surfaceDistance(world,origin,impact.position)<12);assert.ok(impact.flightProgress<.5);assert.equal(f.target.hp,MILITARY_RULES.tank.health);
  }finally{f.sim.dispose();}
});
