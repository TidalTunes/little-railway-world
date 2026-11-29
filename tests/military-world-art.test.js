import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createMilitaryWorldArt} from '../src/military-world-art.js';
import {militaryColors} from '../src/military-palette.js';
import {getMilitaryMuzzle,getMilitaryForward} from '../src/military-kinematics.js';

const owner={id:'teal',color:{l:.64,c:.13,h:178}},enemy={id:'coral',color:{l:.65,c:.16,h:29}};
const world={players:[owner,enemy],gameplay:{ownerId:'teal'}};
function fixture(t,capacity=16){
  const parent=new THREE.Group(),mapParent=new THREE.Group(),art=createMilitaryWorldArt(parent,mapParent,world,{capacity});t.after(()=>art.dispose());
  const camera=new THREE.OrthographicCamera(-18,18,18,-18,.1,200);camera.position.set(0,30,25);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  return{parent,mapParent,art,camera};
}
const unit=(id,kind='soldier',extra={})=>({id,kind,ownerId:'teal',team:owner,x:0,y:0,z:0,heading:0,moving:false,hp:12,maxHp:12,shielded:false,...extra});
const zones=[{ownerId:'teal',x:0,z:0,innerRadius:5,outerRadius:12},{ownerId:'coral',x:30,z:20,innerRadius:6,outerRadius:13}];
function matrixPosition(mesh,index=0){const m=new THREE.Matrix4();mesh.getMatrixAt(index,m);return new THREE.Vector3().setFromMatrixPosition(m);}

test('heavy vehicle marks stay under each rendered tread or wheel, including reverse and in-place turns',t=>{
  for(const [kind,width,travel]of [['tank',.84,-.6],['artillery',.65,.6]]){
    const{art,camera}=fixture(t),vehicle=unit(kind,kind,{leftTravel:0,rightTravel:0}),simulation={units:[vehicle],membershipRevision:1};
    art.update(0,{simulation,camera,walkingWeight:1,focus:vehicle});
    vehicle.z+=travel;vehicle.leftTravel+=travel;vehicle.rightTravel+=travel;vehicle.moving=true;
    art.update(.2,{simulation,camera,walkingWeight:1,focus:vehicle});
    const pose=art.poseFor(kind),marks=art.root.getObjectByName('military-marks');assert.equal(marks.count,2);
    for(let i=0;i<2;i++){const p=matrixPosition(marks,i);assert.ok(Math.abs(Math.abs(p.x)-width)<1e-5);assert.ok(Math.abs(p.z-pose.z)<1e-5,'imprint follows the visible vehicle, not the simulation ahead of it');}
    assert.ok(art.groundTracks.texture.image.data.some(value=>value>0));
    vehicle.heading=.5;vehicle.leftTravel+=width*.5;vehicle.rightTravel-=width*.5;vehicle.moving=false;
    art.update(.2,{simulation,camera,walkingWeight:1,focus:vehicle});assert.equal(marks.count,4,'opposing tread travel leaves contacts even when the center is stationary');
  }
});

test('the controlled tank receives contacts before the nearby army exhausts the budget',t=>{
  const{art,camera}=fixture(t),units=Array.from({length:8},(_,i)=>unit(`t${i}`,'tank',{x:i*3,leftTravel:0,rightTravel:0,controlledBy:i===7?'teal':null})),simulation={units,membershipRevision:1};
  art.update(0,{simulation,camera});for(const tank of units){tank.z=.5;tank.leftTravel=tank.rightTravel=.5;tank.moving=true;}
  art.update(.2,{simulation,camera,ownerId:'teal'});const marks=art.root.getObjectByName('military-marks');assert.equal(marks.count,12);
  assert.ok(Array.from({length:marks.count},(_,i)=>matrixPosition(marks,i).x).some(x=>Math.abs(x-(21+.84))<1e-4),'player contact survives even when their unit is last');
});

test('climbing helicopters keep overlays and contacts on the actual ground',t=>{
  const{art,camera}=fixture(t),helicopter=unit('h','helicopter',{y:13,groundY:3}),simulation={units:[helicopter],membershipRevision:1};
  art.update(.1,{simulation,camera});assert.equal(art.poseFor('h').groundY,3);
  helicopter.y=12;art.update(.1,{simulation,camera});assert.equal(art.poseFor('h').groundY,3);assert.ok(art.poseFor('h').y>12);
});

test('the same stable combat units drive colored rigs, health, selection and home protection in both layers',t=>{
  const{art,camera}=fixture(t),units=[unit('s'),unit('t','tank',{x:3,shielded:true,hp:6}),unit('a','artillery',{x:-3,ownerId:'coral',team:enemy}),unit('h','helicopter',{z:-4,y:5})];
  const simulation={units,membershipRevision:1,spawnZones:zones};
  art.update(.1,{simulation,camera,mapBlend:.5,selectedIds:new Set(['s','t'])});
  assert.equal(art.stats.units,4);assert.equal(art.stats.visible,4);assert.equal(art.stats.healthBars,1);assert.equal(art.stats.selected,2);assert.equal(art.stats.protected,1);assert.equal(art.stats.spawnZones,1);
  assert.equal(art.root.getObjectByName('military-spawn-zone').children.length,3,'one home has a faint annulus and two boundaries');
  assert.equal(art.mapRoot.getObjectByName('military-map-helicopter').count,1);assert.equal(matrixPosition(art.mapRoot.getObjectByName('military-map-helicopter')).y,Math.fround(.8));
  const health=art.root.getObjectByName('military-health-detail'),background=art.root.getObjectByName('military-health-back-detail'),a=new THREE.Matrix4(),b=new THREE.Matrix4();
  health.getMatrixAt(0,a);background.getMatrixAt(0,b);assert.ok(new THREE.Vector3().setFromMatrixScale(a).x<new THREE.Vector3().setFromMatrixScale(b).x*.51,'half-health fill is anchored within the full backplate');
  const artillery=art.mapRoot.getObjectByName('military-map-artillery'),tint=new THREE.Color();artillery.getColorAt(0,tint);
  assert.ok(tint.toArray().every((v,i)=>Math.abs(v-militaryColors(enemy).body.toArray()[i])<1e-6));
  art.update(.1,{simulation,camera,mapBlend:1,selectedIds:['s']});assert.equal(art.root.visible,false);assert.equal(art.mapRoot.visible,true);assert.equal(art.stats.healthBars,1);
});

