import test from 'node:test';
import assert from 'node:assert/strict';
import {createMilitarySimulation,MILITARY_RULES} from '../src/military-simulation.js';
import {MILITARY_ABILITIES,MILITARY_CONTROL_BONUS,militaryProjectileLocalPoint} from '../src/military-abilities.js';
import {ARTILLERY_BALLISTICS,solveArtilleryFlight} from '../src/military-kinematics.js';
import {surfaceDistance} from '../src/world-surface.js';
import {Group} from 'three';
import {createMilitaryEffects} from '../src/military-effects.js';

const near=(a,b,tolerance=1e-7)=>assert.ok(Math.abs(a-b)<tolerance,`${a} != ${b}`);
function fixture(kind='soldier',{targets=[],placements=[],surfaceAt=()=>({type:'ground',height:0}),surface,human=true}={}){
  const player={id:'a',teamId:'blue',spawn:{x:-100,z:-100}},enemy={id:'b',teamId:'red',spawn:{x:100,z:-100}};
  const world={seed:'ability-check',...(surface?{surface}:{}),players:[player,enemy],gameplay:{match:{players:[player,enemy],localPlayerId:'a'},training:{units:[{id:'unit',ownerId:'a',kind,x:0,z:0,heading:0},{id:'spare',ownerId:'a',kind:'soldier',x:-30,z:0,heading:0},...targets]}}};
  const sim=createMilitarySimulation(world,{surfaceAt,getPlacements:()=>placements}),unit=sim.units.find(u=>u.id==='unit');sim.possess('a',unit.id,{human});unit.nextShotAt=0;sim.drainEvents();return{sim,unit,world};
}
function tick(sim,seconds,input={}){for(let t=0;t<seconds-1e-8;t+=.05){if(input)sim.setDirectControl('a',{aimYaw:0,aimPitch:0,...input});sim.update(.05);}}
const target=(id,z,kind='tank',ownerId='b')=>({id,ownerId,kind,x:0,z,heading:0});

for(const kind of ['soldier','tank','artillery','helicopter'])test(`${kind} human control applies reversible health and speed bonuses only to the controlled body`,()=>{
  const {sim,unit}=fixture(kind,{human:false});assert.equal(unit.maxHp,MILITARY_RULES[kind].health);assert.equal(sim.activateAbility('a').code,'not-controlled');
  unit.hp=unit.maxHp*.6;sim.setHumanControl('a',true);near(unit.maxHp,MILITARY_RULES[kind].health*3);near(unit.hp/unit.maxHp,.6);
  // A hit while possessed stays proportionally damaged after any number of
  // switches. Repeated possession must never heal or multiply the bonus.
  unit.hp-=unit.maxHp*.1;for(let i=0;i<8;i++){sim.possess('a',unit.id,{human:true});sim.setHumanControl('a',false);sim.setHumanControl('a',true);}near(unit.hp/unit.maxHp,.5);
  tick(sim,8,{forward:1});near(unit.speed,MILITARY_RULES[kind].speed*1.5,1e-5);
  sim.possess('a','spare',{human:true});near(unit.maxHp,MILITARY_RULES[kind].health);near(unit.hp/unit.maxHp,.5);assert.equal(unit.humanControlled,false);
  const spare=sim.controlledUnit('a');assert.equal(spare.maxHp,6);sim.release('a');assert.equal(spare.maxHp,2);assert.equal(spare.humanControlled,false);sim.dispose();
});

test('autonomous match avatars remain unbuffed until a human explicitly takes control',()=>{
  const {sim}=fixture('soldier',{human:false});assert.ok(sim.units.every(u=>u.maxHp===MILITARY_RULES[u.kind].health));sim.dispose();
});

test('infantry reaches beyond its former range while hip and aimed fire retain wider bounded spread',()=>{
  assert.equal(MILITARY_RULES.soldier.range,72);assert.equal(MILITARY_RULES.soldier.spread,.018);assert.equal(MILITARY_RULES.soldier.aimSpread,.00375);
  const {sim}=fixture();tick(sim,.05,{fire:true});const shot=sim.drainEvents().find(e=>e.type==='shot');assert.ok(shot);near(Math.hypot(shot.localTo.x-shot.localFrom.x,shot.localTo.y-shot.localFrom.y,shot.localTo.z-shot.localFrom.z),72,1e-5);sim.dispose();
});

