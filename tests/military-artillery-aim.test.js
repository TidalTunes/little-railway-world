import test from 'node:test';
import assert from 'node:assert/strict';
import {createMilitarySimulation} from '../src/military-simulation.js';

function fixture(t,{placements=[]}={}){
  const player={id:'teal',teamId:'teal',spawn:{x:-30,z:-30,heading:0}};
  const world={seed:'preview',players:[player],gameplay:{match:{localPlayerId:'teal',players:[player]},training:{units:[{id:'gun',ownerId:'teal',kind:'artillery',x:0,z:0,heading:0}]}}};
  const sim=createMilitarySimulation(world,{surfaceAt:()=>({type:'ground',height:0}),getPlacements:()=>placements});
  t.after(()=>sim.dispose());sim.possess('teal','gun');return sim;
}
const error=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);

test('artillery previews a continuously moving cursor without waiting for simulation or turret steps',t=>{
  const sim=fixture(t),gun=sim.controlledUnit('teal'),initial=JSON.stringify(gun);
  for(let i=0;i<120;i++){
    const point={x:-15+i*.25,y:0,z:30};sim.setDirectControl('teal',{aimAt:point,aimYaw:0});
    const preview=sim.aimPreview('teal');assert.ok(preview.valid);assert.ok(error(preview.to,point)<1e-5,`cursor ${i}: ${error(preview.to,point)}`);
  }
  assert.equal(JSON.stringify(gun),initial,'preview never moves the physical gun');assert.equal(sim.stats.steps,0);
});

test('artillery preview uses the supplied smooth render origin without mutating its authoritative body',t=>{
  const sim=fixture(t),gun=sim.controlledUnit('teal'),point={x:8,y:0,z:30};sim.setDirectControl('teal',{aimAt:point});
  const initial=JSON.stringify(gun);
  for(let i=0;i<100;i++){
    const pose={x:i*.005,y:0,z:i*.002,heading:i*.002},preview=sim.aimPreview('teal',{pose});
    assert.ok(error(preview.to,point)<1e-5);assert.ok(error(preview.from,{x:pose.x+preview.localFrom.x,y:pose.y+preview.localFrom.y,z:pose.z+preview.localFrom.z})<1e-9);
  }
  assert.equal(JSON.stringify(gun),initial);
});

test('intended artillery preview still stops at physical cover and never bypasses firing alignment',t=>{
  const wall={kind:'house',buildingType:'wall',x:0,y:0,z:5,width:12,depth:2,height:8};
  const sim=fixture(t,{placements:[wall]}),point={x:2,y:0,z:30};sim.setDirectControl('teal',{aimAt:point});
  const preview=sim.aimPreview('teal');assert.equal(preview.valid,false);assert.ok(preview.to.z<6);
  sim.setDirectControl('teal',{aimAt:{x:25,y:0,z:0},fire:true});sim.update(.05);
  assert.equal(sim.stats.shots,0,'preview cannot instantly rotate the real barrel or shoot sideways');
});