test('idle armies keep GPU buffers stable and moved poses do not rebuild the shared rigs',t=>{
  const{art,camera}=fixture(t),units=[unit('t','tank')],simulation={units,membershipRevision:1,spawnZones:zones};
  art.update(.1,{simulation,camera});const before=art.stats.art,meshes=art.root.getObjectByName('military-assets').children,geometries=meshes.map(m=>m.geometry),matrices=meshes.map(m=>m.instanceMatrix);
  for(let i=0;i<20;i++)art.update(.1,{simulation,camera});assert.equal(art.stats.art.poseWrites,before.poseWrites);assert.equal(art.stats.art.uploads,before.uploads);
  units[0].x=4;units[0].moving=true;art.update(.1,{simulation,camera});assert.equal(art.stats.art.poseWrites,before.poseWrites+1);assert.deepEqual(meshes.map(m=>m.geometry),geometries);assert.deepEqual(meshes.map(m=>m.instanceMatrix),matrices);
  assert.ok(art.stats.art.drawCalls<=8);assert.equal(art.stats.capacity,16);
  const restore=art.prepare();assert.ok(art.root.visible&&art.mapRoot.visible);assert.ok(meshes.every(m=>m.visible));restore();assert.equal(art.mapRoot.visible,false);
});

test('shots and destruction use a single bounded effect simulation with shared map buffers',t=>{
  const{art,camera}=fixture(t,4),units=[unit('a','tank')],simulation={units,membershipRevision:1,spawnZones:zones};
  const events=Array.from({length:50},(_,i)=>({type:'shot',unitId:'a',ownerId:'teal',kind:'tank',projectile:'shell',from:getMilitaryMuzzle(units[0]),to:{x:i*.01,y:0,z:5}}));
  events.push({type:'destroyed',unitId:'b',ownerId:'coral',kind:'tank',position:{x:2,y:0,z:3}});
  art.update(0,{simulation,camera,mapBlend:1,events});assert.equal(art.stats.effects.fired,50);assert.equal(art.stats.effects.projectiles,4);assert.equal(art.stats.effects.recycled.projectiles,46);
  const source=art.root.getObjectByName('military-effects'),map=art.mapRoot.getObjectByName('military-map-effects');
  assert.ok(matrixPosition(source.getObjectByName('military-shells')).z>1.5,'the shot begins at the actual barrel rather than the hull center');
  assert.equal(source.children.length,map.children.length);
  for(let i=0;i<source.children.length;i++){
    assert.equal(map.children[i].geometry,source.children[i].geometry);assert.equal(map.children[i].instanceMatrix,source.children[i].instanceMatrix);assert.equal(map.children[i].instanceColor,source.children[i].instanceColor);assert.equal(map.children[i].count,source.children[i].count);
  }
  assert.ok(art.stats.effects.particles<=24);art.update(1,{simulation,camera,mapBlend:1});assert.equal(art.stats.effects.impacts,4);assert.equal(art.stats.effects.projectiles,0);
  art.update(10,{simulation,camera,mapBlend:1});assert.equal(art.stats.effects.active,0);assert.ok(map.children.every(m=>!m.visible));
});

test('20 Hz movement is smoothly presented without altering simulation positions, while teleports snap',t=>{
  const{art,camera}=fixture(t),units=[unit('t','tank',{heading:Math.PI-.05})],simulation={units,membershipRevision:1,spawnZones:zones};
  art.update(.016,{simulation,camera});const tank=art.root.getObjectByName('military-assets').children.find(mesh=>mesh.name.startsWith('tank-')&&mesh.count);
  units[0].x=1;units[0].heading=-Math.PI+.05;units[0].moving=true;
  art.update(.016,{simulation,camera});const first=matrixPosition(tank).x;assert.ok(first>0&&first<.5);assert.equal(units[0].x,1);
  art.update(.016,{simulation,camera});const second=matrixPosition(tank).x;assert.ok(second>first&&second<1);
  const m=new THREE.Matrix4(),q=new THREE.Quaternion();tank.getMatrixAt(0,m);q.setFromRotationMatrix(m);assert.ok(Math.abs(q.y)>.99,'heading crosses the wrap by the short arc');
  const writes=art.stats.art.poseWrites;art.update(0,{simulation,camera});assert.equal(art.stats.art.poseWrites,writes,'a paused frame does not continually upload a smoothing tail');
  units.push(unit('new','soldier',{x:3}));simulation.membershipRevision++;art.update(.016,{simulation,camera});assert.ok(matrixPosition(tank).x>second&&matrixPosition(tank).x<1,'adding a unit preserves survivors’ motion');
  units[0].x=50;art.update(.016,{simulation,camera});camera.position.x=50;camera.lookAt(50,0,0);camera.updateMatrixWorld(true);art.update(.2,{simulation,camera});assert.equal(matrixPosition(tank).x,50);
});

test('health billboards keep their screen proportions while the world flattens toward map view',t=>{
  const{art,parent,camera}=fixture(t),simulation={units:[unit('t','tank',{hp:6})],membershipRevision:1,spawnZones:zones};
  art.update(.1,{simulation,camera,mapBlend:.5});const health=art.root.getObjectByName('military-health-back-detail'),a=new THREE.Matrix4(),b=new THREE.Matrix4();health.getMatrixAt(0,a);a.premultiply(art.root.matrixWorld);
  parent.scale.y=.2;art.update(.1,{simulation,camera,mapBlend:.5});health.getMatrixAt(0,b);b.premultiply(art.root.matrixWorld);
  const sa=new THREE.Vector3().setFromMatrixScale(a),sb=new THREE.Vector3().setFromMatrixScale(b);
  const rotation=new THREE.Quaternion();b.decompose(new THREE.Vector3(),rotation,new THREE.Vector3());
  assert.ok(sa.distanceTo(sb)<1e-6);assert.ok(rotation.angleTo(camera.quaternion)<1e-3,'the card still faces the camera');
});

