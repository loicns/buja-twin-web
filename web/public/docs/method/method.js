// Interactive parts of the method pages. Every page reads completely without this file: it reveals the controls that
// carry `hidden`, redraws the charts at screen width and answers the pointer. Data are the JSON files offered for download.
import {chart, COLOURS, number, scaleOf} from "./chart.js";
import {cell, face, inflow, nrcsTc, rain, scores, DT_H} from "./hydro.js";

const lang = document.documentElement.lang, fr = lang === "fr";
const t = (a, b) => fr ? a : b, num = (v, d) => number(v, d, lang);
const $ = (q, el = document) => el.querySelector(q), $$ = (q, el = document) => [...el.querySelectorAll(q)];
const files = {};
const load = name => files[name] ??= fetch(`/docs/method/data/${name}`).then(r => { if (!r.ok) throw new Error(name); return r.json(); });
const store = (name, text, type = "text/csv") => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], {type}));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
document.documentElement.classList.add("js");

// ---- charts ----------------------------------------------------------------------------------------------------------
const PAD = 10; // side padding of .chart
function mount(el, spec) {
  const first = !el.spec;
  el.spec = spec;
  const draw = () => {
    const w = Math.max(260, el.clientWidth - 2 * PAD);
    el.width = w;
    el.outer = el.clientWidth;
    el.innerHTML = chart(el.spec, w, lang);
    el.append(el.tip);
  };
  if (first) {
    el.tip = document.createElement("div");
    el.tip.className = "tip";
    el.tip.hidden = true;
    new ResizeObserver(() => { if (Math.abs(el.clientWidth - (el.outer ?? 0)) > 1) draw(); }).observe(el);
    const move = px => {
      const s = el.spec, k = scaleOf(s, el.width, lang), lead = s.s[0];
      const i = Math.round((k.toX(px) - lead.x0) / lead.dx), x = lead.x0 + i * lead.dx;
      if (x < s.x[1] - 1e-9 || x > s.x[2] + 1e-9) return leave();
      el.at = x;
      const g = $(".hover", el);
      g.setAttribute("visibility", "visible");
      g.setAttribute("transform", `translate(${k.toPx(x)} 0)`);
      el.tip.replaceChildren(Object.assign(document.createElement("b"), {textContent: `${num(x, s.dx ?? 1)} ${s.xu ?? ""}`}));
      for (const line of s.s) {
        const v = line.v[Math.round((x - line.x0) / line.dx)];
        if (v == null) continue;
        const row = document.createElement("span"), key = document.createElement("i");
        key.style.background = line.c;
        row.append(key, `${num(v, s.d ?? 1)} ${s.yu ?? ""} · ${line.n}`);
        el.tip.append(row);
      }
      el.tip.hidden = false;
      const at = k.toPx(x), side = at > el.width / 2;
      el.tip.style.left = side ? "auto" : `${at + PAD + 10}px`;
      el.tip.style.right = side ? `${el.width - at + PAD + 10}px` : "auto";
    };
    const leave = () => { el.tip.hidden = true; $(".hover", el)?.setAttribute("visibility", "hidden"); };
    el.addEventListener("pointermove", e => move(e.clientX - el.getBoundingClientRect().left - PAD));
    el.addEventListener("pointerleave", leave);
    el.addEventListener("blur", leave);
    el.tabIndex = 0;
    el.addEventListener("keydown", e => {
      const step = {ArrowLeft: -1, ArrowRight: 1}[e.key], s = el.spec;
      if (!step) return;
      e.preventDefault();
      const k = scaleOf(s, el.width, lang);
      move(k.toPx(Math.min(s.x[2], Math.max(s.x[1], (el.at ?? s.x[1]) + step * s.s[0].dx))));
    });
  }
  draw();
}
for (const el of $$("[data-chart]")) mount(el, JSON.parse(el.dataset.chart));

