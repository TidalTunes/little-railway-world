/** Shared ability definitions and projectile curves. The simulation and VFX
 * sample this exact local-space trajectory, including the missile helix. */
export const MILITARY_ABILITIES=Object.freeze({
  soldier:Object.freeze({name:'Rapid fire',cooldown:15,duration:5,attackRate:3,spreadMultiplier:.3}),
  tank:Object.freeze({name:'Piercing shot',cooldown:12,damageMultiplier:2}),
  artillery:Object.freeze({name:'Barrage',cooldown:25,rounds:10,radius:7,launchInterval:.12}),
  helicopter:Object.freeze({name:'Helix missiles',cooldown:18,rounds:2,speed:45,attack:7,splash:5,radius:.6,turns:3}),
});
export const MILITARY_CONTROL_BONUS=Object.freeze({health:3,speed:1.5});
export function militaryProjectileLocalPoint(path,t,out={}){
  const a=path.localFrom,b=path.localTo,dx=b.x-a.x,dy=b.y-a.y,dz=b.z-a.z;
  out.x=a.x+dx*t;out.y=a.y+dy*t+4*(path.arcHeight??0)*t*(1-t);out.z=a.z+dz*t;
  if(path.helixRadius){
    const length=Math.max(1e-9,Math.hypot(dx,dy,dz)),flat=Math.hypot(dx,dz),rx=flat>1e-9?dz/flat:1,rz=flat>1e-9?-dx/flat:0;
    const ux=dy/length*rz,uy=(dz*rx-dx*rz)/length,uz=-dy/length*rx;
    const angle=(path.helixPhase??0)+t*(path.helixTurns??3)*Math.PI*2,radius=path.helixRadius*Math.sin(Math.PI*t),cos=Math.cos(angle)*radius,sin=Math.sin(angle)*radius;
    out.x+=rx*cos+ux*sin;out.y+=uy*sin;out.z+=rz*cos+uz*sin;
  }
  return out;
}
