import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  BID_WIDTH, COUNT, DX, Ground, LEFT, N0, TOP, W, X0, canopy,
  crossings, indexAt, makeStock, readAsset, strongest, terrainMesh, updateRoofs, type Crossing,
} from "./sceneData";
import { packWater } from "./water";
import { waterMesh } from "./waterMesh";
import type {Pose} from "./tourPath";
import {areaDistance, type Area} from "./areas";
import { floatImage, materials } from "./sceneMaterials";

export interface CityScene {
  setFrame(depth: Float32Array, u?: Float32Array, v?: Float32Array, difference?: boolean, peak?:boolean): void;
  camera(pose:Pose):void;
  focus(east: number, north: number): void;
  frame(area: Area): void;
  focusBuilding(id: number): void;
  buildingChanges(before: Float32Array, after: Float32Array, threshold: number): Crossing[];
  home(): void;
  zoom(factor: number): void;
  texture(enabled: boolean): void;
  flow(enabled: boolean): void;
  playing(enabled: boolean): void;
  dispose(): void;
}

export interface Pick {
  index: number;
  east: number;
  north: number;
  building?: number;
  cells?: number[];
}

function selection() {
  const marker = new THREE.Group();
  // Overlay a high-contrast reticle independent of depth color.
  for (const [color, inner, outer] of [[0x0c2032,.72,1.15],[0xffffff,.79,1.05],[0xffffff,0,.125]]) {
    const ring = new THREE.Mesh(new THREE.RingGeometry(inner,outer,48),
      new THREE.MeshBasicMaterial({color,depthTest:false,depthWrite:false,transparent:true}));
    ring.renderOrder=10+marker.children.length;
    marker.add(ring);
  }
  marker.visible=false;
  return marker;
}

function free(group: THREE.Object3D) {
  const materials = new Set<THREE.Material>();
  group.traverse(node => {
    if (node instanceof THREE.Mesh || node instanceof THREE.Points || node instanceof THREE.LineSegments) {
      node.geometry.dispose();
      for (const material of [node.material].flat()) materials.add(material);
    }
  });
  materials.forEach(material => material.dispose());
}

