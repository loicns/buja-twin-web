/** Lit materials of the studio. Same colours and depth classes as the city view, with a real sun and shadows. */
import * as THREE from "three";
import { LEFT, TOP } from "../city/sceneData";

export const DESIGN = 0x7a5cff, DESIGN_PALE = 0xe9e4ff;
const noise = `
float hash2(vec2 xy){vec3 q=fract(vec3(xy.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float noise2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x),mix(hash2(i+vec2(0,1)),hash2(i+vec2(1)),f.x),f.y);}
vec3 toLinear(vec3 c){return pow(c,vec3(2.2));}
vec3 band(float d,float change){
  if(change>.5){
    if(d<-.5)return vec3(15,110,100)/255.;
    if(d<0.)return mix(vec3(168,220,209),vec3(70,160,144),clamp((-d-.05)/.45,0.,1.))/255.;
    if(d<.5)return mix(vec3(250,205,150),vec3(238,128,44),clamp((d-.05)/.45,0.,1.))/255.;
    return vec3(206,62,10)/255.;
  }
  if(d>=1.5)return vec3(201,54,44)/255.;
  if(d>=.5)return vec3(242,139,50)/255.;
  return vec3(242,207,67)/255.;
}`;

export function uniforms(nx: number, ny: number) {
  const image = (w: number, h: number, format: THREE.PixelFormat, k: number) => {
    const t = new THREE.DataTexture(new Float32Array(w * h * k), w, h, format, THREE.FloatType);
    t.needsUpdate = true;
    return t;
  };
  return {
    fieldA: {value: image(nx, ny, THREE.RGBAFormat, 4)}, fieldB: {value: image(nx, ny, THREE.RGBAFormat, 4)},
    wetA: {value: image(nx, ny, THREE.RGFormat, 2)}, wetB: {value: image(nx, ny, THREE.RGFormat, 2)},
    mixT: {value: 0}, change: {value: 0}, classes: {value: 1}, flow: {value: 1}, timeS: {value: 0}, grid: {value: 0},
    hole: {value: new THREE.Texture()}, surfaceMap: {value: new THREE.Texture()},
    zoneBox: {value: new THREE.Vector4()}, // west x, north z, width, height
    span: {value: new THREE.Vector3()},    // west x, north z, size of the surface image
  };
}
export type Uniforms = ReturnType<typeof uniforms>;

function patch(material: THREE.MeshLambertMaterial, shared: Uniforms, vertex: [string, string], fragment: {head: string; colour: string; glow?: string}, key: string) {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, shared);
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\n" + vertex[0])
      .replace("#include <project_vertex>", "#include <project_vertex>\n" + vertex[1]);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\n" + noise + fragment.head)
      .replace("#include <color_fragment>", "#include <color_fragment>\n" + fragment.colour)
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n" + (fragment.glow ?? ""));
  };
  material.customProgramCacheKey = () => key;
  return material;
}

