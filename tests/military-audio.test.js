import test from 'node:test';
import assert from 'node:assert/strict';
import {Group,PerspectiveCamera,OrthographicCamera,Vector3} from 'three';
import {createMilitaryAudio,synthesizeMilitarySound,militaryAudioPlacement,MILITARY_AUDIO_RULES,MILITARY_SOUND_DURATIONS} from '../src/military-audio.js';

class Target{
  constructor(){this.listeners=new Map();this.children=[];this.dataset={};this.attributes={};this.parentElement=null;this.hidden=false;}
  addEventListener(type,fn){const list=this.listeners.get(type)??new Set();list.add(fn);this.listeners.set(type,list);}
  removeEventListener(type,fn){this.listeners.get(type)?.delete(fn);}
  dispatch(type,properties={}){const event={type,isTrusted:true,stopPropagation(){},...properties};for(const fn of this.listeners.get(type)??[])fn(event);}
  append(...children){for(const child of children){child.parentElement=this;this.children.push(child);}}
  remove(){if(this.parentElement)this.parentElement.children=this.parentElement.children.filter(node=>node!==this);this.parentElement=null;}
  setAttribute(key,value){this.attributes[key]=value;}
  getAttribute(key){return this.attributes[key];}
}
function contextFixture(){
  const sources=[],nodes=[];let context;
  const parameter=(value=0)=>({value,automation:[],cancelAndHoldAtTime(at){this.automation.push({type:'hold',at});},setTargetAtTime(target,at,constant){this.value=target;this.automation.push({type:'target',target,at,constant});}});
  const node=()=>{const item={connected:[],disconnected:false,connect(to){this.connected.push(to);},disconnect(){this.disconnected=true;this.connected=[];}};nodes.push(item);return item;};
  context={state:'suspended',currentTime:0,resumes:0,suspends:0,closes:0,destination:{},
    createDynamicsCompressor(){return{...node(),threshold:{value:0},knee:{value:0},ratio:{value:0},attack:{value:0},release:{value:0}};},
    createGain(){return{...node(),gain:parameter()};},createStereoPanner(){return{...node(),pan:parameter()};},
    createBuffer(channels,length,sampleRate){assert.equal(channels,1);const samples=new Float32Array(length);return{length,sampleRate,duration:length/sampleRate,getChannelData:()=>samples};},
    createBufferSource(){const source={...node(),playbackRate:parameter(1),started:false,stopped:false,onended:null,start(at){this.started=true;this.at=at;},stop(){this.stopped=true;this.onended?.();}};sources.push(source);return source;},
    resume(){this.state='running';this.resumes++;return Promise.resolve();},suspend(){this.state='suspended';this.suspends++;return Promise.resolve();},close(){this.state='closed';this.closes++;return Promise.resolve();},
    advance(seconds){this.currentTime+=seconds;for(const source of sources)if(source.started&&!source.stopped&&!source.loop&&source.at+source.buffer.duration/source.playbackRate.value<=this.currentTime){source.stopped=true;source.onended?.();}},
  };
  return{context,sources,nodes};
}
function fixture(t){
  const document=new Target(),window=new Target(),parent=new Target(),canvas=new Target();document.defaultView=window;document.createElement=()=>new Target();canvas.ownerDocument=document;canvas.parentElement=parent;parent.append(canvas);
  const idle=new Map();let nextIdle=0;window.requestIdleCallback=callback=>{const id=++nextIdle;idle.set(id,callback);return id;};window.cancelIdleCallback=id=>idle.delete(id);
  const mix=contextFixture();let created=0;const audio=createMilitaryAudio({canvas,muted:false,contextFactory:()=>{created++;return mix.context;}});
  const root=new Group(),camera=new OrthographicCamera(-60,60,45,-45,.1,300);camera.position.set(0,65,60);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);root.updateMatrixWorld(true);
  const options={camera,root,focus:{x:0,y:0,z:0},walkingWeight:0,mapBlend:0,events:[],units:[]};
  t.after(()=>audio.dispose());
  return{audio,document,window,parent,canvas,...mix,options,idle,flushIdle(remaining=20){const next=idle.entries().next().value;if(next){idle.delete(next[0]);next[1]({timeRemaining:()=>remaining});}},get created(){return created;},shot:(kind='tank',x=0,index=0)=>({type:'shot',unitId:`unit-${index}`,kind,from:{x,y:1,z:0},to:{x:x+5,y:0,z:0},time:index})};
}