test('ground-view health and shields respect nearby range and terrain occlusion',t=>{
  const{art,camera}=fixture(t),simulation={units:[unit('near','tank',{shielded:true,hp:6}),unit('far','tank',{x:170,shielded:true,hp:6})],membershipRevision:1,spawnZones:zones};
  camera.left=-200;camera.right=200;camera.updateProjectionMatrix();
  art.update(.1,{simulation,camera,walkingWeight:1});assert.equal(art.stats.healthBars,1);assert.equal(art.stats.protected,2,'range only hides the badge, not city protection rings');assert.equal(art.root.getObjectByName('military-health-detail').material.depthTest,true);
  art.update(.1,{simulation,camera,walkingWeight:0});assert.equal(art.stats.healthBars,1,'distant bars stay hidden in the wider overhead range');assert.equal(art.root.getObjectByName('military-health-detail').material.depthTest,false);
});

test('cleanup releases shared resources once and leaves sibling scene content intact',t=>{
  const{art,parent,mapParent,camera}=fixture(t),sibling=new THREE.Group();parent.add(sibling);
  art.update(0,{simulation:{units:[unit('a','tank')],membershipRevision:1,spawnZones:zones},camera});
  const watched=new Map();for(const root of[art.root,art.mapRoot])root.traverse(node=>{for(const value of[node.geometry,node.material,node.customDepthMaterial])if(value&&!watched.has(value)){watched.set(value,0);value.addEventListener('dispose',()=>watched.set(value,watched.get(value)+1));}});
  art.dispose();art.dispose();assert.ok([...watched.values()].every(n=>n===1));assert.deepEqual(parent.children,[sibling]);assert.equal(mapParent.children.length,0);assert.equal(art.stats.disposed,true);
});

test('aim and banking interpolate, while firing faces the canonical trajectory and retains its duration and arc',t=>{
  const{art,camera}=fixture(t),units=[unit('a','artillery',{heading:0,aimYaw:0,elevation:.55})],simulation={units,membershipRevision:1,spawnZones:zones};
  art.update(0,{simulation,camera,walkingWeight:1});
  const mesh=art.root.getObjectByName('artillery-near'),aim=mesh.geometry.attributes.militaryAim;
  units[0].heading=.3;units[0].aimYaw=.4;units[0].elevation=.85;units[0].pitch=.06;units[0].roll=-.04;
  art.update(.016,{simulation,camera,walkingWeight:1});
  assert.ok(aim.getX(0)>0&&aim.getX(0)<.4);assert.ok(aim.getY(0)>.55&&aim.getY(0)<.85);assert.ok(aim.getZ(0)>0&&aim.getZ(0)<.06);assert.ok(aim.getW(0)<0&&aim.getW(0)>-.04);
  const from=getMilitaryMuzzle(units[0]),forward=getMilitaryForward(units[0]),to={x:10,y:0,z:8},event={type:'shot',unitId:'a',ownerId:'teal',kind:'artillery',projectile:'arc',from,forward,to,duration:2,arcHeight:6};
  art.update(0,{simulation,camera,walkingWeight:1,events:[event],night:1,focus:{x:0,y:0,z:0}});
  const matrix=new THREE.Matrix4();mesh.getMatrixAt(0,matrix);const heading=Math.atan2(matrix.elements[8],matrix.elements[10]);
  const renderedForward=getMilitaryForward({kind:'artillery',heading,aimYaw:aim.getX(0),elevation:aim.getY(0),pitch:aim.getZ(0),roll:aim.getW(0)});
  assert.ok(new THREE.Vector3().copy(renderedForward).distanceTo(forward)<1e-6,'aim correction removes frame interpolation error at emission');
  const shells=art.root.getObjectByName('military-shells');assert.ok(matrixPosition(shells).distanceTo(from)<1e-6,'canonical simulation origin is preserved');
  assert.equal(art.stats.effects.lights,4);assert.ok(art.stats.effects.activeLights>0);
  art.update(.5,{simulation,camera,walkingWeight:1});const u=.25,expected=new THREE.Vector3(from.x+(to.x-from.x)*u,from.y+(to.y-from.y)*u+4*6*u*(1-u),from.z+(to.z-from.z)*u);
  assert.ok(matrixPosition(shells).distanceTo(expected)<1e-6,'effect uses the exact combat duration and parabola, not its preset');
  art.update(0,{simulation,camera,mapBlend:1,night:1});assert.equal(art.stats.effects.activeLights,0,'map aliases do not leave hidden detail lights running');
  const glow=art.mapRoot.getObjectByName('military-glows-map');assert.equal(glow.material.blending,THREE.AdditiveBlending);assert.ok(glow.material.opacity<=.25);
  const shader={vertexShader:THREE.ShaderLib.basic.vertexShader,fragmentShader:THREE.ShaderLib.basic.fragmentShader,uniforms:{}};glow.material.onBeforeCompile(shader);assert.match(shader.fragmentShader,/dot\(vMapGlow,vMapGlow\)/,'map flashes fade toward the edges');
});

