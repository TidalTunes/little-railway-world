import {Matrix4,Ray,Vector3} from 'three';
import {surfaceCoordinates,surfaceDistance,surfaceFrame,surfacePoint} from './world-surface.js';
import {pickWorldGround} from './world-picking.js';
import {walkingPlacementShapes,walkingRayDistance} from './walking-collision.js';

import {MILITARY_RULES} from './military-simulation.js';

/** Pick the point beneath the crosshair in the world root's physical frame.
 * Direct weapons see the first visible surface; artillery can designate the
 * terrain for its separate ballistic trace. Reused scratch avoids frame churn. */
export function createMilitaryAim(world){
  const point=new Vector3(),center=new Vector3(),relative=new Vector3();
  const localRay=new Ray(),frame=new Matrix4(),inverse=new Matrix4();
  let source=null,bodies=[],nearby=[],focus={x:Infinity,z:Infinity},lastRange=0;
  const chart=p=>{if(!world.surface)return{x:p.x,y:p.y,z:p.z};const c=surfaceCoordinates(world,p);return{x:c.x,y:c.elevation,z:c.z};};
  return function pick({ray,unit,units=[],placements=[],railCollisions=null,range,groundBeyondRange=false,terrainOnly=false}){
    surfacePoint(world,unit.x,unit.y+.5,unit.z,center);
    relative.subVectors(center,ray.origin);const along=relative.dot(ray.direction),perpendicular=Math.max(0,relative.lengthSq()-along*along);
    let nearest=Math.max(.1,along+Math.sqrt(Math.max(0,range*range-perpendicular))),hit='range',unitId=null;
    const ground=pickWorldGround(world,ray);
    if(ground){surfacePoint(world,ground.x,ground.y,ground.z,point);const d=point.distanceTo(ray.origin);if(d<nearest||groundBeyondRange){nearest=d;hit='terrain';}}
    // Artillery designates a landing point. Crossing a vehicle silhouette
    // must not lift that point onto its roof; the ballistic trace still
    // handles any cover between the barrel and the designated ground.
    if(terrainOnly){ray.at(nearest,point);return{point:chart(point),hit,unitId};}
    if(placements!==source){source=placements;bodies=placements.flatMap(p=>walkingPlacementShapes(world,p)).filter(body=>!body.cameraOnly);focus.x=Infinity;}
    // Filter by the ray's bounded catchment, not by every decorative mesh.
    if(range!==lastRange||!Number.isFinite(focus.x)||surfaceDistance(world,unit,focus)>2){
      nearby=bodies.filter(body=>surfaceDistance(world,unit,body.item)<range+(body.item.radius??4)+3);
      focus={x:unit.x,z:unit.z};lastRange=range;
    }
    let obstruction=walkingRayDistance(nearby,ray.origin,ray.direction,nearest,{includeSupports:true});
    if(railCollisions){ray.at(nearest*.5,point);obstruction=walkingRayDistance(railCollisions.queryBodies(chart(point),nearest*.5+.5),ray.origin,ray.direction,obstruction,{includeSupports:true});}
    if(obstruction<nearest){nearest=Math.max(.02,obstruction);hit='obstacle';}
    for(const other of units){
      if(other===unit||other.id===unit.id||other.founder||other.hp<=0||surfaceDistance(world,unit,other)>range+(other.radius??1.4))continue;
      surfaceFrame(world,other.x,other.z,frame);surfacePoint(world,other.x,other.y,other.z,center);frame.setPosition(center);
      localRay.copy(ray).applyMatrix4(inverse.copy(frame).invert());
      // Match the simulation's rounded hit body, including its small aim
      // tolerance. A visible corner of a box must not promise a false hit.
      const spec=MILITARY_RULES[other.kind],rx=(other.radius??spec.radius)+.06,ry=spec.height*.5+.06;
      const vx=localRay.origin.x/rx,vy=(localRay.origin.y-spec.height*.5)/ry,vz=localRay.origin.z/rx;
      const dx=localRay.direction.x/rx,dy=localRay.direction.y/ry,dz=localRay.direction.z/rx;
      const a=dx*dx+dy*dy+dz*dz,b=vx*dx+vy*dy+vz*dz,c=vx*vx+vy*vy+vz*vz-1,discriminant=b*b-a*c;
      if(discriminant<0)continue;
      const root=Math.sqrt(discriminant),entry=(-b-root)/a,exit=(-b+root)/a,d=entry>=0?entry:exit;
      if(d>=0&&d<nearest){nearest=d;hit='unit';unitId=other.id;}
    }
    ray.at(nearest,point);return{point:chart(point),hit,unitId};
  };
}
