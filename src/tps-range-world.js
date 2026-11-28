import {createIslandGeography} from './island-world.js';
import {DEFAULT_PLAYERS} from './development.js';

const FRAME=[[-90,-100],[90,-100],[90,100],[-90,100]];
const COAST=[[-84,-73],[-76,-93],[-28,-95],[24,-92],[76,-93],[84,-70],
  [84,52],[76,86],[38,93],[-22,92],[-76,87],[-84,56]];
const LANES=[{kind:'soldier',x:-54,distances:[25,45]},{kind:'tank',x:-18,distances:[25,85]},
  {kind:'artillery',x:18,distances:[50,95]},{kind:'helicopter',x:54,distances:[30,60]}];

/** A small repeatable firing range. All four forms share ordinary world
 * terrain and collision, with no builders or background battles to interfere. */
export function createTpsRangeWorld({seed='tps-range-v1'}={}){
  const players=['teal','coral'].map(id=>{
    const source=DEFAULT_PLAYERS.find(player=>player.id===id);
    return {...structuredClone(source),teamId:id,name:id==='teal'?'Verdant':'Targets'};
  });
  const starterHouse={id:'home-1',kind:'house',x:-54,y:0,z:-77,rotation:0,rotationSpace:'surface',
    width:2.2,depth:2.2,scale:1,variant:0,ownerId:'teal',radius:Math.hypot(2.2,2.2)/2};
  const spawn={x:-54,z:-65,heading:0};
  const guaranteedTrees=[[-77,-62],[-74,-49],[-78,-32],[-76,31],[-72,51],[-64,76],
    [74,-62],[77,-48],[76,-29],[76,29],[71,53],[63,76]].map(([x,z],index)=>({
    id:`range:tree:${index+1}`,kind:'tree',x,y:0,z,rotation:index*2.399963229728653,
    scale:.7+(index%3)*.12,variant:index%3===0?'pine':'birch',radius:.9,biome:'plains',
  }));
  const units=[...LANES.slice(1).map(({kind,x})=>({id:`range-${kind}`,ownerId:'teal',kind,x,z:spawn.z,heading:0})),
    ...LANES.flatMap(({kind,x,distances})=>distances.map((distance,index)=>{
      // Separate sightlines: a near target never masks the long-range one.
      const offset=index===0?-3:4;
      return{id:`target-${kind}${index?'-far':''}`,ownerId:'coral',kind,x:x+offset,z:spawn.z+Math.sqrt(distance*distance-offset*offset),heading:Math.PI,target:true};
    }))];
  const local={id:'teal',name:'Verdant',teamId:'teal',role:'hybrid',spawn,starterHouse,biome:'plains',guaranteedTrees};
  return {
    name:'The Firing Range',seed,bounds:{width:180,depth:200},outline:structuredClone(FRAME),
    camera:{startInDetail:true},density:0,minTurnRadius:8,throatLength:4,
    players,cities:[],connections:[],traffic:{trainCount:0,circuits:[]},rivers:[],mountains:[],
    biomes:{sites:[{id:'range-meadow',type:'plains',x:0,z:0}],
      geography:createIslandGeography({coasts:[COAST],lakeCoasts:[],frame:FRAME,shoreWidth:1})},
    gameplay:{version:3,economy:'loops',ownerId:'teal',starterHouse,spawn,guaranteedTrees,
      reservations:[{id:'range:home',x:starterHouse.x,z:starterHouse.z,radius:starterHouse.radius+.65},
        {id:'range:spawn',x:spawn.x,z:spawn.z,radius:1.05},
        ...guaranteedTrees.map(tree=>({id:tree.id,x:tree.x,z:tree.z,radius:tree.radius+.22}))],
      farmVillageCount:0,playerBots:[],playerBotCount:0,
      military:{enabled:true,startResources:40,startFood:12,startGold:50},startSeconds:0,
      training:{units,respawnSeconds:3},
      match:{version:1,localPlayerId:'teal',teams:[{id:'teal',name:'Verdant',color:{...players[0].color},center:{x:-21,z:-16},playerIds:['teal']}],players:[local]}},
    geography:{name:'The Firing Range',kind:'tps-range',version:1,
      description:'A compact coastal meadow with four clear near- and long-range firing lanes and repeatable targets.'},
  };
}
