import {settlementCityLevel} from './settlement-progression.js';
import {resourceIcon} from './resource-icons.js';
import {LOOP_ECONOMY_RULES} from './loop-economy-rules.js';

const text=(element,value)=>{if(element.textContent!==value)element.textContent=value;};
const count=value=>Number.isFinite(value)?Math.max(0,Math.floor(value)):0;
const number=new Intl.NumberFormat('en-US');
const compactNumber=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:0});
const inventoryNumber=value=>Math.abs(value)<10000?number.format(value):compactNumber.format(value);
const rateNumber=new Intl.NumberFormat('en-US',{maximumFractionDigits:1});

export function settlementHudRate(value){
  const rate=(Number.isFinite(value)?Math.round(value*10)/10:0)||0;
  return {value:rate,tone:rate>0?'positive':rate<0?'negative':'zero',label:`${rate<0?'−':'+'}${rateNumber.format(Math.abs(rate))}/min`};
}

export function settlementHudProductionClock(clock,dayPhase='day'){
  const daytime=clock?.daytime??dayPhase!=='night',interval=Math.max(1,count(clock?.interval)||LOOP_ECONOMY_RULES.productionSeconds);
  const seconds=Number.isFinite(clock?.secondsRemaining)?Math.max(0,Math.ceil(clock.secondsRemaining)):interval;
  return {daytime,seconds,progress:daytime?Math.max(0,Math.min(1,1-seconds/interval)):0,
    label:`${Math.floor(seconds/60)}:${String(seconds%60).padStart(2,'0')}`,
    description:`Next city production in ${seconds} seconds. ${daytime?'Production occurs every minute during the day.':'City production pauses at night. Trains continue running.'}`};
}

/** Progress belongs to homes, even while a landmark is waiting for clear space. */
export function settlementHudProgress(houseCount){
  const houses=count(houseCount),level=settlementCityLevel(houses),complete=level===5;
  return {houses,level,complete,progress:complete?1:(houses-level*3)/3,next:complete?null:(level+1)*3};
}

/** Timber alone is no longer proof that a house is affordable. Keep unknown
 * tool stock explicit until the controller supplies the local depot balance. */
export function settlementHudConstruction({economic=false,logs=0,resources,buildCost={timber:10,tools:0}}={}){
  const loopMode=economic==='loops',cost=count(buildCost.resources??buildCost.wood??buildCost.timber),toolsCost=count(buildCost.tools),foodCost=loopMode?count(buildCost.food):0,wood=loopMode?'resources':economic?'timber':'logs';
  const tools=Number.isFinite(resources?.tools)?count(resources.tools):null;
  const available=loopMode&&Number.isFinite(resources?.resources)?resources.resources:logs;
  const missingWood=Math.max(0,cost-count(available)),missingTools=tools===null?null:Math.max(0,toolsCost-tools),missingFood=Math.max(0,foodCost-count(resources?.food));
  const missing=[];if(missingWood)missing.push(`${missingWood} more ${wood==='logs'&&missingWood===1?'log':wood}`);if(missingTools)missing.push(`${missingTools} more ${missingTools===1?'tool':'tools'}`);if(missingFood)missing.push(`${missingFood} more food`);
  const affordable=!missingWood&&!missingFood&&(!toolsCost||missingTools===0);
  const costLabel=`${cost} ${wood}${toolsCost?` + ${toolsCost} tools`:''}${foodCost?` + ${foodCost} food`:''}`;
  const readiness=missing.length?`Need ${missing.join(' and ')}.`:toolsCost&&tools===null?`Timber ready; ${toolsCost} tools also required.`:toolsCost?'Timber and tools ready.':foodCost?'Resources and food ready.':`Enough ${wood} gathered.`;
  const shortage=missing.length?missing.join(' + '):toolsCost&&tools===null?`${toolsCost} tools required`:'';
  return {cost,foodCost,costLabel,wood,tools,affordable,readiness,shortage};
}

/** Choosing endpoints never confirms a purchase. Only a valid, affordable
 * preview exposes the separate build action. These are presentation guards;
 * the controller still validates and spends the required currency on confirmation. */
