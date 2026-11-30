import {polylineTree} from './spatial-index.js';
import {createMilitarySpatial} from './military-spatial.js';
import {walkingTrainShapes,walkingRailSegments,walkingRailShapes,walkingRailHeight,walkingContact} from './walking-collision.js';
import {surfaceDistance,surfaceDisplacement,surfaceOffset} from './world-surface.js';
const EMPTY=Object.freeze([]);

/** Shared CPU collision geometry, independent of camera streaming. Rails are
 * traversable decks; active carriages are solid. A moving fleet only rebuilds
 * its small dynamic index, never the static scenery or navigation cache. */
export function createRailCollisionWorld(world,{getLines=()=>world.lines??EMPTY,getTrains=()=>EMPTY}={}){
  let lines=null,trains=null,tree=polylineTree([]),cars=createMilitarySpatial(world),revision=0;
  const stats={railRebuilds:0,trainRebuilds:0,cars:0};
  function refresh(){
    const nextLines=getLines()??EMPTY;
    if(nextLines!==lines){lines=nextLines;tree=polylineTree(lines);revision++;stats.railRebuilds++;}
    const nextTrains=getTrains()??EMPTY;
    if(nextTrains!==trains){
      trains=nextTrains;cars=createMilitarySpatial(world);stats.cars=0;stats.trainRebuilds++;
      for(const train of trains)for(const body of walkingTrainShapes(world,[train],train,Infinity)){
        cars.insert(body,body.item,Math.hypot(body.width,body.depth)*.5);stats.cars++;
      }
    }
  }
  function trainBodies(point,radius=2){return cars.query(point,radius);}
  function groundAt(point,terrain,previousHeight){
    // A raised crossing is a ceiling when approached from below. Permit the
    // normal ballast curb, then retain the current deck while traversing it.
    const reference=Number.isFinite(previousHeight)?previousHeight:terrain.height;
    const rail=walkingRailHeight(world,walkingRailSegments(world,tree,point,2),point,reference+.14,.32);
    return rail===null?terrain:{type:'ground',height:rail,rail:true};
  }
  function contact(point,height,radius,bodyHeight,out={}){
    return walkingContact(world,trainBodies(point,radius),point,height,radius,bodyHeight,out);
  }
  function deckContact(point,height,radius,bodyHeight,out={}){
    // Ground units step onto these slabs; aircraft must respect both their
    // top and underside. Reuse the projectile volumes without turning the
    // low ballast curb into an obstacle for ground navigation.
    const bodies=walkingRailShapes(world,walkingRailSegments(world,tree,point,radius+2));
    for(const body of bodies)body.support=false;
    return walkingContact(world,bodies,point,height,radius,bodyHeight,out);
  }
  function segmentClear(from,to,radius,bodyHeight=.8){
    const displacement=surfaceDisplacement(world,from,to,{}),length=surfaceDistance(world,from,to),steps=Math.max(1,Math.ceil(length/.3));
    for(let i=0;i<=steps;i++){
      const t=i/steps,p=surfaceOffset(world,from.x,from.z,displacement.x*t,displacement.z*t);
      if(contact(p,(from.y??0)+((to.y??from.y??0)-(from.y??0))*t,radius,bodyHeight))return false;
    }
    return true;
  }
  function queryBodies(point,radius=2){return [...trainBodies(point,radius),...walkingRailShapes(world,walkingRailSegments(world,tree,point,radius+2))];}
  refresh();return{refresh,trainBodies,queryBodies,groundAt,contact,deckContact,segmentClear,get revision(){return revision;},get stats(){return{...stats};},dispose(){cars.clear();lines=trains=null;}};
}
