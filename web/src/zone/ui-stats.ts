/** Figures shown beside the 3D view. Only cells computed and shown (mask 3) are counted. */
import type { Balance, ZoneFrame, ZoneRun } from "./contract";

export const WET = .1, DEEP = .5;
export interface Summary {wetHa: number; deepHa: number; buildings: number; buildingsDeep: number}
export interface Houses {ids: Uint32Array; offsets: Uint32Array; cells: Uint32Array}
export interface Change {cell: number; before: number; after: number; rise: number}
export interface Agreement {shared: number; median: number; cells: number}

const shown = (mask: Uint8Array, i: number) => mask[i] === 3;
export function summary(depth: Float32Array, mask: Uint8Array, houses: Houses, cellM = 5): Summary {
  let wet = 0, deep = 0;
  for (let i = 0; i < depth.length; i++) if (shown(mask, i)) {
    if (depth[i] >= WET) wet++;
    if (depth[i] >= DEEP) deep++;
  }
  let buildings = 0, buildingsDeep = 0;
  for (let b = 0; b < houses.ids.length; b++) {
    const d = houseDepth(depth, houses, b, mask);
    if (d >= WET) buildings++;
    if (d >= DEEP) buildingsDeep++;
  }
  const ha = cellM * cellM / 10000;
  return {wetHa: wet * ha, deepHa: deep * ha, buildings, buildingsDeep};
}
/** Deepest water on the cells of a building, 0 when none is counted. */
export function houseDepth(depth: Float32Array, houses: Houses, b: number, mask?: Uint8Array): number {
  let most = 0;
  for (let j = houses.offsets[b]; j < houses.offsets[b + 1]; j++) {
    const i = houses.cells[j];
    if ((!mask || shown(mask, i)) && depth[i] > most) most = depth[i];
  }
  return most;
}
/** Where the design raises the water most. Cells whose ground the design changed are left out. */
export function largestRise(before: Float32Array, after: Float32Array, mask: Uint8Array, changed: Uint8Array): Change | null {
  let best: Change | null = null;
  for (let i = 0; i < before.length; i++) {
    if (!shown(mask, i) || changed[i] || !Number.isFinite(before[i]) || !Number.isFinite(after[i])) continue;
    const a = Math.max(0, before[i]), b = Math.max(0, after[i]), rise = b - a;
    if (b >= WET && rise > (best?.rise ?? .01)) best = {cell: i, before: a, after: b, rise};
  }
  return best;
}
/** Areas where the water rises or falls by 5 cm or more, in hectares. */
export function moved(before: Float32Array, after: Float32Array, mask: Uint8Array, changed: Uint8Array, cellM = 5) {
  let up = 0, down = 0;
  for (let i = 0; i < before.length; i++) if (shown(mask, i) && !changed[i]) {
    const d = Math.max(0, after[i]) - Math.max(0, before[i]);
    if (d >= .05 && after[i] >= WET) up++; else if (d <= -.05 && before[i] >= WET) down++;
  }
  const ha = cellM * cellM / 10000;
  return {upHa: up * ha, downHa: down * ha};
}
/** Cells whose bed a design lowers or raises. */
export function touched(base: Float32Array, design: Float32Array): Uint8Array {
  const out = new Uint8Array(base.length);
  for (let i = 0; i < out.length; i++) if (Math.abs(base[i] - design[i]) > .005) out[i] = 1;
  return out;
}
/** Draft against full model: share of wet area in common (both / either) and median absolute depth gap where both are wet. */
export function agreement(draft: Float32Array, full: Float32Array, mask: Uint8Array): Agreement | null {
  if (draft.length !== full.length) throw Error("Grid mismatch");
  let both = 0, either = 0;
  const gaps: number[] = [];
  for (let i = 0; i < draft.length; i++) if (shown(mask, i)) {
    const a = draft[i] >= WET, b = full[i] >= WET;
    if (a || b) either++;
    if (a && b) { both++; gaps.push(Math.abs(draft[i] - full[i])); }
  }
  if (!either) return null;
  return {shared: both / either, median: median(gaps), cells: either};
}
export function median(values: number[]): number {
  if (!values.length) return NaN;
  const sorted = Float64Array.from(values).sort(), m = sorted.length >> 1;
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
}
/** Water unaccounted for, as a share of everything that came in. */
export function balanceShare(b: Balance): number {
  const came = b.rain + Math.max(0, b.inflow) + Math.max(0, b.edges) + Math.max(0, b.pipes);
  return came > 0 ? Math.abs(b.residual) / came : 0;
}
/** Position between two stored frames. */
export function between(run: Pick<ZoneRun, "frames">, minute: number): {a: ZoneFrame; b: ZoneFrame; mix: number} | null {
  const f = run.frames;
  if (!f.length) return null;
  const last = f.length - 1;
  if (minute >= f[last].minute) return {a: f[last], b: f[last], mix: 0};
  let i = 0;
  while (i < last && f[i + 1].minute <= minute) i++;
  const a = f[i], b = f[i + 1];
  return {a, b, mix: Math.max(0, (minute - a.minute) / (b.minute - a.minute))};
}
export function depthAt(run: Pick<ZoneRun, "frames">, cell: number, minute: number): number | null {
  const at = between(run, minute);
  if (!at) return null;
  const d = at.a.depth[cell] + (at.b.depth[cell] - at.a.depth[cell]) * at.mix;
  return Number.isFinite(d) ? Math.max(0, d) : null;
}
/** The frame itself on a stored minute, else a blended depth grid. */
export function depthGrid(run: ZoneRun, minute: number): Float32Array {
  if (minute < 0) return run.peak;
  const at = between(run, minute);
  if (!at) return new Float32Array(run.peak.length);
  if (!at.mix) return at.a.depth;
  const out = new Float32Array(at.a.depth.length);
  for (let i = 0; i < out.length; i++) {
    const a = at.a.depth[i], b = at.b.depth[i];
    out[i] = (Number.isFinite(a) ? a : 0) * (1 - at.mix) + (Number.isFinite(b) ? b : 0) * at.mix;
  }
  return out;
}