export function settlementHudRailway(railway,{gold=0,resources=0,ready=true}={}){
  const stage=['source','destination','planning','preview'].includes(railway?.stage)?railway.stage:'source';
  const cost=Number.isFinite(railway?.cost)?count(railway.cost):5,hasCity=Boolean(railway?.hasCity);
  const costResource=railway?.costResource==='resources'?'resources':'gold';
  const wallet=costResource==='resources'?(typeof resources==='object'?resources?.resources:resources):gold;
  const shortfall=Math.max(0,cost-count(wallet)),missingGold=costResource==='gold'?shortfall:0,affordable=shortfall===0,showConfirm=stage==='preview';
  const source=railway?.sourceLabel||'Your city',target=railway?.targetLabel||'Destination';
  const selection=stage==='source'?'New railway':stage==='destination'&&!railway?.hovering?`${source} → …`:`${source} → ${target}`;
  const reason=typeof railway?.reason==='string'?railway.reason.replace(/[.!]$/,''):'',code=railway?.code;
  // A wallet or worker problem is not evidence that the route is impossible.
  // Local geometric failures still need feedback while a handle is being dragged.
  const siteInvalid=railway?.siteValid===false&&!['not-enough-gold','not-enough-resources','planning-failed','world-changed'].includes(code)
    &&(showConfirm||railway?.hovering||stage==='planning'&&Boolean(code));
  const canBuild=Boolean(ready&&hasCity&&affordable&&showConfirm&&railway?.canBuild&&railway?.siteValid!==false);
  let status,statusKind='info';
  if(!ready)status='Preparing…';
  else if(!hasCity)status=`${railway?.minHomes===6?'Station':'City'} at ${railway?.minHomes??3} homes`;
  else if(siteInvalid){status=reason||'Give the route more room';statusKind='error';}
  else if(stage==='planning')status='Checking…';
  else if(stage==='destination'&&railway?.hovering&&railway?.siteValid)status='Preview';
  else if(!affordable&&showConfirm){status=`${shortfall} ${costResource} short`;statusKind='cost';}
  else if(canBuild){status='Ready';statusKind='success';}
  else if(reason&&!['ready','not-enough-gold','not-enough-resources'].includes(code))status=reason;
  else if(showConfirm)status='Checking…';
  else status=stage==='source'?'':'Choose destination';
  return {canReverse:!!railway?.canReverse,reversed:!!railway?.reversed,minHomes:railway?.minHomes??3,stage,cost,costResource,hasCity,affordable,shortfall,missingGold,showConfirm,canBuild,selection,status,statusKind};
}

