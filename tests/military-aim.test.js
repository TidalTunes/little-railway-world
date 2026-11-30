import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,Ray,Vector3} from 'three';
import {createMilitaryAim} from '../src/military-aim.js';
import {createWalkingPlayer} from '../src/walking-player.js';
import {createRailCollisionWorld} from '../src/rail-collision.js';
import {surfaceChartCoordinates,surfaceFrame,surfacePoint,surfaceOffset} from '../src/world-surface.js';

const world={outline:[[-100,-100],[100,-100],[100,100],[-100,100]],mountains:[],rivers:[],lines:[],stations:[],placements:[],river:{points:[],width:0,y:-1.2}};
const shooter={id:'player',ownerId:'teal',kind:'soldier',x:0,y:0,z:0,hp:6,radius:.24};
const toward=(from,to)=>new Ray(new Vector3(...from),new Vector3(...to).sub(new Vector3(...from)).normalize());
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);

test('crosshair picks the exact visible hull point rather than snapping to its centre',()=>{
  const pick=createMilitaryAim(world),enemy={id:'target',kind:'tank',x:0,y:0,z:10,hp:28,radius:1.35};
  const ray=toward([2,1.1,-5],[.6,.8,9]),result=pick({ray,unit:shooter,units:[shooter,enemy],range:20});
  assert.equal(result.hit,'unit');assert.equal(result.unitId,enemy.id);
  const point=new Vector3(result.point.x,result.point.y,result.point.z);assert.ok(ray.distanceToPoint(point)<1e-8);
  near((result.point.x/1.41)**2+((result.point.y-.55)/.61)**2+((result.point.z-10)/1.41)**2,1);assert.ok(result.point.x>.5&&result.point.y>.7,'the aim point retains the crosshair offset');
});

test('near cover, ground and allied bodies occlude targets behind them',()=>{
  const pick=createMilitaryAim(world),enemy={id:'target',kind:'tank',x:0,y:0,z:10,hp:28,radius:1.35};
  const ray=toward([0,.8,-3],[0,.8,10]),cover={id:'wall',kind:'rock',x:0,y:0,z:4,scale:1,height:2,collisionRadius:1};
  const blocked=pick({ray,unit:shooter,units:[shooter,enemy],placements:[cover],range:20});
  assert.equal(blocked.hit,'obstacle');near(blocked.point.z,3);
  const ally={...enemy,id:'ally',ownerId:'teal',z:5};
  const first=pick({ray,unit:shooter,units:[shooter,enemy,ally],range:20});assert.equal(first.unitId,'ally');
  const ground=pick({ray:toward([0,2,-3],[0,0,4]),unit:shooter,units:[enemy],range:20});
  assert.equal(ground.hit,'terrain');near(ground.point.y,0);near(ground.point.z,4);
});

test('airborne targets and empty sky remain on the camera ray',()=>{
  const pick=createMilitaryAim(world),enemy={id:'air',kind:'helicopter',x:1,y:5,z:10,hp:18,radius:.9};
  const ray=toward([0,1,-3],[1,5.5,10]),result=pick({ray,unit:shooter,units:[enemy],range:18});
  assert.equal(result.unitId,'air');assert.ok(result.point.y>5);
  const sky=pick({ray:toward([-.4,1,-3],[-.4,8,10]),unit:shooter,units:[],range:9});
  assert.equal(sky.hit,'range');assert.ok(sky.point.y>3);
  near(new Vector3(sky.point.x,sky.point.y,sky.point.z).distanceTo(new Vector3(0,.5,0)),9);
});

test('artillery keeps a distant cursor ground point so the weapon can clamp it onto its range circle',()=>{
  const pick=createMilitaryAim(world),unit={...shooter,kind:'artillery'},ray=toward([0,54,0],[0,0,70]);
  const bounded=pick({ray,unit,range:50});assert.equal(bounded.hit,'range');
  const ground=pick({ray,unit,range:50,groundBeyondRange:true});assert.equal(ground.hit,'terrain');near(ground.point.z,70);near(ground.point.y,0);
});

test('artillery ground designation stays continuous across units and scenery silhouettes',()=>{
  const pick=createMilitaryAim(world),unit={...shooter,kind:'artillery'},target={id:'target',kind:'tank',x:0,y:0,z:25,hp:28,radius:1.35};
  const placements=[{id:'rock',kind:'rock',x:0,y:0,z:25,scale:1,height:2,collisionRadius:2}];
  for(let x=-3;x<=3;x+=.1){
    const result=pick({ray:toward([0,40,0],[x,0,25]),unit,units:[target],placements,range:50,groundBeyondRange:true,terrainOnly:true});
    assert.equal(result.hit,'terrain');assert.equal(result.unitId,null);near(result.point.x,x);near(result.point.y,0);near(result.point.z,25);
  }
});

