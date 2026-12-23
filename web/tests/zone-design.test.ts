import assert from "node:assert/strict";
import test from "node:test";
import type { Edit, Zone, ZoneData } from "../src/zone/contract.ts";
import { buildDesign, designId } from "../src/zone/design.ts";
import { checkZone, ringCells } from "../src/zone/load.ts";
import { jobRequest, runFromLevels } from "../src/zone/runner.ts";
import { runoff } from "../src/zone/engine.ts";

const N = 40;
const flat = <T>(v: T) => ({s1: v, s2: v, s3: v});
function area(height: (c: number, r: number) => number = () => 100): ZoneData {
  const n = N * N, storm = {run: "x", endMinute: 60, rainMmh: [10], edgeMinutes: [0, 30, 60]};
  const zone: Zone = {version: 1, id: "t", name: {fr: "", en: ""}, west: 1000, north: 2000, sizeM: 200, release: "", crs: 32735, datum: "EGM2008",
    nx: N, ny: N, cellM: 5, storms: flat(storm), inlets: [], links: [], files: {}, credit: ""};
  return {zone, ground: Float32Array.from({length: n}, (_, i) => height(i % N, Math.floor(i / N))), burn: new Float32Array(n),
    rough: new Float32Array(n).fill(0.05), cn: new Float32Array(n).fill(80), mask: new Uint8Array(n).fill(3)};
}
const edit = (e: Partial<Edit> & Pick<Edit, "kind" | "points">): Edit => ({id: "e", name: "", width: 0, size: 1, ...e});
const changed = (a: Float32Array, b: Float32Array) => [...a.keys()].filter(i => a[i] !== b[i]);

test("no edit leaves every grid as it was, and never touches the zone's own arrays", () => {
  const data = area(), before = data.ground.slice(), d = buildDesign(data, []);
  assert.deepEqual(d.ground, before);
  buildDesign(data, [edit({kind: "wall", points: [[1050, 1900], [1150, 1900]]})]);
  assert.deepEqual(data.ground, before);
  assert.equal(designId([]), "");
});

test("water cannot slip through a wall at any angle", () => {
  for (let k = 0; k < 24; k++) {
    const a = Math.PI * k / 24, data = area(), dx = Math.cos(a) * 400, dy = Math.sin(a) * 400;
    const d = buildDesign(data, [edit({kind: "wall", size: 2, points: [[1101.3 - dx, 1899.2 - dy], [1101.3 + dx, 1899.2 + dy]]})]);
    const free = (i: number) => d.ground[i] < 101, seen = new Set<number>(), side = (i: number) => {
      const x = 1000 + (i % N + 0.5) * 5 - 1101.3, y = 2000 - (Math.floor(i / N) + 0.5) * 5 - 1899.2; return x * dy - y * dx; };
    // the outer ring is never changed: stay inside it
    const inner = (i: number) => i % N > 0 && i % N < N - 1 && i >= N && i < N * (N - 1);
    const start = [...data.ground.keys()].find(i => inner(i) && free(i) && side(i) > 6000)!, todo = [start];
    while (todo.length) { const i = todo.pop()!; if (seen.has(i) || !inner(i) || !free(i)) continue; seen.add(i); todo.push(i - 1, i + 1, i - N, i + N); }
    assert.ok([...seen].every(i => side(i) > -3000), "leak at angle " + k);
  }
});

test("a drain always runs downhill, joins side by side and keeps its section and full flow", () => {
  const data = area((c, r) => 100 - c * 0.02 + 0.3 * Math.sin(c + r));
  const d = buildDesign(data, [edit({kind: "drain", width: 1, size: 1, points: [[1020, 1950], [1180, 1880]]})]);
  const cells = changed(d.ground, data.ground), set = new Set(cells);
  assert.ok(cells.length > 30);
  for (const i of cells) assert.ok([i - 1, i + 1, i - N, i + N].filter(j => set.has(j)).length >= 1);
  const beds = cells.sort((a, b) => a % N - b % N || a - b).map(i => d.ground[i]);
  assert.ok(beds.every((z, k) => !k || z <= beds[k - 1] + 1e-4));
  const i = cells[0], depth = 0.2, full = 5 * depth ** (5 / 3) / d.rough[i];
  assert.ok(Math.abs(full - 1 * (1 / 3) ** (2 / 3) / 0.018) < 0.01); // 1 m x 1 m, n = 0.018
  assert.ok(Math.abs(data.ground[i] - (d.ground[i] + d.burn[i])) < 1e-3); // the bank is still the natural ground
});