test('globe military rigs, map markers and local-frame projectiles agree at high latitude',async t=>{
  const {surfacePoint,surfaceFrame,surfaceOffset,rigidSurfacePoseMatrix,chartHeadingForSurface}=await import('../src/world-surface.js');
  const globe={...world,surface:{type:'sphere',radius:1600,complete:true,origin:{longitude:0,latitude:0},projection:{type:'equirectangular',radius:1600,centralLongitude:0,centralLatitude:0}}};
  const parent=new THREE.Group(),mapParent=new THREE.Group(),art=createMilitaryWorldArt(parent,mapParent,globe,{capacity:8});t.after(()=>art.dispose());
  const unitA=unit('t','tank',{x:1600*Math.PI/2,z:-1600*Math.PI/3,heading:.7,aimYaw:.3,elevation:.2}),units=[unitA],simulation={units,membershipRevision:1,spawnZones:[]};
  const origin=surfacePoint(globe,unitA.x,0,unitA.z),frame=surfaceFrame(globe,unitA.x,unitA.z),camera=new THREE.PerspectiveCamera(50,1,.1,100);
  camera.up.set(0,1,0).transformDirection(frame);camera.position.copy(new THREE.Vector3(0,16,22).applyMatrix4(frame)).add(origin);camera.lookAt(origin);camera.updateMatrixWorld(true);
  art.update(0,{simulation,camera,mapBlend:.5});
  const tank=art.root.getObjectByName('tank-near'),marker=art.mapRoot.getObjectByName('military-map-tank'),matrix=new THREE.Matrix4();tank.getMatrixAt(0,matrix);
  assert.ok(matrixPosition(tank).distanceTo(origin)<1e-4);assert.equal(marker.count,1);
  const scale=new THREE.Vector3().setFromMatrixScale(matrix);assert.ok(scale.distanceTo(new THREE.Vector3(1,1,1))<1e-6,'latitude cannot stretch unit dimensions');
  assert.ok(matrixPosition(marker).distanceTo(surfacePoint(globe,unitA.x,.8,unitA.z))<1e-4);
  const localFrom=getMilitaryMuzzle({...unitA,x:0,y:0,z:0}),localTo={x:8,y:0,z:12},to=surfaceOffset(globe,unitA.x,unitA.z,8,12);to.y=0;
  const effectFrame=rigidSurfacePoseMatrix(globe,unitA.x,unitA.y,unitA.z,chartHeadingForSurface(globe,unitA.x,unitA.z,0));
  art.update(0,{simulation,camera,events:[{type:'shot',unitId:'t',kind:'tank',projectile:'shell',from:{...unitA},to,surfaceOrigin:{x:unitA.x,y:unitA.y,z:unitA.z},localFrom,localTo,duration:1,arcHeight:0}],focus:unitA});
  const shell=art.root.getObjectByName('military-shells');assert.ok(matrixPosition(shell).distanceTo(new THREE.Vector3().copy(localFrom).applyMatrix4(effectFrame))<1e-4);
  assert.ok(art.poseFor('t'));assert.equal(art.poseFor('unknown'),null);
  const opposite=unit('hidden','tank',{x:unitA.x-Math.PI*1600,z:-unitA.z});units.push(opposite);simulation.membershipRevision++;
  art.update(0,{simulation,camera,mapBlend:1});assert.equal(marker.count,1,'the far side of Earth cannot leak city-scale overlays through the globe');
});

test('moving 144 globe avatars preserves weapon elevation when a new vehicle joins the batch',async t=>{
  const {surfaceChartCoordinates,surfaceOffset}=await import('../src/world-surface.js');
  const globe={...world,surface:{type:'sphere',radius:1600,complete:true,origin:{longitude:0,latitude:0},projection:{type:'equirectangular',radius:1600,centralLongitude:0,centralLatitude:0}}};
  const anchor=surfaceChartCoordinates(globe,83,66),art=createMilitaryWorldArt(new THREE.Group(),new THREE.Group(),globe,{capacity:256});t.after(()=>art.dispose());
  const units=Array.from({length:144},(_,i)=>unit(`avatar-${i}`,'soldier',{...surfaceOffset(globe,anchor.x,anchor.z,(i%12)*4,Math.floor(i/12)*4),heading:.7,aimYaw:.2,elevation:.18}));
  const simulation={units,membershipRevision:1,spawnZones:[]};art.update(0,{simulation});
  const firstPose=art.poseFor(units[0].id);
  for(let frame=0;frame<12;frame++){
    for(const u of units){const p=surfaceOffset(globe,u.x,u.z,.04,.025);u.x=p.x;u.z=p.z;u.heading+=.005;u.elevation+=.002;u.moving=true;}
    art.update(1/60,{simulation});
    for(const u of units)for(const key of ['x','y','z','heading','aimYaw','elevation','pitch','roll'])assert.ok(Number.isFinite(art.poseFor(u.id)[key]),`${u.id}.${key} stays finite after surface interpolation`);
  }
  const before=firstPose.elevation;assert.ok(before>.18&&before<units[0].elevation,'barrel elevation is smoothed independently of geographic altitude');
  units.push(unit('recruited-tank','tank',{...surfaceOffset(globe,anchor.x,anchor.z,-6,2),elevation:.14}));simulation.membershipRevision++;
  assert.doesNotThrow(()=>art.update(1/60,{simulation}));assert.equal(art.stats.units,145);assert.equal(art.poseFor(units[0].id),firstPose);
  assert.ok(firstPose.elevation>=before);assert.equal(art.poseFor('recruited-tank').elevation,.14);
  for(const mesh of art.root.getObjectByName('military-assets').children){
    assert.ok(Array.from(mesh.instanceMatrix.array.subarray(0,mesh.count*16)).every(Number.isFinite));
    assert.ok(Array.from(mesh.geometry.attributes.militaryAim.array.subarray(0,mesh.count*4)).every(Number.isFinite));
  }
});


test('world rendering forwards sprint changes without snapping the airframe for helicopter shots',t=>{
  const{art,camera}=fixture(t),soldier=unit('runner','soldier',{moving:true}),heli=unit('gunship','helicopter',{y:5,z:-3,pitch:.2});
  const simulation={units:[soldier,heli],membershipRevision:1};art.update(.02,{simulation,camera,walkingWeight:1});
  soldier.sprinting=true;art.update(.02,{simulation,camera,walkingWeight:1});
  assert.equal(art.root.getObjectByName('soldier-near').geometry.attributes.militaryState.getX(0),2);
  heli.heading=.4;heli.pitch=.7;heli.roll=-.15;heli.shotSequence=1;
  const forward=getMilitaryForward(heli),from=getMilitaryMuzzle(heli),event={type:'shot',unitId:heli.id,kind:'helicopter',shotSequence:1,forward,from,to:{x:from.x+forward.x*20,y:from.y+forward.y*20,z:from.z+forward.z*20},projectile:'tracer',duration:.1};
  art.update(.02,{simulation,camera,walkingWeight:1,events:[event]});const pose=art.poseFor(heli.id);
  assert.ok(pose.heading>0&&pose.heading<heli.heading);assert.ok(pose.pitch>.2&&pose.pitch<heli.pitch);assert.ok(pose.roll<0&&pose.roll>heli.roll);
  assert.equal(pose.aimYaw,0);assert.equal(pose.elevation,0);assert.equal(pose.shotSequence,1);
});


