/**
 * Experimental, conservative local-inertial surface routing in metres and seconds.
 * The full w744 numerical domain includes the western bank. Only approved land
 * is sampled for display. This reduced solver is distinct from native SFINCS.
 */
export interface Settings {
  rain: number; duration: number; start: number; lake: number; river: number;
  wet: boolean; blocked: boolean; refine?: number; rates?: number[];
}

export interface Frame {
  minute: number;
  depth: Float32Array;
  u?: Float32Array;
  v?: Float32Array;
  balance: number;
  rainMm: number;
  step: number;
  cellSize?: number;
  done?: boolean;
  resolution?: Uint8Array;
  warmApprox?: boolean;
  storage?: number;
  inflow?: number;
  lakeFlux?: number;
  infiltration?: number;
  recovered?: boolean;
  paused?: boolean;
  settings?: Settings;
  checkpointMinute?: number;
  checkpointUnavailable?: boolean;
}

export interface Inlet {
  id: number; cell: number; cn: number; area: number; kirpich: number;
  length: number; slope: number; shift: number; name: string; river: boolean;
}
export interface Domain {
  width: number;
  height: number;
  flags: Uint8Array;
  cn: Uint16Array;
  rough: Uint16Array;
  ground: Uint32Array;
  clear: Uint16Array;
  blocked: Uint16Array;
  terrain: Uint16Array;
  cases: {lake: number; river: number; blocked: boolean; level: Uint32Array}[];
  inlets: Inlet[];
  drains: [number, number, number][];
}

export const INTERVALS = 432;
const PERIOD = 300;
const GRAVITY = 9.81;

function valid(value: number, min: number, max: number): boolean {
  return Number.isFinite(value) && value >= min && value <= max;
}

/** Intervals are half-open [start, start + 5) and intensities are in mm/hour. */
export function rainSchedule(s: Settings): number[] {
  if (!valid(s.rain, 0, 500) || !valid(s.start, 0, 2155) || !valid(s.duration, 5, 2160 - s.start)
      || s.duration % 5 !== 0 || s.start % 5 !== 0) {
    throw new RangeError("Rain requires 0–500 mm and five-minute intervals within 36 hours");
  }
  const result = new Array<number>(INTERVALS).fill(0);
  if (s.rates !== undefined) {
    if (!Array.isArray(s.rates) || !s.rates.length || s.rates.length > INTERVALS) throw new RangeError("Invalid interval count");
    let total = 0;
    for (let i = 0; i < s.rates.length; i++) {
      if (!valid(s.rates[i], 0, 6000)) throw new RangeError("Invalid rainfall intensity");
      total += s.rates[i] / 12;
      result[i] = s.rates[i];
    }
    if (total > 500 + 1e-9) throw new RangeError("Total rainfall exceeds 500 mm");
  } else {
    // Same normalized convective burst as sfincs_forcing.hyetograph.
    const sigmoid = (t: number) => 1 / (1 + Math.exp(-10 * (t - 0.35)));
    const scale = 12 * s.rain / (sigmoid(1) - sigmoid(0));
    const count = s.duration / 5;
    for (let i = 0; i < count; i++) {
      result[s.start / 5 + i] = scale * (sigmoid((i + 1) / count) - sigmoid(i / count));
    }
  }
  return result;
}

/** Lock earlier precipitation. A changed initial condition always requires a fresh warm state. */
export function editSettings(original: Settings, replacement: Settings, minute: number): Settings {
  if (!valid(minute, 0, 2160)) throw new RangeError("Invalid edit time");
  if ([original.lake !== replacement.lake, original.river !== replacement.river,
       original.wet !== replacement.wet, original.blocked !== replacement.blocked,
       original.refine !== replacement.refine].some(Boolean)) return replacement;
  const locked = Math.ceil(minute / 5);
  const rates = rainSchedule(original).slice(0, locked).concat(rainSchedule(replacement).slice(locked));
  const rain = rates.reduce((total, rate) => total + rate / 12, 0);
  if (rain > 500 + 1e-9) throw new RangeError("Combined rainfall exceeds 500 mm");
  return { ...replacement, rates, rain: Math.min(500, rain) };
}