// Compact faceted symbols share the timber, metal and paint of the world.
const symbol=body=>`<svg class="settlement-symbol" viewBox="0 0 32 32" fill="none" aria-hidden="true">${body}</svg>`;
const symbols={
  resources:resourceIcon('resources',{className:'settlement-symbol'}),
  ore:resourceIcon('metal',{className:'settlement-symbol'}),
  log:symbol('<path class="settlement-log-bark" d="m3 15 15-9 11 6v11l-15 8-11-6z"/><path class="settlement-log-light" d="m3 15 15-9 11 6-15 8z"/><path class="settlement-log-cut" d="m3 15 11 5v11L3 25z"/><path class="settlement-log-grain" d="m6 20 5 2v5l-5-3z"/><path class="settlement-log-seam" d="m17 23 9-5"/>'),
  food:symbol('<path stroke="#99732f" stroke-width="2" d="M16 30V6"/><path fill="#d8b957" d="m16 13-5-6 5-5 5 5zM15 22l-9-3-1-7 9 3zm3 1 9-4 1-8-9 5zM15 30l-8-3-1-6 8 3z"/>'),
  reverse:symbol('<path stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="M5 10h23l-6-5M27 22H4l6 5"/>'),
  coin:symbol('<path class="settlement-coin-edge" d="m16 2 7 2 6 7 1 7-4 8-7 4-8-1-7-6-2-8 4-8z"/><path class="settlement-coin-face" d="m16 5 6 2 4 5 1 6-4 6-5 3-6-1-5-5-2-6 4-6z"/><path class="settlement-coin-shine" d="m6 14 3-5 7-4 6 2-7 1-6 4-2 8z"/><path class="settlement-coin-mark" d="M14 10h4v13h-4z"/>'),
  sun:symbol('<path class="settlement-sun-rays" d="M14 0h4v5h-4zM14 27h4v5h-4zM0 14h5v4H0zM27 14h5v4h-5zM4 6l2-2 4 4-2 2zM22 24l2-2 4 4-2 2zM4 26l4-4 2 2-4 4zM22 8l4-4 2 2-4 4z"/><path class="settlement-sun-face" d="m16 7 7 3 3 6-3 7-7 3-6-3-3-7 3-6z"/><path class="settlement-sun-shade" d="m16 7 7 3 3 6-3 7-7 3 5-10z"/>'),
  moon:symbol('<path class="settlement-moon-face" d="m19 3-8 2-6 6-1 8 4 7 8 3 8-3 4-6-6 1-6-3-3-6 1-5z"/><path class="settlement-moon-shade" d="m4 19 4 7 8 3 8-3 4-6-6 1-6 4-7-2z"/>'),
  axe:symbol('<path fill="var(--settlement-log-light)" d="m8 29 4 1L25 5l-4-2z"/><path fill="currentColor" d="m15 4-8 1-5 9 11 5 9-11z"/><path fill="var(--settlement-gold-light)" d="m2 14 11 5 2-4-11-5z"/>'),
  house:symbol('<path fill="currentColor" d="M5 15h22v15H5z"/><path fill="var(--settlement-log-cut)" d="M13 20h6v10h-6zM7 17h4v5H7zM21 17h4v5h-4z"/><path fill="var(--settlement-key-paint,var(--settlement-city))" d="M1 15 16 2l15 13z"/>'),
  rail:symbol('<path stroke="currentColor" stroke-width="3" d="m11 3-5 27M21 3l5 27M10 8h12M9 14h14M8 20h16M7 26h18"/>'),
  map:symbol('<path fill="currentColor" d="m2 7 9-4 10 4 9-4v23l-9 4-10-4-9 4z"/><path stroke="var(--settlement-gold-light)" stroke-width="1.5" d="M11 4v21M21 8v21"/><path stroke="var(--settlement-gold-face)" stroke-width="2" stroke-linecap="round" d="m6 21 9-8 10 5"/>'),
  walk:symbol('<path fill="currentColor" d="m13 2 7-1 3 5-4 5-6-1-3-4zM10 12h12l3 11h-5l-1-7-1 14h-5l-1-14-2 7H6z"/>'),
  check:symbol('<path stroke="currentColor" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" d="m6 16 7 7L27 8"/>'),
  close:symbol('<path stroke="currentColor" stroke-width="2.5" stroke-linecap="round" d="m8 8 16 16M24 8 8 24"/>'),
  move:symbol('<path fill="currentColor" d="m16 2 5 6h-3v6h6v-3l6 5-6 5v-3h-6v6h3l-5 6-5-6h3v-6H8v3l-6-5 6-5v3h6V8h-3z"/>'),
  run:symbol('<path stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="m15 13 5 5 6-4M15 13l-5 8-6 1M15 13l5-5 5 3M12 12l-5 3M14 22l6 7"/><path fill="currentColor" d="m21 2 5 1 1 4-4 2-4-3z"/>'),
  jump:symbol('<path stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" d="M16 22V4m-6 6 6-6 6 6M4 26l5 3h14l5-3"/>'),
};

const actionIcon={axe:'axe',house:'house',rail:'rail',view:'map',build:'check',cancel:'close','rail-build':'check','rail-cancel':'close','rail-reverse':'reverse'};
const keyAction=(action,key,label,extra='')=>`<button type="button" data-action="${action}" title="${label} · ${key}" ${extra.includes('aria-label=')?'':`aria-label="${label}"`} ${extra}><span class="settlement-action-icon" data-action-icon aria-hidden="true">${symbols[actionIcon[action]]}</span><span class="settlement-action-label" data-action-label aria-hidden="true">${label}</span><kbd data-action-key>${key}</kbd></button>`;

/** Numeric resources, nearby city growth and keyboard controls share the world
 * palette. Callback events stop here rather than reaching character input.
 * update accepts the existing settlement state plus gold, dayPhase and optional
 * nightAmount (lighting blend, so dusk text stays legible before the day ends),
 * and railway:{stage,canBuild,siteValid,cost,code,reason,sourceLabel,targetLabel,hasCity}.
 * showIncome({amount, days}) presents a brief third-person payout notification.
 */
