import assert from "node:assert/strict";
import test from "node:test";
import type { Edit, ZoneRun } from "../src/zone/contract.ts";
import { area, cellAt, cellCentre, crossesItself, densify, footprint, fromLonLat, inside, lineLength, nearest, rightAngle, strip, toLine, toLonLat, type Frame, type Point } from "../src/zone/ui-geo.ts";
import { blocking, faults, History, KINDS, nextName, quantities } from "../src/zone/ui-model.ts";
import { asciiGrid, csvCell, fileName, geoJson, LABEL_EN, LABEL_FR, projectFile, readProject, type Project } from "../src/zone/ui-project.ts";
import { agreement, balanceShare, between, depthAt, depthGrid, largestRise, median, moved, summary, touched } from "../src/zone/ui-stats.ts";
import { blank, packChange, packFrame } from "../src/zone/ui-water.ts";

const zone: Frame & {id: string} = {id: "test-zone", west: 760600, north: 9628400, nx: 400, ny: 400, cellM: 5};
const at = (x: number, y: number): Point => [zone.west + x, zone.north - y];
const wall: Edit = {id: "w1", kind: "wall", name: "Mur 1", points: [at(100, 100), at(200, 100)], width: 0, size: 1.5};
const pond: Edit = {id: "p1", kind: "pond", name: "Bassin 1", points: [at(300, 300), at(400, 300), at(400, 350), at(300, 350)], width: 0, size: 2};
const near = (a: number, b: number, limit: number) => assert.ok(Math.abs(a - b) <= limit, `${a} is not within ${limit} of ${b}`);

test("UTM 35S to WGS84 agrees with PROJ, and comes back", () => {
  // Reference values: PROJ, +proj=utm +zone=35 +south +ellps=WGS84
  for (const [p, lon, lat] of [[[762000, 9626000], 29.3579395155, -3.3807783568], [[744000, 9640000], 29.1957472894, -3.2545954228],
    [[772000, 9620000], 29.4480200427, -3.4347867679], [[500000, 10000000], 27, 0], [[760289.93, 9630483.31], 29.3424612723, -3.34028938]] as [Point, number, number][]) {
    const [x, y] = toLonLat(p);
    near(x, lon, 2e-9); near(y, lat, 2e-9);
    const [e, n] = fromLonLat([x, y]);
    near(e, p[0], 1e-4); near(n, p[1], 1e-4);
  }
});

test("lengths, areas and outlines", () => {
  assert.equal(lineLength(wall.points), 100);
  assert.equal(area(pond.points), 5000);
  assert.equal(area([...pond.points].reverse()), 5000);
  assert.ok(crossesItself([at(0, 0), at(10, 10), at(10, 0), at(0, 10)]));
  assert.ok(!crossesItself(pond.points));
  assert.ok(inside(at(350, 320), pond.points) && !inside(at(350, 360), pond.points));
  near(toLine(at(150, 90), wall.points), 10, 1e-9);
  const parts = densify(wall.points, 30);
  assert.equal(parts.length, 5);
  assert.deepEqual(parts[4], wall.points[1]);
  const {left, right} = strip([at(0, 0), at(100, 0), at(100, 100)], 2);
  near(Math.hypot(left[1][0] - right[1][0], left[1][1] - right[1][1]), 4 * Math.SQRT2, 1e-6);
});

test("snapping: right angles of the last side, then the nearest point in reach", () => {
  const [x, y] = rightAngle(at(0, 0), at(100, 0), at(103, 50));
  near(x, zone.west + 100, 1e-6); near(y, zone.north - 50, 1e-6);
  const back = rightAngle(undefined, at(0, 0), at(40, 5));
  near(back[1], zone.north, 1e-6);
  assert.deepEqual(nearest(at(1, 1), [at(5, 5), at(2, 2)], 3), at(2, 2));
  assert.equal(nearest(at(1, 1), [at(50, 5)], 3), undefined);
});

test("cells follow the north-first grid, and a small building always covers one", () => {
  assert.equal(cellAt(zone, at(2, 2)), 0);
  assert.equal(cellAt(zone, at(1999, 1999)), 159999);
  assert.equal(cellAt(zone, at(2000.1, 10)), -1);
  assert.deepEqual(cellCentre(zone, 401), at(7.5, 7.5));
  assert.equal(footprint(zone, [at(11, 11), at(12, 11), at(12, 12), at(11, 12)]).length, 1);
  assert.equal(new Set(footprint(zone, pond.points)).size, footprint(zone, pond.points).length);
});

