import {Vector3} from 'three';
import {surfaceDistance,surfacePoint} from './world-surface.js';

export const MILITARY_AUDIO_RULES=Object.freeze({sampleRate:24000,variants:3,maxVoices:16,maxMachineguns:4,maxStartsPerFrame:6,maxEventsPerFrame:128,masterGain:.32,maxRotors:2,rotorFade:.4,rushFade:.3});
export const MILITARY_SOUND_DURATIONS=Object.freeze({rifle:.26,machinegun:.13,cannon:.46,howitzer:.72,rocket:.55,ricochet:.18,hitmarker:.075,impact:1.35,blast:1.65,rotor:.8,rush:1});
const GAIN={rifle:.58,machinegun:.35,cannon:.72,howitzer:.76,rocket:.52,ricochet:.16,hitmarker:.32,impact:.80,blast:.85,rotor:.15,rush:.42};
const GAP={rifle:.025,machinegun:.045,cannon:.055,howitzer:.08,rocket:.055,ricochet:.035,hitmarker:.035,impact:.055,blast:.08,rotor:0,rush:0};
const HEAVY=new Set(['cannon','howitzer','impact','blast']);
const TAU=Math.PI*2,clamp=(value,min=0,max=1)=>Math.max(min,Math.min(max,value));
const finitePoint=point=>Number.isFinite(point?.x)&&Number.isFinite(point?.z);
const seedHash=value=>{let result=2166136261;for(const c of String(value)){result^=c.charCodeAt(0);result=Math.imul(result,16777619);}return result>>>0;};
const decay=(time,seconds)=>time<0?0:Math.exp(-time/seconds)*(1-Math.exp(-time/.0012));
let rememberedMuted=false;

function synthesizeRotor(sampleRate,variant){
  const count=Math.ceil(MILITARY_SOUND_DURATIONS.rotor*sampleRate),samples=new Float32Array(count);
  const lowA=1-Math.exp(-TAU*110/sampleRate),midA=1-Math.exp(-TAU*850/sampleRate),dcA=1-Math.exp(-TAU*18/sampleRate);
  let low=0,mid=0,dc=0;
  // Preserve the original filtered-noise chop and 70 Hz engine body. The
  // 0.8-second loop holds 14 whole rotor cycles; warming the repeating noise
  // through the filters first closes the seam without a fade or silent gap.
  for(let cycle=0;cycle<2;cycle++){
    let seed=seedHash(`rotor:${variant}`);
    for(let i=0;i<count;i++){
      seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
      const t=i/sampleRate,n=(seed>>>0)/2147483648-1,chop=(.5+.5*Math.sin(TAU*17.5*t))**5;
      low+=(n-low)*lowA;mid+=(n-mid)*midA;
      const signal=(mid*1.9+low*1.6)*(.15+.85*chop)+Math.sin(TAU*70*t)*.075*(.4+.6*chop);
      dc+=(signal-dc)*dcA;if(cycle===1)samples[i]=Math.tanh((signal-dc)*1.5)*.82;
    }
  }
  return samples;
}

function synthesizeRush(sampleRate,variant){
  const count=Math.ceil(MILITARY_SOUND_DURATIONS.rush*sampleRate),samples=new Float32Array(count);
  const lowA=1-Math.exp(-TAU*145/sampleRate),gritA=1-Math.exp(-TAU*620/sampleRate),noiseGain=Math.sqrt(sampleRate/24000);let low=0,grit=0;
  // Whole-cycle engine harmonics and repeating filtered tread noise make a
  // seamless mechanical growl. Runtime speed changes pitch without new nodes.
  for(let cycle=0;cycle<2;cycle++){
    let seed=seedHash(`rush:${variant}`);
    for(let i=0;i<count;i++){
      seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
      const t=i/sampleRate,n=(seed>>>0)/2147483648-1,pulse=(.5+.5*Math.sin(TAU*12*t))**3;
      low+=(n-low)*lowA;grit+=(n-grit)*gritA;
      const engine=Math.sin(TAU*42*t)*.28+Math.sin(TAU*84*t)*.13+Math.sin(TAU*126*t)*.045;
      const signal=engine*(.82+.18*Math.sin(TAU*3*t))+(low*2.5+(grit-low)*.65)*(.45+.55*pulse)*noiseGain;
      if(cycle===1)samples[i]=Math.tanh(signal*1.65)*.78;
    }
  }
  return samples;
}

