import test from 'node:test';
import assert from 'node:assert/strict';
import {createMatchWorld,MATCH_RULES,EARTH_MATCH_RULES} from '../src/match-world.js';
import {createFrontierIsland} from '../src/frontier-island.js';
import {generateWorld,worldSurface} from '../src/world-model.js';
import {surfaceDistance,surfaceOffset} from '../src/world-surface.js';
import {normalizePlayers} from '../src/development.js';
import {preparePlayerBotScenery} from '../src/player-bot-world.js';
import {prepareMilitaryScenery} from '../src/military-scenery.js';

const input=createMatchWorld(),world=generateWorld(input,{detail:'network'});
const earthInput=createMatchWorld({map:'earth'}),earth=generateWorld(earthInput,{detail:'network'});

for(const [label,source,network,rules]of [['island',input,world,MATCH_RULES],['archived Earth',earthInput,earth,EARTH_MATCH_RULES]]){
  test(`${label} match has balanced teams with distinct deterministic players and daytime accounts`,()=>{
    const {match}=network.gameplay,count=rules.teams*rules.playersPerTeam;
    assert.equal(match.players.length,count);assert.equal(match.teams.length,rules.teams);assert.equal(new Set(match.players.map(p=>p.id)).size,count);
    assert.equal(network.players.length,count+1,'neutral food villages have one separate shared owner');
    assert.equal(network.gameplay.playerBots.length,count-1);assert.equal(match.localPlayerId,'teal');
    assert.deepEqual(network.gameplay.military,{enabled:true,startResources:200,startFood:12,startGold:50});assert.equal(network.gameplay.startSeconds,0);
    assert.equal(network.cities.length,0);assert.equal(network.lines.length,0);assert.equal(network.traffic.trainCount,0);
    assert.deepEqual(normalizePlayers(source.players),network.players,'normalization preserves team identity');
    for(const team of match.teams){const players=match.players.filter(p=>p.teamId===team.id);assert.equal(players.length,rules.playersPerTeam);assert.deepEqual(team.playerIds,players.map(p=>p.id));for(const player of players){assert.equal(player.role,'hybrid');assert.deepEqual(network.players.find(p=>p.id===player.id).color,team.color);}}
    const map=label==='island'?'island':'earth';
    assert.deepEqual(createMatchWorld({map}).gameplay.match,match);
    assert.notDeepEqual(createMatchWorld({map,seed:'another-match'}).gameplay.spawn,network.gameplay.spawn);
  });

  test(`${label} players have dry, flat breathing room and equal reachable timber`,()=>{
    const roster=network.gameplay.match.players;
    for(const [index,player]of roster.entries()){
      const home=player.starterHouse;
      assert.deepEqual(worldSurface(network,player.spawn.x,player.spawn.z),{type:'ground',height:0});
      assert.deepEqual(worldSurface(network,home.x,home.z),{type:'ground',height:0});
      assert.equal(player.guaranteedTrees.length,8);
      for(const other of roster.slice(0,index))assert.ok(surfaceDistance(network,home,other.starterHouse)>=rules.homeSpacing-1e-5);
      for(const tree of player.guaranteedTrees){assert.ok(surfaceDistance(network,home,tree)<15);assert.deepEqual(worldSurface(network,tree.x,tree.z),{type:'ground',height:0});assert.ok(['tree','cactus'].includes(tree.kind));}
    }
  });

  test(`${label} teams each have a nearby neutral level-two food village`,()=>{
    const villages=network.gameplay.farmVillages;assert.equal(villages.cities.length,rules.teams);assert.equal(villages.houses.length,rules.teams*6);assert.equal(villages.farms.length,rules.teams*2);
    assert.equal(villages.ownerId,'village-gray','the shared village art uses the neutral palette');
    for(const [index,city]of villages.cities.entries()){
      const team=network.gameplay.match.teams[index];
      assert.equal(city.ownerId,'village-gray');assert.equal(city.level,2);assert.equal(city.houseCount,6);assert.equal(city.bot,true);
      assert.ok(surfaceDistance(network,city,team.center)<(label==='island'?Math.min(network.bounds.width,network.bounds.depth)/2:450));
      if(label==='island')assert.ok(network.gameplay.match.players.some(player=>player.teamId===team.id&&surfaceDistance(network,player.starterHouse,city)<=network.gameplay.railwayMaxDistance),'each team has an opening food partner within railway range');
      for(const house of villages.houses.filter(h=>h.cityId===city.id))assert.deepEqual(worldSurface(network,house.x,house.z),{type:'ground',height:0});
    }
  });
}

