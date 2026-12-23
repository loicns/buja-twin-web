/** Packs one result frame for the shaders. Numbers for the reader always come from the frames, never from here. */
import type { ZoneFrame, ZoneRun } from "./contract";
import { houseDepth, type Houses } from "./ui-stats.ts";

export const FILM = .03;             // thinner water is not drawn
/** field: level (m), depth above natural ground (m), speed east, speed south. wet: 1 water, .5 shore, 0 dry; water column (m). */
export interface Packed {field: Float32Array; wet: Float32Array; roofs: Float32Array}
export const blank = (n: number, houses: number): Packed => ({field: new Float32Array(n * 4), wet: new Float32Array(n * 2), roofs: new Float32Array(houses)});

export function packFrame(out: Packed, frame: Pick<ZoneFrame, "depth" | "level"> & Partial<ZoneFrame>, ground: Float32Array, nx: number, houses: Houses) {
  const {field, wet} = out, n = ground.length, {level, depth, u, v} = frame;
  const sum = new Float32Array(n), near = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const column = level[i] - ground[i], on = column >= FILM, j = i * 4;
    field[j] = on ? level[i] : ground[i];
    field[j + 1] = on ? Math.max(0, depth[i]) : 0;
    field[j + 2] = on && u ? u[i] : 0;
    field[j + 3] = on && v ? -v[i] : 0;
    wet[i * 2] = on ? 1 : 0;
    wet[i * 2 + 1] = on ? column : 0;
    if (!on) continue;
    const c = i % nx;
    for (let dr = -nx; dr <= nx; dr += nx) for (let dc = -1; dc <= 1; dc++) {
      const k = i + dr + dc;
      if ((dr || dc) && k >= 0 && k < n && c + dc >= 0 && c + dc < nx) { sum[k] += level[i]; near[k]++; }
    }
  }
  // One dry ring carries the surface on to the bank, so that the shoreline follows the ground and not the cells.
  for (let i = 0; i < n; i++) if (near[i] && !wet[i * 2]) {
    field[i * 4] = Math.min(sum[i] / near[i], ground[i]);
    wet[i * 2] = .5;
  }
  for (let b = 0; b < houses.ids.length; b++) out.roofs[b] = houseDepth(depth, houses, b);
}

/** Change of depth, after minus before, in the depth channel. Nothing else is drawn in this view. */
export function packChange(out: Packed, before: Float32Array, after: Float32Array, mask: Uint8Array, houses: Houses, skip?: Uint8Array) {
  out.wet.fill(0);
  for (let i = 0; i < mask.length; i++) {
    out.field[i * 4] = out.field[i * 4 + 2] = out.field[i * 4 + 3] = 0;
    out.field[i * 4 + 1] = mask[i] === 3 && !skip?.[i] ? (Math.max(0, after[i]) || 0) - (Math.max(0, before[i]) || 0) : 0;
  }
  for (let b = 0; b < houses.ids.length; b++) out.roofs[b] = houseDepth(after, houses, b) - houseDepth(before, houses, b);
}

const peaks = new WeakMap<ZoneRun, ZoneFrame>();
/** The peak as a frame. In channels, where depth starts at the bank, the highest stored level is used. */
export function peakFrame(run: ZoneRun, ground: Float32Array, burn: Float32Array): ZoneFrame {
  const hit = peaks.get(run);
  if (hit && run.done) return hit;
  const n = ground.length, level = new Float32Array(n).fill(NaN);
  for (const f of run.frames) for (let i = 0; i < n; i++) if (f.level[i] > (level[i] || -Infinity)) level[i] = f.level[i];
  for (let i = 0; i < n; i++) if (run.peak[i] > 0) level[i] = Math.max(level[i] || -Infinity, ground[i] + burn[i] + run.peak[i]);
  const frame: ZoneFrame = {minute: -1, depth: run.peak, level, u: new Float32Array(n), v: new Float32Array(n)};
  if (run.done) peaks.set(run, frame);
  return frame;
}
