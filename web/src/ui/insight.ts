import { h } from "../dom";
import { isHeadline, scenarioOf, SCENARIO_IDS, type Release, type ScenarioId, type Zone } from "../data";
import { scCode, scName as nameOf } from "../scenario";
import { getLang, nf, people, t } from "../i18n";
import type { Props } from "../map";
import type { AppState } from "../state";
import { buildingGauge, ensureStyles, play, scrubber, setState } from "./graphics";
import { waterReading, type Reading } from "./reading";

/** Lake Tanganyika level of a scenario (EGM2008); 772.50 m, the 2024 peak, for S1 and S2. */
const lakeOf = (release: Release, id: ScenarioId): number => scenarioOf(release, id)?.lake_stage_m_egm2008 ?? 772.5;
const LAKE_FLOOR_DEM_M = 770.1; // the DEM holds open lake flat at 770.0 m

/** What the map knows about one place: a clicked point, or a neighbourhood picked from search or the top five. */
export interface Insight {
  at: [number, number] | null;
  place?: import("../place-model").Place;
  zone: Zone | null;
  hex: Props | null;
  building: (Props & { id: number }) | null;
  bridge: Props | null;
  /** Depth class per scenario at the point (0 = under 0.1 m, 1 to 5); undefined while loading, null outside. */
  depth?: Record<ScenarioId, number | null>;
  elev?: number | null;
}

export interface InsightHandlers {
  back(): void;
  home(): void;
  scenario(id: ScenarioId): void;
  zone(z: Zone): void;
  limits(): void;
  share(): void;
  /** Fly the real map from this building, close and from the side, up to a top view of the area. */
  flyover(): void;
}

