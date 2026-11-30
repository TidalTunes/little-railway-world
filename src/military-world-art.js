import * as THREE from 'three';
import {createMilitaryBatch,INFANTRY_FALL_DURATION} from './military-batch.js';
import {createMilitaryEffects} from './military-effects.js';
import {createMilitaryFounderArt} from './military-founder-art.js';
import {MILITARY_KINDS,MILITARY_ART} from './military-assets.js';
import {militaryColors} from './military-palette.js';
import {MILITARY_WEAPONS,getMilitaryLocalDirection,getMilitaryMuzzle} from './military-kinematics.js';
import {worldSurface} from './world-model.js';
import {surfacePoint,surfaceNormal,surfaceFrame,surfaceDisplacement,surfaceOffset,rigidSurfacePoseMatrix,chartHeadingForSurface} from './world-surface.js';

const UP=new THREE.Vector3(0,1,0),IDENTITY=new THREE.Quaternion();
const WHITE=new THREE.Color('#f5f1d7'),INK=new THREE.Color('#102d35'),SHIELD=new THREE.Color('#a6e6dc');
const FRIENDLY_HEALTH=new THREE.Color('#69db85'),ENEMY_HEALTH=new THREE.Color('#f06a62');
const SIZE={soldier:.52,tank:1.5,artillery:1.4,helicopter:2.2};
const HEIGHT={soldier:.88,tank:1.6,artillery:1.7,helicopter:1.65};
const clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
const angleDelta=(to,from)=>Math.atan2(Math.sin(to-from),Math.cos(to-from));
const phase=id=>{let n=0;for(const c of String(id))n=(n*31+c.charCodeAt(0))>>>0;return(n%997)/997;};
const finitePoint=p=>p&&[p.x,p.y,p.z].every(Number.isFinite);

function basic(name,{opacity=1,depthTest=false}={}){
  return new THREE.MeshBasicMaterial({name,color:0xffffff,transparent:true,opacity,depthTest,depthWrite:false,
    side:THREE.DoubleSide,toneMapped:false,fog:false});
}
function healthMaterial(name){
  const material=basic(name);
  material.onBeforeCompile=shader=>{
    shader.vertexShader='attribute float healthOpacity; varying float vHealthOpacity;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\nvHealthOpacity=healthOpacity;');
    shader.fragmentShader='varying float vHealthOpacity;\n'+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\ndiffuseColor.a*=vHealthOpacity;');
  };
  material.customProgramCacheKey=()=> 'military-health-range-v1';return material;
}
function instances(parent,name,geometry,capacity,material,order=21){
  const mesh=new THREE.InstancedMesh(geometry,material,capacity);mesh.name=name;mesh.count=0;mesh.visible=false;
  mesh.frustumCulled=false;mesh.renderOrder=order;mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0,WHITE);mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);parent.add(mesh);return mesh;
}
function flush(mesh){mesh.visible=mesh.count>0;if(mesh.count){mesh.instanceMatrix.needsUpdate=true;mesh.instanceColor.needsUpdate=true;if(mesh.geometry.attributes.healthOpacity)mesh.geometry.attributes.healthOpacity.needsUpdate=true;}}
function polygon(points){const shape=new THREE.Shape(points.map(([x,z])=>new THREE.Vector2(x,-z)));return new THREE.ShapeGeometry(shape).rotateX(-Math.PI/2);}
function markerGeometry(kind){
  if(kind==='founder')return polygon([[0,1.15],[-.8,-.7],[.8,-.7]]);
  if(kind==='soldier')return new THREE.CircleGeometry(1,6).rotateX(-Math.PI/2);
  if(kind==='tank')return polygon([[-.8,-.9],[.8,-.9],[.8,.55],[.3,.55],[.3,1.1],[-.3,1.1],[-.3,.55],[-.8,.55]]);
  if(kind==='artillery')return polygon([[0,1.25],[-.9,-.65],[-.34,-.65],[-.34,-1],[.34,-1],[.34,-.65],[.9,-.65]]);
  return polygon([[-.26,-1.15],[.26,-1.15],[.26,-.2],[1.1,-.2],[1.1,.24],[.3,.24],[.3,.8],[0,1.15],[-.3,.8],[-.3,.24],[-1.1,.24],[-1.1,-.2],[-.26,-.2]]);
}
function shieldGeometry(){
  const shape=new THREE.Shape([new THREE.Vector2(-.5,.45),new THREE.Vector2(.5,.45),new THREE.Vector2(.42,-.17),new THREE.Vector2(0,-.55),new THREE.Vector2(-.42,-.17)]);
  return new THREE.ShapeGeometry(shape);
}

/** One live military renderer. Articulation is baked once into shared GPU
 * clips; the two render layers share effect buffers rather than simulating
 * projectiles twice. All overlays have fixed instance capacities. */
