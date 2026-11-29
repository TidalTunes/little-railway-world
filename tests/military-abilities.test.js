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

test('infantry rapid fire triples the firing cadence, tightens spread and expires after five seconds',()=>{
  const normal=fixture(),rapid=fixture();normal.unit.nextShotAt=rapid.unit.nextShotAt=.05;assert.equal(rapid.sim.activateAbility('a').ok,true);assert.equal(rapid.sim.abilityState('a').activeRemaining,5);
  tick(normal.sim,.9,{fire:true});tick(rapid.sim,.9,{fire:true});const a=normal.sim.drainEvents().filter(e=>e.type==='shot'),b=rapid.sim.drainEvents().filter(e=>e.type==='shot');
  assert.equal(b.length,a.length*3);assert.ok(a.length>=6);const deviation=shots=>shots.reduce((sum,e)=>sum+Math.hypot(e.localForward.x,e.localForward.y),0)/shots.length;
  assert.ok(deviation(b)<deviation(a)*.55);tick(rapid.sim,4.2);assert.equal(rapid.sim.abilityState('a').activeRemaining,0);assert.ok(rapid.sim.abilityState('a').remaining>9);normal.sim.dispose();rapid.sim.dispose();
});

for(const kind of ['soldier','tank','artillery'])test(`${kind} ability cannot be renewed by switching and is canceled when leaving its body`,()=>{
  const {sim,unit}=fixture(kind);assert.equal(sim.activateAbility('a').ok,true);assert.equal(sim.activateAbility('a').code,'ability-cooldown');tick(sim,.5);
  const before=sim.abilityState('a').remaining;sim.possess('a','spare',{human:true});assert.equal(unit.abilityArmed,false);assert.equal(unit.abilityActiveUntil,0);sim.possess('a',unit.id,{human:true});near(sim.abilityState('a').remaining,before);assert.equal(sim.activateAbility('a').code,'ability-cooldown');
  tick(sim,MILITARY_ABILITIES[kind].cooldown);assert.equal(sim.abilityState('a').ready,true);sim.activateAbility('a');sim.release('a');assert.equal(unit.abilityArmed,false);assert.equal(unit.abilityActiveUntil,0);assert.equal(sim.abilityState('a'),null);sim.dispose();
});

test('piercing round travels through several enemies, deals double damage once each and leaves allies unharmed',()=>{
  const {sim,unit}=fixture('tank',{targets:[target('first',15),target('friend',23,'tank','a'),target('second',32)]});for(const u of sim.units.filter(u=>['first','friend','second'].includes(u.id)))u.y=.6;
  assert.equal(sim.activateAbility('a').ok,true);tick(sim,.05,{fire:true});const shot=sim.drainEvents().find(e=>e.type==='shot');assert.equal(shot.projectile,'piercing');assert.equal(shot.ability,'piercing');assert.ok(shot.to.z>100);assert.equal(unit.abilityArmed,false);
  const first=sim.units.find(u=>u.id==='first'),second=sim.units.find(u=>u.id==='second'),friend=sim.units.find(u=>u.id==='friend');assert.equal(second.hp,28,'a remote target is not hit before the projectile arrives');
  tick(sim,.45);near(first.hp,18);near(second.hp,18);near(friend.hp,28);const impacts=sim.drainEvents().filter(e=>e.type==='impact'&&e.projectileId===shot.projectileId);assert.equal(impacts.filter(e=>e.hit).length,2);assert.ok(impacts.filter(e=>e.hit).every(e=>!e.terminal));assert.ok(impacts.some(e=>e.terminal));sim.dispose();
});

test('piercing is stopped by scenery and checks targets at their current positions during flight',()=>{
  const wall={kind:'house',buildingType:'wall',x:0,z:24,y:0,width:12,depth:2,height:5};const {sim}=fixture('tank',{targets:[target('near',15),target('far',35)],placements:[wall]});for(const u of sim.units.filter(u=>u.ownerId==='b'))u.y=.6;
  sim.activateAbility('a');tick(sim,.05,{fire:true});tick(sim,.4);near(sim.units.find(u=>u.id==='near').hp,18);near(sim.units.find(u=>u.id==='far').hp,28);sim.dispose();
  const moving=fixture('tank',{targets:[target('moving',60)]});const enemy=moving.sim.units.find(u=>u.id==='moving');enemy.y=.6;moving.sim.activateAbility('a');tick(moving.sim,.05,{fire:true});enemy.x=8;tick(moving.sim,.5);near(enemy.hp,28);moving.sim.dispose();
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
  const impacts=sim.drainEvents().filter(e=>e.type==='impact'&&e.ability==='helix');assert.equal(impacts.length,2);assert.ok(impacts.every(e=>e.position.z<15&&e.time<shots[0].duration&&e.terminal));near(sim.units.find(u=>u.id==='enemy').hp,28);sim.dispose();
});

test('projectile curves use the same caller-owned buffer and start/end at their declared endpoints',()=>{
  const path={localFrom:{x:0,y:3,z:0},localTo:{x:20,y:1,z:30},helixRadius:.6,helixPhase:0,helixTurns:3},out={};assert.equal(militaryProjectileLocalPoint(path,0,out),out);assert.deepEqual(out,path.localFrom);militaryProjectileLocalPoint(path,1,out);for(const key of ['x','y','z'])near(out[key],path.localTo[key]);assert.equal(MILITARY_CONTROL_BONUS.health,3);assert.equal(MILITARY_CONTROL_BONUS.speed,1.5);
});

test('five seconds of rapid fire sustain twenty shots per second and return to the normal interval',()=>{
  const {sim,unit}=fixture();unit.nextShotAt=.05;sim.activateAbility('a');tick(sim,5,{fire:true});const burst=sim.drainEvents().filter(e=>e.type==='shot');assert.equal(burst.length,100);for(let i=1;i<burst.length;i++)near(burst[i].time-burst[i-1].time,.05);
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