function wetCN(cn: number): number {
  return 23 * cn / (10 + 0.13 * cn);
}

function excess(p: number, retention: number): number {
  const x = p - 0.2 * retention;
  return x > 0 ? x * x / (x + retention) : 0;
}

/**
 * The S2 central variant uses the geometric mean of Kirpich and SCS travel
 * times, a 20 km/h storm shift and a volume-normalized unit hydrograph.
 * Convolution of the complete edited schedule preserves prior, delayed runoff.
 */
export function hydrograph(site: Inlet, settings: Settings, rates: number[]): Float64Array {
  const result = new Float64Array(rates.length + 1);
  if (site.river) return result.fill(settings.river);
  const cn = settings.wet ? wetCN(site.cn) : site.cn;
  const scs = (site.length * 3.28084) ** 0.8 * (1000 / cn - 9) ** 0.7
    / (1900 * Math.sqrt(Math.max(site.slope * 100, 0.5))) / 0.6;
  const tc = Math.max(1 / 12, Math.sqrt(site.kirpich * scs));
  const tp = 0.6 * tc + 1 / 24;
  const kernel = new Float64Array(Math.ceil(5 * tp * 12 + 1));
  let unitVolume = 0;
  for (let k = 1; k < kernel.length; k++) {
    const ratio = k / (12 * tp);
    kernel[k] = (ratio * Math.exp(1 - ratio)) ** 3.3;
    unitVolume += kernel[k] * PERIOD;
  }
  const scale = site.area * 1000 / unitVolume;
  let p = 0, runoff = 0;
  for (let i = 0; i < rates.length; i++) {
    if (!rates[i]) continue;
    p += rates[i] / 12;
    const next = excess(p, 25400 / cn - 254);
    const incremental = (next - runoff) * scale;
    runoff = next;
    const at = i + site.shift;
    for (let k = 1; k < kernel.length && at + k < rates.length; k++) {
      result[at + k] += incremental * kernel[k];
    }
  }
  result[rates.length] = result[rates.length - 1];
  return result;
}

export interface ModelState {
  t: number; step: number; rainMm: number; inflow: number; lakeFlux: number;
  infiltration: number; initial: number; water: Float64Array; flux: Float64Array;
}

interface Mesh {
  owner: Int32Array;
  width: Uint8Array;
  bed: Float64Array;
  rough: Float64Array;
  retention: Float64Array;
  burn: Float64Array;
  fixed: Uint8Array;
  fixedIndices: number[];
  left: Int32Array;
  right: Int32Array;
  face: Int16Array;
  distance: Float64Array;
  manning: Float64Array;
  area: Float64Array;
  links: [number, number, number][];
  warmApprox: boolean;
  water: Float64Array;
}

