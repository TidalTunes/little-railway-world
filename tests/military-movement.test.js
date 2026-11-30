import test from 'node:test';
import assert from 'node:assert/strict';
import {createMilitarySimulation,MILITARY_RULES} from '../src/military-simulation.js';
import {surfaceDistance} from '../src/world-surface.js';
import {MILITARY_MOTION} from '../src/military-kinematics.js';

const globe={type:'sphere',radius:200,complete:true,origin:{longitude:0,latitude:0},projection:{type:'equirectangular',radius:200,centralLongitude:0,centralLatitude:0}};
function fixture({surface,placements=[],surfaceAt=()=>({type:'ground',height:0}),training=true}={}){
  const player={id:'teal',teamId:'teal',spawn:{x:-25,z:-25,heading:0}},world={seed:'movement-test',surface,players:[player],gameplay:{match:{localPlayerId:'teal',players:[player]},...(training?{training:{units:[{id:'helicopter',ownerId:'teal',kind:'helicopter',x:0,z:0,heading:0},{id:'tank',ownerId:'teal',kind:'tank',x:12,z:0,heading:0}]}}:{})}};
  const account={logs:2500,food:100,spendResources(n){this.logs-=n;return{ok:true};},spendFood(n){this.food-=n;return{ok:true};}},sim=createMilitarySimulation(world,{surfaceAt,getPlacements:()=>placements,getCities:()=>[{id:'city',ownerId:'teal',x:-8,z:-8,radius:3,level:5}],getAccount:()=>account});
  const unit=training?sim.units.find(u=>u.id==='helicopter'):sim.buy('teal','helicopter').unit;unit.x=unit.z=0;unit.y=surfaceAt(0,0).height+5;unit.heading=0;sim.possess('teal',unit.id);return{world,sim,unit,ground:surfaceAt};
}
function tick(sim,seconds,input){for(let time=0;time<seconds-1e-8;time+=.05){input?.();sim.update(.05);}}
function control(sim,input={}){sim.setDirectControl('teal',{aimYaw:0,aimPitch:0,...input});}

test('helicopter climbs and descends smoothly with held Space/Shift and retains altitude on release',()=>{
  const {sim,unit}=fixture();assert.equal(unit.y,5);control(sim,{jump:true});sim.update(.05);assert.ok(unit.verticalVelocity>0&&unit.verticalVelocity<=MILITARY_RULES.flight.acceleration*.05);assert.ok(unit.y>5&&unit.y<5.03);
  tick(sim,.8,()=>control(sim,{jump:true}));assert.ok(unit.y>6&&unit.y<8);const before=unit.verticalVelocity;control(sim,{sprint:true});sim.update(.05);assert.ok(Math.abs(unit.verticalVelocity-before)<=MILITARY_RULES.flight.braking*.05+.00001,'reversing climb must not snap vertical velocity');
  tick(sim,.7,()=>control(sim,{sprint:true}));assert.ok(unit.verticalVelocity<0);tick(sim,1,()=>control(sim));const level=unit.y;tick(sim,2,()=>control(sim));assert.ok(Math.abs(unit.y-level)<.001);assert.equal(unit.verticalVelocity,0);sim.dispose();
});

test('helicopter softly reaches its terrain-relative ceiling and floor without overshoot',()=>{
  const {sim,unit}=fixture({surfaceAt:()=>({type:'ground',height:4})});
  for(let i=0;i<180;i++){control(sim,{jump:true});sim.update(.05);assert.ok(unit.y<=24);assert.ok(Math.abs(unit.verticalVelocity)<=MILITARY_RULES.flight.speed);}
  assert.equal(unit.y,24);assert.equal(unit.verticalVelocity,0);tick(sim,1,()=>control(sim,{jump:true,sprint:true}));assert.equal(unit.y,24,'opposite held controls cancel');
  for(let i=0;i<200;i++){control(sim,{sprint:true});sim.update(.05);assert.ok(unit.y>=4);assert.ok(Math.abs(unit.verticalVelocity)<=MILITARY_RULES.flight.speed);}
  assert.equal(unit.y,4);assert.equal(unit.verticalVelocity,0);sim.dispose();
});

