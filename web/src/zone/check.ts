/** Checks of the graphics-card engine against known answers. Development page only (/zone-check.html), not in any build. */
import type { Balance, StormData, StormId, ZoneData, ZoneRun } from "./contract.ts";
import { createEngine } from "./engine.ts";
import { buildDesign } from "./design.ts";
import { loadIndex, loadStorm, loadZone, ringCells } from "./load.ts";
import { jobRequest, runFromLevels } from "./runner.ts";

const flat = <T>(v: T) => ({s1: v, s2: v, s3: v});
export function tank(nx: number, ny: number, bed: (c: number, r: number) => number, level: (c: number, r: number) => number,
                     options: {n?: number; cn?: number; closed?: boolean; rain?: number[]; inflow?: {cell: number; q: number}} = {}) {
  const n = nx * ny, mask = new Uint8Array(n).fill(3);
  if (options.closed !== false) for (let i = 0; i < n; i++) { const c = i % nx, r = (i - c) / nx; if (!c || !r || c === nx - 1 || r === ny - 1) mask[i] = 0; }
  const ground = Float32Array.from({length: n}, (_, i) => bed(i % nx, Math.floor(i / nx)));
  const storm = {run: "check", endMinute: 60, rainMmh: options.rain ?? [], edgeMinutes: [0, 30, 60]};
  const data: ZoneData = {zone: {version: 1, id: "check", name: {fr: "", en: ""}, west: 0, north: ny * 5, sizeM: nx * 5, release: "", crs: 32735, datum: "EGM2008", nx, ny, cellM: 5,
    storms: flat(storm), inlets: options.inflow ? [{name: "q", cell: options.inflow.cell, flow: flat(Array(20).fill(options.inflow.q) as number[])}] : [], links: [], files: {}, credit: ""},
    ground, burn: new Float32Array(n), rough: new Float32Array(n).fill(options.n ?? 0.03), cn: new Float32Array(n).fill(options.cn ?? 100), mask};
  const start = Float32Array.from({length: n}, (_, i) => { const z = level(i % nx, Math.floor(i / nx)); return z > ground[i] ? z : NaN; });
  const edge = Float32Array.from(ringCells(data.zone, mask), i => start[i]);
  const s: StormData = {id: "s1", storm, start, edge: [edge, edge, edge]};
  return {data, s};
}
export interface Result {name: string; ok: boolean; text: string}
const engine = await createEngine();
const go = (t: ReturnType<typeof tank>, untilMinute = 10) => engine.run(t.data, t.s, buildDesign(t.data, []), {untilMinute, designId: ""});
const last = (r: ZoneRun) => r.frames[r.frames.length - 1];
const small = (b: Balance, ref: number) => Math.abs(b.residual) < 1e-3 * Math.max(1, ref);