/** Merge only complete active squares. A focused 20 m window has a 40 m transition ring. */
function mesh(domain: Domain, s: Settings): Mesh {
  const {width: w, height: h, flags, cn, ground, rough} = domain;
  const level = domain.cases.find(c => c.lake === s.lake && c.river === s.river && c.blocked === s.blocked)
    ?? domain.cases.find(c => c.lake === s.lake && c.river === s.river && !c.blocked);
  if (!level || typeof s.wet !== "boolean" || typeof s.blocked !== "boolean") throw new RangeError("Unsupported initial conditions");
  if (s.refine !== undefined && (!Number.isInteger(s.refine) || !(flags[s.refine] & 4))) throw new RangeError("Focus outside model");
  const burn = s.blocked ? domain.blocked : domain.clear;
  const fx = s.refine === undefined ? -100 : s.refine % w;
  const fy = s.refine === undefined ? -100 : Math.floor(s.refine / w);
  const size = w * h;
  const owner = new Int32Array(size).fill(-1);
  const fine = new Uint8Array(size);
  for (const p of domain.inlets) fine[p.cell] = 1;
  for (const [a, b] of domain.drains) fine[a] = fine[b] = 1;
  // Keep every initially wet, covered support at native resolution. Mixing a
  // steep shoreline with the open lake in a large cell creates a false front.
  // Maintain a transition band around every source and refined support.
  const transition = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    if (level.level[i] && flags[i] & 4) fine[i] = 1;
    const mixed = ((i + 1) % w !== 0 && (flags[i] & 3) !== (flags[i + 1] & 3))
      || (i + w < size && (flags[i] & 3) !== (flags[i + w] & 3));
    if (!fine[i] && !mixed) continue;
    const col = i % w;
    const row = Math.floor(i / w);
    for (let y = Math.max(0, row - 2); y <= Math.min(h - 1, row + 3); y++) {
      transition.fill(1, y * w + Math.max(0, col - 2), y * w + Math.min(w, col + 4));
    }
  }
  const widths: number[] = [];
  function partition(x: number, y: number, n: number): void {
    const first = y * w + x;
    const mask = flags[first] & 3;
    const range = Math.max(Math.abs(x - fx), Math.abs(y - fy));
    let divide = n === 4 ? range < 36 : n === 2 && range < 24;
    let lo = Infinity, hi = -Infinity;
    for (let j = y; j < y + n && !divide; j++) {
      for (let i = x; i < x + n; i++) {
        const k = j * w + i;
        if ((flags[k] & 3) !== mask || fine[k] || (n === 4 && (burn[k] > 50 || transition[k]))) divide = true;
        lo = Math.min(lo, ground[k]); hi = Math.max(hi, ground[k]);
      }
    }
    if (n === 4 && lo < 73000 && hi > 73000) divide = true;
    if (divide && n > 1) {
      const half = n / 2;
      partition(x, y, half); partition(x + half, y, half);
      partition(x, y + half, half); partition(x + half, y + half, half);
    } else if (mask) {
      const id = widths.length;
      widths.push(n * 20);
      for (let j = y; j < y + n; j++) owner.fill(id, j * w + x, j * w + x + n);
    }
  }
  for (let y = 0; y < h; y += 4) for (let x = 0; x < w; x += 4) partition(x, y, 4);

  const count = widths.length;
  const scalar = () => new Float64Array(count);
  const bed = scalar(), depression = scalar(), retention = scalar(), friction = scalar(), area = scalar(), water = scalar();
  const fixed = new Uint8Array(count);
  const fixedIndices: number[] = [];
  const left: number[] = [], right: number[] = [], face: number[] = [];
  for (let i = 0; i < size; i++) {
    const a = owner[i];
    if (a < 0) continue;
    const z = (ground[i] - burn[i]) / 1000;
    bed[a] += z;
    depression[a] += burn[i] / 1000;
    retention[a] += cn[i] / 100;
    friction[a] += rough[i] / 10000;
    const boundary = (flags[i] & 3) === 2;
    if (boundary) fixed[a] = 1;
    const stage = boundary ? s.lake - 700 : level.level[i] / 1000;
    water[a] += Math.max(0, stage - z);
    // One interface per common strip. Positive face width denotes east, negative south.
    const b = (i + 1) % w ? owner[i + 1] : -1;
    if (b >= 0 && a !== b && (i < w || owner[i - w] !== a || owner[i + 1 - w] !== b)) {
      left.push(a); right.push(b); face.push(Math.min(widths[a], widths[b]));
    }
    const c = owner[i + w];
    if (c >= 0 && a !== c && (i % w === 0 || owner[i - 1] !== a || owner[i + w - 1] !== c)) {
      left.push(a); right.push(c); face.push(-Math.min(widths[a], widths[c]));
    }
  }
  for (let i = 0; i < count; i++) {
    const pixels = widths[i] ** 2 / 400;
    bed[i] /= pixels; depression[i] /= pixels; water[i] /= pixels; friction[i] /= pixels;
    const avg = retention[i] / pixels;
    retention[i] = 25400 / (s.wet ? Math.min(98, wetCN(avg)) : avg) - 254;
    area[i] = widths[i] ** 2;
    if (fixed[i]) {
      fixedIndices.push(i);
      water[i] = Math.max(0, s.lake - 700 - bed[i]);
    }
  }
  const distance = new Float64Array(left.length), manning = new Float64Array(left.length);
  for (let i = 0; i < left.length; i++) {
    const a = left[i], b = right[i];
    distance[i] = 2 / (widths[a] + widths[b]);
    manning[i] = ((friction[a] + friction[b]) * 0.5) ** 2;
  }
  const links: [number, number, number][] = domain.drains.map(([a, b, q]) =>
    [owner[a], owner[b], q * (s.blocked ? 0.5 : 1)]);
  return {owner, width: Uint8Array.from(widths), bed, rough: friction, retention, burn: depression,
    fixed, fixedIndices, left: Int32Array.from(left), right: Int32Array.from(right),
    face: Int16Array.from(face), distance, manning, area, links, water, warmApprox: level.blocked !== s.blocked};
}