test('helicopter possession changes retain the chosen altitude instead of returning to five',()=>{
  const {sim,unit}=fixture();tick(sim,.8,()=>control(sim,{jump:true}));tick(sim,1,()=>control(sim));const level=unit.y;assert.ok(level>7);sim.release('teal');tick(sim,2);assert.equal(unit.y,level);sim.possess('teal','tank');tick(sim,.5);sim.possess('teal',unit.id);tick(sim,1,()=>control(sim));assert.equal(unit.y,level);sim.dispose();
});

test('stale helicopter input stops climbing rather than sticking at the ceiling',()=>{
  const {sim,unit}=fixture();control(sim,{jump:true});tick(sim,2);assert.ok(unit.y>5&&unit.y<6);const level=unit.y;tick(sim,1);assert.equal(unit.y,level);sim.dispose();
});

for(const surface of [undefined,globe])test(`RTS flight preserves the pilot's altitude on ${surface?'curved':'flat'} ground`,()=>{
  const {sim,unit,world}=fixture({surface,training:false});tick(sim,1,()=>control(sim,{jump:true}));tick(sim,1,()=>control(sim));const level=unit.y;sim.release('teal');assert.equal(sim.command('teal',[unit.id],{type:'move',x:0,z:20}).ok,true);tick(sim,8);assert.ok(surfaceDistance(world,unit,{x:0,z:20})<.2);assert.equal(unit.y,level);sim.dispose();
});

test('low helicopters cannot descend into roofs or move through tall simple colliders',()=>{
  const roof={kind:'house',buildingType:'roof',x:0,y:0,z:0,width:5,depth:5,height:3},wall={kind:'house',buildingType:'wall',x:0,y:0,z:7,width:20,depth:1,height:12};
  const {sim,unit}=fixture({placements:[roof,wall]});unit.x=unit.z=0;unit.y=5;tick(sim,3,()=>control(sim,{sprint:true}));assert.ok(unit.y>=2.999);assert.ok(unit.y<3.1);assert.equal(unit.verticalVelocity,0);
  tick(sim,4,()=>control(sim,{forward:1}));assert.ok(unit.z<5.7);assert.ok(unit.y>=1.5);sim.dispose();
});

test('a helicopter eases upward over rising terrain without penetrating it',()=>{
  const {sim,unit,ground}=fixture({surfaceAt:(x,z)=>({type:'ground',height:Math.max(0,Math.min(4,z*.15))})});
  for(let i=0;i<120;i++){const old=unit.y;control(sim,{forward:1});sim.update(.05);assert.ok(unit.y>=ground(unit.x,unit.z).height+1.5-.001);assert.ok(Math.abs(unit.y-old)<=.151,'terrain following uses bounded vertical speed');}
  assert.ok(unit.y>8);sim.dispose();
});

test('a helicopter at its ceiling descends smoothly before crossing a sudden terrain drop',()=>{
  const {sim,unit,ground}=fixture({surfaceAt:(x,z)=>({type:'ground',height:z>=3?-3:0})});tick(sim,6,()=>control(sim,{jump:true}));assert.equal(unit.y,20);
  for(let i=0;i<120;i++){const old=unit.y;control(sim,{forward:1});sim.update(.05);assert.ok(Math.abs(unit.y-old)<=.151);assert.ok(unit.y<=ground(unit.x,unit.z).height+20+.001);}
  assert.ok(unit.z>5);assert.ok(Math.abs(unit.y-17)<.001);sim.dispose();
});

