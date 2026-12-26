import * as THREE from "three";
import { BID_WIDTH, H, W } from "./sceneData";

/** Explicit display RGB throughout, preserving the existing depth legend without tone mapping. */
const shared = `
uniform float textured;
uniform float difference;
uniform float timeS;
uniform float distanceToCity;
varying vec3 world;
const vec3 sky = vec3(0.793,0.845,0.859);
float hash(vec2 xy){
  vec3 pos=fract(vec3(xy.xyx)*vec3(.1031,.1030,.0973));
  pos+=dot(pos,pos.yzx+33.33);
  return fract((pos.x+pos.y)*pos.z);
}
float noise(vec2 p){
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
    mix(hash(i+vec2(0,1)),hash(i+vec2(1)),f.x),f.y);
}
vec3 band(float d){
  if(difference>0.5){
    if(d < -0.5) return vec3(15,110,100)/255.;
    if(d <= -0.1) return vec3(95,179,164)/255.;
    if(d < 0.5) return vec3(242,166,90)/255.;
    return vec3(212,80,15)/255.;
  }
  if (d>=1.5) return vec3(201,54,44)/255.;
  if (d>=0.5) return vec3(242,139,50)/255.;
  return vec3(242,207,67)/255.;
}
vec3 atmosphere(vec3 c){
  float dist=length(cameraPosition-world);
  float far=dist-distanceToCity*.55;
  float mist=0.018 + 0.966*smoothstep(1400.,30000.,far);
  vec3 base=mix(c,sky,mist);
  return mix(base,vec3(.41,.568,.68),0.095*smoothstep(0.,13000.,far));
}
vec3 lake(){
  vec2 p=world.xz;
  float ripple=noise(p*vec2(.055,.165))*.5 + noise(p*vec2(.009,.044))*.3;
  float sheen=pow(1.-clamp(normalize(cameraPosition - world).y,0.,1.),2.);
  vec3 blue=mix(vec3(.123,.334,.442),vec3(.445,.683,.753),sheen);
  return blue+vec3(.035,.048,.055)*(ripple-.27)+noise(p*.0011)*.028;
}
`;
const vertex = `
varying vec3 world;
void main(){
  world=(modelMatrix*vec4(position,1.)).xyz;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
`;
const terrainVertex = `
varying vec3 world;
varying vec2 coord;
varying float above;
void main(){
  world=(modelMatrix*vec4(position,1.)).xyz;
  coord=(world.xz+vec2(16000.,10000.))/vec2(28000.,20000.);
  above=world.y;
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
`;
const terrainFragment = shared + `
uniform sampler2D depthField;
uniform sampler2D surfaceMap;
uniform float analysisLayer;
varying vec2 coord;
varying float above;
void main(){
  // city_scene.py stores asphalt coverage in alpha (255 = ground, 128 = road).
  // Sharpen the boundary at street level and retain mipmapped coverage at distance.
  vec4 ground=texture2D(surfaceMap,coord);
  float coverage=clamp((1.-ground.a)*(255./127.),0.,1.);
  vec2 footprint=fwidth(coord*vec2(textureSize(surfaceMap,0)));
  float distant=smoothstep(.35,1.3,max(footprint.x,footprint.y));
  float asphalt=mix(smoothstep(.29,.53,coverage),coverage,distant);
  vec3 albedo=mix(ground.rgb,vec3(26.,36.,51.)/255.,asphalt);
  float d=texture2D(depthField,coord).r;
  bool wet=abs(d)>=.1;
  if(above<.02 && !wet){
    gl_FragColor=vec4(atmosphere(lake()),1.);
    return;
  }
  vec3 n=normalize(cross(dFdx(world),dFdy(world)));
  float lightness=clamp(dot(n,normalize(vec3(-.69,.85,-.53))),-.2,1.);
  vec3 base=mix(vec3(.708,.747,.752),albedo,textured);
  base *= .73+.47*lightness;
  base += (.05*(noise(world.xz/70.)-.5)+.045*(noise(world.xz*.25)-.5))*textured;
  if(wet && analysisLayer>.5){
    vec3 paint=band(d);
    float ripple=noise(world.xz*vec2(.068,.21));
    base=mix(base,paint*(.95+.08*ripple),.93);
  } else if(analysisLayer<.5 && d>=.02 && length(cameraPosition-world)>distanceToCity+1050.){
    base=mix(base,vec3(.20,.49,.59),.74*smoothstep(.02,.48,d)*smoothstep(1050.,2050.,length(cameraPosition-world)-distanceToCity));
  } else if (d>0.018 && difference<.5 && analysisLayer>.5) {
    base=mix(base,vec3(.28,.54,.61),smoothstep(.018,.1,d)*.46);
  }
  gl_FragColor=vec4(atmosphere(base),1.);
}
`;
// Each fan retains the committed centre stage. Adjacent wet cells share corner
// heights. The depth buffer cuts the resulting surface against land and roofs.
const waterVertex=`
attribute float cell;
uniform sampler2D depthField;
varying vec3 world;
varying vec3 water;
vec2 neighbour(ivec2 p){
  if(any(lessThan(p,ivec2(0)))||any(greaterThanEqual(p,ivec2(1400,1000)))) return vec2(0.);
  float h=texelFetch(depthField,p,0).g;
  return vec2(h,step(.0001,h));
}
void main(){
  ivec2 ij=ivec2(int(cell)%1400,int(cell)/1400);
  vec4 field=texelFetch(depthField,ij,0);
  water=field.rba;
  float h=field.g;
  if(position.x!=0.){
    ivec2 signPair=ivec2(position.xz);
    vec2 sum=vec2(h,1.)+neighbour(ij+ivec2(signPair.x,0))+
      neighbour(ij+ivec2(0,signPair.y))+neighbour(ij+signPair);
    h=sum.x/sum.y;
  }
  vec2 xz=(vec2(ij)+.5)*20.-vec2(16000.,10000.)+position.xz*10.;
  world=vec3(xz.x,h,xz.y);
  gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
}
`;
const waterFragment=shared+`
uniform float currents;
varying vec3 water;
// Two overlapping phases re-seed detail without sending a texture across
// the city. Sample coordinates move upstream so highlights travel downstream.
float surface(vec2 p) {
  return noise(p)*.56+noise(p*2.07+vec2(11.5,3.4))*.30+noise(p*4.2)*.14;
}
void main(){
  float depth=water.x;
  vec2 velocity=water.yz*currents;
  float speed=length(velocity);
  vec2 axis=speed>.0?velocity/speed:vec2(.84,-.54);
  vec2 p=vec2(dot(world.xz,axis),dot(world.xz,vec2(-axis.y,axis.x)));
  // A fixed world-space scale keeps waves anchored during a camera move.
  float rate=speed>.0?min(8.,1.1+3.6*sqrt(speed)):0.;
  float a=fract(timeS*.31),b=fract(a+.5);
  vec2 sweep=vec2(rate/.31,0.);
  vec2 grain=vec2(.108,.48);
  float streak=mix(surface((p-sweep*a)*grain),surface((p-sweep*b)*grain),abs(2.*a-1.));
  float waves=noise(p*vec2(.68,.21)-vec2(timeS*rate*.68,0.));
  float swell=noise(p*vec2(.14,.09)-vec2(timeS*rate*.14,0.));
  vec3 eye=normalize(cameraPosition-world);
  float fresnel=pow(1.-clamp(eye.y,0.,1.),3.);
  vec3 tint=mix(vec3(.34,.63,.67),vec3(.055,.31,.43),smoothstep(.02,1.45,depth));
  vec3 base=mix(tint,vec3(.73,.87,.92),.54*fresnel);
  base+=(streak-.5)*.18+(waves-.5)*.095+(swell-.5)*.08;
  float foam=smoothstep(.60,.85,streak)*smoothstep(.01,.55,speed);
  float glint=smoothstep(.69,.93,waves*.64+streak*.36);
  base=mix(base,vec3(.92,.99,1.),.78*foam+.48*glint);
  gl_FragColor=vec4(atmosphere(base),clamp(.48+depth*.46+foam*.28,.52,.96));
}
`;
const skylineFragment = shared + `
void main(){
  vec3 n=normalize(cross(dFdx(world),dFdy(world)));
  float illumination=.73+.48*dot(n,normalize(vec3(-.58,.84,-.43)));
  vec3 land=mix(vec3(.355,.422,.295),vec3(.57,.609,.428),noise(world.xz*.00115));
  land=mix(vec3(.73,.76,.765),land,textured)*illumination;
  vec3 base=world.y<.01?lake():land;
  gl_FragColor=vec4(atmosphere(base),1.);
}
`;
const buildingVertex = `
uniform sampler2D roofField;
attribute float building;
varying vec3 world;
varying float reading;
varying float seed;
void main(){
  world=position;
  float id=building;
  seed=fract(id*.75487766);
  reading=texelFetch(roofField,ivec2(int(mod(id,${BID_WIDTH}.0)),int(floor(id/${BID_WIDTH}.0))),0).r;
  gl_Position=projectionMatrix*viewMatrix*vec4(position,1.);
}
`;
const buildingFragment = shared + `
varying float reading;
varying float seed;
void main(){
  vec3 normalWorld=normalize(cross(dFdx(world),dFdy(world)));
  float roof=step(.71,abs(normalWorld.y));
  vec3 wall=vec3(.868,.848,.795);
  vec3 sheet=mix(vec3(.66,.69,.71),vec3(.90,.89,.845),seed);
  vec3 albedo=mix(wall,sheet,roof);
  albedo=mix(vec3(.93,.929,.913),albedo,textured);
  float lum=max(0.,dot(normalWorld,normalize(vec3(-.72,.88,-.55))));
  albedo*=mix(.60+.46*lum,.972,roof);
  if(abs(reading)>=.1) albedo=mix(albedo,band(reading)*(.69+.27*lum),.35+roof*.65);
  if(abs(reading)>=.1 && roof>.5)albedo=band(reading);
  gl_FragColor=vec4(atmosphere(albedo),1.);
}
`;
// Once footprints are only a few pixels wide, use an area-matched roof marker.
// The full mesh stays available for the same exact picking and analytical support.
const farVertex = `
uniform sampler2D roofField;
attribute float building;
attribute float diameter;
uniform float pixelHeight;
varying vec3 world;
varying float reading;
varying float seed;
void main(){
  world=position;
  seed=fract(building*.75487766);
  reading=texelFetch(roofField,ivec2(int(mod(building,512.)),int(floor(building/512.))),0).r;
  vec4 mv=viewMatrix*vec4(position,1.);
  gl_PointSize=clamp(diameter*pixelHeight*projectionMatrix[1][1]/max(1.,-2.*mv.z),.75,16.);
  gl_Position=projectionMatrix*mv;
}
`;
const farFragment=shared+`
varying float reading;
varying float seed;
void main(){
  vec3 c=mix(vec3(.668,.691,.708),vec3(.899,.895,.853),seed);
  c=mix(vec3(.93,.929,.913),c,textured);
  if(abs(reading)>=.1) c=band(reading);
  if(gl_PointCoord.y>.71)c*=.77;
  gl_FragColor=vec4(atmosphere(c),1.);
}
`;
const treeVertex = `
attribute float diameter;
uniform float pixelHeight;
varying vec3 world;
varying float shade;
void main(){
  world=position;
  vec4 mv=viewMatrix*vec4(position,1.);
  shade=fract(dot(position.xz,vec2(.148245,.4127)));
  gl_PointSize=clamp(diameter*pixelHeight*projectionMatrix[1][1]/max(1.,-2.*mv.z),.8,95.);
  gl_Position=projectionMatrix*mv;
}
`;
const treeFragment = shared + `
varying float shade;
void main(){
  vec2 p=gl_PointCoord*2.-1.;
  float r2=dot(p,p);
  if(r2>.97) discard;
  float k=sqrt(max(0.,1.-r2));
  float noiseLeaf=noise(p*vec2(4.9,6.2)+shade*23.);
  if(r2>.64+.38*noiseLeaf)discard;
  float lum=dot(vec3(p,k),normalize(vec3(-.45,-.5,.85)));
  vec3 leaf=mix(vec3(.102,.217,.119),vec3(.319,.444,.170),shade);
  leaf*=.68+.48*lum+.25*noiseLeaf;
  gl_FragColor=vec4(atmosphere(leaf),1.);
}
`;

