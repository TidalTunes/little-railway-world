import test from 'node:test';
import assert from 'node:assert/strict';
import {createUnitSelectionMap,projectSelectionPoint,unprojectSelectionPoint,fitSelectionView,zoomSelectionView,clusterSelectionUnits} from '../src/unit-selection-map.js';

const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
const unit=(id,x=0,z=0,extra={})=>({id,x,z,ownerId:'a',kind:'soldier',hp:2,...extra});

test('selection map fits eligible positions with a minimum span and invertible projection',()=>{
  const view=fitSelectionView([unit('a',12,-9)],800,600);
  near(view.x,12);near(view.z,-9);near(view.scale,420/60);
  assert.deepEqual(projectSelectionPoint({x:12,z:-9},view,800,600),{x:400,y:300});
  const point={x:-24,z:17},pixel=projectSelectionPoint(point,view,800,600),back=unprojectSelectionPoint(pixel,view,800,600);near(point.x,back.x);near(point.z,back.z);
  const empty=fitSelectionView([],800,600,{bounds:{width:504,depth:396}});assert.deepEqual({x:empty.x,z:empty.z},{x:0,z:0});assert.ok(empty.scale<2);
  const wide=fitSelectionView([unit('left',-100),unit('right',100)],800,600);near(wide.scale,620/200);
});

test('selection zoom stays anchored under the cursor at scale limits',()=>{
  const view={x:8,z:12,scale:3},cursor={x:650,y:110},before=unprojectSelectionPoint(cursor,view,800,600);
  for(const factor of [2,.5,100,.0001]){
    const next=zoomSelectionView(view,cursor,factor,800,600,{minScale:.5,maxScale:12}),after=unprojectSelectionPoint(cursor,next,800,600);
    near(before.x,after.x);near(before.z,after.z);assert.ok(next.scale>=.5&&next.scale<=12);
  }
});

test('screen-space clustering stays stable across input ordering and separates distant units',()=>{
  const units=[unit('b',2),unit('a'),unit('c',40),unit('invalid',NaN)],view={x:0,z:0,scale:2};
  const groups=clusterSelectionUnits(units,view,800,600);
  assert.deepEqual(groups.map(group=>group.units.map(item=>item.id)),[['a','b'],['c']]);
  assert.deepEqual(clusterSelectionUnits([...units].reverse(),view,800,600),groups);
  near(groups[0].x,402);near(groups[0].y,300);
  assert.equal(clusterSelectionUnits(units,{...view,scale:30},800,600).length,3);
});

function documentFixture(){
  const all=[];
  class Element{
    constructor(tag,doc){this.tagName=tag;this.ownerDocument=doc;this.children=[];this.parentElement=null;this.dataset={};this.attributes={};this.listeners=new Map();this.hidden=false;this.className='';this._text='';this.style={setProperty(name,value){this[name]=value;}};this.classList={add:value=>{this.className+=' '+value;}};all.push(this);}
    append(...items){for(const item of items){item.parentElement=this;this.children.push(item);}}
    remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);this.parentElement=null;}
    replaceChildren(...items){for(const child of this.children)child.parentElement=null;this.children=[];this._text='';this.append(...items);}
    setAttribute(name,value){this.attributes[name]=String(value);if(name==='class')this.className=String(value);}
    getAttribute(name){return this.attributes[name]??null;}
    set textContent(value){this._text=String(value);this.children=[];}
    get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}
    set innerHTML(value){this.children=[];this._text=value.replace(/<[^>]*>/g,'');}
    getBoundingClientRect(){return{width:800,height:600,left:0,top:0};}
    closest(selector){if(selector==='button'&&this.tagName==='button')return this;return this.parentElement?.closest(selector)??null;}
    focus(){this.ownerDocument.activeElement=this;}
    setPointerCapture(id){this.capture=id;}
    releasePointerCapture(){this.capture=null;}
    addEventListener(name,fn){if(!this.listeners.has(name))this.listeners.set(name,new Set());this.listeners.get(name).add(fn);}
    removeEventListener(name,fn){this.listeners.get(name)?.delete(fn);}
    dispatch(name,props={}){const event={target:this,stopped:false,defaultPrevented:false,stopPropagation(){this.stopped=true;},preventDefault(){this.defaultPrevented=true;},...props};for(let node=this;node;node=node.parentElement){for(const fn of node.listeners.get(name)??[])fn(event);if(event.stopped)break;}return event;}
  }
  const document={createElement:tag=>new Element(tag,document),createElementNS:(_,tag)=>new Element(tag,document)};document.body=document.createElement('body');return{document,all};
}
function fixture(){
  const {document,all}=documentFixture(),selections=[],closes=[],world={bounds:{width:240,depth:180},outline:[[-120,-90],[120,-90],[120,90],[-120,90]],players:[{id:'a',name:'Verdant 1',color:{l:.64,c:.13,h:178}}]};
  const map=createUnitSelectionMap({parent:document.body,world,ownerId:'a',onSelect:id=>selections.push(id),onClose:()=>closes.push(true)});
  const children=node=>node.children.flatMap(child=>[child,...children(child)]),find=cls=>children(map.root).find(node=>node.className.split(' ').includes(cls));
  const markers=()=>children(map.root).filter(node=>node.dataset.unitId!==undefined);
  return{document,all,map,selections,closes,find,markers};
}

