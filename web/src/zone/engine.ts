/// <reference lib="dom" />
/**
 * Flood engine of the design studio, on the user's graphics card (WebGPU).
 *
 * It solves the same equations as SFINCS v2.5 on a regular grid (Deltares, sfincs_momentum.f90 and sfincs_continuity.f90):
 * local inertia with first-order upwind advection, viscosity, Manning friction, SCS curve-number losses and
 * `culvert_simple` links. The edge uses its weakly reflective
 * boundary. Differences: single precision, and water is updated in a slightly different order. A draft stays a draft until SFINCS confirms it.
 */
import { NoWebGpu, STEP_MIN, type Balance, type Design, type StormData, type ZoneData, type ZoneEngine, type ZoneFrame, type ZoneRun } from "./contract.ts";
import { ringCells } from "./load.ts";

// TypeScript's DOM library has the WebGPU types but not these two constants
declare const GPUBufferUsage: {readonly STORAGE: number; readonly COPY_SRC: number; readonly COPY_DST: number; readonly UNIFORM: number; readonly MAP_READ: number};
declare const GPUMapMode: {readonly READ: number};

const CHUNK = 300;      // s, one rain interval
const DRY = 0.01;       // m, not shown below (the same limit as the full-model results)
const POINT = 16;       // numbers per link or inlet

const HEAD = /* wgsl */`
struct Params {nx: u32, ny: u32, points: u32, next: f32, dx: f32, span: f32, rain: f32, rate: f32};
struct State {remain: f32, dt: f32, elapsed: f32, steps: u32, speed: atomic<u32>};
@group(0) @binding(0) var<uniform> P: Params;
const G = 9.81; const HU = 0.001;`;

const CLOCK = HEAD + /* wgsl */`
@group(0) @binding(1) var<storage, read_write> S: State;
@compute @workgroup_size(1) fn main() {
  if (S.remain <= 0.0) { S.dt = 0.0; return; }
  let c = bitcast<f32>(atomicExchange(&S.speed, 0u));
  var dt = min(0.5 * P.dx / max(c, 0.02), 10.0);
  if (dt >= S.remain * 0.9999) { dt = S.remain; S.remain = 0.0; S.elapsed = P.span; }
  else { S.remain -= dt; S.elapsed = P.span - S.remain; }
  S.dt = dt; S.steps += 1u;
}`;