test('infantry rapid fire doubles the firing cadence, tightens spread and expires after five seconds',()=>{
  const normal=fixture(),rapid=fixture();normal.unit.nextShotAt=rapid.unit.nextShotAt=.05;assert.equal(rapid.sim.activateAbility('a').ok,true);assert.equal(rapid.sim.abilityState('a').activeRemaining,5);
  tick(normal.sim,.9,{fire:true});tick(rapid.sim,.9,{fire:true});const a=normal.sim.drainEvents().filter(e=>e.type==='shot'),b=rapid.sim.drainEvents().filter(e=>e.type==='shot');
  assert.equal(b.length,a.length*2);assert.ok(a.length>=6);const deviation=shots=>shots.reduce((sum,e)=>sum+Math.hypot(e.localForward.x,e.localForward.y),0)/shots.length;
  assert.ok(deviation(b)<deviation(a)*.55);tick(rapid.sim,4.2);assert.equal(rapid.sim.abilityState('a').activeRemaining,0);assert.ok(rapid.sim.abilityState('a').remaining>9);normal.sim.dispose();rapid.sim.dispose();
});

for(const kind of ['soldier','tank','artillery','helicopter'])test(`${kind} ability cannot be renewed by switching and is canceled when leaving its body`,()=>{
  const {sim,unit}=fixture(kind);assert.equal(sim.activateAbility('a').ok,true);assert.equal(sim.activateAbility('a').code,'ability-cooldown');tick(sim,.5);
  const before=sim.abilityState('a').remaining;sim.possess('a','spare',{human:true});assert.equal(unit.abilityArmed,false);assert.equal(unit.abilityActiveUntil,0);sim.possess('a',unit.id,{human:true});near(sim.abilityState('a').remaining,before);assert.equal(sim.activateAbility('a').code,'ability-cooldown');
  tick(sim,MILITARY_ABILITIES[kind].cooldown);assert.equal(sim.abilityState('a').ready,true);sim.activateAbility('a');sim.release('a');assert.equal(unit.abilityArmed,false);assert.equal(unit.abilityActiveUntil,0);assert.equal(sim.abilityState('a'),null);sim.dispose();
});

test('tank rush starts forward immediately, steers and accelerates beyond its normal controlled speed',()=>{
  const {sim,unit}=fixture('tank');assert.equal(sim.activateAbility('a').ok,true);assert.equal(unit.abilityArmed,false);near(sim.abilityState('a').activeRemaining,3);
  tick(sim,1);assert.ok(unit.z>17);assert.ok(unit.speed>MILITARY_RULES.tank.speed*1.5*1.9);const heading=unit.heading;tick(sim,.5,{right:1});assert.ok(unit.heading<heading-.3);assert.ok(unit.x<0);
  tick(sim,1.6);assert.equal(sim.abilityState('a').activeRemaining,0);sim.dispose();
});

test('tank rush shoves and damages each hostile ground vehicle once, while infantry can be crushed',()=>{
  const {sim,unit}=fixture('tank',{targets:[target('enemy',7),target('infantry',3,'soldier')]});const enemy=sim.units.find(u=>u.id==='enemy');assert.equal(sim.activateAbility('a').ok,true);tick(sim,2.5);
  near(enemy.hp,20);assert.ok(enemy.z>7);assert.ok(unit.z>7);assert.ok(distance(unit,enemy)>=unit.radius+enemy.radius+.03);assert.equal(sim.units.find(u=>u.id==='infantry'),undefined);
  const hits=sim.drainEvents().filter(e=>e.type==='ram-impact');assert.equal(hits.length,1);assert.equal(hits[0].targetId,'enemy');sim.dispose();
});
const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);

