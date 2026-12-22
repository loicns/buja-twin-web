import * as THREE from "three";
import {type Ground, W, H, LEFT, TOP, DX} from "./sceneData";
import {SURFACE_MIN} from "./water";

/** One instanced fan per visible wet cell. Tile bounds cull distant water before
 *  vertex work. Dry cells don't need geometry and are never bridged by a fan. */
export function waterMesh(terrain:Ground,material:THREE.Material) {
  const group=new THREE.Group();
  const edge=100;
  const tiles=[] as {start:number;attribute:THREE.InstancedBufferAttribute;geometry:THREE.InstancedBufferGeometry}[];
  for(let row=0;row<H;row+=edge)for(let col=0;col<W;col+=edge){
    const geometry=new THREE.InstancedBufferGeometry();
    geometry.setAttribute("position",new THREE.Float32BufferAttribute([
      0,0,0,-1,0,-1,-1,0,1,1,0,1,1,0,-1,
    ],3));
    geometry.setIndex([0,1,2,0,2,3,0,3,4,0,4,1]);
    const attribute=new THREE.InstancedBufferAttribute(new Float32Array(edge*edge),1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("cell",attribute);
    geometry.instanceCount=0;
    geometry.boundingSphere=new THREE.Sphere(new THREE.Vector3(
      LEFT+(col+edge/2)*DX,160,TOP+(row+edge/2)*DX),Math.hypot(edge*DX/Math.SQRT2,320));
    const tile=new THREE.Mesh(geometry,material);
    group.add(tile);
    tiles.push({start:row*W+col,geometry,attribute});
  }
  function update(field:Float32Array){
    for(const {start,geometry,attribute} of tiles){
      let count=0;
      for(let r=0;r<edge;r++){
        const first=start+r*W;
        for(let i=first;i<first+edge;i++){
          if(field[4*i]>=SURFACE_MIN && field[4*i+1]>0 && terrain.active(i))attribute.array[count++]=i;
        }
      }
      geometry.instanceCount=count;
      if(count){
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0,count);
        attribute.needsUpdate=true;
      }
    }
  }
  return {group,update};
}
