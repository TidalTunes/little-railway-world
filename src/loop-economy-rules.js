/** Shared launch-economy prices and calendar timings. Legacy economy is separate. */
export const LOOP_ECONOMY_RULES=Object.freeze({
  startResources:200,startFood:12,startGold:50,houseResources:40,houseFood:2,
  productionSeconds:60,daySeconds:300,nightSeconds:300,
  trackUnitLength:48,trackResourcesPerUnit:10,trainBase:100,trainPerCar:0,
  resourceProduction:10,foodProduction:1,resourcePickup:20,resourcePickupStock:10,
  pickup:2,pickupStock:1,pickupGold:1,speed:5,dwell:1,acceleration:6,deceleration:6,trafficStep:1/30,
  chopResources:1,miningSeconds:1.2,
});

/** Automation has its own scale: manual chopping/mining stays at one unit.
 * Food retains its original supply and loading cadence. */
export function loopProductionAmount(resource,population){
  if(!Number.isSafeInteger(population)||population<0)return 0;
  const amount=population*(resource==='resources'?LOOP_ECONOMY_RULES.resourceProduction:resource==='food'?LOOP_ECONOMY_RULES.foodProduction:0);
  return Number.isSafeInteger(amount)?amount:0;
}

export function loopPickupAmount(resource){
  return resource==='resources'?LOOP_ECONOMY_RULES.resourcePickup:resource==='food'?LOOP_ECONOMY_RULES.pickup:0;
}

export function loopPickupStock(resource){
  return resource==='resources'?LOOP_ECONOMY_RULES.resourcePickupStock:resource==='food'?LOOP_ECONOMY_RULES.pickupStock:0;
}

export function loopTrackCost(distance){
  return Number.isFinite(distance)&&distance>=0?Math.ceil(distance/LOOP_ECONOMY_RULES.trackUnitLength)*LOOP_ECONOMY_RULES.trackResourcesPerUnit:Infinity;
}

export function loopTrainCost(cityCount){
  return Number.isSafeInteger(cityCount)&&cityCount>0?LOOP_ECONOMY_RULES.trainBase+Math.max(0,cityCount-1)*LOOP_ECONOMY_RULES.trainPerCar:Infinity;
}
