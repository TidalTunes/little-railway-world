import test from 'node:test';
import assert from 'node:assert/strict';
import {createMilitarySimulation,MILITARY_RULES} from '../src/military-simulation.js';
import {getMilitaryForward} from '../src/military-kinematics.js';

function fixture(units=[],{placements=[],surfaceAt=()=>({type:'ground',height:0}),surface}={}){
  const player={id:'teal',teamId:'teal',spawn:{x:-30,z:-30,heading:0}},world={seed:'training-test',surface,players:[player,{id:'coral',teamId:'coral'}],gameplay:{match:{localPlayerId:'teal',players:[player]},training:{units,respawnSeconds:3}}};
  let walletReads=0;const sim=createMilitarySimulation(world,{surfaceAt,getPlacements:()=>typeof placements==='function'?placements():placements,getAccount:()=>{walletReads++;throw Error('Training fixtures must be free');},botOwners:['coral']});
  return{sim,get walletReads(){return walletReads;}};
}
function tick(sim,seconds,input){for(let t=0;t<seconds-1e-8;t+=.05){input?.();sim.update(.05);}}
const at=(kind,id=kind,ownerId='teal',point={x:0,z:0})=>({id,ownerId,kind,...point,heading:0,target:ownerId==='coral'});
function aim(sim,point,{fire=false}={}){sim.setDirectControl('teal',{aimYaw:Math.atan2(point.x,point.z),aimAt:point,fire});}

test('training fixtures spawn for free, remain stationary and never clear the range autonomously',()=>{
  const f=fixture([at('tank'),at('artillery','artillery','teal',{x:-4,z:0}),at('helicopter','helicopter','teal',{x:4,z:0}),at('soldier','target','coral',{x:0,z:8})]);
  assert.equal(f.sim.units.length,5);assert.equal(f.walletReads,0);const initial=f.sim.units.map(u=>[u.id,u.x,u.y,u.z,u.hp]);
  tick(f.sim,10);assert.equal(f.sim.stats.shots,0);assert.deepEqual(f.sim.units.map(u=>[u.id,u.x,u.y,u.z,u.hp]),initial);
  assert.equal(f.sim.units.find(u=>u.id==='target').trainingTarget,true);
  assert.equal(f.sim.possess('teal','tank').ok,true);assert.equal(f.sim.controlledUnit('teal').kind,'tank');
  assert.equal(f.sim.possess('teal','target').ok,false);f.sim.dispose();
});

test('destroyed hostile and friendly fixtures respawn after three seconds at full health',()=>{
  const f=fixture([at('tank'),at('soldier','target','coral',{x:0,z:8})]);
  const tank=f.sim.units.find(u=>u.id==='tank'),target=f.sim.units.find(u=>u.id==='target');tank.hp=target.hp=0;f.sim.update(.05);
  tick(f.sim,2.8);assert.equal(f.sim.units.length,1);tick(f.sim,.5);assert.equal(f.sim.units.length,3);
  const rebuilt=f.sim.units.find(u=>u.id==='tank'),replacement=f.sim.units.find(u=>u.id==='target');assert.notEqual(rebuilt,tank);assert.notEqual(replacement,target);
  assert.deepEqual([rebuilt.x,rebuilt.z,rebuilt.hp],[0,0,MILITARY_RULES.tank.health]);assert.equal(replacement.hp,MILITARY_RULES.soldier.health);assert.equal(f.walletReads,0);f.sim.dispose();
});

