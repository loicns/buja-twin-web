import * as THREE from "three";
import { Earcut } from "three/src/extras/Earcut.js";

// EPSG:32735, centred on the geographic twin's origin, with Y up and Z south.
export const W = 1400, H = 1000, DX = 20, WEST = 744000, NORTH = 9640000, X0 = 760000, N0 = 9630000;
export const LEFT = WEST - X0, TOP = N0 - NORTH;
export const COUNT = W * H;
const TILE = 2000;
export const BID_WIDTH = 512;
export const indexAt = (x: number, z: number): number => {
  const c = Math.floor((x - LEFT) / DX), r = Math.floor((z - TOP) / DX);
  return c < 0 || c >= W || r < 0 || r >= H ? -1 : r * W + c;
};

function check(value: unknown): asserts value {
  if (!value) throw new Error("Incompatible 3D scene files");
}

/** Prevent malformed release files from growing past the intended memory budget. */
export async function readAsset(url: string, limit: number, signal: AbortSignal): Promise<ArrayBuffer> {
  const response = await fetch(url, {signal});
  if (!response.ok || !response.body) throw new Error(`Scene asset unavailable (${response.status})`);
  const bytes = await response.arrayBuffer();
  check(bytes.byteLength <= limit);
  const tag = new Uint8Array(bytes, 0, 2);
  // Hosts may already have uncompressed the file through Content-Encoding.
  if (tag[0] !== 31 || tag[1] !== 139) return bytes;
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader = stream.getReader(), chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  while (true) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit || signal.aborted) {
      await reader.cancel();
      throw new Error("Interrupted or oversized 3D scene asset");
    }
    chunks.push(value as Uint8Array<ArrayBuffer>);
  }
  const result = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length; }
  return result.buffer;
}

export class Ground {
  readonly heights: Uint16Array;
  constructor(buffer: ArrayBuffer) {
    this.heights = new Uint16Array(buffer);
    check(this.heights.length === COUNT);
  }

  active(index: number): boolean { return index >= 0 && (this.heights[index] & 32768) !== 0; }

  /** Bilinear interpolation for seating geometry only. Probes use the native model fields. */
  height(x: number, z: number): number {
    const c = THREE.MathUtils.clamp((x - LEFT) / DX - 0.5, 0, W - 1);
    const r = THREE.MathUtils.clamp((z - TOP) / DX - 0.5, 0, H - 1);
    const col = Math.min(Math.floor(c), W - 2), row = Math.min(Math.floor(r), H - 2);
    const i = col + row * W, data = this.heights;
    const a = THREE.MathUtils.lerp(data[i] & 32767, data[i + 1] & 32767, c - col);
    const b = THREE.MathUtils.lerp(data[i + W] & 32767, data[i + W + 1] & 32767, c - col);
    return THREE.MathUtils.lerp(a, b, r - row) / 20;
  }
}

/** One grid per terrain patch. Coarse hills outside w744 are never picked or given flood colors. */
export function terrainMesh(ground: Ground, distant: Uint16Array, material: THREE.Material,
                            horizon: THREE.Material, step: number): THREE.Group {
  const group = new THREE.Group();
  for (let z = TOP; z < TOP + DX * H; z += TILE) {
    for (let x = LEFT; x < LEFT + DX * W; x += TILE) {
      const geo = new THREE.PlaneGeometry(TILE, TILE, TILE / step, TILE / step);
      geo.rotateX(-Math.PI / 2);
      const v = geo.getAttribute("position");
      for (let i = 0; i < v.count; ++i) {
        v.setY(i, ground.height(x + TILE / 2 + v.getX(i), z + TILE / 2 + v.getZ(i)));
      }
      const part = new THREE.Mesh(geo, material);
      part.position.set(x + TILE / 2, 0, z + TILE / 2);
      group.add(part);
    }
  }
  check(distant.length === 381 * 401);
  const geo = new THREE.PlaneGeometry(80000,76000,400,380);
  geo.rotateX(-Math.PI / 2);
  geo.translate(1000,0,0);
  const v = geo.getAttribute("position");
  const tri: number[] = [];
  for (let i=0; i<v.count; i++) {
    const x = v.getX(i), z = v.getZ(i);
    const d = Math.max(LEFT - x, x - (LEFT + W * DX), TOP - z, z - (TOP + H * DX));
    const blend = THREE.MathUtils.smoothstep(d, 0, 1200);
    v.setY(i, THREE.MathUtils.lerp(ground.height(x,z), distant[i] / 10, blend) - (d < 0 ? 8 : 0));
    if (i % 401 === 400 || i >= 380 * 401 || indexAt(x + 100,z + 100) >= 0) continue;
    tri.push(i, i+401, i+1, i+1, i+401, i+402);
  }
  geo.setIndex(tri);
  const backdrop = new THREE.Mesh(geo, horizon);
  backdrop.raycast = () => {};
  group.add(backdrop);
  return group;
}

