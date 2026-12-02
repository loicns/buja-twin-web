import { h } from "../dom";
import { CODE_URL, FEEDBACK_URL } from "../config";
import { LAKE_KEYS, RAIN_KEYS, RUSIZI_KEYS, SCENARIO_IDS, cellKey, scenarioOf, type Drivers, type Release, type ScenarioId, type Zone } from "../data";
import { nf, people, t } from "../i18n";
import { GROUPS, LAYER_BY_ID, type Basis, type LayerId } from "../layers";
import type { AppState } from "../state";
import { searchBox } from "./search";
import { cloud, ensureStyles, scrubber } from "./graphics";

export interface PanelHandlers {
  scenario(id: ScenarioId): void;
  layer(id: LayerId, on: boolean): void;
  opacity(id: LayerId, v: number): void;
  zone(z: Zone): void;
  zoomTo(z: number): void;
  limits(): void;
  intro(): void;
}
export interface Panel {
  refresh(st: AppState): void;
  /** Current map zoom, for the "zoom in to see" hints. */
  zoom(z: number): void;
  /** Marks the neighbourhood shown on the map. */
  current(z: Zone | null): void;
}

/** Filled, half-filled and empty squares: the kind of data never relies on colour alone. */
function tag(basis: Basis): HTMLElement {
  const fill = { observed: "100%", modelled: "50%", assumed: "0" }[basis];
  const sq = h("span", { class: "sq", "aria-hidden": "true" }, h("span", { class: "sq-fill", style: `width:${fill}` }));
  return h("span", { class: "tag", "data-basis": basis, title: t(`st_${basis}`) }, sq, t(`st_${basis}`));
}

const swatch = (colour: string, label: string): HTMLElement => {
  const sw = h("span", { class: "sw", "aria-hidden": "true" });
  sw.style.background = colour;
  return h("li", {}, sw, label);
};