for(const kind of ['soldier','tank','artillery','helicopter'])test(`${kind} projectile converges on the crosshair point rather than traveling past empty ground`,()=>{
  const f=fixture([at(kind)]),unit=f.sim.units.find(u=>u.id===kind);f.sim.possess('teal',unit.id);
  const point={x:1.1,y:0,z:kind==='artillery'?20:kind==='soldier'?7:10};
  tick(f.sim,4,()=>aim(f.sim,point));f.sim.drainEvents();tick(f.sim,.05,()=>aim(f.sim,point,{fire:true}));
  const shot=f.sim.drainEvents().find(e=>e.type==='shot');assert.ok(shot,'valid manual aim fires');
  assert.ok(Math.hypot(shot.to.x-point.x,shot.to.y-point.y,shot.to.z-point.z)<.025,JSON.stringify({to:shot.to,point}));
  const forward=getMilitaryForward(unit),dx=shot.localTo.x-shot.localFrom.x,dy=shot.localTo.y-shot.localFrom.y+4*shot.arcHeight,dz=shot.localTo.z-shot.localFrom.z,length=Math.hypot(dx,dy,dz);
  assert.ok(Math.hypot(dx/length-forward.x,dy/length-forward.y,dz/length-forward.z)<1e-8,'projectile tangent follows the actual barrel');
  assert.equal(shot.arcHeight>0,kind==='artillery');f.sim.dispose();
});

test('camera-directed infantry shots hit elevated aircraft and do not snap to ground height',()=>{
  const f=fixture([at('soldier'),at('helicopter','target','coral',{x:0,z:7})]),unit=f.sim.units.find(u=>u.id==='soldier'),enemy=f.sim.units.find(u=>u.id==='target');f.sim.possess('teal',unit.id);
  const point={x:enemy.x,y:enemy.y+.45,z:enemy.z};tick(f.sim,4,()=>aim(f.sim,point));f.sim.drainEvents();tick(f.sim,.45,()=>aim(f.sim,point,{fire:true}));
  const shot=f.sim.drainEvents().find(e=>e.type==='shot');assert.ok(shot);assert.ok(shot.to.y>5);assert.ok(enemy.hp<enemy.maxHp);f.sim.dispose();
});

test('crosshair depth prevents manual projectiles from hitting an enemy behind the picked surface',()=>{
  const f=fixture([at('soldier'),at('soldier','target','coral',{x:0,z:7})]),enemy=f.sim.units.find(u=>u.id==='target');f.sim.possess('teal','soldier');
  const point={x:0,y:.45,z:4};tick(f.sim,3,()=>aim(f.sim,point));f.sim.drainEvents();tick(f.sim,1.2,()=>aim(f.sim,point,{fire:true}));
  const shots=f.sim.drainEvents().filter(e=>e.type==='shot');assert.ok(shots.length);assert.ok(shots.every(e=>e.to.z<4.01));assert.equal(enemy.hp,enemy.maxHp);f.sim.dispose();
});

test('a first enemy on the muzzle ray intercepts a shot aimed behind it',()=>{
  const f=fixture([at('soldier'),at('soldier','near','coral',{x:0,z:4}),at('soldier','far','coral',{x:0,z:7})]);f.sim.possess('teal','soldier');
  const near=f.sim.units.find(u=>u.id==='near'),far=f.sim.units.find(u=>u.id==='far'),point={x:0,y:.35,z:7};
  tick(f.sim,3,()=>aim(f.sim,point));tick(f.sim,.5,()=>aim(f.sim,point,{fire:true}));assert.ok(near.hp<near.maxHp);assert.equal(far.hp,far.maxHp);f.sim.dispose();
});

test('manual aim respects tank depression, blind radius and bounded gun travel',()=>{
  const f=fixture([at('tank')]);f.sim.possess('teal','tank');const point={x:0,y:0,z:2};tick(f.sim,4,()=>aim(f.sim,point,{fire:true}));assert.equal(f.sim.stats.shots,0);
  const distant={x:0,y:1.15,z:100};tick(f.sim,3,()=>aim(f.sim,distant));f.sim.drainEvents();tick(f.sim,.05,()=>aim(f.sim,distant,{fire:true}));
  const shot=f.sim.drainEvents().find(e=>e.type==='shot');assert.ok(shot);assert.ok(Math.hypot(shot.to.x-shot.from.x,shot.to.y-shot.from.y,shot.to.z-shot.from.z)<=MILITARY_RULES.tank.range+.001);f.sim.dispose();
});