const ground = `
uniform sampler2D surfaceMap;uniform vec3 span;uniform vec4 zoneBox;uniform float grid;varying vec3 spot;
vec3 land(vec2 p,out float asphalt){
  vec4 g=texture2D(surfaceMap,(p-span.xy)/span.z);
  float cover=clamp((1.-g.a)*(255./127.),0.,1.);
  asphalt=smoothstep(.30,.50,cover);
  vec3 c=g.rgb*(.9+.2*noise2(p*.09))+.05*(noise2(p*.6)-.5);
  return c;
}`;
export function terrainMaterial(shared: Uniforms, cells: {nx: number}) {
  return patch(new THREE.MeshLambertMaterial(), shared,
    [`uniform sampler2D fieldA,fieldB;uniform float mixT;varying vec3 spot;varying float amount;`,
     `spot=(modelMatrix*vec4(position,1.)).xyz;
      ivec2 ij=ivec2(gl_VertexID%${cells.nx},gl_VertexID/${cells.nx});
      amount=mix(texelFetch(fieldA,ij,0).g,texelFetch(fieldB,ij,0).g,mixT);`],
    {head: ground + `uniform sampler2D hole;uniform float change;varying float amount;`,
     colour: `
      vec2 inZone=(spot.xz-zoneBox.xy)/zoneBox.zw;
      if(texture2D(hole,vec2(inZone.x,1.-inZone.y)).r>.5)discard;
      float asphalt;vec3 base=land(spot.xz,asphalt);
      base=mix(base*1.12+.05,vec3(.30,.32,.36),asphalt);
      if(grid>.5){
        vec2 g=abs(fract((spot.xz-zoneBox.xy)/100.-.5)-.5)*100.;
        float w=max(fwidth(spot.x),fwidth(spot.z));
        base=mix(base,vec3(.95),.38*(1.-smoothstep(w*.6,w*1.6,min(g.x,g.y))));
      }
      if(change>.5)base=mix(vec3(dot(base,vec3(.3,.59,.11))),base,.35)*.9+.08;
      diffuseColor.rgb=toLinear(base);
      bool painted=change>.5&&abs(amount)>=.05;
      vec3 paint=toLinear(band(amount,1.));
      if(painted)diffuseColor.rgb=paint*.3;`,
     glow: `if(painted)totalEmissiveRadiance+=paint*.66;`}, "zone-ground");
}
/** The surroundings: same ground, washed out, fading into the sky. Nothing is computed there. */
export function aroundMaterial(shared: Uniforms) {
  return patch(new THREE.MeshLambertMaterial({transparent: true}), shared,
    ["varying vec3 spot;", "spot=(modelMatrix*vec4(position,1.)).xyz;"],
    {head: ground, colour: `
      float asphalt;vec3 base=land(spot.xz,asphalt);
      base=mix(base,vec3(.36,.38,.42),asphalt*.8);
      base=mix(vec3(dot(base,vec3(.3,.59,.11))),base,.42)*.62+.30;
      diffuseColor.rgb=toLinear(base);
      vec2 away=max(max(zoneBox.xy-spot.xz,spot.xz-zoneBox.xy-zoneBox.zw),0.);
      diffuseColor.a=1.-smoothstep(250.,1300.,length(away));`}, "zone-around");
}
export function buildingMaterial(shared: Uniforms, roofs: {value: THREE.DataTexture}, width: number) {
  const material = patch(new THREE.MeshLambertMaterial({flatShading: true, side: THREE.DoubleSide}), shared,
    [`attribute float building;uniform sampler2D roofs;uniform float mixT;varying float reading;varying float seed;varying vec3 spot;`,
     `spot=position;seed=fract(building*.75487766);
      vec2 r=texelFetch(roofs,ivec2(int(building)%${width},int(building)/${width}),0).rg;reading=mix(r.x,r.y,mixT);`],
    {head: `varying float reading;varying float seed;varying vec3 spot;uniform float change,classes;`,
     colour: `
      vec3 face=normalize(cross(dFdx(spot),dFdy(spot)));
      float roof=step(.71,abs(face.y));
      vec3 wall=vec3(.90,.875,.82);
      vec3 sheet=seed>.80?vec3(.74,.53,.44):mix(vec3(.70,.73,.76),vec3(.93,.92,.88),fract(seed*7.3));
      vec3 tone=mix(wall,sheet,roof);
      bool touched=change>.5?abs(reading)>=.05:(reading>=.1&&classes>.5);
      if(change>.5&&!touched)tone=mix(vec3(dot(tone,vec3(.3,.59,.11))),tone,.3);
      vec3 paint=band(reading,change);
      if(touched)tone=mix(mix(tone,paint,.22),mix(paint,vec3(1.),.34),roof);
      diffuseColor.rgb=toLinear(tone);`,
     glow: `if(touched)totalEmissiveRadiance+=toLinear(paint)*.10*roof;`}, "zone-buildings");
  const before = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => { before(shader, renderer); shader.uniforms.roofs = roofs; };
  return material;
}

