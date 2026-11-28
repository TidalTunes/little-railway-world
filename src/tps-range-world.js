import {createIslandGeography} from './island-world.js';
import {DEFAULT_PLAYERS} from './development.js';
import {compileMountainRange} from './mountain-ranges.js';

const FRAME=[[-90,-100],[90,-100],[90,100],[-90,100]];
const COAST=[[-84,-73],[-76,-93],[-28,-95],[24,-92],[76,-93],[84,-70],
  [81,-39],[73,-19],[79,-4],[84,16],[70,28],[68,40],[82,51],
  [76,86],[38,93],[-22,92],[-76,87],[-84,56],[-78,27],[-84,5]];
const LAKE=[[31,39],[37,31],[49,31],[58,40],[58,49],[48,56],[37,54],[29,47]];
const ARMY_ROWS=[
  Array(8).fill('soldier'),Array(8).fill('soldier'),Array(8).fill('soldier'),
  ['soldier','soldier','soldier','soldier','tank','tank','tank','tank'],
  ['tank','tank','tank','tank','artillery','artillery','artillery','artillery'],
  ['artillery','artillery','helicopter','helicopter','helicopter','helicopter','soldier','soldier'],
];

function battleArmy(ownerId,side){
  const first=new Set();
  return ARMY_ROWS.flatMap((row,r)=>row.map((kind,c)=>{
    const preferred=ownerId==='teal'&&kind!=='soldier'&&!first.has(kind);first.add(kind);
    const x=-42+c*12,z=side*(64+r*4);
    return{id:preferred?`range-${kind}`:`battle-${ownerId}-${r}-${c}`,ownerId,kind,x,z,
      heading:side<0?0:Math.PI,target:ownerId==='coral',goal:{x:x*.72,z:-side*66}};
  }));
}

function rangeTerrain(){return[
  compileMountainRange({id:'range-western-hills',seed:'range-western-hills',
    polygon:[[-80,-17],[-74,-24],[-66,-21],[-61,-9],[-63,5],[-67,17],[-76,21],[-80,12]],
    ridges:[{width:7,points:[[-72,-13,4],[-70,2,6],[-73,12,3]]}],
    cellSize:2.4,edgeWidth:5,snowLine:false}),
  compileMountainRange({id:'range-northern-ridge',seed:'range-northern-ridge',
    polygon:[[-79,49],[-73,40],[-61,40],[-51,50],[-49,65],[-55,78],[-70,82],[-78,71]],
    ridges:[{width:10,points:[[-69,51,7],[-64,60,12],[-64,72,7]]}],
    cellSize:3,edgeWidth:7,snowLine:false}),
];}

// Clumps give drivers something deliberate to explore and flatten; authored
// positions keep rear-line deployments repeatable for every seed.
function rangeTrees(){
  const clumps=[
    {x:-74,z:-55,variant:'birch',points:[[-3,-7],[1,-2],[-2,4],[4,7]]},
    {x:-57,z:7,variant:'pine',points:[[-3,-5],[2,-3],[-1,2],[4,6],[-4,10]]},
    {x:-69,z:28,variant:'birch',points:[[-5,-4],[1,-2],[-2,5],[4,9]]},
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

/** A compact repeatable battle. Bounded armies replenish at their rear lines
 * while every form shares the ordinary terrain, weapons and collision. */
export function createTpsRangeWorld({seed='tps-range-v1'}={}){
  const players=['teal','coral'].map(id=>{
    const source=DEFAULT_PLAYERS.find(player=>player.id===id);
    return {...structuredClone(source),teamId:id,name:id==='teal'?'Verdant':'Ember'};
  });
  const starterHouse={id:'home-1',kind:'house',x:-64,y:0,z:-84,rotation:0,rotationSpace:'surface',
    width:2.2,depth:2.2,scale:1,variant:0,ownerId:'teal',radius:Math.hypot(2.2,2.2)/2};
  const spawn={x:-54,z:-78,heading:0};
  const mountains=rangeTerrain(),guaranteedTrees=rangeTrees();
  const units=[...battleArmy('teal',-1),...battleArmy('coral',1)];
  const local={id:'teal',name:'Verdant',teamId:'teal',role:'hybrid',spawn,starterHouse,biome:'plains',guaranteedTrees};
  return {
    name:'The Battle Range',seed,bounds:{width:180,depth:200},outline:structuredClone(FRAME),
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
      {id:'range-ridge-woods',type:'forest',x:-64,z:60},
      {id:'range-lake-woods',type:'forest',x:53,z:70},
      {id:'range-coastal-dunes',type:'desert',x:81,z:3},
    ],geography:createIslandGeography({coasts:[COAST],lakeCoasts:[LAKE],frame:FRAME,shoreWidth:1.15})},
    gameplay:{version:3,economy:'loops',ownerId:'teal',starterHouse,spawn,guaranteedTrees,
      reservations:[{id:'range:home',x:starterHouse.x,z:starterHouse.z,radius:starterHouse.radius+.65},
        {id:'range:spawn',x:spawn.x,z:spawn.z,radius:1.05},
        ...guaranteedTrees.map(tree=>({id:tree.id,x:tree.x,z:tree.z,radius:tree.radius+.22}))],
      farmVillageCount:0,playerBots:[],playerBotCount:0,
      military:{enabled:true,startResources:40,startFood:12,startGold:50},startSeconds:390,
      training:{units,respawnSeconds:4,battle:true,playerGoal:{x:-38,z:66}},
      match:{version:1,localPlayerId:'teal',teams:[{id:'teal',name:'Verdant',color:{...players[0].color},center:{x:-21,z:-16},playerIds:['teal']}],players:[local]}},
    geography:{name:'The Battle Range',kind:'tps-range',version:3,
      description:'A moonlit island battlefield with wooded hills, a western ridge, a lake-fed brook, coastal dunes and two replenishing armies.'},
  };
}
