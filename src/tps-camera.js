const profile=(base,aim)=>Object.freeze({...base,aim:Object.freeze(aim)});
export const TPS_CAMERA=Object.freeze({
  soldier:profile({distance:2.85,height:.82,shoulder:.44,pitch:.035},{distance:.72,height:.60,shoulder:.28,fov:28}),
  tank:profile({distance:6,height:1.8,shoulder:1.25,pitch:.06},{distance:2.5,height:1.72,shoulder:.22,fov:29}),
  artillery:profile({distance:6,height:1.65,shoulder:1.15,pitch:.045},{distance:3.5,height:1.72,shoulder:.75,fov:39}),
  helicopter:profile({distance:8,height:1.6,shoulder:1.5,pitch:.07},{distance:3.6,height:1.45,shoulder:.38,fov:32}),
});
const mix=(a,b,t)=>a+(b-a)*t;
// An elevated gunner's view: the carriage remains below the camera, with
// enough ground ahead to place a shell without flattening the battlefield.
export const ARTILLERY_OVERHEAD=Object.freeze({ahead:22,height:18,back:38,fov:58});
/** Camera effects stay cosmetic and frame-rate independent. Zero-dt render
 * refreshes can receive a new shot but never advance or reset a transition. */
export function createTpsCameraState(){
  let id=null,kind='soldier',blend=0,overhead=false,top=0,fireHold=0,kick=0,sequence=0,side=0,motionReduced=false;
  return{
    update(unit,dt,input={},reducedMotion){
      if(reducedMotion!==undefined)motionReduced=!!reducedMotion;
      if(unit.id!==id){id=unit.id;kind=unit.kind;blend=top=fireHold=kick=0;overhead=false;sequence=unit.shotSequence??0;}
      if(input.aimPressed&&kind==='artillery')overhead=!overhead;
      if((unit.shotSequence??0)!==sequence){sequence=unit.shotSequence??0;fireHold=.3;side=Math.sin(sequence*2.39996);kick=Math.min(.045,kick+({soldier:.007,tank:.026,artillery:.032,helicopter:0}[kind]??0));}
      if(dt>0){
        if(input.fire)fireHold=.3;else fireHold=Math.max(0,fireHold-dt);
        const target=kind==='artillery'?(!overhead&&fireHold>0?.35:0):input.aim?1:fireHold>0?.38:0;
        blend=mix(blend,target,1-Math.exp(-12*dt));top=mix(top,Number(overhead),1-Math.exp(-7*dt));kick*=Math.exp(-17*dt);
      }
      const p=TPS_CAMERA[kind]??TPS_CAMERA.soldier,a=p.aim;
      return{distance:mix(p.distance,a.distance,blend),height:mix(p.height,a.height,blend),shoulder:mix(p.shoulder,a.shoulder,blend),
        fov:mix(mix(54,a.fov,blend),ARTILLERY_OVERHEAD.fov,top),blend,top,overhead,recoil:motionReduced||overhead?0:kick*(1-top),yawKick:motionReduced||overhead?0:kick*side*.28*(1-top)};
    },
    get overhead(){return overhead;},get blend(){return blend;},
    leave(){overhead=false;},
  };
}