/** A run can be advanced on an independent clock and checkpointed between substeps. */
export class Solver {
  readonly domain: Domain;
  readonly grid: Mesh;
  readonly state: ModelState;
  settings: Settings;
  private rates: number[];
  private flows: Float64Array[];
  private readonly outgoing: Float64Array;
  private readonly netVolume: Float64Array;
  private readonly localRate: Float64Array;
  private readonly boundaryDepth: Float64Array;
  private readonly volumeFactor: Float64Array;
  private readonly totalArea: number;
  private previousIndex = -1;
  private rainBase = 0;
  private maximumStep = 1;

  constructor(domain: Domain, settings: Settings, saved?: ModelState) {
    this.domain = domain;
    this.settings = settings;
    this.rates = rainSchedule(settings);
    this.grid = mesh(domain, settings);
    const g = this.grid;
    this.flows = domain.inlets.map(p => hydrograph(p, settings, this.rates));
    this.totalArea = g.area.reduce((v, a, i) => v + (g.fixed[i] ? 0 : a), 0);
    this.outgoing = new Float64Array(g.water.length);
    this.netVolume = new Float64Array(g.water.length);
    this.localRate = new Float64Array(g.water.length);
    this.volumeFactor = new Float64Array(g.water.length);
    this.boundaryDepth = g.water.slice();
    this.state = saved ?? {t: 0, step: 0, rainMm: 0, inflow: 0, lakeFlux: 0, infiltration: 0,
      initial: 0, water: g.water, flux: new Float64Array(g.face.length)};
    if (!saved) {
      this.state.initial = this.storage();
    } else if (saved.water.length !== g.water.length || saved.flux.length !== g.face.length
      || !(saved.water instanceof Float64Array) || !(saved.flux instanceof Float64Array)
      || !saved.water.every(h => valid(h, 0, 1000)) || !saved.flux.every(Number.isFinite)
      || !valid(saved.t, 0, PERIOD * INTERVALS)
      || ![saved.step, saved.rainMm, saved.inflow, saved.lakeFlux, saved.infiltration, saved.initial].every(Number.isFinite)) {
      throw new Error("Incompatible or incomplete simulation checkpoint");
    }
    this.maximumStep = this.cfl();
  }

  edit(replacement: Settings, minute: number): Solver {
    const revision = editSettings(this.settings, replacement, minute);
    if (this.state.t > Math.ceil(minute / 5) * PERIOD || this.settings.lake !== revision.lake
        || this.settings.river !== revision.river || this.settings.blocked !== revision.blocked
        || this.settings.wet !== revision.wet || this.settings.refine !== revision.refine) {
      return new Solver(this.domain, revision);
    }
    this.settings = revision;
    this.rates = rainSchedule(revision);
    this.flows = this.domain.inlets.map(p => hydrograph(p, revision, this.rates));
    this.previousIndex = -1;
    return this;
  }

  private storage(): number {
    const { area, fixed } = this.grid;
    const { water } = this.state;
    let total = 0;
    for (let i = 0; i < water.length; i++) {
      if (!fixed[i]) total += area[i] * water[i];
    }
    return total;
  }