export function createSettlementHud({
  parent=document.body,playerColor='#37a98d',onTool=()=>{},onView=()=>{},
  onBuild=()=>{},onCancel=()=>{},onChop=null,onRailBuild=()=>{},onRailReverse=()=>{},
}={}){
  const root=document.createElement('aside');
  root.className='settlement-hud';root.setAttribute('aria-label','Settlement controls');
  root.style.setProperty('--settlement-owner',playerColor);
  root.innerHTML=`
    <div class="settlement-ledger">
      <div class="settlement-development" data-hud="development" role="group" aria-label="Settlement development">
        <span class="settlement-level" aria-hidden="true">
          <svg class="settlement-level-paint" viewBox="0 0 64 64"><path d="m32 7 19 8 5 18-8 16-16 9-16-9-8-16 5-18z"/><path d="m32 7 19 8 5 18-8 16-16 9 10-25z"/></svg>
          <svg class="settlement-progress" viewBox="0 0 64 64"><circle class="settlement-progress-track" cx="32" cy="32" r="29"/><circle class="settlement-progress-arc" data-hud="progress" cx="32" cy="32" r="29" pathLength="1"/></svg>
          <strong data-hud="level">0</strong>
        </span>
        <span class="settlement-growth">
          <span class="settlement-label" data-hud="city-label">Outpost</span>
          <span class="settlement-growth-detail"><strong data-hud="city-progress">1 / 3</strong><span class="settlement-growth-caption" data-hud="growth-caption">homes</span></span>
          <span class="settlement-milestones" aria-hidden="true">${Array.from({length:15},(_,i)=>`<i data-home="${i+1}"></i>`).join('')}</span>
        </span>
      </div>
      <div class="settlement-inventory" role="group" aria-label="Resources">
        <div class="settlement-resource settlement-wood" data-hud="wood-stock" aria-label="Building materials"><span class="settlement-stock-symbol" data-hud="stock-symbol">${symbols.log}</span><span class="settlement-resource-copy"><span class="settlement-resource-caption" data-hud="timber-label">Logs</span><strong data-hud="logs">0</strong><span class="settlement-rate" data-hud="resources-rate" hidden></span></span></div>
        <div class="settlement-resource settlement-food" data-hud="food-stock" hidden>${symbols.food}<span class="settlement-resource-copy"><span class="settlement-resource-caption">Food</span><strong data-hud="food">0</strong><span class="settlement-rate" data-hud="food-rate" hidden></span></span></div>
        <div class="settlement-resource settlement-gold" data-hud="gold-stock" aria-label="No gold">${symbols.coin}<span class="settlement-resource-copy"><span class="settlement-resource-caption">Gold</span><strong data-hud="gold">0</strong><span class="settlement-rate" data-hud="gold-rate" hidden></span></span></div>
      </div>
    </div>
    <div class="settlement-day-control"><span class="settlement-phase-label"><span data-hud="phase-symbol" data-kind="sun">${symbols.sun}</span><span class="settlement-label" data-hud="day-phase">Daytime</span><span class="settlement-clock" data-hud="production-clock" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><circle class="settlement-clock-track" cx="12" cy="12" r="9"/><circle class="settlement-clock-progress" data-hud="clock-progress" cx="12" cy="12" r="9" pathLength="1"/><path d="M12 7v5l3 2"/></svg><span data-hud="clock-time">1:00</span></span></span></div>
    <div class="settlement-income" data-hud="income" role="status" aria-live="polite" aria-atomic="true" hidden>
      <span class="settlement-income-rule" aria-hidden="true"></span>
      <span class="settlement-income-copy"><span class="settlement-income-amount"><strong data-hud="income-amount">+0</strong><span class="settlement-income-currency">${symbols.coin}<span>Gold</span></span></span><span class="settlement-income-label" data-hud="income-label">Day's earnings</span></span>
      <span class="settlement-income-rule" aria-hidden="true"></span>
    </div>
    <div class="settlement-dock">
      <div class="settlement-build-actions" data-hud="build-actions" role="group" aria-label="House placement" hidden>
        <span class="settlement-placement-note"><span class="settlement-cost" aria-label="House cost"><span data-hud="cost-symbol">${symbols.log}</span><strong data-hud="house-cost">10</strong><span class="settlement-food-cost" data-hud="food-cost" hidden>${symbols.food}<strong data-hud="house-food-cost">2</strong></span></span><span data-hud="placement">Joins city</span></span>
        <span class="settlement-validity" data-hud="validity"></span>
        <div class="settlement-placement-keys">${keyAction('build','Enter','Place','aria-keyshortcuts="Enter"')}${keyAction('cancel','Esc','Cancel','aria-keyshortcuts="Escape"')}</div>
      </div>
      <div class="settlement-rail-actions" data-hud="rail-actions" role="group" aria-label="Railway placement" hidden>
        <span class="settlement-placement-note"><span class="settlement-cost"><span data-hud="rail-cost-symbol">${symbols.coin}</span><strong data-hud="rail-cost">5</strong></span><span class="settlement-rail-selection" data-hud="rail-selection">Choose your city</span></span>
        <span class="settlement-rail-status" data-hud="rail-status"></span>
        <div class="settlement-placement-keys">${keyAction('rail-build','Enter','Place','aria-keyshortcuts="Enter" hidden')}${keyAction('rail-reverse','R','Flip','aria-label="Reverse railway direction" aria-keyshortcuts="R" hidden')}${keyAction('rail-cancel','Esc','Cancel','aria-keyshortcuts="Escape"')}</div>
      </div>
      <div class="settlement-actions" role="group" aria-label="Tools and camera">
        ${keyAction('axe','E','Chop','class="settlement-tool" aria-pressed="true" aria-keyshortcuts="E" aria-label="Select axe. E or click to chop a nearby tree."')}
        ${keyAction('house','B','Build','class="settlement-tool" aria-pressed="false" aria-keyshortcuts="B" aria-label="Place a house."')}
        ${keyAction('rail','T','Rail','class="settlement-tool" aria-pressed="false" aria-keyshortcuts="T" aria-label="Plan a railway. Start from your city or its connected network." hidden')}
        ${keyAction('view','V','Map','aria-keyshortcuts="V" aria-label="Switch to overview"')}
      </div>
      <div class="settlement-movement" data-hud="movement" aria-label="WASD moves, Shift runs, Space jumps"><span title="Move · WASD">${symbols.move}<kbd>WASD</kbd></span><span title="Run · Shift">${symbols.run}<kbd>Shift</kbd></span><span title="Jump · Space">${symbols.jump}<kbd>Space</kbd></span></div>
    </div>
    <div class="settlement-sr-only" data-hud="announcements" role="status" aria-live="polite" aria-atomic="true"></div>`;
  parent.append(root);
  const nodes=Object.fromEntries([...root.querySelectorAll('[data-hud]')].map(node=>[node.dataset.hud,node]));
  const buttons=Object.fromEntries([...root.querySelectorAll('[data-action]')].map(node=>[node.dataset.action,node]));
  const viewLabel=buttons.view.querySelector('[data-action-label]');
  const milestonePips=[...root.querySelectorAll('[data-home]')];
  const reducedMotion=parent.ownerDocument?.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let current={},announced='',rendered='',incomeTimer=null,incomeAnimation=null,disposed=false;
  const handlers={axe:()=>{onTool('axe');onChop?.();},house:()=>onTool('house'),rail:()=>onTool('rail'),view:onView,build:onBuild,cancel:onCancel,'rail-build':onRailBuild,'rail-cancel':onCancel,'rail-reverse':onRailReverse};
  function activate(event){const button=event.target.closest('button[data-action]');if(button&&!button.disabled)handlers[button.dataset.action]?.();event.stopPropagation();}
  const stop=event=>event.stopPropagation();
  root.addEventListener('click',activate);
  for(const name of ['pointerdown','pointerup','dblclick','keydown','keyup','wheel'])root.addEventListener(name,stop);

  function update(next={}){
    if(disposed)return;
    current={...current,...next};
    const {logs:rawLogs=0,gold:rawGold=0,houses=1,connectedHouses=houses,cityHouses=connectedHouses,tool='axe',walking=true,
      ready=true,canBuild=false,connected=true,reason='',targetTree=false,targetOre=false,message='',visible=true,dayPhase='day',nightAmount,productionClock,railway=null,economic=false,combat=false,resources,rates=resources?.rates??{},buildCost={timber:10,tools:0}}=current;
    const loopMode=economic==='loops',food=count(resources?.food);
    const logs=count(loopMode&&Number.isFinite(resources?.resources)?resources.resources:rawLogs),displayLogs=logs;
    const gold=count(loopMode?(resources?.gold??rawGold):rawGold),growth=settlementHudProgress(cityHouses),night=dayPhase==='night',clock=settlementHudProductionClock(productionClock,dayPhase);
    const rateStates=Object.fromEntries(['resources','food','gold'].map(name=>[name,settlementHudRate(rates[name])]));
    const construction=settlementHudConstruction({economic,logs,resources,buildCost}),{cost,costLabel}=construction;
    const rail=settlementHudRailway(loopMode?{...railway,costResource:'resources'}:railway,{gold,resources:loopMode?resources:0,ready}),railPlanning=tool==='rail'&&!walking;
    const lowLight=Number.isFinite(nightAmount)?nightAmount>=.45:night;
    const signature=JSON.stringify([logs,displayLogs,gold,food,clock,rateStates,houses,growth.houses,tool,walking,ready,Boolean(canBuild),Boolean(connected),reason,Boolean(targetTree),Boolean(targetOre),message,visible,night,lowLight,rail,economic,combat,construction]);
    if(signature===rendered)return;rendered=signature;
    const building=tool==='house'&&walking;
    root.hidden=!visible;Object.assign(root.dataset,{economy:loopMode?'loops':economic?'legacy':'none',tool,ready:String(Boolean(ready)),valid:String(Boolean(canBuild)),affordable:String(construction.affordable),target:String(Boolean(targetTree||targetOre)&&walking&&tool==='axe'),phase:night?'night':'day',theme:lowLight?'night':'day'});
    text(nodes['timber-label'],loopMode?'Resources':economic?'Timber':'Logs');text(nodes['house-cost'],`${cost}${buildCost.tools?` + ${buildCost.tools} tools`:''}`);nodes['house-cost'].parentElement.setAttribute('aria-label',costLabel);
    nodes['food-cost'].hidden=!construction.foodCost;text(nodes['house-food-cost'],String(construction.foodCost));
    const stockIcon=loopMode?'resources':'log';
    for(const name of ['stock-symbol','cost-symbol'])if(nodes[name].dataset.icon!==stockIcon){nodes[name].innerHTML=symbols[stockIcon];nodes[name].dataset.icon=stockIcon;}
    nodes['wood-stock'].dataset.resource=loopMode?'resources':economic?'timber':'logs';
    nodes['food-stock'].hidden=!loopMode;text(nodes.food,inventoryNumber(food));nodes['food-stock'].setAttribute('aria-label',`${food} food`);
    text(nodes.logs,inventoryNumber(displayLogs));text(nodes.gold,inventoryNumber(gold));
    nodes['wood-stock'].title=`${number.format(displayLogs)} ${loopMode?'resources':economic?'available timber':'logs'}`;nodes['gold-stock'].title=`${number.format(gold)} gold`;
    nodes['wood-stock'].setAttribute('aria-label',`${displayLogs} ${loopMode?'resources':economic?'available timber':'logs'}. A house costs ${costLabel}.`);
    nodes['gold-stock'].hidden=false;nodes['gold-stock'].setAttribute('aria-hidden','false');
    nodes['gold-stock'].setAttribute('aria-label',loopMode?`${gold} gold. Used for train departures.`:`${gold} gold. ${economic?'Fed homes earn income every twenty seconds. Trade transfers gold between towns.':'Your city homes earn one gold each at sunset.'}`);
    nodes.income.setAttribute('aria-hidden',String(loopMode));
    if(loopMode&&!nodes.income.hidden){nodes.income.hidden=true;clearTimeout(incomeTimer);incomeAnimation?.cancel();incomeAnimation=null;incomeTimer=null;}
    for(const name of ['resources','food','gold']){
      const node=nodes[`${name}-rate`],rate=rateStates[name],label=name[0].toUpperCase()+name.slice(1);
      node.hidden=!loopMode;text(node,rate.label);node.dataset.tone=rate.tone;
      const description=`Estimated net ${label} per minute: ${rate.label}. Includes city production and estimated train transfers.`;
      node.title=description;node.setAttribute('aria-label',description);
    }
    text(nodes.level,String(growth.level));text(nodes['city-label'],growth.level?'Your city':'Outpost');
    text(nodes['city-progress'],growth.complete?String(growth.houses):`${growth.houses} / ${growth.next}`);
    text(nodes['growth-caption'],'homes');
    for(const pip of milestonePips){const house=Number(pip.dataset.home);pip.dataset.built=String(house<=growth.houses);pip.dataset.next=String(!growth.complete&&house>growth.houses&&house<=growth.next);}
    nodes.progress.setAttribute('stroke-dasharray',`${growth.progress} 1`);
    nodes.development.dataset.complete=String(growth.complete);
    const development=growth.complete?`City level 5. ${growth.houses} homes. Maximum level.`:`${growth.level?`City level ${growth.level}`:'Outpost'}. ${growth.houses} of ${growth.next} homes toward ${growth.level?'the next level':'forming a city'}.`;
    nodes.development.setAttribute('aria-label',development);
    text(nodes['day-phase'],night?'Night':'Day');nodes['day-phase'].hidden=loopMode;
    nodes['production-clock'].hidden=!loopMode;nodes['production-clock'].dataset.paused=String(!clock.daytime);
    text(nodes['clock-time'],clock.label);nodes['clock-progress'].setAttribute('stroke-dasharray',`${clock.progress} 1`);
    nodes['production-clock'].title=clock.description;nodes['production-clock'].setAttribute('aria-label',clock.description);
    const phaseSymbol=night?'moon':'sun';
    if(nodes['phase-symbol'].dataset.kind!==phaseSymbol){nodes['phase-symbol'].innerHTML=symbols[phaseSymbol];nodes['phase-symbol'].dataset.kind=phaseSymbol;}
    nodes['build-actions'].hidden=!building;
    text(nodes.placement,connected?'Joins city':'New home');
    nodes.placement.setAttribute('aria-label',`Spend ${costLabel}. ${connected?'Joins a city with a path.':'Paths form at three nearby homes.'}`);
    const invalidReason=reason||construction.shortage||'Choose clear, level ground';
    text(nodes.validity,!ready?'Preparing…':canBuild?'':invalidReason.replace(/[.!]$/,''));
    nodes.validity.hidden=ready&&canBuild;
    nodes.validity.dataset.valid=String(Boolean(canBuild));
    nodes['rail-actions'].hidden=!railPlanning;nodes['rail-actions'].dataset.stage=rail.stage;
    text(nodes['rail-cost'],number.format(rail.cost));nodes['rail-cost'].parentElement.setAttribute('aria-label',`${rail.cost} ${rail.costResource}`);
    const railIcon=rail.costResource==='resources'?'resources':'coin';if(nodes['rail-cost-symbol'].dataset.icon!==railIcon){nodes['rail-cost-symbol'].innerHTML=symbols[railIcon];nodes['rail-cost-symbol'].dataset.icon=railIcon;}text(nodes['rail-selection'],rail.selection);text(nodes['rail-status'],rail.status);
    nodes['rail-status'].hidden=!rail.status;
    nodes['rail-status'].dataset.kind=rail.statusKind;
    buttons['rail-reverse'].hidden=!rail.canReverse;buttons['rail-reverse'].disabled=!ready;buttons['rail-reverse'].setAttribute('aria-pressed',String(rail.reversed));
    buttons['rail-build'].hidden=!rail.showConfirm;buttons['rail-build'].disabled=!railPlanning||!rail.canBuild;
    buttons['rail-build'].setAttribute('aria-label',rail.canBuild?`Build railway. Spend ${rail.cost} ${rail.costResource}. ${rail.selection}.`:`Cannot build railway. ${rail.status}.`);
    buttons.rail.hidden=walking;buttons.axe.hidden=!walking;buttons.house.hidden=!walking;
    buttons.rail.setAttribute('aria-label',`Plan a railway. Costs ${rail.cost} ${rail.costResource}. ${rail.hasCity?'Click two cities, station ends or tracks, or drag between them.':`Grow to ${rail.minHomes} homes first.`}`);
    buttons.axe.setAttribute('aria-pressed',String(tool==='axe'));buttons.house.setAttribute('aria-pressed',String(building));buttons.rail.setAttribute('aria-pressed',String(railPlanning));
    const harvestIcon=targetOre?'ore':'axe',harvestLabel=targetOre?'Mine':'Chop';
    const harvestShortcut=combat?'F':'E',harvestKey=combat?'F or click':'E or click';
    text(buttons.axe.querySelector('[data-action-label]'),harvestLabel);text(buttons.axe.querySelector('[data-action-key]'),harvestShortcut);buttons.axe.title=`${harvestLabel} · ${harvestShortcut}`;buttons.axe.setAttribute('aria-keyshortcuts',harvestShortcut);
    buttons.axe.setAttribute('aria-label',`${targetOre?'Mine nearby ore':loopMode?'Chop trees or mine ore':'Chop a nearby tree'}. ${harvestKey}.`);
    if(buttons.axe.dataset.icon!==harvestIcon){buttons.axe.querySelector('[data-action-icon]').innerHTML=symbols[harvestIcon];buttons.axe.dataset.icon=harvestIcon;}
    buttons.house.setAttribute('aria-label',`Place a house. Costs ${costLabel}. ${construction.readiness}`);
    buttons.house.title='Build · B';
    for(const key of ['axe','house','rail','view','cancel','rail-cancel'])buttons[key].disabled=!ready;
    buttons.axe.disabled=!ready||!walking;buttons.house.disabled=!ready||!walking;
    buttons.build.disabled=!ready||!canBuild||!building;
    buttons.build.setAttribute('aria-label',canBuild?`Build house. Spend ${costLabel}. ${connected?'Joins a city.':'Paths form at three nearby homes.'}`:`Cannot build here. ${invalidReason}`);
    text(viewLabel,walking?'Map':'Walk');buttons.view.title=`${walking?'Map':'Walk'} · V`;buttons.view.setAttribute('aria-label',walking?'Switch to overview':'Return to your traveller');
    const viewIcon=walking?'map':'walk';if(buttons.view.dataset.icon!==viewIcon){buttons.view.querySelector('[data-action-icon]').innerHTML=symbols[viewIcon];buttons.view.dataset.icon=viewIcon;}
    nodes.movement.hidden=true;
    const toolAnnouncement=railPlanning?`Railway selected. ${rail.cost} ${rail.costResource}. ${rail.selection}. ${rail.status}. ${rail.showConfirm&&railway?.code!=='out-of-range'?'Drag route dots to adjust. ':''}${rail.canBuild?'Enter confirms the purchase. ':''}Escape cancels.`:building?'House placement selected. Aim at clear ground. Enter places; Escape cancels.':walking?targetOre?`Ore selected. ${harvestKey} mines.`:loopMode?`Chop trees or mine ore with ${harvestKey}.`:`Axe selected. ${harvestKey} chops a nearby tree.`:'T plans a railway. V returns to your traveller to build houses.';
    const announcement=[ready?loopMode?`${displayLogs} resources. ${food} food. ${gold} gold.`:`${displayLogs} ${economic?'available timber':'logs'}. ${gold} gold.`:'Preparing your clearing.',development,toolAnnouncement,walking?'':'Overview.',message].filter(Boolean).join(' ');
    if(announcement!==announced){text(nodes.announcements,announcement);announced=announcement;}
  }
  function showIncome({amount,days=1}={}){
    const earned=count(amount);if(disposed||current.economic==='loops'||!earned)return false;
    clearTimeout(incomeTimer);incomeAnimation?.cancel();
    text(nodes['income-amount'],`+${number.format(earned)}`);
    text(nodes['income-label'],days>1?`${count(days)} days' earnings`:"Day's earnings");
    nodes.income.hidden=false;Object.assign(nodes.income.dataset,{amount:String(earned),days:String(Math.max(1,count(days)))});
    incomeAnimation=nodes.income.animate?.(reducedMotion?[
      {opacity:0,offset:0},{opacity:1,offset:.08},{opacity:1,offset:.84},{opacity:0,offset:1},
    ]:[
      {opacity:0,transform:'translateY(12px)',offset:0},{opacity:1,transform:'translateY(0)',offset:.09},
      {opacity:1,transform:'translateY(0)',offset:.80},{opacity:0,transform:'translateY(-8px)',offset:1},
    ],{duration:4200,easing:'ease-out',fill:'both'});
    incomeTimer=setTimeout(()=>{nodes.income.hidden=true;incomeAnimation?.cancel();incomeAnimation=null;incomeTimer=null;},4200);
    return true;
  }
  update();
  return {root,update,showIncome,dispose(){disposed=true;clearTimeout(incomeTimer);incomeAnimation?.cancel();root.removeEventListener('click',activate);for(const name of ['pointerdown','pointerup','dblclick','keydown','keyup','wheel'])root.removeEventListener(name,stop);root.remove();}};
}
