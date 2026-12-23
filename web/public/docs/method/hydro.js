// The river-inflow calculation of the published runs, line for line (flood lab: sfincs_forcing.py,
// generate_hydrographs.py). tests/method.test.ts checks it against what S1, S2 and S3 were given.
export const DT_H = 1 / 12; // 5 min

export function rain(depthMm, stormH, hours, shape = "sigmoid") {
  const n = Math.round(hours / DT_H), cum = new Float64Array(n + 1);
  const s = u => 1 / (1 + Math.exp(-10 * (u - 0.35))), s0 = s(0), s1 = s(1);
  for (let i = 0; i <= n; i++) {
    const u = Math.min(1, i * DT_H / stormH);
    cum[i] = shape === "uniform" ? u : (s(u) - s0) / (s1 - s0);
  }
  return Float64Array.from({length: n}, (_, i) => (cum[i + 1] - cum[i]) * depthMm / DT_H); // mm/h
}

export const retention = cn => 25400 / cn - 254; // mm
export function runoff(pMm, cn) {
  const s = retention(cn), ia = 0.2 * s;
  return pMm > ia ? (pMm - ia) ** 2 / (pMm - ia + s) : 0;
}

export function kirpich(lengthM, slope) { return 0.0195 * lengthM ** 0.77 * slope ** -0.385 / 60; } // h
export function nrcsTc(lengthM, slope, cn) {
  const ft = lengthM * 3.28084, s = 1000 / cn - 10, y = Math.max(slope * 100, 0.5);
  return ft ** 0.8 * (s + 1) ** 0.7 / (1900 * y ** 0.5) / 0.6; // h
}
export function concentration(b, cn, method = "mid") {
  const k = b.tc_kirpich_h, n = nrcsTc(b.flowpath_m, b.slope, cn);
  return method === "kirpich" ? k : method === "nrcs" ? n : Math.sqrt(k * n);
}

export function unitHydrograph(areaKm2, tcH) {
  const tp = 0.6 * tcH + 0.5 * DT_H, qp = 0.208 * areaKm2 / tp, n = Math.ceil((5 * tp + DT_H) / DT_H - 1e-9);
  const q = Float64Array.from({length: n}, (_, i) => { const u = i * DT_H / tp; return qp * (u * Math.exp(1 - u)) ** 3.3; });
  const volume = q.reduce((a, b) => a + b, 0) * DT_H * 3600, target = areaKm2 * 1000;
  return {tp, qp, q: volume > 0 ? q.map(v => v * target / volume) : q};
}

const CENTRE = [762605, 9628218];
export const delay = (b, speedKmh) => speedKmh > 0 ? Math.hypot(b.x - CENTRE[0], b.y - CENTRE[1]) / 1000 / speedKmh : 0;

// Python rounds halves to even; the shift must land on the same step.
const even = x => { const r = Math.round(x); return Math.abs(x % 1) === 0.5 && r % 2 ? r - 1 : r; };

/** One basin: rain -> runoff -> flow at the edge of the model. */
export function inflow(b, storm, {method = "mid", speed = 20, cnOffset = 0} = {}) {
  const cn = Math.min(98, Math.max(30, b.cn + cnOffset)), n = Math.round(storm.hours / DT_H);
  const wait = delay(b, speed), shift = even(wait / DT_H), base = rain(storm.rain_mm, storm.storm_hours, storm.hours, storm.shape);
  const tc = concentration(b, cn, method), uh = unitHydrograph(b.area_km2, Math.max(tc, DT_H)), q = new Float64Array(n);
  let p = 0, before = 0;
  for (let i = shift; i < n; i++) {
    p += base[i - shift] * DT_H;
    const r = runoff(p, cn), inc = r - before;
    before = r;
    if (inc) for (let k = 0; k < uh.q.length && i + k < n; k++) q[i + k] += inc * uh.q[k];
  }
  let peak = 0, at = 0, sum = 0;
  q.forEach((v, i) => { sum += v; if (v > peak) { peak = v; at = i; } });
  return {q, cn, tc, wait, tp: uh.tp, qp: uh.qp, s: retention(cn), ia: 0.2 * retention(cn), runoff: before, peak, peakAt: at * DT_H, volume: sum * DT_H * 3600};
}

// ---- one cell face: the update SFINCS makes at each step (page 4) -------------------------------------------------
export const G = 9.81;
export const timeStep = (h, u, dx, alpha) => alpha * dx / Math.max(Math.sqrt(G * h), Math.abs(u));
/** Unit flow at one face under a steady water-surface slope, no advection or viscosity: q -> Manning's normal flow. */
export function face({h, slope, n, dx = 20, alpha = 0.5, seconds = 900}) {
  const t = [0], q = [0], cap = alpha * dx / Math.sqrt(G * 0.1);
  while (t.at(-1) < seconds && t.length < 5000) {
    const was = q.at(-1), dt = Math.min(cap, timeStep(h, was / h, dx, alpha));
    q.push((was + G * h * slope * dt) / (1 + G * n * n * dt * Math.abs(was) / h ** (7 / 3)));
    t.push(t.at(-1) + dt);
  }
  return {t, q, dt: Math.min(cap, timeStep(h, 0, dx, alpha)), dtLast: t.at(-1) - t.at(-2), manning: h ** (5 / 3) * Math.sqrt(slope) / n};
}

// ---- one sub-grid cell: pixels -> stored volume --------------------------------------------------------------------
export function cell(ground, level, pixel = 5) {
  const z = ground.flat(), wet = z.filter(v => v < level);
  const volume = wet.reduce((a, v) => a + (level - v) * pixel * pixel, 0), area = z.length * pixel * pixel;
  const mean = z.reduce((a, v) => a + v, 0) / z.length;
  return {volume, wetShare: wet.length / z.length, meanDepth: volume / area, flatVolume: Math.max(0, level - mean) * area, deepest: Math.max(0, level - Math.min(...z))};
}

export function scores({hits: h, misses: m, false_alarms: f}) { return {csi: h / (h + m + f), hit: h / (h + m), far: f / (h + f)}; }