test('rush respects friendly vehicles, walls and water instead of clipping or pushing through them',()=>{
  const scenarios=[{targets:[target('friend',7,'tank','a')]},{placements:[{kind:'house',buildingType:'wall',x:0,z:8,y:0,width:12,depth:2,height:5}]},{surfaceAt:(x,z)=>({type:z>8?'water':'ground',height:0})}];
  for(const options of scenarios){const {sim,unit}=fixture('tank',options);sim.activateAbility('a');tick(sim,3);assert.ok(unit.z<8);const friend=sim.units.find(u=>u.id==='friend');if(friend){near(friend.hp,28);near(friend.z,7);assert.ok(distance(unit,friend)>=unit.radius+friend.radius);}assert.equal(sim.drainEvents().filter(e=>e.type==='ram-impact').length,0);sim.dispose();}
});

test('a friendly blocker cancels the proposed ram instead of pushing an enemy without moving',()=>{
  const {sim,unit}=fixture('tank',{targets:[{...target('friend',1,'tank','a'),x:2.65},target('enemy',3.2)]});Object.assign(sim.units.find(u=>u.id==='friend'),{x:2.65,z:1});sim.activateAbility('a');tick(sim,.05);near(unit.z,0);near(sim.units.find(u=>u.id==='enemy').hp,28);near(sim.units.find(u=>u.id==='enemy').z,3.2);assert.equal(sim.drainEvents().filter(e=>e.type==='ram-impact').length,0);sim.dispose();
});

test('a rammed vehicle pinned against a building still blocks the charging tank',()=>{
  const {sim,unit}=fixture('tank',{targets:[target('enemy',7)],placements:[{kind:'house',buildingType:'wall',x:0,z:10,y:0,width:12,depth:2,height:5}]});const enemy=sim.units.find(u=>u.id==='enemy');sim.activateAbility('a');tick(sim,3);
  near(enemy.hp,20);assert.ok(enemy.z<8);assert.ok(distance(unit,enemy)>=unit.radius+enemy.radius);assert.equal(sim.drainEvents().filter(e=>e.type==='ram-impact').length,1);sim.dispose();
});

test('rush armor halves incoming damage only while the charge is active',()=>{
  const {sim,unit}=fixture('tank',{targets:[target('gun',30)]});const gun=sim.units.find(u=>u.id==='gun');sim.possess('b','gun');gun.heading=Math.PI;gun.nextShotAt=0;sim.activateAbility('a');
  // Keep the target pinned so the comparison isolates armor, not movement.
  const hit=()=>{unit.driveSpeed=0;sim.setDirectControl('b',{aimAt:{x:unit.x,y:unit.y+.55,z:unit.z},fire:true});sim.update(.05);};
  for(let i=0;i<45;i++)hit();const armored=sim.drainEvents().filter(e=>e.type==='damage'&&e.unitId===unit.id&&e.armored);assert.ok(armored.length);assert.ok(armored.every(e=>e.amount<=2.5));
  tick(sim,1);gun.nextShotAt=0;for(let i=0;i<45;i++)hit();const regular=sim.drainEvents().filter(e=>e.type==='damage'&&e.unitId===unit.id&&!e.armored);assert.ok(regular.some(e=>e.amount>2.5));sim.dispose();
});

test('artillery has an eighty-unit physical reach with a fixed launch speed',()=>{
  assert.equal(MILITARY_RULES.artillery.range,80);for(const range of [15,40,80]){const flight=solveArtilleryFlight(range);assert.equal(flight.valid,true);near(Math.hypot(flight.velocityHorizontal,flight.velocityY),ARTILLERY_BALLISTICS.muzzleSpeed);}
  const {sim}=fixture('artillery');tick(sim,3,{aimAt:{x:0,y:0,z:78}});const preview=sim.aimPreview('a');assert.equal(preview.valid,true);assert.ok(preview.to.z>77);assert.ok(preview.duration>2);sim.dispose();
});