// cell = (bed above the zone minimum, Manning n, retention S in m, kind): kind 1 inside, 0 outside, -1-k ring cell k
const MOMENTUM = HEAD + /* wgsl */`
@group(0) @binding(1) var<storage, read_write> S: State;
@group(0) @binding(2) var<storage, read> cell: array<vec4f>;
@group(0) @binding(3) var<storage, read> h: array<f32>;
@group(0) @binding(4) var<storage, read> q0: array<vec4f>;
@group(0) @binding(5) var<storage, read_write> q1: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> through: array<f32>; // slowly varying flow through each edge face
var<workgroup> top: atomic<u32>;
// east face (flux, velocity) then south face
fn at(c: i32, r: i32) -> vec4f {
  if (c < 0 || r < 0 || c >= i32(P.nx) || r >= i32(P.ny)) { return vec4f(0.0); }
  return q0[u32(r) * P.nx + u32(c)];
}
// Open edge of SFINCS (weakly reflective, 60 s filter): e is the ring cell, i its one inner neighbour, dir +1 when water entering is positive
fn open(e: u32, i: u32, dir: f32, dt: f32) -> vec2f {
  let E = cell[e]; let I = cell[i]; let j = u32(-E.w - 0.5);
  let sill = 0.5 * (E.x + I.x); let ze = (E.x - sill) + h[e]; let zi = (I.x - sill) + h[i];
  let hu = max(0.5 * (ze + zi), HU);
  if (hu < HU + 1e-6) { through[j] = 0.0; return vec2f(0.0); }
  var q = sqrt(G * hu) * (ze - zi) + through[j]; // positive into the zone
  if (h[i] <= HU) { q = max(q, 0.0); }
  if (h[e] < HU) { q = min(q, 0.0); }
  let f = min(dt / 60.0, 1.0);
  through[j] = f * q + (1.0 - min(dt / 3600.0, 1.0)) * (1.0 - f) * through[j];
  return dir * vec2f(q, clamp(q / hu, -4.0, 4.0));
}
fn face(a: u32, b: u32, o: vec2f, d: vec2f, u: vec2f, ld: f32, lu: f32, nm: vec2f, nmu: vec2f, ndm: vec2f, ndmu: vec2f, dt: f32) -> vec2f {
  let A = cell[a]; let B = cell[b];
  if (A.w == 0.0 || B.w == 0.0 || (A.w < 0.0 && B.w < 0.0)) { return vec2f(0.0); }
  if (A.w < 0.0) { return open(a, b, 1.0, dt); }
  if (B.w < 0.0) { return open(b, a, -1.0, dt); }
  let sill = max(A.x, B.x);
  let za = (A.x - sill) + h[a]; let zb = (B.x - sill) + h[b];
  let over = max(za, zb);
  if (over <= HU) { return vec2f(0.0); }
  let hu = max(over - HU, HU);
  let i = 1.0 / P.dx;
  let slope = (zb - za) * i;
  var force = -G * hu * slope;
  var along = 0.0; var cross = 0.0;
  let qd = 0.5 * (d.x + o.x); let qu = 0.5 * (o.x + u.x);
  let ud = 0.5 * (d.y + o.y); let uu = 0.5 * (o.y + u.y);
  if (qd > 1e-6) { along = (qd * (o.y - d.y) + ud * (o.x - d.x)) * i; }
  if (qu < -1e-6) { along += (qu * (u.y - o.y) + uu * (u.x - o.x)) * i; }
  let cu = 0.5 * (nm.x + nmu.x); let cd = 0.5 * (ndm.x + ndmu.x);
  if (cd > 1e-6) { cross = cd * (o.y - ld) * i; }
  if (cu < -1e-6) { cross += cu * (lu - o.y) * i; }
  if (ud > 1e-6) { cross += ud * (nm.x - ndm.x) * i; }
  if (uu < -1e-6) { cross += uu * (nmu.x - ndmu.x) * i; }
  force += clamp(-(along + cross), -hu, hu);
  force += 0.01 * P.dx * hu * (u.y + d.y + lu + ld - 4.0 * o.y) * i * i;
  let n = 0.5 * (A.y + B.y); let gn2 = G * n * n;
  let h13 = pow(hu, 1.0 / 3.0);
  var qf = 0.0;
  if (o.x == 0.0 && o.y == 0.0) { qf = sqrt(abs(slope) / (max(gn2, 1e-5) / 10.0)) * hu * h13 * h13; }
  else { let vu = 0.25 * (nm.y + nmu.y + ndm.y + ndmu.y); qf = sqrt(o.x * o.x + hu * vu * hu * vu); }
  var q = (o.x + force * dt) / (1.0 + gn2 * dt * qf / (hu * hu * h13));
  if (h[a] < 0.0) { q = min(q, 0.0); }
  if (h[b] < 0.0) { q = max(q, 0.0); }
  q = clamp(q, -10.0 * hu, 10.0 * hu);
  atomicMax(&top, bitcast<u32>(max(sqrt(G * hu), abs(q / hu))));
  return vec2f(q, q / hu);
}
@compute @workgroup_size(16, 8) fn main(@builtin(global_invocation_id) g: vec3u, @builtin(local_invocation_index) l: u32) {
  let dt = S.dt;
  if (g.x < P.nx && g.y < P.ny) {
    let k = g.y * P.nx + g.x; let c = i32(g.x); let r = i32(g.y);
    if (dt == 0.0) { q1[k] = q0[k]; }
    else {
      let o = q0[k]; let e = at(c + 1, r); let s = at(c, r + 1); let w = at(c - 1, r); let n = at(c, r - 1);
      let ne = at(c + 1, r - 1); let sw = at(c - 1, r + 1);
      var x = vec2f(0.0); var y = vec2f(0.0);
      if (g.x + 1u < P.nx) { x = face(k, k + 1u, o.xy, w.xy, e.xy, n.y, s.y, o.zw, e.zw, n.zw, ne.zw, dt); }
      if (g.y + 1u < P.ny) { y = face(k, k + P.nx, o.zw, n.zw, s.zw, w.w, e.w, o.xy, s.xy, w.xy, sw.xy, dt); }
      q1[k] = vec4f(x, y);
    }
  }
  workgroupBarrier();
  if (l == 0u && dt > 0.0) { atomicMax(&S.speed, atomicLoad(&top)); }
}`;

