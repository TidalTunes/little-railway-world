import {LOOP_ECONOMY_RULES,loopTrainCost} from './loop-economy-rules.js';
import {surfaceDistance,surfaceDisplacement,surfaceOffset} from './world-surface.js';
import {loopBotJunctionOptions} from './loop-bot-junctions.js';
import {MILITARY_RULES} from './military-simulation.js';
import {TRAIN_CAR_SPACING} from './train-consist.js';

const DETOURS=[28,-28,44,-44,64,-64];
const TURNAROUNDS=[28,-28,44,-44].flatMap(offset=>[-.8,.8].flatMap(bias=>[1,-1,2].map(second=>({offset,bias,second}))));
const ROUTE_VARIANTS=DETOURS.length+TURNAROUNDS.length;
const cityIdsOf=route=>[...new Set(route.cityIds??route.cars?.map(car=>car.cityId)??[])];
const serviceKey=(route,home)=>cityIdsOf(route).filter(id=>id!==home).sort().join('|');
function tripSeconds(route,cityCount){
  return Math.max(1,(route.length??route.routeLength??0)/LOOP_ECONOMY_RULES.speed+cityCount*(LOOP_ECONOMY_RULES.dwell+
    LOOP_ECONOMY_RULES.speed/LOOP_ECONOMY_RULES.acceleration+LOOP_ECONOMY_RULES.speed/LOOP_ECONOMY_RULES.deceleration));
}

/** Keep the same distance-based control count as the player's editor. A small
 * family of bowed corridors gives a return track room beside its outward
 * sibling; probes are spread across decisions, never searched in one frame. */
export function loopBotRouteOptions(from,to,ownerId,attempt=0,baseline={},world=null){
  if(attempt===0)return{ownerId};
  const start=baseline.handles?.[0]??from,end=baseline.handles?.at(-1)??to;
  const span=surfaceDisplacement(world,start,end),dx=span.x,dz=span.z,length=Math.hypot(dx,dz)||1;
  const count=baseline.waypointCount??Math.max(1,Math.min(12,Math.ceil(surfaceDistance(world,from,to)/LOOP_ECONOMY_RULES.trackUnitLength)-1));
  const turnaround=TURNAROUNDS[attempt-DETOURS.length-1],offset=DETOURS[attempt-1]??turnaround?.offset;if(offset===undefined)return null;
  return{ownerId,controlCount:count,waypoints:Array.from({length:count},(_,index)=>{
    // Some platform directions require passing beyond one city before
    // turning home. A midpoint bow alone keeps crossing the outward track.
    // Shift the same handles past an endpoint; never add editing nodes.
    const t=(index+1)/(count+1)+(turnaround?.bias??0),bow=turnaround?offset*(index?turnaround.second:1):Math.sin(t*Math.PI)*offset;
    return surfaceOffset(world,start.x,start.z,dx*t-dz/length*bow,dz*t+dx/length*bow);
  })};
}

/** Economic plans protect the next useful investment, not a permanent stockpile.
 * Founders perform the gathering/building themselves; rails and trains use the
 * same paid authority as the player. One bounded route probe is shared at a time. */
