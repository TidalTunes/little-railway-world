import test from 'node:test';
import assert from 'node:assert/strict';
import {createMilitarySimulation,MILITARY_RULES} from '../src/military-simulation.js';

function wallet(resources=1500,food=100){return{logs:resources,food,spendResources(n){if(this.logs<n)return{ok:false};this.logs-=n;return{ok:true};},spendFood(n){if(this.food<n)return{ok:false};this.food-=n;return{ok:true};},addLogs(n){this.logs+=n;}};}
function fixture({owners=['a'],level=2,resources=500,food=40,strategy=()=>null,onRecruit=()=>{},cities,placements=[]}={}){
  const players=[{id:'a',teamId:'allies',spawn:{x:-110,z:-24}},{id:'b',teamId:'allies',spawn:{x:-95,z:26}},{id:'enemy',teamId:'enemy',spawn:{x:110,z:0}}];
  cities??=players.map(p=>({id:`city-${p.id}`,ownerId:p.id,...p.spawn,radius:5,level,houseCount:level*3}));
  const accounts=new Map(players.map(p=>[p.id,wallet(resources,food)])),world={seed:'bot-strategy',players,gameplay:{match:{localPlayerId:'enemy',players}}};
  const sim=createMilitarySimulation(world,{getCities:()=>cities,getPlacements:()=>placements,getAccount:id=>accounts.get(id),surfaceAt:()=>({type:'ground',height:0}),botOwners:owners,getBotStrategy:strategy,onBotRecruit:onRecruit});
  return{sim,accounts,cities};
}
function advance(sim,seconds){for(let t=0;t<seconds-1e-8;t+=.05)sim.update(.05);}
function army(sim,owner){return sim.units.filter(u=>!u.founder&&u.ownerId===owner);}

test('military respects the live railway and housing budget, then recruits when trade frees funds',()=>{
  let reserve={resourceReserve:475,foodReserve:37};
  const f=fixture({strategy:()=>reserve});advance(f.sim,12);
  assert.equal(army(f.sim,'a').length,1);assert.equal(f.accounts.get('a').logs,475);assert.equal(f.accounts.get('a').food,37);
  reserve={resourceReserve:250,foodReserve:20};advance(f.sim,14);
  assert.ok(army(f.sim,'a').length>=5);assert.ok(f.accounts.get('a').logs>=250);assert.ok(f.accounts.get('a').food>=20);
  assert.ok(army(f.sim,'a').every(u=>u.maxHp===MILITARY_RULES[u.kind].health&&!u.humanControlled),'bots have ordinary unit stats');f.sim.dispose();
});

test('mature bot cities recruit an infantry screen and all unlocked vehicle roles without a lifetime spending cap',()=>{
  const f=fixture({level:5,resources:3250,food:160});advance(f.sim,44);
  const types=new Set(army(f.sim,'a').map(u=>u.kind));assert.deepEqual(types,new Set(['soldier','tank','helicopter','artillery']));
  assert.ok(army(f.sim,'a').length>10);assert.ok(army(f.sim,'a').every(u=>u.order===null));
  assert.ok(f.accounts.get('a').logs>=240);assert.ok(f.accounts.get('a').food>=2);f.sim.dispose();
});

test('food-starved bots field unlocked vehicles without consuming protected Food or housing Resources',()=>{
  const f=fixture({level:5,resources:990,food:0,strategy:()=>({resourceReserve:40,foodReserve:2})});advance(f.sim,7);
  assert.deepEqual(new Set(army(f.sim,'a').map(u=>u.kind)),new Set(['helicopter','tank','artillery']));
  assert.deepEqual([f.accounts.get('a').logs,f.accounts.get('a').food],[40,0]);f.sim.dispose();
});

test('allied commanders share a front, advance together and capture an undefended enemy city',()=>{
  const f=fixture({owners:['a','b'],resources:400,food:30,strategy:()=>({resourceReserve:300,foodReserve:20})});advance(f.sim,55);
  const states=f.sim.botStates;assert.equal(states.length,2);assert.ok(states.every(s=>s.state==='attacking'&&s.targetCityId==='city-enemy'));
  assert.ok(army(f.sim,'a').some(u=>u.x>-90));assert.ok(army(f.sim,'b').some(u=>u.x>-80));
  advance(f.sim,120);assert.ok(f.sim.drainEvents().some(e=>e.type==='city-captured'&&e.cityId==='city-enemy'&&e.teamId==='allies'));
  f.sim.dispose();
});

