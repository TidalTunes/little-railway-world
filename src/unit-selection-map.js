import {militaryColors} from './military-palette.js';

const NS='http://www.w3.org/2000/svg',MIN_SPAN=60,MAX_SCALE=48;
const names={soldier:'Infantry',tank:'Tank',artillery:'Artillery',helicopter:'Helicopter'};
const finite=unit=>unit&&Number.isFinite(unit.x)&&Number.isFinite(unit.z)&&unit.id!==undefined;
const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
const axe='<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 2 30 28H2Z" fill="currentColor" opacity=".28"/><path d="m10 25 10-17" stroke="currentColor" stroke-width="3"/><path d="m18 8 7-1 2 7-7 2Z" fill="currentColor"/></svg>';
const fallback={soldier:'●',tank:'▰',artillery:'↗',helicopter:'✣'};

/** Projection helpers keep pointer anchoring and clustering independent of DOM. */
export function projectSelectionPoint(point,view,width,height){return{x:(point.x-view.x)*view.scale+width/2,y:(point.z-view.z)*view.scale+height/2};}
export function unprojectSelectionPoint(point,view,width,height){return{x:(point.x-width/2)/view.scale+view.x,z:(point.y-height/2)/view.scale+view.z};}
export function fitSelectionView(units,width,height,{minSpan=MIN_SPAN,padding=90,bounds={}}={}){
  const points=units.filter(finite),xs=points.map(p=>p.x),zs=points.map(p=>p.z);
  const minX=points.length?Math.min(...xs):-(bounds.width??240)/2,maxX=points.length?Math.max(...xs):(bounds.width??240)/2;
  const minZ=points.length?Math.min(...zs):-(bounds.depth??180)/2,maxZ=points.length?Math.max(...zs):(bounds.depth??180)/2;
  const safePadding=Math.min(padding,width*.22,height*.22);
  return{x:(minX+maxX)/2,z:(minZ+maxZ)/2,scale:Math.min(MAX_SCALE,Math.max(.01,Math.min((width-safePadding*2)/Math.max(minSpan,maxX-minX),(height-safePadding*2)/Math.max(minSpan,maxZ-minZ))))};
}
export function zoomSelectionView(view,point,factor,width,height,{minScale=.01,maxScale=MAX_SCALE}={}){
  const anchor=unprojectSelectionPoint(point,view,width,height),scale=clamp(view.scale*factor,minScale,maxScale);
  return{x:anchor.x-(point.x-width/2)/scale,z:anchor.z-(point.y-height/2)/scale,scale};
}
/** Stable greedy screen-space clusters. Spatial buckets avoid a quadratic pass. */
export function clusterSelectionUnits(units,view,width,height,distance=45){
  const cells=new Map(),groups=[];
  for(const unit of units.filter(finite).sort((a,b)=>String(a.id).localeCompare(String(b.id)))){
    const point=projectSelectionPoint(unit,view,width,height),cx=Math.floor(point.x/distance),cy=Math.floor(point.y/distance);
    let nearest=null,best=distance*distance;
    for(let x=cx-1;x<=cx+1;x++)for(let y=cy-1;y<=cy+1;y++)for(const group of cells.get(`${x}:${y}`)??[]){
      const d=(group.anchor.x-point.x)**2+(group.anchor.y-point.y)**2;if(d<best){best=d;nearest=group;}
    }
    if(nearest){nearest.units.push(unit);nearest.x+=(point.x-nearest.x)/nearest.units.length;nearest.y+=(point.y-nearest.y)/nearest.units.length;}
    else{const group={id:String(unit.id),anchor:point,x:point.x,y:point.y,units:[unit]},key=`${cx}:${cy}`;groups.push(group);if(!cells.has(key))cells.set(key,[]);cells.get(key).push(group);}
  }
  return groups;
}

function terrainPath(polygons){
  if(!Array.isArray(polygons))return'';
  const rings=[];
  function collect(value){if(!Array.isArray(value)||!value.length)return;if(Array.isArray(value[0])&&typeof value[0][0]==='number'){rings.push(value);return;}for(const item of value)collect(item);}
  collect(polygons);
  return rings.map(ring=>{
    const step=Math.max(1,Math.ceil(ring.length/220)),points=ring.filter((point,index)=>index%step===0&&point.every(Number.isFinite));
    return points.length<3?'':points.map(([x,z],index)=>`${index?'L':'M'}${x.toFixed(2)} ${z.toFixed(2)}`).join(' ')+'Z';
  }).join(' ');
}

/** An isolated, non-WebGL deployment map. The caller supplies eligible bodies;
 * no cities, railways or economic UI are copied into this view. */