test('sustained alternating helicopter fire preserves smooth poses and visible muzzle origins',t=>{
  const{art,camera}=fixture(t),heli=unit('h','helicopter',{y:5,heading:0,pitch:0,roll:0,shotSequence:0});
  const simulation={units:[heli],membershipRevision:1};art.update(0,{simulation,camera,walkingWeight:1});
  const muzzleEffect=art.root.getObjectByName('military-flashes');
  for(let i=0;i<8;i++){
    const before={...art.poseFor('h')};heli.x+=.1;heli.heading+=.1;heli.pitch+=.02;heli.roll-=.01;heli.shotSequence=i+1;
    const from=getMilitaryMuzzle({...heli,shotSequence:i}),forward=getMilitaryForward({...heli,shotSequence:i});
    // Advance interpolation first, then emit at zero dt so muzzle position
    // can be measured exactly at the beginning of this single visual shot.
    art.update(.075,{simulation,camera,walkingWeight:1});const expected={...art.poseFor('h')};
    art.update(0,{simulation,camera,walkingWeight:1,events:[{type:'shot',unitId:'h',kind:'helicopter',projectile:'tracer',shotSequence:i,forward,from,to:{x:from.x+forward.x*10,y:from.y+forward.y*10,z:from.z+forward.z*10},duration:.06}]});
    const pose=art.poseFor('h');for(const key of['x','y','z','heading','pitch','roll'])assert.equal(pose[key],expected[key],`shot does not snap ${key}`);
    assert.ok(pose.heading>before.heading&&pose.heading<heli.heading);
    const visibleMuzzle=new THREE.Vector3().copy(getMilitaryMuzzle({...pose,shotSequence:i}));
    assert.ok(Array.from({length:muzzleEffect.count},(_,index)=>matrixPosition(muzzleEffect,index)).some(position=>position.distanceTo(visibleMuzzle)<1e-6),'flash starts at the alternating rendered muzzle');
  }
});

test('globe helicopter flashes follow the smoothed fixed muzzle without moving the authoritative impact',async t=>{
  const {surfaceOffset,rigidSurfacePoseMatrix,chartHeadingForSurface}=await import('../src/world-surface.js');
  const globe={...world,surface:{type:'sphere',radius:1600,complete:true,origin:{longitude:0,latitude:0},projection:{type:'equirectangular',radius:1600,centralLongitude:0,centralLatitude:0}}};
  const art=createMilitaryWorldArt(new THREE.Group(),new THREE.Group(),globe,{capacity:4});t.after(()=>art.dispose());
  const heli=unit('h','helicopter',{x:1600*Math.PI/2,y:5,z:-1600*Math.PI/3,heading:.2,pitch:.1,roll:0,shotSequence:0}),simulation={units:[heli],membershipRevision:1};
  art.update(0,{simulation});const moved=surfaceOffset(globe,heli.x,heli.z,.8,.6);heli.x=moved.x;heli.z=moved.z;heli.heading=.45;heli.pitch=.3;heli.roll=-.1;heli.shotSequence=2;
  art.update(.02,{simulation});const pose={...art.poseFor('h')},localFrom=getMilitaryMuzzle({...heli,x:0,y:0,z:0,shotSequence:1}),localTo={x:10,y:-3,z:15};
  const to={...surfaceOffset(globe,heli.x,heli.z,10,15),y:2},origin={x:heli.x,y:heli.y,z:heli.z};
  const event={type:'shot',unitId:'h',kind:'helicopter',projectile:'tracer',shotSequence:1,from:{...heli},to,forward:getMilitaryForward({...heli,shotSequence:1}),surfaceOrigin:origin,localFrom,localTo,duration:.1};
  art.update(0,{simulation,events:[event]});
  const frame=rigidSurfacePoseMatrix(globe,pose.x,pose.y,pose.z,chartHeadingForSurface(globe,pose.x,pose.z,0));
  const expected=new THREE.Vector3().copy(getMilitaryMuzzle({...pose,x:0,y:0,z:0,shotSequence:1})).applyMatrix4(frame);
  const flashes=art.root.getObjectByName('military-flashes');assert.ok(flashes.count>0);assert.ok(matrixPosition(flashes).distanceTo(expected)<1e-4);
  assert.equal(art.poseFor('h').heading,pose.heading);assert.equal(art.poseFor('h').pitch,pose.pitch);
  art.update(.11,{simulation});const impact=art.stats.effects.lastImpact;
  assert.equal(impact.x,localTo.x);assert.equal(impact.y,localTo.y);assert.equal(impact.z,localTo.z);
});


test('damaged infantry have health bars while the locally possessed unit hides its overhead health',t=>{
  const{art,camera}=fixture(t),units=[
    unit('local','soldier',{controlledBy:'teal',shielded:true,hp:6}),
    unit('own','soldier',{x:3,hp:4,maxHp:8}),
    unit('remote','soldier',{x:-3,ownerId:'coral',team:enemy,controlledBy:'coral',hp:6}),
    unit('tank','tank',{z:3,hp:6}),
  ],simulation={units,membershipRevision:1};
  const update=()=>art.update(.016,{simulation,camera,mapBlend:.5,walkingWeight:1,ownerId:'teal'});
  update();
  for(const[group,suffix]of[[art.root,'detail'],[art.mapRoot,'map']]){
    const back=group.getObjectByName(`military-health-back-${suffix}`),fill=group.getObjectByName(`military-health-${suffix}`),a=new THREE.Matrix4(),b=new THREE.Matrix4();
    assert.equal(back.count,3,'local possession hides one bar in each layer');assert.equal(fill.count,3);
    fill.getMatrixAt(0,a);back.getMatrixAt(0,b);assert.ok(new THREE.Vector3().setFromMatrixScale(a).x<new THREE.Vector3().setFromMatrixScale(b).x*.51,'infantry health reflects damage');
    assert.equal(group.getObjectByName(`military-shield-${suffix}`).count,1,'local protection indicator stays available');
  }
  units[0].controlledBy=null;units[3].controlledBy='teal';update();
  assert.equal(art.stats.healthBars,3,'changing possession without membership changes updates immediately');
  const back=art.root.getObjectByName('military-health-back-detail');assert.equal(back.count,3);
  assert.ok(matrixPosition(back,2).x<0,'the remote player keeps an overhead bar when the local player possesses a vehicle');
  units[3].controlledBy=null;update();assert.equal(art.stats.healthBars,4,'all damaged units show health when none is locally controlled');
});