test('barrage launches ten real shells in a wider pattern, preserves ballistic speed and returns the normal footprint',()=>{
  const {sim,unit}=fixture('artillery');const aimAt={x:0,y:0,z:45};tick(sim,3,{aimAt});assert.equal(sim.activateAbility('a').ok,true);near(sim.aimPreview('a').splash,10.8);
  tick(sim,.05,{fire:true,aimAt});assert.equal(unit.abilityArmed,false);near(sim.aimPreview('a').splash,3.8);sim.release('a');tick(sim,1.2,null);
  const shots=sim.drainEvents().filter(e=>e.type==='shot'&&e.ability==='barrage');assert.equal(shots.length,10);assert.equal(new Set(shots.map(s=>s.projectileId)).size,10);assert.ok(Math.max(...shots.map(s=>s.to.x))-Math.min(...shots.map(s=>s.to.x))>9);
  for(const shot of shots){const horizontal=Math.hypot(shot.localTo.x-shot.localFrom.x,shot.localTo.z-shot.localFrom.z)/shot.duration,vertical=(shot.localTo.y-shot.localFrom.y+4*shot.arcHeight)/shot.duration;near(Math.hypot(horizontal,vertical),ARTILLERY_BALLISTICS.muzzleSpeed,1e-4);}
  assert.ok(shots.at(-1).time-shots[0].time>1);sim.dispose();
});

test('helicopter ability launches two opposite explosive helices along the real aircraft aim',()=>{
  const {sim,unit}=fixture('helicopter',{targets:[target('enemy',28),target('friend',29,'tank','a')]});unit.pitch=.17;assert.equal(sim.activateAbility('a').ok,true);
  const shots=sim.drainEvents().filter(e=>e.type==='shot');assert.equal(shots.length,2);assert.ok(shots.every(e=>e.projectile==='helix'&&e.ability==='helix'));near(shots[1].helixPhase-shots[0].helixPhase,Math.PI);assert.equal(unit.shotSequence,2);assert.equal(sim.activateAbility('a').code,'ability-cooldown');
  const positions=shots.map(s=>militaryProjectileLocalPoint(s,.5,{}));assert.ok(Math.hypot(positions[0].x-positions[1].x,positions[0].y-positions[1].y)>.7);
  tick(sim,2);const impacts=sim.drainEvents().filter(e=>e.type==='impact'&&e.ability==='helix');assert.equal(impacts.length,2);assert.ok(impacts.every(e=>e.splash===5&&e.terminal&&Number.isFinite(e.localPosition.x)));near(sim.units.find(u=>u.id==='friend').hp,28);assert.ok(sim.units.find(u=>u.id==='enemy').hp<28);sim.dispose();
});

test('helix missiles stop on cover before hitting units behind it',()=>{
  const wall={kind:'house',buildingType:'wall',x:0,z:15,y:0,width:20,depth:2,height:12},{sim}=fixture('helicopter',{targets:[target('enemy',28)],placements:[wall]});sim.activateAbility('a');const shots=sim.drainEvents().filter(e=>e.type==='shot');tick(sim,1);
  const impacts=sim.drainEvents().filter(e=>e.type==='impact'&&e.ability==='helix');assert.equal(impacts.length,2);assert.ok(impacts.every(e=>e.position.z<15&&e.time<shots[0].duration&&e.terminal&&e.flightProgress>0&&e.flightProgress<1));near(sim.units.find(u=>u.id==='enemy').hp,28);sim.dispose();
});

test('helix rockets reach 240 units independently of machine guns and recharge in five seconds',()=>{
  const {sim}=fixture('helicopter');assert.equal(MILITARY_RULES.helicopter.range,75);assert.equal(MILITARY_ABILITIES.helicopter.range,240);assert.equal(sim.activateAbility('a').ok,true);
  const shots=sim.drainEvents().filter(e=>e.type==='shot');assert.equal(shots.length,2);
  for(const shot of shots){near(shot.duration,240/45);assert.ok(Math.hypot(shot.localTo.x-shot.localFrom.x,shot.localTo.y-shot.localFrom.y,shot.localTo.z-shot.localFrom.z)>239.9);}
  tick(sim,4.95);assert.equal(sim.abilityState('a').ready,false);assert.equal(sim.activateAbility('a').code,'ability-cooldown');tick(sim,.05);assert.equal(sim.abilityState('a').ready,true);assert.equal(sim.activateAbility('a').ok,true);
  // Both volleys can coexist briefly: cooldown does not cancel flying rockets.
  assert.equal(sim.stats.projectiles,4);sim.dispose();
});

