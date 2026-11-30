import test from 'node:test';
import assert from 'node:assert/strict';
import {createTpsCameraState,TPS_CAMERA} from '../src/tps-camera.js';
import {createWalkingPlayer} from '../src/walking-player.js';
import {Group,Vector3} from 'three';
const soldier={id:'one',kind:'soldier',shotSequence:0};
const advance=(camera,unit,input,seconds=1)=>{let result;for(let i=0;i<seconds*120;i++)result=camera.update(unit,1/120,input);return result;};

test('held sights blend smoothly tighter than firing alone and smoothly release',()=>{
  for(const kind of ['soldier','tank','helicopter']){
    const unit={...soldier,kind},camera=createTpsCameraState();let start=camera.update(unit,0),first=camera.update(unit,1/60,{aim:true});
    assert.ok(first.fov<start.fov&&first.fov>TPS_CAMERA[kind].aim.fov);assert.ok(first.distance<start.distance);
    const full=advance(camera,unit,{aim:true});assert.ok(Math.abs(full.fov-TPS_CAMERA[kind].aim.fov)<.001);
    const release=camera.update(unit,1/60,{});assert.ok(release.fov>full.fov&&release.fov<54);
    const fire=advance(camera,unit,{fire:true});assert.ok(fire.fov>full.fov+4&&fire.fov<50);
  }
});

test('camera transitions converge identically at 30 and 120 fps and zero-time refreshes preserve them',()=>{
  const a=createTpsCameraState(),b=createTpsCameraState();let x,y;
  for(let i=0;i<30;i++)x=a.update(soldier,1/30,{aim:true});for(let i=0;i<120;i++)y=b.update(soldier,1/120,{aim:true});
  assert.ok(Math.abs(x.blend-y.blend)<1e-10);for(let i=0;i<20;i++)assert.deepEqual(a.update(soldier,0),x);
});

test('artillery toggles overhead independently of held button and resets on unit switch',()=>{
  const camera=createTpsCameraState(),unit={...soldier,kind:'artillery'};
  assert.equal(camera.update(unit,1/60,{aimPressed:true,aim:true}).overhead,true);
  let top=advance(camera,unit,{});assert.ok(top.top>.999);assert.equal(top.overhead,true);
  const descending=camera.update(unit,1/60,{aimPressed:true});assert.equal(descending.overhead,false);assert.ok(descending.top>0&&descending.top<top.top);
  assert.equal(camera.update({...soldier,id:'next'},0).overhead,false);
});

test('shot recoil is bounded, single-triggered, settles and respects reduced motion on render refreshes',()=>{
  const camera=createTpsCameraState(),unit={...soldier};camera.update(unit,0);
  unit.shotSequence=1;const shot=camera.update(unit,0);assert.ok(shot.recoil>0&&shot.recoil<.01);assert.equal(camera.update(unit,0).recoil,shot.recoil);
  assert.ok(advance(camera,unit,{}).recoil<.000001);
  unit.shotSequence=2;assert.equal(camera.update(unit,0,{},true).recoil,0);assert.equal(camera.update(unit,0).recoil,0);
});

test('artillery targeting camera sits up and behind the carriage with a clear view of its firing range',t=>{
  const world={outline:[[-100,-100],[100,-100],[100,100],[-100,100]],mountains:[],rivers:[],lines:[],stations:[],placements:[],river:{points:[],width:0,y:-1.2}};
  const walker=createWalkingPlayer(new Group(),world);t.after(()=>walker.dispose());const unit={id:'art',kind:'artillery',x:0,y:0,z:0,heading:0};
  walker.followUnit(unit,0);walker.followUnit(unit,1/60,{aimPressed:true});for(let i=0;i<120;i++)walker.followUnit(unit,1/60,{});
  assert.ok(walker.camera.position.y>19&&walker.camera.position.y<21);
  assert.ok(walker.camera.position.z<-15&&walker.camera.position.z>-17,'camera remains behind the gun');
  const direction=walker.camera.getWorldDirection(new Vector3());assert.ok(direction.y<-.4&&direction.y>-.5,'moderate downward angle preserves terrain depth');
  assert.ok(walker.cameraTarget.z>21&&walker.cameraTarget.z<23);assert.equal(walker.overhead,true);
  for(const z of [0,10,80]){const screen=new Vector3(0,z===0?.8:0,z).project(walker.camera);assert.ok(Math.abs(screen.y)<1,`gun/range point ${z} fits in the targeting view`);}
});

