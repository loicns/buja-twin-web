/** Plane geometry and coordinates of the design studio. Points are [east, north] in EPSG:32735, metres. */
import type { EditKind } from "./contract";

export type Point = [number, number];
export const LINES: EditKind[] = ["wall", "road", "drain"];
export const RINGS: EditKind[] = ["pond", "building"];

// ---- UTM zone 35 south <-> WGS84, Krüger series to n^4 (well under a millimetre in the zone) -------------------
const A = 6378137, F = 1 / 298.257223563, K0 = 0.9996, E0 = 500000, N0 = 10000000, LON0 = 27 * Math.PI / 180;
const n = F / (2 - F), n2 = n * n, n3 = n2 * n, n4 = n3 * n;
const RADIUS = A / (1 + n) * (1 + n2 / 4 + n4 / 64);
const ALPHA = [n / 2 - 2 * n2 / 3 + 5 * n3 / 16 + 41 * n4 / 180, 13 * n2 / 48 - 3 * n3 / 5 + 557 * n4 / 1440,
  61 * n3 / 240 - 103 * n4 / 140, 49561 * n4 / 161280];
const BETA = [n / 2 - 2 * n2 / 3 + 37 * n3 / 96 - n4 / 360, n2 / 48 + n3 / 15 - 437 * n4 / 1440,
  17 * n3 / 480 - 37 * n4 / 840, 4397 * n4 / 161280];
const ECC = Math.sqrt(F * (2 - F));

/** EPSG:32735 to EPSG:4326, as [longitude, latitude] in degrees. */
export function toLonLat([east, north]: Point): Point {
  const xi = (north - N0) / (K0 * RADIUS), eta = (east - E0) / (K0 * RADIUS);
  let a = xi, b = eta;
  BETA.forEach((c, i) => {
    const k = 2 * (i + 1);
    a -= c * Math.sin(k * xi) * Math.cosh(k * eta);
    b -= c * Math.cos(k * xi) * Math.sinh(k * eta);
  });
  // Newton on the tangent of the latitude, from its conformal value.
  const conformal = Math.sin(a) / Math.hypot(Math.sinh(b), Math.cos(a));
  let tan = conformal;
  for (let i = 0; i < 6; i++) {
    const s = Math.hypot(1, tan), sigma = Math.sinh(ECC * Math.atanh(ECC * tan / s));
    const guess = tan * Math.hypot(1, sigma) - sigma * s;
    tan += (conformal - guess) / Math.hypot(1, guess) * (1 + (1 - ECC * ECC) * tan * tan) / ((1 - ECC * ECC) * s);
  }
  return [(LON0 + Math.atan2(Math.sinh(b), Math.cos(a))) * 180 / Math.PI, Math.atan(tan) * 180 / Math.PI];
}

export function fromLonLat([lon, lat]: Point): Point {
  const phi = lat * Math.PI / 180, dl = lon * Math.PI / 180 - LON0;
  const t = Math.sinh(Math.atanh(Math.sin(phi)) - ECC * Math.atanh(ECC * Math.sin(phi)));
  const xi = Math.atan2(t, Math.cos(dl)), eta = Math.atanh(Math.sin(dl) / Math.hypot(1, t));
  let a = xi, b = eta;
  ALPHA.forEach((c, i) => {
    const k = 2 * (i + 1);
    a += c * Math.sin(k * xi) * Math.cosh(k * eta);
    b += c * Math.cos(k * xi) * Math.sinh(k * eta);
  });
  return [E0 + K0 * RADIUS * b, N0 + K0 * RADIUS * a];
}

// ---- Measures --------------------------------------------------------------------------------------------------
export const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
export function lineLength(points: Point[], closed = false): number {
  let sum = 0;
  for (let i = 1; i < points.length; i++) sum += distance(points[i - 1], points[i]);
  return closed && points.length > 2 ? sum + distance(points[points.length - 1], points[0]) : sum;
}
/** Positive when counter-clockwise (east right, north up). Relative to the first point to keep the digits. */
export function signedArea(ring: Point[]): number {
  let twice = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length], [ox, oy] = ring[0];
    twice += (ax - ox) * (by - oy) - (bx - ox) * (ay - oy);
  }
  return twice / 2;
}
export const area = (ring: Point[]) => Math.abs(signedArea(ring));
export function centre(points: Point[]): Point {
  const sum = points.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]);
  return [sum[0] / points.length, sum[1] / points.length];
}
export function inside([x, y]: Point, ring: Point[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) hit = !hit;
  }
  return hit;
}
export function toSegment(p: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  const k = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0;
  return distance(p, [a[0] + k * dx, a[1] + k * dy]);
}
export function toLine(p: Point, points: Point[], closed = false): number {
  let best = points.length === 1 ? distance(p, points[0]) : Infinity;
  for (let i = 1; i < points.length; i++) best = Math.min(best, toSegment(p, points[i - 1], points[i]));
  return closed && points.length > 2 ? Math.min(best, toSegment(p, points[points.length - 1], points[0])) : best;
}
const cross = (a: Point, b: Point, c: Point) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
/** A ring whose sides cross has no usable inside. */
export function crossesItself(ring: Point[]): boolean {
  const count = ring.length;
  for (let i = 0; i < count; i++) for (let j = i + 2; j < count; j++) {
    if (i === 0 && j === count - 1) continue;
    const [a, b, c, d] = [ring[i], ring[(i + 1) % count], ring[j], ring[(j + 1) % count]];
    if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return true;
  }
  return false;
}