/** Create a bounded, terrain-relative camera and an inspectable Blender-derived city. */
export async function createScene(host: HTMLElement, base: string, bed:Float32Array, onPick: (point: Pick)=>void): Promise<CityScene> {
  const compact=host.clientWidth<700 || matchMedia("(pointer: coarse)").matches;
  const controller = new AbortController();
  const {signal} = controller;
  const renderer = new THREE.WebGLRenderer({antialias:!compact,alpha:false,powerPreference:"high-performance"});
  const gl = renderer.getContext();
  const driver = gl.getExtension("WEBGL_debug_renderer_info");
  const software = !!driver && /swiftshader|llvmpipe|software|softpipe/i.test(gl.getParameter(driver.UNMASKED_RENDERER_WEBGL));
  const canvas = renderer.domElement;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45,1,1,65000);
  const disposed = new Set<THREE.Texture>();
  try {
    const [elev,far,data,crowns,albedo] = await Promise.all([
      readAsset(base+"/scene-ground.gz", COUNT*2, signal),
      readAsset(base+"/scene-skyline.gz", 381*401*2,signal),
      readAsset(base+"/scene-buildings.gz",48000000,signal),
      readAsset(base+"/scene-trees.gz",3200000,signal),
      new THREE.TextureLoader().loadAsync(base+"/scene-surface.webp"),
    ]);
    disposed.add(albedo);
    albedo.flipY = false;
    albedo.anisotropy = Math.min(renderer.capabilities.getMaxAnisotropy(), 4);
    const terrain = new Ground(elev);
    const bidCount = new Uint32Array(data,0,2)[1];
    if (!bidCount || bidCount>350000) throw new Error("Invalid building inventory");
    const texH = Math.ceil(bidCount/BID_WIDTH);
    const roofImage = floatImage(new Float32Array(texH*BID_WIDTH),BID_WIDTH,texH);
    disposed.add(roofImage);
    const shaders = materials(albedo,roofImage);
    const vars = shaders.uniforms;
    disposed.add(vars.depthField.value);
    const mesh = terrainMesh(terrain,new Uint16Array(far),shaders.ground,shaders.horizon,software?50:compact?40:25);
    scene.background = new THREE.Color(0xbad0da);
    scene.add(mesh);
    const stock = await makeStock(data,terrain,shaders.buildings,shaders.distant,signal);
    const boxes = stock.roofs.children.map(obj=>{
      const g=(obj as THREE.Mesh).geometry;
      g.computeBoundingBox();
      return g.boundingBox!;
    });
    const trees = canopy(new Uint16Array(crowns),terrain,shaders.trees);
    const water=waterMesh(terrain,shaders.water);
    let composite=false;
    function layers(){
      const flat=!!(composite || vars.difference.value || !vars.textured.value);
      vars.analysisLayer.value=Number(flat);
      water.group.visible=!flat;
      requestDraw();
    }
    const marker = selection();
    scene.add(stock.roofs,stock.distant,trees,water.group,marker);
    let depth = new Float32Array(COUNT) as Float32Array;
    canvas.tabIndex=0;
    canvas.setAttribute("aria-label",document.documentElement.lang === "fr" ? "Bujumbura en 3D" : "Bujumbura in 3D");
    canvas.style.cssText="width:100%;height:100%;display:block;touch-action:none;cursor:grab";
    host.append(canvas);
    const navigation = new OrbitControls(camera,canvas);
    navigation.maxDistance=18000;
    navigation.minDistance=92;
    navigation.minPolarAngle=.12;
    navigation.maxPolarAngle=1.22;
    navigation.rotateSpeed=.53;
    navigation.screenSpacePanning=false;
    navigation.enableDamping=false;
    const lastTarget=new THREE.Vector3();
    const previousPosition = new THREE.Vector3();
    const scratch = new THREE.Vector3(), projected = new THREE.Vector3();
    let busy=false;
    let frame=0, running=false, lastTime=0;
    const recover = () => { requestDraw(); };
    const motion=matchMedia("(prefers-reduced-motion: reduce)");

    function draw(now: number) {
      frame=0;
      if (signal.aborted || document.hidden) return;
      if (running && !motion.matches) {
        if (lastTime) vars.timeS.value += Math.min(.12,(now-lastTime)*.001);
        lastTime = now;
      }
      const distance = navigation.getDistance();
      const detailRadius = software ? 1680 : compact ? 3200 : 6550;
      for(let i=0;i<boxes.length;i++){
        const near=distance<detailRadius && boxes[i].distanceToPoint(navigation.target)<detailRadius*.72;
        stock.roofs.children[i].visible=near;
        stock.distant.children[i].visible=!near;
      }
      // Only nearby tiles need full surface geometry on software WebGL.
      // Distant wet cells retain their depth tint on the terrain.
      const limit=software?Math.max(1350,distance*.85):compact?Math.max(2600,distance*1.4):35000;
      for(const tile of water.group.children){
        const center=(tile as THREE.Mesh).geometry.boundingSphere!.center;
        tile.visible=center.distanceTo(navigation.target)<limit+1450;
      }
      vars.distanceToCity.value=distance;
      marker.scale.setScalar(distance*.0125);
      marker.quaternion.copy(camera.quaternion);
      renderer.render(scene,camera);
      if (running && !motion.matches) requestDraw();
    }
    function requestDraw() { if (!frame && !signal.aborted) frame=requestAnimationFrame(draw); }
    function resize() {
      const width=Math.max(1,host.clientWidth),height=Math.max(1,host.clientHeight);
      renderer.setPixelRatio(Math.min(window.devicePixelRatio,software?1:compact ? 1.45 : 1.65));
      renderer.setSize(width,height,false);
      camera.aspect=width/height;
      // Leave an unobstructed point of interest above the mobile inspector.
      const sheet=document.getElementById("inspector");
      const offset=sheet&&!sheet.hidden&&sheet.classList.contains("detail")&&width<=780&&innerHeight>540
        ?Math.min(height*.31,sheet.offsetHeight*.5):0;
      if(offset)camera.setViewOffset(width,height,0,offset,width,height);
      else camera.clearViewOffset();
      camera.updateProjectionMatrix();
      vars.pixelHeight.value=canvas.height;
      requestDraw();
    }
    const resizeWatch = new ResizeObserver(resize);
    resizeWatch.observe(host);
    const inspector=document.getElementById("inspector");
    if(inspector)resizeWatch.observe(inspector);
    resize();

    function constrain() {
      if (busy) return;
      busy=true;
      const target = navigation.target;
      if (!terrain.active(indexAt(target.x,target.z))) {
        // A rejected pan cannot translate the camera into the lake or another country.
        camera.position.add(scratch.subVectors(lastTarget,target));
        target.copy(lastTarget);
      } else {
        const nextY=terrain.height(target.x,target.z);
        camera.position.y+=nextY-target.y;
        target.y=nextY;
        lastTarget.copy(target);
      }
      const eye=camera.position;
      eye.y=Math.max(eye.y,terrain.height(eye.x,eye.z) + 12);
      // Keep the camera in front of terrain on steep uphill orbits.
      for (let k=1; k<8; k++) {
        const t=k/8;
        projected.lerpVectors(eye,target,t);
        const clearance=terrain.height(projected.x,projected.z)+1-projected.y;
        if (clearance>0) eye.y+=clearance/(1-t);
      }
      camera.near=Math.max(.4, navigation.getDistance()/1800);
      camera.updateProjectionMatrix();
      camera.lookAt(target);

      requestDraw();
      busy=false;
    }

    const place = (x:number,z:number,distance:number,yaw:number,tilt:number) => {
      const y=terrain.height(x,z);
      navigation.target.set(x,y,z);
      camera.position.setFromSphericalCoords(distance,tilt,yaw).add(navigation.target);
      navigation.update();
      constrain();
    };
    const home=()=>{
      marker.visible=false;
      // The whole city from above the lake, looking east to the hills. On a tall phone screen the aim is further
      // inland and the camera further back, so that the city and the hills stay below the panel.
      const tall=camera.aspect<1, x=tall?7000:3500, z=2800;
      lastTarget.set(x,terrain.height(x,z),z);
      place(x,z,tall?navigation.maxDistance:13000,-1.5,navigation.maxPolarAngle);
    };
    const focus=(east:number,north:number)=>{
      const x=east-X0, z=N0-north;
      if (!Number.isFinite(x+z) || !terrain.active(indexAt(x,z))) return;
      const y=terrain.height(x,z);
      marker.position.set(x,y,z);
      marker.visible=true;
      place(x,z,Math.min(1200,navigation.getDistance()),navigation.getAzimuthalAngle(),.85);
    };
    /** Show a whole area, from the south. No marker: an area is not a sampled point. */
    const frameArea=(area:Area)=>{
      const x=area.e-X0, z=N0-area.n, tilt=.85;
      if (!terrain.active(indexAt(x,z))) return;
      marker.visible=false;
      place(x,z,Math.min(navigation.maxDistance,areaDistance(area,camera.aspect,camera.fov,tilt)),0,tilt);
    };
    const zoom=(factor:number)=>{
      if (!Number.isFinite(factor) || factor<=0) return;
      const distance=THREE.MathUtils.clamp(navigation.getDistance()/factor,navigation.minDistance,navigation.maxDistance);
      camera.position.sub(navigation.target).setLength(distance).add(navigation.target);
      navigation.update();
    };
    navigation.addEventListener("change",constrain);
    home();

    const ray=new THREE.Raycaster();
    const pick=(event:MouseEvent,center=false)=>{
      const box=canvas.getBoundingClientRect();
      const mouse=new THREE.Vector2(((event.clientX-box.left)/box.width)*2-1,1-((event.clientY-box.top)/box.height)*2);
      ray.setFromCamera(mouse,camera);
      const hit=ray.intersectObjects([stock.roofs,mesh],true)[0];
      if (!hit) return;
      const {x,z}=hit.point;
      const point:Pick={east:x+X0,north:N0-z,index:indexAt(x,z)};
      if (center) { focus(point.east,point.north); return; }
      if (hit.object instanceof THREE.Mesh && hit.face && hit.object.geometry.hasAttribute("building")) {
        const i=hit.object.geometry.getAttribute("building").getX(hit.face.a);
        const cells=stock.samples.subarray(stock.offsets[i],stock.offsets[i+1]);
        const at=strongest(cells,depth,vars.difference.value===1);
        if (at>=0) point.index=at;
        point.cells=Array.from(cells);
        point.building=stock.bids[i];
      }
      if (!terrain.active(point.index)) return;
      marker.position.copy(hit.point);
      marker.visible=true;
      requestDraw();
      onPick(point);
    };
    let startX=0, startY=0, single=false;
    canvas.addEventListener("pointerdown",ev=>{
      single=ev.isPrimary && !ev.button;
      startX=ev.clientX;startY=ev.clientY;
      previousPosition.copy(camera.position);
      canvas.style.cursor="grabbing";
    },{signal});
    canvas.addEventListener("pointerup",ev=>{
      canvas.style.cursor="grab";
      if (!single || !ev.isPrimary || Math.hypot(ev.clientX-startX,ev.clientY-startY)>5) return;
      if (previousPosition.distanceTo(camera.position) < navigation.getDistance()*.035) pick(ev);
    },{signal});
    canvas.addEventListener("pointercancel",()=>{single=false;canvas.style.cursor="grab";},{signal});
    canvas.addEventListener("dblclick",ev=>pick(ev,true),{signal});
    canvas.addEventListener("keydown",ev=>{
      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (ev.key==="Home") home();
      else if (ev.key==="+"||ev.key==="=") zoom(1.35);
      else if (ev.key==="-") zoom(1/1.35);
      else if (ev.key.startsWith("Arrow")) {
        const yaw=navigation.getAzimuthalAngle(),tilt=navigation.getPolarAngle();
        const a=ev.key==="ArrowLeft"?-.14:ev.key==="ArrowRight"?.14:0;
        const b=ev.key==="ArrowUp"?-.11:ev.key==="ArrowDown"?.11:0;
        place(navigation.target.x,navigation.target.z,navigation.getDistance(),yaw+a,tilt+b);
      } else return;
      ev.preventDefault();
    },{signal});
    canvas.addEventListener("webglcontextrestored",recover,{signal});
    document.addEventListener("visibilitychange",recover,{signal});
    return {
      home,focus,zoom,frame:frameArea,
      camera(pose){
        const x=pose.east-X0,z=N0-pose.north;
        if(!terrain.active(indexAt(x,z))||!Number.isFinite(pose.distance+pose.tilt+pose.yaw))return;
        marker.visible=false;
        place(x,z,pose.distance,pose.yaw,pose.tilt);
      },
      buildingChanges(before,after,threshold) {return crossings(stock,before,after,threshold);},
      focusBuilding(id) {
        const i=stock.bids.indexOf(id);
        if(i<0) return;
        const samples=stock.samples.subarray(stock.offsets[i],stock.offsets[i+1]);
        const chosen=strongest(samples,depth,vars.difference.value===1);
        const index=chosen<0?samples[0]:chosen;
        if(!terrain.active(index))return;
        const x=stock.centers[i*2], z=stock.centers[i*2+1];
        const eligible=terrain.active(indexAt(x,z));
        const east=eligible?x+X0:X0+LEFT+(index%W+.5)*DX;
        const north=eligible?N0-z:N0-TOP-(Math.floor(index/W)+.5)*DX;
        focus(east,north);
        if(navigation.getDistance()>320) zoom(navigation.getDistance()/320);
        onPick({east,north,index,cells:Array.from(samples),building:id});
      },
      texture(value) { vars.textured.value=Number(value); layers(); },
      flow(value) { vars.currents.value=Number(value); recover(); },
      playing(value) { if(value!==running)lastTime=0; running=value; requestDraw(); },
      setFrame(next,u,v,difference=false,peak=false) {
        if (next.length!==COUNT || (u && u.length!==COUNT) || (v && v.length!==COUNT))
          throw new Error("Flood field does not match w744 scene");
        depth=next;
        vars.difference.value=Number(difference);
        composite=peak;
        const field=vars.depthField.value.image.data as Float32Array;
        packWater(field,bed,depth,u,v,difference);
        if(!difference&&!peak)water.update(field);
        layers();
        vars.depthField.value.needsUpdate=true;
        updateRoofs(stock,depth,difference);
        roofImage.image.data!.set(stock.values);
        roofImage.needsUpdate=true;

      },
      dispose() {
        controller.abort();
        resizeWatch.disconnect();
        cancelAnimationFrame(frame);
        navigation.dispose();
        free(scene);
        disposed.forEach(texture=>texture.dispose());
        renderer.dispose();
        canvas.remove();
      },
    };
  } catch(e) {
    controller.abort();
    disposed.forEach(texture=>texture.dispose());
    free(scene);
    renderer.dispose();
    canvas.remove();
    throw e;
  }
}