test('original combat clips are deterministic, distinct, finite and cleanly bounded',()=>{
  const fingerprints=new Set();
  for(const kind of Object.keys(MILITARY_SOUND_DURATIONS)){
    const a=synthesizeMilitarySound(kind),b=synthesizeMilitarySound(kind),variant=synthesizeMilitarySound(kind,{variant:1});
    assert.deepEqual(a,b);assert.notDeepEqual(a,variant);assert.equal(a.length,Math.ceil(MILITARY_SOUND_DURATIONS[kind]*24000));if(kind!=='rotor'&&kind!=='rush'){assert.equal(a[0],0);assert.equal(a.at(-1),0);}
    let peak=0,energy=0,sum=0;for(const sample of a){assert.ok(Number.isFinite(sample));peak=Math.max(peak,Math.abs(sample));energy+=sample**2;sum+=sample;}
    assert.ok(peak>.1&&peak<=.821,`${kind} has an audible bounded transient`);assert.ok(Math.abs(sum/a.length)<.02);assert.ok(Math.sqrt(energy/a.length)>.025);fingerprints.add([...a.slice(100,110)].join(','));
  }
  assert.equal(fingerprints.size,Object.keys(MILITARY_SOUND_DURATIONS).length);assert.throws(()=>synthesizeMilitarySound('unknown'),/Unknown/);assert.throws(()=>synthesizeMilitarySound('rifle',{sampleRate:100}),/sample rate/);
});

test('context unlock needs a trusted gesture; buffered sounds never replay from a locked frame',t=>{
  const f=fixture(t);f.audio.update(.1,{...f.options,events:[f.shot()]});assert.equal(f.created,0);assert.equal(f.audio.stats.played,0);
  f.window.dispatch('pointerdown',{isTrusted:false});assert.equal(f.created,0);f.window.dispatch('keydown',{metaKey:true});assert.equal(f.created,0);
  f.window.dispatch('pointerdown');assert.equal(f.created,1);assert.equal(f.context.resumes,1);
  f.audio.update(.1,f.options);assert.equal(f.audio.stats.played,0,'unlock does not replay events dropped earlier');
  f.audio.update(.1,{...f.options,events:[f.shot()]});assert.equal(f.audio.stats.played,1);assert.equal(f.sources[0].started,true);
  assert.equal(f.context.closes,0);assert.equal(f.audio.stats.buffers,1);assert.ok(f.audio.stats.bufferBytes<160000);
});

test('sounds use focus attenuation and stereo placement; offscreen overview audio stays quiet',()=>{
  const root=new Group(),camera=new OrthographicCamera(-100,100,75,-75,.1,300);camera.position.set(0,100,0);camera.up.set(0,0,-1);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);root.updateMatrixWorld(true);
  const options={camera,root,focus:{x:0,y:0,z:0},mapBlend:1};
  const left=militaryAudioPlacement({x:-30,y:0,z:0},options),right=militaryAudioPlacement({x:30,y:0,z:0},options),centre=militaryAudioPlacement({x:0,y:0,z:0},options);
  assert.ok(left.pan<0&&right.pan>0);assert.equal(left.gain,right.gain);assert.ok(centre.gain>right.gain);assert.equal(militaryAudioPlacement({x:200,y:0,z:0},options),null);
  const close=new PerspectiveCamera(50,1,.1,100);close.position.set(0,2,4);close.lookAt(0,1,0);close.updateMatrixWorld(true);
  const behind={x:2,y:1,z:8},ground={camera:close,root,focus:{x:0,y:0,z:0},walkingWeight:1};
  assert.ok(militaryAudioPlacement(behind,ground)?.gain>0,'a nearby threat behind the player remains audible');assert.equal(militaryAudioPlacement(behind,{...ground,visibleOnly:true}),null,'rotors require visibility');
});

test('burst concurrency, event intake, buffer variants and repeated shot rates stay bounded',t=>{
  const f=fixture(t);f.audio.unlock();
  for(let frame=0;frame<20;frame++){
    f.context.advance(.06);const events=Array.from({length:600},(_,index)=>f.shot(['soldier','tank','artillery','helicopter'][index%4],index%12,index+frame*600));
    f.audio.update(.06,{...f.options,events});assert.ok(f.audio.stats.voices<=MILITARY_AUDIO_RULES.maxVoices);assert.ok(f.audio.stats.buffers<=4*MILITARY_AUDIO_RULES.variants);
  }
  assert.ok(f.audio.stats.played>10);assert.ok(f.audio.stats.dropped>10000);assert.ok(f.audio.stats.peakVoices<=16);
  const before=f.audio.stats.buffers;f.context.advance(2);f.audio.update(.1,{...f.options,events:[f.shot()]});assert.ok(f.audio.stats.buffers<=before+1);
  f.context.advance(2);f.audio.update(.1,f.options);assert.equal(f.audio.stats.voices,0);assert.ok(f.sources.every(source=>source.disconnected));
});

