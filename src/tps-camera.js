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
  let id=null,kind='soldier',blend=0,overhead=false,top=0,fireHold=0,kick=0,sequence=0,side=0,motionReduced=false,rumble=0,rumbleTime=0;
  return{
    update(unit,dt,input={},reducedMotion){
      if(reducedMotion!==undefined)motionReduced=!!reducedMotion;
      if(unit.id!==id){id=unit.id;kind=unit.kind;blend=top=fireHold=kick=rumble=rumbleTime=0;overhead=false;sequence=unit.shotSequence??0;}
      if(unit.founder){blend=top=fireHold=kick=rumble=0;overhead=false;return{distance:3.25,height:.72,shoulder:0,fov:54,blend:0,top:0,overhead:false,recoil:0,yawKick:0,rumbleX:0,rumbleY:0,rumbleRoll:0};}
      if(unit.hp<=0)rumble=0;
      if(input.aimPressed&&kind==='artillery')overhead=!overhead;
      if((unit.shotSequence??0)!==sequence){sequence=unit.shotSequence??0;fireHold=.3;side=Math.sin(sequence*2.39996);kick=Math.min(.045,kick+({soldier:.007,tank:.026,artillery:.032,helicopter:0}[kind]??0));}
      if(dt>0){
        if(input.fire)fireHold=.3;else fireHold=Math.max(0,fireHold-dt);
        const target=kind==='artillery'?(!overhead&&fireHold>0?.35:0):input.aim?1:fireHold>0?.38:0;
        blend=mix(blend,target,1-Math.exp(-12*dt));top=mix(top,Number(overhead),1-Math.exp(-7*dt));kick*=Math.exp(-17*dt);
        const rush=kind==='tank'&&unit.hp!==0&&unit.rushRemaining>0?Math.min(1,Math.abs(unit.speed??0)/16)*Math.min(1,unit.rushRemaining/.25):0;
        rumble=mix(rumble,rush,1-Math.exp(-14*dt));rumbleTime+=dt;
      }
      const p=TPS_CAMERA[kind]??TPS_CAMERA.soldier,a=p.aim;
      // Move the view and its target together: tread vibration must not steer
      // the turret or accumulate into the player's viewing direction.
      const vibration=motionReduced?0:rumble*(1-blend*.55);
      return{distance:mix(p.distance,a.distance,blend),height:mix(p.height,a.height,blend),shoulder:mix(p.shoulder,a.shoulder,blend),
        fov:mix(mix(54,a.fov,blend),ARTILLERY_OVERHEAD.fov,top),blend,top,overhead,recoil:motionReduced||overhead?0:kick*(1-top),yawKick:motionReduced||overhead?0:kick*side*.28*(1-top),
        rumbleX:vibration*.028*Math.sin(rumbleTime*43),rumbleY:vibration*.018*Math.sin(rumbleTime*61),rumbleRoll:vibration*.0022*Math.sin(rumbleTime*37)};
    },
    get overhead(){return overhead;},get blend(){return blend;},
    leave(){overhead=false;rumble=rumbleTime=0;},
  };
}