const CONTINUITY = HEAD + /* wgsl */`
struct Clock {remain: f32, dt: f32, elapsed: f32, steps: u32, speed: u32};
@group(0) @binding(1) var<storage, read> S: Clock;
@group(0) @binding(2) var<storage, read> cell: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> h: array<f32>;
@group(0) @binding(4) var<storage, read> q: array<vec4f>;
@group(0) @binding(5) var<storage, read> ring: array<vec2f>;
@group(0) @binding(6) var<storage, read_write> peak: array<f32>;
@group(0) @binding(7) var<storage, read_write> edge: array<f32>;
@compute @workgroup_size(16, 8) fn main(@builtin(global_invocation_id) g: vec3u) {
  let dt = S.dt;
  if (dt == 0.0 || g.x >= P.nx || g.y >= P.ny) { return; }
  let k = g.y * P.nx + g.x; let C = cell[k];
  if (C.w == 0.0) { return; }
  var gain = -(q[k].x + q[k].z);
  if (g.x > 0u) { gain += q[k - 1u].x; }
  if (g.y > 0u) { gain += q[k - P.nx].z; }
  gain *= dt / P.dx;
  if (C.w < 0.0) {
    let j = u32(-C.w - 0.5);
    edge[j] += gain;
    h[k] = mix(ring[j].x, ring[j].y, S.elapsed / P.span);
  } else {
    // Rain changes linearly from one five-minute value to the next, as SFINCS reads it
    let t = S.elapsed - 0.5 * dt; let bend = (P.next - P.rate) / P.span;
    let rate = P.rate + bend * t;
    let x = P.rain + P.rate * t + 0.5 * bend * t * t - 0.2 * C.z;
    if (rate > 0.0 && x > 0.0) { gain += rate * dt * x * (x + 2.0 * C.z) / ((x + C.z) * (x + C.z)); }
    h[k] += gain;
  }
  peak[k] = max(peak[k], h[k]);
}`;

// A link: cells a and b (-1 outside), coefficient, flow now, outside levels at both ends of the interval, volume moved.
// An inlet: a = -2, flows in za0 and za1.
const POINTS = HEAD + /* wgsl */`
struct Clock {remain: f32, dt: f32, elapsed: f32, steps: u32, speed: u32};
struct Link {a: i32, b: i32, coef: f32, now: f32, za0: f32, za1: f32, zb0: f32, zb1: f32, moved: f32, p0: f32, p1: f32, p2: f32, p3: f32, p4: f32, p5: f32, p6: f32};
@group(0) @binding(1) var<storage, read> S: Clock;
@group(0) @binding(2) var<storage, read> cell: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> h: array<f32>;
@group(0) @binding(4) var<storage, read_write> links: array<Link>;
@compute @workgroup_size(1) fn main() {
  let dt = S.dt;
  if (dt == 0.0) { return; }
  let f = (S.elapsed - 0.5 * dt) / P.span; let area = P.dx * P.dx;
  for (var i = 0u; i < P.points; i++) {
    let L = links[i];
    var q = mix(L.za0, L.za1, f);
    if (L.a != -2) {
      var za = q; var zb = mix(L.zb0, L.zb1, f);
      if (L.a >= 0) { za = cell[L.a].x + max(h[L.a], 0.0); }
      if (L.b >= 0) { zb = cell[L.b].x + max(h[L.b], 0.0); }
      let r = dt / (10.0 + dt);
      q = r * L.coef * sqrt(max(za - zb, 0.0)) + (1.0 - r) * L.now;
      if (L.a >= 0) { q = min(q, 0.5 * max(h[L.a], 0.0) * area / dt); }
      links[i].now = q;
      if (L.a >= 0 && cell[L.a].w > 0.0) { h[L.a] -= q * dt / area; }
    }
    if (L.b >= 0 && cell[L.b].w > 0.0) { h[L.b] += q * dt / area; }
    links[i].moved += q * dt;
  }
}`;

