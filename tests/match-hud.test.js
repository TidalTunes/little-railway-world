import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createMatchHud} from '../src/match-hud.js';

function documentFixture(){
  class Element{
    constructor(tag,doc){this.tagName=tag;this.ownerDocument=doc;this.children=[];this.parentElement=null;this.dataset={};this.attributes={};this.listeners=new Map();this.hidden=false;this.disabled=false;this.style={setProperty(name,value){this[name]=value;}};this.classList={add:value=>{this.className=(this.className??'')+' '+value;}};this._text='';}
    append(...items){for(const item of items){item.parentElement=this;this.children.push(item);}}
    replaceChildren(...items){for(const item of this.children)item.parentElement=null;this.children=[];this._text='';this.append(...items);}
    remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(child=>child!==this);this.parentElement=null;}
    setAttribute(name,value){this.attributes[name]=value;if(name.startsWith('data-'))this.dataset[name.slice(5)]=value;if(name==='hidden')this.hidden=true;if(name==='disabled')this.disabled=true;}
    getAttribute(name){return this.attributes[name]??null;}
    set textContent(value){this.replaceChildren();this._text=String(value);}
    get textContent(){return this._text+this.children.map(child=>child.textContent).join('');}
    set innerHTML(html){this.replaceChildren();const stack=[this];for(const match of html.matchAll(/<\/?([\w-]+)\b([^>]*?)>|([^<]+)/g)){
      if(match[3]){stack.at(-1)._text+=match[3];continue;}if(match[0].startsWith('</')){if(stack.length>1)stack.pop();continue;}
      const item=this.ownerDocument.createElement(match[1]);for(const attr of match[2].matchAll(/([\w-]+)(?:="([^"]*)")?/g))item.setAttribute(attr[1],attr[2]??'');
      stack.at(-1).append(item);if(!match[0].endsWith('/>')&&!['img','input','br'].includes(match[1]))stack.push(item);
    }}
    matches(selector){if(selector==='button')return this.tagName==='button';const [,name,value]=selector.match(/^\[([^=\]]+)(?:="([^"]+)")?\]$/)??[];return name&&name in this.attributes&&(value===undefined||this.attributes[name]===value);}
    closest(selector){for(let node=this;node;node=node.parentElement)if(node.matches(selector))return node;return null;}
    querySelectorAll(selector){const found=[];for(const child of this.children){if(child.matches(selector))found.push(child);found.push(...child.querySelectorAll(selector));}return found;}
    querySelector(selector){return this.querySelectorAll(selector)[0]??null;}
    addEventListener(name,fn){if(!this.listeners.has(name))this.listeners.set(name,new Set());this.listeners.get(name).add(fn);}
    removeEventListener(name,fn){this.listeners.get(name)?.delete(fn);}
    focus(){this.ownerDocument.activeElement=this;}
    getBoundingClientRect(){return{left:0,top:0,width:800,height:600};}
    click(){const event={target:this,stopped:false,stopPropagation(){this.stopped=true;}};for(let node=this;node;node=node.parentElement){for(const listener of node.listeners.get('click')??[])listener(event);if(event.stopped)break;}}
  }
  const document={createElement:tag=>new Element(tag,document),createElementNS:(_,tag)=>new Element(tag,document)};document.body=document.createElement('body');return document;
}
function fixture(training){
  const doc=documentFixture(),calls=[];
  const hud=createMatchHud({parent:doc.body,player:{id:'local'},team:{name:'Teal'},training,onPossess:id=>calls.push(['control',id]),onAbility:()=>calls.push(['ability']),onView:()=>calls.push(['view']),onCursor:()=>calls.push(['cursor']),onResume:()=>calls.push(['resume'])});
  const nodes=Object.fromEntries(hud.root.querySelectorAll('[data-match]').map(node=>[node.dataset.match,node]));
  return {doc,hud,nodes,calls};
}
const soldier={id:'one',x:-30,z:0,kind:'soldier',ownerId:'local',hp:8,maxHp:10};
const state={walking:true,role:'tps',unit:soldier,eligible:[soldier,{id:'two',x:30,z:0,kind:'tank',ownerId:'local',hp:30,maxHp:30}],players:[{id:'local',name:'You'}]};

test('test range banner and crosshair identify live control without economy or city decisions',()=>{
  const {hud,nodes}=fixture(true);
  try{
    assert.equal(nodes.team.textContent,'Test range');assert.equal(nodes.role.textContent,'LIVE FIRE');assert.equal(nodes.crosshair.hidden,true);
    hud.update(.016,{...state,capture:{name:'City',progress:.5}});
    assert.equal(nodes.crosshair.hidden,false);assert.equal(nodes.capture.hidden,true);assert.equal(nodes['view-label'].textContent,'Map');assert.equal(nodes.health.style.width,'80%');
    const dot=nodes.crosshair.children.find(child=>child.getAttribute('class')==='match-crosshair-dot');assert.ok(dot);assert.equal(nodes.crosshair.getAttribute('aria-hidden'),'true');
    hud.event({type:'city-founded',candidates:['local'],winnerId:'local'});hud.event({type:'match-won',teamName:'Red'});hud.update(3,state);
    assert.equal(hud.modal,false);assert.equal(nodes.team.textContent,'Test range');assert.equal(nodes.role.textContent,'LIVE FIRE');
    hud.update(.016,{...state,walking:false});assert.equal(nodes.crosshair.hidden,true);assert.equal(nodes['view-label'].textContent,'Control');
    hud.update(.016,{...state,building:true});assert.equal(nodes.crosshair.hidden,true);
    hud.update(.016,{...state,unit:null});assert.equal(nodes.crosshair.hidden,true);
  }finally{hud.dispose();}
});

const descendants=node=>node.children.flatMap(child=>[child,...descendants(child)]);
const markers=hud=>descendants(hud.root).filter(node=>node.dataset.unitId);

test('training Q selection map and V preserve possession and cursor handoff',()=>{
  const {hud,nodes,calls,doc}=fixture(true);hud.update(.016,state);
  hud.root.querySelector('[data-action="picker"]').click();hud.update(.016,state);
  assert.equal(hud.pickerOpen,true);assert.equal(nodes.crosshair.hidden,true);assert.equal(doc.body.dataset.unitSelection,'true');assert.equal(markers(hud).length,2);
  markers(hud).find(node=>node.dataset.unitId==='two').click();assert.equal(doc.body.dataset.unitSelection,undefined);assert.equal(hud.pickerOpen,false);assert.deepEqual(calls,[['cursor'],['resume'],['control','two']]);
  hud.root.querySelector('[data-action="view"]').click();assert.deepEqual(calls.at(-1),['view']);
  hud.update(.016,state);assert.equal(nodes.crosshair.hidden,false);
  hud.dispose();assert.equal(doc.body.children.length,0);for(const listeners of hud.root.listeners.values())assert.equal(listeners.size,0);
});

test('normal match captures keep their progress and selection uses a spatial map',()=>{
  const {hud,nodes}=fixture(false);
  try{
    hud.update(.016,{...state,capture:{name:'Enemy',progress:.25}});assert.equal(nodes.team.textContent,'Teal');assert.equal(nodes.role.textContent,'FIELD');assert.equal(nodes['view-label'].textContent,'Deploy');assert.equal(nodes.capture.hidden,false);
    assert.equal(nodes['capture-progress'].style.width,'25%');
    hud.update(.016,{...state,capture:{name:'Enemy',progress:.25,contested:true}});assert.equal(nodes['capture-label'].textContent,'Capture paused · Enemy');assert.equal(nodes['capture-progress'].style.width,'25%');
    hud.togglePicker();hud.update(.016,state);assert.equal(markers(hud).length,2);assert.equal(hud.modal,true);
  }finally{hud.dispose();}
});

test('training CSS hides the complete settlement overlay and centers the small crosshair dot',()=>{
  const css=readFileSync(new URL('../src/match-hud.css',import.meta.url),'utf8');
  assert.match(css,/body\[data-training=true\] \.settlement-hud,body\[data-training=true\] \.loop-hud\{display:none!important\}/);
  assert.match(css,/\.match-crosshair-dot\{[^}]*top:50%;left:50%;width:3px;height:3px;transform:translate\(-50%,-50%\)/);
});

test('ability control shows ready, active, armed and cooling states without opening a tutorial',()=>{
  const {hud,nodes,calls}=fixture(true),ability={kind:'soldier',name:'Rapid fire',enabled:true,ready:true,cooldown:15,remaining:0,activeRemaining:0,armed:false};
  try{
    hud.update(.016,{...state,ability});assert.equal(nodes.ability.hidden,false);assert.equal(nodes.ability.disabled,false);
    assert.equal(nodes['ability-name'].textContent,'Rapid fire');assert.equal(nodes['ability-state'].textContent,'Ready');assert.equal(nodes.ability.dataset.state,'ready');assert.equal(nodes.ability.getAttribute('aria-keyshortcuts'),'E');
    nodes.ability.click();assert.deepEqual(calls,[['ability']]);assert.equal(hud.modal,false);
    hud.update(.016,{...state,ability:{...ability,ready:false,activeRemaining:4.2,remaining:14.2}});
    assert.equal(nodes['ability-state'].textContent,'5s active');assert.equal(nodes.ability.dataset.state,'active');assert.equal(nodes.ability.disabled,true);nodes.ability.click();assert.equal(calls.length,1);
    hud.update(.016,{...state,ability:{...ability,ready:false,remaining:7.5}});
    assert.equal(nodes.ability.dataset.state,'cooldown');assert.equal(nodes['ability-state'].textContent,'8s');assert.equal(nodes['ability-progress'].style.transform,'scaleX(0.5)');
    hud.update(.016,{...state,ability:{...ability,kind:'artillery',name:'Barrage',ready:false,armed:true,remaining:25}});
    assert.equal(nodes.ability.dataset.state,'armed');assert.equal(nodes['ability-state'].textContent,'Next shot');assert.equal(nodes.ability.disabled,true);assert.match(nodes.ability.getAttribute('aria-label'),/Armed for your next shot/);
  }finally{hud.dispose();}
});

test('timed abilities drain the active meter before refilling their cooldown',()=>{
  const {hud,nodes}=fixture(true);
  try{
    for(const [kind,name,duration,cooldown] of [['soldier','Rapid fire',5,15],['tank','Ram Rush',3,16]]){
      hud.update(.016,{...state,unit:{...soldier,kind},ability:{kind,name,enabled:true,ready:false,armed:false,duration,cooldown,remaining:cooldown-duration/2,activeRemaining:duration/2}});
      assert.equal(nodes['ability-name'].textContent,name);assert.equal(nodes.ability.dataset.state,'active');
      assert.equal(nodes['ability-progress'].style.transform,'scaleX(0.5)');
      hud.update(.016,{...state,unit:{...soldier,kind},ability:{kind,name,enabled:true,ready:false,armed:false,duration,cooldown,remaining:cooldown*.75,activeRemaining:0}});
      assert.equal(nodes.ability.dataset.state,'cooldown');assert.equal(nodes['ability-progress'].style.transform,'scaleX(0.25)');
    }
  }finally{hud.dispose();}
});

test('ability control is restricted to a directly controlled living unit outside blocked interactions',()=>{
  const {hud,nodes}=fixture(false),ability={name:'Rapid fire',enabled:true,ready:true,cooldown:15,remaining:0,activeRemaining:0,armed:false};
  try{
    for(const blocked of [{building:true},{transitioning:true}]){
      hud.update(.016,{...state,ability,...blocked});assert.equal(nodes.ability.disabled,true);
    }
    hud.update(.016,{...state,ability});hud.togglePicker();hud.update(.016,{...state,ability});assert.equal(nodes.ability.disabled,true);hud.close();
    for(const unavailable of [{walking:false},{unit:null},{ability:null},{ability:{...ability,enabled:false}}]){
      hud.update(.016,{...state,ability,...unavailable});assert.equal(nodes.ability.hidden,true);
    }
  }finally{hud.dispose();}
});


test('founder HUD removes weapon crosshair and health while keeping direct map selection',()=>{
  const {hud,nodes,doc}=fixture(false),founder={...soldier,founder:true};
  try{
    hud.update(.016,{...state,unit:founder,eligible:[founder],ability:null});
    assert.equal(nodes['body-name'].textContent,'Founder');assert.equal(nodes.crosshair.hidden,true);assert.equal(nodes['health-shell'].hidden,true);assert.equal(nodes.ability.hidden,true);
    hud.togglePicker(true);assert.equal(doc.body.dataset.unitSelection,'true');assert.equal(markers(hud)[0].dataset.founder,'true');
    hud.event({type:'city-founded',candidates:['local'],winnerId:'local'});hud.update(.016,state);assert.equal(nodes.decision.hidden,true,'city decisions wait until the selection map closes');
    hud.close();hud.update(.016,state);assert.equal(nodes.decision.hidden,false);assert.equal(doc.body.dataset.unitSelection,undefined);
  }finally{hud.dispose();assert.equal(doc.body.dataset.unitSelection,undefined);}
});