test('infantry hitmarkers confirm hits while misses and infantry defeats remain silent',t=>{
  const f=fixture(t);f.audio.unlock();
  const position={x:0,y:0,z:0};f.audio.update(.1,{...f.options,events:[{type:'damage',amount:3,unitId:'first'},
    {type:'impact',kind:'soldier',position,hit:false,time:1},{type:'destroyed',kind:'soldier',position,time:1}]});
  assert.equal(f.audio.stats.played,0);assert.equal(f.sources.length,0);
  f.audio.update(.1,{...f.options,events:[{type:'impact',kind:'soldier',position,hit:true,time:2}]});
  assert.equal(f.audio.stats.played,1);assert.equal(f.sources[0].buffer.duration,MILITARY_SOUND_DURATIONS.hitmarker);
});

test('vehicle defeats deepen the existing shell explosions and extend their resonant decay',t=>{
  const f=fixture(t);f.audio.unlock();
  for(const [kind,clip]of [['tank','impact'],['artillery','blast'],['helicopter','impact']]){
    f.context.advance(3);f.audio.update(.1,{...f.options,events:[{type:'destroyed',kind,unitId:kind,position:{x:0,y:0,z:0}}]});
    const source=f.sources.at(-1),samples=source.buffer.getChannelData(0);
    assert.equal(source.buffer.length,Math.ceil(MILITARY_SOUND_DURATIONS[clip]*MILITARY_AUDIO_RULES.sampleRate));
    assert.ok(source.playbackRate.value>.7&&source.playbackRate.value<.85,'wreck resonances are audibly lower than ordinary impacts');
    assert.ok(source.buffer.duration/source.playbackRate.value>source.buffer.duration*1.25,'existing reflected tail lasts longer');
    assert.ok(Array.from({length:MILITARY_AUDIO_RULES.variants},(_,variant)=>synthesizeMilitarySound(clip,{variant})).some(original=>original.every((value,index)=>value===samples[index])),'the same good impact recordings are reused unchanged');
  }
  assert.equal(f.audio.stats.played,3);assert.ok(f.audio.stats.buffers<=3,'destruction does not allocate a second explosion bank');
});

test('a fatal vehicle hit plays one deeper explosion and keeps its full slower decay',t=>{
  const f=fixture(t);f.audio.unlock();const position={x:0,y:0,z:0};
  f.audio.update(.1,{...f.options,events:[{type:'impact',kind:'tank',position,hit:true},{type:'destroyed',kind:'tank',unitId:'wreck',position}]});
  assert.equal(f.audio.stats.played,1,'the defeat takes priority over a coincident shell boom');assert.equal(f.audio.stats.voices,1);
  const source=f.sources[0];assert.ok(source.playbackRate.value<.85);
  f.context.advance(MILITARY_SOUND_DURATIONS.impact+.1);f.audio.update(.1,f.options);assert.equal(f.audio.stats.voices,1,'the original duration does not truncate the lower-pitched tail');
  f.context.advance(1);f.audio.update(.1,f.options);assert.equal(f.audio.stats.voices,0);assert.ok(source.stopped&&source.disconnected);
});

test('large battles keep vehicle destruction voices and reused sound memory bounded',t=>{
  const f=fixture(t);f.audio.unlock();
  for(let frame=0;frame<60;frame++){
    f.context.advance(.05);const events=Array.from({length:300},(_,index)=>({type:'destroyed',kind:['tank','artillery','helicopter'][index%3],unitId:`${frame}:${index}`,position:{x:index%8,y:0,z:0}}));
    f.audio.update(.05,{...f.options,events});assert.ok(f.audio.stats.voices<=MILITARY_AUDIO_RULES.maxVoices);
  }
  assert.ok(f.audio.stats.played>10);assert.ok(f.audio.stats.dropped>1000);
  assert.ok(f.audio.stats.buffers<=2*MILITARY_AUDIO_RULES.variants,'only the existing two explosion families are cached');
  assert.ok(f.audio.stats.bufferBytes<900000);f.context.advance(3);f.audio.update(.1,f.options);assert.equal(f.audio.stats.voices,0);
});

test('tank and artillery launch clips are distinct from their respective explosion clips',t=>{
  const f=fixture(t);f.audio.unlock();
  for(const [kind,launch,impact]of [['tank','cannon','impact'],['artillery','howitzer','blast']]){
    f.context.advance(2);f.audio.update(.1,{...f.options,events:[f.shot(kind)]});
    assert.equal(f.sources.at(-1).buffer.length,Math.ceil(MILITARY_SOUND_DURATIONS[launch]*MILITARY_AUDIO_RULES.sampleRate));
    f.context.advance(.1);f.audio.update(.1,{...f.options,events:[{type:'impact',kind,position:{x:0,y:0,z:0},hit:false}]});
    assert.equal(f.sources.at(-1).buffer.length,Math.ceil(MILITARY_SOUND_DURATIONS[impact]*MILITARY_AUDIO_RULES.sampleRate),'heavy shells explode even when they miss a unit');
  }
});