test('unit selection map presents only eligible spatial markers and retains their nodes during movement',()=>{
  const f=fixture(),{map,markers,selections,find}=f;
  try{
    assert.equal(map.root.hidden,true);assert.equal(map.root.getAttribute('role'),'dialog');
    map.setPortraits({tank:'data:image/png;base64,AAA'});map.update({units:[unit('founder',-30,0,{founder:true}),unit('tank',30,0,{kind:'tank'})],currentId:'founder',players:[{id:'a',name:'Verdant 1'}]});map.setOpen(true);
    assert.equal(map.root.hidden,false);assert.equal(markers().length,2);const founder=markers().find(node=>node.dataset.unitId==='founder'),tank=markers().find(node=>node.dataset.unitId==='tank');
    assert.equal(founder.dataset.founder,'true');assert.equal(founder.getAttribute('aria-pressed'),'true');assert.match(founder.getAttribute('aria-label'),/Founder.*Verdant 1.*Controlled/);
    assert.equal(tank.children[0].children[0].tagName,'img');assert.equal(tank.children[0].children[0].src,'data:image/png;base64,AAA');
    tank.dispatch('click');assert.deepEqual(selections,['tank']);const before=tank.style.transform;
    map.update({units:[unit('founder',-30,0,{founder:true}),unit('tank',50,0,{kind:'tank'})]});find('unit-selection-tools').children[1].dispatch('click');
    assert.equal(markers().find(node=>node.dataset.unitId==='tank'),tank);assert.notEqual(tank.style.transform,before);
    assert.doesNotMatch(map.root.textContent,/city|rail|resources|food|gold/i);
  }finally{map.dispose();}
});

test('clicking an overlapping cluster exposes each unit directly without a roster',()=>{
  const {map,find,markers,selections}=fixture();
  try{
    map.update({units:[unit('a'),unit('b'),unit('c')]});map.setOpen(true);
    const cluster=find('unit-selection-cluster');assert.equal(cluster.textContent,'3');assert.equal(markers().length,0);
    cluster.dispatch('click');assert.equal(markers().length,3);assert.ok(markers().every(node=>!node.hidden));assert.equal(new Set(markers().map(node=>node.style.transform)).size,3);
    markers().find(node=>node.dataset.unitId==='b').dispatch('click');assert.deepEqual(selections,['b']);
    assert.equal(cluster.parentElement,null);assert.equal(cluster.listeners.get('click').size,0);
  }finally{map.dispose();}
});

test('map isolates drag, zoom and keyboard input, traps focus, and restores it on close',()=>{
  const {document,map,find,closes}=fixture();const original=document.createElement('button');document.body.append(original);original.focus();let gameplayInputs=0;document.body.addEventListener('keydown',()=>gameplayInputs++);document.body.addEventListener('pointerdown',()=>gameplayInputs++);
  try{
    map.update({units:[unit('one')]});map.setOpen(true);const viewport=find('unit-selection-viewport'),geography=find('unit-selection-terrain').children[0],before=geography.getAttribute('transform');
    const down=viewport.dispatch('pointerdown',{button:0,pointerId:1,clientX:100,clientY:100});assert.equal(down.stopped,true);assert.equal(viewport.capture,1);
    viewport.dispatch('pointermove',{pointerId:1,clientX:160,clientY:140});assert.notEqual(geography.getAttribute('transform'),before);viewport.dispatch('pointerup',{pointerId:1});assert.equal(viewport.capture,null);
    const wheel=viewport.dispatch('wheel',{deltaY:-100,clientX:400,clientY:300});assert.equal(wheel.defaultPrevented,true);assert.equal(wheel.stopped,true);
    const back=find('unit-selection-back');assert.equal(document.activeElement,back);map.root.dispatch('keydown',{key:'Tab',shiftKey:true});assert.equal(document.activeElement,find('unit-selection-tools').children[2]);
    map.root.dispatch('keydown',{key:'Home'});map.root.dispatch('keydown',{key:'Escape'});assert.equal(map.root.hidden,true);assert.deepEqual(closes,[true]);assert.equal(document.activeElement,original);assert.equal(gameplayInputs,0);
  }finally{map.dispose();}
});

test('dead units disappear, empty state is clear, and disposal releases all marker listeners',()=>{
  const {document,all,map,find,markers}=fixture();map.update({units:[unit('one')]});map.setOpen(true);const old=markers()[0];old.focus();
  map.update({units:[unit('one',0,0,{hp:0})]});map.root.dispatch('keydown',{key:'Home'});assert.equal(markers().length,0);assert.equal(find('unit-selection-empty').hidden,false);assert.equal(old.listeners.get('click').size,0);assert.equal(document.activeElement,find('unit-selection-back'));
  map.dispose();map.dispose();assert.equal(map.root.parentElement,null);for(const node of all)for(const listeners of node.listeners.values())assert.equal(listeners.size,0);
});