test('default match doubles each island dimension without adding cities or enlarging assets',()=>{
  assert.deepEqual([MATCH_RULES.teams,MATCH_RULES.playersPerTeam],[4,4]);
  assert.deepEqual([EARTH_MATCH_RULES.teams,EARTH_MATCH_RULES.playersPerTeam],[12,12]);
  assert.equal(world.surface??null,null);
  const oldIsland=createFrontierIsland({seed:input.seed}),island=createFrontierIsland({seed:input.seed,scale:2});
  for(const key of ['bounds','outline','mountains','rivers','biomes'])assert.deepEqual(input[key],island[key],'starting homes preserve the scaled island geography');
  assert.equal(world.bounds.width,oldIsland.bounds.width*2);assert.equal(world.bounds.depth,oldIsland.bounds.depth*2);
  assert.equal(world.gameplay.match.players.length,16);assert.equal(world.gameplay.farmVillages.cities.length,4);
  assert.equal(world.gameplay.farmVillages.houses.length,24);
  for(const home of [...world.gameplay.match.players.map(player=>player.starterHouse),...world.gameplay.farmVillages.houses]){
    assert.equal(home.width,2.2);assert.equal(home.depth,2.2);assert.equal(home.scale,1);
  }
  for(const city of world.gameplay.farmVillages.cities)assert.equal(city.radius,8.6);
  for(const player of world.gameplay.match.players)assert.ok(Math.abs(surfaceDistance(world,player.starterHouse,player.spawn)-3.4)<1e-8);
  const shortestSide=Math.min(world.bounds.width,world.bounds.depth),teams=world.gameplay.match.teams;
  assert.deepEqual(teams.map(team=>team.center),[{x:-214,z:-80},{x:200,z:-170},{x:-216,z:164},{x:190,z:190}]);
  for(const [index,team]of teams.entries())for(const other of teams.slice(0,index))assert.ok(surfaceDistance(world,team.center,other.center)>shortestSide/4,'teams occupy separate regions');
  assert.ok(new Set(world.gameplay.match.players.map(player=>player.biome)).size>=3,'starts exercise varied terrain');
});

test('doubled settlement spacing retains local trade coverage without changing other map ranges',()=>{
  assert.equal(input.gameplay.railwayMaxDistance,280);assert.equal(earthInput.gameplay.railwayMaxDistance,undefined);
  assert.equal(EARTH_MATCH_RULES.homeSpacing,38);assert.equal(MATCH_RULES.homeSpacing,76);
  for(const seed of ['island-match-v1','another-match',19]){
    const map=createMatchWorld({seed}),players=map.gameplay.match.players,villages=map.gameplay.farmVillages.cities;
    for(const team of map.gameplay.match.teams){
      const homes=players.filter(player=>player.teamId===team.id).map(player=>player.starterHouse),village=villages.find(city=>city.id===`farm-village:match:${team.id}`);
      assert.ok(homes.some(home=>surfaceDistance(map,home,village)<map.gameplay.railwayMaxDistance));
      for(const home of homes)assert.ok(homes.some(other=>home!==other&&surfaceDistance(map,home,other)<map.gameplay.railwayMaxDistance),'every founder has an allied trading partner');
      assert.ok(homes.every(home=>surfaceDistance(map,home,village)>=72),'villages are spread out with the founders');
    }
    assert.deepEqual(map.gameplay.military,{enabled:true,startResources:200,startFood:12,startGold:50});
  }
});

test('archived Earth teams retain distinct continental regions',()=>{
  assert.equal(earth.surface.type,'sphere');assert.equal(earth.surface.complete,true);
  for(const [index,team]of earth.gameplay.match.teams.entries())for(const other of earth.gameplay.match.teams.slice(0,index))assert.ok(surfaceDistance(earth,team.center,other.center)>500);
});

test('globe combat shares a bounded canonical scenery catalog instead of generating the whole planet',()=>{
  const calls=[],home=earth.gameplay.starterHouse,tree={id:'near',kind:'tree',...surfaceOffset(earth,home.x,home.z,5,0),y:0,radius:1};
  const catalog=preparePlayerBotScenery(earth,(network,request)=>{calls.push(request);return{placements:[tree,{id:'ocean',kind:'tree',x:0,y:0,z:0,radius:1}]};});
  assert.ok(calls.length<100);assert.equal(calls.length,new Set(calls.map(r=>`${r.x}:${r.z}`)).size);
  assert.ok(catalog.every(p=>p.id==='near'));
  assert.equal(prepareMilitaryScenery(earth,()=>assert.fail('military should reuse the catalog')),catalog);
});
