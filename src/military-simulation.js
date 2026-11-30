import {MILITARY_ABILITIES,MILITARY_CONTROL_BONUS,militaryProjectileLocalPoint} from './military-abilities.js';
import {worldSurface} from './world-model.js';
import {Matrix4,Vector3} from 'three';
import {surfaceDistance,surfaceOffset,surfaceDisplacement,surfaceHeading,surfacePoint,surfaceFrame,surfaceCoordinates} from './world-surface.js';
import {createMilitarySpatial} from './military-spatial.js';
import {createMatchState} from './match-state.js';
import {createMilitaryNavigation} from './military-navigation.js';
import {isHarvestableWood,streamedWoodSourceId} from './harvestable-wood.js';
import {LOOP_ECONOMY_RULES} from './loop-economy-rules.js';
import {walkingPlacementShapes,walkingRayDistance,walkingContact} from './walking-collision.js';
import {MILITARY_WEAPONS,MILITARY_MOTION,ARTILLERY_BALLISTICS,solveArtilleryFlight,militaryAngle,militaryApproach,militaryTurn,getMilitaryMuzzle,getMilitaryForward,getMilitaryLocalDirection} from './military-kinematics.js';

const unitRules={
  soldier:{name:'Infantry',cityLevel:2,resources:15,food:2,health:2,attack:.5,range:72,speed:3.2,interval:.15,accuracy:.76,airAccuracy:.20,splash:0,radius:.24,height:.65,projectile:'tracer',projectileSpeed:180,spread:.018,aimSpread:.00375},
  tank:{name:'Tank',cityLevel:4,resources:150,food:0,health:28,attack:5,range:110,minRange:4.5,speed:9,interval:1.8,accuracy:.97,airAccuracy:.72,splash:1.6,radius:1.35,height:1.1,projectile:'shell',projectileSpeed:300},
  artillery:{name:'Artillery',cityLevel:5,resources:200,food:0,health:12,attack:8,range:80,minRange:10,speed:1.35,interval:3.5,accuracy:.82,airAccuracy:.08,splash:3.8,radius:1.35,height:.9,projectile:'arc'},
  helicopter:{name:'Helicopter',cityLevel:3,resources:125,food:0,health:12,attack:.35,range:75,speed:12,interval:.075,accuracy:.9,airAccuracy:.9,splash:0,radius:.9,height:.9,projectile:'tracer',projectileSpeed:220},
};
export const MILITARY_RULES=Object.freeze({step:1/20,maxUnits:2048,maxProjectiles:2048,maxPerOwner:160,hoverHeight:5,flight:Object.freeze({minHeight:0,maxHeight:20,waterClearance:1.5,speed:3,acceleration:8,braking:10}),spawnWidth:7,shieldMultiplier:.5,botAttackDelay:45,
  ...Object.fromEntries(Object.entries(unitRules).map(([kind,value])=>[kind,Object.freeze({...value,cost:Object.freeze({resources:value.resources,food:value.food})})]))});
const kinds=Object.keys(unitRules),finitePoint=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.z);
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
function seedHash(value){let n=2166136261;for(const c of String(value)){n^=c.charCodeAt(0);n=Math.imul(n,16777619);}return n>>>0;}
function randomSource(seed){let value=seedHash(seed);return()=>{value+=0x6D2B79F5;let n=value;n=Math.imul(n^n>>>15,n|1);n^=n+Math.imul(n^n>>>7,n|61);return((n^n>>>14)>>>0)/4294967296;};}

export function getMilitarySpawnZone(city){
  const homes=Array.isArray(city?.houses)?city.houses:null;
  const population=city?.population??city?.houseCount??homes?.length??1;
  const innerRadius=Math.max(3,city?.radius??city?.selectionRadius??(2.7+Math.sqrt(population)*1.6));
  return {ownerId:city?.ownerId,cityId:city?.id,x:city?.x??0,z:city?.z??0,innerRadius,outerRadius:innerRadius+MILITARY_RULES.spawnWidth};
}

/** A deterministic fixed-step combat model. Wallets, city positions, world
 * terrain and collision bodies remain owned by their existing game systems. */