test("pond, building, road and culvert do what their numbers say", () => {
  const data = area(c => 100 - c * 0.01);
  const box: [number, number][] = [[1050, 1950], [1100, 1950], [1100, 1900], [1050, 1900]];
  const pond = buildDesign(data, [edit({kind: "pond", size: 2, points: box})]), dug = changed(pond.ground, data.ground);
  assert.equal(dug.length, 100);
  assert.equal(new Set(dug.map(i => pond.ground[i].toFixed(3))).size, 1);
  assert.match(pond.notes[0].en, /5000 m³/);
  const house = buildDesign(data, [edit({kind: "building", size: 9, points: box})]);
  assert.ok(changed(house.ground, data.ground).every(i => house.ground[i] > 108.5));
  const road = buildDesign(data, [edit({kind: "road", width: 10, size: 1, points: [[1020, 1900], [1180, 1900]]})]);
  assert.ok(changed(road.ground, data.ground).every(i => Math.abs(road.ground[i] - data.ground[i] - 1) < 0.06));
  const pipe = buildDesign(data, [edit({kind: "culvert", width: 1, size: 1, points: [[1150, 1900], [1050, 1900]]})]).links;
  assert.equal(pipe.length, 1);
  assert.ok(data.ground[pipe[0].a] > data.ground[pipe[0].b]);
  assert.ok(Math.abs(pipe[0].coef - 2.658) < 0.01);
});

test("problems are said, not hidden", () => {
  const data = area(); data.burn[20 * N + 20] = 2; data.ground[20 * N + 20] = 98;
  const cut = buildDesign(data, [edit({kind: "wall", points: [[1050, 1897.5], [1150, 1897.5]]})]);
  assert.ok(cut.notes.some(n => n.level === "warning" && /drain or a river/.test(n.en)));
  assert.ok(buildDesign(data, [edit({kind: "pond", points: [[0, 0], [10, 0], [10, 10]]})]).notes.some(n => /no effect/.test(n.en)));
  assert.ok(buildDesign(data, [edit({kind: "drain", width: 2, points: [[1050, 1950], [1150, 1950]]})]).notes.some(n => /fills, then overflows/.test(n.en)));
});

test("the runner receives exactly the changed cells and its levels become depths above the bank", () => {
  const data = area(), d = buildDesign(data, [edit({kind: "pond", size: 1, points: [[1050, 1950], [1100, 1950], [1100, 1900], [1050, 1900]]})]);
  const job = jobRequest(data, {id: "s2"} as never, d, 60);
  assert.equal(job.cells.length, 100);
  assert.ok(job.groundMm.every(z => z === 99000));
  assert.equal(jobRequest(data, {id: "s2"} as never, buildDesign(data, []), 60).cells.length, 0);
  const levels = new Int32Array(2 * N * N), i = job.cells[0]; levels[N * N + i] = 100250;
  const run = runFromLevels(data, d, levels, {storm: "s2", design: "x", seconds: 1});
  assert.ok(Math.abs(run.peak[i] - 0.25) < 1e-3 && Number.isNaN(run.frames[1].level[0]));
});

test("losses follow the curve number, the ring is ordered and bad zones are refused", () => {
  assert.equal(runoff(0.01, 0.0635), 0);
  assert.ok(Math.abs(runoff(0.1, 0.0635) - 0.0505) < 0.0005);
  assert.ok(Math.abs(runoff(0.1, 0) - 0.1) < 1e-12);
  const {zone, mask} = area(), ring = ringCells(zone, mask);
  assert.equal(ring.length, 4 * N - 4);
  assert.ok(ring.every((i, k) => !k || i > ring[k - 1]));
  assert.throws(() => checkZone({...zone, crs: 4326 as never}, "t"));
  assert.throws(() => checkZone({...zone, links: [{a: -1, b: 5, coef: 1}]}, "t"));
});