  private cfl(): number {
    let ratio = 0;
    const { water } = this.state;
    const { area } = this.grid;
    for (let i = 0; i < water.length; i++) ratio = Math.max(ratio, water[i] / area[i]);
    return Math.min(20, 0.48 / Math.sqrt(GRAVITY * ratio));
  }

  /** Difference cumulative SCS excess. Ground losses cannot remove water already in transit. */
  private prepareRain(index: number): void {
    let prior = 0;
    for (let i = 0; i < index; i++) prior += this.rates[i] / 12;
    this.rainBase = prior;
    this.previousIndex = index;
    const after = prior + this.rates[index] / 12;
    const { retention } = this.grid;
    if (!this.rates[index]) {
      this.localRate.fill(0);
      return;
    }
    for (let i = 0; i < retention.length; i++) {
      this.localRate[i] = (excess(after, retention[i]) - excess(prior, retention[i])) / (1000 * PERIOD);
    }
  }

  /**
   * Local-inertial face momentum with semi-implicit Manning friction and a
   * subcritical velocity limit. A single donor factor bounds ALL outgoing
   * transfers by available volume. Both faces see the same signed exchange.
   */
  advance(): void {
    const st = this.state;
    if (st.t >= PERIOD * INTERVALS) return;
    const index = Math.floor(st.t / PERIOD);
    if (index !== this.previousIndex) this.prepareRain(index);
    const stop = (index + 1) * PERIOD;
    const dt = Math.min(this.maximumStep, stop - st.t);
    if (dt <= 0 || !Number.isFinite(dt)) throw new Error("Invalid stability step");
    const gdt = GRAVITY * dt;
    const { bed, area, fixedIndices, left, right, distance, manning, face, links, owner } = this.grid;
    const { flux, water } = st;
    const { netVolume: net, outgoing: out, volumeFactor: factor } = this;
    const rain = this.rates[index] / 12 * dt / PERIOD;
    let excessVolume = 0;
    if (rain > 0) {
      for (let i = 0; i < water.length; i++) {
        const add = this.localRate[i] * dt;
        water[i] += add;
        excessVolume += add * area[i];
      }
      for (const i of fixedIndices) {
        excessVolume -= this.localRate[i] * dt * area[i];
        water[i] = this.boundaryDepth[i];
      }
      st.infiltration += rain / 1000 * this.totalArea - excessVolume;
    }
    const frac = (st.t - index * PERIOD + dt * 0.5) / PERIOD;
    for (let j = 0; j < this.flows.length; j++) {
      const flow = this.flows[j];
      const vol = dt * (flow[index] + frac * (flow[index + 1] - flow[index]));
      const id = owner[this.domain.inlets[j].cell];
      water[id] += vol / area[id];
      st.inflow += vol;
    }
    // The one-way collector network transfers internally and cannot drain dry donors.
    for (const [a, b, q] of links) {
      if (bed[a] + water[a] <= bed[b] + water[b]) continue;
      const vol = Math.min(q * dt, water[a] * area[a]);
      water[a] -= vol / area[a]; water[b] += vol / area[b];
    }
    net.fill(0); out.fill(0);
    for (let i = 0; i < left.length; i++) {
      const a = left[i], b = right[i];
      const ha = water[a], hb = water[b];
      if (ha < 0.0001 && hb < 0.0001) { flux[i] = 0; continue; }
      const za = bed[a], zb = bed[b];
      const hi = Math.max(za + ha, zb + hb) - Math.max(za, zb);
      if (hi < 0.0001) { flux[i] = 0; continue; }
      const head = (za + ha) - (zb + hb);
      const old = flux[i];
      const q = (old + gdt * hi * head * distance[i])
        / (1 + gdt * manning[i] * Math.abs(old) / (hi * hi * Math.cbrt(hi)));
      const cap = hi * Math.sqrt(GRAVITY * hi);
      const limited = Math.min(cap, Math.max(-cap, q));
      flux[i] = limited;
      out[limited > 0 ? a : b] += Math.abs(limited * face[i]);
    }
    for (let i = 0; i < water.length; i++) {
      factor[i] = out[i] * dt > water[i] * area[i] ? water[i] * area[i] / (out[i] * dt) : 1;
    }
    for (let i = 0; i < left.length; i++) {
      const q = flux[i];
      if (!q) continue;
      const a = left[i], b = right[i];
      flux[i] *= factor[q > 0 ? a : b];
      const v = flux[i] * Math.abs(face[i]) * dt;
      net[a] -= v;
      net[b] += v;
    }
    for (const i of fixedIndices) {
      st.lakeFlux -= net[i];
      net[i] = 0;
    }
    let ratio = 0;
    for (let i = 0; i < water.length; i++) {
      const h = water[i] + net[i] / area[i];
      if (!(h >= -1e-8 && h < 1000)) throw new Error("Water storage instability at cell " + i);
      water[i] = Math.max(h, 0);
      ratio = Math.max(ratio, water[i] / area[i]);
    }
    this.maximumStep = Math.min(20, 0.48 / Math.sqrt(GRAVITY * ratio));
    st.step = dt;
    st.t = Math.min(stop, st.t + dt);
    st.rainMm = this.rainBase + this.rates[index] / 12 * (st.t - index * PERIOD) / PERIOD;
  }