export async function basics(): Promise<Result[]> {
  const out: Result[] = [];
  { // still water over an uneven bed must not move
    const t = tank(60, 60, (c, r) => 100 + Math.sin(c / 5) + Math.cos(r / 7), () => 100.5);
    const f = last(await go(t)); let move = 0, rise = 0;
    f.level.forEach((z, i) => { if (!Number.isNaN(z)) { rise = Math.max(rise, Math.abs(z - 100.5)); move = Math.max(move, Math.hypot(f.u[i], f.v[i])); } });
    out.push({name: "still water", ok: rise < 0.002 && move < 0.002, text: `level error ${rise.toExponential(1)} m, speed ${move.toExponential(1)} m/s`});
  }
  { // rain on a closed basin: every drop stays (CN 100), then curve-number losses
    const rain = Array(13).fill(60) as number[], v = 58 * 58 * 25 * 0.06;
    const t = tank(60, 60, c => 100 + c * 0.01, () => 0, {rain}), r = await go(t, 60);
    out.push({name: "rain, no loss", ok: Math.abs(r.balance!.storage / v - 1) < 0.001 && small(r.balance!, v), text: `stored ${r.balance!.storage.toFixed(2)} of ${v.toFixed(2)} m³, residual ${r.balance!.residual.toFixed(3)}`});
    const u = tank(60, 60, c => 100 + c * 0.01, () => 0, {rain, cn: 80}), q = await go(u, 60), S = 0.0635, want = (0.06 - 0.2 * S) ** 2 / (0.06 + 0.8 * S) * 58 * 58 * 25;
    out.push({name: "rain, curve number 80", ok: Math.abs(q.balance!.storage / want - 1) < 0.002, text: `stored ${q.balance!.storage.toFixed(2)}, expected ${want.toFixed(2)} m³`});
  }
  { // uniform flow in a channel
    const nx = 400, slope = 0.002, q = 40, n = 0.03, zb = (c: number) => 110 - c * 5 * slope;
    const t = tank(nx, 6, zb, () => 0, {n, closed: false});
    for (let c = 0; c < nx; c++) t.data.mask[c] = t.data.mask[5 * nx + c] = 0;
    for (let r = 1; r < 5; r++) t.data.mask[r * nx] = 0;
    t.data.zone.inlets = [1, 2, 3, 4].map(r => ({name: "q", cell: r * nx + 2, flow: flat(Array(20).fill(q / 4) as number[])}));
    t.s.edge = [0, 1, 2].map(() => new Float32Array(ringCells(t.data.zone, t.data.mask).length).fill(NaN));
    // Walls slow the outer lanes (viscosity, as in SFINCS), so Manning is checked with the local depth of an inner lane
    const f = last(await go(t, 60)), i = 2 * nx + 200, h = f.level[i] - zb(200) - 0.001, want = h ** (2 / 3) * Math.sqrt(slope) / n;
    out.push({name: "uniform channel flow", ok: Math.abs(f.u[i] / want - 1) < 0.01, text: `speed ${f.u[i].toFixed(3)} m/s, Manning ${want.toFixed(3)} m/s`});
  }
  { // links and edges conserve water
    const t = tank(60, 60, c => 100 + Math.abs(c - 30) * 0.05, c => c < 28 ? 101.6 : 0, {closed: false});
    t.data.zone.links = [{a: 30 * 60 + 10, b: 30 * 60 + 50, coef: 1.5}];
    const r = await go(t, 30);
    out.push({name: "open edges and a pipe", ok: small(r.balance!, Math.abs(r.balance!.edges)), text: `edges ${r.balance!.edges.toFixed(1)} m³, residual ${r.balance!.residual.toFixed(3)} m³`});
  }
  { // a wall drawn diagonally holds water
    const t = tank(80, 80, () => 100, c => c < 30 ? 101 : 0);
    const d = buildDesign(t.data, [{id: "w", kind: "wall", name: "", points: [[160, 6], [220, 394]], width: 0, size: 3}]);
    const f = last(await engine.run(t.data, t.s, d, {untilMinute: 30, designId: "w"}));
    let leak = 0; for (let r = 1; r < 79; r++) for (let c = 48; c < 79; c++) if (!Number.isNaN(f.level[r * 80 + c])) leak++;
    out.push({name: "slanted wall is watertight", ok: leak === 0, text: `${leak} wet cells behind it`});
  }
  return out;
}
/** Dam break on a dry, smooth bed at a chosen moment is not reachable with 10 min frames, so zones are compared with SFINCS instead. */
export async function zone(id: string, storm: StormId = "s2", untilMinute = 360) {
  const data = await loadZone("/city-data", id), s = await loadStorm("/city-data", data, storm), t = performance.now();
  const design = buildDesign(data, []), run = await engine.run(data, s, design, {untilMinute, designId: ""});
  return {data, s, design, run, seconds: (performance.now() - t) / 1000};
}
export function agreement(mask: Uint8Array, a: Float32Array, b: Float32Array, limit = 0.1) {
  let both = 0, one = 0; const d: number[] = [];
  for (let i = 0; i < mask.length; i++) if (mask[i] === 3) {
    const x = a[i] >= limit, y = b[i] >= limit;
    if (x && y) both++; if (x !== y) one++;
    if (x || y) d.push(Math.abs(a[i] - b[i]));
  }
  d.sort((x, y) => x - y);
  return {csi: both / Math.max(1, both + one), median: d[d.length >> 1] ?? 0, p95: d[Math.floor(d.length * 0.95)] ?? 0};
}
/** Same grid, same forcing: the browser engine against a finished SFINCS job of the local runner. */
export async function against(z: Awaited<ReturnType<typeof zone>>, job: string) {
  const res = await fetch(`http://127.0.0.1:5190/jobs/${job}/level.gz`), packed = await res.arrayBuffer(), tag = new Uint8Array(packed, 0, 2);
  const raw = tag[0] === 31 && tag[1] === 139 ? await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer() : packed;
  const full = runFromLevels(z.data, z.design, new Int32Array(raw), {storm: "s2", design: "", seconds: 0}), mask = z.data.mask;
  const at = (m: number) => agreement(mask, z.run.frames[m / 10].depth, full.frames[m / 10].depth);
  return {full, rows: [30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 360].filter(m => full.frames[m / 10]).map(m => ({m, ...at(m)})),
    peak10: agreement(mask, z.run.peak, full.peak), peak50: agreement(mask, z.run.peak, full.peak, 0.5)};
}
const api = {against, basics, zone, agreement, engine, buildDesign, loadIndex, jobRequest, runFromLevels};
Object.assign(window, {check: api});
document.getElementById("out")!.textContent = "GPU: " + engine.adapter + "\n" + (await basics()).map(r => (r.ok ? "ok   " : "FAIL ") + r.name + ": " + r.text).join("\n");
