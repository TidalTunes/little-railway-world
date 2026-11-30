import {walkingPlacementShapes,walkingContact} from './walking-collision.js';
import {surfaceDistance,surfaceOffset,surfaceDisplacement} from './world-surface.js';
import {createMilitarySpatial} from './military-spatial.js';
import {isHarvestableWood} from './harvestable-wood.js';

const finitePoint=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.z);
class Heap{
  constructor(){this.values=[];}
  push(value){const a=this.values;a.push(value);let i=a.length-1;while(i){const p=(i-1)>>1;if(a[p].score<=value.score)break;a[i]=a[p];i=p;}a[i]=value;}
  pop(){const a=this.values,first=a[0],last=a.pop();if(a.length){let i=0;while(i*2+1<a.length){let c=i*2+1;if(c+1<a.length&&a[c+1].score<a[c].score)c++;if(a[c].score>=last.score)break;a[i]=a[c];i=c;}a[i]=last;}return first;}
  get length(){return this.values.length;}
}

/** Ground movement shares the traveller's simple asset bodies, never render
 * triangles. Searches are local, bounded, and only occur when an order changes. */
export function createMilitaryNavigation(world,{surfaceAt,getPlacements=()=>[],railCollisions=null}={}){
  const distance=(a,b)=>surfaceDistance(world,a,b),offset=(p,dx,dz)=>surfaceOffset(world,p.x,p.z,dx,dz);
  let placements=null,index=createMilitarySpatial(world),tankIndex=createMilitarySpatial(world),revision=0,railRevision=-1;
  function valid(point){if(!finitePoint(point))return false;const p=world.surface?.projection;return p?.type!=='equirectangular'||Math.abs(p.centralLatitude*Math.PI/180-point.z/p.radius)<=Math.PI/2+1e-9;}
  const contact={},terrainCache=new Map(),failedPaths=new Map(),stats={searches:0,visited:0,colliderRebuilds:0,terrainSamples:0,cacheHits:0,partialPaths:0};
  function refresh(){
    railCollisions?.refresh();if(railRevision!==railCollisions?.revision){railRevision=railCollisions?.revision;failedPaths.clear();revision++;}
    const values=getPlacements()??[];if(values===placements)return;placements=values;index=createMilitarySpatial(world);tankIndex=createMilitarySpatial(world);revision++;failedPaths.clear();stats.colliderRebuilds++;
    for(const item of values)for(const body of walkingPlacementShapes(world,item)){
      if(body.cameraOnly||body.support)continue;
      const radius=(body.radius??Math.hypot(body.width,body.depth)/2)+Math.hypot(body.x,body.z);
      if(!Number.isFinite(radius))continue;
      index.insert(body,item,radius);if(!isHarvestableWood(item))tankIndex.insert(body,item,radius);
    }
  }
  // Terrain is immutable during a session. A shared one-unit lattice keeps
  // repeated long orders from resampling coast/biome polygons thousands of
  // times. Bilinear heights preserve smooth movement; a cell touching water
  // stays blocked, conservatively keeping ground units away from shore edges.
  function sample(ix,iz){const projection=world.surface?.projection;if(projection?.type==='equirectangular'){const half=Math.PI*projection.radius;ix=((ix+half)%(half*2)+half*2)%(half*2)-half;const center=projection.centralLatitude*Math.PI/180*projection.radius;iz=Math.max(center-half/2,Math.min(center+half/2,iz));}const key=`${ix}:${iz}`;let value=terrainCache.get(key);if(!value){value=surfaceAt(ix,iz);stats.terrainSamples++;if(terrainCache.size>=65536)terrainCache.delete(terrainCache.keys().next().value);terrainCache.set(key,value);}return value;}
  function terrain(x,z,previousHeight){const ix=Math.floor(x),iz=Math.floor(z),tx=x-ix,tz=z-iz,a=sample(ix,iz),b=sample(ix+1,iz),c=sample(ix,iz+1),d=sample(ix+1,iz+1),corners=[a,b,c,d];
    const dry=corners.every(p=>p&&['ground','mountain'].includes(p.type)),outside=corners.some(p=>!p||p.type==='outside');
    const ground={type:outside?'outside':dry?'ground':'water',height:(a?.height??0)*(1-tx)*(1-tz)+(b?.height??0)*tx*(1-tz)+(c?.height??0)*(1-tx)*tz+(d?.height??0)*tx*tz};return railCollisions?.groundAt({x,z},ground,previousHeight)??ground;}

  function clear(point,radius,air=false,crushTrees=false,ignoreTrains=false){
    if(!valid(point))return false;const ground=terrain(point.x,point.z,point.y);
    if(!ground||!Number.isFinite(ground.height)||ground.type==='outside')return false;
    if(air)return true;
    if(!['ground','mountain'].includes(ground.type))return false;
    // The footprint must fit on dry land, not just its centre.
    for(const [dx,dz]of [[radius,0],[-radius,0],[0,radius],[0,-radius]]){
      const p=offset(point,dx,dz),edge=terrain(p.x,p.z,ground.height);
      const ledge=Math.max(radius*.7+.09,(ground.rail||edge?.rail)? .32:0);
      if(!edge||!['ground','mountain'].includes(edge.type)||Math.abs(edge.height-ground.height)>ledge)return false;
    }
    return !walkingContact(world,(crushTrees?tankIndex:index).query(point,radius),point,ground.height+.01,radius,.65,contact)
      &&(ignoreTrains||!railCollisions?.contact(point,ground.height+.01,radius,.8,contact));
  }
  function segment(a,b,radius,air=false,crushTrees=false,ignoreTrains=false){
    const length=distance(a,b),steps=Math.max(1,Math.ceil(length/.65)),delta=surfaceDisplacement(world,a,b);let ground=terrain(a.x,a.z,a.y),height=ground?.height;
    for(let i=1;i<=steps;i++){
      const t=i/steps,p=offset(a,delta.x*t,delta.z*t);p.y=height;if(!clear(p,radius,air,crushTrees,ignoreTrains))return false;
      const next=terrain(p.x,p.z,height),stepLimit=Math.max(length/steps*.7+.03,(ground.rail||next.rail)? .32:0);
      if(!air&&Math.abs(next.height-height)>stepLimit)return false;height=next.height;ground=next;
    }
    return true;
  }
  function nearest(point,radius,air=false,maxRadius=6,crushTrees=false,ignoreTrains=false){
    if(!valid(point))return null;
    if(clear(point,radius,air,crushTrees,ignoreTrains))return{x:point.x,z:point.z};
    for(let ring=.8;ring<=maxRadius;ring+=.8)for(let n=0;n<16;n++){
      const angle=n*Math.PI/8+ring,p=offset(point,Math.cos(angle)*ring,Math.sin(angle)*ring);if(clear(p,radius,air,crushTrees,ignoreTrains))return p;
    }
    return null;
  }
  function path(from,to,radius,air=false,{maxNodes=300,coarse=false,crushTrees=false}={}){
    stats.searches++;const failureKey=`${Math.round(from.x/2)}:${Math.round(from.z/2)}:${Math.round(to.x/3)}:${Math.round(to.z/3)}:${radius}:${air}:${maxNodes}:${coarse}:${crushTrees}`;
    if(failedPaths.has(failureKey)){stats.cacheHits++;return null;}
    const fail=()=>{if(failedPaths.size>=512)failedPaths.delete(failedPaths.keys().next().value);failedPaths.set(failureKey,true);return null;};
    // Dynamic trains yield at execution time and never poison static path caches.
    const end=nearest(to,radius,air,6,crushTrees,true);if(!end)return fail();
    if(air&&world.surface||segment(from,end,radius,air,crushTrees,true))return[end];
    const step=coarse?4.5:Math.max(1.1,radius*2,Math.min(3,distance(from,end)/85)),pad=coarse?110:Math.max(12,Math.min(60,distance(from,end)*.5)),delta=surfaceDisplacement(world,from,end),minX=Math.min(0,delta.x)-pad,maxX=Math.max(0,delta.x)+pad,minZ=Math.min(0,delta.z)-pad,maxZ=Math.max(0,delta.z)+pad;
    const queue=new Heap(),nodes=new Map(),cache=new Map(),key=(x,z)=>`${x}:${z}`;
    const initial={x:from.x,y:terrain(from.x,from.z,from.y).height,z:from.z,ix:0,iz:0,cost:0,score:distance(from,end),parent:null};queue.push(initial);nodes.set('0:0',initial);let found=null,closest=initial,visited=0;
    while(queue.length&&visited++<maxNodes){
      const current=queue.pop();if(current.closed)continue;current.closed=true;if(distance(current,end)<distance(closest,end))closest=current;
      if(distance(current,end)<step*1.5&&segment(current,end,radius,air,crushTrees,true)){found=current;break;}
      for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++){
        if(!dx&&!dz)continue;const ix=current.ix+dx,iz=current.iz+dz,id=key(ix,iz),{x,z}=offset(from,ix*step,iz*step);
        if(ix*step<minX||ix*step>maxX||iz*step<minZ||iz*step>maxZ)continue;const old=nodes.get(id);if(old?.closed)continue;
        const heightKey=`${id}:${Math.round(current.y*4)}`;
        if(!cache.has(heightKey))cache.set(heightKey,clear({x,y:current.y,z},radius,air,crushTrees,true));if(!cache.get(heightKey))continue;
        const cost=current.cost+Math.hypot(dx,dz)*step;if(old&&old.cost<=cost)continue;
        if(!segment(current,{x,z},radius,air,crushTrees,true))continue;
        const node={x,y:terrain(x,z,current.y).height,z,ix,iz,cost,score:cost+distance({x,z},end)*1.25,parent:current};nodes.set(id,node);queue.push(node);
      }
    }
    stats.visited+=visited;const complete=!!found;
    if(!found){if(distance(initial,end)-distance(closest,end)<Math.max(3,step*2))return fail();found=closest;stats.partialPaths++;}
    const raw=complete?[end]:[];for(let node=found;node!==initial;node=node.parent)raw.push({x:node.x,y:node.y,z:node.z});raw.reverse();
    const result=[];let previous=from;
    for(let i=0;i<raw.length;){let next=raw.length-1;while(next>i&&!segment(previous,raw[next],radius,air,crushTrees,true))next--;result.push({x:raw[next].x,z:raw[next].z});previous=raw[next];i=next+1;}
    result.complete=complete;return result;
  }
  refresh();return{refresh,clear,segment,nearest,path,terrain,get revision(){return revision;},get stats(){return{...stats,terrainCacheSize:terrainCache.size,failedCacheSize:failedPaths.size};},dispose(){placements=null;index.cells.clear();tankIndex.cells.clear();terrainCache.clear();failedPaths.clear();}};
}