for(const [height,slope,name] of [[20,-.1,'ceiling downhill'],[1.5,.1,'low flight uphill']])test(`helicopter ${name} flight retains cruise speed while following a gentle slope`,()=>{
  const ground=(x,z)=>({type:'ground',height:10+slope*z}),edge=fixture({surfaceAt:ground}),middle=fixture({surfaceAt:ground});
  edge.unit.flightHeight=height;edge.unit.y=10+height;
  for(let i=0;i<100;i++){
    const oldY=edge.unit.y,oldVelocity=edge.unit.verticalVelocity;
    control(edge.sim,{forward:1});control(middle.sim,{forward:1});edge.sim.update(.05);middle.sim.update(.05);
    assert.ok(Math.abs(edge.unit.y-oldY)<=MILITARY_RULES.flight.speed*.05+.00001);
    assert.ok(Math.abs(edge.unit.verticalVelocity-oldVelocity)<=MILITARY_RULES.flight.braking*.05+.00001);
    const clearance=edge.unit.y-ground(edge.unit.x,edge.unit.z).height;assert.ok(clearance>=MILITARY_RULES.flight.minHeight-.00001&&clearance<=MILITARY_RULES.flight.maxHeight+.00001);
  }
  assert.ok(Math.abs(edge.unit.z-middle.unit.z)<.00001,'altitude limit should not repeatedly reset horizontal velocity');assert.equal(edge.unit.speed,12);
  assert.ok(Math.abs(edge.unit.verticalVelocity-slope*12)<.00001);edge.sim.dispose();middle.sim.dispose();
});

test('floor flight still brakes and climbs before crossing an abrupt uphill step',()=>{
  const ground=(x,z)=>({type:'ground',height:z>=3?4:0}),{sim,unit}=fixture({surfaceAt:ground});unit.flightHeight=1.5;unit.y=1.5;let paused=false;
  for(let i=0;i<120;i++){const oldY=unit.y;control(sim,{forward:1});sim.update(.05);if(unit.z>1&&unit.z<3&&unit.speed===0)paused=true;assert.ok(Math.abs(unit.y-oldY)<=.151);assert.ok(unit.y>=ground(unit.x,unit.z).height+MILITARY_RULES.flight.minHeight-.00001);}
  assert.ok(paused);assert.ok(unit.z>5);sim.dispose();
});

function tankFixture(options){const f=fixture(options),unit=f.sim.units.find(u=>u.id==='tank');unit.x=unit.z=unit.heading=0;f.sim.possess('teal',unit.id);return{...f,unit};}

test('tank W/S drives forward and reverses without steering the hull toward the camera',()=>{
  const {sim,unit}=tankFixture();tick(sim,1,()=>control(sim,{forward:-1,aimYaw:Math.PI/2}));
  assert.equal(unit.heading,0);assert.ok(unit.z<-1&&unit.z>-1.1);assert.ok(Math.abs(unit.driveSpeed+2)<1e-8);assert.equal(unit.speed,Math.abs(unit.driveSpeed));
  assert.ok(Math.abs(unit.leftTravel-unit.z)<1e-8);assert.ok(Math.abs(unit.rightTravel-unit.z)<1e-8);assert.ok(unit.leftSpeed<0&&unit.rightSpeed<0);
  const oldZ=unit.z;control(sim,{forward:1});sim.update(.05);assert.ok(unit.z<oldZ,'changing gear first brakes the existing reverse motion');assert.ok(Math.abs(unit.driveSpeed+1.8)<1e-8);
  tick(sim,1.5,()=>control(sim,{forward:1}));assert.ok(unit.driveSpeed>1.9);assert.equal(unit.heading,0);sim.dispose();
});

test('tank A/D pivots slowly using opposite signed tread travel, without changing position',()=>{
  const {sim,unit}=tankFixture();tick(sim,1,()=>control(sim,{right:1}));
  assert.ok(Math.abs(unit.heading+MILITARY_MOTION.tank.turnRate)<1e-8);assert.equal(unit.x,0);assert.equal(unit.z,0);assert.equal(unit.speed,0);
  assert.ok(Math.abs(unit.leftTravel-.84*unit.heading)<1e-8);assert.ok(Math.abs(unit.rightTravel+.84*unit.heading)<1e-8);assert.ok(unit.leftSpeed<0&&unit.rightSpeed>0);
  tick(sim,1,()=>control(sim,{right:-1}));assert.ok(Math.abs(unit.heading)<1e-8);assert.ok(Math.abs(unit.leftTravel)<1e-8);assert.ok(Math.abs(unit.rightTravel)<1e-8);sim.dispose();
});