/** Original, deterministic mono recordings synthesized from noise and decaying
 * resonances. No downloaded audio, oscillators per shot, or external assets. */
export function synthesizeMilitarySound(kind,{sampleRate=MILITARY_AUDIO_RULES.sampleRate,variant=0}={}){
  if(!Object.hasOwn(MILITARY_SOUND_DURATIONS,kind))throw new TypeError(`Unknown military sound: ${kind}`);
  if(!Number.isFinite(sampleRate)||sampleRate<8000||sampleRate>96000)throw new RangeError('Audio sample rate must be 8–96 kHz');
  if(kind==='rotor')return synthesizeRotor(sampleRate,variant);
  if(kind==='rush')return synthesizeRush(sampleRate,variant);
  // Preserve the former cannon/howitzer recordings exactly as shell impacts.
  const seedKind=kind==='impact'?'cannon':kind==='blast'?'howitzer':kind;
  let seed=seedHash(`${seedKind}:${variant}`),low=0,mid=0,high=0,dc=0;
  const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/2147483648-1;};
  const duration=MILITARY_SOUND_DURATIONS[kind],samples=new Float32Array(Math.ceil(duration*sampleRate));
  const lowA=1-Math.exp(-TAU*90/sampleRate),midA=1-Math.exp(-TAU*750/sampleRate),highA=1-Math.exp(-TAU*4500/sampleRate),dcA=1-Math.exp(-TAU*12/sampleRate);
  const pitch=1+((Math.abs(Math.trunc(variant))%3)-1)*.055;
  for(let i=0;i<samples.length;i++){
    const t=i/sampleRate,n=random();low+=(n-low)*lowA;mid+=(n-mid)*midA;high+=(n-high)*highA;
    let signal=0;
    if(kind==='rifle'){
      // A broadband muzzle crack, short chesty body and a quieter action
      // click read as a bullet shot rather than a pitched sci-fi chirp.
      signal=(n-mid)*1.65*decay(t,.0038)+(high-low)*1.2*decay(t,.014)+mid*1.8*decay(t,.032);
      signal+=Math.sin(TAU*165*pitch*t)*.16*decay(t,.027)+(high-mid)*.20*decay(t-.028,.008);
    }else if(kind==='machinegun'){
      signal=(n-mid)*1.45*decay(t,.003)+(high-low)*1.25*decay(t,.010)+mid*1.7*decay(t,.020);
      signal+=Math.sin(TAU*190*pitch*t)*.12*decay(t,.019)+(high-mid)*.15*decay(t-.021,.006);
    }else if(kind==='cannon'){
      // Fast, dense barrel report followed by a brief pressure jet and breech
      // clack. The long sub-bass rumble belongs to the distant impact instead.
      const pressure=(1-Math.exp(-t/.0025))*Math.exp(-t/.043);
      signal=(n-mid)*1.35*decay(t,.0032)+(mid-low)*2.4*pressure+low*3.2*decay(t,.065);
      signal+=Math.sin(TAU*pitch*(72*t+2.5*(1-Math.exp(-t/.04))))*.48*decay(t,.055);
      signal+=(high-mid)*.75*decay(t-.012,.024)+(mid-low)*.45*decay(t-.082,.011);
    }else if(kind==='howitzer'){
      // A slower, weighty pneumatic launch: pressure builds through the tube,
      // the shell rushes clear, and the carriage answers with a dull clack.
      const pressure=(1-Math.exp(-t/.019))*Math.exp(-t/.10);
      signal=(mid-low)*3.1*pressure+low*4.2*pressure+(n-high)*.3*decay(t,.006);
      signal+=Math.sin(TAU*pitch*(53*t+2.1*(1-Math.exp(-t/.075))))*.55*pressure;
      signal+=(high-mid)*.65*decay(t-.038,.055)+(mid-low)*.55*decay(t-.17,.022);
    }else if(kind==='impact'){
      signal=(n-mid)*.65*decay(t,.006)+(low*7+mid*.8)*decay(t,.34);
      signal+=(Math.sin(TAU*48*pitch*t)*.58+Math.sin(TAU*83*pitch*t)*.21)*decay(t,.24);
      signal+=(mid-low)*.5*decay(t-.045,.18);
    }else if(kind==='blast'){
      signal=(n-mid)*.5*decay(t,.008)+(low*8+mid*.7)*decay(t,.43);
      signal+=(Math.sin(TAU*38*pitch*t)*.65+Math.sin(TAU*67*pitch*t)*.22)*decay(t,.31);
      signal+=(mid-low)*.45*decay(t-.065,.24);
    }else if(kind==='rocket'){
      signal=high*1.4*decay(t,.022)+(high-mid)*.9*(1-Math.exp(-t/.018))*Math.exp(-t/.12)+low*2.4*decay(t,.11);
    }else if(kind==='ricochet'){
      signal=(n-mid)*.85*decay(t,.014)+Math.sin(TAU*1320*pitch*t)*.12*decay(t,.035)+Math.sin(TAU*2070*pitch*t)*.06*decay(t,.025);
    }else if(kind==='hitmarker'){
      // Dry two-part tick confirms a real infantry hit, without an explosion
      // or a ringing metallic ricochet on every missed round.
      signal=(high-mid)*1.2*decay(t,.006)+Math.sin(TAU*1760*pitch*t)*.30*decay(t,.007);
      signal+=(high-mid)*.7*decay(t-.013,.005)+Math.sin(TAU*2380*pitch*t)*.16*decay(t-.013,.005);
    }
    dc+=(signal-dc)*dcA;samples[i]=signal-dc;
  }
  // Bake subdued early reflections into each immutable recording. There is
  // no per-voice convolution, delay graph or long feedback tail at runtime.
  const heavy=HEAVY.has(kind);
  const launch=kind==='cannon'||kind==='howitzer';
  const taps=kind==='hitmarker'?[]:launch?[[.027,.12],[.056,.06]]:heavy?[[.043,.24],[.079,.18],[.127,.13],[.193,.09],[.277,.05]]:[[.023,.16],[.047,.09],[.083,.04]];
  const dry=samples.slice();let reflection=0;const damp=1-Math.exp(-TAU*(heavy?950:2300)/sampleRate);
  for(let i=0;i<dry.length;i++){reflection+=(dry[i]-reflection)*damp;dry[i]=reflection;}
  for(const [seconds,gain]of taps){const delay=Math.round(seconds*sampleRate);for(let i=delay;i<samples.length;i++)samples[i]+=dry[i-delay]*gain;}
  for(let i=0;i<samples.length;i++){
    const t=i/sampleRate,fade=Math.max(0,Math.min(1,t/.0005,(duration-t)/.035));
    samples[i]=Math.tanh(samples[i]*1.15)*.80*fade;
  }
  samples[0]=samples[samples.length-1]=0;return samples;
}