test('heavy impacts remain audible at the long-range targets without extending nearby bullet sounds',t=>{
  const f=fixture(t);f.audio.unlock();
  const camera=new PerspectiveCamera(60,1,.1,200);camera.position.set(0,2,0);camera.lookAt(0,1,95);camera.updateMatrixWorld(true);
  const position={x:0,y:1,z:95};
  f.audio.update(.1,{...f.options,camera,walkingWeight:1,events:[{type:'impact',kind:'artillery',position,time:1},{type:'impact',kind:'soldier',position,hit:true,time:1}]});
  assert.equal(f.audio.stats.played,1);assert.equal(f.audio.stats.culled,1);
  assert.equal(f.sources[0].buffer.duration,MILITARY_SOUND_DURATIONS.blast);
});

test('helicopter volleys use short capped machinegun cracks while heavy impacts retain priority',t=>{
  const f=fixture(t);f.audio.unlock();
  for(let frame=0;frame<40;frame++){
    f.context.advance(.075);
    const events=Array.from({length:24},(_,index)=>f.shot('helicopter',index%8,index+frame*24));
    if(frame===20)events.push({type:'impact',kind:'artillery',position:{x:0,y:0,z:0},time:frame});
    f.audio.update(.075,{...f.options,events});
    assert.ok(f.audio.stats.machinegunVoices<=MILITARY_AUDIO_RULES.maxMachineguns);
    assert.ok(f.audio.stats.voices<=MILITARY_AUDIO_RULES.maxVoices);
  }
  const machinegunSamples=Math.ceil(MILITARY_SOUND_DURATIONS.machinegun*MILITARY_AUDIO_RULES.sampleRate);
  assert.equal(f.sources.filter(source=>source.buffer.length===machinegunSamples).length,40,'one actual round can sound every 75ms without a synthetic burst backlog');
  assert.ok(f.sources.some(source=>source.buffer.duration===MILITARY_SOUND_DURATIONS.blast));
  assert.equal(f.sources.filter(source=>source.buffer.duration===MILITARY_SOUND_DURATIONS.rocket).length,0);
  assert.ok(f.audio.stats.dropped>800);f.audio.setMuted(true);assert.equal(f.audio.stats.machinegunVoices,0);
});

test('pause, mute and tab hiding stop current voices and discard sounds until resumed',async t=>{
  const f=fixture(t);f.audio.unlock();f.audio.update(.1,{...f.options,events:[f.shot()]});assert.equal(f.audio.stats.voices,1);
  f.audio.update(.1,{...f.options,paused:true,events:[f.shot('artillery')]});assert.equal(f.audio.stats.voices,0);assert.equal(f.context.state,'suspended');assert.equal(f.audio.stats.played,1);
  await Promise.resolve();await Promise.resolve();f.audio.update(.1,f.options);await Promise.resolve();f.audio.update(.1,f.options);assert.equal(f.audio.stats.played,1);
  f.context.advance(1);f.audio.update(.1,{...f.options,events:[f.shot()]});assert.equal(f.audio.stats.played,2);
  f.document.hidden=true;f.document.dispatch('visibilitychange');assert.equal(f.audio.stats.voices,0);assert.equal(f.context.state,'suspended');f.audio.update(.1,{...f.options,events:[f.shot('artillery')]});
  f.audio.setMuted(true);assert.equal(f.audio.stats.muted,true);const button=f.parent.children.find(child=>child.className==='military-audio-toggle');assert.equal(button.getAttribute('aria-pressed'),'true');assert.equal(button.getAttribute('aria-label'),'Unmute combat sounds');
  f.document.hidden=false;f.document.dispatch('visibilitychange');f.window.dispatch('pointerdown');assert.equal(f.context.state,'suspended');assert.equal(f.audio.stats.played,2);
  f.audio.setMuted(false);await Promise.resolve();await Promise.resolve();f.audio.update(.1,f.options);assert.equal(f.audio.stats.played,2);
});

test('only two nearby helicopters sustain rotor loops, then fade out on the map',t=>{
  const f=fixture(t);f.audio.unlock();const units=Array.from({length:150},(_,i)=>({id:`heli-${i}`,kind:'helicopter',hp:18,x:i<3?i*4:200+i,y:5,z:0}));
  f.audio.update(.5,{...f.options,walkingWeight:1,units});assert.equal(f.audio.stats.rotorVoices,2);assert.equal(f.audio.stats.played,2);
  assert.ok(f.sources.every(source=>source.loop&&source.loopStart===0&&source.loopEnd===source.buffer.duration));
  const buffers=f.audio.stats.buffers,sources=f.sources.slice(),nodes=f.nodes.length;
  for(let frame=0;frame<600;frame++){f.context.advance(1/60);f.audio.update(1/60,{...f.options,walkingWeight:1,units});}
  assert.equal(f.audio.stats.rotorVoices,2);assert.deepEqual(f.sources,sources);assert.equal(f.nodes.length,nodes);assert.equal(f.audio.stats.buffers,buffers,'steady rotors never allocate fresh recordings or nodes');
  f.audio.update(.1,{...f.options,walkingWeight:0,mapBlend:1,units});assert.equal(f.audio.stats.rotorVoices,2,'leaving ground view fades instead of cutting the loop');
  assert.ok(sources.every(source=>source.connected[0].gain.value===0));
  f.context.advance(.5);f.audio.update(.1,{...f.options,walkingWeight:0,mapBlend:1,units});assert.equal(f.audio.stats.rotorVoices,0);assert.equal(f.audio.stats.played,2,'the map does not hum with every distant helicopter');
  assert.ok(sources.every(source=>source.stopped&&source.disconnected));
});