// ---- shared pieces ---------------------------------------------------------------------------------------------------
for (const el of $$(".needs-js")) el.hidden = false;
for (const b of $$("[data-copy]")) b.addEventListener("click", async () => {
  const text = $(b.dataset.copy).textContent, was = b.textContent;
  try { await navigator.clipboard.writeText(text); b.textContent = t("Copié", "Copied"); } catch { getSelection().selectAllChildren($(b.dataset.copy)); }
  setTimeout(() => { b.textContent = was; }, 1500);
});
const out = (root, values) => { for (const [k, v] of Object.entries(values)) for (const el of $$(`[data-out="${k}"]`, root)) el.textContent = v; };
const each = (root, fn) => { root.addEventListener("input", fn); root.addEventListener("change", fn); fn(); };
/** A row of buttons where one is pressed. */
function choose(root, fn) {
  const all = $$("button[data-value]", root);
  const pick = b => { all.forEach(x => x.setAttribute("aria-pressed", String(x === b))); fn(b.dataset.value, b); };
  all.forEach(b => b.addEventListener("click", () => pick(b)));
  return v => pick(all.find(b => b.dataset.value === v));
}
/** Exact classes of a palette PNG, without colour guessing: the pixels are matched to the legend's own colours. */
async function classes(img, colours) {
  await img.decode();
  const c = Object.assign(document.createElement("canvas"), {width: img.naturalWidth, height: img.naturalHeight}), x = c.getContext("2d", {willReadFrequently: true});
  x.drawImage(img, 0, 0);
  const d = x.getImageData(0, 0, c.width, c.height).data, a = new Uint8Array(c.width * c.height);
  const near = (i, [r, g, b]) => Math.abs(d[i] - r) + Math.abs(d[i + 1] - g) + Math.abs(d[i + 2] - b) < 12;
  for (let i = 0; i < a.length; i++) if (d[i * 4 + 3] > 128) a[i] = colours.findIndex(k => near(i * 4, k)) + 1;
  return {a, w: c.width, h: c.height};
}

