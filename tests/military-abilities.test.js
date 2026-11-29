import test from 'node:test';
import assert from 'node:assert/strict';
import {createMilitarySimulation,MILITARY_RULES} from '../src/military-simulation.js';
import {MILITARY_ABILITIES,MILITARY_CONTROL_BONUS,militaryProjectileLocalPoint} from '../src/military-abilities.js';
import {ARTILLERY_BALLISTICS,solveArtilleryFlight} from '../src/military-kinematics.js';

const near=(a,b,tolerance=1e-7)=>assert.ok(Math.abs(a-b)<tolerance,`${a} != ${b}`);
function fixture(kind='soldier',{targets=[],placements=[],surfaceAt=()=>({type:'ground',height:0}),human=true}={}){
  const player={id:'a',teamId:'blue',spawn:{x:-100,z:-100}},enemy={id:'b',teamId:'red',spawn:{x:100,z:-100}};
  const world={seed:'ability-check',players:[player,enemy],gameplay:{match:{players:[player,enemy],localPlayerId:'a'},training:{units:[{id:'unit',ownerId:'a',kind,x:0,z:0,heading:0},{id:'spare',ownerId:'a',kind:'soldier',x:-30,z:0,heading:0},...targets]}}};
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

test('infantry rapid fire increases the firing cadence by half, tightens spread and expires after five seconds',()=>{
  const normal=fixture(),rapid=fixture();normal.unit.nextShotAt=rapid.unit.nextShotAt=.05;assert.equal(rapid.sim.activateAbility('a').ok,true);assert.equal(rapid.sim.abilityState('a').activeRemaining,5);
  tick(normal.sim,.9,{fire:true});tick(rapid.sim,.9,{fire:true});const a=normal.sim.drainEvents().filter(e=>e.type==='shot'),b=rapid.sim.drainEvents().filter(e=>e.type==='shot');
  assert.equal(b.length,a.length*1.5);assert.ok(a.length>=6);const deviation=shots=>shots.reduce((sum,e)=>sum+Math.hypot(e.localForward.x,e.localForward.y),0)/shots.length;
  assert.ok(deviation(b)<deviation(a)*.55);tick(rapid.sim,4.2);assert.equal(rapid.sim.abilityState('a').activeRemaining,0);assert.ok(rapid.sim.abilityState('a').remaining>9);normal.sim.dispose();rapid.sim.dispose();
});

for(const kind of ['soldier','tank','artillery','helicopter'])test(`${kind} ability cannot be renewed by switching and is canceled when leaving its body`,()=>{
  const {sim,unit}=fixture(kind);assert.equal(sim.activateAbility('a').ok,true);assert.equal(sim.activateAbility('a').code,'ability-cooldown');tick(sim,.5);
  const before=sim.abilityState('a').remaining;sim.possess('a','spare',{human:true});assert.equal(unit.abilityArmed,false);assert.equal(unit.abilityActiveUntil,0);sim.possess('a',unit.id,{human:true});near(sim.abilityState('a').remaining,before);assert.equal(sim.activateAbility('a').code,'ability-cooldown');
  tick(sim,MILITARY_ABILITIES[kind].cooldown);assert.equal(sim.abilityState('a').ready,true);sim.activateAbility('a');sim.release('a');assert.equal(unit.abilityArmed,false);assert.equal(unit.abilityActiveUntil,0);assert.equal(sim.abilityState('a'),null);sim.dispose();
});

test('tank rush starts forward immediately, steers and accelerates beyond its normal controlled speed',()=>{
  const {sim,unit}=fixture('tank');assert.equal(sim.activateAbility('a').ok,true);assert.equal(unit.abilityArmed,false);near(sim.abilityState('a').activeRemaining,3);
  tick(sim,1);assert.ok(unit.z>10);assert.ok(unit.speed>MILITARY_RULES.tank.speed*1.5);const heading=unit.heading;tick(sim,.5,{right:1});assert.ok(unit.heading<heading-.3);assert.ok(unit.x<0);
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

test('bombing run drops eight bombs along the flown path and keeps normal weapons available',()=>{
  const {sim,unit}=fixture('helicopter');sim.activateAbility('a');tick(sim,4,{forward:1,fire:true});const shots=sim.drainEvents().filter(e=>e.type==='shot'),bombs=shots.filter(e=>e.projectile==='bomb');
  assert.equal(bombs.length,8);assert.ok(shots.some(e=>e.projectile==='tracer'));assert.ok(bombs.every(e=>e.ability==='bombing-run'&&e.muzzle===false));assert.ok(bombs.at(-1).from.z-bombs[0].from.z>20);near(bombs.at(-1).time-bombs[0].time,3.5);assert.equal(sim.abilityState('a').activeRemaining,0);assert.equal(sim.stats.pendingProjectiles,0);sim.dispose();
});

test('bomb preview and dropped bombs share gravity, flight inertia and the actual landing footprint',()=>{
  const {sim,unit}=fixture('helicopter');unit.y=12;unit.velocityZ=10;unit.velocityX=3;const preview=sim.bombPreview('a'),before=sim.stats;assert.equal(preview.valid,true);assert.equal(preview.splash,4);near(preview.to.y,0,.015);assert.ok(preview.to.z>4);assert.deepEqual(sim.stats,before);
  sim.activateAbility('a');const shot=sim.drainEvents().find(e=>e.type==='shot'&&e.projectile==='bomb');assert.deepEqual(shot.localFrom,preview.localFrom);assert.deepEqual(shot.localTo,preview.localTo);near(shot.duration,preview.duration);
  const at=t=>militaryProjectileLocalPoint(shot,t/shot.duration,{}),p0=at(0),p1=at(.1),p2=at(.2);near((p2.y-2*p1.y+p0.y)/.01,-18);near((p1.z-p0.z)/.1,4.5);near((p1.x-p0.x)/.1,1.35);
  const posePreview=sim.bombPreview('a',{pose:{y:6,x:7}});assert.ok(posePreview.duration<preview.duration);near(posePreview.from.x,7);sim.dispose();
});

test('bombs explode on nearby enemies, spare allies and stop at elevated cover',()=>{
  const {sim}=fixture('helicopter',{targets:[target('enemy',0),{...target('friend',0,'tank','a'),x:2}]});sim.activateAbility('a');sim.release('a');tick(sim,1.5,null);
  const impact=sim.drainEvents().find(e=>e.type==='impact'&&e.projectile==='bomb');assert.ok(impact);assert.equal(impact.terminal,true);assert.equal(impact.splash,4);assert.ok(impact.flightProgress>0&&impact.flightProgress<=1);assert.ok(sim.units.find(u=>u.id==='enemy').hp<28);near(sim.units.find(u=>u.id==='friend').hp,28);sim.dispose();
  const cover=fixture('helicopter',{placements:[{kind:'house',buildingType:'wall',x:0,z:0,y:0,width:10,depth:10,height:3}]});cover.sim.activateAbility('a');cover.sim.release('a');tick(cover.sim,1,null);const top=cover.sim.drainEvents().find(e=>e.type==='impact'&&e.projectile==='bomb');assert.ok(top.position.y>2.8);cover.sim.dispose();
});

test('releasing a helicopter cancels undropped bombs but leaves already falling bombs alive',()=>{
  const {sim,unit}=fixture('helicopter');sim.activateAbility('a');tick(sim,.55);assert.equal(unit.bombsRemaining,6);assert.equal(sim.stats.pendingProjectiles,6);sim.release('a');assert.equal(unit.bombsRemaining,0);assert.equal(sim.stats.pendingProjectiles,0);tick(sim,4,null);
  const events=sim.drainEvents();assert.equal(events.filter(e=>e.type==='shot'&&e.projectile==='bomb').length,2);assert.equal(events.filter(e=>e.type==='impact'&&e.projectile==='bomb').length,2);sim.dispose();
});

test('projectile curves use the same caller-owned buffer and start/end at their declared endpoints',()=>{
  const path={localFrom:{x:0,y:3,z:0},localTo:{x:20,y:1,z:30},helixRadius:.6,helixPhase:0,helixTurns:3},out={};assert.equal(militaryProjectileLocalPoint(path,0,out),out);assert.deepEqual(out,path.localFrom);militaryProjectileLocalPoint(path,1,out);for(const key of ['x','y','z'])near(out[key],path.localTo[key]);assert.equal(MILITARY_CONTROL_BONUS.health,3);assert.equal(MILITARY_CONTROL_BONUS.speed,1.5);
});

test('five seconds of rapid fire sustain ten shots per second and return to the normal interval',()=>{
  const {sim,unit}=fixture();unit.nextShotAt=.05;sim.activateAbility('a');tick(sim,5,{fire:true});const burst=sim.drainEvents().filter(e=>e.type==='shot');assert.equal(burst.length,50);for(let i=1;i<burst.length;i++)near(burst[i].time-burst[i-1].time,.1);
  tick(sim,.95,{fire:true});const normal=sim.drainEvents().filter(e=>e.type==='shot');assert.ok(normal.length>=6&&normal.length<=7);for(let i=2;i<normal.length;i++)near(normal[i].time-normal[i-1].time,.15);assert.equal(sim.abilityState('a').activeRemaining,0);sim.dispose();
});

test('death cancels active/armed powers and respawning human control reapplies bonuses to the new body only',()=>{
  const {sim,unit}=fixture('tank');sim.activateAbility('a');unit.hp=0;sim.update(.05);assert.equal(unit.abilityArmed,false);assert.equal(unit.humanControlled,false);assert.equal(sim.abilityState('a'),null);
  tick(sim,5.3,null);const replacement=sim.controlledUnit('a');assert.ok(replacement&&replacement!==unit);assert.equal(replacement.humanControlled,true);assert.equal(replacement.maxHp,MILITARY_RULES[replacement.kind].health*3);assert.equal(replacement.abilityArmed,false);
  const rebuilt=sim.units.find(u=>u.id===unit.id);assert.equal(rebuilt.humanControlled,false);assert.equal(rebuilt.maxHp,MILITARY_RULES.tank.health);sim.dispose();
});

test('bombing runs reserve a finite projectile budget and reject overflow without spending cooldown',()=>{
  const players=Array.from({length:257},(_,i)=>({id:`pilot-${i}`,teamId:'blue',spawn:{x:i*5,z:-100}}));
  const world={seed:'bomb-budget',players,gameplay:{match:{players,localPlayerId:players[0].id},training:{units:players.map((p,i)=>({id:`heli-${i}`,ownerId:p.id,kind:'helicopter',x:i*5,z:0}))}}};
  const sim=createMilitarySimulation(world,{surfaceAt:()=>({type:'ground',height:0})});
  for(let i=0;i<256;i++){sim.possess(players[i].id,`heli-${i}`,{human:true});assert.equal(sim.activateAbility(players[i].id).ok,true);}
  assert.equal(sim.stats.projectiles,MILITARY_RULES.maxProjectiles);assert.equal(sim.stats.pendingProjectiles,256*7);sim.possess(players[256].id,'heli-256',{human:true});assert.equal(sim.activateAbility(players[256].id).code,'projectile-limit');assert.equal(sim.abilityState(players[256].id).ready,true);
  sim.release(players[0].id);assert.equal(sim.stats.projectiles,MILITARY_RULES.maxProjectiles-7);sim.dispose();assert.equal(sim.stats.projectiles,0);
});

test('queued barrage shells reserve the same finite projectile budget as flying shots',()=>{
  const {sim}=fixture('artillery');const aimAt={x:0,y:0,z:45};tick(sim,3,{aimAt});sim.activateAbility('a');tick(sim,.05,{fire:true,aimAt});assert.equal(sim.stats.projectiles,10);assert.equal(sim.stats.pendingProjectiles,9);tick(sim,.65);assert.equal(sim.stats.projectiles,10);assert.ok(sim.stats.pendingProjectiles>0&&sim.stats.pendingProjectiles<9);sim.dispose();assert.equal(sim.stats.projectiles,0);
});