/** Points along a line every `step` metres at most, the corners kept. `at` is the distance from the start. */
export function densify(points: Point[], step: number, closed = false): Point[] {
  const all = closed ? [...points, points[0]] : points, out: Point[] = [all[0]];
  for (let i = 1; i < all.length; i++) {
    const parts = Math.max(1, Math.ceil(distance(all[i - 1], all[i]) / step));
    for (let k = 1; k <= parts; k++) out.push([
      all[i - 1][0] + (all[i][0] - all[i - 1][0]) * k / parts, all[i - 1][1] + (all[i][1] - all[i - 1][1]) * k / parts]);
  }
  return out;
}
/** Left and right edges of a strip, with corners joined (mitre limited to twice the half width). */
export function strip(points: Point[], half: number, closed = false): {left: Point[]; right: Point[]} {
  const left: Point[] = [], right: Point[] = [], last = points.length - 1;
  const unit = (a: Point, b: Point): Point => { const d = distance(a, b) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
  points.forEach((p, i) => {
    const before = i > 0 ? unit(points[i - 1], p) : closed ? unit(points[last - 1], p) : unit(p, points[1]);
    const after = i < last ? unit(p, points[i + 1]) : closed ? unit(p, points[1]) : before;
    let nx = -(before[1] + after[1]), ny = before[0] + after[0];
    const size = Math.hypot(nx, ny);
    if (size < 1e-6) { nx = -before[1]; ny = before[0]; } else { nx /= size; ny /= size; }
    const reach = half * Math.min(2, 1 / Math.max(.1, -before[1] * nx + before[0] * ny));
    left.push([p[0] + nx * reach, p[1] + ny * reach]);
    right.push([p[0] - nx * reach, p[1] - ny * reach]);
  });
  return {left, right};
}

// ---- Drawing aids ----------------------------------------------------------------------------------------------
/** Shift: turn the new side to the nearest right angle of the previous one (of the grid for the first side). */
export function rightAngle(previous: Point | undefined, from: Point, to: Point): Point {
  const base = previous ? Math.atan2(from[1] - previous[1], from[0] - previous[0]) : 0;
  const turn = Math.round((Math.atan2(to[1] - from[1], to[0] - from[0]) - base) / (Math.PI / 2)) * Math.PI / 2 + base;
  const length = Math.max(0, (to[0] - from[0]) * Math.cos(turn) + (to[1] - from[1]) * Math.sin(turn));
  return [from[0] + length * Math.cos(turn), from[1] + length * Math.sin(turn)];
}
export function nearest(p: Point, candidates: Point[], reach: number): Point | undefined {
  let best: Point | undefined, limit = reach;
  for (const c of candidates) {
    const d = distance(p, c);
    if (d <= limit) { limit = d; best = c; }
  }
  return best;
}

// ---- Cells -----------------------------------------------------------------------------------------------------
export interface Frame {west: number; north: number; nx: number; ny: number; cellM: number}
export const cellAt = (g: Frame, [east, north]: Point): number => {
  const c = Math.floor((east - g.west) / g.cellM), r = Math.floor((g.north - north) / g.cellM);
  return c < 0 || r < 0 || c >= g.nx || r >= g.ny ? -1 : r * g.nx + c;
};
export const cellCentre = (g: Frame, cell: number): Point =>
  [g.west + (cell % g.nx + .5) * g.cellM, g.north - (Math.floor(cell / g.nx) + .5) * g.cellM];
export const within = (g: Frame, [east, north]: Point) =>
  east >= g.west && north <= g.north && east <= g.west + g.nx * g.cellM && north >= g.north - g.ny * g.cellM;
/** Cells whose centre lies in the ring, and those under its corners so that a small house always has one. */
export function footprint(g: Frame, ring: Point[]): number[] {
  const cells = new Set<number>();
  let w = Infinity, e = -Infinity, s = Infinity, top = -Infinity;
  for (const p of ring) {
    const cell = cellAt(g, p);
    if (cell >= 0) cells.add(cell);
    w = Math.min(w, p[0]); e = Math.max(e, p[0]); s = Math.min(s, p[1]); top = Math.max(top, p[1]);
  }
  const c0 = Math.max(0, Math.floor((w - g.west) / g.cellM)), c1 = Math.min(g.nx - 1, Math.floor((e - g.west) / g.cellM));
  const r0 = Math.max(0, Math.floor((g.north - top) / g.cellM)), r1 = Math.min(g.ny - 1, Math.floor((g.north - s) / g.cellM));
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
    const cell = r * g.nx + c;
    if (!cells.has(cell) && inside(cellCentre(g, cell), ring)) cells.add(cell);
  }
  return [...cells];
}