const worldPoint=new Vector3(),viewPoint=new Vector3(),screenPoint=new Vector3();
/** Focus-relative distance keeps the strategy camera from sounding hundreds
 * of metres above the board. Ground view retains nearby off-screen warnings. */
export function militaryAudioPlacement(position,{camera,root,focus,world,walkingWeight=0,mapBlend=0,visibleOnly=false,audibleRange,nearFieldRadius=0}={}){
  if(!finitePoint(position)||!camera||!finitePoint(focus))return null;
  const walking=walkingWeight>.5,range=Number.isFinite(audibleRange)&&audibleRange>0?audibleRange:walking?62:mapBlend>.5?180:110;
  const distance=Math.hypot(surfaceDistance(world,position,focus),((position.y??0)-(focus.y??0))*.35);
  if(distance>=range)return null;
  surfacePoint(world,position.x,position.y??0,position.z,worldPoint);if(root?.matrixWorld)worldPoint.applyMatrix4(root.matrixWorld);
  viewPoint.copy(worldPoint).applyMatrix4(camera.matrixWorldInverse);screenPoint.copy(worldPoint).project(camera);
  const visible=screenPoint.z>=-1&&screenPoint.z<=1&&Math.abs(screenPoint.x)<1.12&&Math.abs(screenPoint.y)<1.12;
  if(!visible&&(visibleOnly||!walking||distance>28))return null;
  const scale=camera.isOrthographicCamera?Math.max(1,(camera.right-camera.left)/camera.zoom*.5):Math.max(4,Math.abs(viewPoint.z)*.8);
  const nearField=walking&&distance<nearFieldRadius;
  const pan=nearField?0:clamp(viewPoint.x/scale,-.85,.85),distanceGain=(1-distance/range)**2;
  return{pan,distance,visible,gain:distanceGain*(walking?1:mapBlend>.5?.40:.64)*(visible||nearField?1:.4)};
}