test('rotor recordings have a continuous periodic seam and no snippet-shaped volume dip',()=>{
  for(const sampleRate of [8000,24000,48000])for(let variant=0;variant<3;variant++){
    const samples=synthesizeMilitarySound('rotor',{sampleRate,variant});let maxStep=0;
    for(let i=1;i<samples.length;i++)maxStep=Math.max(maxStep,Math.abs(samples[i]-samples[i-1]));
    assert.ok(Math.abs(samples[0]-samples.at(-1))<=maxStep,'the wrap is no larger than an ordinary waveform step');
    const energies=[];for(let start=0;start<samples.length;start+=Math.floor(sampleRate/10)){
      let energy=0;const end=Math.min(samples.length,start+Math.floor(sampleRate/10));
      for(let i=start;i<end;i++)energy+=samples[i]**2;energies.push(energy/(end-start));
    }
    assert.ok(Math.min(...energies)>.004,'every part of the loop carries rotor body');
    assert.ok(Math.max(...energies)/Math.min(...energies)<2,'start/end segments do not fade in and out');
  }
});

test('persistent rotor routing smoothly follows distance and stereo position through the shared limiter',t=>{
  const f=fixture(t);f.audio.unlock();const unit={id:'nearby',kind:'helicopter',hp:18,x:-6,y:5,z:0};
  f.audio.update(.1,{...f.options,walkingWeight:1,units:[unit]});
  const source=f.sources[0],gain=source.connected[0],pan=gain.connected[0],compressor=pan.connected[0],master=compressor.connected[0];
  assert.ok(gain.gain.value>0&&pan.pan.value<0);assert.equal(master.connected[0],f.context.destination);
  assert.equal(master.gain.value,MILITARY_AUDIO_RULES.masterGain);const firstGain=gain.gain.value;
  unit.x=20;f.context.advance(.1);f.audio.update(.1,{...f.options,walkingWeight:1,units:[unit]});
  assert.equal(f.sources.length,1);assert.ok(pan.pan.value>0&&gain.gain.value<firstGain);
  assert.ok(gain.gain.automation.filter(event=>event.type==='target').every(event=>event.constant>0));
  assert.ok(pan.pan.automation.filter(event=>event.type==='target').every(event=>event.constant>0));
  f.document.hidden=true;f.document.dispatch('visibilitychange');assert.equal(f.audio.stats.rotorVoices,0);assert.equal(source.stopped,true);assert.equal(source.disconnected,true);
});

test('the controlled nearby rotor stays steady when tight sights or camera rotation hide its aircraft',t=>{
  const f=fixture(t);f.audio.unlock();const unit={id:'controlled-helicopter',kind:'helicopter',hp:18,x:0,y:5,z:0};
  const camera=new PerspectiveCamera(35,1,.1,100);camera.position.set(0,7,-2);camera.lookAt(0,5,5);camera.updateMatrixWorld(true);
  const options={...f.options,camera,walkingWeight:1,units:[unit]};f.audio.update(.1,options);
  const source=f.sources[0],gain=source.connected[0],pan=gain.connected[0],initial=gain.gain.value;
  assert.ok(initial>0);assert.equal(pan.pan.value,0);
  camera.lookAt(0,7,-12);camera.updateMatrixWorld(true);
  for(let frame=0;frame<120;frame++){f.context.advance(1/60);f.audio.update(1/60,options);}
  assert.equal(f.sources.length,1);assert.equal(f.audio.stats.rotorVoices,1);assert.equal(source.stopped,false);
  assert.equal(gain.gain.value,initial,'camera occlusion never attenuates the aircraft around the listener');assert.equal(pan.pan.value,0);
});

test('mute, pause and disposal release continuous rotor nodes immediately',t=>{
  for(const action of ['mute','pause','dispose']){
    const f=fixture(t),options={...f.options,walkingWeight:1,units:[{id:'nearby',kind:'helicopter',hp:18,x:0,y:5,z:0}]};
    f.audio.unlock();f.audio.update(.1,options);assert.equal(f.audio.stats.rotorVoices,1);const source=f.sources[0];
    if(action==='mute')f.audio.setMuted(true);else if(action==='pause')f.audio.update(.1,{...options,paused:true});else f.audio.dispose();
    assert.equal(f.audio.stats.voices,0);assert.equal(f.audio.stats.rotorVoices,0);assert.ok(source.stopped&&source.disconnected);
  }
});