test('an allied city under attack gets immediate shared defense and only a small emergency budget',()=>{
  const f=fixture({owners:['a','b'],resources:150,food:10,strategy:()=>({resourceReserve:1000,foodReserve:50})});
  const enemy=f.sim.buy('enemy','soldier').unit;Object.assign(enemy,{x:-95,z:30,hp:1000,maxHp:1000,nextShotAt:999});advance(f.sim,7);
  assert.ok(f.sim.botStates.every(s=>s.state==='defending'&&s.targetCityId==='city-b'));
  for(const owner of ['a','b']){assert.equal(army(f.sim,owner).length,2);assert.equal(f.accounts.get(owner).logs,100);assert.equal(f.accounts.get(owner).food,4);}
  assert.ok(f.sim.stats.shots>0);f.sim.dispose();
});

test('attack-move halts to aim and fire rather than marching infantry through hostile units',()=>{
  const f=fixture({resources:400,food:30,strategy:()=>({resourceReserve:300,foodReserve:20})});
  const enemy=f.sim.buy('enemy','soldier').unit;Object.assign(enemy,{x:20,z:-24,hp:1000,maxHp:1000,nextShotAt:999});advance(f.sim,80);
  assert.ok(f.sim.stats.shots>15);assert.ok(enemy.hp<1000);
  const soldiers=army(f.sim,'a');assert.ok(soldiers.some(u=>Math.hypot(u.x-enemy.x,u.z-enemy.z)>45&&u.speed<.1));
  assert.ok(soldiers.every(u=>u.order?.engage),'the capture objective survives engagement');f.sim.dispose();
});

test('lost waves are replaced from the same wallet when more production arrives',()=>{
  const f=fixture({resources:150,food:12,strategy:()=>({resourceReserve:50,foodReserve:3})});advance(f.sim,10);
  assert.equal(army(f.sim,'a').length,3);for(const u of army(f.sim,'a'))u.hp=0;
  advance(f.sim,4);assert.equal(army(f.sim,'a').length,0);
  f.accounts.get('a').logs+=100;f.accounts.get('a').food+=9;advance(f.sim,8);
  assert.equal(army(f.sim,'a').length,3);assert.equal(f.sim.botStates[0].recruits,6);assert.equal(f.accounts.get('a').logs,100);assert.equal(f.accounts.get('a').food,3);f.sim.dispose();
});

test('a recruitment window can spend food earmarked for a squad instead of reserving another house',()=>{
  const f=fixture({resources:100,food:4,strategy:()=>({resourceReserve:40,foodReserve:0})});advance(f.sim,3);
  assert.equal(army(f.sim,'a').length,1);assert.equal(f.accounts.get('a').food,1);assert.equal(f.accounts.get('a').logs,75);f.sim.dispose();
});

test('frontline casualties do not reset the plan to save for an unlocked vehicle',()=>{
  const f=fixture({resources:200,food:30,strategy:()=>({resourceReserve:40,foodReserve:0})});advance(f.sim,7);
  assert.ok(army(f.sim,'a').length>=3);for(const u of army(f.sim,'a'))u.hp=0;
  f.cities.find(c=>c.ownerId==='a').level=3;
  f.accounts.get('a').logs=275;advance(f.sim,4);assert.equal(army(f.sim,'a').length,0,'saves the final resources for aircraft instead of restarting infantry');
  f.accounts.get('a').logs+=25;advance(f.sim,3);
  assert.ok(army(f.sim,'a').some(u=>u.kind==='helicopter'));f.sim.dispose();
});