for(const kind of ['tank','helicopter'])test(`${kind} manual body impacts apply full direct damage, with splash reserved for nearby bodies`,()=>{
  const f=fixture([at(kind),at(kind,'target','coral',{x:0,z:10})]),unit=f.sim.units.find(u=>u.id===kind),enemy=f.sim.units.find(u=>u.id==='target');f.sim.possess('teal',unit.id);
  const point={x:enemy.x,y:enemy.y+MILITARY_RULES[kind].height*.5,z:enemy.z};tick(f.sim,3,()=>aim(f.sim,point));f.sim.drainEvents();
  tick(f.sim,.05,()=>aim(f.sim,point,{fire:true}));tick(f.sim,1,()=>aim(f.sim,point));assert.equal(enemy.hp,enemy.maxHp-MILITARY_RULES[kind].attack);f.sim.dispose();
});

test('a controlled gun behind a wall impacts the wall even when the crosshair sees past it',()=>{
  const placements=[{id:'wall',kind:'house',x:0,y:0,z:3,scale:1,rotation:0}],f=fixture([at('soldier'),at('soldier','target','coral',{x:0,z:7})],{placements});
  const enemy=f.sim.units.find(u=>u.id==='target'),point={x:0,y:.35,z:7};f.sim.possess('teal','soldier');
  tick(f.sim,3,()=>aim(f.sim,point));f.sim.drainEvents();tick(f.sim,.5,()=>aim(f.sim,point,{fire:true}));
  const shot=f.sim.drainEvents().find(e=>e.type==='shot');assert.ok(shot?.blocked);assert.ok(shot.to.z>2&&shot.to.z<2.2);assert.equal(enemy.hp,enemy.maxHp);f.sim.dispose();
});

test('aircraft fire clears low cover and collider changes invalidate the cached obstruction bodies',()=>{
  let placements=[{id:'wall',kind:'house',x:0,y:0,z:3,scale:1,rotation:0}];
  const f=fixture([at('helicopter'),at('helicopter','target','coral',{x:0,z:10})],{placements:()=>placements}),enemy=f.sim.units.find(u=>u.id==='target'),point={x:0,y:5.45,z:10};
  f.sim.possess('teal','helicopter');tick(f.sim,3,()=>aim(f.sim,point));f.sim.drainEvents();tick(f.sim,.05,()=>aim(f.sim,point,{fire:true}));tick(f.sim,1,()=>aim(f.sim,point));
  assert.equal(enemy.hp,enemy.maxHp-MILITARY_RULES.helicopter.attack);assert.equal(f.sim.drainEvents().find(e=>e.type==='shot').blocked,false);
  placements=[{id:'tower',kind:'tower',x:0,y:0,z:3,scale:1,rotation:0}];f.sim.drainEvents();const before=enemy.hp;tick(f.sim,.05,()=>aim(f.sim,point,{fire:true}));tick(f.sim,1,()=>aim(f.sim,point));
  assert.equal(enemy.hp,before);assert.equal(f.sim.drainEvents().find(e=>e.type==='shot').blocked,true);f.sim.dispose();
});

test('muzzle rays use the physical surface frame on a curved world',()=>{
  const surface={type:'sphere',radius:100,complete:true,origin:{longitude:0,latitude:0},projection:{type:'equirectangular',radius:100,centralLongitude:0,centralLatitude:0}};
  const f=fixture([at('soldier'),at('soldier','target','coral',{x:0,z:7})],{surface,placements:[{id:'wall',kind:'house',x:0,y:0,z:3,scale:1,rotation:0}]}),enemy=f.sim.units.find(u=>u.id==='target'),point={x:0,y:.35,z:7};
  f.sim.possess('teal','soldier');tick(f.sim,3,()=>aim(f.sim,point));f.sim.drainEvents();tick(f.sim,.5,()=>aim(f.sim,point,{fire:true}));
  const shot=f.sim.drainEvents().find(e=>e.type==='shot');assert.equal(shot.blocked,true);assert.ok(shot.to.z>2&&shot.to.z<2.2);assert.equal(enemy.hp,enemy.maxHp);f.sim.dispose();
});

