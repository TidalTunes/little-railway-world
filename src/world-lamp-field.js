import * as THREE from 'three';

export const WORLD_LAMP_FIELD_LIMITS=Object.freeze({maxSize:2048,texelSize:1,groundStrength:.56});
const blank=new THREE.DataTexture(new Uint8Array(4),1,1);blank.needsUpdate=true;
// Shared by streamed terrain, buildings, vegetation, units, and the flat map.
// There is one texture lookup per lit fragment, independent of city count.
export const worldLampUniforms={worldLampTexture:{value:blank},worldLampBounds:{value:new THREE.Vector4(-1,-1,2,2)},
  worldLampSphere:{value:0},worldLampOrigin:{value:new THREE.Vector2(0,1)},worldLampHeightScale:{value:32},worldLampEnabled:{value:0}};
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),tau=Math.PI*2;
const power2=n=>Math.min(WORLD_LAMP_FIELD_LIMITS.maxSize,2**Math.ceil(Math.log2(Math.max(32,n))));

/** A diffuse lamp field baked only when fixtures change. This supplies distant
 * light on real surfaces, while a small PointLight pool supplies nearby direct
 * shading. Incremental stamps touch only the old/new fixture footprints: trees,
 * moving NPCs, camera movement, and the day/night cycle never rebake the atlas. */
export function createWorldLampField(world){
  const radius=world.surface?.radius??0,latitude=(world.surface?.origin?.latitude??0)*Math.PI/180;
  const sin=Math.sin(latitude),cos=Math.cos(latitude),heightScale=Math.max(32,...(world.mountains??[]).map(m=>(m.height??0)+16));
  let texture=null,data=null,energy=null,weightedHeight=null,marked=null,width=0,height=0,box=null,generation=0,bakes=0,disposed=false;
  let fixtures=new Map(),dirty=[];
  const project=position=>{
    if(!radius)return {u:(position.x-box.minX)/box.width,v:(position.z-box.minZ)/box.depth,elevation:position.y};
    const x=position.x,y=position.y+radius,z=position.z,length=Math.hypot(x,y,z);
    const north=(y*sin-z*cos)/length,east=x/length,meridian=(y*cos+z*sin)/length;
    return {u:.5+Math.atan2(east,meridian)/tau,v:.5+Math.asin(clamp(north,-1,1))/Math.PI,elevation:length-radius};
  };
  function configure(sources){
    let minX=-(world.bounds?.width??512)/2-16,maxX=-minX,minZ=-(world.bounds?.depth??512)/2-16,maxZ=-minZ;
    if(!world.bounds&&!radius)for(const source of sources){minX=Math.min(minX,source.position.x-source.radius-8);maxX=Math.max(maxX,source.position.x+source.radius+8);minZ=Math.min(minZ,source.position.z-source.radius-8);maxZ=Math.max(maxZ,source.position.z+source.radius+8);}
    const next={minX,minZ,width:maxX-minX,depth:maxZ-minZ};
    if(texture&&(radius||Object.keys(next).every(key=>next[key]===box[key])))return false;
    box=next;width=radius?2048:power2(box.width/WORLD_LAMP_FIELD_LIMITS.texelSize);height=radius?1024:power2(box.depth/WORLD_LAMP_FIELD_LIMITS.texelSize);
    texture?.dispose();data=new Uint8Array(width*height*4);energy=new Float32Array(width*height);weightedHeight=new Float32Array(width*height);marked=new Uint32Array(width*height);
    texture=new THREE.DataTexture(data,width,height);texture.name='world-lamp-irradiance';texture.minFilter=texture.magFilter=THREE.LinearFilter;
    texture.wrapS=radius?THREE.RepeatWrapping:THREE.ClampToEdgeWrapping;texture.generateMipmaps=false;texture.needsUpdate=true;
    worldLampUniforms.worldLampTexture.value=texture;worldLampUniforms.worldLampBounds.value.set(box.minX,box.minZ,box.width,box.depth);
    worldLampUniforms.worldLampSphere.value=radius;worldLampUniforms.worldLampOrigin.value.set(sin,cos);worldLampUniforms.worldLampHeightScale.value=heightScale;
    fixtures=new Map();generation=0;return true;
  }
  function stamp(source,sign){
    const center=project(source.position),reach=source.radius,power=source.bounce??.8;
    const latitude=(center.v-.5)*Math.PI,angular=radius?Math.min(Math.PI,reach/radius):0;
    const southRadius=radius?angular/Math.PI:reach/box.depth;
    // A spherical cap widens nonlinearly in longitude near a pole. The tangent
    // approximation clips its outer lobes; caps touching a pole span all longitudes.
    const eastRadius=radius?(Math.abs(latitude)+angular>=Math.PI/2?.5
      :Math.asin(clamp(Math.sin(angular)/Math.cos(latitude),0,1))/tau):reach/box.width;
    const minY=Math.max(0,Math.floor((center.v-southRadius)*height-.5)),maxY=Math.min(height-1,Math.ceil((center.v+southRadius)*height-.5));
    const minX=Math.floor((center.u-eastRadius)*width-.5),maxX=Math.min(minX+width-1,Math.ceil((center.u+eastRadius)*width-.5));
    for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++){
      if(!radius&&(x<0||x>=width))continue;
      const column=(x%width+width)%width,u=(x+.5)/width,v=(y+.5)/height;
      let distance;
      if(radius){
        const lat=(v-.5)*Math.PI,delta=(u-center.u)*tau;
        const hav=Math.sin((lat-latitude)/2)**2+Math.cos(lat)*Math.cos(latitude)*Math.sin(delta/2)**2;
        distance=2*radius*Math.asin(Math.sqrt(clamp(hav,0,1)));
      }else distance=Math.hypot((u-center.u)*box.width,(v-center.v)*box.depth);
      if(distance>=reach)continue;
      const falloff=(1-distance*distance/(reach*reach))**2,amount=falloff*power*sign,index=y*width+column;
      energy[index]+=amount;weightedHeight[index]+=amount*center.elevation;
      if(marked[index]!==generation){marked[index]=generation;dirty.push(index);}
    }
  }
  const same=(a,b)=>a.radius===b.radius&&a.bounce===b.bounce&&a.position.equals(b.position);
  function update(sources){
    if(disposed)return false;
    configure(sources);generation++;dirty=[];
    const next=new Map(sources.map(source=>[source.id,source]));
    for(const [id,source] of fixtures)if(!next.has(id)||!same(source,next.get(id)))stamp(source,-1);
    for(const [id,source] of next)if(!fixtures.has(id)||!same(source,fixtures.get(id)))stamp(source,1);
    fixtures=next;
    if(!dirty.length)return false;
    for(const index of dirty){
      const value=Math.max(0,energy[index]),offset=index*4;
      data[offset]=Math.round((1-Math.exp(-value))*255);data[offset+1]=Math.round(clamp(value>1e-6?weightedHeight[index]/value/heightScale:0,0,1)*255);
      data[offset+2]=0;data[offset+3]=0;
    }
    texture.needsUpdate=true;worldLampUniforms.worldLampEnabled.value=fixtures.size?1:0;bakes++;return true;
  }
  return {update,get texture(){return texture;},get stats(){return {width,height,bytes:data?.byteLength??0,fixtures:fixtures.size,bakes,dirtyTexels:dirty.length};},
    sample(position){if(!texture)return 0;const p=project(position),x=clamp(Math.floor(p.u*width),0,width-1),y=clamp(Math.floor(p.v*height),0,height-1);return data[(y*width+x)*4]/255;},
    dispose(){if(disposed)return;disposed=true;if(worldLampUniforms.worldLampTexture.value===texture){worldLampUniforms.worldLampTexture.value=blank;worldLampUniforms.worldLampEnabled.value=0;}texture?.dispose();fixtures.clear();}};
}

