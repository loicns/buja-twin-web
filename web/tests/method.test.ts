import assert from "node:assert/strict";
import {existsSync, readFileSync} from "node:fs";
import test from "node:test";
import {fileURLToPath} from "node:url";
import {dirname, join} from "node:path";
// @ts-expect-error plain JavaScript, served as it is on the method pages
import {cell, face, inflow, kirpich, scores} from "../public/docs/method/hydro.js";

const docs = fileURLToPath(new URL("../public/docs/", import.meta.url));
const data = (name: string) => JSON.parse(readFileSync(join(docs, "method/data", name), "utf8"));

test("the runoff calculator gives every inflow of S1, S2 and S3 its peak and volume in the run", () => {
  const {basins, runs} = data("hydrology.json");
  assert.equal(basins.length, 35);
  for (const [name, run] of Object.entries<any>(runs)) for (const basin of basins) {
    const out = inflow(basin, run), where = `${name} inflow ${basin.id}`;
    assert.ok(Math.abs(out.peak - run.peaks_m3s[basin.id]) < 2e-3, `${where}: ${out.peak} against ${run.peaks_m3s[basin.id]}`);
    assert.ok(Math.abs(out.volume / run.volumes_m3[basin.id] - 1) < 1e-4, `${where}: volume`);
    assert.ok(Math.abs(out.runoff - run.runoff_mm[basin.id]) < 0.051, `${where}: runoff`);
  }
});

test("Kirpich's equation gives the stored times of concentration", () => {
  // the lab stored the slope rounded to four decimals after using it, so test the interval it stands for
  for (const b of data("hydrology.json").basins) {
    const low = kirpich(b.flowpath_m, b.slope + 5e-5), high = kirpich(b.flowpath_m, b.slope - 5e-5);
    assert.ok(b.tc_kirpich_h > low - 0.006 && b.tc_kirpich_h < high + 0.006, `inflow ${b.id}`);
  }
});

test("the face update settles at Manning's normal flow", () => {
  for (const [h, slope, n] of [[1, 0.002, 0.035], [0.3, 0.01, 0.18], [2, 0.0005, 0.03]]) {
    const out = face({h, slope, n, seconds: 7200});
    assert.ok(Math.abs(out.q.at(-1)! / out.manning - 1) < 1e-3);
  }
});

test("the sub-grid pixels rebuild the volume table SFINCS read", () => {
  const c = data("subgrid-cell.json");
  c.table_levels_m.forEach((level: number, i: number) => {
    assert.ok(Math.abs(cell(c.ground_m, level).volume - c.table_volume_max_m3 * i / 9) < 0.5);
  });
});

test("the benchmark scores follow from the counts", () => {
  const row = data("evaluation.json").scores.find((r: any) => r.area === "hull" && !r.tolerance_m && r.twin_threshold_m === 0.15);
  const s = scores(row);
  assert.deepEqual([s.csi, s.hit, s.far].map(v => v.toFixed(4)), ["0.5663", "0.7716", "0.3196"]);
});

// ---- the generated pages --------------------------------------------------------------------------------------------
const slugs = ["", "terrain", "hydrology", "hydraulics", "scenarios", "evaluation", "twin", "reproducibility"];
const pages = ["", "en/"].flatMap(lang => slugs.map(slug => `${lang}method/${slug ? `${slug}/` : ""}index.html`));
const guides = ["", "map/", "planning/", "limits/", "model/", "architecture/", "data/", "partners/"];
const all = [...["", "en/"].flatMap(lang => guides.map(g => `${lang}${g}index.html`)), ...pages];
const html = (path: string) => readFileSync(join(docs, path), "utf8");
const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length;