/** Runoff depth (m) after `p` metres of rain with retention `s` metres. */
export function runoff(p: number, s: number): number { const x = p - 0.2 * s; return x > 0 ? x * x / (x + s) : 0; }

const between = (values: ArrayLike<number>, at: number): number => {
  const i = Math.max(0, Math.min(values.length - 1, Math.floor(at))), j = Math.min(values.length - 1, i + 1);
  return values[i] + (values[j] - values[i]) * Math.max(0, Math.min(1, at - i));
};

export async function createEngine(): Promise<ZoneEngine> {
  const adapter = await navigator.gpu?.requestAdapter({powerPreference: "high-performance"}).catch(() => null);
  if (!adapter) throw new NoWebGpu("No WebGPU adapter");
  const device = await adapter.requestDevice().catch((e: unknown) => { throw new NoWebGpu(String(e)); });
  let lost = "", disposed = false;
  void device.lost.then(info => { if (!disposed) lost = info.message || "Graphics card lost"; });
  // Too little memory or an invalid call leaves the buffers empty: without this the draft would show a dry zone
  device.onuncapturederror = e => {
    if (disposed) return;
    console.error("WebGPU", e.error.message);
    lost = "The graphics card could not run this zone. / La carte graphique n’a pas pu calculer cette zone.";
  };
  const pipeline = (code: string) => device.createComputePipelineAsync({layout: "auto", compute: {module: device.createShaderModule({code}), entryPoint: "main"}});
  const [clock, momentum, continuity, points] = await Promise.all([CLOCK, MOMENTUM, CONTINUITY, POINTS].map(pipeline));
  const info = adapter.info;
  const name = info.description || [info.vendor, info.architecture].filter(Boolean).join(" ") || "GPU";

  async function run(data: ZoneData, forcing: StormData, design: Design, options: Parameters<ZoneEngine["run"]>[3]): Promise<ZoneRun> {
    const {zone, mask} = data, {nx, ny, cellM: dx} = zone, n = nx * ny, {storm} = forcing;
    const until = Math.min(options.untilMinute, storm.endMinute);
    if (!(until >= STEP_MIN) || until % STEP_MIN) throw new RangeError("Duration must be a multiple of 10 minutes");
    const begun = performance.now(), area = dx * dx;
    const ring = ringCells(zone, mask), order = new Map(ring.map((i, k) => [i, k]));
    let base = Infinity;
    for (let i = 0; i < n; i++) if (mask[i]) base = Math.min(base, design.ground[i]);

    const cells = new Float32Array(4 * n), water = new Float32Array(n), retention = new Float64Array(n);
    let deepest = 0.01;
    for (let i = 0; i < n; i++) {
      if (!mask[i]) continue;
      retention[i] = Math.max(0, (1000 / data.cn[i] - 10) * 0.0254);
      const k = order.get(i);
      cells.set([design.ground[i] - base, design.rough[i], retention[i], k === undefined ? 1 : -1 - k], 4 * i);
      const level = forcing.start[i];
      water[i] = Number.isNaN(level) ? 0 : Math.max(0, level - design.ground[i]);
      deepest = Math.max(deepest, water[i]);
    }
    // Water depth on the edge at any minute. A dry edge lets water leave freely.
    const edgeDepth = (minute: number, k: number) => {
      const times = storm.edgeMinutes;
      let j = 0; while (j < times.length - 2 && times[j + 1] <= minute) j++;
      const f = Math.max(0, Math.min(1, (minute - times[j]) / (times[j + 1] - times[j])));
      const depth = (e: Float32Array) => Number.isNaN(e[k]) ? 0 : Math.max(0, e[k] - design.ground[ring[k]]);
      return depth(forcing.edge[j]) * (1 - f) + depth(forcing.edge[Math.min(j + 1, times.length - 1)]) * f;
    };
    ring.forEach((i, k) => { water[i] = edgeDepth(0, k); });

    const made: GPUBuffer[] = [];
    const buffer = (size: number, usage: number, from?: ArrayBufferView<ArrayBuffer>) => {
      const b = device.createBuffer({size: Math.max(16, Math.ceil(size / 4) * 4), usage: usage | GPUBufferUsage.COPY_DST});
      made.push(b); if (from) device.queue.writeBuffer(b, 0, from);
      return b;
    };
    const {STORAGE, COPY_SRC, UNIFORM, MAP_READ} = GPUBufferUsage;
    const count = design.links.length + zone.inlets.length;
    const bParams = buffer(32, UNIFORM), bState = buffer(20, STORAGE | COPY_SRC), bCell = buffer(16 * n, STORAGE, cells);
    const bH = buffer(4 * n, STORAGE | COPY_SRC, water), bQ = [0, 1].map(() => buffer(16 * n, STORAGE | COPY_SRC));
    const bRing = buffer(8 * ring.length, STORAGE), bPeak = buffer(4 * n, STORAGE | COPY_SRC, water), bEdge = buffer(4 * ring.length, STORAGE | COPY_SRC), bThrough = buffer(4 * ring.length, STORAGE);
    const linkData = new ArrayBuffer(4 * POINT * Math.max(1, count)), linkF = new Float32Array(linkData), linkI = new Int32Array(linkData);
    const bLinks = buffer(linkData.byteLength, STORAGE | COPY_SRC);
    const readState = buffer(20, MAP_READ), frameBytes = 20 * n + 4 * ring.length + linkData.byteLength, readFrame = buffer(frameBytes, MAP_READ), readPeak = buffer(4 * n, MAP_READ);
    const group = (p: GPUComputePipeline, list: GPUBuffer[]) => device.createBindGroup({layout: p.getBindGroupLayout(0),
      entries: list.map((b, binding) => ({binding, resource: {buffer: b}}))});
    const gClock = group(clock, [bParams, bState]), gPoints = group(points, [bParams, bState, bCell, bH, bLinks]);
    const gMomentum = [0, 1].map(k => group(momentum, [bParams, bState, bCell, bH, bQ[k], bQ[1 - k], bThrough]));
    const gContinuity = [0, 1].map(k => group(continuity, [bParams, bState, bCell, bH, bQ[1 - k], bRing, bPeak, bEdge]));

    const inner = (i: number) => mask[i] > 0 && !order.has(i);
    const stored = (h: Float32Array) => { let v = 0; for (let i = 0; i < n; i++) if (inner(i)) v += h[i]; return v * area; };
    const initial = stored(water);
    const total: Balance = {rain: 0, infiltration: 0, inflow: 0, edges: 0, pipes: 0, storage: 0, residual: 0};
    const result: ZoneRun = {storm: forcing.id, design: options.designId, source: "browser", frames: [], peak: new Float32Array(n), balance: total, seconds: 0, done: false};
    const shown = (h: Float32Array) => Float32Array.from(h, (v, i) => mask[i] && v > DRY ? Math.max(0, v - design.burn[i]) : 0);
    function addFrame(minute: number, h: Float32Array, q?: Float32Array) {
      const level = new Float32Array(n).fill(NaN), u = new Float32Array(n), v = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        if (!mask[i] || !(h[i] > DRY)) continue;
        level[i] = design.ground[i] + h[i];
        if (!q) continue;
        // Mean of the two faces, east and north positive
        u[i] = (q[4 * i + 1] + (i % nx ? q[4 * i - 3] : 0)) / 2;
        v[i] = -(q[4 * i + 3] + (i >= nx ? q[4 * (i - nx) + 3] : 0)) / 2;
      }
      const frame: ZoneFrame = {minute, depth: shown(h), level, u, v};
      result.frames.push(frame);
    }
    const stop = () => {
      if (options.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (lost || disposed) throw new Error(lost || "Engine closed");
    };

    try {
      addFrame(0, water);
      options.onFrame?.(result);
      const seed = new ArrayBuffer(20);
      new Float32Array(seed)[4] = Math.sqrt(9.81 * deepest);
      device.queue.writeBuffer(bState, 0, seed);
      let fallen = 0, side = 0, batch = 40, dtSeen = 0.5;
      const levels = (series: number[] | undefined, minute: number) => series ? between(series, minute / 30) - base : 0;
      for (let minute = 0; minute < until; minute += 5) {
        stop();
        const rate = (storm.rainMmh[minute / 5] ?? 0) / 3.6e6, after = (storm.rainMmh[minute / 5 + 1] ?? 0) / 3.6e6;
        const params = new ArrayBuffer(32);
        new Uint32Array(params, 0, 3).set([nx, ny, count]);
        new Float32Array(params, 12).set([after, dx, CHUNK, fallen, rate]);
        device.queue.writeBuffer(bParams, 0, params);
        device.queue.writeBuffer(bState, 0, new Float32Array([CHUNK, 0, 0]));
        const sides = new Float32Array(2 * ring.length);
        ring.forEach((_, k) => { sides[2 * k] = edgeDepth(minute, k); sides[2 * k + 1] = edgeDepth(minute + 5, k); });
        device.queue.writeBuffer(bRing, 0, sides);
        design.links.forEach((l, i) => {
          const o = i * POINT, out = l.outside?.[forcing.id];
          linkI[o] = l.a; linkI[o + 1] = l.b; linkF[o + 2] = l.coef;
          linkF[o + 4] = linkF[o + 6] = levels(out, minute); linkF[o + 5] = linkF[o + 7] = levels(out, minute + 5);
        });
        zone.inlets.forEach((p, i) => {
          const o = (design.links.length + i) * POINT, flow = p.flow[forcing.id];
          linkI[o] = -2; linkI[o + 1] = p.cell;
          linkF[o + 4] = between(flow, minute / 5); linkF[o + 5] = between(flow, minute / 5 + 1);
          total.inflow += CHUNK * (linkF[o + 4] + linkF[o + 5]) / 2;
        });
        if (minute === 0) device.queue.writeBuffer(bLinks, 0, linkData);
        else for (let i = 0; i < count; i++) { // the flow now and the moved volume stay on the card
          if (minute % 30 === 0) device.queue.writeBuffer(bLinks, 4 * i * POINT, linkData, 4 * i * POINT, 12);
          device.queue.writeBuffer(bLinks, 4 * (i * POINT + 4), linkData, 4 * (i * POINT + 4), 16);
        }
        if (rate > 0 || after > 0) {
          const next = fallen + (rate + after) / 2 * CHUNK;
          for (let i = 0; i < n; i++) if (inner(i)) {
            const net = runoff(next, retention[i]) - runoff(fallen, retention[i]);
            total.rain += (next - fallen) * area; total.infiltration += (next - fallen - net) * area;
          }
          fallen = next;
        }
        for (let remain = CHUNK; remain > 0;) {
          stop();
          const steps = Math.max(2, Math.min(batch, Math.ceil(remain / dtSeen) + 4));
          const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
          const [gx, gy] = [Math.ceil(nx / 16), Math.ceil(ny / 8)];
          for (let k = 0; k < steps; k++) {
            pass.setPipeline(clock); pass.setBindGroup(0, gClock); pass.dispatchWorkgroups(1);
            pass.setPipeline(momentum); pass.setBindGroup(0, gMomentum[side]); pass.dispatchWorkgroups(gx, gy);
            pass.setPipeline(continuity); pass.setBindGroup(0, gContinuity[side]); pass.dispatchWorkgroups(gx, gy);
            if (count) { pass.setPipeline(points); pass.setBindGroup(0, gPoints); pass.dispatchWorkgroups(1); }
            side = 1 - side;
          }
          pass.end();
          encoder.copyBufferToBuffer(bState, 0, readState, 0, 20);
          const sent = performance.now();
          device.queue.submit([encoder.finish()]);
          await readState.mapAsync(GPUMapMode.READ);
          const now = new Float32Array(readState.getMappedRange().slice(0)); readState.unmap();
          const speed = now[4], took = performance.now() - sent;
          remain = now[0];
          if (!Number.isFinite(speed) || !Number.isFinite(remain)) throw new Error("The calculation became unstable");
          dtSeen = Math.max(0.005, Math.min(10, 0.5 * dx / Math.max(speed, 0.02)));
          // Short batches keep the 3D view fluid
          batch = Math.round(Math.max(10, Math.min(600, batch * Math.min(2, Math.max(0.5, 28 / Math.max(1, took))))));
        }
        if ((minute + 5) % STEP_MIN) continue;
        const encoder = device.createCommandEncoder();
        encoder.copyBufferToBuffer(bH, 0, readFrame, 0, 4 * n);
        encoder.copyBufferToBuffer(bQ[side], 0, readFrame, 4 * n, 16 * n);
        encoder.copyBufferToBuffer(bEdge, 0, readFrame, 20 * n, Math.max(4, 4 * ring.length));
        encoder.copyBufferToBuffer(bLinks, 0, readFrame, 20 * n + 4 * ring.length, linkData.byteLength);
        encoder.copyBufferToBuffer(bPeak, 0, readPeak, 0, 4 * n);
        encoder.clearBuffer(bEdge);
        device.queue.submit([encoder.finish()]);
        for (let i = 0; i < count; i++) device.queue.writeBuffer(bLinks, 4 * (i * POINT + 8), new Float32Array(1));
        await Promise.all([readFrame.mapAsync(GPUMapMode.READ), readPeak.mapAsync(GPUMapMode.READ)]);
        stop(); // a card error reported by now stops the run before the frame is shown
        const bytes = readFrame.getMappedRange().slice(0); readFrame.unmap();
        const crest = new Float32Array(readPeak.getMappedRange().slice(0)); readPeak.unmap();
        const h = new Float32Array(bytes, 0, n), q = new Float32Array(bytes, 4 * n, 4 * n);
        const crossed = new Float32Array(bytes, 20 * n, ring.length), moved = new Float32Array(bytes, 20 * n + 4 * ring.length);
        for (let i = 0; i < n; i++) if (!Number.isFinite(h[i])) throw new Error("The calculation became unstable");
        for (const v of crossed) total.edges -= v * area;
        design.links.forEach((l, i) => {
          total.pipes += moved[i * POINT + 8] * ((l.b >= 0 && inner(l.b) ? 1 : 0) - (l.a >= 0 && inner(l.a) ? 1 : 0));
        });
        total.storage = stored(h) - initial;
        total.residual = total.storage - (total.rain - total.infiltration + total.inflow + total.edges + total.pipes);
        addFrame(minute + 5, h, q);
        result.peak = shown(crest);
        result.seconds = (performance.now() - begun) / 1000;
        result.done = minute + 5 >= until;
        options.onFrame?.(result);
      }
      return result;
    } finally {
      for (const b of made) b.destroy();
    }
  }
  let queue: Promise<unknown> = Promise.resolve();
  return {
    adapter: name,
    run: (...args) => { const next = queue.then(() => run(...args)); queue = next.catch(() => {}); return next; },
    dispose() { disposed = true; device.destroy(); },
  };
}
