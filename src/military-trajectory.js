import {BufferAttribute,BufferGeometry,DoubleSide,Group,Line,LineBasicMaterial,Mesh,MeshBasicMaterial,RingGeometry,Vector3} from 'three';
import {surfaceFrame,surfaceOffset,surfacePoint} from './world-surface.js';
import {worldSurface} from './world-model.js';

const finitePoint=point=>point&&Number.isFinite(point.x)&&Number.isFinite(point.y)&&Number.isFinite(point.z);

/** One reusable guide for the cursor's intended firing solution. The shared
 * shot solver owns the path; presentation never interpolates its endpoints
 * or treats a traversing barrel as an invalid target. */
export function createMilitaryTrajectory(parent,world){
  const root=new Group();root.name='artillery-aim-guide';root.visible=false;parent.add(root);
  const vertices=new Float32Array(65*3),geometry=new BufferGeometry();geometry.setAttribute('position',new BufferAttribute(vertices,3));
  const ink=new LineBasicMaterial({color:'#e8efcd',transparent:true,opacity:.8,depthWrite:false,toneMapped:false});
  const arc=new Line(geometry,ink);arc.frustumCulled=false;arc.matrixAutoUpdate=false;root.add(arc);
  const ringGeometry=new RingGeometry(.94,1,64).rotateX(-Math.PI/2),ringMaterial=new MeshBasicMaterial({color:'#ebc96f',transparent:true,opacity:.8,side:DoubleSide,depthWrite:false,depthTest:false,toneMapped:false});
  const ring=new Mesh(ringGeometry,ringMaterial);ring.renderOrder=6;ring.matrixAutoUpdate=false;ring.frustumCulled=false;root.add(ring);
  const rangeSegments=128,rangePositions=new Float32Array((rangeSegments+1)*6),rangeGeometry=new BufferGeometry();
  rangeGeometry.setAttribute('position',new BufferAttribute(rangePositions,3));
  const indices=[];for(let i=0;i<rangeSegments;i++){const a=i*2;indices.push(a,a+1,a+2,a+1,a+3,a+2);}rangeGeometry.setIndex(indices);
  const rangeMaterial=new MeshBasicMaterial({color:'#ebc96f',transparent:true,opacity:.62,side:DoubleSide,depthWrite:false,depthTest:false,toneMapped:false});
  const rangeRing=new Mesh(rangeGeometry,rangeMaterial);rangeRing.name='artillery-range';rangeRing.renderOrder=5;rangeRing.frustumCulled=false;root.add(rangeRing);
  const point=new Vector3(),offset={},cached={x:Infinity,z:Infinity,range:0};
  const lastPath={ax:NaN,ay:NaN,az:NaN,bx:NaN,by:NaN,bz:NaN,height:NaN};
  function updateRange(unit,radius){
    rangeRing.visible=Number.isFinite(radius)&&radius>0;if(!rangeRing.visible)return;
    if(Math.hypot(unit.x-cached.x,unit.z-cached.z)<.08&&radius===cached.range)return;
    Object.assign(cached,{x:unit.x,z:unit.z,range:radius});
    for(let i=0;i<=rangeSegments;i++){
      const angle=i/rangeSegments*Math.PI*2;
      for(let edge=0;edge<2;edge++){
        const distance=radius+(edge?0:-.14);
        surfaceOffset(world,unit.x,unit.z,Math.cos(angle)*distance,Math.sin(angle)*distance,offset);
        const ground=worldSurface(world,offset.x,offset.z);
        surfacePoint(world,offset.x,(ground.height??0)+.08,offset.z,point).toArray(rangePositions,(i*2+edge)*3);
      }
    }
    rangeGeometry.attributes.position.needsUpdate=true;
  }
  return{root,update(unit,preview,visible){
    root.visible=!!visible&&!!unit&&!!preview;if(!root.visible)return;
    const {localFrom:a,localTo:b,arcHeight=0,to}=preview;
    if(!finitePoint(a)||!finitePoint(b)||!finitePoint(to)||!Number.isFinite(arcHeight)){root.visible=false;return;}
    arc.visible=!preview.footprintOnly;
    updateRange(unit,preview.footprintOnly?0:preview.range);
    if(lastPath.ax!==a.x||lastPath.ay!==a.y||lastPath.az!==a.z||lastPath.bx!==b.x||lastPath.by!==b.y||lastPath.bz!==b.z||lastPath.height!==arcHeight){
      lastPath.ax=a.x;lastPath.ay=a.y;lastPath.az=a.z;lastPath.bx=b.x;lastPath.by=b.y;lastPath.bz=b.z;lastPath.height=arcHeight;
      for(let i=0;i<=64;i++){const t=i/64;vertices[i*3]=a.x+(b.x-a.x)*t;vertices[i*3+1]=a.y+(b.y-a.y)*t+4*arcHeight*t*(1-t);vertices[i*3+2]=a.z+(b.z-a.z)*t;}
      geometry.attributes.position.needsUpdate=true;
    }
    surfaceFrame(world,unit.x,unit.z,arc.matrix);arc.matrix.setPosition(surfacePoint(world,unit.x,unit.y,unit.z,point));arc.matrixWorldNeedsUpdate=true;
    const ground=worldSurface(world,to.x,to.z),height=Math.max(to.y??0,ground.height??0)+.055;
    surfaceFrame(world,to.x,to.z,ring.matrix);ring.matrix.setPosition(surfacePoint(world,to.x,height,to.z,point));ring.matrix.scale(point.setScalar(preview.splash??3.8));ring.matrixWorldNeedsUpdate=true;
  },dispose(){root.removeFromParent();geometry.dispose();ink.dispose();ringGeometry.dispose();ringMaterial.dispose();rangeGeometry.dispose();rangeMaterial.dispose();}};
}
