import {isHarvestableWood} from './harvestable-wood.js';
import {isMineableOre} from './harvestable-ore.js';
import {SETTLEMENT,settlementTreeId} from './settlement-game.js';
import {worldSurface} from './world-model.js';
import {settlementDoor} from './settlement-paths.js';
import {surfaceDistance,surfaceDisplacement,surfaceOffset,surfaceHeading} from './world-surface.js';

export const PLAYER_BOT=Object.freeze({speed:2.3,targetHouses:15,swingDuration:.58,swingImpact:.22,
  constructionTime:2,decisionInterval:.16,radius:.17,searchRadius:38,navigationStep:.65,maxRouteNodes:1100,routeNodeBudget:12});
const tau=Math.PI*2;
const wrap=value=>Math.atan2(Math.sin(value),Math.cos(value));
const solidKinds=new Set(['house','civic','apartment','tower','station','landmark','tree','rock','farm','cactus']);
const finite=point=>Number.isFinite(point?.x)&&Number.isFinite(point?.z);
function hash(value){let n=2166136261;for(const char of String(value)){n^=char.charCodeAt(0);n=Math.imul(n,16777619);}return(n>>>0)/4294967296;}

class Queue{
  items=[];
  push(item){const a=this.items;a.push(item);let i=a.length-1;while(i){const p=(i-1)>>1;if(a[p].score<=item.score)break;a[i]=a[p];i=p;}a[i]=item;}
  pop(){const a=this.items,result=a[0],last=a.pop();if(a.length){let i=0;while(i*2+1<a.length){let child=i*2+1;if(child+1<a.length&&a[child+1].score<a[child].score)child++;if(a[child].score>=last.score)break;a[i]=a[child];i=child;}a[i]=last;}return result;}
  get length(){return this.items.length;}
}

/** A bounded, renderer-independent traveller. The rules own every tree reward,
 * house, road and milestone; the bot only chooses inputs and walks to them.
 * Its CPU scenery catalogue remains available when no camera is nearby. */