test('tank steering combines with reverse motion and releasing input brakes smoothly',()=>{
  const {sim,unit}=tankFixture();tick(sim,1,()=>control(sim,{forward:-1,right:1}));
  assert.ok(unit.x>0&&unit.z<0);assert.ok(unit.leftTravel<unit.rightTravel);assert.ok(unit.leftSpeed<0&&unit.rightSpeed<0);const speed=unit.driveSpeed;
  control(sim);sim.update(.05);assert.ok(Math.abs(unit.driveSpeed-speed)<=MILITARY_MOTION.tank.braking*.05+.00001);assert.ok(unit.driveSpeed<0);
  tick(sim,1,()=>control(sim));assert.equal(unit.speed,0);assert.equal(unit.driveSpeed,0);assert.equal(unit.leftSpeed,0);assert.equal(unit.rightSpeed,0);
  const travel=unit.leftTravel;sim.release('teal');sim.possess('teal',unit.id);tick(sim,.5,()=>control(sim));assert.equal(unit.leftTravel,travel);sim.dispose();
});

test('a reversing tank observes the same building and water colliders as forward travel',()=>{
  for(const options of [{placements:[{kind:'house',buildingType:'wall',x:0,y:0,z:-5,width:15,depth:1,height:3}]},{surfaceAt:(x,z)=>({type:z<-4?'water':'ground',height:0})}]){
    const {sim,unit}=tankFixture(options);tick(sim,4,()=>control(sim,{forward:-1}));assert.ok(unit.z<-.5);assert.ok(unit.z>-4);assert.equal(unit.driveSpeed,0);sim.dispose();
  }
});

for(const kind of ['tank','artillery'])test(`${kind} RTS travel updates independent tread/wheel distances`,()=>{
  const {sim}=fixture({training:false});const unit=sim.buy('teal',kind).unit;unit.x=unit.z=unit.heading=0;
  sim.command('teal',[unit.id],{type:'move',x:16,z:16});tick(sim,8);assert.ok(unit.leftTravel>0&&unit.rightTravel>0);
  const width=kind==='tank'?.84:.65;assert.ok(Math.abs(unit.leftTravel-unit.rightTravel-2*width*unit.heading)<1e-7);assert.ok(unit.leftSpeed>=0&&unit.rightSpeed>=0);sim.dispose();
});

test('helicopter skids settle on dry terrain, stay planted, and lift off with Space',()=>{
  const {sim,unit}=fixture();tick(sim,3,()=>control(sim,{sprint:true,aimPitch:.25,right:1}));tick(sim,1,()=>control(sim,{sprint:true}));
  assert.ok(Math.abs(unit.y)<.001);assert.equal(unit.landed,true);assert.ok(Math.abs(unit.pitch)<.001&&Math.abs(unit.roll)<.001);
  const position={x:unit.x,z:unit.z};tick(sim,1,()=>control(sim,{forward:1}));assert.equal(unit.x,position.x);assert.equal(unit.z,position.z);assert.equal(unit.speed,0);
  tick(sim,1,()=>control(sim,{jump:true,forward:1}));assert.equal(unit.landed,false);assert.ok(unit.y>2);assert.ok(unit.z>position.z);sim.dispose();
});

test('helicopter descent remains clear of ground vehicles and sea level',()=>{
  const f=fixture(),tank=f.sim.units.find(u=>u.id==='tank');tank.x=tank.z=0;tick(f.sim,4,()=>control(f.sim,{sprint:true}));assert.ok(f.unit.y>=MILITARY_RULES.tank.height+.099);assert.equal(f.unit.landed,false);f.sim.dispose();
  for(const type of ['water','ocean']){const sea=fixture({surfaceAt:()=>({type,height:-2})});tick(sea.sim,5,()=>control(sea.sim,{sprint:true}));assert.equal(sea.unit.y,MILITARY_RULES.flight.waterClearance);assert.equal(sea.unit.landed,false);sea.sim.dispose();}
});

test('an RTS move order automatically takes off a landed helicopter before traveling',()=>{
  const f=fixture({training:false});tick(f.sim,4,()=>control(f.sim,{sprint:true}));assert.equal(f.unit.landed,true);f.sim.release('teal');
  assert.equal(f.sim.command('teal',[f.unit.id],{type:'move',x:0,z:15}).ok,true);tick(f.sim,8);assert.ok(f.unit.z>14.5);assert.ok(f.unit.y>4.9);assert.equal(f.unit.landed,false);f.sim.dispose();
});
