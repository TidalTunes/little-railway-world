import test from 'node:test';
import assert from 'node:assert/strict';
import {createMilitaryAbilityInput} from '../src/military-ability-input.js';

class Surface{
  listeners=new Map();
  addEventListener(type,listener){const listeners=this.listeners.get(type)??new Set();listeners.add(listener);this.listeners.set(type,listeners);}
  removeEventListener(type,listener){this.listeners.get(type)?.delete(listener);}
  dispatch(type,properties={}){const event={key:'',repeat:false,defaultPrevented:false,stopped:false,...properties,preventDefault(){this.defaultPrevented=true;},stopImmediatePropagation(){this.stopped=true;}};for(const listener of this.listeners.get(type)??[])listener(event);return event;}
}

test('ability shortcut activates once per press, reserves E, and releases on blur',()=>{
  const doc=new Surface();doc.defaultView=new Surface();let activations=0,enabled=true;
  const input=createMilitaryAbilityInput(doc,{enabled:()=>enabled,activate:()=>activations++});
  const key=properties=>doc.dispatch('keydown',{key:'e',...properties});
  try{
    const first=key({key:'E'});assert.equal(first.defaultPrevented,true);assert.equal(first.stopped,true);assert.equal(activations,1);
    key({repeat:true});key();assert.equal(activations,1);
    doc.dispatch('keyup',{key:'E'});key();assert.equal(activations,2);
    doc.defaultView.dispatch('blur');key();assert.equal(activations,3);
    enabled=false;assert.equal(key().defaultPrevented,false);assert.equal(activations,3);
  }finally{input.dispose();}
  for(const surface of [doc,doc.defaultView])for(const listeners of surface.listeners.values())assert.equal(listeners.size,0);
});

test('ability shortcut preserves editable fields, modifier shortcuts and other controls',()=>{
  const doc=new Surface();let activations=0;const input=createMilitaryAbilityInput(doc,{enabled:()=>true,activate:()=>activations++});
  try{
    for(const properties of [{key:'f'},{key:'e',altKey:true},{key:'e',ctrlKey:true},{key:'e',metaKey:true},{key:'e',target:{closest:()=>true}}]){
      const event=doc.dispatch('keydown',properties);assert.equal(event.defaultPrevented,false);assert.equal(event.stopped,false);
    }
    assert.equal(activations,0);
    doc.dispatch('keydown',{key:'e'});assert.equal(activations,1);
  }finally{input.dispose();}
});
