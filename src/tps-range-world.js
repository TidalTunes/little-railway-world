import {createIslandGeography} from './island-world.js';
import {DEFAULT_PLAYERS} from './development.js';

const FRAME=[[-48,-44],[48,-44],[48,44],[-48,44]];
const COAST=[[-44,-29],[-36,-39],[-12,-40],[13,-38],[36,-39],[44,-27],
  [44,14],[39,34],[20,39],[-10,38],[-36,36],[-44,22]];

/** A small repeatable firing range. All four forms share ordinary world
 * terrain and collision, with no builders or background battles to interfere. */
export function createTpsRangeWorld({seed='tps-range-v1'}={}){
  const players=['teal','coral'].map(id=>{
    const source=DEFAULT_PLAYERS.find(player=>player.id===id);
    return {...structuredClone(source),teamId:id,name:id==='teal'?'Verdant':'Targets'};
  });
  const starterHouse={id:'home-1',kind:'house',x:-21,y:0,z:-16,rotation:0,rotationSpace:'surface',
    width:2.2,depth:2.2,scale:1,variant:0,ownerId:'teal',radius:Math.hypot(2.2,2.2)/2};
  const spawn={x:-21,z:-8,heading:0};
  const guaranteedTrees=[[-36,-22],[-34,-18],[-37,-14],[-35,19],[-32,24],[-28,28],
    [32,-23],[35,-19],[37,-14],[34,20],[30,27],[24,30]].map(([x,z],index)=>({
    id:`range:tree:${index+1}`,kind:'tree',x,y:0,z,rotation:index*2.399963229728653,
    scale:.7+(index%3)*.12,variant:index%3===0?'pine':'birch',radius:.9,biome:'plains',
  }));
  const units=[
    {id:'range-tank',ownerId:'teal',kind:'tank',x:-7,z:-8,heading:0},
    {id:'range-artillery',ownerId:'teal',kind:'artillery',x:7,z:-8,heading:0},
    {id:'range-helicopter',ownerId:'teal',kind:'helicopter',x:21,z:-8,heading:0},
    {id:'target-soldier',ownerId:'coral',kind:'soldier',x:-21,z:0,heading:Math.PI,target:true},
    {id:'target-tank',ownerId:'coral',kind:'tank',x:-7,z:3,heading:Math.PI,target:true},
    {id:'target-artillery',ownerId:'coral',kind:'artillery',x:7,z:13,heading:Math.PI,target:true},
    {id:'target-helicopter',ownerId:'coral',kind:'helicopter',x:21,z:3,heading:Math.PI,target:true},
  ];
  const local={id:'teal',name:'Verdant',teamId:'teal',role:'hybrid',spawn,starterHouse,biome:'plains',guaranteedTrees};
  return {
    name:'The Firing Range',seed,bounds:{width:96,depth:88},outline:structuredClone(FRAME),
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
      description:'A small coastal meadow with four clear firing lanes and repeatable targets.'},
  };
}
