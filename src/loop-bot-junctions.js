import {sampleAlignment} from './alignments.js';
import {surfaceDistance} from './world-surface.js';

/** Reuse the actual one-way approach instead of laying another bed over a
 * busy station throat. These are ordinary editor attachments: the railway
 * authority still checks direction, jurisdiction, geometry and payment. */
export function loopBotJunctionOptions(network,from,to,ownerId,world=null){
  const lines=new Map((network.lines??[]).map(line=>[line.id,line]));
  function approaches(city,other,outgoing){
    const candidates=[];
    for(const link of network.connections??[]){
      if((outgoing?link.from:link.to)!==city.id)continue;
      const line=lines.get(link.lineId??link.id?.replace(/^connection:/,'rail-link:'));
      if(!line?.alignment||line.length<24)continue;
      // The useful switch may be well beyond the station throat, especially
      // when the existing approach curves around a city before heading out.
      for(const reach of new Set([12,24,40,line.length*.25,line.length*.5,line.length*.75,line.length-12])){
        if(reach<10||reach>line.length-10)continue;
        const distance=outgoing?reach:line.length-reach,p=sampleAlignment(line.alignment,distance);
        candidates.push({attachment:{kind:'track',lineId:line.id,distance,direction:1,x:p.x,z:p.z},
          score:surfaceDistance(world,p,other)+reach*.15});
      }
    }
    candidates.sort((a,b)=>a.score-b.score||a.attachment.lineId.localeCompare(b.attachment.lineId)||a.attachment.distance-b.attachment.distance);
    // Two approaches and six useful switch sites at most. Large shared
    // networks cannot turn this small local search into a combinatorial one.
    const selected=[],seen=new Set();
    for(const candidate of candidates){
      if(!seen.has(candidate.attachment.lineId)&&seen.size>=2)continue;
      seen.add(candidate.attachment.lineId);selected.push(candidate);
      if(selected.length===6)break;
    }
    return selected;
  }
  const starts=approaches(from,to,true),ends=approaches(to,from,false),options=[];
  const add=(start,end)=>options.push({ownerId,attachments:{...(start&&{from:start.attachment}),...(end&&{to:end.attachment})}});
  // Both occupied throats need switches. Try that before spending decisions
  // on variants that still overlap the untouched end's existing approach.
  if(starts.length&&ends.length)for(let i=0;i<Math.max(starts.length,ends.length);i++)add(starts[i%starts.length],ends[i%ends.length]);
  for(const start of starts)add(start,null);
  for(const end of ends)add(null,end);
  for(const start of starts.slice(0,3))for(const end of ends.slice(0,3)){
    if(options.some(option=>option.attachments.from===start.attachment&&option.attachments.to===end.attachment))continue;
    add(start,end);
  }
  return options.slice(0,24);
}