const CSS=`.military-audio-toggle{position:absolute;z-index:13;right:max(18px,env(safe-area-inset-right));top:66px;display:grid;place-items:center;width:34px;height:32px;box-sizing:border-box;padding:5px;border:1px solid #b89d6180;border-radius:4px;background:var(--hud-panel,#183c3e);color:var(--hud-ink,#f0f0dc);cursor:pointer;pointer-events:auto;touch-action:manipulation}.military-audio-toggle[data-embedded=true]{position:relative;inset:auto;margin:8px auto 0}.military-audio-toggle:hover{background:#315856}.military-audio-toggle:focus-visible{outline:2px solid #f0d58d;outline-offset:3px}.military-audio-toggle:active{background:#40786c}.military-audio-toggle svg{width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}.military-audio-toggle[data-muted=true]{color:#b8ccc2}.military-audio-toggle[data-muted=true] .military-audio-waves,.military-audio-toggle[data-muted=false] .military-audio-slash{display:none}.military-audio-toggle:disabled{opacity:.5;cursor:default}@media(max-width:700px){.military-audio-toggle{right:9px}}`;

/** One bounded event-driven sound mixer. Context creation/resume occurs only
 * after a user gesture. Hidden, muted and paused frames discard new events;
 * they never create a backlog to play when the listener returns. */
