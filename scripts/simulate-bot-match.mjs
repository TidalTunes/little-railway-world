import {fileURLToPath} from 'node:url';
import {createMatchWorld} from '../src/match-world.js';
import {generateWorld,generateWorldRegion} from '../src/world-model.js';
import {preparePlayerBotScenery} from '../src/player-bot-world.js';
import {createSettlementSession} from '../src/settlement-session.js';
import {createSettlementRailways} from '../src/settlement-railways.js';
import {createSettlementEconomy} from '../src/settlement-economy.js';
import {createResourceWork} from '../src/resource-work.js';
import {createMilitaryCollisionSource,crushMilitaryTree,prepareMilitaryScenery} from '../src/military-scenery.js';
import {surfaceDistance} from '../src/world-surface.js';
import {createLoopBots} from '../src/loop-bots.js';
import {createPlayerBot} from '../src/player-bots.js';
import {createMilitarySimulation} from '../src/military-simulation.js';
import {createRailCollisionWorld} from '../src/rail-collision.js';

/** Real match rules and authored terrain, without a renderer, browser or server.
 * No fixture capital: founders walk, harvest, construct and pay ordinary costs.
 * Cosmetic residents are stepped too, including ore creation/tree regrowth. */
export async function simulateBotMatch({seconds=900,seed='island-match-v1',combat=true,onProgress,inspect}={}){
  if(!Number.isFinite(seconds)||seconds<=0)throw new TypeError('Use a positive simulation duration');
  const world=generateWorld(createMatchWorld({seed}),{detail:'network'});
  if(!combat)world.gameplay.military.enabled=false;
  preparePlayerBotScenery(world,generateWorldRegion);
  if(combat)prepareMilitaryScenery(world,generateWorldRegion);
  const bots=[];let infrastructure={revision:0,buildings:[],paths:[],corridors:[]};
  const session=createSettlementSession(world,{getActors:()=>bots.map(bot=>bot.position),getInfrastructure:()=>infrastructure});
  const village=world.gameplay.farmVillages,permanent=[...world.gameplay.botScenery,...village.houses,...village.buildings,...village.farms];
  let placementKey='',placements=[];
  const resourceWork=createResourceWork(world,{session});
  const getPlacements=()=>{
    const key=`${session.spatialRevision}:${resourceWork.placementRevision}`;
    if(key!==placementKey){placementKey=key;placements=[...permanent.filter(item=>!session.shared.isSceneryRemoved(item)),...session.buildings,...resourceWork.placements];}
    return placements;
  };
  const railways=createSettlementRailways(world,{session,getPlacements}),economy=createSettlementEconomy(world,{session,railways});
  const games=[session.player,...session.bots.map(entry=>entry.game)],accounts=new Map(games.map(game=>[game.ownerId,game]));
  for(const game of games)game.setEconomy({resourcesAt:point=>economy.resourcesAt(game.ownerId,point),
    spendConstruction:(point,cost)=>economy.spendConstruction(game.ownerId,point,cost),
    spendResources:amount=>economy.spendResources(game.ownerId,amount),creditResources:amount=>economy.creditResources(game.ownerId,amount)});
  for(const {config,game}of session.bots)bots.push(createPlayerBot(world,game,{config,getPlacements,getRevision:()=>`${session.spatialRevision}:${resourceWork.placementRevision}`,
    getRole:()=>session.playerRole(game.ownerId),coarseUpdates:true}));
  let railRevision=-1,railLines=world.lines??[],collisionTrains=[];const committedRailLines=new Map();
  function syncRails(){
    if(railRevision===railways.revision)return;
    const data=railways.snapshot();railRevision=data.revision;
    for(const line of data.lines)if(!committedRailLines.has(line.id))committedRailLines.set(line.id,line);
    railLines=[...world.lines??[],...data.lines.map(line=>committedRailLines.get(line.id))];
    infrastructure={revision:data.revision,buildings:data.stations,paths:data.paths,
      clearedPlacementIds:data.clearedPlacementIds,corridors:data.reservations.filter(item=>item.kind==='rail-corridor')};
  }
  syncRails();
  const coordinator=createLoopBots(world,{session,bots,railways,economy,onRailBuild:syncRails});
  let cityRevision=-1,cities=[];
  function getCities(){
    if(cityRevision===session.spatialRevision)return cities;cityRevision=session.spatialRevision;
    const buildings=session.buildings;
    cities=session.cities.map(city=>({...city,radius:Math.max(3,...buildings.filter(item=>item.cityId===city.id).map(item=>surfaceDistance(world,city,item)+(item.radius??2)))}));
    for(const game of games)if(!cities.some(city=>city.ownerId===game.ownerId)&&game.houses.length){const home=game.houses[0];cities.push({id:`outpost:${game.ownerId}`,ownerId:game.ownerId,x:home.x,z:home.z,radius:3,houseCount:game.houses.length,outpost:true});}
    return cities;
  }
  const collisionSource=createMilitaryCollisionSource(world,{session,getExtraPlacements:()=>resourceWork.placements,getExtraRevision:()=>resourceWork.placementRevision});
  const railCollisions=combat?createRailCollisionWorld(world,{getLines:()=>railLines,getTrains:()=>collisionTrains}):null;
  const military=combat?createMilitarySimulation(world,{getCities,getPlacements:collisionSource,railCollisions,
    getAccount:id=>accounts.get(id),botOwners:session.bots.map(entry=>entry.game.ownerId),getBotStrategy:id=>coordinator.strategy?.(id),
    onBotRecruit:(id,kind)=>coordinator.recordRecruitment?.(id,kind)}):null;
  const events={},timeline=[],militaryPurchases={},first={};
  function record(event){events[event.type]=(events[event.type]??0)+1;first[event.type]??=event.time??elapsed;
    if(event.type==='spawned'&&!military?.units.find(unit=>unit.id===event.unitId)?.founder)militaryPurchases[event.kind]=(militaryPurchases[event.kind]??0)+1;}
  let elapsed=0;
  function report(at=elapsed,save=true){
    const eco=economy.snapshot(),strategy=coordinator.snapshot();
    const teams=world.gameplay.match.teams.map(team=>{
      const owners=new Set(team.playerIds),players=games.filter(game=>owners.has(game.ownerId));
      return{id:team.id,houses:players.reduce((n,g)=>n+g.houses.length,0),levels:players.map(g=>g.cities[0]?.level??0),
        resources:players.reduce((n,g)=>n+g.logs,0),food:players.reduce((n,g)=>n+g.food,0),gold:players.reduce((n,g)=>n+g.gold,0),
        trains:eco.trains.filter(train=>owners.has(train.ownerId)).length,units:military?.units.filter(unit=>!unit.founder&&owners.has(unit.ownerId)).length??0};
    });
    const result={seconds:at,teams,railways:railways.snapshot().connections.length,trains:eco.trains.length,laps:eco.stats.laps,
      delivered:eco.stats.delivered,military:military?.stats,events:{...events},bots:strategy.map(entry=>({ownerId:entry.ownerId,state:entry.state,partner:entry.partnerId}))};
    if(save){timeline.push(result);onProgress?.(result);}return result;
  }
  try{
  for(;elapsed<seconds;elapsed+=.25){
    for(const game of games)game.updateHarvesting(.25);
    for(const bot of bots)bot.update(.25);
    if(railways.synchronizeStations().changed)syncRails();
    resourceWork.update(.25,{dayPhase:elapsed%600>=300?'night':'day'});resourceWork.drainEvents();
    economy.update(.25);coordinator.update(.25);
    // The production controller shares one current fleet snapshot with all
    // military ticks in a frame. Keep that identity stable here as well.
    if(railCollisions)collisionTrains=economy.trains;
    for(const event of economy.drainEvents())record(event);
    if(military){
      for(const bot of bots){const p=military.match.player(bot.game.ownerId);if(p?.role==='hybrid'&&p.unitId===p.avatarId){const pose=bot.snapshot();military.syncPlayerAvatar(p.id,{...pose.position,heading:pose.heading,speed:pose.speed,swingTime:pose.swingTime});}}
      for(const event of session.drainEvents())if(event.type==='city-founded')for(const id of event.candidates??[])if(id!==event.winnerId&&id!==session.player.ownerId){military.setRole(id,'tps');session.setPlayerRole(id,'tps');military.release(id);}
      military.update(.25);
      for(const event of military.drainEvents()){
        record(event);
        if(event.type==='city-captured'||event.type==='city-awarded'){
          const id=event.toOwnerId??event.ownerId;session.captureCity(event.cityId,id,{steward:event.type==='city-captured'});
          if(event.type==='city-awarded'){const player=military.match.player(id);if(player?.role==='hybrid')military.possess(id,player.avatarId);}
        }
        if(event.type==='city-award-offered')military.acceptCity(event.toPlayerId??event.invitation?.toPlayerId,event.invitation?.id??event.invitationId??event.id);
        if(event.type==='scenery-crushed')crushMilitaryTree({session,resourceWork,placement:event.placement,direction:event.direction,animate:false,detail:{removeTree(){}}});
      }
      for(const player of military.match.players)session.setPlayerRole(player.id,player.role);
    }
    if((elapsed+.25)%300===0)report(elapsed+.25);
  }
  inspect?.({world,session,bots,railways,economy,coordinator,military,railCollisions});
  const result={seed,combat,seconds,first,militaryPurchases,timeline,final:report(elapsed,false),strategy:coordinator.snapshot(),militaryBots:military?.botStates,
    builders:bots.map(bot=>bot.snapshot()),economy:economy.snapshot().stats};
  return result;
  }finally{coordinator.dispose();military?.dispose();railCollisions?.dispose();resourceWork.dispose();}
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const seconds=Number(process.argv.find(arg=>arg.startsWith('--seconds='))?.slice(10)??900);
  const seed=process.argv.find(arg=>arg.startsWith('--seed='))?.slice(7)??'island-match-v1';
  const result=await simulateBotMatch({seconds,seed,combat:!process.argv.includes('--no-combat'),
    onProgress:state=>process.stderr.write(`${JSON.stringify(state)}\n`)});
  process.stdout.write(`${JSON.stringify(result,null,2)}\n`);
}