test("faults separate what blocks from what only warns", () => {
  assert.deepEqual(faults(wall, zone), []);
  assert.deepEqual(faults({...wall, points: [at(10, 10), at(-40, 10)]}, zone), ["partly"]);
  assert.deepEqual(blocking(faults({...wall, points: [at(10, 10), at(-40, 10)]}, zone)), []);
  assert.deepEqual(faults({...wall, points: [at(-10, 10), at(-40, 10)]}, zone), ["outside"]);
  assert.deepEqual(faults({...wall, points: [at(1, 1)]}, zone), ["points"]);
  assert.deepEqual(faults({...wall, size: KINDS.wall.size.max + .1}, zone), ["size"]);
  assert.deepEqual(faults({...wall, size: NaN}, zone), ["size"]);
  assert.deepEqual(faults({...pond, points: [at(0, 0), at(50, 50), at(50, 0), at(0, 50)]}, zone), ["crossed"]);
});

test("quantities come from the drawing", () => {
  assert.deepEqual(quantities(wall), {length: 100, face: 150});
  assert.equal(quantities(pond).cut, 10000);
  assert.equal(quantities({...wall, kind: "road", width: 8, size: 1}).fill, 800);
  assert.equal(quantities({...wall, kind: "drain", width: 3, size: 1.5}).cut, 450);
});

test("undo and redo, with merged typing", () => {
  const h = new History();
  h.change([wall]);
  h.change([{...wall, size: 2}], "size");
  h.change([{...wall, size: 2.5}], "size");
  h.change([{...wall, size: 2.5}, pond]);
  assert.equal(h.edits.length, 2);
  assert.ok(h.undo()); assert.equal(h.edits[0].size, 2.5); assert.equal(h.edits.length, 1);
  assert.ok(h.undo()); assert.equal(h.edits[0].size, 1.5);
  assert.ok(h.redo()); assert.equal(h.edits[0].size, 2.5);
  h.change([]);
  assert.ok(!h.canRedo && !h.redo());
  assert.ok(h.undo()); assert.equal(h.edits[0].size, 2.5);
  h.undo(); h.undo(); h.undo();
  assert.equal(h.edits.length, 0);
  assert.ok(!h.canUndo);
  const mine = [wall];
  h.change(mine);
  mine[0] = pond;
  assert.equal(h.edits[0].id, "w1");
  assert.equal(nextName([wall], "Mur"), "Mur 2");
});

const project: Project = {id: "x", name: "Digue – étude", zone: "test-zone", edits: [wall, pond], storm: "s2", minutes: 180, created: "2026-12-22T10:00:00.000Z", updated: "2026-12-22T11:00:00.000Z"};
test("a project file comes back unchanged and carries the warning", () => {
  const file = JSON.parse(JSON.stringify(projectFile(project, "v1")));
  assert.ok(file.label.includes(LABEL_FR) && file.label.includes(LABEL_EN));
  const {id: _, ...rest} = project;
  assert.deepEqual(readProject(file, [zone]), rest);
});
test("a malformed project file is refused", () => {
  const good = () => JSON.parse(JSON.stringify(projectFile(project, "v1")));
  const bad: ((f: ReturnType<typeof good>) => void)[] = [
    f => f.version = 2, f => f.format = "other", f => f.crs = "EPSG:4326", f => f.extra = 1, f => f.project.zone = "elsewhere", f => f.project.name = "", f => f.project.name = "a\u0000b",
    f => f.project.storm = "s9", f => f.project.minutes = 200, f => f.project.created = "yesterday", f => f.project.edits = {}, f => f.project.edits[0].kind = "bridge",
    f => f.project.edits[0].size = 500, f => f.project.edits[0].size = "2", f => f.project.edits[0].points[0] = [1], f => f.project.edits[0].points[0][0] = null, f => f.project.edits[1].id = "w1",
    f => f.project.edits[0].id = "<b>", f => f.project.edits[0].points = [], f => f.project.edits[0].script = "x", f => f.project.edits = Array(201).fill(f.project.edits[0]),
  ];
  for (const [i, change] of bad.entries()) { const f = good(); change(f); assert.throws(() => readProject(f, [zone]), "case " + i); }
  for (const raw of [null, [], "x", 3]) assert.throws(() => readProject(raw, [zone]));
});