test('full-health units omit overhead bars and damage or healing updates both layers immediately',t=>{
  const{art,camera}=fixture(t),units=['soldier','tank','artillery','helicopter'].map((kind,i)=>unit(kind,kind,{x:(i-1.5)*3,shielded:i===0,ownerId:i%2?'coral':'teal'})),simulation={units,membershipRevision:1};
  const update=()=>art.update(0,{simulation,camera,mapBlend:.5,selectedIds:['soldier']});
  const check=count=>{
    assert.equal(art.stats.healthBars,count);
    for(const[group,suffix]of[[art.root,'detail'],[art.mapRoot,'map']]){
      for(const part of['health','health-back']){
        const mesh=group.getObjectByName(`military-${part}-${suffix}`);assert.equal(mesh.count,count);assert.equal(mesh.visible,count>0);
      }
      assert.equal(group.getObjectByName(`military-shield-${suffix}`).count,1,'full health does not hide protection');
      assert.equal(group.getObjectByName(`military-selection-${suffix}`).count,1,'selection stays independent of health');
    }
  };
  update();check(0);
  for(const unit of units)assert.equal(art.mapRoot.getObjectByName(`military-map-${unit.kind}`).count,1,'full-health units retain map markers');
  for(const unit of units)unit.hp-=1;
  update();check(4);
  for(const unit of units)unit.hp=unit.maxHp;
  update();check(0);
  units[0].maxHp*=3;update();check(1);
  units[0].hp=units[0].maxHp;update();check(0);
});


test('infantry defeat keeps a short instanced fall at the last visible pose with no explosion',t=>{
  const{art,camera}=fixture(t),soldier=unit('s','soldier',{ownerId:'coral',team:enemy,heading:.6}),simulation={units:[soldier],membershipRevision:1};
  art.update(0,{simulation,camera,walkingWeight:1});soldier.x=1;art.update(.016,{simulation,camera,walkingWeight:1});
  const shown={...art.poseFor('s')};simulation.units.length=0;simulation.membershipRevision++;
  art.update(.016,{simulation,camera,walkingWeight:1,events:[{type:'destroyed',unitId:'s',ownerId:'coral',kind:'soldier',position:{x:1,y:0,z:0}}]});
  assert.equal(art.stats.units,0);assert.equal(art.stats.fallingInfantry,1);assert.equal(art.stats.healthBars,0);assert.equal(art.stats.effects.active,0,'no explosion particles, light, or scorch mark');
  const mesh=art.root.getObjectByName('soldier-near'),tint=mesh.geometry.attributes.militaryBody;
  assert.equal(mesh.count,1);assert.ok(matrixPosition(mesh).distanceTo(new THREE.Vector3(shown.x,shown.y,shown.z))<1e-6);
  assert.ok(Math.abs(tint.getX(0)-militaryColors(enemy).body.r)<1e-6,'defeat retains the original owner color');
  const geometries=art.root.getObjectByName('military-assets').children.map(item=>item.geometry),writes=art.stats.art.poseWrites;
  for(let i=0;i<20;i++)art.update(.016,{simulation,camera,walkingWeight:1});
  assert.equal(art.stats.art.poseWrites,writes,'only the clip clock advances');assert.deepEqual(art.root.getObjectByName('military-assets').children.map(item=>item.geometry),geometries);
  art.update(.3,{simulation,camera,walkingWeight:1});assert.equal(art.stats.fallingInfantry,0);assert.equal(mesh.count,0);
});

test('infantry deaths stay bounded, omit map effects, and reduce motion without leaving bodies',t=>{
  const{art,camera}=fixture(t,4),simulation={units:[],membershipRevision:0};
  const events=Array.from({length:20},(_,i)=>({type:'destroyed',unitId:`s${i}`,ownerId:'teal',kind:'soldier',position:{x:i*.1,y:0,z:0}}));
  art.update(0,{simulation,camera,mapBlend:1,events,reducedMotion:true});
  assert.equal(art.stats.fallingInfantry,4);assert.equal(art.stats.art.units,4);assert.equal(art.stats.effects.active,0);assert.equal(art.mapRoot.getObjectByName('military-map-soldier').count,0);
  const mesh=art.root.getObjectByName('military-assets').children.find(mesh=>mesh.name.startsWith('soldier-')&&mesh.count);assert.equal(mesh.geometry.attributes.militaryState.getX(0),-1);
  assert.ok(mesh.geometry.attributes.militaryState.getY(0)<=-.47,'reduced motion starts at the settled pose');
  art.update(.13,{simulation,camera,mapBlend:1,reducedMotion:true});assert.equal(art.stats.fallingInfantry,0);assert.equal(art.stats.art.units,0);
  art.dispose();assert.equal(art.stats.fallingInfantry,0);
});

test('rapid battle respawns reuse unit IDs without retaining stale death rigs or consuming live slots',t=>{
  const{art,camera}=fixture(t,8),simulation={units:[],membershipRevision:0};
  for(let wave=0;wave<8;wave++){
    const soldier=unit('same-slot','soldier',{x:wave*.1,y:1.2,groundY:0});
    simulation.units=[soldier];simulation.membershipRevision++;art.update(0,{simulation,camera,walkingWeight:1});
    assert.equal(art.stats.units,1);assert.equal(art.stats.fallingInfantry,0);
    simulation.units=[];simulation.membershipRevision++;
    art.update(0,{simulation,camera,walkingWeight:1,events:[{type:'destroyed',kind:'soldier',unitId:soldier.id,position:soldier}]});
    const mesh=art.root.getObjectByName('soldier-near');assert.equal(mesh.count,1);assert.equal(art.stats.fallingInfantry,1);
    assert.ok(Math.abs(mesh.geometry.attributes.militaryState.getZ(0)-1.2)<1e-6,'a jumping casualty descends to its ground plane during the fall');
    assert.equal(art.poseFor(soldier.id),null,'dead source is removed before the effects frame');
    art.update(.6,{simulation,camera,walkingWeight:1});assert.equal(art.stats.art.units,0);assert.equal(art.stats.fallingInfantry,0);
  }
  simulation.units=[unit('a'),unit('b')];simulation.membershipRevision++;
  const events=Array.from({length:20},(_,i)=>({type:'destroyed',kind:'soldier',unitId:`mass-${i}`,position:{x:0,y:0,z:0}}));
  art.update(0,{simulation,camera,walkingWeight:1,events});assert.equal(art.stats.units,2);assert.equal(art.stats.art.units,8,'live units take priority over bounded transient bodies');
  assert.ok(art.poseFor('a')&&art.poseFor('b'));assert.equal(art.stats.effects.active,0);
});