test('globe crosshair picking uses the same rigid local space through the longitude seam',()=>{
  const globe={...world,surface:{type:'sphere',radius:1600,complete:true,origin:{longitude:0,latitude:0},projection:{type:'equirectangular',radius:1600,centralLongitude:0,centralLatitude:0}}};
  const start=surfaceChartCoordinates(globe,179.999,75),unit={...shooter,...start},enemy={id:'target',kind:'tank',...surfaceOffset(globe,start.x,start.z,8,0),y:0,hp:28,radius:1.35};
  const frame=surfaceFrame(globe,start.x,start.z).setPosition(surfacePoint(globe,start.x,0,start.z));
  const from=new Vector3(-3,1,-.4).applyMatrix4(frame),to=surfacePoint(globe,enemy.x,.7,enemy.z),ray=new Ray(from,to.clone().sub(from).normalize());
  const result=createMilitaryAim(globe)({ray,unit,units:[enemy],range:14});assert.equal(result.unitId,'target');
  assert.ok(ray.distanceToPoint(surfacePoint(globe,result.point.x,result.point.y,result.point.z))<1e-7);
});

test('possessed camera changes its sightline when looking, not when the chassis turns',t=>{
  const player=createWalkingPlayer(new Group(),world);t.after(()=>player.dispose());const unit={...shooter,heading:0};player.followUnit(unit,0);
  const before=player.camera.getWorldDirection(new Vector3());
  player.followUnit(unit,1/60,{lookX:.5,lookY:.2});const aimed=player.camera.getWorldDirection(new Vector3());assert.ok(aimed.distanceTo(before)>.4);
  unit.heading=-2;player.followUnit(unit,1/60);assert.ok(player.camera.getWorldDirection(new Vector3()).distanceTo(aimed)<1e-8);
  const torso=new Vector3(unit.x,.35,unit.z).project(player.camera);assert.ok(torso.x<-.15&&torso.y<-.1,'body stays away from the sightline after looking');
});


test('noncombat founders cannot occlude the crosshair or shorten a shot behind them',()=>{
  const pick=createMilitaryAim(world),founder={...shooter,id:'founder',ownerId:'coral',founder:true,z:5},enemy={id:'target',kind:'tank',x:0,y:0,z:10,hp:28,radius:1.35};
  const ray=toward([0,.35,-3],[0,.35,10]);
  const clear=pick({ray,unit:shooter,units:[enemy],range:20}),behind=pick({ray,unit:shooter,units:[founder,enemy],range:20});
  assert.equal(clear.unitId,'target');assert.deepEqual(behind,clear);
  const sky=pick({ray,unit:shooter,units:[],range:20}),founderOnly=pick({ray,unit:shooter,units:[founder],range:20});
  assert.equal(sky.hit,'range');assert.deepEqual(founderOnly,sky);
});

test('crosshairs stop on moving carriages and recover the target as the train clears',()=>{
  let trains=[{active:true,carPoses:[{x:0,y:0,z:5,angle:Math.PI/2}]}];
  const rails=createRailCollisionWorld(world,{getLines:()=>[],getTrains:()=>trains});
  const pick=createMilitaryAim(world),enemy={id:'target',kind:'tank',x:0,y:0,z:10,hp:28,radius:1.35},ray=toward([0,.8,-3],[0,.8,10]);
  try{
    const blocked=pick({ray,unit:shooter,units:[enemy],railCollisions:rails,range:20});
    assert.equal(blocked.hit,'obstacle');assert.ok(blocked.point.z<5);
    trains=[];rails.refresh();
    assert.equal(pick({ray,unit:shooter,units:[enemy],railCollisions:rails,range:20}).unitId,enemy.id);
  }finally{rails.dispose();}
});

test('rail decks stop shots at their real height while allowing shots under a raised bridge',()=>{
  const line={id:'bridge',points:[{x:-10,y:3,z:5},{x:10,y:3,z:5}],distances:[0,20]};
  const rails=createRailCollisionWorld(world,{getLines:()=>[line]});
  const pick=createMilitaryAim(world);
  try{
    const blocked=pick({ray:toward([0,3.5,0],[0,2.5,10]),unit:shooter,railCollisions:rails,range:20});
    assert.equal(blocked.hit,'obstacle');assert.ok(blocked.point.z<6);
    const clear=pick({ray:toward([0,.8,0],[0,.8,10]),unit:shooter,railCollisions:rails,range:20});
    assert.equal(clear.hit,'range');
  }finally{rails.dispose();}
});