const tools = {
  // Fig. 2: which steps feed the one being read
  pipeline(root) {
    const steps = $$("[data-step]", root), mark = el => {
      const feeds = new Set((el?.dataset.from ?? "").split(" "));
      root.classList.toggle("tracing", Boolean(el));
      for (const s of steps) { s.classList.toggle("is-feed", feeds.has(s.dataset.step)); s.classList.toggle("is-here", s === el); }
    };
    for (const s of steps) {
      s.addEventListener("pointerenter", () => mark(s));
      s.addEventListener("focusin", () => mark(s));
      s.addEventListener("toggle", () => { if (s.open) { steps.forEach(o => { if (o !== s) o.open = false; }); mark(s); } });
    }
    root.addEventListener("pointerleave", () => mark(steps.find(s => s.open)));
  },

  // Fig. 3: swipe between the surfaces, and choose where to cut
  async terrain(root) {
    const {cuts} = await load("terrain-cuts.json"), frame = $(".swipe", root), range = $("input[type=range]", root), line = $(".cut", root), plot = $(".plot", root);
    each(range, () => frame.style.setProperty("--at", `${range.value}%`));
    const go = choose($(".pick", root), v => {
      const c = cuts[v], all = [...c.before_m, ...c.after_m], y0 = Math.floor(Math.min(...all) - 1), y1 = Math.ceil(Math.max(...all) + 1);
      line.style.top = `${c.at_pct}%`;
      mount(plot, {...plot.spec, y: [plot.spec.y[0], y0, y1], s: [{...plot.spec.s[0], v: c.before_m}, {...plot.spec.s[1], v: c.after_m}]});
      const drop = c.before_m.map((b, i) => b - c.after_m[i]);
      out(root, {max: num(Math.max(...drop), 1), mean: num(drop.reduce((a, b) => a + b) / drop.length, 2)});
    });
    go("1");
  },

  // Fig. 4: raise the water in one real cell
  async subgrid(root) {
    const c = await load("subgrid-cell.json"), z = c.ground_m.flat(), low = Math.min(...z), high = Math.max(...z), range = $("input[type=range]", root), plot = $(".plot", root);
    const px = $$(".px", root), n = 41, top = high + 0.8, levels = Array.from({length: n}, (_, i) => low + (top - low) * i / (n - 1));
    each(range, () => {
      const level = low + (top - low) * range.value / 100, r = cell(c.ground_m, level);
      px.forEach((el, i) => {
        const d = Math.max(0, level - z[i]);
        el.classList.toggle("wet", d > 0);
        el.classList.toggle("deep", d > 1);
        el.style.setProperty("--d", Math.min(1, d / 2.2));
        $("span", el).textContent = d > 0 ? num(d, 2) : "";
      });
      out(root, {level: num(level, 2), volume: num(r.volume, 0), wet: num(r.wetShare * 100, 0), mean: num(r.meanDepth, 2), flat: num(r.flatVolume, 0), deep: num(r.deepest, 2)});
      mount(plot, {...plot.spec, s: [{...plot.spec.s[0], x0: low, dx: (top - low) / (n - 1), v: levels.map(l => cell(c.ground_m, l).volume)}, {...plot.spec.s[1], x0: low, dx: (top - low) / (n - 1), v: levels.map(l => cell(c.ground_m, l).flatVolume)}],
        mark: [{x: level, y: r.volume, n: `${num(r.volume, 0)} m³`}]});
    });
  },

  // Page 3: the runoff calculator
  async runoff(root) {
    const {basins, runs} = await load("hydrology.json"), form = $("form", root), f = form.elements, flow = $(".flow", root), sky = $(".sky", root), pins = $$("[data-basin]");
    const label = b => `${b.id} · ${b.name === "unnamed" ? t("sans nom", "unnamed") : b.name} · ${num(b.area_km2, 1)} km²`;
    for (const b of [...basins].sort((a, c) => c.area_km2 - a.area_km2)) f.basin.add(new Option(label(b), b.id, b.id === 6, b.id === 6));
    let current;
    const update = e => {
      if (e?.target === f.storm && f.storm.value !== "own") f.rain.value = runs[f.storm.value].rain_mm;
      if (e?.target === f.rain) f.storm.value = "own";
      const known = f.storm.value !== "own", run = known ? runs[f.storm.value] : {...runs.s2, rain_mm: Math.min(400, Math.max(1, +f.rain.value || 1))};
      const b = basins.find(x => x.id === +f.basin.value), opt = {method: f.method.value, speed: +f.speed.value, cnOffset: +f.cn.value};
      const r = inflow(b, run, opt), as = known && opt.method === "mid" && opt.speed === 20 && !opt.cnOffset;
      out(form, {cnv: (opt.cnOffset > 0 ? "+" : "") + num(opt.cnOffset, 0), speedv: opt.speed ? `${num(opt.speed, 0)} km/h` : t("immobile", "not moving")});
      out(root, {cn: num(r.cn, 1), s: num(r.s, 1), ia: num(r.ia, 1), p: num(run.rain_mm, 1), q: num(r.runoff, 1), k: num(b.tc_kirpich_h, 2), n: num(nrcsTc(b.flowpath_m, b.slope, r.cn), 2),
        tc: num(r.tc, 2), wait: num(r.wait, 2), tp: num(r.tp, 2), peak: num(r.peak, 1), at: num(r.peakAt, 1), vol: num(r.volume / 1e6, 2), area: num(b.area_km2, 2), len: num(b.flowpath_m / 1000, 1), slope: num(b.slope * 100, 2)});
      const check = $(".check", root), want = as && run.peaks_m3s[b.id];
      check.className = `check ${as ? "same" : "other"}`;
      check.textContent = as ? t(`Identique au calcul publié ${run.run_id} : pointe ${num(want, 1)} m³/s, écart ${num(Math.abs(r.peak - want), 3)} m³/s.`, `Same as the published run ${run.run_id}: peak ${num(want, 1)} m³/s, difference ${num(Math.abs(r.peak - want), 3)} m³/s.`)
        : t("Réglages modifiés : ce résultat n’est dans aucun calcul publié.", "Changed settings: this result is in no published run.");
      const every = 3, thin = a => Array.from(a).filter((_, i) => i % every === 0), end = Math.min(run.hours, 24);
      const max = Math.max(r.peak, 1), step = 10 ** Math.floor(Math.log10(max)), y1 = Math.ceil(max * 1.12 / step * 2) / 2 * step;
      mount(flow, {...flow.spec, x: [flow.spec.x[0], 0, end], y: [flow.spec.y[0], 0, y1], s: [{...flow.spec.s[0], x0: 0, dx: DT_H * every, v: thin(r.q)}], mark: [{x: r.peakAt, y: r.peak, n: `${num(r.peak, 1)} m³/s`}]});
      const drops = thin(rain(run.rain_mm, run.storm_hours, run.hours, run.shape));
      mount(sky, {...sky.spec, x: [sky.spec.x[0], 0, end], y: [sky.spec.y[0], 0, Math.ceil(Math.max(...drops) / 10) * 10], s: [{...sky.spec.s[0], x0: 0, dx: DT_H * every, v: drops}]});
      pins.forEach(p => p.classList.toggle("on", +p.dataset.basin === b.id));
      current = {b, r, run, opt};
    };
    form.addEventListener("submit", e => e.preventDefault());
    each(form, update);
    pins.forEach(p => p.addEventListener("click", () => { f.basin.value = p.dataset.basin; update(); }));
    $(".save", root).addEventListener("click", () => {
      const {b, r, run, opt} = current;
      store(`inflow-${b.id}-${run.rain_mm}mm.csv`, [`# Buja Flood Twin, runoff calculator, modelled`, `# basin ${b.id} ${b.name}; rain ${run.rain_mm} mm in ${run.storm_hours} h; CN ${r.cn}; Tc ${opt.method} ${r.tc.toFixed(3)} h; storm speed ${opt.speed} km/h`,
        "hours_from_rain_onset,flow_m3s", ...Array.from(r.q, (q, i) => `${(i * DT_H).toFixed(4)},${q.toFixed(3)}`)].join("\n"));
    });
  },

  // Page 4: the update at one face, step by step
  face(root) {
    const f = $("form", root).elements, plot = $(".plot", root);
    each($("form", root), () => {
      const h = +f.h.value, slope = +f.slope.value / 1000, n = +f.n.value, r = face({h, slope, n, seconds: 600});
      const v = Array.from({length: 121}, (_, i) => { const at = r.t.findIndex(x => x >= i * 5); return r.q[at < 0 ? r.q.length - 1 : at]; });
      out(root, {h: num(h, 2), slopev: num(slope * 1000, 1), n: num(n, 3), dt: num(r.dt, 2), q: num(r.q.at(-1), 2), manning: num(r.manning, 2), u: num(r.q.at(-1) / h, 2)});
      const y1 = Math.max(r.manning * 1.2, 0.1);
      mount(plot, {...plot.spec, y: [plot.spec.y[0], 0, y1], s: [{...plot.spec.s[0], v}], ref: [{y: r.manning, n: `Manning ${num(r.manning, 2)} m²/s`}]});
    });
  },
  link(root) {
    const range = $("input", root);
    each(range, () => out(root, {dh: num(range.value / 100, 2), q: num(0.333 * Math.sqrt(range.value / 100), 3), mm: num(0.333 * Math.sqrt(range.value / 100) * 3.6e6 / 40000, 0)}));
  },

  // Fig. 6: one map, three storms
  async depth(root) {
    const map = $(".map", root), layers = $$("img[data-layer]", root), read = $(".read", root), names = ["", "0,1–0,5 m", "0,5–1,5 m", "≥ 1,5 m"].map(s => fr ? s : s.replaceAll(",", "."));
    const cache = {};
    let now;
    const go = choose($(".pick", root), v => {
      now = v;
      for (const img of layers) { if (img.dataset.layer === v && !img.src) img.src = img.dataset.src; img.hidden = img.dataset.layer !== v; }
      for (const el of $$("[data-for]", root)) el.hidden = el.dataset.for !== v;
    });
    go("s2");
    $(".fade", root).addEventListener("input", e => map.style.setProperty("--fade", e.target.value / 100));
    map.addEventListener("pointermove", async e => {
      const box = map.getBoundingClientRect(), x = (e.clientX - box.left) / box.width, y = (e.clientY - box.top) / box.height;
      if (x < 0 || y < 0 || x >= 1 || y >= 1) return;
      const c = await (cache[now] ??= classes(layers.find(l => l.dataset.layer === now), [[242, 207, 67], [242, 139, 50], [201, 54, 44]]));
      const k = c.a[Math.floor(y * c.h) * c.w + Math.floor(x * c.w)];
      read.textContent = `E ${num(744000 + x * 28000, 0)} · N ${num(9640000 - y * 20000, 0)} · ${k ? names[k] : t("moins de 0,1 m, lac ou hors carte publiée", "under 0.1 m, lake or outside the published map")}`;
    });
  },

  // the 27 combinations
  async matrix(root) {
    const {runs} = await load("matrix.json"), people = await load("exposure.json"), f = $("form", root).elements, cells = $$("td[data-run]", root);
    const show = () => {
      const id = `ow_${f.lake.value}_${f.rusizi.value}_${f.rain.value}`, r = runs.find(x => x.run_id === id), base = runs.find(x => x.run_id === "ow_2024_normal_r100");
      cells.forEach(c => c.classList.toggle("on", c.dataset.run === id));
      const d = r.wet_km2 - base.wet_km2;
      out(root, {run: id, b05: num(people.runs[id].buildings_ge_0p5m, 0), km2: num(r.wet_km2, 1), plain: num(r.wet_km2_gatumba_plain, 1), diff: (d > 0 ? "+" : "") + num(d, 1), late: (r.change_last_6h_pct > 0 ? "+" : "") + num(r.change_last_6h_pct, 1)});
    };
    each($("form", root), show);
    cells.forEach(c => c.addEventListener("click", () => { const [, l, ...rest] = c.dataset.run.split("_"); f.lake.value = l; f.rain.value = rest.pop(); f.rusizi.value = rest.join("_"); show(); }));
  },

  // Fig. 8: hits, misses and false alarms, and other thresholds
  async agreement(root) {
    const {scores: rows} = await load("evaluation.json"), img = $("img.layer", root), canvas = $("canvas", root), colours = [[0, 132, 180], [138, 63, 143], [194, 87, 26]];
    const boxes = $$("[data-class]", root), f = $("form", root).elements;
    let c;
    const paint = async () => {
      c ??= await classes(img, colours);
      canvas.width = c.w;
      canvas.height = c.h;
      const x = canvas.getContext("2d"), d = x.createImageData(c.w, c.h), on = [false, ...boxes.map(b => b.checked)];
      for (let i = 0; i < c.a.length; i++) if (on[c.a[i]]) { d.data.set(colours[c.a[i] - 1], i * 4); d.data[i * 4 + 3] = 255; }
      x.putImageData(d, 0, 0);
      img.hidden = true;
      canvas.hidden = false;
    };
    boxes.forEach(b => b.addEventListener("change", paint));
    each($("form", root), () => {
      const thr = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.75, 1][f.thr.value], tol = +f.tol.value;
      const r = rows.find(x => x.area === f.area.value && x.tolerance_m === tol && x.twin_threshold_m === thr), s = scores(r);
      out(root, {thr: num(thr, 2), hits: num(r.hits, 0), misses: num(r.misses, 0), fa: num(r.false_alarms, 0), dry: r.correct_dry == null ? t("sans objet", "not defined") : num(r.correct_dry, 0), csi: num(s.csi, 3), hit: num(s.hit, 3), far: num(s.far, 3)});
      for (const k of ["csi", "hit", "far"]) $(`[data-bar="${k}"]`, root).style.setProperty("--v", s[k]);
      $(".check", root).textContent = thr === 0.15 && tol === 0 && f.area.value === "hull" ? t("Réglage publié. C’est aussi celui de la carte.", "The published setting, and the one the map shows.") : t("Autre réglage : la carte montre toujours le réglage publié.", "Another setting: the map still shows the published one.");
    });
  },

  // Fig. 9: terrain, buildings, flood
  steps(root) {
    const go = choose($(".pick", root), v => $$("[data-stage]", root).forEach(el => { el.hidden = el.dataset.stage !== v; }));
    root.classList.add("one");
    go("3");
  },
};
for (const root of $$("[data-tool]")) Promise.resolve().then(() => tools[root.dataset.tool](root)).catch(error => {
  console.error(error);
  const p = document.createElement("p");
  p.className = "note";
  p.textContent = t("Cet outil n’a pas pu charger ses données. Le texte et les tableaux restent complets.", "This tool could not load its data. The text and tables are complete without it.");
  root.append(p);
});