export interface Stock {
  roofs: THREE.Group;
  distant: THREE.Group;
  bids: Uint32Array;
  centers: Float32Array;
  samples: Uint32Array;
  offsets: Uint32Array;
  values: Float32Array;
}

export function strongest(cells: ArrayLike<number>, depth: Float32Array, difference: boolean): number {
  let max = -Infinity, at = -1;
  for (let j=0; j<cells.length; j++) {
    const cell = cells[j], amount = difference ? Math.abs(depth[cell]) : depth[cell];
    if (Number.isFinite(amount) && amount > max) { max = amount; at = cell; }
  }
  return at;
}

export function updateRoofs(stock: Stock, depth: Float32Array, difference: boolean): void {
  const {samples, offsets, values} = stock;
  for (let i=0; i<offsets.length - 1; i++) {
    let largest = -Infinity, value = 0;
    for (let j = offsets[i]; j < offsets[i+1]; j++) {
      const d = depth[samples[j]], quantity = difference ? Math.abs(d) : d;
      if (Number.isFinite(quantity) && quantity > largest) { largest = quantity; value = d; }
    }
    values[i] = value;
  }
}

/** Preserve every ring and courtyard. IDs reference the current public registry, not Blender face indices. */
export async function makeStock(buffer: ArrayBuffer, ground: Ground, material: THREE.Material,
                                distantMaterial: THREE.Material,
                                signal: AbortSignal): Promise<Stock> {
  const data = new Uint32Array(buffer);
  const [version, n, rings, points, support] = data;
  check(version === 1 && n > 0 && n <= 350000 && rings <= 500000 && points <= 3000000 && support <= 2000000);
  const meta = 5, coordStart = meta + 5*n + rings;
  check(data.length === coordStart + points*2 + support);
  const tiles = data.subarray(meta,meta+n), bids = data.subarray(meta+n,meta+n*2);
  const heights = data.subarray(meta+2*n,meta+3*n);
  const numRings = data.subarray(meta+3*n,meta+4*n);
  const counts = data.subarray(meta+4*n,meta+5*n);
  const sizes = data.subarray(meta+5*n, coordStart);
  const xy = new Int32Array(buffer,coordStart*4,points*2);
  const samples = data.subarray(coordStart+points*2);
  const offsets = new Uint32Array(n + 1);
  for (let i=0; i<n; i++) {
    check(numRings[i] >= 1 && numRings[i] <= 512 && counts[i] <= 100000 && tiles[i] < 140);
    offsets[i+1] = offsets[i] + counts[i];
  }
  check(offsets[n] === samples.length && samples.every(i => i < COUNT));
  const roofs = new THREE.Group();
  const distant = new THREE.Group();
  const centers = new Float32Array(n*2);
  let ring = 0, vertex = 0, lastYield = performance.now();
  for (let i=0; i<n;) {
    check(!signal.aborted);
    // Independent tiles: the renderer and the raycaster reject offscreen buildings as a group.
    let end=i, endRing=ring, endVertex=vertex;
    while (end<n && tiles[end] === tiles[i]) endRing += numRings[end++];
    check(endRing <= rings);
    for (let k=ring; k<endRing; k++) {
      check(sizes[k] >= 3 && sizes[k] <= 10000);
      endVertex += sizes[k];
    }
    check(endVertex <= points);
    const start=i;
    const farPosition=new Float32Array((end-start)*3);
    const farID=new Float32Array(end-start);
    const farDiameter=new Float32Array(end-start);
    const positions = new Float32Array((endVertex-vertex)*6);
    const building = new Float32Array((endVertex-vertex)*2);
    const indices: number[] = [];
    let v = 0;
    for (;i<end;i++) {
      const first = v, polygon: number[] = [], holes: number[] = [];
      let minY = Infinity, sumY = 0, sumX = 0, sumZ = 0, twiceArea = 0;
      for (let k=0; k<numRings[i]; k++,ring++) {
        if (k > 0) holes.push(polygon.length/2);
        const startRing=vertex;
        for (let p=0; p<sizes[ring]; p++,vertex++,v+=2) {
          const x = LEFT + xy[vertex*2]/10, z = TOP + xy[vertex*2+1]/10;
          check(Math.abs(x) <= 17000 && Math.abs(z) <= 11000);
          const y = ground.height(x,z);
          minY = Math.min(y,minY);
          sumY += y;
          sumX += x;
          sumZ += z;
          const prev=p===0?startRing+sizes[ring]-1:vertex-1;
          twiceArea+=xy[prev*2]*xy[vertex*2+1]-xy[vertex*2]*xy[prev*2+1];
          polygon.push(x,z);
          positions[v*3] = positions[v*3+3] = x;
          positions[v*3+2] = positions[v*3+5] = z;
          building[v] = building[v+1] = i;
          const next = p+1 === sizes[ring] ? v - 2*p : v+2;
          indices.push(v,next,v+1, v+1,next,next+1);
        }
      }
      const top = sumY / (polygon.length / 2) + heights[i] / 10;
      centers[i*2] = sumX / (polygon.length/2);
      centers[i*2+1] = sumZ / (polygon.length/2);
      farPosition[(i-start)*3]=centers[i*2];
      farPosition[(i-start)*3+1]=top;
      farPosition[(i-start)*3+2]=centers[i*2+1];
      farID[i-start]=i;
      farDiameter[i-start]=Math.sqrt(Math.abs(twiceArea) / 200);
      for (let j=first; j<v; j+=2) {
        positions[j*3+1] = minY - 0.9;
        positions[j*3+4] = top;
      }
      const roof = Earcut.triangulate(polygon,holes);
      for (const p of roof) indices.push(first + 2*p + 1);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions,3));
    geometry.setAttribute("building", new THREE.BufferAttribute(building,1));
    geometry.setIndex(indices);
    const mesh = new THREE.Mesh(geometry,material);
    roofs.add(mesh);
    const far = new THREE.BufferGeometry();
    far.setAttribute("position",new THREE.BufferAttribute(farPosition,3));
    far.setAttribute("building",new THREE.BufferAttribute(farID,1));
    far.setAttribute("diameter",new THREE.BufferAttribute(farDiameter,1));
    distant.add(new THREE.Points(far,distantMaterial));
    if (performance.now() - lastYield > 22) {
      await new Promise<void>(resolve => setTimeout(resolve,0));
      lastYield = performance.now();
    }
  }
  check(vertex === points && ring === rings);
  return {roofs, distant, bids, offsets, samples, centers, values: new Float32Array(Math.ceil(n/BID_WIDTH)*BID_WIDTH)};
}