test('elevated artillery targeting follows the viewing heading and stays steady as the turret aims',t=>{
  const world={outline:[[-100,-100],[100,-100],[100,100],[-100,100]],mountains:[],rivers:[],lines:[],stations:[],placements:[],river:{points:[],width:0,y:-1.2}};
  const walker=createWalkingPlayer(new Group(),world);t.after(()=>walker.dispose());const unit={id:'art',kind:'artillery',x:0,y:0,z:0,heading:Math.PI/2};
  walker.followUnit(unit,0);walker.followUnit(unit,1/60,{aimPressed:true});for(let i=0;i<240;i++)walker.followUnit(unit,1/60,{});
  assert.ok(walker.camera.position.x<-15);assert.ok(Math.abs(walker.camera.position.z)<.001);
  const before=walker.camera.position.clone();unit.aimYaw=.6;unit.elevation=.8;unit.shotSequence=1;walker.followUnit(unit,0,{fire:true});
  assert.ok(walker.camera.position.distanceTo(before)<1e-6,'aiming and firing cannot displace the targeting ray');
});

test('sustained helicopter gunfire leaves the camera stable while keeping its aiming transition',()=>{
  const camera=createTpsCameraState(),unit={...soldier,kind:'helicopter'};camera.update(unit,0);
  for(let i=0;i<120;i++){unit.shotSequence++;const pose=camera.update(unit,1/60,{fire:true});assert.equal(pose.recoil,0);assert.equal(Math.abs(pose.yawKick),0);}
  assert.ok(camera.blend>.37&&camera.blend<.39);
});

test('overhead artillery firing never changes the targeting camera or kicks the cursor off its landing point',()=>{
  const camera=createTpsCameraState(),unit={...soldier,kind:'artillery'};camera.update(unit,0,{aimPressed:true});
  const before=advance(camera,unit,{},4);
  for(let i=0;i<120;i++){
    unit.shotSequence++;const after=camera.update(unit,1/60,{fire:true});
    assert.equal(after.recoil,0);assert.equal(after.yawKick,0);assert.equal(after.blend,0);
    for(const key of ['distance','height','shoulder','fov'])assert.ok(Math.abs(before[key]-after[key])<1e-8,key);
  }
});

test('Ram Rush rumble follows speed, settles, stays cosmetic and respects reduced motion',()=>{
  const camera=createTpsCameraState(),unit={id:'rush',kind:'tank',hp:84,speed:24,rushRemaining:3};
  camera.update(unit,0);const pose=advance(camera,unit,{},.5);
  assert.ok(Math.abs(pose.rumbleX)>0&&Math.abs(pose.rumbleX)<=.028);
  assert.ok(Math.abs(pose.rumbleY)<=.018&&Math.abs(pose.rumbleRoll)<=.0022);
  assert.equal(pose.recoil,0);assert.equal(Math.abs(pose.yawKick),0);
  for(let i=0;i<20;i++)assert.deepEqual(camera.update(unit,0),pose,'zero-time render refreshes cannot advance rumble');
  const reduced=camera.update(unit,0,{},true);
  for(const key of ['rumbleX','rumbleY','rumbleRoll'])assert.equal(Math.abs(reduced[key]),0);
  camera.update(unit,0,{},false);unit.rushRemaining=0;
  const settled=advance(camera,unit,{});
  for(const key of ['rumbleX','rumbleY','rumbleRoll'])assert.ok(Math.abs(settled[key])<1e-7);
  const switched=camera.update({...unit,id:'next',kind:'helicopter',rushRemaining:3},0);
  for(const key of ['rumbleX','rumbleY','rumbleRoll'])assert.equal(Math.abs(switched[key]),0);
});