export function createLoopBots(world,{session,bots,railways,economy,onRailBuild=()=>{},planRoute}={}){
  const militaryEnabled=world.gameplay?.military?.enabled===true;
  const match=!!world.gameplay?.match,distance=(a,b)=>surfaceDistance(world,a,b),entries=(Array.isArray(bots)?bots:bots?.entries??[]).map((entry,index)=>({
    bot:entry.bot??entry,game:entry.game??entry.bot?.game??entry.game,config:entry.config??entry.bot?.config??{},due:index,
    state:'growing-station',targetHouses:6,routes:0,trains:0,partnerId:null,failures:new Map(),probes:new Map(),
    resourceReserve:loopTrainCost(2)+LOOP_ECONOMY_RULES.houseResources,foodReserve:LOOP_ECONOMY_RULES.houseFood,hasFoodRoute:false,hasAlliedRoute:false,growthTarget:null,growthPauseUntil:0,growthPhase:'bootstrap',recruits:0,musterGoal:1,level:0,gatherReserve:0,
    serviceExpansions:new Map(),
  }));
  const byOwner=new Map(entries.map(entry=>[entry.game.ownerId,entry]));
  const roster=new Map((world.gameplay?.match?.players??[]).map(player=>[player.id,player]));
  const foodCities=new Set((world.gameplay?.farmVillages?.cities??[]).map(city=>city.id));
  const congestedUntil=new Map();
  const allied=(a,b)=>a===b||session.areAllied?.(a,b)||!!match&&roster.get(a)?.teamId!=null&&roster.get(a)?.teamId===roster.get(b)?.teamId;
  const decisionInterval=match&&entries.length>24?.15:0;
  let elapsed=0,cursor=0,pending=null,disposed=false,nextDecision=0,networkSnapshot=null,networkRevision=null,settlementRevision=null,outgoingSignatures=new Map(),incomingSignatures=new Map(),directedNeighbors=new Map();
  function network(){
    const revision=railways.revision,spatial=session.spatialRevision??session.revision;
    if(!networkSnapshot||revision===undefined||revision!==networkRevision||spatial!==settlementRevision){
      networkSnapshot=railways.snapshot();networkRevision=railways.revision;settlementRevision=spatial;
      const outgoing=new Map(),incoming=new Map();directedNeighbors=new Map();
      for(const link of networkSnapshot.connections??[]){
        const id=link.lineId??link.id??`${link.from}>${link.to}`;
        if(!outgoing.has(link.from))outgoing.set(link.from,[]);if(!incoming.has(link.to))incoming.set(link.to,[]);
        outgoing.get(link.from).push(`${link.to}:${id}`);incoming.get(link.to).push(`${link.from}:${id}`);
        if(!directedNeighbors.has(link.from))directedNeighbors.set(link.from,new Set());directedNeighbors.get(link.from).add(link.to);
      }
      directedNeighbors=new Map([...directedNeighbors].map(([id,neighbors])=>[id,[...neighbors].sort()]));
      outgoingSignatures=new Map([...outgoing].map(([id,links])=>[id,links.sort().join('|')]));
      incomingSignatures=new Map([...incoming].map(([id,links])=>[id,links.sort().join('|')]));
    }
    return networkSnapshot;
  }
  const approachSignature=(from,to)=>`${outgoingSignatures.get(from)??''}~${incomingSignatures.get(to)??''}`;
  const junctionKey=option=>['from','to'].map(end=>{const a=option.attachments?.[end];return a?`${a.lineId}:${a.distance}:${a.direction}`:'station';}).join('>');
  function refreshJunctions(entry,snapshot,cities){
    for(const [key,probe]of entry.probes){
      const signature=approachSignature(probe.from,probe.to);if(signature===probe.signature)continue;probe.signature=signature;
      const from=cities.get(probe.from),to=cities.get(probe.to);if(!from||!to)continue;
      let added=false;
      for(const option of loopBotJunctionOptions(snapshot,from,to,entry.game.ownerId,world)){
        const id=junctionKey(option);if(probe.seenJunctions.has(id))continue;
        if(probe.priority.length>=24)break;
        probe.seenJunctions.add(id);probe.priority.push(option);added=true;
      }
      // A new local approach can solve a previously impossible pair. Try it
      // next without restarting any of the original detour candidates.
      if(added){entry.failures.delete(key);probe.yieldUntil=0;}
    }
  }
  const stats={decisions:0,previews:0,validations:0,routes:0,trains:0};
  const canCommand=entry=>(session.playerRole?.(entry.game.ownerId)??'hybrid')==='hybrid';
  const wallet=entry=>economy.resourcesAt?.(entry.game.ownerId)??entry.game.resourcesAt?.()??{resources:entry.game.logs??0,gold:entry.game.gold??0};
  const availableResources=entry=>wallet(entry).resources??entry.game.logs??0;
  const reserveFor=(cost,closing)=>loopTrainCost(2)+(closing?0:cost);
  function work(entry,{targetHouses=entry.targetHouses,reserve=LOOP_ECONOMY_RULES.houseResources,food,freeze=false}={}){
    if(!entry.hasFoodRoute&&targetHouses>6)targetHouses=Math.min(targetHouses,Math.max(6,entry.game.houses.length));
    if(entry.growthTarget!==null&&targetHouses>6)targetHouses=Math.min(targetHouses,entry.growthTarget);
    targetHouses=Math.max(1,Math.min(64,targetHouses));
    entry.targetHouses=targetHouses;entry.resourceReserve=reserve;entry.foodReserve=entry.growthPhase==='muster'?0:(food??(entry.game.houses.length<targetHouses?LOOP_ECONOMY_RULES.houseFood:0));
    const musterResources=Math.max(MILITARY_RULES.soldier.resources*3,...['helicopter','tank','artillery'].filter(kind=>entry.level>=MILITARY_RULES[kind].cityLevel).map(kind=>MILITARY_RULES[kind].resources));
    entry.gatherReserve=reserve+(militaryEnabled&&entry.growthPhase==='muster'?musterResources:0);
    entry.bot.setPolicy({targetHouses:freeze?Math.max(1,Math.min(64,entry.game.houses.length)):targetHouses,logReserve:entry.gatherReserve});
  }
  function paceGrowth(entry){
    const houses=entry.game.houses.length;if(!entry.hasFoodRoute)return;
    if(entry.growthTarget===null){entry.growthTarget=houses;entry.musterGoal=entry.recruits+1;entry.growthPauseUntil=elapsed+(militaryEnabled?15:45);}
    if(houses>=entry.growthTarget){
      if(entry.growthPauseUntil===Infinity){entry.musterGoal=entry.recruits+1;entry.growthPauseUntil=elapsed+(militaryEnabled?15:75);}
      if(elapsed>=entry.growthPauseUntil&&(!militaryEnabled||entry.recruits>=entry.musterGoal)&&entry.growthTarget<15){entry.growthTarget=Math.min(15,(Math.floor(houses/3)+1)*3);entry.growthPauseUntil=Infinity;}
    }
    entry.growthPhase=houses>=entry.growthTarget?'muster':'growth';
  }
  for(const [index,entry]of entries.entries()){
    if(match)entry.due=index/Math.max(1,entries.length)*3;
    entry.bot.setPolicy({targetHouses:6,logReserve:0});
  }
  function fail(entry,key,code){
    entry.failures.set(key,{code,retryAt:elapsed+(code==='not-enough-resources'?3:code==='route-blocked'||code==='invalid-alignment'?120:30)});
    entry.state=code==='not-enough-resources'?'saving':'finding-loop';
  }
  const retryAt=(entry,key)=>Math.max(entry.failures.get(key)?.retryAt??0,entry.probes.get(key)?.yieldUntil??0);
  function reshape(entry,key,code){
    const probe=entry.probes.get(key);
    if(!probe||!['route-blocked','invalid-alignment'].includes(code)||probe.attempt>ROUTE_VARIANTS+probe.junctions.length&&!probe.priority.length)return false;
    // An awkward approach gets a few tries, then gives other useful partners
    // a turn. One impossible Food link cannot monopolize the entire opening.
    if(probe.tested%3===0)probe.yieldUntil=elapsed+9;
    entry.state='shaping-loop';return true;
  }
  function commit(request,plan){
    const {entry,from,to,options,key}=request;
    if(!canCommand(entry)){entry.state='tps';return;}
    if(!plan?.siteValid||plan.valid===false&&plan.code!=='not-enough-resources'){
      if(reshape(entry,key,plan?.code))return;fail(entry,key,plan?.code??'route-blocked');return;
    }
    if(!Number.isFinite(plan.cost)||availableResources(entry)-plan.cost<reserveFor(plan.cost,request.closing)){fail(entry,key,'not-enough-resources');return;}
    const result=railways.build(from,to,{...options,requireCached:true});
    if(result.ok){entry.routes++;stats.routes++;entry.state='closing-loop';entry.failures.delete(key);onRailBuild(result);}
    else fail(entry,key,result.code);
  }
  function finishPending(){
    const request=pending;if(!request?.response)return false;
    pending=null;const {response,from,to,options,geometryKey,entry,key}=request;
    if(response.error){fail(entry,key,'planning-unavailable');return true;}
    if(response.stale||railways.geometryKey(from,to,options)!==geometryKey||!railways.adoptPreview(from,to,response.result,geometryKey,options)){
      entry.state='replanning';entry.due=Math.min(entry.due,elapsed+.2);return true;
    }
    commit(request,response.result);return true;
  }
  function decide(entry){
    stats.decisions++;
    if(!canCommand(entry)){entry.state='tps';entry.resourceReserve=0;entry.foodReserve=0;entry.bot.setPolicy({paused:true});return;}
    if(match)entry.bot.setPolicy({paused:false});
    const city=entry.game.cities.find(city=>!city.steward),houses=entry.game.houses.length,ownerId=entry.game.ownerId;
    entry.level=city?.level??0;
    if(!city||city.level<2){
      entry.state='growing-station';entry.resourceReserve=Math.max(LOOP_ECONOMY_RULES.houseResources,(6-houses)*LOOP_ECONOMY_RULES.houseResources);entry.foodReserve=Math.max(LOOP_ECONOMY_RULES.houseFood,(6-houses)*LOOP_ECONOMY_RULES.houseFood);
      entry.targetHouses=6;entry.bot.setPolicy({targetHouses:6,logReserve:0});return;
    }
    const cityState=economy.city(city.id),loops=cityState?.loops??[],fleet=economy.trains,
      owned=fleet.filter(train=>train.ownerId===ownerId&&(!train.homeCityId||train.homeCityId===city.id)),balance=wallet(entry);
    const snapshot=network(),connections=snapshot.connections??[],cities=snapshot.cities??railways.cities??[],cityById=new Map(cities.map(c=>[c.id,c]));
    refreshJunctions(entry,snapshot,cityById);
    const resourceTypes=new Map([[city.id,'resources']]);
    const resourceOf=id=>{
      if(!resourceTypes.has(id)){const other=cityById.get(id);resourceTypes.set(id,foodCities.has(id)||other?.neutral?'food':roster.has(other?.ownerId)?'resources':economy.city(id)?.resource);}
      return resourceTypes.get(id);
    };
    const idsFor=train=>train.cars?.map(car=>car.cityId)??loops.find(loop=>loop.id===train.loopId)?.cityIds??[];
    const served=new Map();for(const train of owned)for(const id of new Set(idsFor(train)))if(id!==city.id)served.set(id,(served.get(id)??0)+1);
    // A complete physical itinerary already supplies the connection. Its
    // city pairs do not each need a separate reverse track.
    const covered=new Set([...loops.flatMap(loop=>loop.cityIds??[]),...owned.flatMap(idsFor)]);
    const connectedFood=[...covered].some(id=>id!==city.id&&resourceOf(id)==='food');
    const connectedAlly=[...covered].some(id=>id!==city.id&&allied(ownerId,cityById.get(id)?.ownerId));
    const stationTraffic=new Map();
    for(const train of fleet){
      const ids=[...new Set(idsFor(train))],route=loops.find(loop=>loop.id===train.loopId)??train;
      const seconds=tripSeconds(route,ids.length),cars=train.carCount??train.cars?.length??ids.length;
      const headway=LOOP_ECONOMY_RULES.dwell+cars*TRAIN_CAR_SPACING/LOOP_ECONOMY_RULES.speed+LOOP_ECONOMY_RULES.speed/LOOP_ECONOMY_RULES.deceleration;
      const congested=train.blocked||train.state==='queued'||train.waitReason==='traffic'||train.waitReason==='station-occupied';
      for(const id of ids){
        if(congested)congestedUntil.set(id,elapsed+15);
        const traffic=stationTraffic.get(id)??{load:0,visits:0};traffic.load+=headway/seconds;traffic.visits+=60/seconds;stationTraffic.set(id,traffic);
      }
    }
    const hasCapacity=loop=>{
      const ids=cityIdsOf(loop),seconds=tripSeconds(loop,ids.length),headway=LOOP_ECONOMY_RULES.dwell+ids.length*TRAIN_CAR_SPACING/LOOP_ECONOMY_RULES.speed+LOOP_ECONOMY_RULES.speed/LOOP_ECONOMY_RULES.deceleration;
      return ids.every(id=>{
        if((congestedUntil.get(id)??0)>elapsed)return false;
        const traffic=stationTraffic.get(id);
        // Preserve braking/merging room at shared platforms, including other
        // owners' trains. Long routes can support more trains than short ones.
        if((traffic?.load??0)+headway/seconds>.65)return false;
        const supplier=cityById.get(id),population=supplier?.population??supplier?.houseCount;
        return resourceOf(id)!=='food'||!Number.isFinite(population)||(traffic?.visits??0)+60/seconds<=population;
      });
    };
    entry.trains=owned.length;entry.hasFoodRoute=[...served.keys()].some(id=>resourceOf(id)==='food');
    entry.hasAlliedRoute=[...served.keys()].some(id=>cityById.get(id)?.ownerId!==ownerId&&allied(ownerId,cityById.get(id)?.ownerId));
    paceGrowth(entry);
    const growing=houses<15,food=balance.food??entry.game.food??0,gold=balance.gold??entry.game.gold??0;
    work(entry,{targetHouses:owned.length?15:Math.max(6,houses),reserve:owned.length?LOOP_ECONOMY_RULES.houseResources:loopTrainCost(2),food:growing?LOOP_ECONOMY_RULES.houseFood:0});
    entry.state=owned.length?(entry.growthPhase==='muster'?'mustering':growing?'growing':'trading'):'finding-loop';
    // Every city needs Food; allied material circuits also circulate the same
    // Gold between teammates. Prefer an unserved supplier over duplicate trains.
    const scoreLoop=loop=>{
      const destinations=(loop.cityIds??[]).filter(id=>id!==city.id);let score=0;
      const key=serviceKey(loop,city.id),same=owned.filter(train=>serviceKey({cityIds:idsFor(train)},city.id)===key),last=entry.serviceExpansions.get(key);
      const laps=same.reduce((sum,train)=>sum+(train.laps??0),0);
      const proven=same.length>0&&same.every(train=>(train.laps??0)>0)&&laps>=(last?.laps??0)+2&&elapsed>=(last?.time??0)+tripSeconds(loop,cityIdsOf(loop).length);
      for(const id of destinations){
        const copies=served.get(id)??0,other=cityById.get(id),type=resourceOf(id);
        if(type==='food')score+=!entry.hasFoodRoute?200:copies===0?20:proven&&food<LOOP_ECONOMY_RULES.houseFood*3&&(militaryEnabled||houses>=12)&&gold>=20?90:0;
        else if(other&&allied(ownerId,other.ownerId)){
          const inbound=fleet.filter(train=>train.ownerId===other.ownerId&&idsFor(train).includes(city.id)).length;
          score+=copies===0?100:proven&&copies<inbound&&gold>=8?45:0;
        }else if(!match&&copies===0)score+=55;
      }
      return score-(loop.length??0)*.015;
    };
    const distinctServices=new Map();
    for(const loop of loops){const key=serviceKey(loop,city.id),previous=distinctServices.get(key);if(key&&(!previous||loop.length<previous.length))distinctServices.set(key,loop);}
    const candidates=[...distinctServices.values()].map(loop=>({loop,score:scoreLoop(loop)})).filter(candidate=>candidate.score>0)
      .sort((a,b)=>b.score-a.score||(a.loop.length??0)-(b.loop.length??0)||a.loop.id.localeCompare(b.loop.id));
    if(candidates.length){
      const ranked=candidates.filter(({loop})=>{
        const fare=loop.departureGold??Math.max(0,(loop.cityIds?.length??2)-1)*LOOP_ECONOMY_RULES.pickupGold;
        return Number.isSafeInteger(fare)&&fare>=0&&Number.isFinite(gold)&&gold>=fare*(owned.length?4:1)&&hasCapacity(loop);
      });
      if(ranked.length){
        const next=ranked[0].loop,cost=next.cost??loopTrainCost(next.cityIds?.length??2);
        work(entry,{targetHouses:owned.length?15:Math.max(6,houses),reserve:cost,freeze:!owned.length});
        const purchased=economy.buyTrain(city.id,next.id,ownerId);
        if(purchased.ok){entry.serviceExpansions.set(serviceKey(next,city.id),{time:elapsed,laps:owned.filter(train=>serviceKey({cityIds:idsFor(train)},city.id)===serviceKey(next,city.id)).reduce((sum,train)=>sum+(train.laps??0),0)});entry.trains++;stats.trains++;entry.state='trading';if(next.cityIds?.some(id=>resourceOf(id)==='food'))entry.hasFoodRoute=true;paceGrowth(entry);work(entry,{targetHouses:15,reserve:LOOP_ECONOMY_RULES.houseResources});}
        else entry.state='saving-train';
        return;
      }
      // Lack of fares must not stop connecting allies that can pay this city.
      entry.state=candidates.some(({loop})=>hasCapacity(loop))?'saving-fare':'waiting-capacity';work(entry,{targetHouses:15,reserve:loopTrainCost(2)});
    }
    if(pending)return;
    const coverage=match?(railways.rangeCities?.(ownerId)??[city]):[city];
    let available=cities.filter(other=>other.id!==city.id&&!covered.has(other.id)&&other.level>=2&&coverage.some(center=>distance(center,other)<=railways.maxConnectionDistance)&&
      (!match||resourceOf(other.id)==='food'||allied(ownerId,other.ownerId)));
    const links=other=>({out:connections.some(link=>link.from===city.id&&link.to===other.id),back:connections.some(link=>link.from===other.id&&link.to===city.id)});
    function foodReturnPath(start,end){
      const queue=[{id:start,path:[start],food:resourceOf(start)==='food'}];
      // Team-local paths only, at most three existing edges and 64 states.
      // This detects a useful closing edge without enumerating arbitrary loops.
      for(let index=0;index<queue.length&&index<64;index++){
        const step=queue[index];if(step.path.length>3)continue;
        for(const id of (directedNeighbors.get(step.id)??[]).slice(0,8)){
          if(step.path.includes(id))continue;const next=cityById.get(id),type=resourceOf(id);
          if(!next||match&&type!=='food'&&!allied(ownerId,next.ownerId))continue;
          const food=step.food||type==='food',path=[...step.path,id];
          if(id===end){if(food)return path;continue;}
          if(path.length<4&&queue.length<64)queue.push({id,path,food});
        }
      }
      return null;
    }
    const foodClosures=new Map();
    for(const other of available){
      const pair=links(other);if(pair.out&&pair.back)continue;
      const partnerNeedsFood=byOwner.has(other.ownerId)&&!byOwner.get(other.ownerId).hasFoodRoute;
      if(connectedFood&&!partnerNeedsFood)continue;
      const alternatives=[];
      if(!pair.out){const path=foodReturnPath(other.id,city.id);if(path)alternatives.push({from:city.id,to:other.id,path});}
      if(!pair.back){const path=foodReturnPath(city.id,other.id);if(path)alternatives.push({from:other.id,to:city.id,path});}
      alternatives.sort((a,b)=>Number(retryAt(entry,`${a.from}>${a.to}`)>elapsed)-Number(retryAt(entry,`${b.from}>${b.to}`)>elapsed)||a.path.length-b.path.length);
      if(alternatives.length)foodClosures.set(other.id,alternatives[0]);
    }
    const routeFor=other=>foodClosures.get(other.id)??(links(other).out?{from:other.id,to:city.id}:{from:city.id,to:other.id});
    const incomplete=available.filter(other=>{const pair=links(other),route=routeFor(other),key=`${route.from}>${route.to}`;return (pair.out!==pair.back||foodClosures.has(other.id))&&!(retryAt(entry,key)>elapsed);});
    if(incomplete.length)available=incomplete;
    else available=available.filter(other=>{
      if(resourceOf(other.id)==='food')return !connectedFood;
      return !connectedAlly||houses>=12&&!(served.get(other.id)>0);
    });
    const score=other=>{
      const pair=links(other),type=resourceOf(other.id),friendly=allied(ownerId,other.ownerId);
      return (foodClosures.has(other.id)?(foodClosures.get(other.id).path.length>2?1000:400):0)+(pair.out||pair.back?300:0)+(type==='food'&&!entry.hasFoodRoute?200:friendly?120:55)-distance(city,other)*.35;
    };
    available.sort((a,b)=>score(b)-score(a)||(a.id===entry.partnerId?-1:b.id===entry.partnerId?1:0)||a.id.localeCompare(b.id));
    let previewBudget=match?1:3;
    for(const partner of available){
      const pair=links(partner);if(pair.out&&pair.back)continue;
      const {from,to}=routeFor(partner),key=`${from}>${to}`,closing=pair.out||pair.back||foodClosures.has(partner.id);
      if(retryAt(entry,key)>elapsed)continue;
      if(previewBudget--<=0)return;
      let probe=entry.probes.get(key);
      // An unrelated team adding a line must not restart this route's detour
      // search. Refresh its baseline only after a full, bounded search cycle.
      if(!probe||probe.attempt>ROUTE_VARIANTS+probe.junctions.length&&!probe.priority.length){
        const junctions=loopBotJunctionOptions(snapshot,cityById.get(from)??city,cityById.get(to)??partner,ownerId,world);
        probe={from,to,attempt:0,tested:0,baseline:null,junctions,signature:approachSignature(from,to),priority:[],seenJunctions:new Set(junctions.map(junctionKey))};entry.probes.set(key,probe);
      }
      const attempt=probe.attempt,priority=attempt>0?probe.priority.shift():null,junction=attempt>0&&attempt<=probe.junctions.length?probe.junctions[attempt-1]:null;
      const options=priority??junction??loopBotRouteOptions(cityById.get(from)??city,cityById.get(to)??partner,ownerId,attempt===0?0:attempt-probe.junctions.length,probe.baseline??{},world);stats.previews++;
      const preview=railways.preview(from,to,options);
      if(probe.attempt===0)probe.baseline=preview;if(!priority)probe.attempt++;probe.tested++;
      if(!preview?.siteValid){
        if(reshape(entry,key,preview?.code))return;
        fail(entry,key,preview?.code??'route-blocked');continue;
      }
      const budget=Number.isFinite(preview.cost)?preview.cost+reserveFor(preview.cost,closing):loopTrainCost(2);
      work(entry,{targetHouses:owned.length?15:Math.max(6,houses),reserve:budget,freeze:true});
      if(!Number.isFinite(preview.cost)||availableResources(entry)<budget){
        // A valid corridor remains the goal while the founder gathers. Do not
        // waste the following decision on a different geometric candidate.
        if(priority)probe.priority.unshift(priority);else probe.attempt=Math.max(0,probe.attempt-1);probe.tested--;entry.partnerId=partner.id;fail(entry,key,'not-enough-resources');return;
      }
      entry.partnerId=partner.id;stats.validations++;
      const request={entry,from,to,options,key,closing,geometryKey:railways.geometryKey(from,to,options),response:null};
      if(planRoute){
        pending=request;entry.state='planning';
        try{Promise.resolve(planRoute(from,to,options)).then(response=>{if(!disposed&&pending===request)request.response=response??{error:true};},()=>{if(!disposed&&pending===request)request.response={error:true};});}
        catch{request.response={error:true};}
      }else commit(request,railways.evaluate(from,to,options));
      return;
    }
  }
  const strategy=ownerId=>{
    const entry=byOwner.get(ownerId);return entry?{resourceReserve:entry.resourceReserve,foodReserve:entry.foodReserve,gatherReserve:entry.gatherReserve,targetHouses:entry.targetHouses,state:entry.state,
      trains:entry.trains,hasFoodRoute:entry.hasFoodRoute,hasAlliedRoute:entry.hasAlliedRoute,phase:entry.growthPhase}:null;
  };
  return {
    update(dt){
      if(disposed||!Number.isFinite(dt)||dt<=0||!entries.length)return;
      elapsed+=Math.min(dt,60);if(pending&&!canCommand(pending.entry)){pending.entry.state='tps';pending=null;}
      if(finishPending())return;
      if(elapsed+1e-9<nextDecision)return;
      for(let offset=0;offset<entries.length;offset++){
        const index=(cursor+offset)%entries.length,entry=entries[index];if(elapsed<entry.due||pending?.entry===entry)continue;
        entry.due=elapsed+3;cursor=(index+1)%entries.length;nextDecision=elapsed+decisionInterval;decide(entry);break;
      }
    },
    strategy,
    recordRecruitment(ownerId,_kind){const entry=byOwner.get(ownerId);if(entry)entry.recruits++;},
    snapshot(){return entries.map(entry=>({id:entry.config.id,ownerId:entry.game.ownerId,profile:'team-trader',...strategy(entry.game.ownerId),
      routes:entry.routes,partnerId:entry.partnerId,failedPairs:entry.failures.size}));},
    get stats(){return {...stats};},get planning(){return Boolean(pending);},
    dispose(){disposed=true;pending=null;congestedUntil.clear();for(const entry of entries){entry.failures.clear();entry.probes.clear();entry.serviceExpansions.clear();}},
  };
}