const num = (v: number | string | undefined): number => Number(v ?? 0);
const sw = (colour: string): HTMLElement => {
  const s = h("span", { class: "sw", "aria-hidden": "true" });
  s.style.background = colour;
  return s;
};
const icon = (d: string): Element => {
  const t = document.createElement("template");
  t.innerHTML = `<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
  return t.content.firstElementChild!;
};
/** A count with its icon: "15 of 190 / buildings > 0.5 m". */
const statBox = (ico: Element, n: string, of: string, lab: string): HTMLElement =>
  h("div", { class: "ins-stat" }, ico, h("span", { class: "ins-stat-txt" }, h("span", { class: "ins-stat-line" }, h("span", { class: "ins-stat-n num" }, n), h("span", { class: "ins-stat-of num" }, of)), h("span", { class: "ins-stat-lab" }, lab)));
const section = (label: string, ...kids: (Node | string | null | false)[]): HTMLElement =>
  h("section", { class: "ins-sec" }, h("h3", { class: "label" }, label), ...kids);

/** Depth class -> colour, range text and body term, from the release's own classes. */
function depthText(release: Release, k: number): { colour: string; range: string; body: string } {
  if (k <= 0) return { colour: "var(--depth-dry)", range: `< ${nf(release.catalog.depth_classes[0].min, 1)} m`, body: t("depth_dry") };
  const c = release.catalog.depth_classes[k - 1];
  const dec = (v: number): number => (Number.isInteger(v) ? 0 : 1);
  const range = c.max === null ? t("range_over", { a: nf(c.min, dec(c.min)) }) : t("range_to", { a: nf(c.min, dec(c.min)), b: nf(c.max, dec(c.max)) });
  return { colour: c.colour, range, body: t(`depth_b${k}`) };
}

/** Building class from its own metres (tiles carry d_s1..d_s3 per building). */
const classOf = (release: Release, d: number): number => {
  let k = 0;
  release.catalog.depth_classes.forEach((c, i) => { if (d >= c.min) k = i + 1; });
  return k;
};
/** A building's class in any scenario: its metres for S1 to S3, its class digit in "k" for a cell of the outlook matrix. */
const classFor = (release: Release, b: Props, id: ScenarioId): number => {
  const kidx = isHeadline(id) ? undefined : scenarioOf(release, id)?.kidx;
  if (kidx === undefined) return classOf(release, num(b[`d_${id}`]));
  return Number(String(b.k ?? "").charAt(kidx)) || 0;
};
const pointClass = (ins: Insight, release: Release, id: ScenarioId): number | null | undefined => {
  if (!ins.building) return ins.depth?.[id];
  const k = classFor(release, ins.building, id);
  // A wet footprint has a known modeled sample. A zero in the building tiles needs the coverage check.
  if (k || release.catalog.depth_dry_alpha === undefined) return k;
  const coverage = ins.depth?.[id];
  return coverage == null ? coverage : 0;
};
/** The scenarios a card shows side by side: the three headline storms, plus the shown matrix cell. */
const cardIds = (sc: ScenarioId): ScenarioId[] => (isHeadline(sc) ? SCENARIO_IDS : [...SCENARIO_IDS, sc]);

/**
 * The live gauge of the open card. Kept across re-renders, so a storm switch moves the water and counts up instead of
 * redrawing, and a language or detail toggle does not replay the reveal.
 */
/** The picture kept across re-renders of the same place: the street-level gauge (desktop) or the compact reading (phones). */
interface GaugeMemo { key: string; fig: HTMLElement; svg: SVGSVGElement | null; reading: Reading | null; k: number }
let memo: GaugeMemo | null = null;
let detailsOpen = false;
/** The open card changed place: the next gauge plays its reveal again. */
export function forgetGauge(): void { memo = null; }

/** What a depth class reaches on a young child (0.95 m), for the text alternative. */
const childWords = (k: number): string => (k <= 0 ? "" : k === 1 ? t("child_b1") : k === 2 ? t("child_b2") : t("child_b3"));

/** The place card. Answer first, as a picture (water on a person or on this building, and how many around), then
 *  one line of text; everything else is one tap away behind "more details". */
export function renderInsight(ins: Insight, st: AppState, release: Release, hd: InsightHandlers, width = 328, compact = false): HTMLElement {
  ensureStyles();
  const lang = getLang();
  const sc = st.scenario;
  const scName = nameOf(release, sc);
  const LAKE_M = lakeOf(release, sc);
  const ids = cardIds(sc);
  const lake = ins.elev !== undefined && ins.elev !== null && ins.elev <= LAKE_FLOOR_DEM_M;
  const title = lake ? t("ins_lake") : ins.zone?.name ?? (ins.bridge?.name ? String(ins.bridge.name) : t("ins_outside"));
  const pointMode = ins.at !== null;

  // ---- header ---------------------------------------------------------------------------------------------------
  const back = h("button", { type: "button", class: "ins-back" }, icon("M10 3 5 8l5 5"), t("ins_back"));
  back.addEventListener("click", hd.back);
  const close = h("button", { type: "button", class: "icon-btn ins-close", "aria-label": t("ins_close"), title: t("ins_close") }, icon("M4 4l8 8M12 4l-8 8"));
  close.addEventListener("click", hd.back);
  const shareTop = h("button", { type: "button", class: "ins-share" }, icon("M6.5 9.5 9.5 6.5M7 4.5l1.5-1.5a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5 7.5 13A2.5 2.5 0 0 1 4 9.5L5.5 8"), t("share"));
  shareTop.addEventListener("click", hd.share);
  const hemi = (v: number, pos: string, neg: string): string => `${nf(Math.abs(v), 4)}° ${v >= 0 ? pos : neg}`;
  const coords = ins.at ? `${hemi(ins.at[1], t("readout_north"), t("readout_south"))}  ${hemi(ins.at[0], t("readout_east"), t("readout_west"))}` : "";
  const meta: string[] = [];
  if (pointMode && ins.elev !== undefined && ins.elev !== null && !lake) {
    meta.push(t("ins_elev", { z: nf(Math.round(ins.elev)) }));
    if (ins.elev > LAKE_M) meta.push(t("ins_above_lake", { d: nf(ins.elev - LAKE_M, ins.elev - LAKE_M < 10 ? 1 : 0) }));
  }
  const header = h("header", { class: "ins-head" },
    h("div", { class: "ins-nav" }, back, shareTop),
    h("div", { class: "ins-titlebar" },
      h("div", {}, h("h2", { class: "ins-title", id: "ins-title", tabindex: "-1" }, title)),
      close),
    h("p", { class: "ins-peek" }, insightSummary(ins, st, release)));
  // where exactly, and how high: in the details, not in the way of the answer
  const place = pointMode ? h("p", { class: "ins-meta ins-place", title: t("ins_lake_assumed") }, [coords, ...meta].join(" · ")) : null;

  // ---- lead: the picture ------------------------------------------------------------------------------------------------
  const classes = release.catalog.depth_classes.map((c) => ({ min: c.min, max: c.max, colour: c.colour }));
  const scTag = `${scCode(sc)} ${scName}`;
  const label = h("h3", { class: "label" }, pointMode ? t("ins_water_here", { sc: scTag }) : t("ins_water_zone", { sc: scTag }));
  let lead: HTMLElement;
  let stats: HTMLElement | null = null;
  let canFly = false; // only where there is a place to fly to (not the lake, not outside the model)
  if (pointMode) {
    const k = pointClass(ins, release, sc);
    if (lake) lead = h("section", { class: "ins-answer" }, label, h("p", { class: "ins-body" }, t("ins_lake_note")));
    else if (k === undefined) lead = h("section", { class: "ins-answer", "aria-busy": "true" }, label,
      h("div", { class: "ins-skel", style: `height:${compact ? 136 : 168}px` }), h("p", { class: "ins-big ins-wait" }, t("ins_loading")));
    else if (k === null) {
      const home = h("button", { type: "button", class: "ins-link" }, t("home"), " →");
      home.addEventListener("click", hd.home);
      lead = h("section", { class: "ins-answer" }, label, h("p", { class: "ins-big" }, "—"), h("p", { class: "note" }, t("ins_outside_model")), home);
    } else {
      // a clicked building shows its own water (the deepest under its footprint); otherwise the water at the point
      const b = ins.building;
      const readings = ids.map((id) => pointClass(ins, release, id));
      const ks = readings.map((v) => v ?? 0);
      const allDry = readings.every((v) => v === 0);
      const d = depthText(release, k);
      const x = ins.hex;
      const pTotal = x ? num(x.people) : 0, bTotal = x ? num(x.buildings) : 0;
      const pHit = x ? num(x[`p_${sc}`]) : 0, bHit = x ? num(x[`n_${sc}`]) : 0;
      const title = b ? t("gx_bld_title", { sc: scTag, range: d.range }) : t("gx_person_title", { sc: scTag, range: d.range });
      const desc = k === 0 ? t("gx_dry_desc")
        : b ? t("gx_bld_desc", { h: nf(num(b.h), 0), range: d.range, body: d.body })
          : t("gx_person_desc", { range: d.range, adult: d.body, child: childWords(k) });
      canFly = true;
      const roundP = (n: number): number => (n >= 1000 ? Math.round(n / 100) * 100 : Math.round(n / 10) * 10);
      // one picture of the water on people, moving in place when the storm changes (so the change is the message):
      // on desktop the street-level view beside the building; on phones the compact reading (two badges and the band
      // beside them), which leaves the half sheet room for the storm switch and the counts
      const readingText = {
        band: allDry ? t("ins_dry_all") : k === 0 ? t("ins_dry") : d.range,
        adult: k === 0 ? t("wr_dry_line") : d.body,
        child: k === 0 ? "" : childWords(k),
      };
      const key = `${b?.id ?? x?.h3 ?? ins.at?.join(",")}:${lang}:${width}:${compact}`;
      let fig: HTMLElement;
      if (memo && memo.key === key) {
        fig = memo.fig;
        if (memo.reading) memo.reading.update(k, readingText);
        else if (memo.svg && memo.k !== k) setState(memo.svg, { k, prevK: memo.k, title, desc });
        memo.k = k;
      } else if (compact) {
        const r = waterReading({ classes, k, text: readingText, labels: { person: desc, house: title } });
        fig = h("figure", { class: "gx-fig" }, r.el);
        memo = { key, fig, svg: null, reading: r, k };
        requestAnimationFrame(() => r.play());
      } else {
        const opts = { classes, k, scaleKs: ks, width, lang, plotH: 144 };
        const svg = b
          ? buildingGauge({ ...opts, title, desc, heightM: num(b.h) || 3, footprintM2: num(b.a) || undefined })
          : buildingGauge({ ...opts, title: t("gx_house_title", { sc: scTag, range: d.range }), desc: t("gx_house_desc", { range: d.range }), heightM: 4.5, footprintM2: 73 });
        fig = h("figure", { class: "gx-fig" }, svg);
        memo = { key, fig, svg, reading: null, k };
        requestAnimationFrame(() => play(svg)); // once it is in the document
      }
      // the hexagon's counts, as two quiet figures with icons (no second picture: the map is the place for the area)
      if (x && bTotal > 0) {
        stats = h("div", { class: "ins-stats", role: "group", "aria-label": t("ins_area_counts", { sc: scTag }) },
          statBox(icon("M2.5 8 8 3.5 13.5 8M4 7v6.5h8V7M7 13.5v-3h2v3"), nf(bHit), t("gx_of", { n: nf(bTotal) }), t("gx_bld_short")),
          statBox(icon("M8 2.2a2.4 2.4 0 1 1 0 4.8 2.4 2.4 0 0 1 0-4.8ZM3.5 14c0-3 2-5 4.5-5s4.5 2 4.5 5"), people(roundP(pHit)), t("gx_of_approx", { n: people(roundP(pTotal)) }), t("gx_ppl_short")));
      }
      const big = allDry
        ? [h("p", { class: "ins-big" }, sw("var(--depth-dry)"), t("ins_dry_all")), h("p", { class: "ins-body" }, t("ins_dry_note"))]
        : [h("p", { class: "ins-big" }, sw(d.colour), h("span", { class: "num" }, k === 0 ? t("ins_dry") : d.range)),
          h("p", { class: "ins-body" }, k === 0 ? t("ins_dry_note") : b ? d.body : [d.body, childWords(k)].filter(Boolean).join(" · "))];
      const scrub = allDry ? null : scrubber({
        label: t("gx_pick_storm"), value: sc, onChange: (id) => hd.scenario(id as ScenarioId),
        items: SCENARIO_IDS.map((id, i) => ({ id, code: id.toUpperCase(), level: (i + 1) as 1 | 2 | 3,
          colour: readings[i] == null ? "" : depthText(release, ks[i]).colour,
          range: readings[i] == null ? "—" : ks[i] === 0 ? `< ${nf(0.1, 1)}` : depthText(release, ks[i]).range.replace(/\s?m$/, ""),
          title: t(`sc_${id}`) })),
      });
      scrub?.querySelectorAll("button").forEach((btn, i) => { btn.id = `ins-sc-${SCENARIO_IDS[i]}`; }); // focus survives re-renders
      if (scrub && !isHeadline(sc)) scrub.querySelector<HTMLElement>("button")?.setAttribute("tabindex", "0"); // reachable while a matrix cell is shown
      const replay = h("button", { type: "button", class: "gx-replay", "aria-label": t("gx_replay"), title: t("gx_replay") }, icon("M12.5 9.5A4.5 4.5 0 1 1 11 4.6M8.5 2.5H12.5V6.5"));
      const now = memo!;
      replay.addEventListener("click", () => { if (now.reading) now.reading.play(); else if (now.svg) play(now.svg); });
      // the compact reading carries the band and its words itself
      lead = h("section", { class: "ins-answer ins-lead-gx" }, h("div", { class: "ins-labelrow" }, label, replay), fig, ...(now.reading ? [] : big), scrub, stats);
    }
  } else {
    const z = ins.zone!;
    const pct = z.people ? Math.round((100 * z.people05[sc]) / z.people) : 0;
    // the same grammar as a point: the answer in large type, the storm switch (here with the people for each storm),
    // and the buildings as a count with its icon; the map shows where
    const scrub = scrubber({
      label: t("gx_pick_storm"), value: sc, onChange: (id) => hd.scenario(id as ScenarioId),
      items: SCENARIO_IDS.map((id, i) => ({ id, code: id.toUpperCase(), level: (i + 1) as 1 | 2 | 3, colour: "", range: `≈\u00a0${people(z.people05[id] ?? 0)}`, title: t(`sc_${id}`) })),
    });
    scrub.querySelectorAll("button").forEach((btn, i) => { btn.id = `ins-sc-${SCENARIO_IDS[i]}`; });
    if (!isHeadline(sc)) scrub.querySelector<HTMLElement>("button")?.setAttribute("tabindex", "0");
    lead = h("section", { class: "ins-answer ins-lead-gx" }, label,
      h("p", { class: "ins-big num" }, `${t("approx")}\u00a0${people(z.people05[sc])}`),
      h("p", { class: "ins-body" }, t("ins_zone_answer", { pct: nf(pct) })),
      scrub,
      h("div", { class: "ins-stats", role: "group", "aria-label": t("ins_area_counts", { sc: scTag }) },
        statBox(icon("M2.5 8 8 3.5 13.5 8M4 7v6.5h8V7M7 13.5v-3h2v3"), nf(z.buildings05[sc]), t("gx_of", { n: nf(z.buildings) }), t("gx_bld_short"))));
  }

  // ---- the clicked building -------------------------------------------------------------------------------------------
  let building: HTMLElement | null = null;
  if (ins.building) {
    const k = pointClass(ins, release, sc);
    building = section(t("ins_building"),
      h("p", { class: "ins-line" }, t("ins_bld_line", { h: nf(num(ins.building.h), 0), a: nf(num(ins.building.a)) })),
      k == null ? h("p", { class: "ins-line" }, t(k === null ? "ins_outside_model" : "ins_loading")) :
        h("p", { class: "ins-line" }, sw(depthText(release, k).colour),
          t("ins_bld_water", { d: depthText(release, k).range }), " · ", depthText(release, k).body));
  }

  // ---- the ~10 ha hexagon ---------------------------------------------------------------------------------------------
  let area: HTMLElement | null = null;
  if (pointMode && ins.hex && !lake) {
    const x = ins.hex;
    const p05 = num(x[`p_${sc}`]);
    const headline = num(x.buildings) === 0 ? t("ins_area_empty") : p05 > 0 ? t("ins_area_people", { p: people(p05) }) : t("ins_area_none");
    area = section(t("ins_area"),
      h("p", { class: "ins-lead" }, headline),
      h("dl", { class: "ins-kv" },
        h("div", {}, h("dt", {}, t("ins_buildings")), h("dd", { class: "num" }, nf(num(x.buildings)))),
        h("div", {}, h("dt", {}, t("ins_residents")), h("dd", { class: "num" }, `${t("approx")} ${people(num(x.people))}`)),
        x.rank_s2 !== undefined && num(x.p_s2) > 0 ? h("div", { title: t("ins_rank_note") }, h("dt", {}, t("ins_rank")), h("dd", { class: "num" }, nf(num(x.rank_s2)))) : null),
      h("table", { class: "ins-table" },
        h("caption", { class: "sr" }, t("ins_over05")),
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, ""), h("th", { scope: "col" }, t("ins_buildings")), h("th", { scope: "col" }, t("ins_residents")))),
        h("tbody", {}, ...ids.map((id) => h("tr", { class: id === sc ? "on" : undefined },
          h("th", { scope: "row", title: nameOf(release, id) }, scCode(id)), h("td", { class: "num" }, nf(num(x[`n_${id}`]))), h("td", { class: "num" }, `${t("approx")} ${people(num(x[`p_${id}`]))}`))))),
      h("p", { class: "note" }, t("ins_over05")));
  }

  // ---- the neighbourhood ------------------------------------------------------------------------------------------------
  let zone: HTMLElement | null = null;
  if (ins.zone && !lake) {
    const z = ins.zone;
    const pct = z.people ? Math.round((100 * z.people05[sc]) / z.people) : 0;
    const go = h("button", { type: "button", class: "ins-link" }, t("ins_zone_go"), " →");
    go.addEventListener("click", () => hd.zone(z));
    zone = section(pointMode ? `${t("ins_zone")} · ${z.name}` : t("ins_zone"),
      pointMode ? h("p", { class: "ins-line" }, t("ins_zone_people", { p: `${t("approx")} ${people(z.people)}`, q: people(z.people05[sc]), pct: nf(pct) })) : null,
      !pointMode ? h("table", { class: "ins-table" },
        h("caption", { class: "sr" }, t("ins_over05")),
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, ""), h("th", { scope: "col" }, t("ins_buildings")), h("th", { scope: "col" }, t("ins_residents")))),
        h("tbody", {}, ...ids.map((id) => h("tr", { class: id === sc ? "on" : undefined },
          h("th", { scope: "row", title: nameOf(release, id) }, scCode(id)), h("td", { class: "num" }, nf(z.buildings05[id] ?? 0)), h("td", { class: "num" }, `${t("approx")} ${people(z.people05[id] ?? 0)}`))))) : null,
      z.canopyPct !== null ? h("p", { class: "ins-line ins-quiet" }, t("ins_zone_canopy", { c: nf(z.canopyPct, 0), t: nf(z.treesHa ?? 0, 0) })) : null,
      pointMode && z.bbox ? go : null);
  }

  let bridge: HTMLElement | null = null;
  if (ins.bridge) {
    bridge = section(t("ins_bridge"), h("p", { class: "ins-line" }, [ins.bridge.name, ins.bridge.river, ins.bridge.road_name].filter(Boolean).join(" · ")),
      h("p", { class: "note" }, t("bridge_note")));
  }

  // ---- method and actions ----------------------------------------------------------------------------------------------
  const tagged = (basis: "observed" | "modelled" | "assumed", text: string): HTMLElement => {
    const fill = { observed: "100%", modelled: "50%", assumed: "0" }[basis];
    return h("li", {}, h("span", { class: "sq", "aria-hidden": "true" }, h("span", { class: "sq-fill", style: `width:${fill}` })), h("span", { class: "sr" }, `${t(`st_${basis}`)} : `), text);
  };
  const limits = h("button", { type: "button", class: "ins-link" }, t("ins_limits"), " →");
  limits.addEventListener("click", hd.limits);
  const share = h("button", { type: "button", class: "ins-action" }, icon("M6.5 9.5 9.5 6.5M7 4.5l1.5-1.5a2.5 2.5 0 0 1 3.5 3.5L10.5 8M9 11.5 7.5 13A2.5 2.5 0 0 1 4 9.5L5.5 8"), t(pointMode ? "ins_share" : "share"));
  share.addEventListener("click", hd.share);
  const method = h("details", { class: "fold ins-fold" }, h("summary", {}, t("ins_how")),
    h("div", { class: "fold-body" },
      h("ul", { class: "ins-src" }, tagged("modelled", t("ins_src_water")), tagged("assumed", t("ins_src_people")), tagged("observed", t("ins_src_bld")), tagged("assumed", t("ins_lake_assumed"))),
      h("p", { class: "note" }, t("caveat_short")),
      h("div", { class: "ins-actions" }, share, limits)));

  const more = h("button", { type: "button", class: "ins-more", "aria-expanded": String(detailsOpen), "aria-controls": "ins-details" },
    h("span", { class: "ins-i", "aria-hidden": "true" }, "i"), detailsOpen ? t("gx_less") : t("gx_more"));
  const details = h("div", { class: "ins-details", id: "ins-details", hidden: !detailsOpen }, place, building, area, zone, bridge, method);
  more.addEventListener("click", () => {
    detailsOpen = !detailsOpen;
    details.hidden = !detailsOpen;
    more.setAttribute("aria-expanded", String(detailsOpen));
    more.lastChild!.textContent = detailsOpen ? t("gx_less") : t("gx_more");
  });
  // the real map makes the same point at full scale: in close beside the place, then up over the whole area
  const fly = canFly && ins.at ? h("button", { type: "button", class: "ins-fly" }, icon("M5 3.5v9l7-4.5z"), t("gx_fly")) : null;
  fly?.addEventListener("click", hd.flyover);
  return h("div", { class: "ins" }, header, lead, h("div", { class: "ins-foot" }, fly, more), details);
}

/** One line for the mobile peek strip and the screen-reader announcement. */
export function insightSummary(ins: Insight, st: AppState, release: Release): string {
  const lake = ins.elev !== undefined && ins.elev !== null && ins.elev <= LAKE_FLOOR_DEM_M;
  if (!ins.at && ins.zone) return `${t("approx")} ${people(ins.zone.people05[st.scenario])} · ${t("stat_people")}`;
  if (lake) return t("ins_lake");
  const k = pointClass(ins, release, st.scenario);
  if (k === undefined) return t("ins_loading");
  if (k === null) return t("ins_outside_model");
  if (cardIds(st.scenario).every((id) => pointClass(ins, release, id) === 0)) return t("ins_dry_all");
  const d = depthText(release, k);
  return `${scCode(st.scenario)} · ${k === 0 ? t("ins_dry") : `${d.range} · ${d.body}`}`;
}

/**
 * The key fact at the clicked spot, for the flag beside the pin: a swatch and the depth band (this building's own
 * water when a building was clicked), plus the people count of the area on wide screens. Null while loading, on the
 * lake and outside the model. The flag is aria-hidden: the card and the announcement say the same.
 */
export function insightFlag(ins: Insight, st: AppState, release: Release, compact: boolean): HTMLElement | null {
  if (!ins.at) return null;
  const sc = st.scenario;
  const lake = ins.elev !== undefined && ins.elev !== null && ins.elev <= LAKE_FLOOR_DEM_M;
  if (lake) return null;
  const k = pointClass(ins, release, sc);
  if (k === null || k === undefined) return null;
  const d = depthText(release, k);
  const p05 = ins.hex ? num(ins.hex[`p_${sc}`]) : 0;
  return h("div", { class: "flag-in" },
    h("span", { class: "flag-sc" }, scCode(sc)),
    sw(d.colour),
    h("strong", { class: "num" }, k === 0 ? `< ${nf(0.1, 1)}\u00a0m` : d.range),
    !compact && p05 > 0 ? h("span", { class: "flag-ppl num" }, `≈\u00a0${people(p05)}`, h("span", { class: "flag-unit" }, "\u00a0" + t("flag_people"))) : null);
}