export interface Crossing {id:number;original:number;modified:number}

/** Require common valid support to avoid interpreting an unavailable sample as zero. */
export function crossings(stock: Pick<Stock,"bids"|"offsets"|"samples">, before:Float32Array,
                          after:Float32Array, threshold:number): Crossing[] {
  if(before.length!==COUNT || after.length!==COUNT || !Number.isFinite(threshold) || threshold<0)
    throw new Error("Invalid exposure comparison");
  const {bids,offsets,samples}=stock;
  const result:Crossing[]=[];
  for(let i=0; i<bids.length; i++){
    let original=-Infinity,modified=-Infinity;
    for(let j=offsets[i]; j<offsets[i+1]; j++){
      const cell=samples[j],a=before[cell],b=after[cell];
      if(!Number.isFinite(a) || !Number.isFinite(b)) continue;
      original=Math.max(original,a);
      modified=Math.max(modified,b);
    }
    if((original>=threshold)!==(modified>=threshold)) result.push({id:bids[i],original,modified});
  }
  return result;
}

/** Direct GPU point impostors for canopy. Height, crown diameter and position come from Blender. */
export function canopy(raw: Uint16Array, ground: Ground, material: THREE.Material): THREE.Group {
  check(raw.length % 4 === 0 && raw.length <= 1600000);
  const group = new THREE.Group();
  const tile = (i: number) => Math.floor(raw[i]/4000) + Math.floor(raw[i+1]/4000)*14;
  for (let start=0;start<raw.length;) {
    let end=start;
    while (end<raw.length && tile(end)===tile(start)) end+=4;
    const sizes = new Float32Array((end-start)/4), xyz = new Float32Array(sizes.length*3);
    for (let k=0;k<sizes.length;k++,start+=4) {
      const x=LEFT + raw[start]/2, z=TOP + raw[start+1]/2;
      const height=raw[start+2]/10;
      xyz[k*3] = x;
      xyz[k*3+1] = ground.height(x,z) + height * .65;
      xyz[k*3+2] = z;
      sizes[k] = raw[start+3]/10;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(xyz,3));
    g.setAttribute("diameter", new THREE.BufferAttribute(sizes,1));
    group.add(new THREE.Points(g,material));
  }
  return group;
}