test('a nearby ridge stops a lower muzzle ray without changing a clear artillery arc',()=>{
  const surfaceAt=(x,z)=>({type:'ground',height:z>=3&&z<=4?1:0}),f=fixture([at('soldier'),at('soldier','target','coral',{x:0,z:7}),at('artillery','artillery','teal',{x:8,z:0})],{surfaceAt});
  const enemy=f.sim.units.find(u=>u.id==='target'),point={x:0,y:.35,z:7};f.sim.possess('teal','soldier');tick(f.sim,3,()=>aim(f.sim,point));f.sim.drainEvents();tick(f.sim,.5,()=>aim(f.sim,point,{fire:true}));
  const shot=f.sim.drainEvents().find(e=>e.type==='shot');assert.equal(shot.blocked,true);assert.ok(Math.abs(shot.to.z-3)<.002);assert.equal(enemy.hp,enemy.maxHp);
  f.sim.possess('teal','artillery');const landing={x:8,y:0,z:20};tick(f.sim,3,()=>aim(f.sim,landing));f.sim.drainEvents();tick(f.sim,.05,()=>aim(f.sim,landing,{fire:true}));
  const shell=f.sim.drainEvents().find(e=>e.type==='shot');assert.equal(shell.blocked,false);assert.ok(shell.arcHeight>5);assert.ok(Math.abs(shell.to.z-20)<.01);f.sim.dispose();
});

for(const [name,input,check] of [
  ['stationary',{},unit=>Math.hypot(unit.x,unit.z)<.001],
  ['right strafe',{right:1},unit=>unit.x<-2&&Math.abs(unit.z)<.001],
  ['left strafe',{right:-1},unit=>unit.x>2&&Math.abs(unit.z)<.001],
  ['backpedal',{forward:-1},unit=>unit.z<-2&&Math.abs(unit.x)<.001],
])test(`infantry retains crosshair aim and fires while ${name}`,()=>{
  const f=fixture([at('soldier'),at('soldier','target','coral',{x:0,z:4})]),unit=f.sim.units.find(u=>u.id==='soldier'),enemy=f.sim.units.find(u=>u.id==='target');
  f.sim.possess('teal','soldier');tick(f.sim,1,()=>aim(f.sim,{x:0,y:.35,z:4}));f.sim.drainEvents();
  tick(f.sim,1.5,()=>f.sim.setDirectControl('teal',{...input,aimYaw:0,aimAt:{x:0,y:.35,z:4},fire:true}));
  const shots=f.sim.drainEvents().filter(event=>event.type==='shot');assert.ok(shots.length>=2,'held fire continues while moving');assert.ok(enemy.hp<enemy.maxHp);assert.ok(Math.abs(unit.heading)<.001,'the body faces the aim direction');assert.ok(check(unit),'movement follows WASD independently of facing');f.sim.dispose();
});

test('infantry camera-relative diagonal movement keeps normal speed rather than adding strafe speed',()=>{
  const f=fixture([at('soldier')]),unit=f.sim.units.find(u=>u.id==='soldier');f.sim.possess('teal','soldier');
  tick(f.sim,1,()=>f.sim.setDirectControl('teal',{forward:1,right:1,aimYaw:Math.PI/2}));
  assert.ok(unit.x>1&&unit.z>1);assert.ok(Math.hypot(unit.x,unit.z)<=MILITARY_RULES.soldier.speed);assert.ok(Math.abs(unit.heading-Math.PI/2)<.001);f.sim.dispose();
});