export const worldLampFragment=`
  uniform sampler2D worldLampTexture;
  uniform vec4 worldLampBounds;
  uniform float worldLampSphere;
  uniform vec2 worldLampOrigin;
  uniform float worldLampHeightScale;
  uniform float worldLampEnabled;
  vec3 worldLampIrradiance(vec3 point, float heightAware) {
    vec2 uv;
    float elevation = point.y;
    if (worldLampSphere > 0.0) {
      vec3 radial = point + vec3(0.0, worldLampSphere, 0.0);
      elevation = length(radial) - worldLampSphere;
      radial = normalize(radial);
      float north = radial.y * worldLampOrigin.x - radial.z * worldLampOrigin.y;
      float meridian = radial.y * worldLampOrigin.y + radial.z * worldLampOrigin.x;
      uv = vec2(0.5 + atan(radial.x, meridian) / 6.28318530718, 0.5 + asin(clamp(north, -1.0, 1.0)) / 3.14159265359);
    } else uv = (point.xz - worldLampBounds.xy) / worldLampBounds.zw;
    vec4 field = texture2D(worldLampTexture, uv);
    float edge = step(0.0, uv.y) * step(uv.y, 1.0);
    if (worldLampSphere < 0.5) edge *= step(0.0, uv.x) * step(uv.x, 1.0);
    float vertical = mix(1.0, 1.0 - smoothstep(1.5, 6.5, abs(elevation - field.g * worldLampHeightScale)), heightAware);
    return vec3(1.0, 0.54, 0.23) * field.r * vertical * edge * ${WORLD_LAMP_FIELD_LIMITS.groundStrength};
  }
`;