test('Ram Rush vibration is frame-rate independent and cannot drift the aiming direction',t=>{
  const unit={id:'tank',kind:'tank',hp:84,x:0,y:0,z:0,heading:.3,speed:24,rushRemaining:3};
  const a=createTpsCameraState(),b=createTpsCameraState();let low,high;
  for(let i=0;i<30;i++)low=a.update(unit,1/30);
  for(let i=0;i<120;i++)high=b.update(unit,1/120);
  for(const key of ['rumbleX','rumbleY','rumbleRoll'])assert.ok(Math.abs(low[key]-high[key])<1e-10);
  const world={outline:[[-100,-100],[100,-100],[100,100],[-100,100]],mountains:[],rivers:[],lines:[],stations:[],placements:[],river:{points:[],width:0,y:-1.2}};
  const walker=createWalkingPlayer(new Group(),world);t.after(()=>walker.dispose());walker.followUnit(unit,0);
  const direction=walker.camera.getWorldDirection(new Vector3()),position=walker.camera.position.clone();
  for(let i=0;i<120;i++){
    walker.followUnit(unit,1/60);
    assert.ok(walker.camera.getWorldDirection(new Vector3()).dot(direction)>1-1e-10);
    assert.ok(walker.camera.position.distanceTo(position)<.035);
  }
});

test('leaving control or dying clears rush vibration even during zero-time view refreshes',()=>{
  const camera=createTpsCameraState(),unit={id:'rush',kind:'tank',hp:84,speed:24,rushRemaining:3};
  advance(camera,unit,{},.5);camera.leave();unit.rushRemaining=0;
  for(let i=0;i<20;i++)for(const key of ['rumbleX','rumbleY','rumbleRoll'])assert.equal(Math.abs(camera.update(unit,0)[key]),0);
  unit.rushRemaining=3;advance(camera,unit,{},.5);unit.hp=0;
  for(const key of ['rumbleX','rumbleY','rumbleRoll'])assert.equal(Math.abs(camera.update(unit,0)[key]),0);
});


test('founders keep a centered exploration camera and can swing without entering gun sights',t=>{
  const camera=createTpsCameraState(),unit={id:'founder',kind:'soldier',founder:true,x:0,y:0,z:0,heading:0,hp:2};
  const start=camera.update(unit,0),held=advance(camera,unit,{aim:true,fire:true});
  assert.deepEqual(held,start);assert.equal(held.shoulder,0);assert.equal(held.blend,0);
  const world={outline:[[-100,-100],[100,-100],[100,100],[-100,100]],mountains:[],rivers:[],lines:[],stations:[],placements:[],river:{points:[],width:0,y:-1.2}};
  const walker=createWalkingPlayer(new Group(),world);t.after(()=>walker.dispose());walker.followUnit(unit,0);
  walker.followUnit(unit,1/60,{swing:true});assert.equal(walker.stats.swings,1);assert.ok(walker.swingRemaining>.5);
  for(let i=0;i<120;i++){walker.followUnit(unit,1/60,{swing:true});walker.followUnit(unit,0);}
  assert.equal(walker.stats.swings,1,'render refreshes and held clicks cannot repeatedly chop');assert.equal(walker.swingRemaining,0);
  walker.followUnit(unit,1/60,{});walker.followUnit(unit,1/60,{swing:true});assert.equal(walker.stats.swings,2);
  walker.followUnit({...unit,id:'infantry',founder:false},1/60,{swing:true});assert.equal(walker.swingRemaining,0);assert.equal(walker.stats.swings,2,'combat infantry cannot harvest');
});
