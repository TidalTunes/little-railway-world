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

test('overhead artillery camera remains finite and looks at the range rather than beneath the gun',t=>{
  const world={outline:[[-100,-100],[100,-100],[100,100],[-100,100]],mountains:[],rivers:[],lines:[],stations:[],placements:[],river:{points:[],width:0,y:-1.2}};
  const walker=createWalkingPlayer(new Group(),world);t.after(()=>walker.dispose());const unit={id:'art',kind:'artillery',x:0,y:0,z:0,heading:0};
  walker.followUnit(unit,0);walker.followUnit(unit,1/60,{aimPressed:true});for(let i=0;i<120;i++)walker.followUnit(unit,1/60,{});
  assert.ok(walker.camera.position.y>90);assert.ok(walker.camera.getWorldDirection(new Vector3()).y<-.95);assert.ok(walker.cameraTarget.z>45);assert.equal(walker.overhead,true);
});