test('long-range rockets retain the original fast corkscrew throughout their flight',()=>{
  const {sim,unit}=fixture('helicopter');unit.pitch=.12;assert.equal(sim.activateAbility('a').ok,true);
  const shots=sim.drainEvents().filter(e=>e.type==='shot');assert.equal(shots.length,2);
  for(const shot of shots){
    near(shot.helixTurns/shot.duration,1.8);
    const a=shot.localFrom,b=shot.localTo,dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z,length=Math.hypot(dx,dy,dz),flat=Math.hypot(dx,dz),rx=dz/flat,rz=-dx/flat;
    const ux=dy/length*rz,uy=(dz*rx-dx*rz)/length,uz=-dy/length*rx;
    let previous;
    // Measure rotation from actual trajectory positions, including late in
    // the extended flight, rather than just checking launch metadata.
    for(let seconds=.125;seconds<shot.duration-.1;seconds+=.25){
      const t=seconds/shot.duration,p=militaryProjectileLocalPoint(shot,t),x=p.x-a.x-dx*t,y=p.y-a.y-dy*t,z=p.z-a.z-dz*t;
      const angle=Math.atan2(x*ux+y*uy+z*uz,x*rx+z*rz);
      if(previous!==undefined)near(Math.atan2(Math.sin(angle-previous),Math.cos(angle-previous)),1.8*Math.PI*2*.25);
      previous=angle;
    }
  }
  sim.dispose();
});

test('long-range helix sweeps hit distant thin cover without passing through',()=>{
  const wall={kind:'house',buildingType:'wall',x:0,z:190,y:0,width:20,depth:.15,height:12},{sim}=fixture('helicopter',{placements:[wall]});sim.activateAbility('a');sim.drainEvents();tick(sim,4.5);
  const impacts=sim.drainEvents().filter(e=>e.type==='impact'&&e.ability==='helix');assert.equal(impacts.length,2);assert.ok(impacts.every(e=>e.position.z>189&&e.position.z<190&&e.terminal&&e.flightProgress>.7&&e.flightProgress<1));assert.equal(sim.stats.projectiles,0);sim.dispose();
});

test('long helix flights fit bounded trail effects and expire without rejected visuals',()=>{
  const {sim}=fixture('helicopter'),effects=createMilitaryEffects(new Group(),{maxProjectiles:4,maxParticles:128,maxMarks:16});sim.activateAbility('a');
  try{
    for(const shot of sim.drainEvents().filter(e=>e.type==='shot'))assert.equal(effects.fire({...shot,kind:shot.projectile,from:shot.localFrom,to:shot.localTo}).ok,true);
    for(let i=0;i<110;i++){effects.update(.05);const stats=effects.stats;assert.ok(stats.particles<=128);assert.ok(stats.marks<=16);assert.ok(stats.projectiles<=2);}
    assert.equal(effects.stats.projectiles,0);assert.equal(effects.stats.rejected,0);
  }finally{effects.dispose();sim.dispose();}
});

test('helix rockets retain finite physical paths through globe seams and poles',()=>{
  const surface={type:'sphere',radius:100,complete:true,origin:{longitude:0,latitude:0},projection:{type:'equirectangular',radius:100,centralLongitude:0,centralLatitude:0}};
  for(const pose of [{x:313,z:0,heading:Math.PI/2},{x:0,z:150,heading:0}]){
    const {sim,unit,world}=fixture('helicopter',{surface});Object.assign(unit,pose);sim.activateAbility('a');const shots=sim.drainEvents().filter(e=>e.type==='shot');assert.equal(shots.length,2);
    for(const shot of shots){assert.ok(Object.values(shot.from).every(Number.isFinite));assert.ok(Object.values(shot.to).every(Number.isFinite));assert.ok(surfaceDistance(world,shot.from,shot.to)>50);}
    sim.release('a');tick(sim,5.4,null);const impacts=sim.drainEvents().filter(e=>e.type==='impact'&&e.projectile==='helix');assert.equal(impacts.length,2);assert.ok(impacts.every(e=>Object.values(e.position).every(Number.isFinite)&&e.flightProgress>0&&e.flightProgress<=1));assert.equal(sim.stats.projectiles,0);sim.dispose();
  }
});