test("GeoJSON is WGS84, closed, counter-clockwise and labelled", () => {
  const g = JSON.parse(geoJson(project));
  assert.equal(g.features.length, 2);
  assert.equal(g.features[0].geometry.type, "LineString");
  const ring: Point[] = g.features[1].geometry.coordinates[0];
  assert.deepEqual(ring[0], ring[ring.length - 1]);
  let twice = 0;
  for (let i = 1; i < ring.length; i++) twice += (ring[i - 1][0] - ring[0][0]) * (ring[i][1] - ring[0][1]) - (ring[i][0] - ring[0][0]) * (ring[i - 1][1] - ring[0][1]);
  assert.ok(twice > 0);
  near(ring[0][0], 29.35, .05); near(ring[0][1], -3.36, .05);
  assert.ok(g.note.includes(LABEL_EN) && g.features[0].properties.note.includes(LABEL_FR));
  assert.equal(g.features[1].properties.cut_m3, 10000);
});
test("text exports: spreadsheet formulas are defused, grids keep their orientation", () => {
  assert.equal(csvCell("=1+1"), '"\'=1+1"');
  assert.equal(csvCell(-2), "-2");
  assert.equal(csvCell(NaN), "");
  const tiny: Frame = {west: 10, north: 30, nx: 2, ny: 2, cellM: 5}, text = asciiGrid(tiny, new Float32Array([1.23456, 0, NaN, 2]), new Uint8Array([3, 3, 3, 1]));
  assert.equal(text, "ncols 2\nnrows 2\nxllcorner 10\nyllcorner 20\ncellsize 5\nNODATA_value -9999\n1.235 0\n-9999 -9999\n");
  assert.throws(() => asciiGrid(tiny, new Float32Array(3), new Uint8Array(3)));
  assert.equal(fileName("buja", "Digue – étude/1"), "buja-digue-etude-1");
});

test("figures count shown land only", () => {
  const mask = new Uint8Array([3, 3, 3, 1]), a = new Float32Array([.05, .1, .6, 3]), b = new Float32Array([.3, 0, .6, 9]);
  const houses = {ids: new Uint32Array([7, 8]), offsets: new Uint32Array([0, 2, 3]), cells: new Uint32Array([0, 2, 3])};
  assert.deepEqual(summary(a, mask, houses), {wetHa: 2 * .0025, deepHa: .0025, buildings: 1, buildingsDeep: 1});
  const none = new Uint8Array(4), rise = largestRise(a, b, mask, none)!;
  assert.equal(rise.cell, 0); near(rise.rise, .25, 1e-6);
  assert.equal(largestRise(a, b, mask, new Uint8Array([1, 0, 0, 0])), null);
  assert.deepEqual(moved(a, b, mask, none), {upHa: .0025, downHa: .0025});
  const same = agreement(a, b, mask)!;
  near(same.shared, 1 / 3, 1e-9); near(same.median, 0, 1e-6);
  assert.equal(agreement(new Float32Array(4), new Float32Array(4), mask), null);
  assert.throws(() => agreement(a, new Float32Array(2), mask));
  assert.equal(median([3, 1, 2]), 2); assert.equal(median([1, 2]), 1.5); assert.ok(Number.isNaN(median([])));
  assert.deepEqual([...touched(new Float32Array([1, 1]), new Float32Array([1, 2]))], [0, 1]);
  near(balanceShare({rain: 90, infiltration: 0, inflow: 10, edges: -5, pipes: 0, storage: 0, residual: -1}), .01, 1e-12);
});

const frame = (minute: number, d: number[]) => ({minute, depth: new Float32Array(d), level: new Float32Array(d.map(x => x > 0 ? 100 + x : NaN)), u: new Float32Array(d.length), v: new Float32Array(d.length)});
test("times between stored frames are blended, never past the end", () => {
  const run = {frames: [frame(0, [0, 0]), frame(10, [1, .5])], peak: new Float32Array([1.2, .5])} as unknown as ZoneRun;
  assert.equal(depthAt(run, 0, 5), .5);
  assert.equal(depthAt(run, 0, 400), 1);
  assert.equal(between(run, 10)!.mix, 0);
  assert.equal(between({frames: []}, 0), null);
  assert.equal(depthGrid(run, 10), run.frames[1].depth);
  assert.equal(depthGrid(run, -1), run.peak);
});
test("the drawn surface stops at the first dry ring and never floats above lower ground", () => {
  const none = {ids: new Uint32Array(0), offsets: new Uint32Array(1), cells: new Uint32Array(0)};
  const out = blank(5, 0), level = new Float32Array([100.5, NaN, NaN, NaN, NaN]), ground = new Float32Array([100, 99, 99, 99, 99]);
  packFrame(out, {minute: 0, depth: new Float32Array([.5, 0, 0, 0, 0]), level}, ground, 5, none);
  assert.deepEqual([out.wet[0], out.wet[2], out.wet[4]], [1, .5, 0]);
  assert.equal(out.field[0], 100.5);
  assert.equal(out.field[4], 99);
  packChange(out, new Float32Array([1, 0, 0, 0, 0]), new Float32Array([.4, .2, NaN, 0, 0]), new Uint8Array([3, 3, 3, 3, 0]), none);
  near(out.field[1], -.6, 1e-6); near(out.field[5], .2, 1e-6); assert.equal(out.field[9], 0);
});