export function createMilitarySimulation(world,{getCities=()=>[],getPlacements=()=>[],getAccount=()=>null,railCollisions=null,surfaceAt=(x,z)=>worldSurface(world,x,z),seed=world.seed??'military',botOwners=[],getBotStrategy=()=>null,onBotRecruit=()=>{}}={}){
  const distance=(a,b)=>surfaceDistance(world,a,b),delta=(a,b)=>surfaceDisplacement(world,a,b),offset=(p,dx,dz)=>surfaceOffset(world,p.x,p.z,dx,dz);
  const frameScratch=new Matrix4(),pointScratch=new Vector3(),originScratch=new Vector3(),shotOrigin=new Vector3(),shotDirection=new Vector3();
  let shotPlacements=null,shotBodies=createMilitarySpatial(world);
  let flightPlacements=null,flightBodies=createMilitarySpatial(world);const flightContact={};
  let crushPlacements=null,crushBodies=createMilitarySpatial(world);const crushedScenery=new Set();
  function refreshCrushBodies(){
    const placements=getPlacements()??[];if(placements===crushPlacements)return;crushPlacements=placements;crushBodies=createMilitarySpatial(world);const present=new Set();
    for(const item of placements)if(isHarvestableWood(item)){
      const id=streamedWoodSourceId(item);present.add(id);for(const body of walkingPlacementShapes(world,item))if(!body.cameraOnly&&!body.support)crushBodies.insert(body,item,body.radius??.3);
    }
    for(const id of crushedScenery)if(!present.has(id))crushedScenery.delete(id);
  }
  function tankCanCrush(unit,other){return unit.kind==='tank'&&other.kind==='soldier'&&!other.founder&&!allied(unit.ownerId,other.ownerId);}
  function movementBlockedBy(unit,other){
    if(other===unit||unit.founder||other.founder||other.hp<=0||tankCanCrush(unit,other))return false;
    return unit.y<other.y+unitRules[other.kind].height+.12&&unit.y+unitRules[unit.kind].height+.12>other.y;
  }
  // Sweep the hull rectangle through the whole fixed step. This also covers
  // reverse travel and avoids tunnelling through infantry between samples.
  function tankSweepHit(unit,from,to,point,radius,bottom,top){
    if(top<Math.min(from.y,unit.y)||bottom>Math.max(from.y,unit.y)+1.05)return false;
    const relative=delta(from,point),travel=delta(from,to),s=Math.sin(unit.heading),c=Math.cos(unit.heading);
    const x=relative.x*c-relative.z*s,z=relative.x*s+relative.z*c,dx=travel.x*c-travel.z*s,dz=travel.x*s+travel.z*c;
    let low=0,high=1;
    for(const [origin,movement,half] of [[x,dx,1.045+radius],[z,dz,1.14+radius]]){
      if(Math.abs(movement)<1e-9){if(Math.abs(origin)>half)return false;continue;}
      const a=(origin-half)/movement,b=(origin+half)/movement;low=Math.max(low,Math.min(a,b));high=Math.min(high,Math.max(a,b));if(low>high)return false;
    }
    return high>=0&&low<=1;
  }
  function crushAlongTankPath(unit,from,to){
    const length=distance(from,to);if(length<.0001)return;const travel=delta(from,to),center=offset(from,travel.x*.5,travel.z*.5),radius=length*.5+1.8;
    for(const other of spatial.query(center,radius))if(other.hp>0&&tankCanCrush(unit,other)&&tankSweepHit(unit,from,to,other,other.radius,other.y,other.y+unitRules.soldier.height))damage(other,other.hp,{ignoreShield:true,cause:'run-over'});
    for(const body of crushBodies.query(center,radius)){
      const item=body.item,id=streamedWoodSourceId(item);if(crushedScenery.has(id)||!tankSweepHit(unit,from,to,item,body.radius??.3,body.bottom,body.top))continue;
      crushedScenery.add(id);event({type:'scenery-crushed',unitId:unit.id,ownerId:unit.ownerId,itemId:id,placement:item,position:{x:item.x,y:item.y??surfaceAt(item.x,item.z).height,z:item.z},heading:Math.atan2(travel.x,travel.z)});
    }
  }
  const ramActive=unit=>unit.kind==='tank'&&unit.humanControlled&&unit.abilityActiveUntil>elapsed;
  function ramAlongTankPath(unit,next){
    const step=distance(unit,next),travel=delta(unit,next),length=Math.max(step,1e-9),dx=travel.x/length,dz=travel.z/length,spec=MILITARY_ABILITIES.tank;
    for(const other of spatial.query(unit,step+unit.radius+2)){
      if(other.hp<=0||allied(unit.ownerId,other.ownerId)||!['tank','artillery'].includes(other.kind)||!tankSweepHit(unit,unit,next,other,other.radius+.35,other.y,other.y+unitRules[other.kind].height))continue;
      const fresh=!unit.ramHitIds.has(other.id);
      if(fresh){unit.ramHitIds.add(other.id);damage(other,spec.attack,{cause:'ram'});stats.hits++;event({type:'ram-impact',unitId:unit.id,ownerId:unit.ownerId,kind:'tank',targetId:other.id,position:{x:other.x,y:other.y+.5,z:other.z},heading:unit.heading});}
      if(other.hp<=0)continue;
      const relative=delta(next,other),along=relative.x*dx+relative.z*dz,side=relative.x*dz-relative.z*dx,separation=unit.radius+other.radius+.05;
      const amount=Math.max(fresh?spec.shove:0,Math.sqrt(Math.max(0,separation*separation-side*side))-along),pushed=offset(other,dx*amount,dz*amount);
      // A ram never pushes a vehicle through a building, another unit or a
      // shoreline. Blocked victims take the impact but keep their collider.
      const occupied=spatial.query(other,amount+other.radius+2).some(candidate=>candidate!==unit&&movementBlockedBy(other,candidate)&&distance(candidate,pushed)<candidate.radius+other.radius+.035);
      if(amount>0&&!occupied&&navigation.segment(other,pushed,other.radius,false,other.kind==='tank')){const from={x:other.x,y:other.y,z:other.z};other.x=pushed.x;other.z=pushed.z;other.y=groundHeight(pushed);other.speed=other.driveSpeed=0;if(other.kind==='tank')crushAlongTankPath(other,from,pushed);}
    }
  }
  function localPoint(origin,point,height=point.y??0){
    if(!world.surface)return{x:point.x-origin.x,y:height-origin.y,z:point.z-origin.z};
    const e=surfaceFrame(world,origin.x,origin.z,frameScratch).elements,v=surfacePoint(world,point.x,height,point.z,pointScratch).sub(surfacePoint(world,origin.x,origin.y,origin.z,originScratch));
    return{x:v.x*e[0]+v.y*e[1]+v.z*e[2],y:v.x*e[4]+v.y*e[5]+v.z*e[6],z:v.x*e[8]+v.y*e[9]+v.z*e[10]};
  }
  function chartPoint(origin,local){
    if(!world.surface)return{x:origin.x+local.x,y:origin.y+local.y,z:origin.z+local.z};
    const e=surfaceFrame(world,origin.x,origin.z,frameScratch).elements,p=surfacePoint(world,origin.x,origin.y,origin.z,pointScratch);
    p.x+=e[0]*local.x+e[4]*local.y+e[8]*local.z;p.y+=e[1]*local.x+e[5]*local.y+e[9]*local.z;p.z+=e[2]*local.x+e[6]*local.y+e[10]*local.z;
    const result=surfaceCoordinates(world,p);return{x:result.x,y:result.elevation,z:result.z};
  }
  const match=createMatchState(world.gameplay?.match),playerTeams=new Map((world.players??[]).map(p=>[p.id,p.teamId??p.id]));
  const teamId=ownerId=>match.player(ownerId)?.teamId??playerTeams.get(ownerId)??ownerId,allied=(a,b)=>teamId(a)===teamId(b);
  const random=randomSource(seed),units=[],lookup=new Map(),events=[],projectiles=[],navigation=createMilitaryNavigation(world,{surfaceAt,getPlacements,railCollisions});
  const railContact={};
  function groundHeight(point){const ground=surfaceAt(point.x,point.z);return(railCollisions?.groundAt(point,ground,point.y)??ground).height;}
  function yieldToTrain(unit){
    if(!railCollisions||unit.founder)return;
    // A train keeps right of way. Resolve only actual body overlap against
    // its flank, checking the destination so nobody is shoved through a wall.
    for(let pass=0;pass<4;pass++){
      const contact=railCollisions.contact(unit,unit.y,unit.radius,unitRules[unit.kind].height,railContact);if(!contact)break;
      const body=contact.body,relative=delta(body.item,unit),localX=relative.x*body.ca-relative.z*body.sa,localZ=relative.x*body.sa+relative.z*body.ca,side=localX<0?-1:1;
      let resolved=false;
      const exits=[side,-side].map(sign=>{const shift=sign*(body.width*.5+unit.radius+.025)-localX;return{x:body.ca*shift,z:-body.sa*shift};});
      for(const sign of [localZ<0?-1:1,localZ<0?1:-1]){const shift=sign*(body.depth*.5+unit.radius+.025)-localZ;exits.push({x:body.sa*shift,z:body.ca*shift});}
      for(const exit of exits){
        const point=offset(unit,exit.x,exit.z);point.y=unit.y;const height=unit.kind==='helicopter'?unit.y:groundHeight(point);
        if(!navigation.clear(point,unit.radius,unit.kind==='helicopter',unit.kind==='tank',true)
          ||!navigation.segment(unit,point,unit.radius,unit.kind==='helicopter',unit.kind==='tank',true)||Math.abs(height-unit.y)>.45
          ||railCollisions.contact(point,height,unit.radius,unitRules[unit.kind].height)
          ||spatial.query(point,unit.radius+2).some(other=>movementBlockedBy(unit,other)&&distance(point,other)<unit.radius+other.radius+.035))continue;
        if(unit.kind==='helicopter'){
          // Air navigation deliberately ignores buildings. A train's escape
          // correction must still sweep the aircraft through actual cover.
          const steps=Math.max(1,Math.ceil(Math.hypot(exit.x,exit.z)/.25));let clear=true;
          for(let i=1;i<=steps;i++){const p=offset(unit,exit.x*i/steps,exit.z*i/steps);if(!flightClear(unit,p,height,{ignoreTrains:true})){clear=false;break;}}
          if(!clear)continue;
        }
        unit.x=point.x;unit.z=point.z;unit.y=height;unit.speed=unit.driveSpeed=0;unit.velocityX=unit.velocityZ=0;resolved=true;break;
      }
      if(!resolved)break;
    }
  }
  let elapsed=0,accumulator=0,membershipRevision=0,nextId=1,nextProjectileId=1,disposed=false,spatial=createMilitarySpatial(world),zones=[],refreshAt=-1,routeBudget=0;
  const humanControllers=new Set(),pendingShots=[];
  const projectileLoad=()=>projectiles.length+pendingShots.length;
  const bots=new Map(),directInputs=new Map(),captures=new Map(),training=world.gameplay?.training,trainingFixtures=new Map(),trainingRespawns=new Map(),trainingPlayerRespawns=new Map();let botCursor=0,botDecisionAt=0,captureAt=0,respawnAt=0;const teamPlans=new Map();
  for(const fixture of training?.units??[])if(fixture?.id&&fixture.ownerId&&unitRules[fixture.kind]&&finitePoint(fixture)&&!trainingFixtures.has(fixture.id))trainingFixtures.set(fixture.id,{...fixture});
  const stats={shots:0,hits:0,kills:0,spawned:0,damage:0,shieldedDamage:0,targetChecks:0,steps:0,droppedTime:0};
  function event(value){if(events.length<4096)events.push({...value,time:elapsed});}
  function refresh(){const cities=(getCities()??[]).map(city=>{const capture=captures.get(city.id);return capture?.pending&&capture.ownerId===city.ownerId?{...city,ownerId:capture.playerId,steward:true}:city;});match.syncCities(cities);for(const value of match.drainEvents())event(value);zones=cities.filter(c=>finitePoint(c)&&c.ownerId&&c.ownerId!=='neutral'&&!c.neutral).map(getMilitarySpawnZone);navigation.refresh();refreshAt=elapsed+.5;}
  function grid(){spatial=createMilitarySpatial(world);for(const unit of units)spatial.insert(unit,unit,unit.radius);}
  function shielded(unit){return zones.some(zone=>allied(zone.ownerId,unit.ownerId)&&distance(zone,unit)<=zone.outerRadius);}
  function team(ownerId){return world.players?.find(p=>p.id===ownerId)??ownerId;}
  function accountBalance(account){const totals=account.resourcesAt?.({x:0,z:0});return{resources:totals?.resources??account.logs??0,food:totals?.food??account.food??0};}
  function occupied(point,radius,air){return spatial.query(point,radius+2).some(u=>!u.founder&&(u.kind==='helicopter')===air&&distance(point,u)<radius+u.radius+.18);}
  const cityLevel=city=>Math.max(0,Math.min(5,Math.floor(city.level??(city.population??city.houseCount??city.houses?.length??0)/3)));
  const recruitmentCities=ownerId=>(getCities()??[]).filter(city=>city.ownerId===ownerId&&!city.outpost&&!city.neutral&&!city.village&&finitePoint(city));
  function recruitmentLevel(ownerId){return recruitmentCities(ownerId).reduce((level,city)=>Math.max(level,cityLevel(city)),0);}
  function buy(ownerId,kind){
    if(disposed)return{ok:false,code:'disposed'};const spec=unitRules[kind];if(!spec)return{ok:false,code:'invalid-unit'};
    if(match.player(ownerId)?.role==='tps')return{ok:false,code:'role-restricted'};
    if(units.length>=MILITARY_RULES.maxUnits||units.filter(u=>u.ownerId===ownerId&&!u.founder).length>=MILITARY_RULES.maxPerOwner)return{ok:false,code:'unit-limit'};
    refresh();const cities=recruitmentCities(ownerId),currentLevel=recruitmentLevel(ownerId);if(!cities.length)return{ok:false,code:'no-city'};
    if(currentLevel<spec.cityLevel)return{ok:false,code:'city-level-required',requiredLevel:spec.cityLevel,currentLevel};
    const city=cities.find(city=>cityLevel(city)>=spec.cityLevel),zone=getMilitarySpawnZone(city);
    const account=getAccount(ownerId);if(!account)return{ok:false,code:'no-account'};const balance=accountBalance(account),cost={resources:spec.resources,food:spec.food};
    if(balance.resources<cost.resources||balance.food<cost.food)return{ok:false,code:'not-enough-resources',cost,missing:{resources:Math.max(0,cost.resources-balance.resources),food:Math.max(0,cost.food-balance.food)}};
    const air=kind==='helicopter';let point=null;grid();
    for(let attempt=0;attempt<160;attempt++){
      const angle=random()*Math.PI*2,inner=zone.innerRadius+spec.radius+.3,outer=zone.outerRadius-spec.radius-.3;
      if(inner>=outer)break;const radius=Math.sqrt(inner*inner+random()*(outer*outer-inner*inner)),candidate=offset(zone,Math.cos(angle)*radius,Math.sin(angle)*radius);
      // Air units also begin over dry land, then may fly across bays.
      if(!navigation.clear(candidate,spec.radius,false)||occupied(candidate,spec.radius,air))continue;point=candidate;break;
    }
    if(!point)return{ok:false,code:'spawn-blocked'};
    // Validate both funds and spawn before spending. Refund the first debit if
    // an external wallet rejects the second, so a failed purchase is atomic.
    const debit=(account.spendResources??account.spendLogs)?.call(account,cost.resources);if(!debit?.ok)return{ok:false,code:debit?.code??'not-enough-resources',cost};
    if(cost.food){const food=account.spendFood?.(cost.food);if(!food?.ok){(account.creditResources??account.addLogs)?.call(account,cost.resources);return{ok:false,code:food?.code??'not-enough-food',cost};}}
    return createUnit(ownerId,kind,point,cost);
  }
  function createUnit(ownerId,kind,point,cost={resources:0,food:0},heading=random()*Math.PI*2,id=`military-${nextId++}`){
    const spec=unitRules[kind],air=kind==='helicopter';
    const unit={id,ownerId,teamId:teamId(ownerId),team:team(ownerId),kind,...point,y:(air?surfaceAt(point.x,point.z).height:groundHeight(point))+(air?MILITARY_RULES.hoverHeight:0),heading,
      aimYaw:0,elevation:MILITARY_WEAPONS[kind].restElevation,pitch:0,roll:0,speed:0,driveSpeed:0,leftTravel:0,rightTravel:0,leftSpeed:0,rightSpeed:0,velocityX:0,velocityZ:0,verticalVelocity:0,flightHeight:air?MILITARY_RULES.hoverHeight:0,turnVelocity:0,shotPlan:null,shotSequence:0,lastShotAt:-Infinity,sprinting:false,triggerQueuedUntil:0,
      hp:spec.health,maxHp:spec.health,humanControlled:false,abilityReadyAt:0,abilityActiveUntil:0,abilityArmed:false,radius:spec.radius,moving:false,shielded:false,order:null,targetId:null,path:[],pathIndex:0,goal:null,nextTargetAt:elapsed+random()*.2,nextShotAt:elapsed+.3+random()*.4,nextRouteAt:0,routeFailures:0,phase:random(),active:true};
    units.push(unit);lookup.set(unit.id,unit);membershipRevision++;stats.spawned++;event({type:'spawned',unitId:unit.id,ownerId,kind,position:{...point,y:unit.y}});return{ok:true,unit,cost};
  }
  function spawnPlayer(playerId,{respawn=false}={}){
    const player=match.player(playerId);if(!player)return{ok:false,code:'unknown-player'};
    const existing=lookup.get(player.avatarId);if(existing?.hp>0){if(respawn){const result=possess(playerId,existing.id);return{...result,existing:true};}return{ok:true,unit:existing,existing:true};}
    if(units.length>=MILITARY_RULES.maxUnits)return{ok:false,code:'unit-limit'};
    const safeCity=respawn?(zones.find(z=>z.ownerId===playerId)??zones.find(z=>allied(z.ownerId,playerId))):null;
    const origin=safeCity??player.spawn??zones.find(z=>z.ownerId===playerId);if(!finitePoint(origin))return{ok:false,code:'no-spawn'};
    grid();let point=navigation.nearest(origin,unitRules.soldier.radius,false);
    if(point&&occupied(point,unitRules.soldier.radius,false))point=null;
    for(let attempt=0;!point&&attempt<80;attempt++){const a=attempt*2.399963229728653,r=.7*Math.sqrt(attempt+1),candidate=offset(origin,Math.sin(a)*r,Math.cos(a)*r);if(navigation.clear(candidate,unitRules.soldier.radius,false)&&!occupied(candidate,unitRules.soldier.radius,false))point=candidate;}
    if(!point)return{ok:false,code:'spawn-blocked'};
    const result=createUnit(playerId,'soldier',point,undefined,surfaceHeading(world,origin.x,origin.z,origin.heading??0));
    result.unit.founder=!training;result.unit.avatarPlayerId=playerId;if(training?.battle&&finitePoint(training.playerGoal))result.unit.trainingGoal={...training.playerGoal};match.setAvatar(playerId,result.unit.id);possess(playerId,result.unit.id);return result;
  }
  function controlledUnit(playerId){return lookup.get(match.player(playerId)?.unitId)??null;}
  function syncPlayerAvatar(playerId,pose){
    const player=match.player(playerId),unit=lookup.get(player?.avatarId),point=pose?.position??pose;if(!unit||!finitePoint(point)||player.role!=='hybrid'||match.controller(unit.id)!==playerId)return{ok:false,code:'unavailable-avatar'};
    unit.x=point.x;unit.z=point.z;unit.y=Number.isFinite(point.y)?point.y:surfaceAt(unit.x,unit.z).height;
    unit.heading=surfaceHeading(world,unit.x,unit.z,pose.heading??0);unit.speed=Math.max(0,Number(pose.speed)||0);unit.moving=unit.speed>.01;
    unit.swingTime=pose.swingTime??0;unit.externalUntil=elapsed+.2;return{ok:true,unit};
  }
  function controlBonus(unit,enabled){
    const maxHp=unitRules[unit.kind].health*(enabled?MILITARY_CONTROL_BONUS.health:1);
    if(maxHp!==unit.maxHp){unit.hp=unit.hp/unit.maxHp*maxHp;unit.maxHp=maxHp;}
    unit.humanControlled=!!enabled;
    if(!enabled){unit.ramHitIds=null;unit.abilityActiveUntil=0;unit.abilityArmed=false;}
  }
  const speedMultiplier=unit=>unit.humanControlled?MILITARY_CONTROL_BONUS.speed:1;
  function setHumanControl(playerId,enabled=true){
    if(!match.player(playerId))return{ok:false,code:'unknown-player'};
    if(enabled)humanControllers.add(playerId);else humanControllers.delete(playerId);
    const unit=controlledUnit(playerId);if(unit)controlBonus(unit,enabled&&!unit.botDriver);return{ok:true,unit};
  }
  function abilityState(playerId){
    const unit=controlledUnit(playerId);if(!unit||unit.founder||unit.hp<=0)return null;const spec=MILITARY_ABILITIES[unit.kind],remaining=unit.abilityReadyAt>elapsed+1e-8?unit.abilityReadyAt-elapsed:0,activeRemaining=unit.abilityActiveUntil>elapsed+1e-8?unit.abilityActiveUntil-elapsed:0;
    return{kind:unit.kind,name:spec.name,description:spec.description,duration:spec.duration??0,cooldown:spec.cooldown,remaining,activeRemaining,armed:unit.abilityArmed,ready:unit.humanControlled&&remaining<=0&&activeRemaining<=0&&!unit.abilityArmed,enabled:unit.humanControlled};
  }
  function activateAbility(playerId){
    const unit=controlledUnit(playerId);if(!unit||unit.founder||unit.hp<=0||!unit.humanControlled||unit.botDriver)return{ok:false,code:'not-controlled'};
    const state=abilityState(playerId);if(!state.ready)return{ok:false,code:'ability-cooldown',...state};
    const spec=MILITARY_ABILITIES[unit.kind];if(unit.kind==='helicopter'&&projectileLoad()+spec.rounds>MILITARY_RULES.maxProjectiles)return{ok:false,code:'projectile-limit'};
    unit.abilityReadyAt=elapsed+spec.cooldown;
    if(unit.kind==='soldier'){unit.abilityActiveUntil=elapsed+spec.duration;unit.nextShotAt=Math.min(unit.nextShotAt,elapsed+unitRules.soldier.interval/spec.attackRate);}
    else if(unit.kind==='tank'){unit.abilityActiveUntil=elapsed+spec.duration;unit.ramHitIds=new Set();unit.driveSpeed=Math.max(unit.driveSpeed,8.5);}
    else if(unit.kind==='helicopter')launchHelix(unit);
    else unit.abilityArmed=true;
    event({type:'ability',unitId:unit.id,ownerId:unit.ownerId,kind:unit.kind,...abilityState(playerId)});return{ok:true,...abilityState(playerId)};
  }
  function release(playerId){const unit=controlledUnit(playerId),result=match.release(playerId);directInputs.delete(playerId);humanControllers.delete(playerId);if(unit){controlBonus(unit,false);unit.triggerQueuedUntil=0;unit.controlledBy=null;unit.botDriver=false;unit.botDriveGoal=null;unit.speed=unit.driveSpeed=0;unit.velocityX=unit.velocityZ=0;}return result;}
  function possess(playerId,unitId,options={}){const unit=lookup.get(unitId);if(unit?.founder&&unit.ownerId!==playerId)return{ok:false,code:'not-authorized'};const previous=controlledUnit(playerId),result=match.possess(playerId,unit);if(!result.ok)return result;
    if(previous&&previous!==unit){controlBonus(previous,false);previous.triggerQueuedUntil=0;previous.controlledBy=null;previous.botDriver=false;}
    if(options.human!==undefined){if(options.human)humanControllers.add(playerId);else humanControllers.delete(playerId);}
    unit.triggerQueuedUntil=0;match.player(playerId).respawnAt=null;trainingPlayerRespawns.delete(playerId);directInputs.delete(playerId);unit.controlledBy=playerId;unit.botDriver=false;controlBonus(unit,humanControllers.has(playerId));unit.botDriveGoal=null;unit.order=null;unit.path=[];unit.goal=null;unit.targetId=null;unit.shotPlan=null;unit.speed=unit.driveSpeed=0;return{...result,unit};}
  function setDirectControl(playerId,input={}){if(disposed||!controlledUnit(playerId))return{ok:false,code:'no-controlled-unit'};
    controlledUnit(playerId).botDriver=false;
    const previous=directInputs.get(playerId),jump=!!input.jump&&!previous?.jump,unit=controlledUnit(playerId);
    // Render input may be sampled twice before the next 20 Hz simulation
    // step. Latch a press here so a down/up pulse cannot disappear between
    // steps. Heavy guns get time to finish a short traverse, but a tap during
    // most of a long reload must not produce an unexpected delayed shot.
    const triggerGrace=(unit.kind==='tank'||unit.kind==='artillery')?.8:.15;
    if(input.cancelFire)unit.triggerQueuedUntil=0;
    else if(!unit.founder&&input.fire&&!previous?.fire&&unit.nextShotAt<=elapsed+.15)unit.triggerQueuedUntil=elapsed+triggerGrace;
    directInputs.set(playerId,{forward:clamp(Number(input.forward)||0,-1,1),right:clamp(Number(input.right)||0,-1,1),vertical:clamp(Number.isFinite(input.vertical)?input.vertical:Number(!!input.jump)-Number(!!input.sprint),-1,1),
      aimYaw:Number.isFinite(input.aimYaw??input.yaw)?(input.aimYaw??input.yaw):controlledUnit(playerId).heading,
      aimPitch:Number.isFinite(input.aimPitch??input.pitch)?(input.aimPitch??input.pitch):0,
      aimAt:finitePoint(input.aimAt)&&Number.isFinite(input.aimAt.y)?{x:input.aimAt.x,y:input.aimAt.y,z:input.aimAt.z}:null,fire:!!input.fire,aim:!!input.aim,sprint:!!input.sprint,jump:!!input.jump,jumpPressed:jump||(previous?.jumpPressed??false),at:elapsed});return{ok:true};}
  function inviteCity(fromPlayerId,cityId,toPlayerId){const result=match.inviteCity(cityId,fromPlayerId,toPlayerId);if(result.ok)event({type:'city-award-offered',...result.invitation});return result;}
  function acceptCity(playerId,id){const previous=controlledUnit(playerId),result=match.acceptCity(playerId,id);if(result.ok){
    if(previous&&!controlledUnit(playerId)){controlBonus(previous,false);previous.controlledBy=null;previous.speed=0;directInputs.delete(playerId);const own=units.find(u=>u.ownerId===playerId&&u.hp>0&&!match.controller(u.id));if(own)possess(playerId,own.id);}
    event({type:'city-awarded',...result});}return result;}
  function flightClear(unit,point,y=unit.y,{ignoreTrains=false}={}){
    const placements=getPlacements()??[];
    if(placements!==flightPlacements){flightPlacements=placements;flightBodies=createMilitarySpatial(world);for(const item of placements)for(const body of walkingPlacementShapes(world,item)){
      if(body.cameraOnly||body.support)continue;const radius=(body.radius??Math.hypot(body.width,body.depth)*.5)+Math.hypot(body.x,body.z);if(Number.isFinite(radius))flightBodies.insert(body,item,radius);
    }}
    if(walkingContact(world,flightBodies.query(point,unit.radius),point,y,unit.radius,1.1,flightContact)
      ||!ignoreTrains&&railCollisions?.contact(point,y,unit.radius,1.1,flightContact)
      ||railCollisions?.deckContact?.(point,y,unit.radius,1.1,flightContact))return false;
    return !spatial.query(point,unit.radius+2).some(other=>other!==unit&&!other.founder&&other.hp>0&&y<other.y+unitRules[other.kind].height+.1&&y+1.1>other.y&&distance(other,point)<unit.radius+other.radius+.035);
  }
  function overWater(ground){return ground.type==='water'||ground.type==='ocean';}
  function flightFloor(point,ground=surfaceAt(point.x,point.z)){return overWater(ground)?Math.max(0,ground.height)+MILITARY_RULES.flight.waterClearance:ground.height+MILITARY_RULES.flight.minHeight;}
  function flightLift(unit){return clamp((unit.y-(unit.groundY??surfaceAt(unit.x,unit.z).height))/.8,0,1);}
  // Begin levelling early enough for the bounded attitude servo to keep up
  // with full-speed descent. The root remains at the actual skid contact.
  function flightAttitude(unit){return clamp((unit.y-(unit.groundY??surfaceAt(unit.x,unit.z).height))/(3*speedMultiplier(unit)),0,1);}
  function flightStepClear(unit,point,dt){
    const spec=MILITARY_RULES.flight,ground=surfaceAt(point.x,point.z),height=ground.height,floor=flightFloor(point,ground),velocity=unit.verticalVelocity??0;unit.flightFloorAhead=Math.max(unit.flightFloorAhead??-Infinity,floor);
    unit.flightCeilingAhead=Math.min(unit.flightCeilingAhead??Infinity,height+spec.maxHeight);
    // Horizontal and vertical motion happen together. A slight slope does
    // not stop the aircraft if this tick's bounded climb/descent can follow
    // it; an abrupt cliff still waits for the aircraft to change altitude.
    const flightSpeed=spec.speed*speedMultiplier(unit),downward=militaryApproach(velocity,-flightSpeed,(velocity>0?spec.braking:spec.acceleration)*dt),upward=militaryApproach(velocity,flightSpeed,(velocity<0?spec.braking:spec.acceleration)*dt);
    const low=Math.max(floor,unit.y+downward*dt),high=Math.min(height+spec.maxHeight,unit.y+upward*dt);
    return low<=high+.000001&&flightClear(unit,point,clamp(unit.y,low,high));
  }
  function updateFlightAltitude(unit,input,dt){
    const spec=MILITARY_RULES.flight,flightSpeed=spec.speed*speedMultiplier(unit),terrain=surfaceAt(unit.x,unit.z),ground=terrain.height,floor=flightFloor(unit,terrain);unit.groundY=ground;
    unit.flightHeight=clamp((unit.flightHeight??MILITARY_RULES.hoverHeight)+(input?.vertical??0)*flightSpeed*dt,floor-ground,spec.maxHeight);
    const target=clamp(Math.min(unit.flightCeilingAhead??Infinity,Math.max(ground+unit.flightHeight,unit.flightFloorAhead??floor)),floor,ground+spec.maxHeight);
    const targetChanged=Math.abs(target-(unit.flightTargetY??target))>.000001;unit.flightTargetY=target;
    const error=target-unit.y,targetSpeed=Math.sign(error)*Math.min(flightSpeed,Math.sqrt(2*spec.braking*Math.abs(error)),Math.abs(error)*8);
    unit.verticalVelocity=militaryApproach(unit.verticalVelocity??0,targetSpeed,(Math.abs(targetSpeed)>Math.abs(unit.verticalVelocity??0)?spec.acceleration:spec.braking)*dt);
    const proposed=unit.y+unit.verticalVelocity*dt;let next=proposed;if(Math.abs(error)>.000001&&error*(target-next)<=0)next=target;
    next=clamp(next,floor,ground+spec.maxHeight);
    if(next!==proposed)unit.verticalVelocity=(next-unit.y)/dt;
    if(!flightClear(unit,unit,next)){
      let low=0,high=1;for(let i=0;i<9;i++){const middle=(low+high)*.5;if(flightClear(unit,unit,unit.y+(next-unit.y)*middle))low=middle;else high=middle;}next=unit.y+(next-unit.y)*low;unit.verticalVelocity=0;
      // A roof stops descent at its surface, not at an invisible queued
      // lower altitude that would pull the aircraft down after leaving it.
      unit.flightHeight=clamp(next-ground,floor-ground,spec.maxHeight);
    }
    unit.y=next;if(!targetChanged&&Math.abs(target-next)<.0001)unit.verticalVelocity=0;unit.landed=!overWater(terrain)&&next-ground<.025&&Math.abs(unit.verticalVelocity)<.05;
  }
  function manualFlight(unit,input,dt){
    const motion=MILITARY_MOTION.helicopter,spec=unitRules.helicopter,normal=Math.max(1,Math.hypot(input.forward,input.right));
    const aimAt=inputAimPoint(unit,input),solution=aimAt?weaponSolution(unit,aimAt):null;turnChassis(unit,solution?unit.heading+solution.yaw:input.aimYaw,dt);
    if(unit.landed&&(input.vertical??0)<=0){unit.speed=0;return;}
    const dx=(Math.sin(input.aimYaw)*input.forward-Math.cos(input.aimYaw)*input.right)/normal,dz=(Math.cos(input.aimYaw)*input.forward+Math.sin(input.aimYaw)*input.right)/normal;
    const lift=flightLift(unit),vx=dx*spec.speed*speedMultiplier(unit)*lift,vz=dz*spec.speed*speedMultiplier(unit)*lift,changeX=vx-unit.velocityX,changeZ=vz-unit.velocityZ,length=Math.hypot(changeX,changeZ),limit=(Math.hypot(vx,vz)>.01?motion.acceleration:motion.braking)*dt,scale=length>limit?limit/length:1;
    const nextX=unit.velocityX+changeX*scale,nextZ=unit.velocityZ+changeZ*scale,next=offset(unit,nextX*dt,nextZ*dt);
    if(flightStepClear(unit,next,dt)&&navigation.segment(unit,next,unit.radius,true)){unit.x=next.x;unit.z=next.z;unit.speed=Math.hypot(nextX,nextZ);unit.moving=unit.speed>.001;}else unit.speed=0;
  }
  function manualTank(unit,input,dt){
    const spec=unitRules.tank,motion=MILITARY_MOTION.tank;
    // The treads steer the hull independently of the sightline. Reversing
    // brakes through zero; it never asks the chassis to turn around.
    turnChassis(unit,unit.heading-input.right*motion.turnRate*dt,dt);
    const rushing=ramActive(unit),throttle=rushing?1+Math.min(0,input.forward)*.5:input.forward;
    const target=throttle*spec.speed*speedMultiplier(unit)*(rushing?MILITARY_ABILITIES.tank.speedMultiplier:1),current=unit.driveSpeed??0,reversing=current*target<0;
    unit.driveSpeed=militaryApproach(current,reversing?0:target,(reversing||Math.abs(target)<Math.abs(current)?motion.braking:rushing?18:motion.acceleration)*dt);
    const step=unit.driveSpeed*dt,next=offset(unit,Math.sin(unit.heading)*step,Math.cos(unit.heading)*step);
    const clear=navigation.segment(unit,next,unit.radius,false,true);
    const fixedBlocker=spatial.query(unit,unit.radius+Math.abs(step)+2).some(other=>movementBlockedBy(unit,other)&&!(rushing&&!allied(unit.ownerId,other.ownerId)&&['tank','artillery'].includes(other.kind))&&distance(other,next)<unit.radius+other.radius+.035);
    if(rushing&&step>0&&clear&&!fixedBlocker)ramAlongTankPath(unit,next);
    const blocked=spatial.query(unit,unit.radius+Math.abs(step)+2).some(other=>movementBlockedBy(unit,other)&&distance(other,next)<unit.radius+other.radius+.035);
    if(Math.abs(step)>.0001&&!blocked&&clear){const from={x:unit.x,y:unit.y,z:unit.z};unit.x=next.x;unit.z=next.z;unit.y=groundHeight(unit);crushAlongTankPath(unit,from,next);unit.moving=true;}
    else if(Math.abs(step)>.0001)unit.driveSpeed=0;
    unit.speed=Math.abs(unit.driveSpeed);unit.y=groundHeight(unit);
  }
  function manualMove(unit,input,dt){
    unit.sprinting=unit.kind==='soldier'&&!!input.sprint&&!input.aim&&Math.hypot(input.forward,input.right)>.01;
    if(unit.kind==='helicopter'){manualFlight(unit,input,dt);return;}
    if(unit.kind==='tank'){manualTank(unit,input,dt);return;}
    const spec=unitRules[unit.kind],motion=MILITARY_MOTION[unit.kind],air=unit.kind==='helicopter',length=Math.min(1,Math.hypot(input.forward,input.right)),normal=Math.max(1,Math.hypot(input.forward,input.right));
    const dx=(Math.sin(input.aimYaw)*input.forward-Math.cos(input.aimYaw)*input.right)/normal,dz=(Math.cos(input.aimYaw)*input.forward+Math.sin(input.aimYaw)*input.right)/normal;
    const infantry=unit.kind==='soldier',desired=infantry?input.aimYaw:length>.001?Math.atan2(dx,dz):input.aimYaw;
    // Infantry keeps its weapon toward the sightline while WASD independently
    // strafes or backpedals. Vehicle chassis still steer into their travel.
    if(length>.001||infantry)turnChassis(unit,desired,dt);
    const error=Math.abs(militaryAngle(desired-unit.heading)),speed=spec.speed*speedMultiplier(unit)*(unit.sprinting?1.65:1)*length*(infantry?1:clamp((.8-error)/.6,0,1));
    unit.speed=militaryApproach(unit.speed,speed,(speed>unit.speed?motion.acceleration:motion.braking)*dt);
    const step=unit.speed*dt*(infantry?(length>.001?1:0):(error>1.1?0:1)),sx=(infantry?dx/Math.max(length,.001):Math.sin(unit.heading))*step,sz=(infantry?dz/Math.max(length,.001):Math.cos(unit.heading))*step,next=offset(unit,sx,sz);
    const neighbors=spatial.query(unit,unit.radius+2),blocked=neighbors.some(other=>movementBlockedBy(unit,other)&&distance(other,next)<unit.radius+other.radius+.035);
    if(step>.0001&&!blocked&&navigation.segment(unit,next,unit.radius,air)){unit.x=next.x;unit.z=next.z;unit.moving=true;}else if(step>.0001)unit.speed=0;
    const height=groundHeight(unit);
    if(unit.kind==='soldier'){
      if(input.jumpPressed&&(unit.jumpHeight??0)<=.001){unit.jumpVelocity=3.8;input.jumpPressed=false;}
      if((unit.jumpVelocity??0)!==0||(unit.jumpHeight??0)>0){unit.jumpVelocity=(unit.jumpVelocity??0)-10*dt;unit.jumpHeight=Math.max(0,(unit.jumpHeight??0)+unit.jumpVelocity*dt);if(!unit.jumpHeight)unit.jumpVelocity=0;}
    }
    unit.y=height+(air?MILITARY_RULES.hoverHeight:(unit.jumpHeight??0));
  }
  function inputAimPoint(unit,input){
    let aimAt=input.aimAt;
    // The range circle limits the landing point, not the cursor. Preview,
    // turret alignment and firing all use the same terrain-height edge point.
    if(aimAt&&unit.kind==='artillery'&&distance(unit,aimAt)>unitRules.artillery.range){const d=delta(unit,aimAt),length=Math.hypot(d.x,d.z),point=offset(unit,d.x/length*unitRules.artillery.range,d.z/length*unitRules.artillery.range);aimAt={...point,y:surfaceAt(point.x,point.z).height};}
    return aimAt;
  }
  function spreadForward(forward,angle){
    if(!angle)return forward;
    const azimuth=random()*Math.PI*2,radius=Math.sqrt(random())*Math.tan(angle),flat=Math.max(.0001,Math.hypot(forward.x,forward.z));
    const right={x:forward.z/flat,y:0,z:-forward.x/flat},up={x:-forward.y*forward.x/flat,y:flat,z:-forward.y*forward.z/flat};
    const x=forward.x+right.x*Math.cos(azimuth)*radius+up.x*Math.sin(azimuth)*radius,y=forward.y+up.y*Math.sin(azimuth)*radius,z=forward.z+right.z*Math.cos(azimuth)*radius+up.z*Math.sin(azimuth)*radius,length=Math.hypot(x,y,z);
    return{x:x/length,y:y/length,z:z/length};
  }
  function directHit(unit,muzzle,forward,travel){
    const spec=unitRules[unit.kind];let target=null;
    for(const enemy of spatial.query(unit,spec.range+2)){
      if(enemy.founder||enemy.hp<=0||allied(unit.ownerId,enemy.ownerId))continue;
      const range=distance(unit,enemy);if(range<(spec.minRange??0)||range>spec.range+2)continue;
      const relative=localPoint(unit,enemy,enemy.y+unitRules[enemy.kind].height*.5),rx=enemy.radius+.06,ry=unitRules[enemy.kind].height*.5+.06;
      const vx=(muzzle.x-relative.x)/rx,vy=(muzzle.y-relative.y)/ry,vz=(muzzle.z-relative.z)/rx,dx=forward.x/rx,dy=forward.y/ry,dz=forward.z/rx;
      const a=dx*dx+dy*dy+dz*dz,b=vx*dx+vy*dy+vz*dz,c=vx*vx+vy*vy+vz*vz-1,discriminant=b*b-a*c;
      if(discriminant<0)continue;const entry=(-b-Math.sqrt(discriminant))/a,exit=(-b+Math.sqrt(discriminant))/a,along=entry>=0?entry:exit;
      if(along<0||along>travel+.03)continue;target=enemy;travel=Math.min(travel,along);
    }
    return{target,travel};
  }
  function manualShot(unit,input,{spread=false}={}){
    const spec=unitRules[unit.kind],weapon=MILITARY_WEAPONS[unit.kind],aimAt=inputAimPoint(unit,input),solution=aimAt?weaponSolution(unit,aimAt):null,muzzle=getMilitaryMuzzle({...unit,x:0,y:0,z:0});
    const forward=spread?spreadForward(getMilitaryForward(unit),unit.kind==='soldier'?(input.aim?spec.aimSpread:spec.spread)*(unit.abilityActiveUntil>elapsed?MILITARY_ABILITIES.soldier.spreadMultiplier:1):0):getMilitaryForward(unit),flat=Math.max(.001,Math.hypot(forward.x,forward.z));
    let target=null,travel=spec.range,arcHeight=0;
    if(solution&&unit.kind!=='artillery'&&!weapon.fixed)travel=Math.min(travel,Math.hypot(solution.to.x-muzzle.x,solution.to.y-muzzle.y,solution.to.z-muzzle.z));
    if(unit.kind!=='artillery')({target,travel}=directHit(unit,muzzle,forward,travel));
    let horizontal=travel*flat;
    if(unit.kind==='artillery'){horizontal=Math.min(spec.range,solution?Math.hypot(solution.to.x-muzzle.x,solution.to.z-muzzle.z):spec.range);const duration=horizontal/(ARTILLERY_BALLISTICS.muzzleSpeed*flat);arcHeight=ARTILLERY_BALLISTICS.gravity*duration*duration/8;}
    const valid=(solution?.valid??true)&&(!aimAt||distance(unit,aimAt)>=(spec.minRange??0));
    return{aimAt,solution,target,valid,shot:{arcHeight,forward,to:{x:muzzle.x+forward.x/flat*horizontal,z:muzzle.z+forward.z/flat*horizontal}}};
  }
  function manualAim(unit,input,dt){
    if(unit.founder){unit.aimYaw=unit.elevation=0;unit.triggerQueuedUntil=0;return;}
    const trigger=input.fire||elapsed<(unit.triggerQueuedUntil??0);
    const weapon=MILITARY_WEAPONS[unit.kind],aimAt=inputAimPoint(unit,input);let solution=aimAt?weaponSolution(unit,aimAt):null;
    if(weapon.fixed){
      turnChassis(unit,solution?unit.heading+solution.yaw:input.aimYaw,dt);
      const pitch=solution?-solution.elevation:-input.aimPitch;
      unit.pitch=militaryApproach(unit.pitch,clamp(pitch,weapon.bodyMinPitch,weapon.bodyMaxPitch)*flightAttitude(unit),weapon.bodyPitchRate*dt);unit.aimYaw=unit.elevation=0;
      // A fixed gun fires immediately along the actual airframe, including
      // during turns. It never silently waits for a hidden weapon servo.
      if(!trigger||elapsed+1e-8<unit.nextShotAt)return;
      const plan=manualShot(unit,input,{spread:true});shoot(unit,plan.target,plan.shot,true);return;
    }
    const requestedYaw=solution?.yaw??militaryAngle(input.aimYaw-unit.heading),requestedElevation=solution?.elevation??input.aimPitch;
    if(weapon.yawLimit<Math.PI&&!unit.moving&&Math.abs(requestedYaw)>weapon.yawLimit*.72){turnChassis(unit,unit.heading+requestedYaw,dt);if(aimAt)solution=weaponSolution(unit,aimAt);}
    const yaw=solution?.yaw??militaryAngle(input.aimYaw-unit.heading),elevation=solution?.elevation??requestedElevation;
    unit.aimYaw=militaryTurn(unit.aimYaw,clamp(yaw,-weapon.yawLimit,weapon.yawLimit),weapon.yawRate*dt);
    unit.elevation=militaryApproach(unit.elevation,clamp(elevation,weapon.minElevation,weapon.maxElevation),weapon.elevationRate*dt);
    if(solution?.valid===false||aimAt&&distance(unit,aimAt)<(unitRules[unit.kind].minRange??0)){unit.triggerQueuedUntil=0;return;}
    if(!trigger||elapsed+1e-8<unit.nextShotAt||Math.abs(militaryAngle(yaw-unit.aimYaw))>weapon.tolerance||Math.abs(elevation-unit.elevation)>weapon.tolerance)return;
    const plan=manualShot(unit,input,{spread:true});if(plan.valid)shoot(unit,plan.target,plan.shot,true);else unit.triggerQueuedUntil=0;
  }
  function aimPreview(playerId,{pose}={}){
    const controlled=controlledUnit(playerId);if(!controlled||controlled.founder||controlled.hp<=0)return null;
    const input=directInputs.get(playerId)??{aimYaw:controlled.heading,aimPitch:0};
    const unit={...controlled,...pose};
    if(unit.kind==='artillery'){
      // Preview the intended landing solution at render cadence, independently
      // of the slower physical turret servo. Actual shots still wait for the
      // real barrel to align and use this same ballistic/obstruction solver.
      const aimAt=inputAimPoint(unit,input),solution=aimAt?weaponSolution(unit,aimAt):null;
      unit.aimYaw=solution?.yaw??militaryAngle(input.aimYaw-unit.heading);
      unit.elevation=solution?.elevation??input.aimPitch;
    }
    const plan=manualShot(unit,input),path=shotTrajectory(unit,plan.shot,true,true);
    const spec=unitRules[unit.kind];return{from:{...path.from},to:{...path.to},localFrom:{...path.localFrom},localTo:{...path.localTo},arcHeight:path.arcHeight,duration:path.duration,splash:unit.kind==='artillery'&&unit.abilityArmed?MILITARY_ABILITIES.artillery.radius+spec.splash:spec.splash,range:spec.range,minRange:spec.minRange??0,valid:plan.valid&&!path.blocked,aimAt:plan.aimAt?{...plan.aimAt}:null};
  }
  function command(ownerId,ids,order){
    if(disposed||!Array.isArray(ids)||!['move','attack','stop'].includes(order?.type))return{ok:false,code:'invalid-order'};
    if(match.player(ownerId)?.role==='tps')return{ok:false,code:'role-restricted'};
    const selected=[...new Set(ids)].map(id=>lookup.get(id)).filter(u=>u?.ownerId===ownerId&&!u.founder&&u.hp>0&&!match.controller(u.id));if(!selected.length)return{ok:false,code:'no-units'};
    if(order.type==='move'&&!finitePoint(order))return{ok:false,code:'invalid-target'};
    const enemy=order.type==='attack'?lookup.get(order.targetId):null;if(order.type==='attack'&&(!enemy||enemy.founder||allied(enemy.ownerId,ownerId)))return{ok:false,code:'invalid-target'};
    const columns=Math.ceil(Math.sqrt(selected.length)),spacing=selected.some(u=>u.kind!=='soldier')?3:.85;
    let accepted=0;selected.forEach((unit,index)=>{
      let destination=null;if(order.type==='move'){destination=navigation.nearest(offset(order,(index%columns-(Math.min(columns,selected.length)-1)/2)*spacing,(Math.floor(index/columns)-(Math.ceil(selected.length/columns)-1)/2)*spacing),unit.radius,unit.kind==='helicopter',6,unit.kind==='tank');if(!destination)return;}
      accepted++;if(order.type==='attack'&&unit.order?.type==='attack'&&unit.order.targetId===enemy.id)return;
      if(order.type==='move'&&unit.order?.type==='move'&&distance(unit.order,destination)<.2&&!!unit.order.engage===!!order.engage)return;
      unit.order=order.type==='move'?{type:'move',...destination,...(order.engage?{engage:true}:{})}:order.type==='attack'?{type:'attack',targetId:enemy.id}:null;
      unit.path=[];unit.pathIndex=0;unit.goal=null;unit.targetId=enemy?.id??null;unit.nextRouteAt=elapsed;unit.nextTargetAt=elapsed;unit.routeFailures=0;unit.shotPlan=null;unit.standOffTargetId=null;
    });return accepted?{ok:true,count:accepted}:{ok:false,code:'blocked-target'};
  }
  function nearestEnemy(unit){if(unit.founder)return null;const spec=unitRules[unit.kind];let best=null,d2=spec.range**2;
    for(const other of spatial.query(unit,spec.range)){stats.targetChecks++;if(other.founder||allied(other.ownerId,unit.ownerId)||other.hp<=0)continue;
      const sq=distance(unit,other)**2+(unit.y-other.y)**2;if(sq<d2&&sq>=(spec.minRange??0)**2&&weaponSolution(unit,other).valid){d2=sq;best=other;}}
    return best;
  }
  function inRange(unit,target){if(unit.founder||target.founder)return false;const spec=unitRules[unit.kind],range=Math.hypot(distance(unit,target),unit.y-target.y);return range<=spec.range&&range>=(spec.minRange??0)&&weaponSolution(unit,target).valid;}
  function weaponSolution(unit,target,offset={x:0,y:0,z:0}){
    const weapon=MILITARY_WEAPONS[unit.kind],relative=localPoint(unit,target,target.y+(unitRules[target.kind]?.height??0)*.55),to={x:relative.x+offset.x,y:relative.y+offset.y,z:relative.z+offset.z};
    if(weapon.fixed){
      const muzzle=weapon.muzzles?[0,(weapon.muzzles[0][1]+weapon.muzzles[1][1])*.5,(weapon.muzzles[0][2]+weapon.muzzles[1][2])*.5]:weapon.muzzle,roll=unit.roll??0,lateral=muzzle[0]*Math.cos(roll)-(muzzle[1]-weapon.bodyPivot[1])*Math.sin(roll),vertical=muzzle[0]*Math.sin(roll)+(muzzle[1]-weapon.bodyPivot[1])*Math.cos(roll),radius=Math.hypot(to.x,to.z);
      const heading=Math.atan2(to.x,to.z)-Math.asin(clamp(lateral/Math.max(radius,.0001),-1,1)),forward=to.x*Math.sin(heading)+to.z*Math.cos(heading),height=to.y-weapon.bodyPivot[1],length=Math.hypot(forward,height),pitch=Math.asin(clamp(vertical/Math.max(length,.0001),-1,1))-Math.atan2(height,forward);
      return{yaw:militaryAngle(heading-unit.heading),elevation:-pitch,arcHeight:0,to,valid:radius>=Math.abs(lateral)&&pitch>=weapon.bodyMinPitch&&pitch<=weapon.bodyMaxPitch};
    }
    // Solve the yaw/elevation pivots directly. Iterating from the current
    // barrel pose is unstable when a close target sits beside an offset pod.
    const pose={kind:unit.kind,x:0,y:0,z:0,heading:unit.heading,pitch:unit.pitch,roll:unit.roll};
    const iterations=unit.kind==='artillery'?12:1;
    let yaw=0,elevation=weapon.restElevation,arcHeight=unit.kind==='artillery'?solveArtilleryFlight(Math.hypot(to.x,to.z),to.y).arcHeight:0,reachable=true,ballisticValid=true;
    for(let i=0;i<iterations;i++){
      // All canonical body pivots lie on the Y axis, so heading leaves that
      // point unchanged. Undo body lean around it before solving the mount.
      const local=getMilitaryLocalDirection(unit,{x:to.x,y:to.y+4*arcHeight-weapon.bodyPivot[1],z:to.z});local.y+=weapon.bodyPivot[1];
      const x=local.x-weapon.yawPivot[0],y=local.y-weapon.yawPivot[1],z=local.z-weapon.yawPivot[2],radius=Math.hypot(x,z);
      const lateral=weapon.muzzle[0]-weapon.yawPivot[0];reachable=radius>=Math.abs(lateral);
      yaw=militaryAngle(Math.atan2(x,z)-Math.asin(clamp(lateral/Math.max(radius,1e-9),-1,1)));
      const forward=x*Math.sin(yaw)+z*Math.cos(yaw)-(weapon.pitchPivot[2]-weapon.yawPivot[2]),vertical=y-(weapon.pitchPivot[1]-weapon.yawPivot[1]);
      const offset=weapon.muzzle[1]-weapon.pitchPivot[1],length=Math.hypot(forward,vertical);
      elevation=Math.atan2(vertical,forward)-Math.asin(clamp(offset/Math.max(length,1e-9),-1,1));
      if(unit.kind==='artillery'){pose.aimYaw=yaw;pose.elevation=elevation;const muzzle=getMilitaryMuzzle(pose),flight=solveArtilleryFlight(Math.hypot(to.x-muzzle.x,to.z-muzzle.z),to.y-muzzle.y);ballisticValid=flight.valid;if(i<iterations-1)arcHeight=flight.arcHeight;}
    }
    return{yaw,elevation,arcHeight,to,valid:reachable&&ballisticValid&&elevation>=weapon.minElevation&&elevation<=weapon.maxElevation};
  }

  function prepareShot(unit,target){
    if(unit.shotPlan?.targetId===target.id)return unit.shotPlan;
    const spec=unitRules[unit.kind],hit=random()<(target.kind==='helicopter'?spec.airAccuracy:spec.accuracy),offset={x:0,y:0,z:0};
    if(!hit){const angle=random()*Math.PI*2,miss=target.radius+1.2+random()*2;offset.x=Math.cos(angle)*miss;offset.z=Math.sin(angle)*miss;if(target.kind==='helicopter')offset.y=-2-random()*2;}
    // A miss must still be a physically reachable firing solution.
    for(let i=0;i<4&&!weaponSolution(unit,target,offset).valid;i++){offset.x*=.5;offset.y*=.5;offset.z*=.5;}
    return unit.shotPlan={targetId:target.id,hit,offset};
  }
  function shotObstruction(unit,muzzle,forward,length,{dynamic=true}={}){
    const placements=getPlacements()??[];
    if(placements!==shotPlacements){
      shotPlacements=placements;shotBodies=createMilitarySpatial(world);
      for(const item of placements)for(const body of walkingPlacementShapes(world,item)){
        if(body.cameraOnly)continue;const radius=(body.radius??Math.hypot(body.width,body.depth)*.5)+Math.hypot(body.x,body.z);
        if(Number.isFinite(radius))shotBodies.insert(body,item,radius);
      }
    }
    const start=chartPoint(unit,muzzle);surfacePoint(world,start.x,start.y,start.z,shotOrigin);
    shotDirection.set(forward.x,forward.y,forward.z).transformDirection(surfaceFrame(world,unit.x,unit.z,frameScratch));
    // Query only the travelled segment's catchment. A later arc segment must
    // not repeatedly inspect every obstacle between it and the launch point.
    const center=chartPoint(unit,{x:muzzle.x+forward.x*length*.5,y:muzzle.y+forward.y*length*.5,z:muzzle.z+forward.z*length*.5}),radius=length*.5+.5;
    let distance=walkingRayDistance(shotBodies.query(center,radius),shotOrigin,shotDirection,length,{includeSupports:true});
    if(railCollisions){const bodies=railCollisions.queryBodies(center,radius);distance=walkingRayDistance(dynamic?bodies:bodies.filter(body=>!body.dynamic),shotOrigin,shotDirection,distance,{includeSupports:true});}
    // Check the real terrain along the muzzle ray as well. The shoulder
    // camera can see over a ridge while the lower weapon is still behind it.
    // Direct control, automatic fire and explosions share the same cover.
    const steps=Math.max(1,Math.ceil(distance/.35));let previous=0;
    const below=at=>{const p=chartPoint(unit,{x:muzzle.x+forward.x*at,y:muzzle.y+forward.y*at,z:muzzle.z+forward.z*at}),ground=surfaceAt(p.x,p.z);return ground&&ground.type!=='outside'&&Number.isFinite(ground.height)&&p.y<ground.height-.0001;};
    for(let step=1;step<=steps;step++){
      const at=distance*step/steps;if(!below(at)){previous=at;continue;}
      let low=previous,high=at;for(let i=0;i<9;i++){const middle=(low+high)*.5;if(below(middle))high=middle;else low=middle;}
      distance=low;break;
    }
    return distance;
  }
  function shotTrajectory(unit,solution,manual=false,preview=false){
    const spec=unitRules[unit.kind],localFrom=getMilitaryMuzzle({...unit,x:0,y:0,z:0}),forward=solution.forward??getMilitaryForward(unit),horizontal=Math.hypot(solution.to.x-localFrom.x,solution.to.z-localFrom.z),flat=Math.max(.001,Math.hypot(forward.x,forward.z)),artillery=unit.kind==='artillery';
    let duration=artillery?horizontal/(ARTILLERY_BALLISTICS.muzzleSpeed*flat):undefined,arcHeight=artillery?ARTILLERY_BALLISTICS.gravity*duration*duration/8:solution.arcHeight;
    const localTo={x:localFrom.x+forward.x/flat*horizontal,y:localFrom.y+forward.y/flat*horizontal-4*arcHeight,z:localFrom.z+forward.z/flat*horizontal};
    let length=Math.hypot(localTo.x-localFrom.x,localTo.y-localFrom.y,localTo.z-localFrom.z),blocked=false;
    // Automatic direct fire is checked only as it travels, avoiding a second
    // full terrain sweep per bullet. Preview and low-frequency artillery can
    // predict static cover; a moving carriage must be tested at arrival.
    if(manual&&unit.kind!=='artillery'){
      const allowed=shotObstruction(unit,localFrom,forward,length,{dynamic:preview});
      if(allowed<length-.0001){localTo.x=localFrom.x+forward.x*allowed;localTo.y=localFrom.y+forward.y*allowed;localTo.z=localFrom.z+forward.z*allowed;blocked=true;length=allowed;}
    }
    if(artillery){
      // Trace the same parabola shown by the preview/effect against simple
      // scenery bodies and terrain. Truncating time also truncates its drop,
      // so a shell hitting cover still obeys the original launch velocity.
      const steps=Math.max(8,Math.ceil(horizontal/1.5)),endpoint={...localTo},originalArc=arcHeight;
      const pointAt=t=>({x:localFrom.x+(endpoint.x-localFrom.x)*t,y:localFrom.y+(endpoint.y-localFrom.y)*t+4*originalArc*t*(1-t),z:localFrom.z+(endpoint.z-localFrom.z)*t});
      let previous=localFrom;
      for(let i=1;i<=steps;i++){
        const next=pointAt(i/steps),dx=next.x-previous.x,dy=next.y-previous.y,dz=next.z-previous.z,segment=Math.hypot(dx,dy,dz),direction={x:dx/segment,y:dy/segment,z:dz/segment},allowed=shotObstruction(unit,previous,direction,segment,{dynamic:preview});
        if(allowed<segment-.0001){const fraction=Math.min(1,Math.max(.001/duration,((i-1)+allowed/segment)/steps));Object.assign(localTo,pointAt(fraction));duration*=fraction;arcHeight=ARTILLERY_BALLISTICS.gravity*duration*duration/8;blocked=true;break;}previous=next;
      }
    }
    const from=chartPoint(unit,localFrom),to=chartPoint(unit,localTo);duration??=spec.projectileSpeed?Math.max(.025,length/spec.projectileSpeed):{shell:.7,rocket:.8}[spec.projectile]??.3;
    return{from,to,localFrom,localTo,forward,arcHeight,blocked,duration};
  }
  function enqueueShot(unit,path,{target=null,hit=true,ability,projectile=unitRules[unit.kind].projectile,attack=unitRules[unit.kind].attack,splash=unitRules[unit.kind].splash,delay=0,progressive=true,muzzle=true}={}){
    const projectileId=`military-shot-${nextProjectileId++}`,surfaceOrigin={x:unit.x,y:unit.y,z:unit.z},shot={projectileId,unitId:unit.id,ownerId:unit.ownerId,kind:unit.kind,projectile,ability,targetId:target?.id??null,position:path.to,hit,attack,splash,path,surfaceOrigin,progressive,progress:0,hitIds:progressive?new Set():null};
    const visual={type:'shot',projectileId,unitId:unit.id,ownerId:unit.ownerId,kind:unit.kind,projectile,ability,shotSequence:unit.shotSequence++,hit,muzzle,...path,surfaceOrigin,localForward:path.forward};
    const launch={at:elapsed+delay,shot,visual};if(delay)pendingShots.push(launch);else launchShot(launch);
  }
  function launchShot({shot,visual}){shot.launchedAt=elapsed;shot.at=elapsed+shot.path.duration;projectiles.push(shot);event(visual);stats.shots++;}
  function launchPendingShots(){for(let i=pendingShots.length-1;i>=0;i--)if(pendingShots[i].at<=elapsed+1e-8){launchShot(pendingShots[i]);pendingShots.splice(i,1);}}
  function launchHelix(unit){
    const spec=MILITARY_ABILITIES.helicopter,forward=getMilitaryForward({...unit,shotSequence:0});
    // The paired missiles follow the airframe's real fixed weapon direction.
    // Their shared centreline is not steered toward an off-axis crosshair.
    const central={...forward};
    // Derive the centreline from both fixed guns, which also respects pitch/roll.
    const other=getMilitaryForward({...unit,shotSequence:1}),norm=Math.hypot(forward.x+other.x,forward.y+other.y,forward.z+other.z);
    central.x=(forward.x+other.x)/norm;central.y=(forward.y+other.y)/norm;central.z=(forward.z+other.z)/norm;
    const range=spec.range,duration=range/spec.speed,localCenter=getMilitaryMuzzle({...unit,x:0,y:0,z:0,shotSequence:0}),opposite=getMilitaryMuzzle({...unit,x:0,y:0,z:0,shotSequence:1});
    const localTo={x:(localCenter.x+opposite.x)*.5+central.x*range,y:(localCenter.y+opposite.y)*.5+central.y*range,z:(localCenter.z+opposite.z)*.5+central.z*range};
    for(let i=0;i<2;i++){
      // Keep corkscrew speed constant when flight distance changes. Both the
      // collision sweep and trail renderer consume this same trajectory.
      const localFrom=i?opposite:localCenter,path={localFrom:{...localFrom},localTo:{...localTo},from:chartPoint(unit,localFrom),to:chartPoint(unit,localTo),forward:{...central},arcHeight:0,duration,helixPhase:i*Math.PI,helixRadius:spec.radius,helixTurns:duration*spec.turnsPerSecond};
      enqueueShot(unit,path,{ability:'helix',projectile:'helix',attack:spec.attack,splash:spec.splash,progressive:true});
    }
    unit.lastShotAt=elapsed;
  }
  function shoot(unit,target,solution,manual=false){
    const spec=unitRules[unit.kind],special=manual&&unit.humanControlled&&unit.abilityArmed,ability=special&&unit.kind==='artillery'?'barrage':null,count=ability==='barrage'?MILITARY_ABILITIES.artillery.rounds:1;
    if(projectileLoad()+count>MILITARY_RULES.maxProjectiles)return;
    const path=shotTrajectory(unit,solution,manual),hit=!path.blocked&&(manual||unit.shotPlan?.hit);if(path.blocked)target=null;
    if(ability==='barrage'){
      const burst=MILITARY_ABILITIES.artillery,rotation=random()*Math.PI*2;
      for(let i=0;i<burst.rounds;i++){
        const r=burst.radius*Math.sqrt(i/(burst.rounds-1)),angle=rotation+i*2.399963229728653;let point=offset(path.to,Math.cos(angle)*r,Math.sin(angle)*r),d=delta(unit,point),length=Math.hypot(d.x,d.z);
        if(length>spec.range){point=offset(unit,d.x/length*spec.range,d.z/length*spec.range);}
        const aimAt={...point,y:surfaceAt(point.x,point.z).height},aim=weaponSolution(unit,aimAt),pose={...unit,aimYaw:aim.yaw,elevation:aim.elevation},trajectory=shotTrajectory(pose,aim,true);
        enqueueShot(unit,trajectory,{ability,projectile:'arc',delay:i*burst.launchInterval,splash:spec.splash});
      }
    }else enqueueShot(unit,path,{target,hit});
    if(ability)unit.abilityArmed=false;
    unit.lastShotAt=elapsed;unit.triggerQueuedUntil=0;const interval=spec.interval/(unit.kind==='soldier'&&unit.abilityActiveUntil>elapsed?MILITARY_ABILITIES.soldier.attackRate:1);
    unit.nextShotAt=(elapsed-unit.nextShotAt<interval?unit.nextShotAt:elapsed)+interval;unit.shotPlan=null;
  }
  function damage(unit,amount,{ignoreShield=false,cause}={}){if(unit.founder)return;const reduced=!ignoreShield&&shielded(unit),armored=ramActive(unit),applied=amount*(reduced?MILITARY_RULES.shieldMultiplier:1)*(armored?MILITARY_ABILITIES.tank.damageMultiplier:1);unit.hp=Math.max(0,unit.hp-applied);stats.damage+=applied;if(reduced||armored)stats.shieldedDamage+=amount-applied;
    event({type:'damage',unitId:unit.id,amount:applied,shielded:reduced,armored,...(cause?{cause}:{})});if(unit.hp<=0&&unit.active){controlBonus(unit,false);unit.active=false;stats.kills++;event({type:'destroyed',unitId:unit.id,kind:unit.kind,ownerId:unit.ownerId,position:{x:unit.x,y:unit.y,z:unit.z},heading:unit.heading,aimYaw:unit.aimYaw,groundY:unit.groundY??surfaceAt(unit.x,unit.z).height,...(cause?{cause}:{})});}}
  function resolveImpact(shot,position=shot.position,{terminal=true,directTarget=null,flightProgress,obstructed=false}={}){
    let hits=0;
    if(shot.splash>0){for(const target of spatial.query(position,shot.splash+1)){
      if(target.founder||target.hp<=0||allied(target.ownerId,shot.ownerId))continue;const range=Math.hypot(distance(target,position),target.y+unitRules[target.kind].height*.55-position.y);
      if(range<=shot.splash+target.radius*.35){
        // A wall that stops the shell also shields bodies on its other side.
        // Start just outside the impact surface to avoid blocking the exposed
        // side with a floating-point self-intersection at the contact point.
        const toward=localPoint(position,target,target.y+unitRules[target.kind].height*.5),length=Math.hypot(toward.x,toward.y,toward.z);
        if(target!==directTarget&&length>.02){const direction={x:toward.x/length,y:toward.y/length,z:toward.z/length},start={x:direction.x*.01,y:direction.y*.01,z:direction.z*.01};
          if(shotObstruction(position,start,direction,length-.01)<length-.04)continue;}
        const direct=target===directTarget||shot.hit&&target.id===shot.targetId&&Math.hypot(distance(target,position)/(target.radius+.08),(target.y+unitRules[target.kind].height*.5-position.y)/(unitRules[target.kind].height*.5+.08))<=1;
        damage(target,direct?shot.attack:Math.max(1,Math.round(shot.attack*(1-.55*clamp(range/shot.splash,0,1)))));hits++;}
    }}else{
      const target=directTarget??(!shot.progressive&&!obstructed&&lookup.get(shot.targetId));if((shot.hit||directTarget)&&target?.hp>0&&!target.founder&&!allied(target.ownerId,shot.ownerId)&&(directTarget||Math.hypot(distance(target,position),target.y+unitRules[target.kind].height*.5-position.y)<target.radius+.8)){damage(target,shot.attack);hits++;}
    }
    stats.hits+=hits;event({type:'impact',projectileId:shot.projectileId,projectile:shot.projectile,ability:shot.ability,kind:shot.kind,position,localPosition:localPoint(shot.surfaceOrigin,position,position.y),splash:shot.splash,hit:hits>0,terminal,...(flightProgress!==undefined?{flightProgress}:{})});
  }
  function projectileContacts(shot,from,to){
    const dx=to.x-from.x,dy=to.y-from.y,dz=to.z-from.z,length=Math.hypot(dx,dy,dz),center=chartPoint(shot.surfaceOrigin,{x:(from.x+to.x)*.5,y:(from.y+to.y)*.5,z:(from.z+to.z)*.5}),contacts=[];
    if(length<1e-9)return contacts;
    for(const target of spatial.query(center,length*.5+2)){
      if(target.founder||target.hp<=0||target.id===shot.unitId||shot.hitIds.has(target.id))continue;
      if(shot.ability==='piercing'&&distance(shot.surfaceOrigin,target)<unitRules.tank.minRange)continue;
      const p=localPoint(shot.surfaceOrigin,target,target.y+unitRules[target.kind].height*.5),rx=target.radius+.06,ry=unitRules[target.kind].height*.5+.06;
      const vx=(from.x-p.x)/rx,vy=(from.y-p.y)/ry,vz=(from.z-p.z)/rx,sx=dx/rx,sy=dy/ry,sz=dz/rx,a=sx*sx+sy*sy+sz*sz,b=vx*sx+vy*sy+vz*sz,c=vx*vx+vy*vy+vz*vz-1,discriminant=b*b-a*c;
      if(discriminant<0)continue;const enter=(-b-Math.sqrt(discriminant))/a,exit=(-b+Math.sqrt(discriminant))/a;
      if(exit<0||enter>1)continue;contacts.push({target,t:Math.max(0,enter)});
    }
    return contacts.sort((a,b)=>a.t-b.t);
  }
  function advanceProjectile(shot){
    const end=Math.min(1,(elapsed-shot.launchedAt)/shot.path.duration),begin=shot.progress;if(end<=begin)return false;
    const length=Math.hypot(shot.path.localTo.x-shot.path.localFrom.x,shot.path.localTo.y-shot.path.localFrom.y,shot.path.localTo.z-shot.path.localFrom.z),steps=shot.path.arcHeight||shot.path.helixRadius?Math.max(1,Math.ceil((end-begin)*length/.4)):1;
    let from=militaryProjectileLocalPoint(shot.path,begin,{});
    for(let i=1;i<=steps;i++){
      const t=begin+(end-begin)*i/steps,to=militaryProjectileLocalPoint(shot.path,t,{}),dx=to.x-from.x,dy=to.y-from.y,dz=to.z-from.z,segment=Math.hypot(dx,dy,dz);
      if(segment<1e-9){from=to;continue;}
      const allowed=shotObstruction(shot.surfaceOrigin,from,{x:dx/segment,y:dy/segment,z:dz/segment},segment),fraction=allowed/segment;
      for(const contact of projectileContacts(shot,from,to)){
        if(contact.t>fraction+1e-7)break;const point=chartPoint(shot.surfaceOrigin,{x:from.x+dx*contact.t,y:from.y+dy*contact.t,z:from.z+dz*contact.t});shot.hitIds.add(contact.target.id);
        resolveImpact(shot,point,{terminal:shot.ability!=='piercing',directTarget:contact.target,flightProgress:begin+(end-begin)*((i-1)+contact.t)/steps});
        if(shot.ability!=='piercing')return true;
      }
      if(allowed<segment-.0001){resolveImpact(shot,chartPoint(shot.surfaceOrigin,{x:from.x+dx*fraction,y:from.y+dy*fraction,z:from.z+dz*fraction}),{obstructed:true,flightProgress:begin+(end-begin)*((i-1)+fraction)/steps});return true;}
      from=to;
    }
    shot.progress=end;if(end>=1){resolveImpact(shot,chartPoint(shot.surfaceOrigin,from),{obstructed:shot.path.blocked,flightProgress:1});return true;}return false;
  }
  function impacts(){for(let i=projectiles.length-1;i>=0;i--){const shot=projectiles[i];if(shot.progressive){if(advanceProjectile(shot))projectiles.splice(i,1);continue;}if(shot.at>elapsed)continue;projectiles.splice(i,1);resolveImpact(shot);}}
  function turnChassis(unit,target,dt){
    const stabilized=unit.kind==='artillery'?getMilitaryForward(unit):null;
    const previous=unit.heading,remaining=Math.max(0,MILITARY_MOTION[unit.kind].turnRate*dt-(unit.turnSpent??0));unit.heading=militaryTurn(previous,target,remaining);
    const change=militaryAngle(unit.heading-previous);unit.turnVelocity+=change/dt;unit.turnSpent=(unit.turnSpent??0)+Math.abs(change);
    // Chassis movement is not an aim input. Counter-rotate the howitzer's
    // mount before its intentional aiming servo moves; the hull carries the
    // barrel only after physical traverse/elevation limits are reached.
    if(stabilized){const weapon=MILITARY_WEAPONS.artillery,local=getMilitaryLocalDirection(unit,stabilized);unit.aimYaw=clamp(Math.atan2(local.x,local.z),-weapon.yawLimit,weapon.yawLimit);unit.elevation=clamp(Math.atan2(local.y,Math.hypot(local.x,local.z)),weapon.minElevation,weapon.maxElevation);}
  }
  function move(unit,goal,dt){const spec=unitRules[unit.kind],motion=MILITARY_MOTION[unit.kind],air=unit.kind==='helicopter';
    if(air&&unit.flightHeight<.8)unit.flightHeight=MILITARY_RULES.hoverHeight;
    if(!unit.goal||distance(goal,unit.goal)>2.5){unit.goal={...goal};unit.path=[];unit.pathIndex=0;unit.nextRouteAt=Math.min(unit.nextRouteAt,elapsed);}
    if(!unit.path.length&&elapsed>=unit.nextRouteAt&&routeBudget>0){routeBudget--;unit.path=navigation.path(unit,unit.goal,spec.radius,air,{maxNodes:unit.routeFailures?900:300,coarse:unit.routeFailures>0,crushTrees:unit.kind==='tank'})??[];unit.pathIndex=0;unit.routeFailures=unit.path.length?0:unit.routeFailures+1;unit.nextRouteAt=elapsed+(unit.path.length?1.5:Math.min(12,1.5*2**Math.min(3,unit.routeFailures)));}
    let waypoint=unit.path[unit.pathIndex];if(!waypoint)return false;let d=distance(unit,waypoint);
    if(d<.07){unit.pathIndex++;if(unit.pathIndex>=unit.path.length){const complete=unit.path.complete!==false;unit.path=[];unit.nextRouteAt=elapsed;unit.goal=complete?null:unit.goal;if(complete&&unit.order?.type==='move')unit.order=null;if(complete&&unit.botDriver)unit.botDriveGoal=null;return false;}waypoint=unit.path[unit.pathIndex];d=distance(unit,waypoint);}
    const headingDelta=delta(unit,waypoint);let dx=headingDelta.x/d,dz=headingDelta.z/d;
    const neighbors=spatial.query(unit,unit.radius+4);
    for(const other of neighbors){
      if(!movementBlockedBy(unit,other))continue;
      const relative=delta(unit,other),ox=relative.x,oz=relative.z,ahead=ox*dx+oz*dz,gap=unit.radius+other.radius+.14;
      // Begin yielding before contact so heavy chassis have room to turn.
      if(ahead>0&&ahead<gap+1.4&&Math.abs(ox*dz-oz*dx)<gap+.1){const length=Math.max(.001,Math.hypot(ox,oz));dx=(oz-ox*.18)/length;dz=(-ox-oz*.18)/length;break;}
    }
    const desiredHeading=Math.atan2(dx,dz);turnChassis(unit,desiredHeading,dt);
    const error=Math.abs(militaryAngle(desiredHeading-unit.heading));
    const alignment=clamp((.7-error)/.45,0,1),last=unit.pathIndex===unit.path.length-1;
    const targetSpeed=Math.min(spec.speed*alignment*(air?flightLift(unit):1),last?Math.sqrt(2*motion.braking*Math.max(0,d-.025)):spec.speed);
    unit.speed=militaryApproach(unit.speed,targetSpeed,(targetSpeed>unit.speed?motion.acceleration:motion.braking)*dt);
    // Pivot on the spot before reversing. Translation is always along the
    // chassis, never a lateral collision correction or a snap to a waypoint.
    const step=Math.min(d,unit.speed*dt)*(error>1.1?0:1),forwardX=Math.sin(unit.heading),forwardZ=Math.cos(unit.heading);
    let next=offset(unit,forwardX*step,forwardZ*step);
    const touches=point=>neighbors.some(other=>movementBlockedBy(unit,other)&&distance(point,other)<unit.radius+other.radius+.035);
    if(touches(next)){
      let low=0,high=1;for(let i=0;i<7;i++){const middle=(low+high)*.5,point=offset(unit,forwardX*step*middle,forwardZ*step*middle);if(touches(point))high=middle;else low=middle;}
      next=offset(unit,forwardX*step*low,forwardZ*step*low);unit.speed*=low;
    }
    if(air&&!flightStepClear(unit,next,dt)||!navigation.segment(unit,next,spec.radius,air,unit.kind==='tank')){
      // Keep turning toward this already-validated waypoint instead of
      // paying for a new route on every corner while the hull catches up.
      unit.speed=0;unit.blockedFor=(unit.blockedFor??0)+dt;
      if(unit.blockedFor>.8){unit.path=[];unit.nextRouteAt=elapsed+.5;unit.blockedFor=0;}return false;
    }
    unit.blockedFor=0;const actual=distance(unit,next),from={x:unit.x,y:unit.y,z:unit.z};unit.x=next.x;unit.z=next.z;if(!air)unit.y=groundHeight(unit);if(unit.kind==='tank')crushAlongTankPath(unit,from,next);return actual>.001;
  }
  function aim(unit,target,dt){
    if(unit.founder){unit.targetId=null;unit.shotPlan=null;return;}
    const weapon=MILITARY_WEAPONS[unit.kind];
    if(weapon.fixed){
      unit.aimYaw=unit.elevation=0;if(!target){unit.shotPlan=null;const forward=unit.velocityX*Math.sin(unit.heading)+unit.velocityZ*Math.cos(unit.heading);unit.pitch=militaryApproach(unit.pitch,clamp(forward/unitRules.helicopter.speed*.16,-.12,.16)*flightAttitude(unit),weapon.bodyPitchRate*dt);return;}
      const plan=prepareShot(unit,target),solution=weaponSolution(unit,target,plan.offset);turnChassis(unit,unit.heading+solution.yaw,dt);unit.pitch=militaryApproach(unit.pitch,clamp(-solution.elevation,weapon.bodyMinPitch,weapon.bodyMaxPitch)*flightAttitude(unit),weapon.bodyPitchRate*dt);
      const next=weaponSolution(unit,target,plan.offset);if(next.valid&&Math.abs(next.yaw)<weapon.tolerance&&Math.abs(next.elevation+unit.pitch)<weapon.tolerance&&elapsed>=unit.nextShotAt)shoot(unit,target,next);return;
    }
    if(!target){unit.shotPlan=null;if(unit.kind==='artillery')return;unit.aimYaw=militaryTurn(unit.aimYaw,0,weapon.yawRate*dt);unit.elevation=militaryApproach(unit.elevation,weapon.restElevation,weapon.elevationRate*dt);return;}
    const plan=prepareShot(unit,target);let solution=weaponSolution(unit,target,plan.offset);
    // Infantry and rocket pods have a finite traverse. A stationary body
    // turns to help them; driving vehicles retain their movement heading.
    if(weapon.yawLimit<Math.PI&&!unit.moving&&Math.abs(solution.yaw)>weapon.yawLimit*.72){const d=delta(unit,target);turnChassis(unit,Math.atan2(d.x,d.z),dt);solution=weaponSolution(unit,target,plan.offset);}
    const desiredYaw=clamp(solution.yaw,-weapon.yawLimit,weapon.yawLimit),desiredElevation=clamp(solution.elevation,weapon.minElevation,weapon.maxElevation);
    unit.aimYaw=militaryTurn(unit.aimYaw,desiredYaw,weapon.yawRate*dt);unit.elevation=militaryApproach(unit.elevation,desiredElevation,weapon.elevationRate*dt);
    const aligned=Math.abs(militaryAngle(solution.yaw-unit.aimYaw))<=weapon.tolerance&&Math.abs(solution.elevation-unit.elevation)<=weapon.tolerance;
    if(solution.valid&&aligned&&elapsed>=unit.nextShotAt)shoot(unit,target,solution);
  }
  function botHasFiringLane(unit,target){
    if(!target)return false;if(unit.kind==='artillery')return true;
    const cached=unit.botFiringLane;
    if(cached?.targetId===target.id&&elapsed<cached.until)return cached.clear;
    // Do not park outside a forest/city and fire endlessly into the first
    // building. One cached obstruction query lets attack-move keep advancing
    // through cover until the weapon has a real firing lane.
    const to=localPoint(unit,target,target.y+unitRules[target.kind].height*.55),from={x:0,y:MILITARY_WEAPONS[unit.kind].muzzle[1],z:0};
    const x=to.x-from.x,y=to.y-from.y,z=to.z-from.z,length=Math.hypot(x,y,z),clear=shotObstruction(unit,from,{x:x/length,y:y/length,z:z/length},length)>=length-target.radius-.1;
    unit.botFiringLane={targetId:target.id,until:elapsed+.7+unit.phase*.3,clear};return clear;
  }
  const combatStrength=unit=>unit.kind==='soldier'?1:unit.kind==='artillery'?4:6;
  function botTeamPlan(ownerId){
    const id=teamId(ownerId),previous=teamPlans.get(id);
    if(previous&&elapsed<previous.refreshAt)return previous;
    const cities=(getCities()??[]).filter(c=>c.ownerId&&!c.outpost&&!c.neutral&&!c.village&&(c.houseCount??3)>=3),own=cities.filter(c=>allied(c.ownerId,ownerId));
    const teamArmy=units.filter(u=>!u.founder&&u.hp>0&&allied(u.ownerId,ownerId)),origin=own[0]??teamArmy[0];
    let threatened=null,threatScore=0;
    for(const city of own){
      const radius=getMilitarySpawnZone(city).outerRadius+18;
      const enemies=spatial.query(city,radius).filter(u=>!u.founder&&u.hp>0&&!allied(u.ownerId,ownerId)&&distance(u,city)<radius);
      const danger=enemies.reduce((sum,u)=>sum+combatStrength(u),0);
      if(danger>threatScore){threatScore=danger;threatened=city;}
    }
    const candidates=cities.filter(c=>!allied(c.ownerId,ownerId)&&(match.player(c.ownerId)||getAccount(c.ownerId)));
    let target=previous?.targetId?candidates.find(c=>c.id===previous.targetId):null;
    // One shared front keeps allies together. A settled objective is retained
    // while reinforcements arrive, instead of each owner chasing a new city.
    if(!target||elapsed>=(previous?.commitUntil??0)){
      let score=Infinity;target=null;
      for(const city of candidates){
        const defenders=spatial.query(city,32).filter(u=>!u.founder&&u.hp>0&&allied(u.ownerId,city.ownerId)&&distance(u,city)<32).reduce((sum,u)=>sum+combatStrength(u),0);
        const value=(origin?distance(origin,city):0)+defenders*3-(city.houseCount??6)*.8;
        if(value<score){score=value;target=city;}
      }
    }
    const ready=teamArmy.length>=3||teamArmy.some(u=>u.kind!=='soldier')||elapsed>90&&teamArmy.length>0;
    const plan={targetId:target?.id??null,target,defendId:threatened?.id??null,defend:threatened,threat:threatScore,ready,
      refreshAt:elapsed+1,commitUntil:target&&target.id===previous?.targetId&&elapsed<previous.commitUntil?previous.commitUntil:elapsed+35};
    teamPlans.set(id,plan);return plan;
  }
  function botDestination(unit,plan){
    const city=plan.defend??plan.target;if(!city)return null;
    const origin=zones.find(z=>z.ownerId===unit.ownerId)??unit,d=delta(city,origin),length=Math.max(.001,Math.hypot(d.x,d.z)),side=(seedHash(unit.id)%101/100-.5);
    // Infantry and aircraft enter the capture zone; guns form a supporting
    // line behind them. Stable per-unit slots avoid rebuilding every route
    // when another soldier joins or dies.
    const range=plan.defend?Math.max(2,(city.radius??4)*.8):unit.kind==='artillery'?26:unit.kind==='tank'?4:Math.max(1,(city.radius??4)*.55);
    const spread=unit.kind==='soldier'?Math.min(4,city.radius??4):unit.kind==='artillery'?12:7;
    return offset(city,d.x/length*range+d.z/length*side*spread,d.z/length*range-d.x/length*side*spread);
  }
  function driveTpsBot(ownerId,bot,plan){
    let unit=controlledUnit(ownerId);
    if(!unit||unit.founder){const available=units.filter(u=>!u.founder&&u.hp>0&&allied(u.ownerId,ownerId)&&!match.controller(u.id)).sort((a,b)=>distance(a,plan.defend??plan.target??a)-distance(b,plan.defend??plan.target??b))[0];
      if(available){possess(ownerId,available.id);unit=available;}else{if(unit?.founder){unit.botDriver=false;unit.botDriveGoal=null;}else{const player=match.player(ownerId);player.respawnAt??=elapsed+5;}return;}}
    unit.botDriver=true;controlBonus(unit,false);if(elapsed<(bot.nextDriveOrder??0))return;bot.nextDriveOrder=elapsed+3;
    unit.botDriveGoal=botDestination(unit,plan);bot.state=plan.defend?'defending':'attacking';bot.targetCityId=(plan.defend??plan.target)?.id??null;
  }
  function recruitBot(ownerId,bot,army,level,plan){
    if(level<2||elapsed<bot.nextBuy)return;bot.nextBuy=elapsed+2;
    const strategy=getBotStrategy(ownerId)??{},maximum=strategy.maxArmy??Math.min(32,level*6);
    if(army.length>=maximum||strategy.allowRecruitment===false)return;
    const account=getAccount(ownerId),balance=account?accountBalance(account):{resources:0,food:0};
    const houseResources=LOOP_ECONOMY_RULES.houseResources,houseFood=LOOP_ECONOMY_RULES.houseFood;
    let resources=Math.max(houseResources,strategy.resourceReserve??houseResources*(level>=4?6:1)),food=Math.max(0,strategy.foodReserve??houseFood);
    const counts=Object.fromEntries(kinds.map(kind=>[kind,army.filter(u=>u.kind===kind).length])),emergency=!!plan.defend&&counts.soldier<2;
    // Rebuild a lost screen immediately under attack. Keep the house floor,
    // or an explicitly lower food floor already earmarked by a muster.
    if(emergency){resources=houseResources;food=Math.min(food,houseFood);}
    let kind='soldier';
    if(!emergency&&(counts.soldier>=2||bot.sequence>=3)){
      const unlocked=level>=5?['tank','helicopter','artillery']:level>=4?['tank','helicopter']:level>=3?['helicopter']:[];
      const shift=unlocked.length?seedHash(ownerId)%unlocked.length:0,preferred=[...unlocked.slice(shift),...unlocked.slice(0,shift)];
      const vehicle=preferred.reduce((best,k)=>!best||counts[k]<counts[best]?k:best,null);
      if(vehicle&&counts[vehicle]<Math.max(1,Math.floor(counts.soldier/4)))kind=vehicle;
    }
    // Vehicles consume no Food. A hungry town can still field an affordable
    // defender rather than waiting forever to fill its infantry screen.
    if(kind==='soldier'&&balance.food<unitRules.soldier.food+food){
      const vehicle=kinds.filter(k=>unitRules[k].food===0&&level>=unitRules[k].cityLevel&&balance.resources>=unitRules[k].resources+resources)
        .sort((a,b)=>counts[a]-counts[b]||unitRules[a].resources-unitRules[b].resources)[0];
      if(vehicle)kind=vehicle;
    }
    // Save toward armor once there is a useful infantry screen. A failed
    // expensive purchase must not deadlock a new city's first defenders.
    bot.nextKind=kind;const spec=unitRules[kind];if(balance.resources<spec.resources+resources||spec.food>0&&balance.food<spec.food+food)return;
    const result=buy(ownerId,kind);if(result.ok){bot.sequence++;bot.spent+=result.cost.resources;army.push(result.unit);onBotRecruit(ownerId,kind);}
  }
  function updateBots(){
    if(training||elapsed<botDecisionAt)return;botDecisionAt=elapsed+.5;
    const roster=(typeof botOwners==='function'?botOwners():botOwners)??[],armies=new Map();
    for(const unit of units){if(unit.founder||unit.hp<=0)continue;let army=armies.get(unit.ownerId);if(!army)armies.set(unit.ownerId,army=[]);army.push(unit);}
    for(let b=0;b<Math.min(8,roster.length);b++){
      const ownerId=roster[botCursor++%roster.length];let bot=bots.get(ownerId);
      if(!bot){bot={nextBuy:.45+random()*.35,nextOrder:MILITARY_RULES.botAttackDelay,sequence:0,spent:0,state:'gathering',targetCityId:null};bots.set(ownerId,bot);}
      const plan=botTeamPlan(ownerId);
      if(match.player(ownerId)?.role==='tps'){driveTpsBot(ownerId,bot,plan);continue;}
      const army=armies.get(ownerId)??[],level=recruitmentLevel(ownerId);recruitBot(ownerId,bot,army,level,plan);
      if(!army.length||!plan.defend&&elapsed<bot.nextOrder)continue;
      if(!plan.defend&&!plan.ready){bot.state='gathering';continue;}
      const selected=(plan.defend??plan.target)?.id??null,changed=bot.targetCityId!==selected||bot.state!==(plan.defend?'defending':'attacking');
      if(!changed&&elapsed<(bot.commandAt??0))continue;bot.commandAt=elapsed+3;bot.nextOrder=elapsed+3;
      bot.targetCityId=selected;bot.state=plan.defend?'defending':plan.target?'attacking':'guarding';
      for(const unit of army){if(match.controller(unit.id))continue;const goal=botDestination(unit,plan);if(goal)command(ownerId,[unit.id],{type:'move',engage:true,...goal});}
      // Standalone simulation fixtures may not have populated cities, but
      // their armies still react to hostile units rather than idling forever.
      if(!selected){
        const enemy=units.find(u=>!u.founder&&u.hp>0&&!allied(u.ownerId,ownerId));
        command(ownerId,army.map(u=>u.id),enemy?{type:'attack',targetId:enemy.id}:{type:'stop'});
      }
    }
  }
  function updateCaptures(){
    if(training||!match.players.length||elapsed<captureAt)return;captureAt=elapsed+.25;
    const cities=getCities()??[],live=new Set();
    for(const city of cities){
      if(!city?.id||!match.player(city.ownerId)||city.neutral||city.village||city.outpost||Number.isFinite(city.houseCount)&&city.houseCount<3)continue;live.add(city.id);
      let state=captures.get(city.id);if(!state||state.ownerId!==city.ownerId){state={cityId:city.id,ownerId:city.ownerId,teamId:null,playerId:null,progress:0,lastAt:elapsed,pending:false};captures.set(city.id,state);}
      if(state.pending)continue;const dt=Math.min(.3,elapsed-state.lastAt);state.lastAt=elapsed;
      // Every crewed unit can hold ground beneath it. Aircraft therefore let
      // teams contest cities across oceans without a separate transport class.
      const present=spatial.query(city,Math.max(3,city.radius??4)+2).filter(u=>!u.founder&&u.hp>0&&distance(u,city)<=Math.max(3,city.radius??4)+2),teams=new Set(present.map(u=>teamId(u.ownerId)));
      // Contention and temporary withdrawal pause the current attempt. Only a
      // different lone attacking army starts its own progress from zero.
      if(teams.size!==1||teams.has(teamId(city.ownerId))){state.contested=teams.size>1;state.paused=true;continue;}
      const participant=u=>match.controller(u.id)??u.ownerId,captor=present.reduce((best,u)=>!best||String(participant(u)).localeCompare(String(participant(best)))<0?u:best,null),attackingTeam=teamId(captor.ownerId);
      if(state.teamId!==attackingTeam){state.progress=0;state.teamId=attackingTeam;state.playerId=participant(captor);}
      if(!present.some(u=>participant(u)===state.playerId))state.playerId=participant(captor);
      state.contested=false;state.paused=false;state.progress=Math.min(1,state.progress+dt/20);
      if(state.progress<1)continue;state.pending=true;match.recordCapture(city.id,state.playerId);
      event({type:'city-captured',cityId:city.id,fromOwnerId:city.ownerId,toOwnerId:state.playerId,teamId:state.teamId});
      const candidates=match.players.filter(p=>p.teamId===state.teamId&&p.role==='tps'&&!p.assignedCityIds.length);candidates.sort((a,b)=>(a.id===state.playerId?-1:b.id===state.playerId?1:String(a.id).localeCompare(String(b.id))));
      if(candidates.length)inviteCity(state.playerId,city.id,candidates[0].id);
    }
    for(const id of captures.keys())if(!live.has(id))captures.delete(id);
  }
  function spawnTrainingFixture(fixture){
    if(lookup.has(fixture.id)||units.length>=MILITARY_RULES.maxUnits)return false;
    const spec=unitRules[fixture.kind],air=fixture.kind==='helicopter';grid();let point=null;
    for(let attempt=0;attempt<48;attempt++){
      const radius=attempt?Math.sqrt(attempt)*.8:0,angle=attempt*2.399963229728653,candidate=offset(fixture,Math.sin(angle)*radius,Math.cos(angle)*radius);
      if(navigation.clear(candidate,spec.radius,air)&&!occupied(candidate,spec.radius,air)){point=candidate;break;}
    }
    if(!point)return false;
    const unit=createUnit(fixture.ownerId,fixture.kind,point,undefined,fixture.heading??0,fixture.id).unit;
    unit.trainingId=fixture.id;unit.trainingTarget=!!fixture.target;unit.trainingGoal=finitePoint(fixture.goal)?{...fixture.goal}:null;return true;
  }
  function updateRespawns(){
    if(elapsed<respawnAt)return;respawnAt=elapsed+.25;
    for(const [id,at] of trainingRespawns)if(elapsed>=at&&spawnTrainingFixture(trainingFixtures.get(id)))trainingRespawns.delete(id);
    for(const player of match.players){if(!player.respawnAt||elapsed<player.respawnAt||controlledUnit(player.id))continue;
      const trainingReturn=trainingPlayerRespawns.get(player.id);
      // A battle death returns to the same form at its replenishment line,
      // never unexpectedly possesses a different unit already at the front.
      const available=!training?lookup.get(player.avatarId):trainingReturn?lookup.get(trainingReturn.fixtureId):units.find(u=>u.hp>0&&!match.controller(u.id)&&(player.role==='tps'?allied(u.ownerId,player.id):u.ownerId===player.id));
      const result=available?.hp>0&&!match.controller(available.id)?possess(player.id,available.id):trainingReturn?.fixtureId?{ok:false}:spawnPlayer(player.id,{respawn:true});
      if(result.ok)event({type:'player-respawned',playerId:player.id,unitId:result.unit?.id??result.unitId});else player.respawnAt=elapsed+(trainingReturn?.fixtureId ? .25 : 5);
    }
  }
  function tick(dt){railCollisions?.refresh();elapsed+=dt;launchPendingShots();stats.steps++;if(elapsed>=refreshAt)refresh();routeBudget=1;grid();refreshCrushBodies();updateBots();impacts();
    for(const unit of units){if(unit.hp<=0)continue;yieldToTrain(unit);unit.sprinting=false;unit.shielded=shielded(unit);unit.moving=false;unit.turnVelocity=0;unit.turnSpent=0;unit.flightFloorAhead=null;unit.flightCeilingAhead=null;const oldX=unit.x,oldZ=unit.z,oldHeading=unit.heading,controller=match.controller(unit.id),input=controller?(directInputs.get(controller)??{forward:0,right:0,aimYaw:unit.heading,aimPitch:unit.elevation,fire:false}):null;let target=lookup.get(unit.targetId);
      if(controller){if(input.at!==undefined&&elapsed-input.at>.3){input.forward=0;input.right=0;input.vertical=0;input.fire=false;unit.triggerQueuedUntil=0;}if(unit.botDriver){if(elapsed>=unit.nextTargetAt){unit.targetId=nearestEnemy(unit)?.id??null;unit.nextTargetAt=elapsed+.25+unit.phase*.12;}const enemy=lookup.get(unit.targetId);unit._fireTarget=enemy?.hp>0&&inRange(unit,enemy)?enemy:null;if(unit.botDriveGoal&&!botHasFiringLane(unit,unit._fireTarget))unit.moving=move(unit,unit.botDriveGoal,dt);}else if(elapsed<(unit.externalUntil??0))unit.moving=unit.speed>.01;else manualMove(unit,input,dt);}else if(unit.founder||training&&!training.battle){unit.targetId=null;unit._fireTarget=null;unit.order=null;unit.path=[];unit.goal=null;}else{
      if(unit.order?.type==='attack'){target=lookup.get(unit.order.targetId);if(!target||target.hp<=0){unit.order=null;target=null;}}
      else{if(target&&(target.hp<=0||!inRange(unit,target)))target=null;if(elapsed>=unit.nextTargetAt){target=nearestEnemy(unit);unit.nextTargetAt=elapsed+.25+unit.phase*.12;}}
      unit.targetId=target?.id??null;
      let fireTarget=target&&inRange(unit,target)?target:null;
      // An explicit pursuit must not make a passing enemy invisible. Keep the
      // pursuit order while responding to nearby threats at the same cadence.
      if(!fireTarget&&unit.order?.type==='attack'){
        if(elapsed>=unit.nextTargetAt){unit.opportunityId=nearestEnemy(unit)?.id??null;unit.nextTargetAt=elapsed+.25+unit.phase*.12;}
        const nearby=lookup.get(unit.opportunityId);if(nearby?.hp>0&&inRange(unit,nearby))fireTarget=nearby;
      }
      // A battle fixture advances from its own rear line, stopping only at a
      // useful fighting distance. The normal weapon servo/range/accuracy and
      // collision paths still decide every shot and every movement step.
      if(training?.battle&&unit.trainingGoal&&!unit.order){
        const holdRange=Math.min(40,unitRules[unit.kind].range*.6);
        if(!fireTarget||distance(unit,fireTarget)>holdRange)unit.moving=move(unit,unit.trainingGoal,dt);
      }
      else if(unit.order?.type==='move'&&(!unit.order.engage||!botHasFiringLane(unit,fireTarget)))unit.moving=move(unit,unit.order,dt);
      else if(unit.order?.type==='attack'&&target&&(!inRange(unit,target)||unit.standOffTargetId===target.id)){
        const spec=unitRules[unit.kind],d=distance(unit,target),stand=Math.max(spec.minRange??0,spec.range*.7);
        // Directly above/below a target there is no horizontal separation
        // vector. Use the unit's stable phase, never its turning heading: a
        // heading-relative fallback would reverse the goal on every tick.
        const relative=delta(target,unit),dx=d>.1?relative.x/d:Math.sin(unit.phase*Math.PI*2),dz=d>.1?relative.z/d:Math.cos(unit.phase*Math.PI*2);
        if(d<=.1)unit.standOffTargetId=target.id;
        // Finish this initial separation before turning back to shoot. At
        // the exact depression boundary, turning an off-center pod changes
        // its range and otherwise alternates pursuit and aiming every tick.
        if(unit.standOffTargetId===target.id&&d>=stand*.8)unit.standOffTargetId=null;
        else unit.moving=move(unit,offset(target,dx*stand,dz*stand),dt);
      }
        unit._fireTarget=fireTarget;
      }
      if(!unit.moving)unit.speed=militaryApproach(unit.speed,0,MILITARY_MOTION[unit.kind].braking*dt);
      const travelled=delta({x:oldX,z:oldZ},unit);unit.velocityX=travelled.x/dt;unit.velocityZ=travelled.z/dt;
      if(unit.kind==='helicopter'){
        updateFlightAltitude(unit,controller&&!unit.botDriver?input:null,dt);
        const side=unit.velocityX*Math.cos(unit.heading)-unit.velocityZ*Math.sin(unit.heading);
        unit.roll=militaryApproach(unit.roll,clamp(-side/unitRules.helicopter.speed*.28-unit.turnVelocity*unit.speed*.012,-.32,.32)*flightAttitude(unit),1.4*dt);
      }
      if(controller&&!unit.botDriver){if(elapsed>=(unit.externalUntil??0))manualAim(unit,input,dt);}else aim(unit,unit._fireTarget&&inRange(unit,unit._fireTarget)?unit._fireTarget:null,dt);
      if(unit.kind==='tank'||unit.kind==='artillery'){
        const width=unit.kind==='tank'?.84:.65,turn=militaryAngle(unit.heading-oldHeading),forward=travelled.x*Math.sin(unit.heading)+travelled.z*Math.cos(unit.heading),left=forward+width*turn,right=forward-width*turn;
        unit.leftTravel+=left;unit.rightTravel+=right;unit.leftSpeed=left/dt;unit.rightSpeed=right/dt;
      }
    }
    updateCaptures();
    for(let i=units.length-1;i>=0;i--)if(units[i].hp<=0){const dead=units[i],controller=match.controller(dead.id),avatar=dead.avatarPlayerId;controlBonus(dead,false);if(dead.trainingId)trainingRespawns.set(dead.trainingId,elapsed+Math.max(.1,training.respawnSeconds??3));match.removeUnit(dead.id);lookup.delete(dead.id);units.splice(i,1);membershipRevision++;const player=match.player(controller??avatar);if(player&&!controlledUnit(player.id)){if(training?.battle&&(controller||!trainingPlayerRespawns.has(player.id)))trainingPlayerRespawns.set(player.id,{fixtureId:dead.trainingId??null});player.respawnAt=elapsed+(training?.battle?Math.max(.1,training.respawnSeconds??3):5);}}
    updateRespawns();
  }
  refresh();for(const player of match.players)spawnPlayer(player.id);for(const fixture of trainingFixtures.values())if(!spawnTrainingFixture(fixture))trainingRespawns.set(fixture.id,elapsed+.25);
  return{units,buy,recruitmentLevel,command,match,aimPreview,spawnPlayer,syncPlayerAvatar,possess,release,controlledUnit,setHumanControl,activateAbility,abilityState,setDirectControl,control:setDirectControl,setRole:(playerId,role)=>match.setRole(playerId,role),inviteCity,acceptCity,declineCity:(playerId,id)=>match.declineCity(playerId,id),allied,
    get botStates(){return [...bots].map(([ownerId,bot])=>({ownerId,state:bot.state,targetCityId:bot.targetCityId,recruits:bot.sequence,spent:bot.spent,nextKind:bot.nextKind??'soldier'}));},get captures(){return [...captures.values()];},update(dt){if(disposed||!Number.isFinite(dt)||dt<=0)return;const accepted=Math.min(dt,.5);stats.droppedTime+=dt-accepted;accumulator+=accepted;while(accumulator+1e-9>=MILITARY_RULES.step){accumulator-=MILITARY_RULES.step;tick(MILITARY_RULES.step);}},
    drainEvents(){return events.splice(0);},get membershipRevision(){return membershipRevision;},get elapsed(){return elapsed;},get spawnZones(){return zones;},get stats(){return{...stats,units:units.length,projectiles:projectileLoad(),pendingProjectiles:pendingShots.length,events:events.length,navigation:navigation.stats};},
    dispose(){if(disposed)return;disposed=true;units.length=0;lookup.clear();events.length=0;projectiles.length=0;pendingShots.length=0;humanControllers.clear();bots.clear();teamPlans.clear();directInputs.clear();captures.clear();trainingFixtures.clear();trainingRespawns.clear();trainingPlayerRespawns.clear();shotBodies.clear();shotPlacements=null;flightBodies.clear();flightPlacements=null;crushBodies.clear();crushedScenery.clear();crushPlacements=null;match.dispose();navigation.dispose();}};
}
