import {BufferAttribute,BufferGeometry,DoubleSide,Group,Line,LineBasicMaterial,Mesh,MeshBasicMaterial,RingGeometry,Vector3} from 'three';
import {surfaceFrame,surfacePoint} from './world-surface.js';
import {worldSurface} from './world-model.js';

/** A single reusable aiming guide for the possessed artillery, not a pool
 * per weapon. Its trajectory is supplied by the authoritative shot solver. */
export function createMilitaryTrajectory(parent,world){
  const root=new Group();root.name='artillery-aim-guide';root.visible=false;parent.add(root);
  const vertices=new Float32Array(65*3),geometry=new BufferGeometry();geometry.setAttribute('position',new BufferAttribute(vertices,3));
  const ink=new LineBasicMaterial({color:'#e8efcd',transparent:true,opacity:.8,depthWrite:false,toneMapped:false});
  const arc=new Line(geometry,ink);arc.frustumCulled=false;arc.matrixAutoUpdate=false;root.add(arc);
  const ringGeometry=new RingGeometry(.94,1,64).rotateX(-Math.PI/2),ringMaterial=new MeshBasicMaterial({color:'#d9dca0',transparent:true,opacity:.8,side:DoubleSide,depthWrite:false,depthTest:false,toneMapped:false});
  const ring=new Mesh(ringGeometry,ringMaterial);ring.renderOrder=6;ring.matrixAutoUpdate=false;ring.frustumCulled=false;root.add(ring);
  const point=new Vector3();
  return{root,update(unit,preview,visible){
    root.visible=!!visible&&!!unit&&!!preview;if(!root.visible)return;
    const {localFrom:a,localTo:b,arcHeight=0,to}=preview;
    if(!a||!b||!to){root.visible=false;return;}
    for(let i=0;i<=64;i++){const t=i/64;vertices[i*3]=a.x+(b.x-a.x)*t;vertices[i*3+1]=a.y+(b.y-a.y)*t+4*arcHeight*t*(1-t);vertices[i*3+2]=a.z+(b.z-a.z)*t;}
    geometry.attributes.position.needsUpdate=true;
    surfaceFrame(world,unit.x,unit.z,arc.matrix);arc.matrix.setPosition(surfacePoint(world,unit.x,unit.y,unit.z,point));arc.matrixWorldNeedsUpdate=true;
    const ground=worldSurface(world,to.x,to.z),height=Math.max(to.y??0,ground.height??0)+.055;
    surfaceFrame(world,to.x,to.z,ring.matrix);ring.matrix.setPosition(surfacePoint(world,to.x,height,to.z,point));ring.matrix.scale(point.setScalar(preview.splash??3.8));ring.matrixWorldNeedsUpdate=true;
    const color=preview.valid===false?'#e67d68':'#e8efb6';ink.color.set(color);ringMaterial.color.set(color);
  },dispose(){root.removeFromParent();geometry.dispose();ink.dispose();ringGeometry.dispose();ringMaterial.dispose();}};
}
