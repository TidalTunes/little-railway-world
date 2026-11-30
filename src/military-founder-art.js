import * as THREE from 'three';
import {M} from './palette.js';
import {applySceneStyle} from './scene-style.js';
import {createTravellerArt,poseTravellerArt,TRAVELLER_SWING_DURATION} from './traveller-art.js';
import {chartHeadingForSurface,rigidSurfacePoseMatrix} from './world-surface.js';

const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,n));
const finite=n=>Number.isFinite(n)?n:0;

/** The founder is the original axe traveller, with one shared articulated
 * template. All visible players share four shape batches and one shadow batch;
 * a large match does not create a separate mesh hierarchy for every player. */
export function createMilitaryFounderArt(parent,world,{capacity=144,colorFor}={}){
  const root=new THREE.Group();root.name='military-founders';parent.add(root);
  const template=createTravellerArt(new THREE.Group(),{coatMaterial:M.teal,capMaterial:M.teal,trouserMaterial:M.roofBlue});
  const buckets=new Map(),parts=[];
  template.root.traverse(mesh=>{
    if(!mesh.isMesh)return;
    let bucket=buckets.get(mesh.geometry);
    if(!bucket){bucket={geometry:mesh.geometry,parts:[],mesh:null};buckets.set(mesh.geometry,bucket);}
    const part={source:mesh,role:mesh.material===M.teal?'body':mesh.material===M.roofBlue?'dark':null,color:mesh.material.color,bucket};
    bucket.parts.push(part);parts.push(part);
  });
  const materials=[];
  for(const [index,bucket]of [...buckets.values()].entries()){
    const steel=bucket.parts[0].source.name==='axe-head';
    const material=applySceneStyle(new THREE.MeshStandardMaterial({color:0xffffff,roughness:steel?.6:1,metalness:steel?.35:0,flatShading:true,name:steel?'founder-axe-steel':'founder-paint'}));materials.push(material);
    const mesh=new THREE.InstancedMesh(bucket.geometry,material,capacity*bucket.parts.length);mesh.name=`founder-shape-${index}`;
    mesh.castShadow=mesh.receiveShadow=true;mesh.frustumCulled=false;mesh.count=0;mesh.visible=false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);mesh.setColorAt(0,new THREE.Color(0xffffff));mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);root.add(mesh);bucket.mesh=mesh;
  }
  const shadows=new THREE.InstancedMesh(template.shadow.geometry,template.shadow.material,capacity);shadows.name='founder-contact-shadows';shadows.count=0;shadows.visible=false;shadows.frustumCulled=false;shadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);root.add(shadows);
  const pose=new THREE.Matrix4(),matrix=new THREE.Matrix4(),shadowTilt=new THREE.Matrix4().makeRotationX(-Math.PI/2);
  let count=0,disposed=false;
  return{root,
    begin(){count=0;for(const bucket of buckets.values())bucket.mesh.count=0;shadows.count=0;},
    add(unit,{reducedMotion=false}={}){
      if(disposed||count>=capacity)return;
      const source=unit.source??unit,colors=colorFor(unit),speed=Math.max(0,finite(source.speed??(unit.moving?1:0)));
      const moving=reducedMotion?0:clamp(speed/.7),running=reducedMotion?0:(unit.sprinting?1:0);
      poseTravellerArt(template,{gait:reducedMotion?0:finite(source.gait??unit.founderGait),moving,running,grounded:source.grounded!==false&&!(source.jumpHeight>0),
        swingElapsed:TRAVELLER_SWING_DURATION-clamp(finite(source.swingTime),0,TRAVELLER_SWING_DURATION)});
      template.root.updateMatrixWorld(true);
      const heading=chartHeadingForSurface(world,unit.x,unit.z,unit.heading??0);
      rigidSurfacePoseMatrix(world,unit.x,unit.y+(unit.founderSoleOffset??0),unit.z,heading,pose);
      for(const part of parts){const mesh=part.bucket.mesh,index=mesh.count++;matrix.multiplyMatrices(pose,part.source.matrixWorld);mesh.setMatrixAt(index,matrix);mesh.setColorAt(index,part.role?colors[part.role]:part.color);}
      rigidSurfacePoseMatrix(world,unit.x,(unit.groundY??unit.y)+.036,unit.z,heading,matrix);matrix.multiply(shadowTilt);shadows.setMatrixAt(shadows.count++,matrix);count++;
    },
    end(){for(const bucket of buckets.values()){const mesh=bucket.mesh;mesh.visible=mesh.count>0;if(mesh.count){mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;}}shadows.visible=shadows.count>0;if(shadows.count)shadows.instanceMatrix.needsUpdate=true;},
    get stats(){return{visible:count,capacity,batches:buckets.size+1};},
    dispose(){if(disposed)return;disposed=true;for(const bucket of buckets.values())bucket.mesh.dispose();shadows.dispose();materials.forEach(material=>material.dispose());template.dispose();root.removeFromParent();},
  };
}