export function createUnitSelectionMap({parent,world={},ownerId,onSelect,onClose}={}){
  const doc=parent.ownerDocument,root=doc.createElement('section');root.className='unit-selection-map';root.hidden=true;root.tabIndex=-1;
  root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');root.setAttribute('aria-label','Choose a unit');
  const viewport=doc.createElement('div');viewport.className='unit-selection-viewport';
  const terrain=doc.createElementNS(NS,'svg');terrain.classList.add('unit-selection-terrain');terrain.setAttribute('aria-hidden','true');
  const geography=doc.createElementNS(NS,'g'),land=doc.createElementNS(NS,'path'),lakes=doc.createElementNS(NS,'path');
  land.setAttribute('class','unit-selection-land');land.setAttribute('fill-rule','evenodd');land.setAttribute('d',terrainPath(world.biomes?.geography?.landInterior??world.biomes?.land??world.outline??[]));
  lakes.setAttribute('class','unit-selection-lakes');lakes.setAttribute('d',terrainPath(world.biomes?.geography?.lakes??world.lakes??[]));
  geography.append(land,lakes);terrain.append(geography);viewport.append(terrain);
  const leaders=doc.createElementNS(NS,'svg');leaders.classList.add('unit-selection-leaders');leaders.setAttribute('aria-hidden','true');viewport.append(leaders);
  const markers=doc.createElement('div');markers.className='unit-selection-markers';viewport.append(markers);
  const header=doc.createElement('header');header.className='unit-selection-header';
  const title=doc.createElement('h2');title.textContent='Choose a unit';
  const back=doc.createElement('button');back.type='button';back.className='unit-selection-back';back.innerHTML='<kbd>Q</kbd> Back';back.setAttribute('aria-label','Back to game');
  header.append(title,back);
  const toolbar=doc.createElement('div');toolbar.className='unit-selection-tools';toolbar.setAttribute('role','group');toolbar.setAttribute('aria-label','Map view');
  const controls=[['−','Zoom out'],['+','Zoom in'],['Fit','Fit units']].map(([label,accessible])=>{const button=doc.createElement('button');button.type='button';button.textContent=label;button.setAttribute('aria-label',accessible);button.title=accessible;toolbar.append(button);return button;});
  const compass=doc.createElement('span');compass.className='unit-selection-north';compass.textContent='↑ N';compass.setAttribute('aria-hidden','true');
  const empty=doc.createElement('p');empty.className='unit-selection-empty';empty.textContent='No units available';empty.setAttribute('role','status');
  root.append(viewport,header,toolbar,compass,empty);parent.append(root);
  let state={units:[],players:[],currentId:null,role:'hybrid'},portraits={},view={x:0,z:0,scale:1},width=800,height=600,open=false,disposed=false,lastRender=-Infinity,drag=null,previousFocus=null,expanded=new Set();
  const unitNodes=new Map(),clusterNodes=new Map(),lineNodes=new Map(),colors=new Map(),players=new Map(),listeners=[];
  const now=()=>globalThis.performance?.now?.()??Date.now();
  function listen(node,event,fn,options){node.addEventListener(event,fn,options);listeners.push([node,event,fn,options]);}
  function dimensions(){const rect=viewport.getBoundingClientRect();width=Math.max(1,rect.width||root.clientWidth||800);height=Math.max(1,rect.height||root.clientHeight||600);return rect;}
  function eligible(){return(state.units??[]).filter(unit=>finite(unit)&&(unit.hp===undefined||unit.hp>0));}
  function minScale(){return Math.max(.01,Math.min(width/(world.bounds?.width??240),height/(world.bounds?.depth??180))*.45);}
  function fit(units=eligible(),minSpan=MIN_SPAN){dimensions();view=fitSelectionView(units,width,height,{minSpan,bounds:world.bounds});}
  function choose(id){const unit=eligible().find(item=>String(item.id)===String(id));if(open&&unit)onSelect?.(unit.id);}
  function close(){setOpen(false);onClose?.();}
  function owner(unit){return players.get(unit.ownerId);}
  function color(unit){
    const player=owner(unit),signature=JSON.stringify(player?.color??unit.team),cached=colors.get(unit.ownerId);if(cached&&cached.signature===signature)return cached.value;
    let value='#6cb4a0';try{value=`#${militaryColors(player?.color?player:unit.ownerId===ownerId?'teal':unit.team??'blue').body.getHexString()}`;}catch{}
    colors.set(unit.ownerId,{signature,value});return value;
  }
  function marker(unit){
    const id=String(unit.id);let record=unitNodes.get(id);if(record)return record;
    const button=doc.createElement('button');button.type='button';button.className='unit-selection-unit';button.dataset.unitId=id;
    const icon=doc.createElement('span');icon.className='unit-selection-icon';button.append(icon);markers.append(button);
    const click=()=>choose(id);button.addEventListener('click',click);record={button,icon,key:'',dispose(){button.removeEventListener('click',click);button.remove();}};unitNodes.set(id,record);return record;
  }
  function showUnit(unit,x,y){
    const record=marker(unit),{button,icon}=record,founder=!!unit.founder,label=founder?'Founder':names[unit.kind]??'Unit',participant=owner(unit),current=String(unit.id)===String(state.currentId);
    button.hidden=x<-30||x>width+30||y<-30||y>height+30;button.style.transform=`translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`;button.style.setProperty('--unit-color',color(unit));
    button.dataset.current=String(current);button.dataset.founder=String(founder);button.setAttribute('aria-pressed',String(current));
    const labelText=`${label}${participant?.name?` · ${participant.name}`:''}${current?' · Controlled':''}`;
    button.setAttribute('aria-label',labelText);button.title=labelText;
    const source=portraits[unit.kind],key=`${founder}:${source??''}:${unit.kind}`;
    if(record.key!==key){record.key=key;icon.replaceChildren();if(founder)icon.innerHTML=axe;else if(typeof source==='string'&&source.startsWith('data:image/')){const image=doc.createElement('img');image.src=source;image.alt='';image.draggable=false;icon.append(image);}else icon.textContent=fallback[unit.kind]??'◆';}
  }
  function cluster(group){
    let record=clusterNodes.get(group.id);
    if(!record){const button=doc.createElement('button');button.type='button';button.className='unit-selection-cluster';markers.append(button);const click=()=>{expanded=new Set(record.units.map(unit=>String(unit.id)));fit(record.units,2);render(true);unitNodes.get(String(record.units[0]?.id))?.button.focus();};record={button,units:[],dispose(){button.removeEventListener('click',click);button.remove();}};clusterNodes.set(group.id,record);button.addEventListener('click',click);}
    record.units=group.units;const{button}=record;button.hidden=group.x<-30||group.x>width+30||group.y<-30||group.y>height+30;
    button.style.transform=`translate(${group.x.toFixed(1)}px,${group.y.toFixed(1)}px) translate(-50%,-50%)`;button.style.setProperty('--unit-color',color(group.units[0]));
    button.textContent=String(group.units.length);button.setAttribute('aria-label',`${group.units.length} units. Zoom in to choose`);button.title=`${group.units.length} units`;
    button.dataset.current=String(group.units.some(unit=>String(unit.id)===String(state.currentId)));
  }
  function render(force=false){
    if(disposed||!open)return;const time=now();if(!force&&time-lastRender<100)return;lastRender=time;dimensions();
    terrain.setAttribute('viewBox',`0 0 ${width} ${height}`);leaders.setAttribute('viewBox',`0 0 ${width} ${height}`);
    geography.setAttribute('transform',`translate(${width/2-view.x*view.scale} ${height/2-view.z*view.scale}) scale(${view.scale})`);
    players.clear();for(const player of world.players??[])players.set(player.id,player);for(const player of state.players??[])players.set(player.id,{...players.get(player.id),...player});
    const units=eligible(),ids=new Set(units.map(unit=>String(unit.id))),owners=new Set(units.map(unit=>unit.ownerId));empty.hidden=!!units.length;
    for(const id of colors.keys())if(!owners.has(id))colors.delete(id);
    for(const [id,record]of unitNodes){record.button.hidden=true;if(!ids.has(id)){if(doc.activeElement===record.button)back.focus();record.dispose();unitNodes.delete(id);}}
    for(const record of clusterNodes.values())record.button.hidden=true;for(const line of lineNodes.values())line.setAttribute('visibility','hidden');
    const activeClusters=new Set();
    for(const group of clusterSelectionUnits(units,view,width,height)){
      if(group.units.length===1){showUnit(group.units[0],group.x,group.y);continue;}
      if(group.units.every(unit=>expanded.has(String(unit.id)))){
        const columns=Math.ceil(Math.sqrt(group.units.length)),rows=Math.ceil(group.units.length/columns),gap=48;
        const centerX=clamp(group.x,30+columns*gap/2,width-30-columns*gap/2),centerY=clamp(group.y,90+rows*gap/2,height-70-rows*gap/2);
        group.units.forEach((unit,index)=>{const x=centerX+(index%columns-(columns-1)/2)*gap,y=centerY+(Math.floor(index/columns)-(rows-1)/2)*gap,point=projectSelectionPoint(unit,view,width,height),id=String(unit.id);showUnit(unit,x,y);
          let line=lineNodes.get(id);if(!line){line=doc.createElementNS(NS,'line');leaders.append(line);lineNodes.set(id,line);}line.setAttribute('x1',String(point.x));line.setAttribute('y1',String(point.y));line.setAttribute('x2',String(x));line.setAttribute('y2',String(y));line.setAttribute('visibility','visible');});
      }else{activeClusters.add(group.id);cluster(group);}
    }
    for(const [id,record]of clusterNodes)if(!activeClusters.has(id)){if(doc.activeElement===record.button)back.focus();record.dispose();clusterNodes.delete(id);}
    for(const [id,line]of lineNodes)if(!ids.has(id)){line.remove();lineNodes.delete(id);}
    if(doc.activeElement?.hidden)back.focus();
  }
  function zoom(factor,point={x:width/2,y:height/2}){expanded.clear();view=zoomSelectionView(view,point,factor,width,height,{minScale:minScale()});render(true);}
  listen(back,'click',close);listen(controls[0],'click',()=>zoom(1/1.5));listen(controls[1],'click',()=>zoom(1.5));listen(controls[2],'click',()=>{expanded.clear();fit();render(true);});
  listen(viewport,'wheel',event=>{event.preventDefault();const rect=dimensions();zoom(Math.exp(-clamp(event.deltaY,-180,180)*.003),{x:event.clientX-rect.left,y:event.clientY-rect.top});},{passive:false});
  listen(viewport,'pointerdown',event=>{if(event.button!==0||event.target.closest?.('button'))return;event.preventDefault();drag={id:event.pointerId,x:event.clientX,y:event.clientY,view:{...view}};expanded.clear();viewport.setPointerCapture?.(event.pointerId);root.dataset.dragging='true';});
  listen(viewport,'pointermove',event=>{if(!drag||event.pointerId!==drag.id)return;view.x=drag.view.x-(event.clientX-drag.x)/view.scale;view.z=drag.view.z-(event.clientY-drag.y)/view.scale;render(true);});
  const endDrag=event=>{if(drag?.id!==event.pointerId)return;viewport.releasePointerCapture?.(event.pointerId);drag=null;root.dataset.dragging='false';};
  listen(viewport,'pointerup',endDrag);listen(viewport,'pointercancel',endDrag);listen(viewport,'lostpointercapture',()=>{drag=null;root.dataset.dragging='false';});
  listen(root,'keydown',event=>{
    if(['Escape','q','Q'].includes(event.key)){event.preventDefault();close();}
    else if(['+','='].includes(event.key)){event.preventDefault();zoom(1.5);}
    else if(event.key==='-'){event.preventDefault();zoom(1/1.5);}
    else if(event.key==='Home'){event.preventDefault();expanded.clear();fit();render(true);}
    else if(event.key==='Tab'){
      const choices=[back,...[...unitNodes.values(),...clusterNodes.values()].map(record=>record.button).filter(button=>!button.hidden),...controls],index=choices.indexOf(doc.activeElement),next=(index+(event.shiftKey?-1:1)+choices.length)%choices.length;event.preventDefault();choices[next]?.focus();
    }
  });
  const stop=event=>event.stopPropagation();for(const name of ['pointerdown','pointermove','pointerup','click','dblclick','wheel','keydown','keyup','contextmenu'])listen(root,name,event=>{if(name==='contextmenu')event.preventDefault();stop(event);});
  const Resize=doc.defaultView?.ResizeObserver??globalThis.ResizeObserver,resize=Resize?new Resize(()=>render(true)):null;resize?.observe(viewport);
  function setOpen(next){
    if(disposed||open===!!next)return;open=!!next;root.hidden=!open;drag=null;root.dataset.dragging='false';
    if(open){previousFocus=doc.activeElement;expanded.clear();fit();render(true);back.focus();}
    else{previousFocus?.focus?.();previousFocus=null;}
  }
  return{root,setOpen,update(next={}){if(disposed)return;state={...state,...next};render();},setPortraits(next={}){portraits={...portraits,...next};render(true);},dispose(){if(disposed)return;setOpen(false);disposed=true;resize?.disconnect();for(const[node,event,fn,options]of listeners)node.removeEventListener(event,fn,options);for(const record of [...unitNodes.values(),...clusterNodes.values()])record.dispose();root.remove();unitNodes.clear();clusterNodes.clear();lineNodes.clear();colors.clear();players.clear();}};
}
