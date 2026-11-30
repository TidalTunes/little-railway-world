import {sampleAlignmentInto} from './alignments.js';

const EPS=1e-6,JOIN_EPS=1e-4,DOT=.9999,TOUR_CITY_LIMIT=12;
const pose=()=>({x:0,y:0,z:0,angle:0,tangent:{x:0,y:0,z:1}});
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const close=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z)<=JOIN_EPS;
const aligned=(a,b)=>a.tangent.x*b.tangent.x+a.tangent.z*b.tangent.z>=DOT;
class RouteHeap{
  constructor(){this.values=[];}
  push(value){const a=this.values;a.push(value);let i=a.length-1;while(i){const parent=(i-1)>>1;if(a[parent].cost<=value.cost)break;a[i]=a[parent];i=parent;}a[i]=value;}
  pop(){const a=this.values,first=a[0],last=a.pop();if(a.length){let i=0;while(i*2+1<a.length){let child=i*2+1;if(child+1<a.length&&a[child+1].cost<a[child].cost)child++;if(a[child].cost>=last.cost)break;a[i]=a[child];i=child;}a[i]=last;}return first;}
  get length(){return this.values.length;}
}

/** Directed physical pieces, not city-label shortcuts. A crossing is not a
 * junction, a near miss is not a join, and a station never reverses a train. */
