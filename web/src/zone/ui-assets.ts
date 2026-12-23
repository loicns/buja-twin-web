/** The city's own buildings, trees, ground and surface image, clipped to one zone. */
import * as THREE from "three";
import { COUNT, DX, Ground, LEFT, N0, TOP, W, X0, makeStock, readAsset, type Stock } from "../city/sceneData";
import { cellAt, footprint, type Frame, type Point } from "./ui-geo";
import type { Houses } from "./ui-stats";

export interface Assets {
  around: Ground;                    // city ground at 20 m, for the surroundings
  surface: ImageBitmap;              // zone and margin, alpha carries the roads
  span: {west: number; north: number; size: number};
  buildings: Uint32Array<ArrayBuffer>;  // same layout as scene-buildings, zone only, support = zone cells
  houses: Houses;
  trees: Float32Array;               // x, ground z unknown, z, height, crown: 4 values per tree
}
export const MARGIN = 1500;

/** Keep the buildings whose first ring is centred in the zone, grouped by 500 m blocks for the renderer. */
export function clipBuildings(buffer: ArrayBuffer, zone: Frame): {data: Uint32Array<ArrayBuffer>; houses: Houses} {
  const d = new Uint32Array(buffer), [version, n, rings, points] = d, meta = 5;
  if (version !== 1 || n > 350000 || rings > 500000 || points > 3000000) throw Error("Incompatible 3D scene files");
  const ringSizes = meta + 5 * n, start = ringSizes + rings, xy = new Int32Array(buffer, start * 4, points * 2);
  const keep: {i: number; ring: number; vertex: number; block: number; cells: number[]; total: number}[] = [];
  const size = zone.nx * zone.cellM, left = zone.west - X0, top = N0 - zone.north;
  for (let i = 0, ring = 0, vertex = 0; i < n; i++) {
    const count = d[meta + 3 * n + i], first = d[ringSizes + ring];
    let x = 0, z = 0, total = 0;
    for (let k = 0; k < first; k++) { x += xy[(vertex + k) * 2]; z += xy[(vertex + k) * 2 + 1]; }
    x = LEFT + x / first / 10; z = TOP + z / first / 10;
    for (let k = 0; k < count; k++) total += d[ringSizes + ring + k];
    if (x > left && x < left + size && z > top && z < top + zone.ny * zone.cellM) {
      const outline: Point[] = [];
      for (let k = 0; k < first; k++) outline.push([X0 + LEFT + xy[(vertex + k) * 2] / 10, N0 - TOP - xy[(vertex + k) * 2 + 1] / 10]);
      const cells = footprint(zone, outline);
      if (cells.length) keep.push({i, ring, vertex, total, cells,
        block: Math.floor((x - left) / 500) + 10 * Math.floor((z - top) / 500)});
    }
    ring += count; vertex += total;
  }
  if (!keep.length) return {data: new Uint32Array(0), houses: {ids: new Uint32Array(0), offsets: new Uint32Array(1), cells: new Uint32Array(0)}};
  keep.sort((a, b) => a.block - b.block || a.i - b.i);
  const m = keep.length, sum = (f: (k: typeof keep[number]) => number) => keep.reduce((s, k) => s + f(k), 0);
  const outRings = sum(k => d[meta + 3 * n + k.i]), outPoints = sum(k => k.total), support = sum(k => k.cells.length);
  const out = new Uint32Array(meta + 5 * m + outRings + outPoints * 2 + support);
  out.set([1, m, outRings, outPoints, support]);
  const houses: Houses = {ids: new Uint32Array(m), offsets: new Uint32Array(m + 1), cells: new Uint32Array(support)};
  let r = meta + 5 * m, p = r + outRings, s = p + outPoints * 2;
  const support0 = s;
  keep.forEach((k, j) => {
    const count = d[meta + 3 * n + k.i];
    out[meta + j] = k.block; out[meta + m + j] = houses.ids[j] = d[meta + n + k.i];
    out[meta + 2 * m + j] = d[meta + 2 * n + k.i]; out[meta + 3 * m + j] = count; out[meta + 4 * m + j] = k.cells.length;
    out.set(d.subarray(ringSizes + k.ring, ringSizes + k.ring + count), r); r += count;
    out.set(d.subarray(start + k.vertex * 2, start + (k.vertex + k.total) * 2), p); p += k.total * 2;
    out.set(k.cells, s); houses.cells.set(k.cells, s - support0); s += k.cells.length;
    houses.offsets[j + 1] = s - support0;
  });
  return {data: out, houses};
}

export async function loadAssets(base: string, zone: Frame, signal: AbortSignal): Promise<Assets> {
  const [ground, buildings, trees, image] = await Promise.all([
    readAsset(base + "/scene-ground.gz", COUNT * 2, signal), readAsset(base + "/scene-buildings.gz", 48000000, signal),
    readAsset(base + "/scene-trees.gz", 3200000, signal),
    fetch(base + "/scene-surface.webp", {signal}).then(r => { if (!r.ok) throw Error("Surface image unavailable"); return r.blob(); }),
  ]);
  const span = {west: zone.west - MARGIN, north: zone.north + MARGIN, size: zone.nx * zone.cellM + 2 * MARGIN};
  const full = await createImageBitmap(image, {premultiplyAlpha: "none", colorSpaceConversion: "none"});
  const px = full.width / (W * DX);
  const surface = await createImageBitmap(full, Math.round((span.west - X0 - LEFT) * px), Math.round((N0 - span.north - TOP) * px),
    Math.round(span.size * px), Math.round(span.size * px),
    {premultiplyAlpha: "none", colorSpaceConversion: "none", resizeWidth: 2048, resizeHeight: 2048, resizeQuality: "high"});
  full.close();
  const {data, houses} = clipBuildings(buildings, zone);
  const raw = new Uint16Array(trees), kept: number[] = [];
  for (let i = 0; i < raw.length; i += 4) {
    const x = LEFT + raw[i] / 2, z = TOP + raw[i + 1] / 2;
    if (cellAt(zone, [x + X0, N0 - z]) >= 0) kept.push(x, z, raw[i + 2] / 10, raw[i + 3] / 10);
  }
  return {around: new Ground(ground), surface, span, buildings: data, houses, trees: new Float32Array(kept)};
}

/** Building meshes seated on the zone's own ground. */
export async function buildingMeshes(assets: Assets, height: (x: number, z: number) => number, material: THREE.Material, signal: AbortSignal): Promise<Stock | null> {
  if (!assets.buildings.length) return null;
  const seat = {heights: assets.around.heights, active: () => true, height} as unknown as Ground;
  return makeStock(assets.buildings.buffer, seat, material, material, signal);
}
