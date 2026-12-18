import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseLab, runOf, shownRun, validLab, type Lab, type Score } from "../src/lab-model.ts";

const bi = { fr: "Essai", en: "Experiment" };
const score = (buildings: number): Score => ({ buildings: 100, buildings_ge_0p1m: 40,
  buildings_ge_0p5m: buildings, buildings_ge_1p5m: 0, people_ge_0p5m: buildings * 10,
  wet_km2_ge_0p1m: 1, wet_km2_ge_0p5m: 0.5 });
function fixture(): Lab {
  const box: [number, number, number, number] = [29.3, -3.4, 29.4, -3.3];
  const variants = { x_base: { ...bi, kind: "baseline" as const, vs: null, assumption: false, change: bi },
    a_source: { ...bi, kind: "source" as const, vs: "x_base", assumption: false, change: bi },
    x_drains: { ...bi, kind: "intervention" as const, vs: "x_base", assumption: true, change: bi } };
  const runs = ["x_base", "a_source", "x_drains"].flatMap((variant) => ["r10", "r100"].map((storm) => ({
    id: `${variant}_${storm}`, variant, storm: storm as "r10" | "r100", kidx: 0,
    vs: variant === "x_base" ? null : `x_base_${storm}`, rain_mm: storm === "r10" ? 64.6 : 100.4,
    tiles: `pmtiles/lab_${variant}_${storm}.pmtiles`, value_tiles: `pmtiles/labv_${variant}_${storm}.pmtiles`,
    diff_tiles: variant === "x_base" ? null : `pmtiles/labdiff_${variant}_${storm}.pmtiles`,
    stats: { wet_km2_gt_0p1m: 1, wet_km2_gt_0p5m: 0.5, max_depth_m: 2 },
  })));
  runs.forEach((r, i) => { r.kidx = i; });
  const scores = Object.fromEntries(runs.map((r) => [r.id, { ...score(r.vs ? 18 : 20), ...(r.vs ? {
    vs: r.vs, buildings_better: 3, buildings_worse: 1, buildings_out_of_ge_0p5m: 3,
    buildings_into_ge_0p5m: 1, people_out_of_ge_0p5m: 30, people_into_ge_0p5m: 10,
  } : {}) }]));
  return { version: 1, box_4326: box, focus: [{ id: 5, key: "z5", name: "Buterere", bbox_4326: box }],
    storms: { r10: { rain_T_yr: 10, label: bi }, r100: { rain_T_yr: 100, label: bi } }, note: bi,
    buildings: { tiles: "pmtiles/lab_buildings.pmtiles", k_order: runs.map((r) => r.id) }, variants, runs,
    scorecards: { box: structuredClone(scores), z5: scores },
    diff_classes: [{ min: null, max: -0.5, colour: "#0f6e64" }, { min: -0.5, max: -0.1, colour: "#5fb3a4" },
      { min: 0.1, max: 0.5, colour: "#f2a65a" }, { min: 0.5, max: null, colour: "#d4500f" }] };
}

test("accepts a consistent release and defaults to an intervention", () => {
  const lab = fixture();
  assert.equal(parseLab(lab), lab);
  assert.deepEqual(validLab(lab, {}), { focus: "z5", x: "x_drains", storm: "r100", cmp: "diff" });
});
test("unknown link fields resolve to available values", () => {
  assert.deepEqual(validLab(fixture(), { focus: "z999", x: "__proto__", storm: "r0" as never, cmp: "invalid" as never }),
    { focus: "z5", x: "x_drains", storm: "r100", cmp: "diff" });
});
test("before uses the baseline of the same storm", () => {
  const lab = fixture(), state = validLab(lab, { storm: "r10", cmp: "before" });
  assert.equal(shownRun(lab, state)?.id, "x_base_r10");
  assert.equal(shownRun(lab, { ...state, cmp: "after" })?.id, "x_drains_r10");
});
test("baseline cannot be shown as a difference", () => {
  assert.equal(validLab(fixture(), { x: "x_base", cmp: "diff" }).cmp, "after");
});
test("missing difference tiles fall back to absolute depth", () => {
  const lab = fixture(); runOf(lab, "x_drains", "r100")!.diff_tiles = null;
  assert.ok(parseLab(lab));
  assert.equal(validLab(lab, { x: "x_drains", cmp: "diff" }).cmp, "after");
});
test("one-storm release works and a missing focus list falls back to the box", () => {
  const lab = fixture();
  lab.focus = [];
  lab.runs = lab.runs.filter((r) => r.storm === "r10");
  lab.runs.forEach((r, i) => { r.kidx = i; });
  lab.buildings.k_order = lab.runs.map((r) => r.id);
  assert.ok(parseLab(lab));
  assert.deepEqual(validLab(lab, { storm: "r100" }), { focus: "box", x: "x_drains", storm: "r10", cmp: "diff" });
});
for (const value of [null, [], {}, { runs: [] }, { runs: [null] }]) {
  test(`rejects incomplete input ${JSON.stringify(value)}`, () => assert.equal(parseLab(value), null));
}
const invalid: Record<string, (lab: Lab) => void> = {
  "missing baseline": (l) => { l.runs[4].vs = "missing"; },
  "cross-storm baseline": (l) => { l.runs[4].vs = "x_base_r100"; },
  "different rainfall": (l) => { l.runs[4].rain_mm = 65; },
  "duplicate run": (l) => { l.runs[4].id = l.runs[0].id; },
  "wrong building class index": (l) => { l.runs[4].kidx = 0; },
  "wrong building class order": (l) => { l.buildings.k_order.reverse(); },
  "missing score": (l) => { delete l.scorecards.z5.x_drains_r10; },
  "unknown population": (l) => { l.scorecards.z5.x_drains_r10.people_ge_0p5m = NaN; },
  "negative count": (l) => { l.scorecards.z5.x_drains_r10.buildings_worse = -1; },
  "inconsistent crossings": (l) => { l.scorecards.z5.x_drains_r10.buildings_out_of_ge_0p5m = 9; },
  "inverted thresholds": (l) => { l.scorecards.box.x_base_r10.buildings_ge_1p5m = 50; },
  "missing variant": (l) => { delete l.variants.x_drains; },
  "unsafe tile path": (l) => { l.runs[4].tiles = "../private.pmtiles"; },
  "remote tile path": (l) => { l.runs[4].tiles = "https://example.com/private.pmtiles"; },
  "inverted bounds": (l) => { l.box_4326.reverse(); },
  "wrong legend": (l) => { l.diff_classes[0].max = -1; },
};
for (const [name, mutate] of Object.entries(invalid)) {
  test(`rejects ${name}`, () => { const lab = fixture(); mutate(lab); assert.equal(parseLab(lab), null); });
}
test("local release passes the runtime contract", { skip: !process.env.LAB_JSON }, () => {
  assert.ok(parseLab(JSON.parse(readFileSync(process.env.LAB_JSON!, "utf8"))));
});