test('friendly health is green and enemy health is red using live alliances in both layers',t=>{
  const{art,camera}=fixture(t),units=[unit('friend','soldier',{x:-3,ownerId:'other-player',hp:1}),unit('foe','tank',{x:3,ownerId:'coral',hp:11}),unit('self','soldier',{controlledBy:'teal'})];
  const calls=[],simulation={units,membershipRevision:1,allied(a,b){calls.push([a,b]);return b!=='coral';}};
  art.update(0,{simulation,camera,mapBlend:.5});const green=new THREE.Color('#69db85'),red=new THREE.Color('#f06a62'),actual=new THREE.Color();
  for(const [group,suffix]of [[art.root,'detail'],[art.mapRoot,'map']]){
    const bars=group.getObjectByName(`military-health-${suffix}`);assert.equal(bars.count,2,'controlled unit still has no overhead bar');
    bars.getColorAt(0,actual);assert.ok(actual.toArray().every((v,i)=>Math.abs(v-green.toArray()[i])<1e-6),'critically wounded teammate remains green');
    bars.getColorAt(1,actual);assert.ok(actual.toArray().every((v,i)=>Math.abs(v-red.toArray()[i])<1e-6),'slightly damaged enemy remains red');
  }
  assert.deepEqual(calls,[['teal','other-player'],['teal','coral'],['teal','teal']]);
  simulation.allied=()=>true;art.update(0,{simulation,camera,mapBlend:.5});art.root.getObjectByName('military-health-detail').getColorAt(1,actual);
  assert.ok(actual.toArray().every((v,i)=>Math.abs(v-green.toArray()[i])<1e-6),'alliance changes apply without rebuilding units');
});

test('health colors fall back to world team membership instead of distinct player colors',t=>{
  const sharedWorld={players:[{id:'me',teamId:'blue'},{id:'ally',teamId:'blue'},{id:'enemy',teamId:'red'}],gameplay:{ownerId:'me'}};
  const art=createMilitaryWorldArt(new THREE.Group(),new THREE.Group(),sharedWorld,{capacity:4});t.after(()=>art.dispose());
  const camera=new THREE.OrthographicCamera(-18,18,18,-18,.1,200);camera.position.set(0,30,25);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  art.update(0,{camera,simulation:{units:[unit('a','soldier',{ownerId:'ally',x:-2,hp:6}),unit('b','soldier',{ownerId:'enemy',x:2,hp:6})],membershipRevision:1}});
  const bars=art.root.getObjectByName('military-health-detail'),a=new THREE.Color(),b=new THREE.Color();bars.getColorAt(0,a);bars.getColorAt(1,b);
  assert.ok(a.g>a.r&&a.g>a.b);assert.ok(b.r>b.g&&b.r>b.b);
});

test('helix ability keeps its authoritative origin and forwards early terminal impact without extra explosions',t=>{
  const{art,camera}=fixture(t),heli=unit('h','helicopter',{y:5}),simulation={units:[heli],membershipRevision:1};
  const event={type:'shot',kind:'helicopter',unitId:'h',projectileId:'missile',projectile:'helix',from:{x:1,y:5,z:1},to:{x:10,y:1,z:10},duration:1,helixPhase:Math.PI,helixRadius:.6,helixTurns:3};
  art.update(0,{simulation,camera,events:[event]});assert.ok(matrixPosition(art.root.getObjectByName('military-rockets')).distanceTo(new THREE.Vector3(1,5,1))<1e-6);
  art.update(.2,{simulation,camera,events:[{type:'impact',kind:'helicopter',projectileId:'missile',projectile:'helix',terminal:true,position:{x:2,y:4,z:2}}]});
  assert.equal(art.stats.effects.projectiles,0);assert.equal(art.stats.effects.impacts,1);assert.equal(art.stats.effects.lastImpact.x,2);
  art.update(3,{simulation,camera});assert.equal(art.stats.effects.impacts,1);
});

test('bomb releases use the undercarriage point without attacking the helicopter guns',t=>{
  const{art,camera}=fixture(t),heli=unit('h','helicopter',{y:9}),simulation={units:[heli],membershipRevision:1};
  const event={type:'shot',kind:'helicopter',unitId:'h',projectileId:'bomb',projectile:'bomb',muzzle:false,ability:'bombing-run',from:{x:0,y:8.5,z:0},to:{x:0,y:0,z:8},duration:1,arcHeight:2.125};
  art.update(0,{simulation,camera,events:[event]});
  assert.ok(matrixPosition(art.root.getObjectByName('military-rockets')).distanceTo(new THREE.Vector3(0,8.5,0))<1e-6);
  assert.equal(art.stats.effects.particles,0,'release does not emit muzzle flashes');
  const rig=art.root.getObjectByName('helicopter-near');
  assert.equal(rig.geometry.attributes.militaryState.getZ(0),-100,'release does not trigger the gun recoil clip');
  art.update(.5,{simulation,camera,events:[{type:'impact',kind:'helicopter',projectileId:'bomb',projectile:'bomb',terminal:true,flightProgress:.5,position:{x:0,y:6.375,z:4}}]});
  assert.equal(art.stats.effects.projectiles,0);assert.equal(art.stats.effects.impacts,1);assert.equal(art.stats.effects.lastImpact.time,.5);
});

test('Ram Rush dust follows the moving tank and stops after the ability expires',t=>{
  const{art,camera}=fixture(t),tank=unit('t','tank',{humanControlled:true,controlledBy:'teal',abilityActiveUntil:3,leftTravel:0,rightTravel:0}),simulation={units:[tank],membershipRevision:1,elapsed:0};
  art.update(0,{simulation,camera});tank.z=.6;tank.leftTravel=tank.rightTravel=.6;tank.moving=true;simulation.elapsed=.2;
  art.update(.1,{simulation,camera});assert.equal(art.root.getObjectByName('military-streaks').count,2);
  tank.z=1.2;tank.leftTravel=tank.rightTravel=1.2;simulation.elapsed=3.1;
  art.update(.3,{simulation,camera});assert.equal(art.root.getObjectByName('military-streaks').count,0,'expired rush does not keep producing speed lines');
  art.update(0,{simulation,camera,events:[{type:'ram-impact',unitId:'t',ownerId:'teal',kind:'tank',position:{x:0,y:0,z:1.7},heading:0}]});
  assert.ok(art.stats.effects.particles>0);assert.equal(art.stats.effects.projectiles,0,'contact has no fake projectile');
});