export function createPlayerBot(world,game,{config,getPlacements=()=>world.gameplay?.botScenery??[],
  getRevision=()=>game.spatialRevision??game.revision,onChop=()=>{},onMine=()=>{},onBuild=()=>{},surfaceAt=(x,z)=>worldSurface(world,x,z),policy:initialPolicy={},getRole=()=>config?.role??'hybrid',coarseUpdates=false}={}){
  if(!finite(config?.spawn)||!finite(config?.starterHouse))throw new TypeError('Player bot requires a spawn and starting house');
  const position={x:config.spawn.x,y:surfaceAt(config.spawn.x,config.spawn.z).height+.035,z:config.spawn.z};
  const distance=(a,b)=>surfaceDistance(world,a,b),offset=(point,x,z)=>surfaceOffset(world,point.x,point.z,x,z),delta=(a,b)=>surfaceDisplacement(world,a,b);
  const direction=(from,to)=>{const d=delta(from,to);return Math.atan2(d.x,d.z);};
  const anchor={...config.starterHouse},phase=hash(`${world.seed}:${config.id}`)*tau,terrainCache=new Map();
  let heading=config.spawn.heading??0,speed=0,gait=0,swingTime=0,state='thinking',cooldown=hash(config.id)*.4;
  let revision=null,placements=[],obstacles=new Map(),route=[],routeIndex=0,job=null,impact=false,stopped=false;
  let siteIndex=0,siteLayout='',sites=[],clearingTree=null,treeChoices=[],treeIndex=0,chosenRevision=null,planner=null;
  let constructionTime=0,elapsed=0,statusRevision=-1,houseCount=1,level=0,timberDelivery=null,planningSteps=Infinity,anchorHasHomes=true,nextMineAt=0;
  let policy={targetHouses:PLAYER_BOT.targetHouses,logReserve:0,allowChop:true,paused:false,...initialPolicy};
  function updateStatus(){if(statusRevision!==(game.spatialRevision??game.revision)){statusRevision=game.spatialRevision??game.revision;houseCount=game.houses.length;level=game.cities[0]?.level??0;}}
  const stats={distance:0,trees:0,oreStrikes:0,logsEarned:0,logsDeposited:0,deliveries:0,houses:0,routeSearches:0,routeNodes:0,siteChecks:0,blocked:0};

  function refresh(){
    const next=getRevision(anchor);if(next===revision)return;
    revision=next;
    // Most of the world's trees are irrelevant to this town. Keep one small,
    // stable source array per world mutation, including any foreign buildings.
    const ownHomes=game.houses;
    const assignedCity=world.gameplay?.match?game.cities.find(city=>!city.steward):null;
    const assignedHomes=assignedCity?ownHomes.filter(home=>home.cityId===assignedCity.id):ownHomes.filter(home=>!home.steward);
    if(world.gameplay?.match&&assignedHomes.length&&!assignedHomes.some(home=>distance(home,anchor)<=SETTLEMENT.connectionRange)){
      // A TPS founder can lose one city and receive another while its builder
      // is asleep, never observing the intervening empty ownership state.
      // Replan around its assigned city; the founder still walks there from
      // its actual position under ordinary collision, reach and speed rules.
      relocateAnchor(assignedHomes[0]);
    }else if(world.gameplay?.match&&anchorHasHomes&&!ownHomes.length){
      // A losing founder keeps walking from their real location but starts a
      // fresh neighbourhood, rather than donating every future home forever.
      for(let i=0;i<12;i++){const a=phase+i*2.39996323,p=offset(config.starterHouse,Math.sin(a)*(24+i*2),Math.cos(a)*(24+i*2)),ground=surfaceAt(p.x,p.z);
        if(ground&&['ground','mountain'].includes(ground.type)){relocateAnchor(p);break;}}
    }
    anchorHasHomes=ownHomes.length>0;
    const seen=new Set();placements=[];
    for(const item of [...getPlacements(anchor),...ownHomes,...game.buildings]){
      if(!finite(item)||distance(item,anchor)>PLAYER_BOT.searchRadius+14)continue;
      const key=item.id??item;if(seen.has(key))continue;seen.add(key);placements.push(item);
    }
    obstacles=new Map();
    for(const item of placements){
      if(!(solidKinds.has(item.kind)||item.kind==='nature'&&item.style==='outcrop')||isHarvestableWood(item)&&game.isTreeRemoved(item))continue;
      const scale=item.scale??1,circle=item.kind==='tree'||['rock','cactus','nature'].includes(item.kind);
      const radius=(item.kind==='tree'?.14*scale:item.kind==='rock'?(item.collisionRadius??.59*scale):item.kind==='cactus'?.31*scale:item.radius??1);
      const halfWidth=(item.width??(item.kind==='house'?2.2:3.5))*scale/2,halfDepth=(item.depth??(item.kind==='house'?2.2:3.5))*scale/2;
      const bound=(circle?radius:Math.hypot(halfWidth,halfDepth))+PLAYER_BOT.radius+.04;
      const local=delta(anchor,item),angle=item.rotationSpace==='surface'?item.rotation??0:surfaceHeading(world,item.x,item.z,item.rotation??0);
      const shape={x:item.x,z:item.z,circle,radius,halfWidth,halfDepth,c:Math.cos(angle),s:Math.sin(angle)};
      for(let x=Math.floor((local.x-bound)/3);x<=Math.floor((local.x+bound)/3);x++)for(let z=Math.floor((local.z-bound)/3);z<=Math.floor((local.z+bound)/3);z++){
        const key=`${x}:${z}`;if(!obstacles.has(key))obstacles.set(key,[]);obstacles.get(key).push(shape);
      }
    }
    treeChoices=[];treeIndex=0;chosenRevision=null;
    const layout=ownHomes.map(home=>home.id).join('|');
    if(layout!==siteLayout){siteLayout=layout;siteIndex=0;clearingTree=null;}
    else if(clearingTree&&(game.isTreeRemoved(clearingTree)||!placements.some(item=>item.id===clearingTree.id)))clearingTree=null;
  }
  function ground(point){
    // Navigation and feet use the same surface source. Cache only exact rounded
    // samples; water and steep terrain never become assumed flat ground.
    const key=`${Math.round(point.x*10000)}:${Math.round(point.z*10000)}`;
    if(!terrainCache.has(key)){if(terrainCache.size>32000)terrainCache.clear();terrainCache.set(key,surfaceAt(point.x,point.z));}
    return terrainCache.get(key);
  }
  function clear(point,padding=.035){
    const center=ground(point);if(!center||!Number.isFinite(center.height)||!['ground','mountain'].includes(center.type))return false;
    for(const [dx,dz]of [[.17,0],[-.17,0],[0,.17],[0,-.17]]){
      const edge=ground(offset(point,dx,dz));
      if(!edge||!['ground','mountain'].includes(edge.type)||Math.abs(edge.height-center.height)>.17*.65)return false;
    }
    const local=delta(anchor,point);
    for(const item of obstacles.get(`${Math.floor(local.x/3)}:${Math.floor(local.z/3)}`)??[]){
      const displacement=delta(item,point),dx=displacement.x,dz=displacement.z;
      if(item.circle){
        const radius=item.radius+PLAYER_BOT.radius+padding;
        if(dx*dx+dz*dz<radius*radius)return false;
      }else{
        const x=dx*item.c-dz*item.s,z=dx*item.s+dz*item.c;
        if(Math.abs(x)<item.halfWidth+PLAYER_BOT.radius+padding&&Math.abs(z)<item.halfDepth+PLAYER_BOT.radius+padding)return false;
      }
    }
    return true;
  }
  function clearSegment(a,b,padding=.035){
    const d=delta(a,b),length=Math.hypot(d.x,d.z),count=Math.max(1,Math.ceil(length/.08));let last=ground(a);
    for(let i=1;i<=count;i++){
      const point=offset(a,d.x*i/count,d.z*i/count);
      if(!clear(point,padding))return false;
      const next=ground(point);if(Math.abs(next.height-last.height)>length/count*.65+.008)return false;last=next;
    }
    return true;
  }
  // Searches and line-of-sight cleanup yield across frames. A difficult route
  // must never consume a whole render frame just because its bot is offscreen.
  function* navigate(target){
    if(!clear(target))return null;
    if(clearSegment(position,target))return[{...target}];
    stats.routeSearches++;yield;
    const origin={...position},toward=delta(origin,target),step=PLAYER_BOT.navigationStep,pad=5,minX=Math.min(0,toward.x)-pad,maxX=Math.max(0,toward.x)+pad;
    const minZ=Math.min(0,toward.z)-pad,maxZ=Math.max(0,toward.z)+pad;
    const initial={x:position.x,z:position.z,ix:0,iz:0,cost:0,score:distance(position,target),parent:null};
    const nodes=new Map([['0:0',initial]]),queue=new Queue();queue.push(initial);let found=null,count=0;
    while(queue.length&&count++<PLAYER_BOT.maxRouteNodes){
      if(count%PLAYER_BOT.routeNodeBudget===0)yield;
      stats.routeNodes++;
      const current=queue.pop();if(current.closed||nodes.get(`${current.ix}:${current.iz}`)!==current)continue;current.closed=true;
      if(distance(current,target)<step*1.5&&clearSegment(current,target)){found=current;break;}
      for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
        if(!dx&&!dz)continue;
        const ix=current.ix+dx,iz=current.iz+dz,key=`${ix}:${iz}`,old=nodes.get(key);
        if(old?.closed||old?.blocked)continue;
        const localX=ix*step,localZ=iz*step;
        if(localX<minX||localX>maxX||localZ<minZ||localZ>maxZ)continue;
        const {x,z}=offset(origin,localX,localZ);
        const cost=current.cost+Math.hypot(dx,dz)*step;if(old&&cost>=old.cost)continue;
        const point={x,z};if(!clear(point)){nodes.set(key,{blocked:true});continue;}
        if(!clearSegment(current,point))continue;
        const node={x,z,ix,iz,cost,score:cost+distance(point,target),parent:current};nodes.set(key,node);queue.push(node);
      }
    }
    if(!found)return null;
    const reversed=[target];for(let node=found;node;node=node.parent)reversed.push({x:node.x,z:node.z});
    const raw=reversed.reverse(),points=[];let index=0;
    while(index<raw.length-1){
      yield;let next=raw.length-1,checks=0;
      while(next>index+1&&!clearSegment(raw[index],raw[next])){next--;if(++checks%3===0)yield;}
      points.push({...raw[next]});index=next;
    }
    if(points.some((point,index)=>!clearSegment(index?points[index-1]:position,point)))return null;
    return points;
  }
  const context=player=>({placements,ready:true,enforceReach:true,heading:job?.heading??heading,...(player?{player}:{})});
  function beginRoute(points,nextJob){route=points;routeIndex=0;job=nextJob;state='walking';cooldown=0;}
  function* chooseDelivery(){
    if(game.logs<=timberDelivery.keepCarried){timberDelivery=null;return;}
    const homes=game.houses.filter(home=>home.cityId===timberDelivery.cityId).sort((a,b)=>distance(a,position)-distance(b,position));
    if(!homes.length){timberDelivery=null;return;}
    for(const home of homes.slice(0,3)){
      const target=settlementDoor(world,home,Math.max(1.52,(home.depth??2.2)/2+.42));
      const points=yield* navigate(target);
      if(points){beginRoute(points,{kind:'depot',homeId:home.id,site:target});return;}
    }
    state='waiting';cooldown=3;
  }
  const resourcesNeeded=()=>{
    if(game.logs<policy.logReserve)return true;
    if(game.houses.length>=policy.targetHouses)return false;
    const cost=game.constructionCost??{timber:SETTLEMENT.houseCost,tools:0};
    const resources=policy.resourcesAt?.(anchor)??game.resourcesAt?.(anchor)??{timber:game.logs,tools:0};
    return (resources.tools??0)>=(cost.tools??0)&&(resources.food??0)>=(cost.food??0)
      &&(resources.resources??resources.timber??0)<(cost.resources??cost.timber??0);
  };
  function* chooseResource(preferred=null){
    if(!treeChoices.length||chosenRevision!==revision||preferred){
      treeChoices=placements.filter(item=>(isHarvestableWood(item)&&!game.isTreeRemoved(item)
        ||!preferred&&world.gameplay?.economy==='loops'&&isMineableOre(item))&&distance(item,anchor)<=PLAYER_BOT.searchRadius)
        .sort((a,b)=>(preferred&&a.id===preferred.id?-1e4:distance(position,a)+distance(anchor,a)*.2)
          -(preferred&&b.id===preferred.id?-1e4:distance(position,b)+distance(anchor,b)*.2));
      treeIndex=0;chosenRevision=revision;
    }
    // Two sources, at most two full route searches each, per decision tick.
    for(let attempt=0;attempt<2&&treeIndex<treeChoices.length;attempt++,treeIndex++){
      const tree=treeChoices[treeIndex],ore=isMineableOre(tree);if(!ore&&game.isTreeRemoved(tree))continue;
      const angle=direction(tree,position);
      for(const offset of [0,Math.PI/2,-Math.PI/2,Math.PI]){
        const reach=ore?Math.min(SETTLEMENT.mineReach-.06,Math.max(1.05,(tree.collisionRadius??.59*(tree.scale??1))+PLAYER_BOT.radius+.08)):.86;
        const target=surfaceOffset(world,tree.x,tree.z,Math.sin(angle+offset)*reach,Math.cos(angle+offset)*reach);
        if(!clear(target))continue;
        if(offset!==0&&Math.abs(offset)!==Math.PI&& !clearSegment(position,target))continue;
        const points=yield* navigate(target);if(points){beginRoute(points,{kind:ore?'ore':'tree',tree});return true;}
      }
    }
    if(treeIndex>=treeChoices.length){treeChoices=[];cooldown=2;}
    return false;
  }
  function createSites(){
    sites=[];
    // Tight, irregular concentric sampling keeps development around its first
    // home. All poses still pass ordinary footprints, paths, terrain and reach.
    for(let ring=0;ring<9;ring++){
      const radius=4.2+ring*2.9,count=10+ring*5;
      for(let i=0;i<count;i++){
        const angle=i/count*tau+phase+ring*.37;
        sites.push(offset(anchor,Math.sin(angle)*radius,Math.cos(angle)*radius));
      }
    }
  }
  function relocateAnchor(point){
    anchor.x=point.x;anchor.z=point.z;siteLayout='';siteIndex=0;clearingTree=null;
    planner=null;route=[];routeIndex=0;job=null;timberDelivery=null;
    state='thinking';stopped=false;cooldown=0;speed=0;swingTime=0;constructionTime=0;
    createSites();
  }
  function* chooseHouse(){
    const houses=game.houses;
    for(let checks=0;checks<5&&siteIndex<sites.length;siteIndex++){
      const site=sites[siteIndex];if(houses.length&&!houses.some(home=>distance(site,home)<=SETTLEMENT.connectionRange))continue;
      checks++;yield;
      const facing=direction(position,site);
      stats.siteChecks++;
      const evaluation=game.evaluateBuild(site,{placements,heading:facing,player:position,enforceReach:false});
      // Clearing a foundation often leaves the founder inside that very
      // blueprint. Step outside it, then let build() validate the site again;
      // otherwise dense woodland can trap a funded founder indefinitely.
      const selfBlocked=evaluation.code==='player-blocked'&&distance(position,site)
        <Math.hypot(SETTLEMENT.houseWidth,SETTLEMENT.houseDepth)/2+SETTLEMENT.playerRadius+.12;
      if(!evaluation.siteValid&&!selfBlocked){
        if(evaluation.code==='tree-blocked'&&!clearingTree)clearingTree=placements.filter(item=>isHarvestableWood(item)&&!game.isTreeRemoved(item)&&distance(item,site)<Math.hypot(SETTLEMENT.houseWidth,SETTLEMENT.houseDepth)/2+(item.radius??.85*(item.scale??1))+SETTLEMENT.clearance)
          .sort((a,b)=>distance(a,position)-distance(b,position))[0]??null;
        continue;
      }
      // Supply is local to this site's city. A full depot in a different town
      // must not send the traveller to an unpaid construction job.
      if(!evaluation.affordable)continue;
      const nextJob={kind:'house',site:{...site},heading:facing};
      if(!selfBlocked&&distance(position,site)<SETTLEMENT.buildReach-.3){
        job=nextJob;state='building';constructionTime=0;return true;
      }
      const fromAngle=direction(site,position);
      for(const offset of [0,Math.PI/2,-Math.PI/2,Math.PI]){
        const stand=surfaceOffset(world,site.x,site.z,Math.sin(fromAngle+offset)*2.5,Math.cos(fromAngle+offset)*2.5);
        const points=yield* navigate(stand);if(points){beginRoute(points,nextJob);return true;}
      }
    }
    if(siteIndex>=sites.length){
      if(clearingTree&&policy.allowChop){const tree=clearingTree;clearingTree=null;siteIndex=0;return yield* chooseResource(tree);}
      siteIndex=0;cooldown=2;
    }
    return false;
  }
  function* think(){
    refresh();speed=0;
    if(policy.paused){state='waiting';cooldown=1;return;}
    if(timberDelivery){yield* chooseDelivery();return;}
    const development=game.develop(context(position));
    if(development.buildings.length){refresh();constructionTime=PLAYER_BOT.constructionTime;state='construction';return;}
    // Production supplies remain useful after reaching the current housing
    // milestone. This reserve is explicit and bounded by the economic policy.
    if(game.logs<policy.logReserve){
      if(policy.allowChop)yield* chooseResource();else{state='waiting';cooldown=1;}
      return;
    }
    if(game.houses.length>=policy.targetHouses){
      if(!game.pendingMilestones.length){stopped=true;state='complete';job=null;return;}
      // Level-five homes stop immediately. A crowded landmark site may need a
      // final tree clearing; the same axe/reach/reward rules apply to that work.
      if(!development.searching&&policy.allowChop){
        const homes=game.houses,center={x:homes.reduce((sum,p)=>sum+p.x,0)/homes.length,z:homes.reduce((sum,p)=>sum+p.z,0)/homes.length};
        const tree=placements.filter(p=>isHarvestableWood(p)&&!game.isTreeRemoved(p)&&distance(p,center)<18)
          .sort((a,b)=>distance(a,center)-distance(b,center))[0];
        if(tree)yield* chooseResource(tree);
      }
      return;
    }
    const cost=game.constructionCost??{timber:SETTLEMENT.houseCost,tools:0};
    const resources=policy.resourcesAt?.(anchor)??game.resourcesAt?.(anchor)??{timber:game.logs,tools:0};
    if((resources.tools??0)<(cost.tools??0)||(resources.food??0)<(cost.food??0)){
      state='waiting';cooldown=1;
    }else if((resources.resources??resources.timber??0)<(cost.resources??cost.timber??0)){
      if(policy.allowChop)yield* chooseResource();else{state='waiting';cooldown=1;}
    }else yield* chooseHouse();
  }
  function planStep(){
    if(planningSteps<=0)return;planningSteps--;
    const result=planner.next();
    if(result.done){planner=null;if(state==='planning')state='thinking';}
  }
  function advance(step){
    elapsed+=step;refresh();
    if(stopped)return;
    cooldown=Math.max(0,cooldown-step);speed=0;
    if(state==='walking'){
      if(job.kind==='tree'&&game.isTreeRemoved(job.tree)){route=[];job=null;state='thinking';return;}
      let remaining=PLAYER_BOT.speed*step,travelled=0;
      while(remaining>1e-8&&routeIndex<route.length){
        const target=route[routeIndex],length=distance(position,target),amount=Math.min(remaining,length);
        if(length<1e-6){routeIndex++;continue;}
        const toward=delta(position,target),next=offset(position,toward.x*amount/length,toward.z*amount/length);
        if(!clearSegment(position,next,0)){stats.blocked++;route=[];state='thinking';cooldown=.4;job=null;return;}
        const bearing=direction(position,target);
        heading+=wrap(bearing-heading)*Math.min(1,step*14);
        position.x=next.x;position.z=next.z;position.y=ground(next).height+.035;
        travelled+=amount;remaining-=amount;if(amount>=length-1e-8)routeIndex++;
      }
      stats.distance+=travelled;gait+=travelled*tau/1.05;speed=travelled/step;
      if(routeIndex>=route.length){state=job.kind==='tree'?'chopping':job.kind==='ore'?'mining':job.kind==='depot'?'depositing':'building';if(state==='chopping'||state==='mining'){swingTime=PLAYER_BOT.swingDuration;impact=false;heading=direction(position,job.tree);}else constructionTime=0;}
    }else if(state==='chopping'||state==='mining'){
      swingTime=Math.max(0,swingTime-step);
      if(!impact&&swingTime<=PLAYER_BOT.swingDuration-PLAYER_BOT.swingImpact){
        impact=true;const ore=job.kind==='ore',result=ore?game.mine(job.tree,{player:position}):game.chop(job.tree,{player:position});
        if(ore){
          nextMineAt=elapsed+(result.cooldown??result.remainingSeconds??0);
          if(result.ok){stats.oreStrikes++;stats.logsEarned+=result.amount;onMine(result,job.tree,{...position});}
          else if(result.code!=='mining-cooldown'){job=null;state='thinking';cooldown=1;swingTime=0;return;}
        }else if(result.ok){stats.trees++;stats.logsEarned+=result.logs;onChop(result,job.tree,{...position});}
      }
      if(!swingTime){
        if(job.kind==='ore'&&policy.allowChop&&!policy.paused&&resourcesNeeded()){
          state='mining-rest';cooldown=Math.max(0,nextMineAt-elapsed-PLAYER_BOT.swingImpact);
        }else{job=null;state='thinking';cooldown=.2;}
      }
    }else if(state==='mining-rest'){
      if(!policy.allowChop||policy.paused||!resourcesNeeded()){job=null;state='thinking';cooldown=0;}
      else if(!cooldown){state='mining';swingTime=PLAYER_BOT.swingDuration;impact=false;}
    }else if(state==='depositing'){
      const delivery=timberDelivery,amount=delivery?Math.min(delivery.amount,Math.max(0,game.logs-delivery.keepCarried)):0;
      if(amount){const result=delivery.transfer({...position},amount);if(result?.ok){stats.logsDeposited+=result.amount??amount;stats.deliveries++;}}
      timberDelivery=null;job=null;state='thinking';cooldown=.8;
    }else if(state==='building'){
      heading+=wrap(job.heading-heading)*Math.min(1,step*14);
      const result=game.build(job.site,context(position));
      if(result.ok){stats.houses++;onBuild(result);state='construction';constructionTime=PLAYER_BOT.constructionTime;}
      else{state='thinking';cooldown=.3;siteIndex++;}
      job=null;
    }else if(state==='construction'){
      constructionTime-=step;if(constructionTime<=0){state='thinking';cooldown=.12;}
    }else if(state==='planning')planStep();
    else if(!cooldown){cooldown=PLAYER_BOT.decisionInterval;state='planning';planner=think();planStep();}
  }
  createSites();refresh();
  return{
    game,config,
    requestTimberDelivery({cityId,amount,keepCarried=0,transfer}={}){
      if(!cityId||!Number.isSafeInteger(amount)||amount<=0||!Number.isSafeInteger(keepCarried)||keepCarried<0||typeof transfer!=='function')throw new TypeError('Timber delivery requires a city, integer amount and transfer command');
      if(timberDelivery)return false;
      timberDelivery={cityId,amount,keepCarried,transfer};stopped=false;
      if(state==='complete'||state==='waiting')state='thinking';cooldown=0;return true;
    },
    setPolicy(next={}){
      if(next.targetHouses!==undefined&&(!Number.isSafeInteger(next.targetHouses)||next.targetHouses<1||next.targetHouses>64))throw new TypeError('Bot target must be 1–64 houses');
      if(next.logReserve!==undefined&&(!Number.isSafeInteger(next.logReserve)||next.logReserve<0))throw new TypeError('Bot reserve must be nonnegative timber');
      const changed=Object.entries(next).some(([key,value])=>policy[key]!==value);policy={...policy,...next};
      if(changed){stopped=false;if(state==='complete'||state==='waiting')state='thinking';cooldown=0;}
    },
    update(dt){
      if(!Number.isFinite(dt)||dt<=0)return;
      if(getRole()==='tps'){elapsed+=dt;state='tps';speed=0;stopped=true;planner=null;route=[];job=null;swingTime=0;return;}
      if(state==='tps'){stopped=false;state='thinking';cooldown=0;}
      refresh();
      // A finished infrastructure reserve is only temporarily finished. Train
      // purchases and recruitment can spend it without changing the policy.
      if(stopped&&(resourcesNeeded()||game.houses.length<policy.targetHouses||game.pendingMilestones.length)){stopped=false;state='thinking';cooldown=0;}
      if(stopped)return;planningSteps=coarseUpdates?1:Infinity;
      let left=coarseUpdates?dt:Math.min(dt,60);while(left>1e-8&&!stopped){const step=Math.min(left,coarseUpdates?.2:1/30);advance(step);left-=step;}
    },
    snapshot(){updateStatus();return{id:config.id,ownerId:game.ownerId,position:{...position},heading,speed,gait,swingTime,state,
      houseCount,logs:game.logs,level,stopped,elapsed,policy:{targetHouses:policy.targetHouses,logReserve:policy.logReserve,allowChop:policy.allowChop,paused:policy.paused},stats:{...stats},
      target:job?.kind==='tree'||job?.kind==='ore'?{kind:job.kind,id:job.kind==='ore'?job.tree.id:settlementTreeId(job.tree),x:job.tree.x,z:job.tree.z}:job?.site?{kind:job.kind==='depot'?'depot':'house',...job.site}:null};},
    readPosition(target={}){target.x=position.x;target.y=position.y;target.z=position.z;return target;},
    get position(){return{...position};},get state(){return state;},get stopped(){return stopped;},get deliveringTimber(){return Boolean(timberDelivery);},get stats(){return{...stats};},
  };
}
