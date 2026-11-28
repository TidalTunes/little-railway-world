import {createIslandGeography} from './island-world.js';
import {DEFAULT_PLAYERS} from './development.js';
import {compileMountainRange} from './mountain-ranges.js';

const FRAME=[[-90,-100],[90,-100],[90,100],[-90,100]];
const COAST=[[-84,-73],[-76,-93],[-28,-95],[24,-92],[76,-93],[84,-70],
  [81,-39],[73,-19],[79,-4],[84,16],[70,28],[68,40],[82,51],
  [76,86],[38,93],[-22,92],[-76,87],[-84,56],[-78,27],[-84,5]];
const LAKE=[[31,39],[37,31],[49,31],[58,40],[58,49],[48,56],[37,54],[29,47]];
const LANES=[{kind:'soldier',x:-54,distances:[25,45]},{kind:'tank',x:-18,distances:[25,85]},
  {kind:'artillery',x:18,distances:[22,44]},{kind:'helicopter',x:54,distances:[30,60]}];

function rangeTerrain(){return[
  compileMountainRange({id:'range-western-hills',seed:'range-western-hills',
    polygon:[[-80,-17],[-74,-24],[-66,-21],[-61,-9],[-63,5],[-67,17],[-76,21],[-80,12]],
    ridges:[{width:7,points:[[-72,-13,4],[-70,2,6],[-73,12,3]]}],
    cellSize:2.4,edgeWidth:5,snowLine:false}),
  compileMountainRange({id:'range-northern-ridge',seed:'range-northern-ridge',
    polygon:[[-58,63],[-52,45],[-36,37],[-17,43],[-2,40],[14,49],[18,65],[5,78],[-17,83],[-40,79]],
    ridges:[{width:15,points:[[-43,59,8],[-27,57,12],[-11,63,9],[5,58,6]]},
      {width:10,points:[[-28,57,10],[-26,73,5]]}],
    cellSize:3,edgeWidth:9,snowLine:false}),
];}

// Clumps give drivers something deliberate to explore and flatten; authored
// positions keep the four opening shots repeatable for every seed.
function rangeTrees(){
  const clumps=[
    {x:-74,z:-55,variant:'birch',points:[[-3,-7],[1,-2],[-2,4],[4,7]]},
    {x:-57,z:7,variant:'pine',points:[[-3,-5],[2,-3],[-1,2],[4,6],[-4,10]]},
    {x:-69,z:33,variant:'birch',points:[[-5,-4],[1,-2],[-2,5],[4,9]]},
    {x:-49,z:23,variant:'pine',points:[[-4,-5],[1,-3],[5,1],[-2,4],[3,8]]},
    {x:23,z:75,variant:'pine',points:[[-4,-5],[2,-2],[-2,4],[3,8]]},
    {x:26,z:41,variant:'birch',points:[[-4,-5],[-1,0],[-5,4]]},
    {x:65,z:67,variant:'birch',points:[[-4,-5],[2,-2],[-1,4],[4,7]]},
    {x:74,z:-55,variant:'birch',points:[[-2,-6],[2,-1],[-3,5]]},
    {x:-27,z:-53,variant:'birch',points:[[-1,-4],[1,0],[-2,5]]},
    {x:-10,z:-45,variant:'pine',points:[[0,-5],[2,0],[-1,5]]},
  ];
  let index=0;
  return clumps.flatMap(clump=>clump.points.map(([dx,dz])=>{
    const x=clump.x+dx,z=clump.z+dz,i=index++;
    return{id:`range:tree:${i+1}`,kind:'tree',x,y:0,z,
      rotation:i*2.399963229728653,scale:.7+(i%4)*.1,variant:clump.variant,
      radius:.9,biome:'forest'};
  }));
}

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
  const mountains=rangeTerrain(),guaranteedTrees=rangeTrees();
  const units=[...LANES.slice(1).map(({kind,x})=>({id:`range-${kind}`,ownerId:'teal',kind,x,z:spawn.z,heading:0})),
    ...LANES.flatMap(({kind,x,distances})=>distances.map((distance,index)=>{
      // Separate sightlines: a near target never masks the long-range one.
      const offset=index===0?-3:4;
      return{id:`target-${kind}${index?'-far':''}`,ownerId:'coral',kind,x:x+offset,z:spawn.z+Math.sqrt(distance*distance-offset*offset),heading:Math.PI,target:true};
    })),
    ...[[-26,-43],[-10,-34]].map(([x,z],index)=>({id:`target-crush-${index+1}`,
      ownerId:'coral',kind:'soldier',x,z,heading:Math.PI,target:true}))];
  const local={id:'teal',name:'Verdant',teamId:'teal',role:'hybrid',spawn,starterHouse,biome:'plains',guaranteedTrees};
  return {
    name:'The Firing Range',seed,bounds:{width:180,depth:200},outline:structuredClone(FRAME),
    camera:{startInDetail:true},density:0,minTurnRadius:8,throatLength:4,
    players,cities:[],connections:[],traffic:{trainCount:0,circuits:[]},mountains,
    rivers:[{id:'range-lake-outlet',name:'Reed Brook',width:1.7,
      points:[[54,43],[60,44],[63,41],[66,36],[74,34],[87,36]]}],
    biomes:{sites:[
      {id:'range-start-meadow',type:'plains',x:0,z:-67},
      {id:'range-west-meadow',type:'plains',x:-48,z:-13},
      {id:'range-middle-meadow',type:'plains',x:0,z:10},
      {id:'range-east-meadow',type:'plains',x:48,z:-21},
      {id:'range-west-woods',type:'forest',x:-74,z:17},
      {id:'range-ridge-woods',type:'forest',x:-23,z:64},
      {id:'range-lake-woods',type:'forest',x:53,z:70},
      {id:'range-coastal-dunes',type:'desert',x:81,z:3},
    ],geography:createIslandGeography({coasts:[COAST],lakeCoasts:[LAKE],frame:FRAME,shoreWidth:1.15})},
    gameplay:{version:3,economy:'loops',ownerId:'teal',starterHouse,spawn,guaranteedTrees,
      reservations:[{id:'range:home',x:starterHouse.x,z:starterHouse.z,radius:starterHouse.radius+.65},
        {id:'range:spawn',x:spawn.x,z:spawn.z,radius:1.05},
        ...guaranteedTrees.map(tree=>({id:tree.id,x:tree.x,z:tree.z,radius:tree.radius+.22}))],
      farmVillageCount:0,playerBots:[],playerBotCount:0,
      military:{enabled:true,startResources:40,startFood:12,startGold:50},startSeconds:390,
      training:{units,respawnSeconds:3},
      match:{version:1,localPlayerId:'teal',teams:[{id:'teal',name:'Verdant',color:{...players[0].color},center:{x:-21,z:-16},playerIds:['teal']}],players:[local]}},
    geography:{name:'The Firing Range',kind:'tps-range',version:2,
      description:'A moonlit island range with wooded hills, a low northern ridge, a lake-fed brook, coastal dunes and four clear firing lanes.'},
  };
}