test('nearby health fades in alpha, keeps its geometry and colors, and does not hide selection rings',t=>{
  const{art,camera}=fixture(t),units=[unit('self','soldier',{controlledBy:'teal',hp:6}),unit('near','tank',{x:40,hp:6}),unit('fade','tank',{x:47.5,ownerId:'coral',hp:6,shielded:true}),unit('far','tank',{x:55,shielded:true,hp:6}),unit('high','helicopter',{x:0,y:55,hp:6})];
  camera.left=camera.bottom=-100;camera.right=camera.top=100;camera.updateProjectionMatrix();
  const simulation={units,membershipRevision:1};art.update(0,{simulation,camera,walkingWeight:1,selectedIds:['far']});
  const fill=art.root.getObjectByName('military-health-detail'),back=art.root.getObjectByName('military-health-back-detail'),badge=art.root.getObjectByName('military-shield-detail');
  assert.equal(fill.count,2,'controlled unit and out-of-range ground/air units have no overhead bars');
  assert.equal(fill.geometry.attributes.healthOpacity.getX(0),1);assert.equal(fill.geometry.attributes.healthOpacity.getX(1),.5);
  assert.equal(back.geometry.attributes.healthOpacity.getX(1),.5);assert.equal(badge.count,1);assert.equal(badge.geometry.attributes.healthOpacity.getX(0),.5);
  assert.equal(art.stats.selected,1);assert.equal(art.stats.protected,2);
  const green=new THREE.Color(),red=new THREE.Color();fill.getColorAt(0,green);fill.getColorAt(1,red);assert.ok(green.g>green.r);assert.ok(red.r>red.g);
  const matrix=new THREE.Matrix4();back.getMatrixAt(1,matrix);const width=new THREE.Vector3().setFromMatrixScale(matrix).x;
  const buffer=fill.geometry.attributes.healthOpacity,old=[...buffer.array];
  camera.position.set(-20,35,20);camera.lookAt(20,0,0);camera.updateMatrixWorld(true);art.update(0,{simulation,camera,walkingWeight:1,focus:{x:200,y:0,z:200}});
  assert.deepEqual([...buffer.array],old,'orbiting the controlled unit does not change its reveal range');assert.equal(fill.geometry.attributes.healthOpacity,buffer,'fade storage is reused');
  back.getMatrixAt(1,matrix);assert.ok(Math.abs(new THREE.Vector3().setFromMatrixScale(matrix).x-width)<1e-5,'distance fades opacity rather than shrinking the bar');
  const shader={vertexShader:'#include <begin_vertex>',fragmentShader:'#include <color_fragment>'};fill.material.onBeforeCompile(shader);
  assert.match(shader.vertexShader,/vHealthOpacity=healthOpacity/);assert.match(shader.fragmentShader,/diffuseColor.a\*=vHealthOpacity/);
});

test('strategy health uses a wider focus radius and matches fade through both rendered layers',t=>{
  const{art,camera}=fixture(t),units=[unit('near','tank',{x:100,hp:6}),unit('fade','tank',{x:120,hp:6}),unit('far','tank',{x:140,hp:6})],simulation={units,membershipRevision:1};
  camera.left=-160;camera.right=160;camera.top=160;camera.bottom=-160;camera.updateProjectionMatrix();
  const focus={x:0,y:0,z:0};art.update(0,{simulation,camera,focus,mapBlend:.5});
  for(const[root,suffix]of[[art.root,'detail'],[art.mapRoot,'map']]){
    const fill=root.getObjectByName(`military-health-${suffix}`);assert.equal(fill.count,2);assert.equal(fill.geometry.attributes.healthOpacity.getX(0),1);assert.equal(fill.geometry.attributes.healthOpacity.getX(1),.5);
  }
  assert.equal(art.mapRoot.getObjectByName('military-map-tank').count,3,'distant units retain their map markers');
  art.update(0,{simulation,camera,focus:{x:100,y:0,z:0},mapBlend:1});assert.equal(art.stats.healthBars,3,'moving map focus reveals the newly nearby army');
});

test('health range is physical across globe seams and transformed scene parents',async t=>{
  const{surfacePoint,surfaceFrame,surfaceOffset}=await import('../src/world-surface.js');
  const globe={...world,surface:{type:'sphere',radius:1600,complete:true,origin:{longitude:0,latitude:0},projection:{type:'equirectangular',radius:1600,centralLongitude:0,centralLatitude:0}}};
  const parent=new THREE.Group(),mapParent=new THREE.Group();parent.position.set(450,-220,310);parent.rotation.set(.3,.4,-.2);mapParent.copy(parent,false);
  const art=createMilitaryWorldArt(parent,mapParent,globe,{capacity:8});t.after(()=>art.dispose());
  const focus={x:Math.PI*1600-2,y:0,z:-1800},middle=surfaceOffset(globe,focus.x,focus.z,47.5,0),far=surfaceOffset(globe,focus.x,focus.z,60,0);
  const units=[unit('self','soldier',{...focus,controlledBy:'teal',hp:6}),unit('middle','tank',{...middle,hp:6}),unit('far','tank',{...far,hp:6})],simulation={units,membershipRevision:1};
  parent.updateMatrixWorld(true);const origin=surfacePoint(globe,focus.x,0,focus.z).applyMatrix4(parent.matrixWorld),frame=surfaceFrame(globe,focus.x,focus.z),camera=new THREE.OrthographicCamera(-100,100,100,-100,.1,300);
  camera.up.set(0,1,0).transformDirection(frame).transformDirection(parent.matrixWorld);camera.position.copy(new THREE.Vector3(0,65,65).transformDirection(frame).transformDirection(parent.matrixWorld).multiplyScalar(100)).add(origin);camera.lookAt(origin);camera.updateMatrixWorld(true);
  art.update(0,{simulation,camera,walkingWeight:1,focus});
  const fill=art.root.getObjectByName('military-health-detail');assert.equal(fill.count,1);assert.ok(Math.abs(fill.geometry.attributes.healthOpacity.getX(0)-.5)<.001,'latitude, longitude seam, rotation and translation cannot distort reveal distance');
});