export const floatImage = (data: Float32Array<ArrayBuffer>, width: number, height: number) => {
  const image = new THREE.DataTexture(data,width,height,THREE.RedFormat,THREE.FloatType);
  image.needsUpdate=true;
  return image;
};

export function materials(surface: THREE.Texture, roofs: THREE.DataTexture) {
  const field = new THREE.DataTexture(new Float32Array(W*H*4),W,H,THREE.RGBAFormat,THREE.FloatType);
  field.needsUpdate=true;
  const uniforms = {
    currents:{value:1}, analysisLayer:{value:0}, surfaceMap: {value:surface}, depthField:{value:field}, roofField:{value:roofs},
    textured:{value:1}, difference:{value:0}, timeS:{value:0},
    distanceToCity:{value:6200}, pixelHeight:{value:1080},
  };
  function program(vertexShader: string, fragmentShader: string, side: THREE.Side=THREE.FrontSide) {
    return new THREE.ShaderMaterial({uniforms,vertexShader,fragmentShader,side});
  }
  const ground=program(terrainVertex,terrainFragment);
  const horizon=program(vertex,skylineFragment);
  const buildings=program(buildingVertex,buildingFragment,THREE.DoubleSide);
  const distant=program(farVertex,farFragment);
  const trees=program(treeVertex,treeFragment);
  const water=program(waterVertex,waterFragment);
  water.transparent=true;
  water.depthWrite=false;
  return {uniforms,ground,horizon,buildings,distant,trees,water};
}