  /** Ground-equivalent storage depth after filling the mean channel depression. */
  frame(includeGrid = false): Frame {
    const { water, flux, t, step, rainMm, inflow, infiltration, lakeFlux, initial } = this.state;
    const { width, left, right, face, owner, burn, warmApprox } = this.grid;
    const depth = new Float32Array(owner.length).fill(NaN);
    const u = new Float32Array(owner.length).fill(NaN);
    const v = new Float32Array(owner.length).fill(NaN);
    const east = new Float64Array(width.length), north = new Float64Array(width.length);
    const resolution = includeGrid ? new Uint8Array(owner.length) : undefined;
    for (let i = 0; i < left.length; i++) {
      const vector = face[i] > 0 ? east : north;
      const q = flux[i] * face[i];
      vector[left[i]] += q; vector[right[i]] += q;
    }
    for (let i = 0; i < width.length; i++) {
      const scale = 0.5 / (width[i] * Math.max(water[i], 0.01));
      east[i] *= scale; north[i] *= scale;
    }
    const {terrain} = this.domain;
    const n = owner.length;
    for (let i = 0; i < n; i++) {
      if (!(this.domain.flags[i] & 4)) continue;
      const a = owner[i];
      // Redistribute the cell-equivalent overland volume across four
      // 10 m DEM samples. Invert V = sum(max(surface - z, 0)).
      // This returns depth above the lowest covered land sample, the same
      // ground support as the published player and facility offsets.
      const d = Math.max(0, water[a] - burn[a]) * 4000;
      const z2 = terrain[i], z3 = terrain[i + n], z4 = terrain[i + 2 * n];
      // Use the same storage inversion at initialization and later. Showing
      // the imported warm stage at t=0 made depths jump without any flux.
      const surface = Math.min(d, (d + z2) / 2, (d + z2 + z3) / 3, (d + z2 + z3 + z4) / 4);
      depth[i] = Math.max(0, surface - terrain[i + 3 * n]) / 1000;
      if (depth[i] >= 0.01 && t > 0) { u[i] = east[a]; v[i] = north[a]; }
      if (resolution) resolution[i] = width[a];
    }
    const storage = this.storage();
    const balance = storage - initial - rainMm * 0.001 * this.totalArea + infiltration - inflow - lakeFlux;
    if (Math.abs(balance) > 0.005 * Math.max(1, rainMm * 0.001 * this.totalArea + inflow + Math.abs(lakeFlux))) {
      throw new Error("Unresolved numerical water balance");
    }
    return {minute: t / 60, depth, u, v, balance, rainMm, step, cellSize: 80, done: t >= PERIOD * INTERVALS,
      resolution, warmApprox, storage, inflow, lakeFlux, infiltration, settings: includeGrid ? this.settings : undefined};
  }
}