test('released helicopters leave both launched rockets alive until impact without queued drops',()=>{
  const {sim}=fixture('helicopter');sim.activateAbility('a');assert.equal(sim.stats.projectiles,2);assert.equal(sim.stats.pendingProjectiles,0);sim.release('a');tick(sim,5.4,null);
  const events=sim.drainEvents();assert.equal(events.filter(e=>e.type==='shot'&&e.projectile==='helix').length,2);assert.equal(events.filter(e=>e.type==='impact'&&e.projectile==='helix').length,2);assert.equal(sim.stats.projectiles,0);sim.dispose();
});

test('projectile curves use the same caller-owned buffer and start/end at their declared endpoints',()=>{
  const path={localFrom:{x:0,y:3,z:0},localTo:{x:20,y:1,z:30},helixRadius:.6,helixPhase:0,helixTurns:3},out={};assert.equal(militaryProjectileLocalPoint(path,0,out),out);assert.deepEqual(out,path.localFrom);militaryProjectileLocalPoint(path,1,out);for(const key of ['x','y','z'])near(out[key],path.localTo[key]);assert.equal(MILITARY_CONTROL_BONUS.health,3);assert.equal(MILITARY_CONTROL_BONUS.speed,1.5);
});

test('five seconds of rapid fire sustain the doubled cadence and return to the normal interval',()=>{
  const {sim,unit}=fixture();unit.nextShotAt=.05;sim.activateAbility('a');tick(sim,5,{fire:true});const burst=sim.drainEvents().filter(e=>e.type==='shot');assert.equal(burst.length,67);for(let i=1;i<burst.length;i++)assert.ok([.05,.1].some(interval=>Math.abs(burst[i].time-burst[i-1].time-interval)<1e-7));
  tick(sim,.95,{fire:true});const normal=sim.drainEvents().filter(e=>e.type==='shot');assert.ok(normal.length>=6&&normal.length<=7);for(let i=2;i<normal.length;i++)near(normal[i].time-normal[i-1].time,.15);assert.equal(sim.abilityState('a').activeRemaining,0);sim.dispose();
});

test('death cancels active/armed powers and respawning human control reapplies bonuses to the new body only',()=>{
  const {sim,unit}=fixture('tank');sim.activateAbility('a');unit.hp=0;sim.update(.05);assert.equal(unit.abilityArmed,false);assert.equal(unit.humanControlled,false);assert.equal(sim.abilityState('a'),null);
  tick(sim,5.3,null);const replacement=sim.controlledUnit('a');assert.ok(replacement&&replacement!==unit);assert.equal(replacement.humanControlled,true);assert.equal(replacement.maxHp,MILITARY_RULES[replacement.kind].health*3);assert.equal(replacement.abilityArmed,false);
  const rebuilt=sim.units.find(u=>u.id===unit.id);assert.equal(rebuilt.humanControlled,false);assert.equal(rebuilt.maxHp,MILITARY_RULES.tank.health);sim.dispose();
});

test('abilities respect the shared projectile cap without spending cooldown for a rejected missile pair',()=>{
  const {sim,unit}=fixture('helicopter');for(let i=0;i<MILITARY_RULES.maxProjectiles/2;i++){unit.abilityReadyAt=0;assert.equal(sim.activateAbility('a').ok,true);}
  assert.equal(sim.stats.projectiles,MILITARY_RULES.maxProjectiles);unit.abilityReadyAt=0;assert.equal(sim.activateAbility('a').code,'projectile-limit');assert.equal(sim.abilityState('a').ready,true);assert.equal(sim.stats.projectiles,MILITARY_RULES.maxProjectiles);sim.dispose();assert.equal(sim.stats.projectiles,0);
});

test('queued barrage shells reserve the same finite projectile budget as flying shots',()=>{
  const {sim}=fixture('artillery');const aimAt={x:0,y:0,z:45};tick(sim,3,{aimAt});sim.activateAbility('a');tick(sim,.05,{fire:true,aimAt});assert.equal(sim.stats.projectiles,10);assert.equal(sim.stats.pendingProjectiles,9);tick(sim,.65);assert.equal(sim.stats.projectiles,10);assert.ok(sim.stats.pendingProjectiles>0&&sim.stats.pendingProjectiles<9);sim.dispose();assert.equal(sim.stats.projectiles,0);
});