test("every link, anchor, image and data file on the documentation pages exists", () => {
  for (const page of all) {
    const text = html(page);
    for (const [, target] of text.matchAll(/(?:href|src|data-src)="([^"]+)"/g)) {
      if (/^(https?:|mailto:|\/\?|\/favicon)/.test(target)) continue;
      const [path, anchor] = target.split("#");
      const file = path ? join(docs, path.replace(/^\/docs\//, ""), path.endsWith("/") ? "index.html" : "") : join(docs, page);
      assert.ok(existsSync(file), `${page}: ${target}`);
      if (anchor) assert.ok(readFileSync(file, "utf8").includes(`id="${anchor}"`), `${page}: ${target}`);
    }
  }
});

test("equations and figures are numbered once, in order, and the same in both languages", () => {
  const ids = (lang: string, kind: string) => slugs.flatMap(s => [...html(`${lang}method/${s ? `${s}/` : ""}index.html`).matchAll(new RegExp(`id="${kind}-(\\d+)"`, "g"))].map(m => +m[1]));
  for (const lang of ["", "en/"]) {
    assert.deepEqual(ids(lang, "eq"), Array.from({length: 27}, (_, i) => i + 1));
    assert.deepEqual(ids(lang, "fig").sort((a, b) => a - b), Array.from({length: 12}, (_, i) => i + 1));
  }
});

test("every image has a text alternative, or an empty one when it only repeats a base map", () => {
  for (const page of all) for (const [img] of html(page).matchAll(/<img[^>]*>/g)) {
    const alt = img.match(/ alt="([^"]*)"/)?.[1];
    assert.ok(alt !== undefined, `${page}: ${img}`);
    if (!alt) assert.match(img, /domain\.webp/, `${page}: ${img}`);
    else assert.ok(alt.length > 25, `${page}: ${alt}`);
  }
});

test("the pages need no inline script and leave no markup unfinished", () => {
  for (const page of all) {
    const text = html(page), visible = text.replace(/data-chart="[^"]*"/g, "").replace(/<pre[\s\S]*?<\/pre>/g, "").replace(/<[^>]+>/g, " ");
        assert.doesNotMatch(text, /<script(?![^>]*src=)|\son[a-z]+="/);
    assert.doesNotMatch(visible, /\*\*|\{(eq|fig|ref|page):|\\[a-z]+|\$|[\x00-\x01]|undefined|NaN/, page);
    for (const tag of ["div", "section", "figure", "math", "mrow", "table", "details", "p", "form", "dl", "ul", "ol", "li", "nav", "main"]) assert.equal(count(text, new RegExp(`<${tag}[ >]`, "g")), count(text, new RegExp(`</${tag}>`, "g")), `${page}: <${tag}>`);
  }
});

test("the pages keep to the public wording", () => {
  for (const page of all) {
    const text = html(page).replace(/(data-chart| d)="[^"]*"/g, "");
    assert.doesNotMatch(text, /\b(validated|validé|pilot|pilote|experimental|expérimental)\b/i, page);
    assert.doesNotMatch(text, /777(?!\sm\b|\d)/, page);
  }
});

test("every figure has a script, its runs and its files on record", () => {
  const figures = data("figures.json");
  assert.equal(figures.length, 12);
  for (const f of figures) {
    assert.ok(existsSync(join(docs, "../../..", f.script)), f.script);
    for (const file of f.files) assert.ok(existsSync(join(docs, "method", file)), file);
    for (const run of f.runs) assert.match(run, /^ow_/);
  }
});

test("no page weighs more than 700 kB with its scripts, styles and pictures", () => {
  for (const page of all) {
    const files = new Set([page, ...[...html(page).matchAll(/(?:src|href)="\/docs\/([^"#]+\.(?:js|css|webp))"/g)].map(m => m[1]), "method/chart.js", "method/hydro.js", "method/fonts/stix-two-math.woff2"]);
    const kb = [...files].reduce((sum, f) => sum + readFileSync(join(docs, f)).length, 0) / 1000;
    assert.ok(kb < 700, `${page}: ${kb.toFixed(0)} kB`);
  }
});