test('explosive recordings put their weight in bass and retain a decaying reflected tail',()=>{
  const bassRatio=kind=>{const samples=synthesizeMilitarySound(kind),a=1-Math.exp(-Math.PI*2*180/24000);let low=0,bass=0,total=0,tail=0;
    for(let i=0;i<samples.length;i++){low+=(samples[i]-low)*a;bass+=low*low;total+=samples[i]**2;if(i>24000*.4)tail+=samples[i]**2;}
    return{ratio:bass/total,tail,head:total-tail};};
  const rifle=bassRatio('rifle');
  for(const kind of ['impact','blast']){const sound=bassRatio(kind);assert.ok(sound.ratio>.5,`${kind} has a low-frequency body`);assert.ok(sound.ratio>rifle.ratio*2);assert.ok(sound.tail>.1,`${kind} retains an audible reflected decay`);assert.ok(sound.tail<sound.head,'the tail never swells beyond the initial impact');}
});

test('launches separate the quick tank report from slower artillery pressure and short hit feedback',()=>{
  const envelope=kind=>{
    const samples=synthesizeMilitarySound(kind),energy=samples.reduce((sum,n)=>sum+n*n,0);let sum=0,median=0,tail=0;
    for(let i=0;i<samples.length;i++){sum+=samples[i]**2;if(!median&&sum>=energy*.5)median=i/24000;if(i>24000*.3)tail+=samples[i]**2;}
    return{median,tail:tail/energy};
  };
  assert.ok(envelope('howitzer').median>envelope('cannon').median*1.5,'artillery has a slower pressure envelope');
  for(const kind of ['cannon','howitzer'])assert.ok(envelope(kind).tail<.025,'launches avoid the long explosive rumble');
  assert.ok(envelope('hitmarker').median<.02);assert.ok(MILITARY_SOUND_DURATIONS.hitmarker<.1);
});

test('disposing the audio layer closes its context, removes UI/listeners and stops every source',t=>{
  const f=fixture(t);f.audio.unlock();f.audio.update(.1,{...f.options,events:[f.shot()]});f.audio.dispose();f.audio.dispose();assert.equal(f.context.closes,1);assert.equal(f.audio.stats.voices,0);assert.equal(f.audio.stats.buffers,0);assert.equal(f.parent.children.length,1);assert.equal(f.audio.stats.disposed,true);
  for(const target of [f.window,f.document])for(const listeners of target.listeners.values())assert.equal(listeners.size,0);
  assert.ok(f.sources.every(source=>source.stopped&&source.disconnected));f.window.dispatch('pointerdown');f.audio.update(.1,{...f.options,events:[f.shot()]});assert.equal(f.audio.stats.played,1);
});

test('M mute works under pointer lock while ignoring editing, modifiers and repeats',t=>{
  const f=fixture(t);let prevented=0,stopped=0;const key={key:'m',code:'KeyM',preventDefault(){prevented++;},stopPropagation(){stopped++;}};
  f.window.dispatch('keydown',key);assert.equal(f.audio.stats.muted,true);assert.equal(f.created,0);assert.equal(prevented,1);assert.equal(stopped,0,'other game handlers retain their normal event flow');
  for(const extra of [{repeat:true},{metaKey:true},{ctrlKey:true},{altKey:true},{shiftKey:true},{target:{tagName:'INPUT'}},{target:{isContentEditable:true}}])f.window.dispatch('keydown',{...key,...extra});
  assert.equal(f.audio.stats.muted,true);assert.equal(prevented,1);
  f.window.dispatch('keydown',key);assert.equal(f.audio.stats.muted,false);assert.equal(f.created,1);assert.equal(prevented,2);
  const button=f.parent.children.find(child=>child.className==='military-audio-toggle');assert.equal(button.getAttribute('aria-keyshortcuts'),'M');assert.equal(button.title,'Mute combat sounds · M');
});

