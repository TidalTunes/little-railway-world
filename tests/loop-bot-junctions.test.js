import test from 'node:test';
import assert from 'node:assert/strict';
import {loopBotJunctionOptions} from '../src/loop-bot-junctions.js';
import {combineAlignments,straightSegment,sampleAlignment} from '../src/alignments.js';

function line(id,from,to,a,b){const alignment=combineAlignments([straightSegment(a,b,.42)]);return{id,from,to,length:alignment.length,alignment};}
const from={id:'home',x:0,z:0},to={id:'ally',x:80,z:30};
test('bots branch from outgoing approaches and merge into incoming approaches in the travel direction',()=>{
  const lines=[line('out','home','food',{x:0,z:7},{x:0,z:90}),line('in','food','ally',{x:100,z:90},{x:80,z:23}),
    line('wrong-out','food','home',{x:30,z:90},{x:0,z:-7}),line('wrong-in','ally','food',{x:80,z:37},{x:110,z:90})];
  const network={lines,connections:lines.map(l=>({from:l.from,to:l.to,lineId:l.id}))};
  const options=loopBotJunctionOptions(network,from,to,'owner');
  assert.ok(options[0].attachments.from&&options[0].attachments.to,'busy platforms try a switch at each end first');
  for(const option of options){
    assert.equal(option.ownerId,'owner');assert.equal(option.controlCount,undefined,'normal city-distance editor count remains authoritative');
    for(const [side,attachment]of Object.entries(option.attachments)){
      assert.equal(attachment.lineId,side==='from'?'out':'in');assert.equal(attachment.direction,1);
      const source=lines.find(l=>l.id===attachment.lineId),pose=sampleAlignment(source.alignment,attachment.distance);
      assert.ok(attachment.distance>=10&&attachment.distance<=source.length-10);
      assert.equal(attachment.x,pose.x);assert.equal(attachment.z,pose.z);
    }
  }
});
test('junction search stays bounded as stations accumulate rail connections',()=>{
  const lines=Array.from({length:60},(_,i)=>line(`route-${i}`,...(i%2?['home','food',{x:0,z:7},{x:i+20,z:90}]:['food','ally',{x:i+20,z:90},{x:80,z:23}])));
  const network={lines,connections:lines.map(l=>({id:`connection:${l.id}`,from:l.from,to:l.to,lineId:l.id}))};
  const options=loopBotJunctionOptions(network,from,to,'owner');
  assert.ok(options.length>0&&options.length<=24);
  for(const side of ['from','to'])assert.ok(new Set(options.map(option=>option.attachments[side]?.lineId).filter(Boolean)).size<=2);
  assert.deepEqual(loopBotJunctionOptions(network,from,to,'owner'),options);
});
test('no junction is invented for an unconnected station or short approach',()=>{
  assert.deepEqual(loopBotJunctionOptions({lines:[],connections:[]},from,to,'owner'),[]);
  const short=line('short','home','food',{x:0,z:7},{x:0,z:20});
  assert.deepEqual(loopBotJunctionOptions({lines:[short],connections:[{from:'home',to:'food',lineId:'short'}]},from,to,'owner'),[]);
  const minimum=line('minimum','home','food',{x:0,z:7},{x:0,z:31});
  for(const option of loopBotJunctionOptions({lines:[minimum],connections:[{from:'home',to:'food',lineId:'minimum'}]},from,to,'owner')){
    assert.ok(option.attachments.from.distance>=10&&option.attachments.from.distance<=minimum.length-10);
  }
});

test('long approaches offer useful switches beyond the immediate station throat',()=>{
  const approach=line('long','home','food',{x:0,z:7},{x:0,z:207}),destination={id:'ally',x:20,z:160};
  const options=loopBotJunctionOptions({lines:[approach],connections:[{from:'home',to:'food',lineId:'long'}]},from,destination,'owner');
  assert.ok(options.some(option=>option.attachments.from.distance>100),'the authority permits the whole direct approach, not just its first forty units');
  assert.ok(options.length<=6);assert.ok(options[0].attachments.from.distance>40,'distance ranking tests a useful far switch before a poor near one');
});