test('attack-move advances around solid cover instead of firing forever into a house',()=>{
  const placements=[{id:'cover',kind:'house',x:-20,z:-14,y:0,scale:12,rotation:0}],f=fixture({resources:400,food:30,placements,strategy:()=>({resourceReserve:300,foodReserve:20})});
  const enemy=f.sim.buy('enemy','soldier').unit;Object.assign(enemy,{x:20,z:-14,hp:1000,maxHp:1000,nextShotAt:999});advance(f.sim,120);
  assert.ok(army(f.sim,'a').some(u=>u.x>-40),'troops leave the blocked firing position');
  assert.ok(enemy.hp<1000,'the advancing squad finds a real firing lane');f.sim.dispose();
});


test('economic muster receives one callback per successful bot purchase, never attempts or manual buys',()=>{
  const purchases=[],f=fixture({resources:100,food:4,strategy:()=>({resourceReserve:40,foodReserve:0}),onRecruit:(owner,kind)=>purchases.push({owner,kind})});
  assert.equal(f.sim.buy('enemy','soldier').ok,true);advance(f.sim,10);
  assert.deepEqual(purchases,[{owner:'a',kind:'soldier'}]);
  f.accounts.get('a').food+=3;advance(f.sim,3);
  assert.deepEqual(purchases,[{owner:'a',kind:'soldier'},{owner:'a',kind:'soldier'}]);f.sim.dispose();
});

test('keeping the same target renews the commitment instead of rescoring every second after expiry',()=>{
  const f=fixture({resources:400,food:30,strategy:()=>({resourceReserve:300,foodReserve:20})});advance(f.sim,73);
  assert.equal(f.sim.botStates[0].targetCityId,'city-enemy');
  f.cities.push({id:'closer-city',ownerId:'enemy',x:10,z:100,radius:5,level:2,houseCount:6});advance(f.sim,8);
  assert.equal(f.sim.botStates[0].targetCityId,'city-enemy','the objective selected at second70 holds for another35seconds');
  advance(f.sim,30);assert.equal(f.sim.botStates[0].targetCityId,'closer-city');f.sim.dispose();
});


test('a threatened veteran bot replaces a lost infantry screen before saving for aircraft',()=>{
  let reserve={resourceReserve:40,foodReserve:0};
  const f=fixture({resources:200,food:30,strategy:()=>reserve});advance(f.sim,7);
  assert.ok(f.sim.botStates[0].recruits>=3);for(const u of army(f.sim,'a'))u.hp=0;
  f.cities.find(c=>c.ownerId==='a').level=3;
  const enemy=f.sim.buy('enemy','soldier').unit;Object.assign(enemy,{x:-110,z:-15,hp:1000,maxHp:1000,nextShotAt:999});
  f.accounts.get('a').logs=115;f.accounts.get('a').food=8;reserve={resourceReserve:500,foodReserve:15};advance(f.sim,5);
  assert.equal(army(f.sim,'a').length,2);assert.ok(army(f.sim,'a').every(u=>u.kind==='soldier'));
  assert.equal(f.accounts.get('a').logs,65);assert.equal(f.accounts.get('a').food,2);f.sim.dispose();
});

test('emergency defense preserves food already earmarked for a muster purchase',()=>{
  const f=fixture({resources:100,food:3,strategy:()=>({resourceReserve:40,foodReserve:0})});
  const enemy=f.sim.buy('enemy','soldier').unit;Object.assign(enemy,{x:-110,z:-15,hp:1000,maxHp:1000,nextShotAt:999});advance(f.sim,3);
  assert.equal(army(f.sim,'a').length,1);assert.equal(f.accounts.get('a').food,0);f.sim.dispose();
});

test('armies stop obsolete capture orders when the last opposing city joins their team',()=>{
  const f=fixture({resources:400,food:30,strategy:()=>({resourceReserve:300,foodReserve:20})});advance(f.sim,55);
  assert.ok(army(f.sim,'a').some(u=>u.order?.type==='move'));
  f.cities.find(c=>c.id==='city-enemy').ownerId='a';advance(f.sim,4);
  assert.equal(f.sim.botStates[0].state,'guarding');assert.ok(army(f.sim,'a').every(u=>u.order===null&&u.path.length===0));
  const searches=f.sim.stats.navigation.searches;advance(f.sim,12);assert.equal(f.sim.stats.navigation.searches,searches);f.sim.dispose();
});