test('sound prewarming compiles one clip per idle turn and cancels for pause, mute and teardown',async t=>{
  const f=fixture(t);assert.equal(f.idle.size,0);f.audio.unlock();await Promise.resolve();await Promise.resolve();
  assert.equal(f.idle.size,1);assert.equal(f.audio.stats.buffers,0);
  f.flushIdle(2);assert.equal(f.audio.stats.buffers,0,'busy frames defer synthesis');assert.equal(f.idle.size,1);
  f.flushIdle();assert.equal(f.audio.stats.buffers,1);assert.equal(f.idle.size,1);assert.equal(f.audio.stats.played,0,'prewarming never starts audio');
  f.audio.update(0,{...f.options,paused:true});assert.equal(f.idle.size,0);
  await Promise.resolve();await Promise.resolve();f.audio.update(.1,f.options);await Promise.resolve();await Promise.resolve();assert.equal(f.idle.size,1);
  f.audio.setMuted(true);assert.equal(f.idle.size,0);f.audio.setMuted(false);await Promise.resolve();await Promise.resolve();
  const clips=Object.keys(MILITARY_SOUND_DURATIONS).length*MILITARY_AUDIO_RULES.variants;
  for(let i=0;i<clips;i++)f.flushIdle();assert.equal(f.audio.stats.buffers,clips);assert.equal(f.idle.size,0);assert.ok(f.audio.stats.bufferBytes<2500000);
  f.audio.dispose();assert.equal(f.idle.size,0);assert.equal(f.audio.stats.buffers,0);
});

test('globe audio uses physical distance and projected sphere positions across the longitude seam',async()=>{
  const {surfacePoint,surfaceFrame,surfaceOffset}=await import('../src/world-surface.js');
  const world={surface:{type:'sphere',radius:1600,complete:true,origin:{longitude:0,latitude:0},projection:{type:'equirectangular',radius:1600,centralLongitude:0,centralLatitude:0}}};
  const focus={x:Math.PI*1600-2,y:0,z:-1200},position={...surfaceOffset(world,focus.x,focus.z,10,0),y:0};
  const origin=surfacePoint(world,focus.x,0,focus.z),frame=surfaceFrame(world,focus.x,focus.z),camera=new PerspectiveCamera(60,1,.1,200);
  camera.up.set(0,1,0).transformDirection(frame);camera.position.copy(new Vector3(0,12,20).applyMatrix4(frame)).add(origin);camera.lookAt(origin);camera.updateMatrixWorld(true);
  const placement=militaryAudioPlacement(position,{world,camera,focus,walkingWeight:1});
  assert.ok(placement);assert.ok(Math.abs(placement.distance-10)<1e-6);assert.ok(placement.gain>0);assert.ok(placement.visible);
});

test('helix missiles use rocket launches and heavy impacts while ordinary helicopter bullets stay unchanged',t=>{
  const f=fixture(t);f.audio.unlock();
  f.audio.update(.1,{...f.options,events:[{...f.shot('helicopter'),projectile:'helix',ability:'helix'}]});
  assert.equal(f.sources.at(-1).buffer.length,Math.ceil(MILITARY_SOUND_DURATIONS.rocket*MILITARY_AUDIO_RULES.sampleRate));
  f.context.advance(.2);f.audio.update(.1,{...f.options,events:[{type:'impact',kind:'helicopter',projectile:'helix',position:{x:0,y:0,z:0}}]});
  assert.equal(f.sources.at(-1).buffer.length,Math.ceil(MILITARY_SOUND_DURATIONS.impact*MILITARY_AUDIO_RULES.sampleRate));
  f.context.advance(.2);f.audio.update(.1,{...f.options,events:[f.shot('helicopter')]});
  assert.equal(f.sources.at(-1).buffer.duration,MILITARY_SOUND_DURATIONS.machinegun);
});

test('bombs release with a quiet mechanical thud and use heavy ground explosions',t=>{
  const f=fixture(t);f.audio.unlock();
  f.audio.update(.1,{...f.options,events:[{...f.shot('helicopter'),projectile:'bomb',muzzle:false}]});
  const release=f.sources.at(-1);assert.equal(release.buffer.duration,MILITARY_SOUND_DURATIONS.cannon);
  assert.ok(release.playbackRate.value>1.2);assert.ok(release.connected[0].gain.value<.12,'drop release is quieter than a gunshot');
  f.context.advance(.5);f.audio.update(.1,{...f.options,events:[{type:'impact',kind:'helicopter',projectile:'bomb',position:{x:0,y:0,z:0}}]});
  assert.equal(f.sources.at(-1).buffer.length,Math.ceil(MILITARY_SOUND_DURATIONS.impact*MILITARY_AUDIO_RULES.sampleRate));
  f.context.advance(.1);f.audio.update(.1,{...f.options,events:[{type:'ram-impact',kind:'tank',position:{x:0,y:0,z:0}}]});
  assert.equal(f.sources.at(-1).buffer.length,Math.ceil(MILITARY_SOUND_DURATIONS.impact*MILITARY_AUDIO_RULES.sampleRate));assert.ok(f.sources.at(-1).playbackRate.value>1);
});