export function createMilitaryAudio({canvas,parent=canvas?.parentElement,controlsParent,contextFactory,world,muted=rememberedMuted}={}){
  const document=canvas?.ownerDocument??globalThis.document,window=document?.defaultView??globalThis;
  const AudioContextType=window.AudioContext??window.webkitAudioContext;
  const supported=!!contextFactory||typeof AudioContextType==='function';
  const makeContext=contextFactory??(()=>new AudioContextType({latencyHint:'interactive'}));
  let context=null,compressor=null,master=null,disposed=false,unlocked=false,paused=false,resuming=false,suspending=false;
  let clock=0,nextRotorScan=0,rotorVoices=0,machinegunVoices=0,warmHandle=null,warmIndex=0;
  const voices=new Set(),buffers=new Map(),lastKind=new Map(),listeners=[],candidates=[];
  const rotorSlots=Array.from({length:MILITARY_AUDIO_RULES.maxRotors},()=>({unit:null,voice:null,silentSince:null}));
  const rushSlot={unit:null,voice:null,silentSince:null};
  const warmJobs=Array.from({length:MILITARY_AUDIO_RULES.variants},(_,variant)=>Object.keys(MILITARY_SOUND_DURATIONS).map(kind=>({kind,variant}))).flat();
  const nativeIdle=typeof window.requestIdleCallback==='function';
  const requestIdle=nativeIdle?fn=>window.requestIdleCallback(fn):fn=>setTimeout(()=>fn({timeRemaining:()=>8}),48);
  const cancelIdle=nativeIdle?id=>window.cancelIdleCallback(id):id=>clearTimeout(id);
  const totals={played:0,dropped:0,culled:0,peakVoices:0,failures:0};
  let toggle=null,style=null;
  function listen(target,name,handler,options){target?.addEventListener(name,handler,options);listeners.push(()=>target?.removeEventListener(name,handler,options));}
  if(document?.createElement&&parent){
    style=document.createElement('style');style.textContent=CSS;parent.append(style);
    toggle=document.createElement('button');toggle.type='button';toggle.className='military-audio-toggle';toggle.dataset.embedded=String(!!controlsParent);
    toggle.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m11 5-5 4H3v6h3l5 4Z"/><path class="military-audio-waves" d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/><path class="military-audio-slash" d="m15 9 6 6m0-6-6 6"/></svg>';
    (controlsParent??parent).append(toggle);
    listen(toggle,'click',event=>{event.stopPropagation();setMuted(!muted);if(!muted)unlock();});
    for(const name of ['pointerdown','pointerup','dblclick','contextmenu'])listen(toggle,name,event=>event.stopPropagation());
  }
  function updateControl(){if(!toggle)return;toggle.dataset.muted=String(muted);toggle.disabled=!supported;toggle.setAttribute('aria-pressed',String(muted));toggle.setAttribute('aria-keyshortcuts','M');const label=!supported?'Combat audio unavailable':muted?'Unmute combat sounds':'Mute combat sounds';toggle.setAttribute('aria-label',label);toggle.title=supported?`${label} · M`:label;}
  function finish(voice){if(!voices.delete(voice))return;if(voice.kind==='rotor')rotorVoices--;if(voice.kind==='machinegun')machinegunVoices--;if(voice.slot?.voice===voice)voice.slot.voice=null;voice.source.onended=null;voice.source.disconnect();voice.gain.disconnect();voice.pan?.disconnect();}
  function stopVoice(voice){try{voice.source.stop();}catch{}finish(voice);}
  function stopAll(){for(const voice of [...voices])stopVoice(voice);rotorVoices=machinegunVoices=0;nextRotorScan=0;for(const slot of [...rotorSlots,rushSlot]){slot.unit=null;slot.silentSince=null;}}
  function wanted(){return !disposed&&unlocked&&!muted&&!paused&&!document?.hidden;}
  function cancelWarmup(){if(warmHandle!==null)cancelIdle(warmHandle);warmHandle=null;}
  function warmup(){
    if(warmHandle!==null||!wanted()||context?.state!=='running')return;
    while(warmIndex<warmJobs.length&&buffers.has(`${warmJobs[warmIndex].kind}:${warmJobs[warmIndex].variant}`))warmIndex++;
    if(warmIndex===warmJobs.length)return;
    // One clip per idle callback, so a new battle never compiles the whole bank
    // on one frame. Safari fallback also spreads clips across separate turns.
    warmHandle=requestIdle(deadline=>{warmHandle=null;if(!wanted())return;if(deadline.timeRemaining()>=6){const job=warmJobs[warmIndex++];bufferFor(job.kind,job.variant);}warmup();});
  }
  function syncContext(){
    if(!context||context.state==='closed')return;
    if(!wanted()){
      cancelWarmup();stopAll();if(context.state==='running'&&!suspending){suspending=true;Promise.resolve(context.suspend()).catch(()=>{totals.failures++;}).finally(()=>{suspending=false;if(wanted())syncContext();});}
    }else if(context.state!=='running'&&!resuming){
      resuming=true;Promise.resolve(context.resume()).catch(()=>{totals.failures++;}).finally(()=>{resuming=false;if(!wanted()||context.state==='running')syncContext();});
    }else warmup();
  }
  function unlock(){
    if(disposed||!supported||muted||paused||document?.hidden)return false;
    if(!context){
      try{context=makeContext();compressor=context.createDynamicsCompressor();compressor.threshold.value=-14;compressor.knee.value=9;compressor.ratio.value=8;compressor.attack.value=.003;compressor.release.value=.16;
        master=context.createGain();master.gain.value=MILITARY_AUDIO_RULES.masterGain;compressor.connect(master);master.connect(context.destination);
      }catch{totals.failures++;compressor?.disconnect();master?.disconnect();if(context&&context.state!=='closed')Promise.resolve(context.close()).catch(()=>{});context=null;compressor=master=null;return false;}
    }
    unlocked=true;syncContext();return true;
  }
  function setMuted(value){muted=Boolean(value);rememberedMuted=muted;syncContext();updateControl();}
  function bufferFor(kind,variant){
    const key=`${kind}:${variant}`;if(buffers.has(key))return buffers.get(key);
    const samples=synthesizeMilitarySound(kind,{variant}),buffer=context.createBuffer(1,samples.length,MILITARY_AUDIO_RULES.sampleRate);buffer.getChannelData(0).set(samples);buffers.set(key,buffer);return buffer;
  }
  function play(kind,position,key,options,{pitch=1,volume=1}={}){
    const place=militaryAudioPlacement(position,HEAVY.has(kind)&&options.walkingWeight>.5?{...options,audibleRange:150}:options);if(!place||place.gain<.015){totals.culled++;return false;}
    const now=context.currentTime,last=lastKind.get(kind)??-Infinity;
    if(voices.size>=MILITARY_AUDIO_RULES.maxVoices||now-last<GAP[kind]||kind==='rotor'&&rotorVoices>=MILITARY_AUDIO_RULES.maxRotors||kind==='machinegun'&&machinegunVoices>=MILITARY_AUDIO_RULES.maxMachineguns){totals.dropped++;return false;}
    const source=context.createBufferSource(),gain=context.createGain(),pan=context.createStereoPanner?.()??null;
    source.buffer=bufferFor(kind,seedHash(key)%MILITARY_AUDIO_RULES.variants);source.playbackRate.value=(.975+(seedHash(`${key}:rate`)%51)/1000)*pitch;
    gain.gain.value=GAIN[kind]*place.gain*volume;if(pan){pan.pan.value=place.pan;source.connect(gain);gain.connect(pan);pan.connect(compressor);}else{source.connect(gain);gain.connect(compressor);}
    const voice={source,gain,pan,kind,until:now+source.buffer.duration/source.playbackRate.value+.05};voices.add(voice);if(kind==='rotor')rotorVoices++;if(kind==='machinegun')machinegunVoices++;
    source.onended=()=>finish(voice);source.start(now);lastKind.set(kind,now);totals.played++;totals.peakVoices=Math.max(totals.peakVoices,voices.size);return true;
  }
  function ramp(parameter,value,now,seconds){
    if(!parameter)return;
    if(parameter.cancelAndHoldAtTime)parameter.cancelAndHoldAtTime(now);
    else parameter.cancelScheduledValues?.(now);
    if(parameter.setTargetAtTime)parameter.setTargetAtTime(value,now,seconds);
    else parameter.value=value;
  }
  function startLoop(slot,kind='rotor'){
    if(voices.size>=MILITARY_AUDIO_RULES.maxVoices)return false;
    const source=context.createBufferSource(),gain=context.createGain(),pan=context.createStereoPanner?.()??null;
    source.buffer=bufferFor(kind,seedHash(slot.unit.id)%MILITARY_AUDIO_RULES.variants);
    source.loop=true;source.loopStart=0;source.loopEnd=source.buffer.duration;source.playbackRate.value=1;
    gain.gain.value=0;if(pan){pan.pan.value=0;source.connect(gain);gain.connect(pan);pan.connect(compressor);}else{source.connect(gain);gain.connect(compressor);}
    const voice={source,gain,pan,kind,until:Infinity,slot,targetGain:0,targetPan:0,targetRate:1};
    slot.voice=voice;slot.silentSince=null;voices.add(voice);if(kind==='rotor')rotorVoices++;
    source.onended=()=>finish(voice);source.start(context.currentTime);totals.played++;totals.peakVoices=Math.max(totals.peakVoices,voices.size);return true;
  }
  function updateRotors(units,options,startBudget){
    const enabled=options.walkingWeight>.15&&options.mapBlend<.5&&finitePoint(options.focus),now=context.currentTime;
    const rotorOptions={...options,nearFieldRadius:2};
    // Only selection scans the whole army, at ten hertz. The two persistent
    // sources follow camera gain/pan every frame without rebuilding nodes.
    if(enabled&&clock>=nextRotorScan){
      nextRotorScan=clock+.1;const nearest=[];
      for(const unit of units){
        if(unit.kind!=='helicopter'||unit.hp<=0||!finitePoint(unit))continue;
        const distance=surfaceDistance(world,unit,options.focus);if(distance>=34)continue;
        const score=distance-(rotorSlots.some(slot=>slot.unit?.id===unit.id)?1:0);
        let index=0;while(index<nearest.length&&nearest[index].score<=score)index++;
        if(index<MILITARY_AUDIO_RULES.maxRotors){nearest.splice(index,0,{unit,score});if(nearest.length>MILITARY_AUDIO_RULES.maxRotors)nearest.pop();}
      }
      for(const slot of rotorSlots){const match=nearest.find(item=>item.unit.id===slot.unit?.id);slot.unit=match?.unit??null;if(match)match.assigned=true;}
      for(const item of nearest)if(!item.assigned){const slot=rotorSlots.find(candidate=>!candidate.unit);if(slot)slot.unit=item.unit;}
    }else if(!enabled){nextRotorScan=0;for(const slot of rotorSlots)slot.unit=null;}
    for(const slot of rotorSlots){
      const place=slot.unit?.hp>0?militaryAudioPlacement(slot.unit,rotorOptions):null;
      const target=place?GAIN.rotor*place.gain*clamp((34-place.distance)/10)*clamp((options.walkingWeight-.15)/.5):0;
      if(target>.001){
        slot.silentSince=null;if(!slot.voice&&startBudget>0&&startLoop(slot))startBudget--;
      }else if(slot.silentSince===null)slot.silentSince=now;
      const voice=slot.voice;if(!voice)continue;
      if(Math.abs(target-voice.targetGain)>.0005){ramp(voice.gain.gain,target,now,.075);voice.targetGain=target;}
      const pan=place?.pan??voice.targetPan;if(Math.abs(pan-voice.targetPan)>.002){ramp(voice.pan?.pan,pan,now,.09);voice.targetPan=pan;}
      if(slot.silentSince!==null&&now-slot.silentSince>=MILITARY_AUDIO_RULES.rotorFade)stopVoice(voice);
    }
  }
  function updateRush(unit,simulationTime,options){
    const now=context.currentTime,enabled=unit?.kind==='tank'&&unit.hp>0&&unit.humanControlled&&unit.abilityActiveUntil>simulationTime&&options.walkingWeight>.15&&options.mapBlend<.5;
    rushSlot.unit=enabled?unit:null;
    const place=enabled?militaryAudioPlacement(unit,{...options,nearFieldRadius:3}):null;
    const speed=enabled?clamp(Math.abs(unit.speed??unit.driveSpeed??0)/28):0;
    const target=place?GAIN.rush*place.gain*(.12+.88*speed)*clamp((options.walkingWeight-.15)/.5):0;
    let started=0;
    if(target>.001){rushSlot.silentSince=null;if(!rushSlot.voice&&startLoop(rushSlot,'rush'))started=1;}
    else if(rushSlot.silentSince===null)rushSlot.silentSince=now;
    const voice=rushSlot.voice;if(!voice)return started;
    if(Math.abs(target-voice.targetGain)>.0005){ramp(voice.gain.gain,target,now,.065);voice.targetGain=target;}
    const rate=.8+speed*.48;if(Math.abs(rate-voice.targetRate)>.002){ramp(voice.source.playbackRate,rate,now,.09);voice.targetRate=rate;}
    const pan=place?.pan??voice.targetPan;if(Math.abs(pan-voice.targetPan)>.002){ramp(voice.pan?.pan,pan,now,.09);voice.targetPan=pan;}
    if(rushSlot.silentSince!==null&&now-rushSlot.silentSince>=MILITARY_AUDIO_RULES.rushFade)stopVoice(voice);
    return started;
  }
  function eventSound(event){
    if(event.type==='shot'&&event.projectile==='bomb')return{kind:'cannon',position:event.from,priority:2,pitch:1.3,volume:.15};
    if(event.type==='ram-impact')return{kind:'impact',position:event.position,priority:3,pitch:1.1,volume:.6};
    if(event.type==='shot'&&event.projectile==='helix')return{kind:'rocket',position:event.from,priority:3};
    if(event.type==='shot')return{kind:{soldier:'rifle',tank:'cannon',artillery:'howitzer',helicopter:'machinegun'}[event.kind],position:event.from,priority:event.kind==='soldier'||event.kind==='helicopter'?1:3};
    // A wreck uses the familiar shell explosion with lower resonances and a
    // longer reflected decay. Reusing the recording needs no new buffer,
    // reverb graph or extra voice; its priority replaces a coincident impact
    // of the same type instead of piling two booms onto a fatal hit.
    if(event.type==='destroyed')return{kind:{tank:'impact',artillery:'blast',helicopter:'impact'}[event.kind],position:event.position,priority:4,pitch:.78,volume:1.07};
    if(event.type==='impact'){
      if(event.projectile==='helix'||event.projectile==='bomb')return{kind:'impact',position:event.position,priority:3};
      if(event.kind==='soldier'&&!event.hit)return null;
      return{kind:{soldier:'hitmarker',helicopter:'ricochet',tank:'impact',artillery:'blast'}[event.kind],position:event.position,priority:event.kind==='tank'||event.kind==='artillery'?3:2};
    }
    return null;
  }
  const gesture=event=>{
    if(event.isTrusted===false||event.altKey||event.metaKey||event.ctrlKey)return;
    const editing=event.target?.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(event.target?.tagName??'')||event.target?.closest?.('[contenteditable="true"], [role="textbox"]');
    if(event.type==='keydown'&&(event.code==='KeyM'||String(event.key).toLowerCase()==='m')&&!event.shiftKey&&!event.repeat&&!editing){setMuted(!muted);event.preventDefault?.();}
    if(!editing)unlock();
  };
  // Window capture runs before the army/rail keyboard handlers consume keys.
  for(const name of ['pointerdown','pointerup','keydown'])listen(window,name,gesture,true);
  listen(document,'visibilitychange',syncContext);
  updateControl();
  return{unlock,setMuted,
    update(dt,{events=[],units=[],camera,root,focus,walkingWeight=0,mapBlend=0,controlledUnit=null,simulationTime=Infinity,paused:nextPaused=false}={}){
      if(disposed)return;paused=Boolean(nextPaused);if(Number.isFinite(dt)&&dt>0)clock+=Math.min(dt,.25);syncContext();
      if(!wanted()||context?.state!=='running'){totals.dropped+=events.length;return;}
      for(const voice of voices)if(voice.until<context.currentTime)finish(voice);
      root?.updateWorldMatrix?.(true,false);camera?.updateMatrixWorld?.(true);
      const options={camera,root,focus,walkingWeight,mapBlend,world};candidates.length=0;
      for(let index=0;index<Math.min(events.length,MILITARY_AUDIO_RULES.maxEventsPerFrame);index++){
        const event=events[index],sound=eventSound(event);if(sound?.kind&&finitePoint(sound.position))candidates.push({...sound,key:`${event.type}:${event.unitId??index}:${event.time??clock}`});
      }
      if(events.length>MILITARY_AUDIO_RULES.maxEventsPerFrame)totals.dropped+=events.length-MILITARY_AUDIO_RULES.maxEventsPerFrame;
      candidates.sort((a,b)=>b.priority-a.priority);let starts=updateRush(controlledUnit,simulationTime,options);
      for(const sound of candidates){if(starts>=MILITARY_AUDIO_RULES.maxStartsPerFrame){totals.dropped++;continue;}if(play(sound.kind,sound.position,sound.key,options,sound))starts++;}
      updateRotors(units,options,MILITARY_AUDIO_RULES.maxStartsPerFrame-starts);
    },
    get stats(){return{...totals,supported,unlocked,muted,paused,disposed,state:context?.state??'locked',voices:voices.size,buffers:buffers.size,bufferBytes:[...buffers.values()].reduce((sum,buffer)=>sum+buffer.length*4,0),rotorVoices,rushVoices:rushSlot.voice?1:0,machinegunVoices,warming:warmHandle!==null};},
    dispose(){if(disposed)return;disposed=true;listeners.forEach(remove=>remove());cancelWarmup();stopAll();buffers.clear();lastKind.clear();candidates.length=0;compressor?.disconnect();master?.disconnect();if(context&&context.state!=='closed')Promise.resolve(context.close()).catch(()=>{});toggle?.remove();style?.remove();},
  };
}