export function createMilitaryWorldArt(parent,mapParent,world,{capacity=2048}={}){
  if(!parent?.isObject3D||!mapParent?.isObject3D)throw new TypeError('Military art requires two scene parents');
  if(!Number.isSafeInteger(capacity)||capacity<1||capacity>8192)throw new RangeError('Military capacity must be 1–8192');
  const root=new THREE.Group(),mapRoot=new THREE.Group();root.name='military-world';mapRoot.name='military-map';parent.add(root);mapParent.add(mapRoot);
  const batch=createMilitaryBatch(root,{capacity,world});
  const effects=createMilitaryEffects(root,{maxProjectiles:Math.min(capacity,256),maxParticles:Math.min(capacity*6,1536),maxMarks:Math.min(Math.max(capacity*2,128),768),maxLights:4});
  const ownedGeometry=new Set(),ownedMaterial=new Set(),ownedMeshes=[];
  const geometry=g=>(ownedGeometry.add(g),g),material=m=>(ownedMaterial.add(m),m);
  const create=(p,n,g,m,order)=>{const mesh=instances(p,n,g,capacity,m,order);ownedMeshes.push(mesh);return mesh;};
  const ringGeometry=geometry(new THREE.RingGeometry(.87,1,32).rotateX(-Math.PI/2));
  const barGeometry=geometry(new THREE.PlaneGeometry(1,1));
  const shieldGeo=geometry(shieldGeometry());
  const outlineMaterial=material(basic('military-selected',{opacity:.95}));
  const protectedMaterial=material(basic('military-protected',{opacity:.6}));
  const barMaterial=material(healthMaterial('military-health'));
  const detailBarMaterial=material(healthMaterial('military-health-detail'));
  const mapMarkerMaterial=material(basic('military-map-unit'));
  const mapRimMaterial=material(basic('military-map-unit-rim'));
  const fadedGeometry=source=>{const result=geometry(source.clone());result.setAttribute('healthOpacity',new THREE.InstancedBufferAttribute(new Float32Array(capacity),1).setUsage(THREE.DynamicDrawUsage));return result;};
  function overlay(group,suffix){const healthMaterial=suffix==='detail'?detailBarMaterial:barMaterial;return{
    selection:create(group,`military-selection-${suffix}`,ringGeometry,outlineMaterial,19),
    protection:create(group,`military-protection-${suffix}`,ringGeometry,protectedMaterial,18),
    healthBack:create(group,`military-health-back-${suffix}`,fadedGeometry(barGeometry),healthMaterial,22),
    health:create(group,`military-health-${suffix}`,fadedGeometry(barGeometry),healthMaterial,23),
    shield:create(group,`military-shield-${suffix}`,fadedGeometry(shieldGeo),healthMaterial,24),
  };}
  const detailOverlay=overlay(root,'detail'),mapOverlay=overlay(mapRoot,'map');
  const mapMarkers=new Map([...MILITARY_KINDS,'founder'].map(kind=>{const g=geometry(markerGeometry(kind));return[kind,{
    rim:create(mapRoot,`military-map-${kind}-rim`,g,mapRimMaterial,19),
    fill:create(mapRoot,`military-map-${kind}`,g,mapMarkerMaterial,20),
  }];}));
  const founderOverview={
    rim:create(root,'military-overview-founder-rim',mapMarkers.get('founder').rim.geometry,mapRimMaterial,19),
    fill:create(root,'military-overview-founder',mapMarkers.get('founder').fill.geometry,mapMarkerMaterial,20),
  };
  // These are render aliases, not additional effect pools. Their instance data
  // belongs to the detailed effects and is uploaded once per frame.
  const mapEffects=new THREE.Group();mapEffects.name='military-map-effects';mapRoot.add(mapEffects);
  const effectAliases=effects.root.children.map(source=>{
    const glow=source.name==='military-glows',m=material(basic(`${source.name}-map`,{opacity:glow?.25:1,depthTest:!!world.surface}));
    m.blending=source.material.blending;
    m.onBeforeCompile=shader=>{
      shader.vertexShader=`attribute float effectOpacity; varying float vEffectOpacity; varying vec2 vMapGlow; ${source.name==='military-marks'?'attribute float effectTrack;':''}\n`+shader.vertexShader;
      shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>\nvEffectOpacity=effectOpacity;vMapGlow=position.xz;${source.name==='military-marks'?'transformed.xz=mix(transformed.xz,clamp(transformed.xz*2.0,-1.0,1.0),effectTrack);':''}`);
      if(!world.surface)shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`vec4 mvPosition=instanceMatrix*vec4(transformed,1.0);
        mvPosition.y=.95;mvPosition=modelViewMatrix*mvPosition;gl_Position=projectionMatrix*mvPosition;`);
      shader.fragmentShader='varying float vEffectOpacity; varying vec2 vMapGlow;\n'+shader.fragmentShader;
      shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>\ndiffuseColor.a*=vEffectOpacity;${glow?'diffuseColor.a*=pow(max(0.0,1.0-dot(vMapGlow,vMapGlow)),2.0);':''}`);
    };
    m.customProgramCacheKey=()=> `military-map-effects-v3:${glow}:${!!world.surface}`;
    const mesh=new THREE.InstancedMesh(source.geometry,m,source.instanceMatrix.count);mesh.name=`${source.name}-map`;
    mesh.instanceMatrix=source.instanceMatrix;mesh.instanceColor=source.instanceColor;mesh.frustumCulled=false;mesh.renderOrder=25;mesh.count=0;mesh.visible=false;mapEffects.add(mesh);
    ownedMeshes.push(mesh);return{source,mesh};
  });
  const zoneRoots=[new THREE.Group(),new THREE.Group()];zoneRoots.forEach((group,i)=>{group.name='military-spawn-zone';(i?mapRoot:root).add(group);});
  let zoneKey='',zoneGeometries=[],zoneMaterials=[],zoneCount=0;
  const poses=new Map(),renderUnits=[],fallen=[],fallLimit=Math.min(64,capacity),teamColors=new Map(),owners=new Map((world.players??[]).map(player=>[player.id,player]));
  const matrix=new THREE.Matrix4(),position=new THREE.Vector3(),size=new THREE.Vector3(),quaternion=new THREE.Quaternion();
  const rootInverse=new THREE.Matrix4(),mapInverse=new THREE.Matrix4();
  const surfaceMatrix=new THREE.Matrix4(),effectMatrix=new THREE.Matrix4(),effectInverse=new THREE.Matrix4(),surfaceUp=new THREE.Vector3(),surfaceFocus=new THREE.Vector3(),renderMuzzle=new THREE.Vector3(),displacement={},offsetPosition={},contactPosition={},contactMidpoint={},contactDisplacement={};
  const projected=new THREE.Vector3(),view=new THREE.Vector3(),cameraUp=new THREE.Vector3(),cameraRight=new THREE.Vector3(),color=new THREE.Color();
  const healthCenter=new THREE.Vector3(),healthPosition=new THREE.Vector3();
  let revision=null,lastUnits=null,clock=0,disposed=false,batchMembershipDirty=false,fallSequence=0,drawn=0,healthCount=0,shieldCount=0,selectedCount=0,contactAt=0;
  const colorFor=unit=>{const key=unit.ownerId??unit.team??'teal';if(!teamColors.has(key))teamColors.set(key,militaryColors(owners.get(unit.ownerId)??unit.team??'teal'));return teamColors.get(key);};
  const founders=createMilitaryFounderArt(root,world,{capacity:Math.min(capacity,Math.max(16,world.players?.length??0)),colorFor});
  function syncUnits(simulation,dt){
    const units=simulation?.units??[],next=simulation?.membershipRevision??units.length;
    if(revision!==next||lastUnits!==units){
      const previous=new Map(poses);renderUnits.length=0;poses.clear();
      for(let i=0;i<Math.min(units.length,capacity);i++){
        const unit=units[i],record=previous.get(unit.id)??{...unit,aimYaw:unit.aimYaw??0,elevation:unit.elevation??MILITARY_WEAPONS[unit.kind].restElevation,pitch:unit.pitch??0,roll:unit.roll??0,leftTravel:unit.leftTravel??0,rightTravel:unit.rightTravel??0,trackLeft:unit.leftTravel??0,trackRight:unit.rightTravel??0,team:owners.get(unit.ownerId)??unit.team??'teal',phase:phase(unit.id)};
        record.source=unit;poses.set(unit.id,record);renderUnits.push(record);
      }
      batchMembershipDirty=true;
      revision=next;lastUnits=units;
    }
    const alpha=1-Math.exp(-22*dt);
    for(const pose of renderUnits){
      const unit=pose.source;surfaceDisplacement(world,pose,unit,displacement);
      if(pose.founder!==unit.founder){pose.founder=unit.founder;batchMembershipDirty=true;}
      if(pose.founder&&unit.moving)pose.founderGait=(pose.founderGait??0)+dt*(unit.sprinting?12:8);
      const dx=displacement.x,dy=unit.y-pose.y,dz=displacement.z,turn=angleDelta(unit.heading??0,pose.heading??0);
      const aim=angleDelta(unit.aimYaw??0,pose.aimYaw),elevation=(unit.elevation??MILITARY_WEAPONS[unit.kind].restElevation)-pose.elevation,pitch=(unit.pitch??0)-pose.pitch,roll=(unit.roll??0)-pose.roll;
      const left=(unit.leftTravel??pose.leftTravel)-pose.leftTravel,right=(unit.rightTravel??pose.rightTravel)-pose.rightTravel;
      const moved=Math.abs(left)>1e-5||Math.abs(right)>1e-5||dx*dx+dy*dy+dz*dz>1e-10||Math.abs(turn)>1e-5||Math.abs(aim)>1e-5||Math.abs(elevation)>1e-5||Math.abs(pitch)>1e-5||Math.abs(roll)>1e-5||pose.moving!==unit.moving||pose.sprinting!==unit.sprinting||pose.shotSequence!==unit.shotSequence;
      if(moved&&(dt>0||dx*dx+dy*dy+dz*dz>16)){
        const snap=dx*dx+dy*dy+dz*dz>16,blend=snap?1:alpha;
        // Surface conversion uses `elevation` for chart altitude internally.
        // Never use the rig pose as its output: that would erase barrel pitch.
        surfaceOffset(world,pose.x,pose.z,dx*blend,dz*blend,offsetPosition);pose.x=offsetPosition.x;pose.z=offsetPosition.z;
        if(Number.isFinite(unit.leftTravel)){pose.leftTravel+=left*blend;pose.rightTravel+=right*blend;}
        else{const mid=(pose.heading??0)+turn*blend*.5,travel=(dx*Math.sin(mid)+dz*Math.cos(mid))*blend,width=unit.kind==='tank'?.84:.65;pose.leftTravel+=travel+width*turn*blend;pose.rightTravel+=travel-width*turn*blend;}
        if(snap){pose.trackLeft=pose.leftTravel;pose.trackRight=pose.rightTravel;pose.contactHistory=null;}
        pose.y+=dy*blend;pose.heading=(pose.heading??0)+turn*blend;pose.moving=unit.moving;pose.sprinting=unit.sprinting;pose.shotSequence=unit.shotSequence;
        pose.aimYaw+=aim*blend;pose.elevation+=elevation*blend;pose.pitch+=pitch*blend;pose.roll+=roll*blend;
        // Settle exactly rather than indefinitely uploading imperceptible tails.
        if(Math.abs(unit.x-pose.x)<1e-5)pose.x=unit.x;if(Math.abs(unit.y-pose.y)<1e-5)pose.y=unit.y;if(Math.abs(unit.z-pose.z)<1e-5)pose.z=unit.z;
        if(Math.abs(angleDelta(unit.heading??0,pose.heading))<1e-5)pose.heading=unit.heading??0;
        for(const key of['aimYaw','elevation','pitch','roll','leftTravel','rightTravel']){const target=unit[key]??(key==='elevation'?MILITARY_WEAPONS[unit.kind].restElevation:key==='leftTravel'||key==='rightTravel'?pose[key]:0);if(Math.abs(key==='aimYaw'?angleDelta(target,pose[key]):target-pose[key])<1e-5)pose[key]=target;}
        if(!pose.founder)batch.setPose(unit.id,pose);
      }
      pose.hp=unit.hp;pose.maxHp=unit.maxHp;pose.shielded=unit.shielded;
      pose.groundY=Number.isFinite(unit.groundY)?unit.groundY:pose.kind==='helicopter'?(world.outline?worldSurface(world,pose.x,pose.z).height:0):pose.y;
      if(pose.founder){
        // Military movement stores the ground plane; the older bot walker
        // already includes the traveller's sole clearance. Normalize only
        // the drawing height so neither source sinks or receives it twice.
        const floor=Number.isFinite(unit.groundY)?unit.groundY:world.outline?worldSurface(world,unit.x,unit.z).height:0;
        pose.founderSoleOffset=clamp(.035-(unit.y-floor-(unit.jumpHeight??0)),0,.035);pose.groundY=floor;
      }
    }
    return renderUnits;
  }
  function syncFalls(events,reducedMotion){
    for(let i=fallen.length-1;i>=0;i--){
      const unit=fallen[i];
      if(clock>=unit.expires){fallen.splice(i,1);batchMembershipDirty=true;}
      else if(reducedMotion&&!unit.reducedMotion){unit.reducedMotion=true;unit.deathStart=clock-INFANTRY_FALL_DURATION;unit.expires=Math.min(unit.expires,clock+.12);batchMembershipDirty=true;}
    }
    for(const event of events){
      if(event.type!=='destroyed'||event.kind!=='soldier'||event.founder||poses.get(event.unitId)?.founder||!finitePoint(event.position)||fallen.some(unit=>unit.sourceId===event.unitId))continue;
      // Keep the last presented position: a death on a fixed simulation tick
      // must not teleport the visible soldier forward before the fall starts.
      const pose=poses.get(event.unitId),p=pose??event.position;
      if(fallen.length===fallLimit)fallen.shift();
      fallen.push({id:`fallen:${++fallSequence}`,sourceId:event.unitId,kind:'soldier',team:pose?.team??owners.get(event.ownerId)??event.team??'teal',
        x:p.x,y:p.y,z:p.z,heading:pose?.heading??event.heading??0,scale:pose?.scale??1,moving:false,aimYaw:0,elevation:0,pitch:0,roll:0,
        deathDrop:Math.max(0,p.y-(pose?.groundY??event.groundY??event.position.y)),reducedMotion,
        deathStart:clock-(reducedMotion?INFANTRY_FALL_DURATION:0),expires:clock+(reducedMotion?.12:INFANTRY_FALL_DURATION+.08)});
      batchMembershipDirty=true;
    }
  }
  function syncZones(zones,ownerId){
    const own=(zones??[]).filter(zone=>zone.ownerId===ownerId&&[zone.x,zone.z,zone.innerRadius,zone.outerRadius].every(Number.isFinite)&&zone.outerRadius>zone.innerRadius);
    const key=own.map(zone=>`${zone.ownerId}:${zone.x}:${zone.z}:${zone.innerRadius}:${zone.outerRadius}`).join('|');if(key===zoneKey)return;
    zoneKey=key;zoneCount=own.length;
    zoneRoots.forEach(group=>group.clear());zoneGeometries.forEach(g=>g.dispose());zoneMaterials.forEach(m=>m.dispose());zoneGeometries=[];zoneMaterials=[];
    for(const zone of own){
      const owner=colorFor(zone).body;
      for(const[inner,outer,opacity]of[[zone.innerRadius,zone.outerRadius,.035],[zone.innerRadius-.06,zone.innerRadius+.06,.35],[zone.outerRadius-.1,zone.outerRadius+.1,.7]]){
        const g=new THREE.RingGeometry(Math.max(.01,inner),outer,128).rotateX(-Math.PI/2),m=basic('military-spawn-boundary',{opacity});m.color.copy(owner).lerp(WHITE,.25);zoneGeometries.push(g);zoneMaterials.push(m);
        for(let i=0;i<2;i++){const mesh=new THREE.Mesh(g,m);mesh.matrixAutoUpdate=false;rigidSurfacePoseMatrix(world,zone.x,i?1.15:(zone.y??0)+.045,zone.z,chartHeadingForSurface(world,zone.x,zone.z,0),mesh.matrix);mesh.renderOrder=8;zoneRoots[i].add(mesh);}
      }
    }
  }
  function pixelSize(camera,p,height){view.copy(p).applyMatrix4(camera.matrixWorldInverse);const e=camera.projectionMatrix.elements,w=e[3]*view.x+e[7]*view.y+e[11]*view.z+e[15];return 2*Math.abs(w)/(Math.max(1,height)*Math.abs(e[5]));}
  function write(mesh,p,q,s,tint){const index=mesh.count++;matrix.compose(p,q,s);if(world.surface){surfaceFrame(world,p.x,p.z,surfaceMatrix);surfaceMatrix.setPosition(surfacePoint(world,p.x,p.y,p.z,projected));matrix.setPosition(0,0,0).premultiply(surfaceMatrix);}mesh.setMatrixAt(index,matrix);mesh.setColorAt(index,tint);}
  function writeBillboard(mesh,p,q,s,tint,inverse,opacity){const index=mesh.count++;matrix.compose(p,q,s).premultiply(inverse);mesh.setMatrixAt(index,matrix);mesh.setColorAt(index,tint);mesh.geometry.attributes.healthOpacity.setX(index,opacity);}
  function clearOverlays(){for(const layer of[detailOverlay,mapOverlay])for(const mesh of Object.values(layer))mesh.count=0;for(const pair of [...mapMarkers.values(),founderOverview]){pair.rim.count=pair.fill.count=0;}}
  function overlayUnit(layer,unit,pixel,camera,map,selected,walkingWeight,ownerId,friendly,healthOpacity){
    if(unit.founder)return;
    const layerRoot=map?mapRoot:root,inverse=map?mapInverse:rootInverse;
    const ground=map?.76:(unit.groundY??unit.y-(unit.kind==='helicopter'?5:0))+.05;
    const radius=Math.max(SIZE[unit.kind]??1,map?pixel*8:0);
    if(selected){position.set(unit.x,ground,unit.z);size.set(radius,1,radius);write(layer.selection,position,IDENTITY,size,WHITE);if(!map)selectedCount++;}
    if(unit.shielded){position.set(unit.x,ground+.006,unit.z);size.set(radius+.22,1,radius+.22);write(layer.protection,position,IDENTITY,size,SHIELD);if(!map)shieldCount++;}
    // Overhead bars call attention to damage. The locally possessed unit
    // already has a HUD health readout; protection badges stay independent.
    const health=unit.hp<unit.maxHp&&!(ownerId!=null&&unit.source.controlledBy===ownerId),barWidth=health?(unit.kind==='soldier'?(map?22:25):(map?29:32)):0,barHeight=4;
    if(healthOpacity<=0||!health&&!unit.shielded)return;
    const y=map?.8:unit.y+HEIGHT[unit.kind];surfacePoint(world,unit.x,y,unit.z,position).applyMatrix4(layerRoot.matrixWorld);
    position.addScaledVector(cameraUp,pixel*(map?12:8));
    if(health){
      size.set(pixel*(barWidth+2),pixel*(barHeight+2),1);writeBillboard(layer.healthBack,position,camera.quaternion,size,INK,inverse,healthOpacity);
      const fraction=clamp(unit.hp/Math.max(1,unit.maxHp));
      position.addScaledVector(cameraRight,-pixel*barWidth*(1-fraction)*.5);size.set(pixel*barWidth*fraction,pixel*barHeight,1);
      color.copy(friendly?FRIENDLY_HEALTH:ENEMY_HEALTH);
      if(fraction>0)writeBillboard(layer.health,position,camera.quaternion,size,color,inverse,healthOpacity);
      position.addScaledVector(cameraRight,pixel*barWidth*(1-fraction)*.5);if(!map)healthCount++;
    }
    if(unit.shielded){position.addScaledVector(cameraRight,-pixel*(health?barWidth*.5+7:0));size.setScalar(pixel*(walkingWeight>.5?8:7));writeBillboard(layer.shield,position,camera.quaternion,size,SHIELD,inverse,healthOpacity);}
  }
  function update(dt,{simulation,events=[],camera,mapBlend=0,walkingWeight=0,viewportHeight=800,selectedIds=[],night=0,visible=true,zones,focus,reducedMotion=false,ownerId=world.gameplay?.ownerId}={}){
    if(disposed)return;
    const elapsed=Number.isFinite(dt)?Math.max(0,dt):0;clock+=elapsed;
    syncFalls(events,reducedMotion);
    const units=syncUnits(simulation,elapsed);
    if(batchMembershipDirty){batch.setUnits([...renderUnits.filter(unit=>!unit.founder),...fallen].slice(0,capacity));batchMembershipDirty=false;}
    syncZones(zones??simulation?.spawnZones,ownerId);
    root.visible=visible&&mapBlend<.999;mapRoot.visible=visible&&mapBlend>.001;
    detailBarMaterial.depthTest=walkingWeight>.5;
    root.updateWorldMatrix(true,false);mapRoot.updateWorldMatrix(true,false);rootInverse.copy(root.matrixWorld).invert();mapInverse.copy(mapRoot.matrixWorld).invert();
    // Chassis motion stays smooth, but a firing weapon must face the actual
    // shot tangent that frame. Correct only its local aim for the smoothed body.
    for(const event of events)if(event.type==='shot'&&event.muzzle!==false&&finitePoint(event.forward)){
      const pose=poses.get(event.unitId);if(!pose)continue;
      // Fixed guns use the smoothly interpolated airframe. Snapping its full
      // pose to each simulation tick makes sustained fire visibly vibrate.
      if(MILITARY_WEAPONS[pose.kind].fixed)continue;
      const direction=getMilitaryLocalDirection(pose,event.forward);
      pose.aimYaw=Math.atan2(direction.x,direction.z);pose.elevation=Math.atan2(direction.y,Math.hypot(direction.x,direction.z));
      batch.setPose(event.unitId,{aimYaw:pose.aimYaw,elevation:pose.elevation});
    }
    batch.update(clock,{camera,viewportHeight,forceDetail:walkingWeight>.8});
    for(const event of events){
      if(event.type==='shot'&&finitePoint(event.from)&&finitePoint(event.to)){
        if(event.muzzle!==false)batch.attack(event.unitId);
        const local=world.surface&&event.surfaceOrigin&&finitePoint(event.localFrom)&&finitePoint(event.localTo),origin=event.surfaceOrigin;
        if(local)rigidSurfacePoseMatrix(world,origin.x,origin.y??0,origin.z,chartHeadingForSurface(world,origin.x,origin.z,0),effectMatrix);
        let groundY=world.outline?worldSurface(world,event.to.x,event.to.z).height:0;
        // The target ground has its own curvature. Measuring it in the launch
        // frame keeps impact dust/scorch marks on Earth at long firing ranges.
        if(local)groundY=surfacePoint(world,event.to.x,groundY,event.to.z,position).applyMatrix4(effectInverse.copy(effectMatrix).invert()).y;
        let from=local?event.localFrom:event.from;const firingPose=poses.get(event.unitId);
        if(firingPose&&event.muzzle!==false&&MILITARY_WEAPONS[firingPose.kind].fixed&&event.projectile!=='helix'&&(!world.surface||local)){
          const shotSequence=event.shotSequence??Math.max(0,(firingPose.source.shotSequence??1)-1);
          if(world.surface){
            renderMuzzle.copy(getMilitaryMuzzle({...firingPose,x:0,y:0,z:0,shotSequence}));
            rigidSurfacePoseMatrix(world,firingPose.x,firingPose.y,firingPose.z,chartHeadingForSurface(world,firingPose.x,firingPose.z,0),surfaceMatrix);renderMuzzle.applyMatrix4(surfaceMatrix);
            if(local)renderMuzzle.applyMatrix4(effectInverse);
          }else renderMuzzle.copy(getMilitaryMuzzle({...firingPose,shotSequence}));
          // Keep the flash at the visible barrel while the authoritative hit
          // position and flight timing remain unchanged.
          from=renderMuzzle;
        }
        effects.fire({kind:event.projectile??MILITARY_ART[event.kind]?.projectile??'tracer',from,to:local?event.localTo:event.to,projectileId:event.projectileId,muzzle:event.muzzle,duration:event.duration,arcHeight:event.arcHeight,helixPhase:event.helixPhase,helixRadius:event.helixRadius,helixTurns:event.helixTurns,
          ...(local?{transform:effectMatrix}:{}),groundY,surface:event.surface??'grass'});
      }else if(event.type==='ram-impact'&&finitePoint(event.position)){
        const p=event.position;if(world.surface)rigidSurfacePoseMatrix(world,p.x,p.y,p.z,chartHeadingForSurface(world,p.x,p.z,event.heading??0),effectMatrix);
        effects.contact({kind:'ram-impact',position:world.surface?{x:0,y:0,z:0}:p,...(world.surface?{transform:effectMatrix}:{}),heading:world.surface?0:event.heading??0,surface:event.surface??'grass'});
      }else if(event.type==='destroyed'&&event.kind!=='soldier'&&finitePoint(event.position)){
        const p=event.position;if(world.surface)rigidSurfacePoseMatrix(world,p.x,p.y,p.z,chartHeadingForSurface(world,p.x,p.z,0),effectMatrix);
        effects.burst({kind:event.kind,position:world.surface?{x:0,y:0,z:0}:p,...(world.surface?{transform:effectMatrix}:{}),color:colorFor(event).body,surface:event.surface??'grass'});
      }
    }
    if(camera&&clock>=contactAt){
      contactAt=clock+.1;let budget=12;
      // Heavy vehicles get the contact budget first. Each imprint belongs to
      // a real belt or wheel rather than a scaled-down stamp at the chassis.
      for(let priority=0;priority<2;priority++)for(const unit of units){
        if(unit.kind!=='tank'&&unit.kind!=='artillery'||(unit.source.controlledBy===ownerId)!==(priority===0))continue;
        const travel=Math.max(Math.abs(unit.leftTravel-unit.trackLeft),Math.abs(unit.rightTravel-unit.trackRight));
        surfacePoint(world,unit.x,unit.y,unit.z,position).applyMatrix4(root.matrixWorld);
        if(camera.position.distanceToSquared(position)>70*70){unit.trackLeft=unit.leftTravel;unit.trackRight=unit.rightTravel;unit.contactHistory=null;continue;}
        if(budget<=0||travel<.075)continue;
        unit.trackLeft=unit.leftTravel;unit.trackRight=unit.rightTravel;budget-=2;
        const tank=unit.kind==='tank',width=tank?.84:.65,c=Math.cos(unit.heading),sn=Math.sin(unit.heading);
        if(tank&&unit.source.humanControlled&&unit.source.abilityActiveUntil>(simulation.elapsed??0)&&!reducedMotion){
          const y=unit.groundY??unit.y;
          if(world.surface)rigidSurfacePoseMatrix(world,unit.x,y,unit.z,chartHeadingForSurface(world,unit.x,unit.z,unit.heading),effectMatrix);
          effects.contact({kind:'charge',position:world.surface?{x:0,y:0,z:0}:{x:unit.x,y,z:unit.z},...(world.surface?{transform:effectMatrix}:{}),heading:world.surface?0:unit.heading});
        }
        unit.contactHistory??=[null,null];
        for(let i=0;i<2;i++){
          const side=i?1:-1;surfaceOffset(world,unit.x,unit.z,c*side*width,-sn*side*width,contactPosition);
          let heading=unit.heading,length=tank?2.08:.32;
          const previous=unit.contactHistory[i];contactMidpoint.x=contactPosition.x;contactMidpoint.z=contactPosition.z;
          if(!tank&&previous){
            surfaceDisplacement(world,previous,contactPosition,contactDisplacement);const distance=Math.hypot(contactDisplacement.x,contactDisplacement.z);
            if(distance<3){surfaceOffset(world,previous.x,previous.z,contactDisplacement.x*.5,contactDisplacement.z*.5,contactMidpoint);length=Math.max(.32,distance+.20);if(distance>.01)heading=Math.atan2(contactDisplacement.x,contactDisplacement.z);}
          }
          unit.contactHistory[i]??={};Object.assign(unit.contactHistory[i],{x:contactPosition.x,z:contactPosition.z});
          const surface=world.outline?worldSurface(world,contactMidpoint.x,contactMidpoint.z):null,y=surface?.height??unit.groundY??unit.y;
          const ground=surface?.type==='ocean'||surface?.type==='water'||surface?.type==='outside'?'water':surface?.type==='shore'?'sand':'grass';
          if(world.surface)rigidSurfacePoseMatrix(world,contactMidpoint.x,y,contactMidpoint.z,chartHeadingForSurface(world,contactMidpoint.x,contactMidpoint.z,heading),effectMatrix);
          effects.contact({kind:'vehicle-track',position:world.surface?{x:0,y:0,z:0}:{x:contactMidpoint.x,y,z:contactMidpoint.z},...(world.surface?{transform:effectMatrix}:{}),heading:world.surface?0:heading,width:tank?.36:.19,length,life:6,surface:ground,strength:.8,dust:travel>.15});
        }
      }
      for(const unit of units){
        if(!unit.moving||budget<=0||unit.kind==='tank'||unit.kind==='artillery')continue;
        surfacePoint(world,unit.x,unit.y,unit.z,position).applyMatrix4(root.matrixWorld);const distance=camera.position.distanceTo(position);if(distance>70)continue;
        if(unit.kind==='helicopter'&&distance>28)continue;budget--;
        const y=unit.groundY??unit.y-(unit.kind==='helicopter'?5:0);if(world.surface)rigidSurfacePoseMatrix(world,unit.x,y,unit.z,chartHeadingForSurface(world,unit.x,unit.z,0),effectMatrix);
        effects.contact({kind:unit.kind==='helicopter'?'rotor':'footstep',position:world.surface?{x:0,y:0,z:0}:{x:unit.x,y,z:unit.z},...(world.surface?{transform:effectMatrix}:{}),heading:unit.heading,strength:unit.kind==='helicopter'?.25:.5});
      }
    }
    const listener=focus&&world.surface?surfacePoint(world,focus.x,focus.y??0,focus.z,surfaceFocus):focus??camera?.position;

    for(const event of events)if(event.type==='impact'&&event.terminal&&event.projectileId!=null){
      const p=world.surface?event.localPosition:event.position;
      if(finitePoint(p))effects.finish({projectileId:event.projectileId,position:p,flightProgress:event.flightProgress,defer:true});
    }
    effects.update(elapsed,{focus:listener,night,mapBlend,reducedMotion,camera});
    if(walkingWeight>.01&&focus){surfaceFrame(world,focus.x,focus.z,surfaceMatrix);surfaceMatrix.setPosition(surfacePoint(world,focus.x,focus.y??0,focus.z,surfaceFocus));effects.updateGroundTracks(surfaceMatrix);}
    for(const{source,mesh}of effectAliases){mesh.count=source.count;mesh.visible=source.visible;}
    clearOverlays();drawn=healthCount=shieldCount=selectedCount=0;
    founders.begin();
    zoneRoots[0].visible=walkingWeight<.8;zoneRoots[1].visible=true;
    if(camera&&visible){
      camera.updateMatrixWorld(true);cameraUp.set(0,1,0).applyQuaternion(camera.quaternion);cameraRight.set(1,0,0).applyQuaternion(camera.quaternion);
      const selected=selectedIds instanceof Set?selectedIds:new Set(selectedIds);
      const ownerTeam=owners.get(ownerId)?.teamId??world.gameplay?.match?.players?.find(player=>player.id===ownerId)?.teamId??ownerId;
      // Measure from the followed body/map focus, not the orbiting camera, so
      // changing aim does not flash nearby bars on and off. Surface positions
      // and parent transforms keep the same physical radius on the globe.
      const controlled=walkingWeight>.5?units.find(unit=>ownerId!=null&&unit.source.controlledBy===ownerId):null;
      const healthFocus=controlled??focus;
      if(healthFocus&&Number.isFinite(healthFocus.x)&&Number.isFinite(healthFocus.z))surfacePoint(world,healthFocus.x,healthFocus.y??0,healthFocus.z,healthCenter).applyMatrix4(root.matrixWorld);
      else healthCenter.copy(camera.position);
      const healthNear=100-60*clamp(walkingWeight),healthFar=140-85*clamp(walkingWeight);
      for(let i=0;i<Math.min(units.length,capacity);i++){const unit=units[i];
        const layerRoot=mapBlend>.5?mapRoot:root;surfacePoint(world,unit.x,mapBlend>.5?.8:unit.y+.5,unit.z,position).applyMatrix4(layerRoot.matrixWorld);projected.copy(position).project(camera);
        if(world.surface){surfaceNormal(world,unit.x,unit.z,surfaceUp).transformDirection(layerRoot.matrixWorld);if(surfaceUp.dot(view.copy(camera.position).sub(position))<=0)continue;}
        if(projected.z< -1||projected.z>1||Math.abs(projected.x)>1.12||Math.abs(projected.y)>1.12)continue;
        const pixel=pixelSize(camera,position,viewportHeight);drawn++;
        surfacePoint(world,unit.x,unit.y,unit.z,healthPosition).applyMatrix4(root.matrixWorld);
        if(unit.founder&&mapBlend<.999){
          // Small founders become readable map pointers, while near founders
          // retain the exact same traveller mesh used on the ground.
          if(walkingWeight>.5?healthPosition.distanceToSquared(healthCenter)<75*75:.72/pixel>=5)founders.add(unit,{reducedMotion});
          if(walkingWeight<.5&&.72/pixel<12){
            const radius=pixel*7;position.set(unit.x,unit.y+.48,unit.z);quaternion.setFromAxisAngle(UP,unit.heading??0);
            size.set(radius*1.22,1,radius*1.22);write(founderOverview.rim,position,quaternion,size,INK);size.set(radius,1,radius);write(founderOverview.fill,position,quaternion,size,colorFor(unit).body);
          }
        }
        const unitTeam=unit.source.teamId??owners.get(unit.ownerId)?.teamId??unit.ownerId;
        const friendly=typeof simulation?.allied==='function'?simulation.allied(ownerId,unit.ownerId):ownerTeam===unitTeam;
        const fade=clamp((healthPosition.distanceTo(healthCenter)-healthNear)/(healthFar-healthNear)),healthOpacity=1-fade*fade*(3-2*fade);
        if(mapBlend<.999)overlayUnit(detailOverlay,unit,pixel,camera,false,selected.has(unit.id),walkingWeight,ownerId,friendly,healthOpacity);
        if(mapBlend>.001){
          overlayUnit(mapOverlay,unit,pixel,camera,true,selected.has(unit.id),walkingWeight,ownerId,friendly,healthOpacity);
          const pair=mapMarkers.get(unit.founder?'founder':unit.kind),radius=pixel*(unit.founder?7:unit.kind==='soldier'?4.3:6);position.set(unit.x,.8,unit.z);quaternion.setFromAxisAngle(UP,unit.heading??0);
          size.set(radius*1.25,1,radius*1.25);write(pair.rim,position,quaternion,size,INK);size.set(radius,1,radius);write(pair.fill,position,quaternion,size,color.copy(colorFor(unit).body).lerp(WHITE,night*.12));
        }
      }
    }
    for(const layer of[detailOverlay,mapOverlay])for(const mesh of Object.values(layer))flush(mesh);
    for(const pair of mapMarkers.values()){flush(pair.rim);flush(pair.fill);}
    flush(founderOverview.rim);flush(founderOverview.fill);founders.end();
  }
  return{root,mapRoot,update,groundTracks:effects.groundTracks,poseFor:id=>poses.get(id)??null,
    prepare(){const visibility=[];for(const group of[root,mapRoot])group.traverse(node=>{visibility.push([node,node.visible]);node.visible=true;});return()=>{for(const[node,visible]of visibility)node.visible=visible;};},
    get stats(){return{capacity,units:renderUnits.length,fallingInfantry:fallen.length,visible:drawn,healthBars:Math.max(detailOverlay.healthBack.count,mapOverlay.healthBack.count),protected:Math.max(detailOverlay.protection.count,mapOverlay.protection.count),selected:Math.max(detailOverlay.selection.count,mapOverlay.selection.count),spawnZones:zoneCount,art:batch.stats,founders:founders.stats,effects:effects.stats,disposed};},
    dispose(){if(disposed)return;disposed=true;batch.dispose();founders.dispose();effects.dispose();for(const mesh of ownedMeshes)mesh.dispose();for(const g of ownedGeometry)g.dispose();for(const m of ownedMaterial)m.dispose();zoneGeometries.forEach(g=>g.dispose());zoneMaterials.forEach(m=>m.dispose());root.removeFromParent();mapRoot.removeFromParent();poses.clear();renderUnits.length=0;fallen.length=0;teamColors.clear();}};
}