export function createDirectedRailNetwork(snapshot={}){
  const revision=snapshot.revision??0,records=new Map(),nodes=[],arcs=[],joins=[],cityStations=new Map(),cache=new Map(),contextsByCity=new Map(),throughCache=new Map(),optimized=new Map(),continuations=new Map();
  const stations=new Map((snapshot.stations??[]).map(station=>[station.id,station]));
  for(const line of snapshot.lines??[])if(!line.previewOnly&&line.alignment?.length>EPS){
    records.set(line.id,{line,length:line.alignment.length,cuts:[0,line.alignment.length],nodes:[]});
  }
  function addCut(record,distance){
    if(!record||!Number.isFinite(distance)||distance< -EPS||distance>record.length+EPS)return null;
    const value=clamp(distance,0,record.length);record.cuts.push(value);return value;
  }
  for(const station of stations.values())addCut(records.get(station.lineId),station.distance);
  function connect(a,sa,b,sb){
    if(!a||!b||a===b||!Number.isFinite(sa)||!Number.isFinite(sb)||sa< -EPS||sb< -EPS||sa>a.length+EPS||sb>b.length+EPS)return;
    const pa=sampleAlignmentInto(a.line.alignment,sa,pose()),pb=sampleAlignmentInto(b.line.alignment,sb,pose());
    if(!close(pa,pb)||!aligned(pa,pb))return;
    joins.push([a,addCut(a,sa),b,addCut(b,sb)]);
  }
  const connected=new Set();
  for(const connection of snapshot.connections??[]){
    const branch=records.get(connection.lineId??connection.branchLineId??connection.id?.replace(/^connection:/,'rail-link:'))??records.get(`rail-link:${connection.key}`);
    if(!branch)continue;connected.add(branch.line.id);
    for(const [side,distance] of [['from',0],['to',branch.length]]){
      const junction=connection[`${side}Junction`];
      if(junction)connect(branch,distance,records.get(junction.lineId),junction.distance);
      else{const spine=records.get(stations.get(connection[`${side}StationId`])?.lineId);connect(branch,distance,spine,side==='from'?spine?.length:0);}
    }
  }
  // Support authored/hydrated station joins, with the same forward port rule.
  for(const record of records.values())if(!connected.has(record.line.id))for(const id of record.line.stationIds??[]){
    const spine=records.get(stations.get(id)?.lineId);connect(record,0,spine,spine?.length);connect(record,record.length,spine,0);
  }
  for(const record of records.values()){
    record.cuts.sort((a,b)=>a-b);record.cuts=record.cuts.filter((v,i,all)=>i===0||v-all[i-1]>EPS);
    for(const distance of record.cuts){const id=nodes.length;record.nodes.push(id);nodes.push({id,parent:id,outgoing:[],stations:[]});}
  }
  const nodeAt=(record,distance)=>record.nodes[record.cuts.findIndex(value=>Math.abs(value-distance)<EPS*2)];
  function root(id){let at=id;while(nodes[at].parent!==at)at=nodes[at].parent;while(nodes[id].parent!==id){const next=nodes[id].parent;nodes[id].parent=at;id=next;}return at;}
  for(const [a,sa,b,sb] of joins)nodes[root(nodeAt(a,sa))].parent=root(nodeAt(b,sb));
  for(const station of stations.values()){
    const record=records.get(station.lineId);if(!record||!Number.isFinite(station.distance)||station.distance<0||station.distance>record.length)continue;
    const node=root(nodeAt(record,station.distance));nodes[node].stations.push(station);
    if(!cityStations.has(station.cityId))cityStations.set(station.cityId,[]);cityStations.get(station.cityId).push({node,station});
  }
  for(const record of records.values())for(let i=1;i<record.cuts.length;i++){
    const start=record.cuts[i-1],end=record.cuts[i],a=sampleAlignmentInto(record.line.alignment,start,pose()),b=sampleAlignmentInto(record.line.alignment,end,pose());
    const arc={id:arcs.length,lineId:record.line.id,start,end,length:end-start,direction:1,from:root(record.nodes[i-1]),to:root(record.nodes[i]),sx:a.tangent.x,sz:a.tangent.z,ex:b.tangent.x,ez:b.tangent.z};
    arcs.push(arc);nodes[arc.from].outgoing.push(arc.id);
  }
  for(const node of nodes)node.outgoing.sort((a,b)=>arcs[a].lineId.localeCompare(arcs[b].lineId)||arcs[a].start-arcs[b].start);
  // Search legal incoming-arc states, not just city labels. This preserves
  // tangency at every join, including a shared junction visited more than once.
  const forward=arcs.map(()=>[]),reverse=arcs.map(()=>[]),arrivals=new Map();
  for(const arc of arcs){
    for(const nextId of nodes[arc.to].outgoing){const next=arcs[nextId];if(arc.ex*next.sx+arc.ez*next.sz>=DOT){forward[arc.id].push(nextId);reverse[nextId].push(arc.id);}}
    for(const station of nodes[arc.to].stations){if(!arrivals.has(station.cityId))arrivals.set(station.cityId,[]);arrivals.get(station.cityId).push(arc.id);}
  }
  function search(seeds,backward=false){
    const distance=new Float64Array(arcs.length).fill(Infinity),link=new Int32Array(arcs.length).fill(-1),heap=new RouteHeap();
    for(const [id,cost]of seeds)if(cost<distance[id]){distance[id]=cost;heap.push({id,cost});}
    while(heap.length){
      const current=heap.pop();if(current.cost!==distance[current.id])continue;
      for(const id of (backward?reverse:forward)[current.id]){
        const cost=current.cost+arcs[backward?current.id:id].length;
        if(cost+EPS>=distance[id])continue;distance[id]=cost;link[id]=current.id;heap.push({id,cost});
      }
    }
    return{distance,link};
  }
  function prefix(search,id){const result=[];for(let count=0;id>=0&&count<=arcs.length;count++,id=search.link[id])result.push(arcs[id]);return result.reverse();}
  function suffix(search,id){const result=[];for(let count=0;(id=search.link[id])>=0&&count<=arcs.length;count++)result.push(arcs[id]);return result;}
  function makeLoop(cityId,complete){
    if(!complete.length)return null;
    const signature=complete.map(piece=>`${piece.lineId}:${piece.start.toFixed(5)}:${piece.end.toFixed(5)}`).join('|');
    let length=0;const segments=[],stops=[],cityIds=[],stationIds=[];
    for(const arc of complete){
      // Subsequent passes are transit, not another delivery or another car.
      for(const station of nodes[arc.from].stations)if(!cityIds.includes(station.cityId)){stops.push({cityId:station.cityId,stationId:station.id,distance:length});stationIds.push(station.id);cityIds.push(station.cityId);}
      segments.push({lineId:arc.lineId,start:arc.start,end:arc.end,length:arc.length,offset:length,direction:1});length+=arc.length;
    }
    let hash=2166136261;for(const c of signature)hash=Math.imul(hash^c.charCodeAt(0),16777619)>>>0;
    return{id:`loop:${cityId}:${hash.toString(36)}`,revision,cityId,cityIds,stationIds,stops,length,segments,pieces:segments};
  }
  function loops(cityId){
    if(cache.has(cityId))return cache.get(cityId);
    const bestByDestination=new Map(),searches=[];
    for(const origin of cityStations.get(cityId)??[])for(const firstId of nodes[origin.node].outgoing){
      const first=arcs[firstId],closing=arcs.filter(arc=>arc.to===origin.node&&arc.ex*first.sx+arc.ez*first.sz>=DOT).map(arc=>[arc.id,0]);
      if(!closing.length)continue;
      const outward=search([[firstId,first.length]]),homeward=search(closing,true),context={firstId,outward,homeward,stationId:origin.station.id};searches.push(context);
      for(const [destination,ends]of arrivals){
        let best=-1,cost=Infinity;
        for(const id of ends){const value=outward.distance[id]+homeward.distance[id];if(value+EPS<cost){best=id;cost=value;}}
        if(best<0||cost>=(bestByDestination.get(destination)?.length??Infinity)-EPS)continue;
        const route=makeLoop(cityId,[...prefix(outward,best),...suffix(homeward,best)]);
        // One physical journey often serves many cities. Reuse that result
        // before reconstructing the identical full ring for every station.
        if(route)for(const visited of route.cityIds)if(route.length<(bestByDestination.get(visited)?.length??Infinity)-EPS)bestByDestination.set(visited,route);
      }
    }
    const itineraries=new Map();
    const add=route=>{
      if(route.cityIds.length<2)return;
      const key=[...route.cityIds].sort().join('|'),previous=itineraries.get(key);
      if(!previous||route.length+EPS<previous.length||Math.abs(route.length-previous.length)<=EPS&&route.id<previous.id)itineraries.set(key,route);
    };
    const baseRoutes=[...new Set(bestByDestination.values())];
    for(const route of baseRoutes)add(route);
    // A bounded greedy tour combines destinations on the shared network,
    // including separate circles meeting at home. Distance is a preference,
    // never a reason to hide a legal combined service. Individual shortest
    // routes remain available alongside the tour.
    let richer=null;
    for(const context of baseRoutes.length>1?searches:[]){
      const {homeward,firstId}=context;let path=[arcs[firstId]],at=firstId;
      const visited=new Set([cityId]);for(const station of nodes[arcs[firstId].to].stations)visited.add(station.cityId);
      for(let step=0;step<TOUR_CITY_LIMIT-1&&visited.size<TOUR_CITY_LIMIT;step++){
        const outward=step===0?context.outward:search([[at,0]]);let choice=null;
        for(const [destination,ends]of arrivals){
          if(visited.has(destination)||!bestByDestination.has(destination))continue;
          for(const id of ends){
            const travel=outward.distance[id]-(step===0?arcs[firstId].length:0);
            if(!Number.isFinite(travel+homeward.distance[id]))continue;
            const extra=prefix(outward,id).slice(1),reached=new Set(visited);
            for(const arc of extra)for(const station of nodes[arc.to].stations)reached.add(station.cityId);
            if(reached.size>TOUR_CITY_LIMIT)continue;
            const gain=reached.size-visited.size;if(!gain)continue;
            const score=(travel+homeward.distance[id]-homeward.distance[at])/gain;
            if(!choice||score+EPS<choice.score||Math.abs(score-choice.score)<=EPS&&destination<choice.destination)choice={id,extra,reached,score,destination};
          }
        }
        if(!choice)break;
        path.push(...choice.extra);at=choice.id;for(const id of choice.reached)visited.add(id);
      }
      if(visited.size<3||!Number.isFinite(homeward.distance[at]))continue;
      const route=makeLoop(cityId,[...path,...suffix(homeward,at)]);
      if(route.cityIds.length<=TOUR_CITY_LIMIT&&(!richer||route.cityIds.length>richer.cityIds.length||route.cityIds.length===richer.cityIds.length&&route.length<richer.length))richer=route;
    }
    if(richer)add(richer);
    const found=[...itineraries.values()].sort((a,b)=>a.length-b.length||a.id.localeCompare(b.id));contextsByCity.set(cityId,searches);cache.set(cityId,found);return found;
  }
  function rememberThrough(key,route){
    if(throughCache.size>=256)throughCache.delete(throughCache.keys().next().value);
    throughCache.set(key,route);return route;
  }
  function continuation(id){
    if(continuations.has(id))return continuations.get(id);
    const result=search([[id,0]]);
    if(continuations.size>=128)continuations.delete(continuations.keys().next().value);
    continuations.set(id,result);return result;
  }
  /** A service is a fixed set of stations, independent of the rails used to
   * reach them. Exact subset routing chooses the visit order through twelve
   * destinations; larger services use a bounded nearest-neighbour search.
   * Mandatory dwell time is constant for this set, so minimum distance also
   * minimizes travel time at the railway's common speed. */
  function optimizeRoute(cityId,cityIds,{stationId=null}={}){
    const destinations=[...new Set(cityIds??[])].filter(id=>id!==cityId).sort();
    if(!destinations.length)return null;
    const key=JSON.stringify([cityId,stationId,destinations]);
    if(optimized.has(key))return optimized.get(key);
    const listed=loops(cityId),targets=[];
    for(let bit=0;bit<destinations.length;bit++){
      const ends=arrivals.get(destinations[bit]);if(!ends?.length){optimized.set(key,null);return null;}
      for(const arcId of ends)targets.push({arcId,bit});
    }
    let best=null,bestLength=Infinity;
    for(const context of contextsByCity.get(cityId)??[]){
      if(stationId&&context.stationId!==stationId)continue;
      const {outward,homeward}=context;
      const states=targets.filter(target=>Number.isFinite(outward.distance[target.arcId]+homeward.distance[target.arcId]));
      if(new Set(states.map(target=>target.bit)).size!==destinations.length)continue;
      const paths=states.map(target=>continuation(target.arcId));let order=null,length=Infinity;
      if(destinations.length<=12&&states.length<=64){
        const width=states.length,count=1<<destinations.length,full=count-1,values=new Float64Array(count*width).fill(Infinity),parents=new Int32Array(count*width).fill(-1);
        for(let i=0;i<width;i++)values[(1<<states[i].bit)*width+i]=outward.distance[states[i].arcId];
        for(let mask=1;mask<count;mask++)for(let i=0;i<width;i++){
          const index=mask*width+i,cost=values[index];if(!Number.isFinite(cost))continue;
          for(let j=0;j<width;j++){
            const bit=1<<states[j].bit;if(mask&bit)continue;
            const next=(mask|bit)*width+j,value=cost+paths[i].distance[states[j].arcId];
            if(value+EPS<values[next]){values[next]=value;parents[next]=index;}
          }
        }
        let last=-1;
        for(let i=0;i<width;i++){const value=values[full*width+i]+homeward.distance[states[i].arcId];if(value+EPS<length){length=value;last=full*width+i;}}
        if(last>=0){order=[];for(let index=last;index>=0;index=parents[index])order.push(index%width);order.reverse();}
      }else{
        // Every destination is retained. Avoid exponential state growth for
        // large authored services, then improve the order with bounded swaps.
        order=[];const remaining=new Set(destinations.map((_,i)=>i));let at=-1,cost=0;
        while(remaining.size){
          let choice=-1,value=Infinity;
          for(let i=0;i<states.length;i++)if(remaining.has(states[i].bit)){
            const travel=at<0?outward.distance[states[i].arcId]:paths[at].distance[states[i].arcId];
            if(travel+EPS<value){choice=i;value=travel;}
          }
          if(choice<0){order=null;break;}
          order.push(choice);remaining.delete(states[choice].bit);cost+=value;at=choice;
        }
        if(order){
          length=cost+homeward.distance[states[at].arcId];
          const orderCost=sequence=>outward.distance[states[sequence[0]].arcId]+sequence.slice(1).reduce((sum,id,i)=>sum+paths[sequence[i]].distance[states[id].arcId],0)+homeward.distance[states[sequence.at(-1)].arcId];
          let attempts=0;
          for(let i=0;i<order.length-1&&attempts<256;i++)for(let j=i+1;j<order.length&&attempts<256;j++,attempts++){
            const trial=[...order];[trial[i],trial[j]]=[trial[j],trial[i]];
            const value=orderCost(trial);if(value+EPS<length){order=trial;length=value;}
          }
        }
      }
      if(!order||!Number.isFinite(length)||length>=bestLength-EPS)continue;
      const complete=prefix(outward,states[order[0]].arcId);
      for(let i=1;i<order.length;i++)complete.push(...prefix(paths[order[i-1]],states[order[i]].arcId).slice(1));
      complete.push(...suffix(homeward,states[order.at(-1)].arcId));
      const route=makeLoop(cityId,complete),wanted=new Set([cityId,...destinations]);
      route.stops=route.stops.filter(stop=>wanted.has(stop.cityId));route.cityIds=route.stops.map(stop=>stop.cityId);route.stationIds=route.stops.map(stop=>stop.stationId);
      if(route.cityIds.length!==wanted.size)continue;
      best=route;bestLength=route.length;
    }
    if(best){
      // Identical geometry can serve different station sets. Keep distinct
      // service identities while sharing the immutable railway pieces.
      const same=listed.find(route=>route.id===best.id&&route.cityIds.length===best.cityIds.length&&route.cityIds.every(id=>best.cityIds.includes(id)));
      if(same)best=same;
      else{
        best={...best,id:`${best.id}:service:${destinations.map(id=>encodeURIComponent(id)).join(',')}`};
        if(!listed.some(route=>route.id===best.id))listed.push(best);
      }
    }
    if(optimized.size>=256)optimized.delete(optimized.keys().next().value);
    optimized.set(key,best);return best;
  }
  function routeThrough(cityId,anchor){
    if(!anchor?.lineId||!Number.isFinite(anchor.distance))return null;
    const candidates=arcs.filter(arc=>arc.lineId===anchor.lineId&&anchor.distance>=arc.start-EPS&&anchor.distance<=arc.end+EPS);
    if(!candidates.length)return null;
    const key=`${cityId}:${candidates.map(arc=>arc.id).join(',')}`;
    if(throughCache.has(key))return throughCache.get(key);
    const listed=loops(cityId),covered=listed.find(route=>route.segments.some(piece=>piece.lineId===anchor.lineId&&anchor.distance>=piece.start-EPS&&anchor.distance<=piece.end+EPS));
    if(covered)return rememberThrough(key,covered);
    let best=null;
    for(const {outward,homeward}of contextsByCity.get(cityId)??[])for(const arc of candidates){
      const length=outward.distance[arc.id]+homeward.distance[arc.id];
      if(!Number.isFinite(length)||length>=(best?.length??Infinity)-EPS)continue;
      const route=makeLoop(cityId,[...prefix(outward,arc.id),...suffix(homeward,arc.id)]);
      if(route.cityIds.length>=2)best=route;
    }
    // Explicitly selected physical alternatives become purchasable through
    // the ordinary loop registry; bots need not enumerate them in advance.
    if(best&&!listed.some(route=>route.id===best.id)){listed.push(best);listed.sort((a,b)=>a.length-b.length||a.id.localeCompare(b.id));}
    return rememberThrough(key,best);
  }
  function sample(loop,distance,out=pose()){
    if(!loop?.segments?.length||!Number.isFinite(distance)||!(loop.length>0))return null;
    const s=((distance%loop.length)+loop.length)%loop.length,segments=loop.segments;let lo=0,hi=segments.length-1;
    while(lo<hi){const mid=(lo+hi)>>1;if(s>=segments[mid].offset+segments[mid].length)lo=mid+1;else hi=mid;}
    const piece=segments[lo],record=records.get(piece.lineId);if(!record)return null;
    const along=piece.start+clamp(s-piece.offset,0,piece.length);sampleAlignmentInto(record.line.alignment,along,out);
    out.distance=s;out.lineDistance=along;out.lineId=piece.lineId;out.angle=Math.atan2(out.tangent.x,out.tangent.z);out.heading=Math.atan2(out.tangent.z,out.tangent.x);return out;
  }
  return {revision,loops,sample,routeThrough,optimizeRoute,reachableCities:cityId=>[...new Set(loops(cityId).flatMap(loop=>loop.cityIds))]};
}