export function waterMaterial(shared: Uniforms, nx: number, sun: THREE.Vector3) {
  return new THREE.ShaderMaterial({
    uniforms: {...shared, sun: {value: sun}}, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    vertexShader: `
      uniform sampler2D fieldA,fieldB,wetA,wetB;uniform float mixT;
      varying vec3 world;varying float depth;varying vec2 speed;varying vec2 wet;
      void main(){
        ivec2 ij=ivec2(gl_VertexID%${nx},gl_VertexID/${nx});
        vec4 f=mix(texelFetch(fieldA,ij,0),texelFetch(fieldB,ij,0),mixT);
        wet=mix(texelFetch(wetA,ij,0).rg,texelFetch(wetB,ij,0).rg,mixT);
        depth=f.g;speed=f.ba;
        world=vec3(position.x,f.r-770.,position.z);
        gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
      }`,
    fragmentShader: noise + `
      uniform float classes,flow,timeS;uniform vec3 sun;
      varying vec3 world;varying float depth;varying vec2 speed;varying vec2 wet;
      float ripples(vec2 p){return noise2(p)*.6+noise2(p*2.1+vec2(11.5,3.4))*.4;}
      void main(){
        if(wet.x<.499)discard;
        float v=length(speed)*flow;
        vec2 axis=v>.02?speed/max(length(speed),1e-4):vec2(.84,-.54);
        vec2 p=vec2(dot(world.xz,axis),dot(world.xz,vec2(-axis.y,axis.x)));
        // Two overlapping phases: streaks travel downstream without drifting across the zone.
        float rate=v>.02?min(9.,1.4+4.*sqrt(v)):.35,a=fract(timeS*.31),b=fract(a+.5);
        vec2 grain=vec2(.10,.46);
        float streak=mix(ripples((p-vec2(rate*a/.31,0.))*grain),ripples((p-vec2(rate*b/.31,0.))*grain),abs(2.*a-1.));
        float e=.6;
        vec2 q=world.xz*.33+vec2(timeS*.35,timeS*.21);
        vec3 n=normalize(vec3(noise2(q+vec2(e,0.))-noise2(q-vec2(e,0.)),6.5,noise2(q+vec2(0.,e))-noise2(q-vec2(0.,e))));
        vec3 eye=normalize(cameraPosition-world);
        float fresnel=pow(1.-clamp(dot(eye,n),0.,1.),4.);
        float glint=pow(max(0.,dot(reflect(-sun,n),eye)),60.)*(1.-smoothstep(150.,900.,length(cameraPosition-world)));
        vec3 blue=mix(vec3(.33,.62,.70),vec3(.06,.31,.45),smoothstep(.05,2.2,wet.y));
        float shallow=smoothstep(.03,.12,wet.y);
        vec3 c=blue;float alpha=mix(.05,.62,shallow)+.3*smoothstep(.2,1.6,wet.y);
        if(classes>.5&&depth>=.1){
          c=band(depth,0.);
          alpha=.80+.12*smoothstep(.1,1.5,depth);
          // thin line on each class limit, easier to read than colour alone
          float w=fwidth(depth);
          float line=1.-smoothstep(w*.5,w*1.4,min(abs(depth-.1),min(abs(depth-.5),abs(depth-1.5))));
          c=mix(c,c*.62,line*.7*step(w,.12));
        }
        c+=(streak-.5)*(v>.02?.20:.06)+.20*smoothstep(.62,.86,streak)*smoothstep(.05,.7,v);
        c=mix(c,vec3(.80,.90,.95),.38*fresnel)+glint*.16;
        gl_FragColor=vec4(c,alpha);
      }`,
  });
}
export const surfaceSpan = (west: number, north: number, size: number, x0: number, n0: number) => new THREE.Vector3(west - x0, n0 - north, size);
export {LEFT, TOP};
