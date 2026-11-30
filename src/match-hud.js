import {MILITARY_RULES} from './military-simulation.js';
import {createUnitSelectionMap} from './unit-selection-map.js';

const write=(node,value)=>{if(node.textContent!==String(value))node.textContent=String(value);};
const names={soldier:'Infantry',tank:'Tank',artillery:'Artillery',helicopter:'Helicopter'};

/** Role decisions and body handoffs are explicit actions, separate from camera
 * movement. Only eligible, unoccupied bodies enter the deployment map. */
export function createMatchHud({parent,player,team,world={},onPossess,onRole,onInvitation,onView,onCursor,onResume,onAbility,training=false}){
  const doc=parent.ownerDocument,root=doc.createElement('aside');root.className='match-hud';
  root.setAttribute('aria-label',training?'Test range controls':'Team and field command');root.dataset.training=String(!!training);
  root.innerHTML=`<div class="match-banner"><i aria-hidden="true">◆</i><span data-match="team"></span><span class="match-role" data-match="role"></span></div>
    <div class="match-body" data-match="body"><span class="match-body-name" data-match="body-name"></span><span class="match-health" data-match="health-shell"><i data-match="health"></i></span>
      <button class="match-ability" data-match="ability" data-action="ability" aria-keyshortcuts="E" hidden><kbd>E</kbd><span class="match-ability-copy"><strong data-match="ability-name"></strong><small data-match="ability-state"></small></span><span class="match-ability-meter" aria-hidden="true"><i data-match="ability-progress"></i></span></button>
      <button data-action="picker" title="Choose a unit · Q"><kbd>Q</kbd> Switch unit</button><button data-action="view"><kbd>V</kbd><span data-match="view-label">Map</span></button></div>
    <div class="match-capture" data-match="capture" hidden><span data-match="capture-label"></span><div><i data-match="capture-progress"></i></div></div>
    <div class="match-crosshair" data-match="crosshair" aria-hidden="true" hidden><i></i><i></i><i></i><i></i><b class="match-crosshair-dot"></b></div>
    <section class="match-decision" data-match="decision" role="dialog" aria-label="City command" hidden>
      <small data-match="decision-label">CITY FOUNDED</small><div class="match-wheel" data-match="wheel"><span data-match="winner"></span></div>
      <h2 data-match="decision-title"></h2><p data-match="decision-copy"></p><div class="match-decision-actions" data-match="decision-actions"></div>
    </section><p class="match-notice" data-match="notice" role="status" hidden></p>`;
  parent.append(root);
  const nodes=Object.fromEntries([...root.querySelectorAll('[data-match]')].map(node=>[node.dataset.match,node]));
  write(nodes.team,training?'Test range':team?.name??'Your team');write(nodes.role,training?'LIVE FIRE':'');
  let state={},open=false,noticeTime=0,decision=null,decisionTime=0,queue=[],winner=null,disposed=false;
  const participant=id=>state.players?.find(p=>p.id===id)?.name??id;
  const selectionMap=createUnitSelectionMap({parent:root,world,ownerId:player.id,
    onClose:()=>togglePicker(false),onSelect:id=>{
      togglePicker(false);const result=onPossess?.(id);if(result?.ok===false)togglePicker(true);
    }});
  function updateMap(){selectionMap.update({units:state.eligible??[],players:state.players??[],currentId:state.unit?.id,role:state.role});}
  function togglePicker(value=!open){
    const wasOpen=open;open=!!value;root.dataset.selecting=String(open);
    if(open)doc.body.dataset.unitSelection='true';else delete doc.body.dataset.unitSelection;
    if(open&&!wasOpen)onCursor?.();
    updateMap();selectionMap.setOpen(open);
    if(!open&&wasOpen)onResume?.();
  }
  function dismiss(){decision=null;nodes.decision.hidden=true;onResume?.();}
  function startDecision(event){
    decision=event;decisionTime=0;nodes.decision.hidden=false;nodes['decision-actions'].replaceChildren();onCursor?.();
    const lottery=event.type==='city-founded';nodes.wheel.hidden=!lottery;
    write(nodes['decision-label'],lottery?'CITY FOUNDED':event.type==='city-award-offered'?'CITY CAPTURED':'FIELD COMMAND');
    if(lottery){nodes.wheel.dataset.spinning='true';write(nodes['decision-title'],'Choosing a city commander');write(nodes['decision-copy'],'Every founding player has an equal chance.');}
    else finishDecision();
  }
  function action(label,id,primary=false){const button=doc.createElement('button');button.dataset.decision=id;button.className=primary?'match-primary':'';write(button,label);nodes['decision-actions'].append(button);}
  function finishDecision(){
    if(!decision)return;nodes.wheel.dataset.spinning='false';
    const winner=decision.winnerId??decision.ownerId,own=winner===player.id;
    if(decision.type==='city-founded'){
      write(nodes.winner,participant(winner));write(nodes['decision-title'],own?'Your city, your command':`${participant(winner)} takes command`);
      write(nodes['decision-copy'],own?'You can now develop this city and command its army.':'Join the field permanently and control allied units, or remain a founder and build elsewhere.');
      if(own)action('Continue','dismiss',true);else{action('Join the field','tps',true);action('Keep founding','dismiss');}
    }else if(decision.type==='city-award-offered'){
      write(nodes['decision-title'],'A city needs a commander');write(nodes['decision-copy'],'Accept this captured city to regain strategy view and manage its economy.');action('Take command','accept',true);action('Stay in the field','decline');
    }else{
      write(nodes['decision-title'],'Join this city’s field forces?');write(nodes['decision-copy'],`Your house belongs to ${participant(decision.ownerId)}. Field players can control any available allied unit. Only capturing a city restores strategy command.`);action('Join the field','tps',true);action('Keep founding','dismiss');
    }
  }
  function click(event){
    event.stopPropagation();const button=event.target.closest('button');if(!button||button.disabled)return;
    if(button.dataset.decision){
      const action=button.dataset.decision,event=decision;dismiss();
      if(action==='tps')onRole?.('tps');if(action==='accept'||action==='decline')onInvitation?.(event,action==='accept');return;
    }
    const action=button.dataset.action;if(action==='ability')onAbility?.();else if(action==='picker')togglePicker();else if(action==='close-picker')togglePicker(false);else if(action==='view')onView?.();
  }
  root.addEventListener('click',click);const stop=event=>event.stopPropagation();for(const name of ['pointerdown','pointerup','wheel','keydown','keyup'])root.addEventListener(name,stop);
  return {root,togglePicker,get modal(){return open||!!decision;},get pickerOpen(){return open;},
    setPortraits(value){selectionMap.setPortraits(value);},
    notice(message){write(nodes.notice,message);noticeTime=3;nodes.notice.hidden=false;},
    event(event){if(training)return;if(event.type==='match-won')winner=event.teamName??event.teamId;if(event.type==='city-founded'&&event.candidates?.includes(player.id)||event.type==='city-invitation'&&event.playerId===player.id||event.type==='city-award-offered'&&(event.toPlayerId??event.playerId)===player.id)queue.push(event);},
    close(){togglePicker(false);},
    update(dt,next){
      if(disposed)return;state=next;const tps=next.role==='tps',unit=next.unit;
      if(next.invitationIds){
        const active=new Set(next.invitationIds),valid=event=>event.type!=='city-award-offered'||active.has(event.invitation?.id??event.invitationId??event.id);
        queue=queue.filter(valid);if(decision&&!valid(decision))dismiss();
      }
      root.dataset.role=tps?'tps':'hybrid';root.dataset.walking=String(!!next.walking);
      write(nodes.role,training?'LIVE FIRE':winner?'VICTORY':tps?'FIELD':'COMMAND');if(winner&&!training)write(nodes.team,`${winner} controls the world`);
      const capture=training?null:next.capture;nodes.capture.hidden=!capture;
      if(capture){write(nodes['capture-label'],`${capture.paused||capture.contested?'Capture paused':'Capturing'} · ${capture.name??'Enemy city'}`);nodes['capture-progress'].style.width=`${Math.min(1,capture.progress)*100}%`;}
      write(nodes['body-name'],unit?(unit.founder?'Founder':names[unit.kind]):'Choose a unit');
      nodes['health-shell'].hidden=!!unit?.founder;
      nodes.health.style.width=`${Math.max(0,Math.min(1,(unit?.hp??0)/(unit?.maxHp??MILITARY_RULES[unit?.kind]?.health??1)))*100}%`;
      const ability=next.ability,abilityVisible=!!next.walking&&!!unit&&!!ability?.enabled;
      nodes.ability.hidden=!abilityVisible;
      if(abilityVisible){
        const active=ability.activeRemaining>0,status=ability.armed?'armed':active?'active':ability.ready?'ready':'cooldown';
        const label=ability.armed?'Next shot':active?`${Math.ceil(ability.activeRemaining)}s active`:ability.ready?'Ready':`${Math.ceil(ability.remaining)}s`;
        write(nodes['ability-name'],ability.name);write(nodes['ability-state'],label);nodes.ability.dataset.state=status;
        nodes.ability.disabled=!ability.ready||!!next.building||!!next.transitioning||open||!!decision;
        const description=ability.description?` ${ability.description}`:'';
        nodes.ability.setAttribute('title',`${ability.name} · E${description?` —${description}`:''}`);
        nodes.ability.setAttribute('aria-label',`${ability.name}. ${ability.armed?'Armed for your next shot':active?`Active for ${Math.ceil(ability.activeRemaining)} seconds`:ability.ready?'Ready. Press E':`Ready in ${Math.ceil(ability.remaining)} seconds`}.${description}`);
        const progress=active?ability.activeRemaining/Math.max(1,ability.duration??5):1-ability.remaining/Math.max(1,ability.cooldown);
        nodes['ability-progress'].style.transform=`scaleX(${ability.ready||ability.armed?1:Math.max(0,Math.min(1,progress))})`;
      }
      write(nodes['view-label'],training?(next.walking?'Map':'Control'):tps?'Deploy':next.walking?'Map':'Control');
      nodes.crosshair.hidden=!!next.overhead||!next.walking||next.building||!unit||unit.founder||open||!!decision;
      if(noticeTime>0){noticeTime-=dt;if(noticeTime<=0)nodes.notice.hidden=true;}
      if(!open&&!decision&&queue.length)startDecision(queue.shift());
      if(decision?.type==='city-founded'&&decisionTime<2.4){decisionTime+=dt;const candidates=decision.candidates??[];write(nodes.winner,participant(candidates[Math.floor(decisionTime*12)%candidates.length]));if(decisionTime>=2.4)finishDecision();}
      updateMap();
    },
    dispose(){disposed=true;selectionMap.dispose();delete doc.body.dataset.unitSelection;root.removeEventListener('click',click);for(const name of ['pointerdown','pointerup','wheel','keydown','keyup'])root.removeEventListener(name,stop);root.remove();},
  };
}