test('ram rush uses one continuous engine loop whose weight and pitch follow actual movement',t=>{
  const f=fixture(t);f.audio.unlock();
  const tank={id:'controlled-tank',kind:'tank',hp:60,humanControlled:true,abilityActiveUntil:4,x:0,y:0,z:0,speed:5};
  const options={...f.options,walkingWeight:1,controlledUnit:tank,simulationTime:1};
  f.audio.update(.1,options);assert.equal(f.audio.stats.rushVoices,1);assert.equal(f.audio.stats.played,1);
  const source=f.sources[0],gain=source.connected[0],initialGain=gain.gain.value,initialRate=source.playbackRate.value,nodeCount=f.nodes.length;
  assert.equal(source.loop,true);assert.equal(source.buffer.duration,MILITARY_SOUND_DURATIONS.rush);
  tank.speed=28;f.context.advance(.1);f.audio.update(.1,options);
  assert.ok(gain.gain.value>initialGain*2);assert.ok(source.playbackRate.value>initialRate);
  assert.ok(source.playbackRate.automation.some(event=>event.type==='target'&&event.constant>0));
  for(let frame=0;frame<120;frame++){f.context.advance(1/60);f.audio.update(1/60,options);}
  assert.equal(f.sources.length,1);assert.equal(f.nodes.length,nodeCount);assert.equal(f.audio.stats.buffers,1,'steady rushing reuses its recording and nodes');
  tank.speed=0;f.context.advance(.1);f.audio.update(.1,options);
  assert.ok(gain.gain.value<initialGain);assert.ok(source.playbackRate.value<initialRate,'being blocked lowers tread noise and revs');
  assert.ok(gain.gain.automation.every(event=>event.type!=='target'||event.constant>0));
});

test('rush audio fades out on expiry, death, relinquishing control and map switching',t=>{
  for(const reason of ['expiry','death','unpossess','other-body','map']){
    const f=fixture(t);f.audio.unlock();
    const tank={id:'controlled-tank',kind:'tank',hp:60,humanControlled:true,abilityActiveUntil:4,x:0,y:0,z:0,speed:28};
    const options={...f.options,walkingWeight:1,controlledUnit:tank,simulationTime:1};f.audio.update(.1,options);
    const source=f.sources[0];
    if(reason==='expiry')options.simulationTime=4;
    if(reason==='death')tank.hp=0;
    if(reason==='unpossess')tank.humanControlled=false;
    if(reason==='other-body')options.controlledUnit={...tank,kind:'soldier'};
    if(reason==='map')Object.assign(options,{walkingWeight:0,mapBlend:1});
    f.context.advance(.1);f.audio.update(.1,options);
    assert.equal(f.audio.stats.rushVoices,1,'a short fade prevents switching clicks');assert.equal(source.connected[0].gain.value,0);
    f.context.advance(MILITARY_AUDIO_RULES.rushFade+.01);f.audio.update(.1,options);
    assert.equal(f.audio.stats.rushVoices,0);assert.ok(source.stopped&&source.disconnected);
  }
});

test('mute, hidden, pause and disposal immediately release the rush loop',t=>{
  for(const reason of ['mute','hidden','pause','dispose']){
    const f=fixture(t);f.audio.unlock();
    const options={...f.options,walkingWeight:1,simulationTime:1,controlledUnit:{id:'controlled-tank',kind:'tank',hp:60,humanControlled:true,abilityActiveUntil:4,x:0,y:0,z:0,speed:28}};
    f.audio.update(.1,options);const source=f.sources[0];assert.equal(f.audio.stats.rushVoices,1);
    if(reason==='mute')f.audio.setMuted(true);
    if(reason==='hidden'){f.document.hidden=true;f.document.dispatch('visibilitychange');}
    if(reason==='pause')f.audio.update(.1,{...options,paused:true});
    if(reason==='dispose')f.audio.dispose();
    assert.equal(f.audio.stats.rushVoices,0);assert.equal(f.audio.stats.voices,0);assert.ok(source.stopped&&source.disconnected);
  }
});

test('rush loop is seamless, bass-heavy and has no silent gaps',()=>{
  for(const sampleRate of [8000,24000,48000]){
    const samples=synthesizeMilitarySound('rush',{sampleRate});let maxStep=0,total=0,bass=0,low=0;
    const a=1-Math.exp(-Math.PI*2*180/sampleRate),energies=[];
    for(let i=0;i<samples.length;i++){if(i)maxStep=Math.max(maxStep,Math.abs(samples[i]-samples[i-1]));low+=(samples[i]-low)*a;bass+=low*low;total+=samples[i]**2;}
    for(let start=0;start<samples.length;start+=sampleRate/10){let energy=0;for(let i=start;i<start+sampleRate/10;i++)energy+=samples[i]**2;energies.push(energy/(sampleRate/10));}
    assert.ok(Math.abs(samples[0]-samples.at(-1))<=maxStep,'seam remains an ordinary waveform step');
    assert.ok(bass/total>.6,'engine weight sits below 180 Hz');assert.ok(Math.min(...energies)>.04,'every tenth of a second carries engine body');
    assert.ok(Math.max(...energies)/Math.min(...energies)<2,'there is no repeated rise-and-fall recording envelope');
  }
});
