import test from 'node:test';
import assert from 'node:assert/strict';
import {createMilitarySimulation,MILITARY_RULES} from '../src/military-simulation.js';
import {getMilitaryForward,getMilitaryMuzzle,MILITARY_WEAPONS} from '../src/military-kinematics.js';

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

for(const kind of ['tank','artillery'])test(`${kind} projectile converges on the crosshair point rather than traveling past empty ground`,()=>{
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
  tick(f.sim,.05,()=>aim(f.sim,point,{fire:true}));tick(f.sim,1,()=>aim(f.sim,point));assert.ok(Math.abs(enemy.hp-(enemy.maxHp-MILITARY_RULES[kind].attack))<1e-8);f.sim.dispose();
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

test('infantry has doubled cadence, half damage, long reach and bounded ADS spread',()=>{
  assert.equal(MILITARY_RULES.soldier.interval,.45);assert.equal(MILITARY_RULES.soldier.attack,.5);assert.equal(MILITARY_RULES.soldier.range,55);
  function run(ads){
    const f=fixture([at('soldier')]),unit=f.sim.units.find(u=>u.id==='soldier'),point={x:0,y:2,z:40};f.sim.possess('teal','soldier');
    const control=fire=>f.sim.setDirectControl('teal',{aimYaw:0,aimAt:point,aim:ads,fire});tick(f.sim,3,()=>control(false));f.sim.drainEvents();
    const nominal=getMilitaryForward(unit);tick(f.sim,4.5,()=>control(true));const shots=f.sim.drainEvents().filter(e=>e.type==='shot');
    assert.ok(shots.length>=10);assert.equal(unit.shotSequence,shots.length);assert.equal(unit.lastShotAt,shots.at(-1).time);
    const angles=shots.map(e=>Math.acos(Math.min(1,e.forward.x*nominal.x+e.forward.y*nominal.y+e.forward.z*nominal.z)));
    const maximum=ads?MILITARY_RULES.soldier.aimSpread:MILITARY_RULES.soldier.spread;
    assert.ok(angles.every(angle=>angle<=maximum+1e-8));assert.ok(angles.some(angle=>angle>maximum*.6));assert.ok(shots.every(e=>e.duration<.24&&e.duration>.15));f.sim.dispose();return Math.max(...angles);
  }
  assert.ok(run(false)>run(true)*4,'aiming tightens the same bounded cone');
});

test('sprint animation state follows actual infantry sprint input and aiming cancels sprint',()=>{
  const f=fixture([at('soldier')]),unit=f.sim.units.find(u=>u.id==='soldier');f.sim.possess('teal','soldier');
  tick(f.sim,.5,()=>f.sim.setDirectControl('teal',{forward:1,aimYaw:0,sprint:true}));assert.equal(unit.sprinting,true);assert.ok(unit.speed>MILITARY_RULES.soldier.speed);
  tick(f.sim,.5,()=>f.sim.setDirectControl('teal',{forward:1,aimYaw:0,sprint:true,aim:true}));assert.equal(unit.sprinting,false);assert.equal(unit.speed,MILITARY_RULES.soldier.speed);f.sim.dispose();
});

test('heavy tanks reach a higher cruise speed through slow acceleration rather than a speed snap',()=>{
  assert.equal(MILITARY_RULES.tank.range,110);assert.equal(MILITARY_RULES.artillery.range,130);assert.equal(MILITARY_RULES.tank.speed,6);
  const f=fixture([at('tank')]),unit=f.sim.units.find(u=>u.id==='tank');f.sim.possess('teal','tank');
  tick(f.sim,1,()=>f.sim.setDirectControl('teal',{forward:1,aimYaw:0}));assert.ok(unit.speed>1.2&&unit.speed<=1.25+.001);assert.ok(unit.z<1);
  tick(f.sim,5,()=>f.sim.setDirectControl('teal',{forward:1,aimYaw:0}));assert.equal(unit.speed,6);assert.ok(unit.z>18);f.sim.dispose();
});

test('helicopter has camera-relative strafe, smooth reversal and fixed altitude',()=>{
  assert.equal(MILITARY_RULES.helicopter.speed,12);
  const f=fixture([at('helicopter')]),unit=f.sim.units.find(u=>u.id==='helicopter');f.sim.possess('teal','helicopter');
  tick(f.sim,1,()=>f.sim.setDirectControl('teal',{right:1,aimYaw:0,aimPitch:0}));assert.ok(unit.x<-1.8);assert.ok(Math.abs(unit.z)<.001);assert.ok(Math.abs(unit.heading)<.001);assert.ok(unit.roll>.01);assert.equal(unit.y,5);assert.ok(unit.speed<=4+.001);
  const previous=unit.velocityX;f.sim.setDirectControl('teal',{right:-1,aimYaw:0,aimPitch:0});f.sim.update(.05);assert.ok(unit.velocityX<0,'reversing input does not snap lateral velocity');assert.ok(unit.velocityX-previous<=.201);
  tick(f.sim,2.5,()=>f.sim.setDirectControl('teal',{forward:-1,aimYaw:0,aimPitch:0}));assert.ok(unit.z<-5);assert.ok(Math.abs(unit.heading)<.001);assert.equal(unit.y,5);f.sim.dispose();
});

test('fixed twin helicopter guns fire rapidly along the current airframe even before a commanded turn finishes',()=>{
  const f=fixture([at('helicopter')]),unit=f.sim.units.find(u=>u.id==='helicopter');f.sim.possess('teal','helicopter');tick(f.sim,1);f.sim.drainEvents();
  const heading=unit.heading;f.sim.setDirectControl('teal',{aimYaw:Math.PI,aimPitch:0,fire:true});f.sim.update(.05);
  const first=f.sim.drainEvents().find(e=>e.type==='shot');assert.ok(first,'trigger is not blocked waiting for alignment');assert.ok(Math.abs(unit.heading-heading)<.15);assert.ok(first.forward.z>.9,'the bullet follows the unfinished physical turn');assert.equal(unit.aimYaw,0);assert.equal(unit.elevation,0);
  tick(f.sim,2,()=>f.sim.setDirectControl('teal',{aimYaw:0,aimPitch:0}));f.sim.drainEvents();
  const origins=[];tick(f.sim,1,()=>{f.sim.setDirectControl('teal',{aimYaw:0,aimPitch:0,fire:true});});
  const shots=f.sim.drainEvents().filter(e=>e.type==='shot');assert.ok(shots.length>=13&&shots.length<=14,'75ms scheduling does not round down to ten shots per second');
  assert.ok(shots.every(e=>e.projectile==='tracer'&&e.arcHeight===0&&e.duration<.4));assert.equal(MILITARY_RULES.helicopter.splash,0);assert.equal(MILITARY_RULES.helicopter.attack,.35);
  for(const shot of shots)origins.push(Math.sign(shot.localFrom.x));assert.ok(origins.every((side,index)=>index===0||side!==origins[index-1]),'muzzles alternate without rotating the airframe');f.sim.dispose();
});

test('artillery preview is read-only and matches the fired curved path and splash at long range',()=>{
  const f=fixture([at('artillery')]),unit=f.sim.units.find(u=>u.id==='artillery'),point={x:15,y:0,z:90};f.sim.possess('teal','artillery');
  tick(f.sim,5,()=>aim(f.sim,point));f.sim.drainEvents();const before=JSON.stringify(unit),stats=f.sim.stats,preview=f.sim.aimPreview('teal');
  assert.ok(preview.valid);assert.equal(preview.splash,MILITARY_RULES.artillery.splash);assert.ok(preview.arcHeight>30);assert.ok(Math.hypot(preview.to.x-point.x,preview.to.y-point.y,preview.to.z-point.z)<.03);
  for(let i=0;i<10;i++)assert.deepEqual(f.sim.aimPreview('teal'),preview);assert.equal(JSON.stringify(unit),before);assert.deepEqual(f.sim.stats,stats);assert.deepEqual(f.sim.drainEvents(),[]);
  tick(f.sim,.05,()=>aim(f.sim,point,{fire:true}));const shot=f.sim.drainEvents().find(e=>e.type==='shot');assert.ok(shot);
  for(const key of ['from','to','localFrom','localTo'])for(const axis of ['x','y','z'])assert.ok(Math.abs(preview[key][axis]-shot[key][axis])<1e-7,`${key}.${axis}`);
  assert.equal(shot.arcHeight,preview.arcHeight);assert.equal(f.sim.aimPreview('missing'),null);f.sim.dispose();
});

test('artillery preview marks its blind radius invalid and caps distant requested ground to range',()=>{
  const f=fixture([at('artillery')]);f.sim.possess('teal','artillery');
  f.sim.setDirectControl('teal',{aimAt:{x:0,y:0,z:1},aimYaw:0});assert.equal(f.sim.aimPreview('teal').valid,false);
  const point={x:0,y:0,z:190};tick(f.sim,5,()=>aim(f.sim,point));const preview=f.sim.aimPreview('teal');assert.equal(preview.valid,true);assert.ok(Math.abs(preview.aimAt.z-130)<.01);assert.ok(Math.abs(preview.to.z-130)<.01);f.sim.dispose();
});

test('fixed twin gun kinematics ignore legacy weapon articulation and use static twenty-five-unit convergence',()=>{
  const base={kind:'helicopter',x:1,y:5,z:2,heading:.8,pitch:.3,roll:.1,shotSequence:0},legacy={...base,aimYaw:1.1,elevation:.65};
  assert.deepEqual(getMilitaryForward(legacy),getMilitaryForward(base));assert.deepEqual(getMilitaryMuzzle(legacy),getMilitaryMuzzle(base));assert.equal(MILITARY_WEAPONS.helicopter.fixed,true);
  const left={kind:'helicopter',shotSequence:0},right={kind:'helicopter',shotSequence:1},lm=getMilitaryMuzzle(left),rm=getMilitaryMuzzle(right),lf=getMilitaryForward(left),rf=getMilitaryForward(right);
  assert.equal(lm.x,-.46);assert.equal(rm.x,.46);assert.ok(lf.x>0&&rf.x<0);assert.ok(Math.abs(lm.x+lf.x/lf.z*25)<1e-8);assert.ok(Math.abs(rm.x+rf.x/rf.z*25)<1e-8);
});

test('a fixed aircraft gun keeps full bullet range when the camera target is behind its unfinished turn',()=>{
  const f=fixture([at('helicopter')]),unit=f.sim.units.find(u=>u.id==='helicopter');f.sim.possess('teal','helicopter');tick(f.sim,1);f.sim.drainEvents();
  f.sim.setDirectControl('teal',{aimYaw:Math.PI,aimAt:{x:0,y:5.4,z:-10},fire:true});f.sim.update(.05);
  const shot=f.sim.drainEvents().find(e=>e.type==='shot');assert.ok(shot);assert.ok(shot.forward.z>.9);assert.ok(Math.hypot(shot.to.x-shot.from.x,shot.to.y-shot.from.y,shot.to.z-shot.from.z)>70);assert.equal(unit.aimYaw,0);assert.equal(unit.elevation,0);f.sim.dispose();
});

for(const kind of ['soldier','tank','artillery','helicopter'])test(`${kind} latches a render-frame press and release before the next simulation tick`,()=>{
  const f=fixture([at(kind)]),unit=f.sim.units.find(u=>u.id===kind),point={x:0,y:kind==='helicopter'?5.4:1,z:kind==='artillery'?40:20};f.sim.possess('teal',kind);
  tick(f.sim,4,()=>aim(f.sim,point));f.sim.drainEvents();
  f.sim.setDirectControl('teal',{aimYaw:0,aimAt:point,fire:true});f.sim.setDirectControl('teal',{aimYaw:0,aimAt:point,fire:false});f.sim.update(.05);
  assert.equal(f.sim.drainEvents().filter(e=>e.type==='shot').length,1,'a single pulse survives render/simulation timing');assert.equal(unit.triggerQueuedUntil,0);
  tick(f.sim,1,()=>aim(f.sim,point));assert.equal(f.sim.drainEvents().filter(e=>e.type==='shot').length,0,'released trigger never repeats');f.sim.dispose();
});

for(const kind of ['tank','artillery'])test(`${kind} buffers a short click until its newly requested barrel direction aligns`,()=>{
  const f=fixture([at(kind)]),unit=f.sim.units.find(u=>u.id===kind),distance=kind==='artillery'?40:20,old={x:0,y:1,z:distance},next={x:distance*Math.sin(.35),y:1,z:distance*Math.cos(.35)};f.sim.possess('teal',kind);
  tick(f.sim,4,()=>aim(f.sim,old));f.sim.drainEvents();
  f.sim.setDirectControl('teal',{aimYaw:0,aimAt:next,fire:true});f.sim.setDirectControl('teal',{aimYaw:0,aimAt:next,fire:false});f.sim.update(.05);
  assert.equal(f.sim.drainEvents().filter(e=>e.type==='shot').length,0,'the gun does not fire before aligning');
  tick(f.sim,.75,()=>aim(f.sim,next));const shots=f.sim.drainEvents().filter(e=>e.type==='shot');assert.equal(shots.length,1);assert.ok(Math.hypot(shots[0].to.x-next.x,shots[0].to.z-next.z)<distance*Math.tan(MILITARY_WEAPONS[kind].tolerance)+.03,'the delayed shot respects the existing barrel alignment tolerance');assert.equal(unit.triggerQueuedUntil,0);
  tick(f.sim,4,()=>aim(f.sim,next));assert.equal(f.sim.drainEvents().filter(e=>e.type==='shot').length,0);f.sim.dispose();
});

test('heavy trigger buffers expire, reject invalid targets and do not queue through long reloads',()=>{
  const f=fixture([at('artillery')]),unit=f.sim.units.find(u=>u.id==='artillery'),point={x:0,y:0,z:40};f.sim.possess('teal','artillery');tick(f.sim,4,()=>aim(f.sim,point));f.sim.drainEvents();
  unit.nextShotAt=f.sim.elapsed+2;f.sim.setDirectControl('teal',{aimYaw:0,aimAt:point,fire:true});f.sim.setDirectControl('teal',{aimYaw:0,aimAt:point,fire:false});tick(f.sim,3,()=>aim(f.sim,point));assert.equal(f.sim.drainEvents().filter(e=>e.type==='shot').length,0,'a reload-time tap is discarded');
  f.sim.setDirectControl('teal',{aimYaw:0,aimAt:{x:0,y:0,z:1},fire:true});f.sim.setDirectControl('teal',{aimYaw:0,aimAt:{x:0,y:0,z:1},fire:false});f.sim.update(.05);assert.equal(unit.triggerQueuedUntil,0,'blind-radius target cancels a queued click');
  tick(f.sim,4,()=>aim(f.sim,point));f.sim.drainEvents();const rear={x:0,y:0,z:-40};f.sim.setDirectControl('teal',{aimYaw:Math.PI,aimAt:rear,fire:true});f.sim.setDirectControl('teal',{aimYaw:Math.PI,aimAt:rear,fire:false});tick(f.sim,4,()=>f.sim.setDirectControl('teal',{aimYaw:Math.PI,aimAt:rear,fire:false}));assert.equal(f.sim.drainEvents().filter(e=>e.type==='shot').length,0,'a long turn does not shoot after the short buffer expires');f.sim.dispose();
});

test('changing possession or explicit cancellation clears a queued shot',()=>{
  const f=fixture([at('tank'),at('artillery','artillery','teal',{x:10,z:0})]),tank=f.sim.units.find(u=>u.id==='tank'),point={x:5,y:1,z:20};f.sim.possess('teal','tank');tick(f.sim,2);f.sim.drainEvents();
  f.sim.setDirectControl('teal',{aimYaw:0,aimAt:point,fire:true});assert.ok(tank.triggerQueuedUntil>f.sim.elapsed);f.sim.possess('teal','artillery');assert.equal(tank.triggerQueuedUntil,0);
  f.sim.possess('teal','tank');tick(f.sim,2,()=>aim(f.sim,point));f.sim.drainEvents();assert.equal(f.sim.stats.shots,0);
  f.sim.setDirectControl('teal',{aimYaw:0,aimAt:point,fire:true});f.sim.setDirectControl('teal',{aimYaw:0,aimAt:point,fire:false,cancelFire:true});f.sim.update(.05);assert.equal(f.sim.drainEvents().filter(e=>e.type==='shot').length,0);assert.equal(tank.triggerQueuedUntil,0);f.sim.dispose();
});