export function buildPanel(root: HTMLElement, release: Release, st0: AppState, hd: PanelHandlers, extra: HTMLElement[]): Panel {
  const veg = release.catalog.vegetation;
  const flyable = release.zones.some((z) => z.bbox);
  const ol = release.catalog.outlook; // from v20261202

  // --- scenario: a rain cloud (one, two or three streaks) and one word, the same switch as the place card's; the
  // rain, the yearly chance and the lake level are one tap away behind the "i" -----------------------------------------
  ensureStyles();
  const scen = (id: ScenarioId) => release.catalog.scenarios.find((x) => x.id === id)!;
  const stormSwitch = (): { el: HTMLElement; radios: HTMLElement[] } => {
    const el = scrubber({
      label: t("scenarios_aria"), value: st0.scenario, onChange: (id) => hd.scenario(id as ScenarioId),
      items: SCENARIO_IDS.map((id, i) => ({ id, code: id.toUpperCase(), level: (i + 1) as 1 | 2 | 3, colour: "", range: t(`sc_${id}_short`), title: t(`sc_${id}`) })),
    });
    el.classList.add("storm-switch");
    const radios = [...el.querySelectorAll<HTMLElement>("button")];
    radios.forEach((b, i) => { b.dataset.id = SCENARIO_IDS[i]; });
    return { el, radios };
  };
  const panelStorms = stormSwitch(), sheetStorms = stormSwitch();
  const radios = panelStorms.radios, sheetRadios = sheetStorms.radios;
  // the "i": what each storm is, the open data it comes from, and the method page
  const infoBtn = h("button", { type: "button", class: "info-i", "aria-expanded": "false", "aria-controls": "scen-info", title: t("info_scen_open"), "aria-label": t("info_scen_open") }, "i");
  const src = (label: string, href: string): HTMLElement => h("li", {}, h("a", { href, target: "_blank", rel: "noopener" }, label));
  const info = h("div", { class: "info-box", id: "scen-info", hidden: true },
    h("ul", { class: "info-scen" }, ...SCENARIO_IDS.map((id, i) => h("li", {}, cloud(i + 1),
      h("span", {}, h("strong", {}, t(`sc_${id}_short`)), " · ", t("sc_detail", { rain: nf(scen(id).rain_mm, 1), h: nf(scen(id).storm_hours), lake: nf(scen(id).lake_stage_m_egm2008, 2) }),
        h("span", { class: "info-chance" }, id === "s3" ? t("gx_scen_s3_chance") : t(`sc_${id}_note`)))))),
    h("p", { class: "note" }, t("info_scen_body")),
    release.catalog.outlook ? h("p", { class: "note" }, t("info_scen_outlook")) : null,
    h("a", { class: "info-docs", href: "/scenarios.html", target: "_blank", rel: "noopener" }, h("span", {}, t("info_docs"), " →"), h("span", { class: "note" }, t("info_docs_who"))),
    h("h3", { class: "label" }, t("info_sources")),
    h("ul", { class: "info-src" },
      src("SFINCS (Deltares)", "https://www.deltares.nl/en/software-and-data/products/sfincs"),
      src("Copernicus DEM GLO-30", "https://dataspace.copernicus.eu"),
      src("ERA5 (Copernicus Climate)", "https://cds.climate.copernicus.eu"),
      src("Copernicus EMS (EMSN191)", "https://emergency.copernicus.eu"),
      ol ? src("GloFAS v4, Copernicus EMS", "https://global-flood.emergency.copernicus.eu") : null,
      ol ? src("Weather data by Open-Meteo.com", "https://open-meteo.com/") : null,
      ol ? src("G-REALM (USDA, NASA)", "https://earth.gsfc.nasa.gov/gwm/lake/315") : null,
      src("WorldPop", "https://www.worldpop.org"),
      src("Google Open Buildings", "https://sites.research.google/open-buildings/"),
      src("OpenStreetMap", "https://www.openstreetmap.org"),
      src("ESA WorldCover", "https://esa-worldcover.org"),
      src("ISRIC SoilGrids", "https://soilgrids.org"),
      src("Meta & WRI canopy height", "https://registry.opendata.aws/dataforgood-fb-forests/"),
      src(t("d_code"), CODE_URL)));
  infoBtn.addEventListener("click", () => {
    const open = info.hidden;
    info.hidden = !open;
    infoBtn.setAttribute("aria-expanded", String(open));
  });
  const stats = h("dl", { class: "stats" });

  // --- outlook (from v20261202): lake x Rusizi x storm, any of the 27 runs; and where today stands --------------------
  let lastCell: Drivers = { lake: "2024", rusizi: "normal", rain: "r100" };
  const pickers: Record<keyof Drivers, HTMLElement[]> = { lake: [], rusizi: [], rain: [] };
  const choose = (d: Drivers): void => {
    const id = ol?.cells[cellKey(d)];
    if (id) hd.scenario(id);
  };
  const picker = (what: keyof Drivers, keys: string[], word: (k: string) => string, tip: (k: string) => string): HTMLElement => {
    const label = t(what === "lake" ? "o_lake" : what === "rusizi" ? "o_rus" : "o_rain");
    const grp = h("div", { class: "o-seg", role: "radiogroup", "aria-label": t("o_aria", { what: label }) });
    const btns = keys.map((k) => {
      const b = h("button", { type: "button", role: "radio", "aria-checked": "false", tabindex: "-1", "data-k": k, title: tip(k) }, word(k));
      b.addEventListener("click", () => choose({ ...lastCell, [what]: k }));
      return b;
    });
    grp.addEventListener("keydown", (e) => { // arrow keys move along the row (radio-group pattern)
      const i = btns.indexOf(document.activeElement as HTMLButtonElement);
      const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (i < 0 || !step) return;
      e.preventDefault();
      const j = (i + step + btns.length) % btns.length;
      btns[j].focus();
      btns[j].click();
    });
    grp.append(...btns);
    pickers[what] = btns;
    return h("div", { class: "o-row" }, h("span", { class: "o-lab" }, label), grp);
  };
  const flow = (k: string): number => ol?.drivers.rusizi.find((d) => d.key === k)?.m3s ?? 0;
  const nowBox = h("div", { class: "o-now" });
  const outlookSec = ol ? h("section", { class: "outlook" },
    h("h2", { class: "label" }, t("o_sec")),
    h("p", { class: "note" }, t("o_intro")),
    picker("lake", LAKE_KEYS, (k) => t(`o_lake_${k}`), (k) => t(`o_lake_${k}_t`)),
    picker("rusizi", RUSIZI_KEYS, (k) => t(`o_rus_${k}`), (k) => t(`o_rus_${k}_t`, { q: nf(Math.round(flow(k))) })),
    picker("rain", RAIN_KEYS, (k) => t(`o_rain_${k}`), (k) => t(`o_rain_${k}_long`)),
    nowBox,
    h("p", { class: "note o-bias" }, t("o_bias"))) : null;
  if (ol) {
    const now = ol.now;
    const ageDays = (d: string): number => (Date.now() - Date.parse(d)) / 86_400_000;
    const old = [now.lake?.date, now.rusizi?.issued].some((d) => d && ageDays(d) > 30);
    const go = h("button", { type: "button", class: "inline-link o-go" }, t("o_now_go"), " →");
    go.addEventListener("click", () => choose({ lake: now.lake?.row ?? lastCell.lake, rusizi: now.rusizi?.row ?? lastCell.rusizi, rain: lastCell.rain }));
    nowBox.append(h("h3", { class: "label" }, t("o_now")),
      h("ul", { class: "o-now-list" },
        now.lake ? h("li", {}, t("o_now_lake", { m: nf(now.lake.m, 2), date: now.lake.date, row: t(`o_lake_${now.lake.row}`) })) : null,
        h("li", {}, now.rusizi ? t(now.rusizi.share_of_years_below_pct > 0 ? "o_now_rus" : "o_now_rus_low", { q: nf(Math.round(now.rusizi.max_m3s)), until: now.rusizi.until, issued: now.rusizi.issued,
          pct: nf(now.rusizi.share_of_years_below_pct), row: t(`o_rus_${now.rusizi.row}`) }) : t("o_now_rus_none")),
        h("li", {}, t("o_now_rain"))),
      ...(old ? [h("p", { class: "note o-old" }, t("o_now_old"))] : []), go);
    nowBox.classList.toggle("is-old", old);
  }

  // --- mobile sheet head ----------------------------------------------------------------------------------------
  const handle = h("button", { type: "button", class: "sheet-handle", "aria-expanded": "false", "aria-controls": "panel-main" });
  const sheetFig = h("p", { class: "sheet-fig" });
  const sheetHead = h("div", { class: "sheet-head" }, handle,
    h("div", { class: "sheet-segs" }, sheetStorms.el), sheetFig);
  const panelEl = root.closest<HTMLElement>(".panel")!;
  const setSheet = (open: boolean): void => {
    panelEl.dataset.sheet = open ? "open" : "peek";
    handle.setAttribute("aria-expanded", String(open));
    handle.textContent = open ? t("sheet_close") : t("sheet_open");
    if (!open) panelEl.scrollTop = 0;
  };
  handle.addEventListener("click", () => setSheet(panelEl.dataset.sheet !== "open"));
  // a short swipe on the head opens or closes it; the button above is the non-drag way (WCAG 2.5.7)
  let y0: number | null = null;
  sheetHead.addEventListener("pointerdown", (e) => { y0 = e.clientY; });
  sheetHead.addEventListener("pointerup", (e) => {
    if (y0 === null) return;
    const dy = e.clientY - y0;
    y0 = null;
    if (Math.abs(dy) > 30) setSheet(dy < 0);
  });
  if (!panelEl.dataset.sheet) setSheet(false);
  else setSheet(panelEl.dataset.sheet === "open");

  // --- most affected neighbourhoods ----------------------------------------------------------------------------------
  const bars = h("div", { class: "top-host" });
  let currentZone: Zone | null = null;

  // --- layers, each with its legend and settings right under its switch --------------------------------------------
  const rows = new Map<LayerId, { box: HTMLInputElement; range: HTMLInputElement; out: HTMLOutputElement; extra: HTMLElement; hint: HTMLButtonElement | null }>();
  const legendFor = (id: LayerId): Node[] => {
    if (id === "canopy") return [h("ul", { class: "sws" }, ...veg.canopy_classes.map((c) => swatch(c.colour, c.max === null ? t("canopy_over", { a: nf(c.min) }) : t("range_canopy", { a: nf(c.min), b: nf(c.max) })))),
      h("p", { class: "note" }, t("lg_canopy_note"))];
    if (id === "trees") return [h("p", { class: "note" }, t("lg_trees"))];
    if (id === "priority") return [h("div", { class: "ramp", "aria-hidden": "true" }), h("div", { class: "ramp-labels" }, h("span", {}, t("lg_low")), h("span", {}, t("lg_high"))), h("p", { class: "note" }, t("lg_priority_note"))];
    if (id === "zones") return [h("p", { class: "note" }, t("lg_zones"))];
    return [];
  };
  const layerGroups = GROUPS.map((g) => h("div", { class: "lgroup" },
    h("h3", { class: "label" }, t(`grp_${g.id}`)),
    h("ul", { class: "layers" }, ...g.layers.map((id) => {
      const def = LAYER_BY_ID[id];
      const name = t(`layer_${id}`);
      const box = h("input", { type: "checkbox", id: `lyr-${id}`, "aria-label": t("layer_on", { name }) });
      box.addEventListener("change", () => hd.layer(id, box.checked));
      const slider = h("input", { type: "range", min: "0", max: "100", step: "5", id: `op-${id}`, "aria-label": t("opacity_aria", { name }) });
      const out = h("output", { for: `op-${id}` });
      slider.addEventListener("input", () => { out.value = `${slider.value} %`; hd.opacity(id, Number(slider.value) / 100); });
      const hint = def.fromZoom ? h("button", { type: "button", class: "zoom-hint" }, `${t("zoom_to_see")} →`) : null;
      hint?.addEventListener("click", () => hd.zoomTo(def.fromZoom! + 0.5));
      const extraEl = h("div", { class: "layer-extra" }, hint, ...legendFor(id), h("div", { class: "opacity" }, h("span", {}, t("opacity")), slider, out));
      rows.set(id, { box, range: slider, out, extra: extraEl, hint });
      return h("li", { class: "layer" },
        h("div", { class: "layer-head" }, h("label", { for: `lyr-${id}`, class: "layer-name" }, box, name), tag(def.basis)),
        h("p", { class: "layer-src" }, t(`layer_${id}_src`) + (def.fromZoom ? ` · ${t("from_zoom", { z: def.fromZoom })}` : "")),
        extraEl);
    })),
    g.id === "vegetation" ? h("p", { class: "lg-why" }, h("strong", {}, t("veg_why_title")), t("veg_why")) : null));


  const fold = (title: string, ...kids: (Node | null)[]): HTMLElement =>
    h("details", { class: "fold" }, h("summary", {}, title), h("div", { class: "fold-body" }, ...kids));
  const link = (label: string, fn: () => void): HTMLButtonElement => {
    const b = h("button", { type: "button", class: "inline-link" }, label);
    b.addEventListener("click", fn);
    return b;
  };

  const main = h("div", { class: "panel-main", id: "panel-main" },
    h("section", { class: "first" }, searchBox(release.zones, (z) => hd.zone(z))),
    h("section", {}, h("div", { class: "label-row" }, h("h2", { class: "label", id: "sc-label" }, t("sec_scenario")), infoBtn),
      panelStorms.el, info, stats),
    outlookSec,
    h("section", {}, h("h2", { class: "label" }, t("sec_top")), bars, h("p", { class: "note" }, flyable ? t("top_note") : t("top_note").split(". ")[0] + ".")),
    fold(t("sec_layers"), ...layerGroups),
    extra.length ? fold(t("sec_view"), ...extra) : null, // the 3D / 2D switch is on the map
    fold(t("sec_about"),
      h("div", { class: "about-links" }, link(t("intro_reopen"), hd.intro), link(t("limits_title"), hd.limits),
        h("a", { href: CODE_URL, target: "_blank", rel: "noopener" }, t("d_code")),
        FEEDBACK_URL ? h("a", { href: FEEDBACK_URL, target: "_blank", rel: "noopener" }, t("feedback")) : null),
      FEEDBACK_URL ? h("p", { class: "note" }, t("about_feedback_hint")) : null,
      h("p", { class: "note" }, t("version_label", { v: release.catalog.version }))));

  root.replaceChildren(sheetHead, main);

  let zoomNow = 0;
  function zoom(z: number): void {
    zoomNow = z;
    for (const [id, r] of rows) if (r.hint) r.hint.hidden = !(LAYER_BY_ID[id].fromZoom && z < LAYER_BY_ID[id].fromZoom!);
  }

  function current(z: Zone | null): void {
    currentZone = z;
    for (const b of bars.querySelectorAll<HTMLElement>(".wbar-b")) b.setAttribute("aria-current", String(!!z && b.dataset.zone === zoneKey(z)));
  }
  const zoneKey = (z: Zone): string => String(z.id ?? z.name);

  function refresh(st: AppState): void {
    const sc = scenarioOf(release, st.scenario)!;
    const ex = release.summary[st.scenario];
    const headline = SCENARIO_IDS.includes(st.scenario);
    for (const set of [radios, sheetRadios]) for (const r of set) {
      const on = r.dataset.id === st.scenario;
      r.setAttribute("aria-checked", String(on));
      r.tabIndex = on || (!headline && r.dataset.id === "s1") ? 0 : -1; // a matrix cell is shown: the group stays reachable
    }
    if (sc.drivers) lastCell = sc.drivers;
    for (const what of ["lake", "rusizi", "rain"] as (keyof Drivers)[]) {
      for (const b of pickers[what]) {
        const on = !!sc.drivers && b.dataset.k === sc.drivers[what];
        b.setAttribute("aria-checked", String(on));
        b.tabIndex = on || (!sc.drivers && b.dataset.k === lastCell[what]) ? 0 : -1;
        // a combination with no run in this release (only in a partial development build) cannot be picked
        (b as HTMLButtonElement).disabled = !ol?.cells[cellKey({ ...lastCell, [what]: b.dataset.k })];
      }
    }
    const pp = `${t("approx")} ${people(ex.people_ge_0p5m)}`;
    const stat = (label: string, value: string, lead = false): Node[] => [h("dt", { class: lead ? "lead" : undefined }, label), h("dd", { class: lead ? "lead" : undefined }, value)];
    stats.replaceChildren(
      ...stat(t("stat_people"), pp, true),
      ...stat(t("stat_buildings"), `${t("approx")} ${nf(Math.round(ex.buildings_ge_0p5m / 100) * 100)}`),
      ...stat(t("stat_wet"), `${nf(sc.stats.wet_km2_gt_0p5m, 0)} ${t("km2")}`));
    sheetFig.replaceChildren(h("strong", {}, pp), " ", t("intro_people"));

    for (const [id, r] of rows) {
      r.box.checked = st.layers[id].on;
      r.range.value = String(Math.round(st.layers[id].opacity * 100));
      r.out.value = `${r.range.value} %`;
      r.extra.hidden = !st.layers[id].on;
    }
    zoom(zoomNow);

    // most affected: water bars. Each bar's length is the people in more than 0.5 m of water (on the largest), its
    // label the share of the neighbourhood's residents; a storm change makes the water rise or fall in place
    const top = [...release.zones].sort((a, b) => b.people05[st.scenario] - a.people05[st.scenario]).slice(0, 5);
    const max = Math.max(1, ...top.map((z) => z.people05[st.scenario]));
    const prev = new Map([...bars.querySelectorAll<HTMLElement>(".wbar-b")].map((b) => [b.dataset.zone!, Number(b.dataset.f)]));
    const list = h("ol", { class: "wbars", "aria-label": t("gx_top_aria") });
    for (const z of top) {
      const n = z.people05[st.scenario], f = n / max, pct = z.people ? Math.round((100 * n) / z.people) : 0;
      const fillEl = h("span", { class: "wbar-fill" });
      fillEl.style.transform = `scaleX(${f.toFixed(3)})`;
      const b = h(flyable ? "button" : "div", { class: "wbar-b", type: flyable ? "button" : undefined, "data-zone": zoneKey(z), "data-f": f.toFixed(3),
        "aria-label": `${t("top_go", { name: z.name })}, ${t("approx")} ${people(n)}, ${t("top_share", { pct: nf(pct) })}` },
        h("span", { class: "wbar-row" }, h("span", { class: "wbar-name" }, z.name), h("span", { class: "wbar-v num" }, `${t("approx")}\u00a0${people(n)}`)),
        h("span", { class: "wbar-track", "aria-hidden": "true" }, fillEl),
        h("span", { class: "wbar-share" }, t("top_share", { pct: nf(pct) })));
      if (flyable) b.addEventListener("click", () => hd.zone(z));
      const was = prev.get(zoneKey(z));
      if (was !== undefined && was !== f && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        fillEl.animate([{ transform: `scaleX(${was})` }, { transform: `scaleX(${f.toFixed(3)})` }], { duration: 450, easing: "cubic-bezier(.16,1,.3,1)" });
      } else if (was === undefined && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
        fillEl.animate([{ transform: "scaleX(0)" }, { transform: `scaleX(${f.toFixed(3)})` }], { duration: 600, delay: 80 * top.indexOf(z), easing: "cubic-bezier(.16,1,.3,1)", fill: "backwards" });
      }
      list.append(h("li", {}, b));
    }
    bars.replaceChildren(list);
    current(currentZone);
  }
  refresh(st0);
  return { refresh, zoom, current };
}
