import "@fontsource-variable/manrope/wght.css";
import "@fontsource-variable/geist-mono/wght.css";
import "./style.css";
import { DATA_BASE } from "./config";
import { $, h } from "./dom";
import { calibrationStatus, loadRelease, type Release, type ScenarioId, type Zone } from "./data";
import { applyStatic, people, setCalibration, t, toggleLang } from "./i18n";
import type { MapApi, Pick, Props } from "./map";
import { defaultState, parseUrl, toUrl, type AppState } from "./state";
import { Collar } from "./ui/collar";
import { initChat } from "./ui/chat";
import { initIntro } from "./ui/intro";
import { forgetGauge, insightFlag, insightSummary, renderInsight, type Insight } from "./ui/insight";
import { renderLimits } from "./ui/limits";
import { buildPanel, type Panel } from "./ui/panel";
import { renderDepthKey } from "./ui/depthkey";
import { previewSection } from "./ui/preview";
import { announce, renderSummary } from "./ui/summary";
import { initAnalytics, pageview, track } from "./analytics";
import { consent, initConsent } from "./ui/consent";
import { scName, validScenario } from "./scenario";

// MapLibre is about 1 MB: it loads in its own chunk, in parallel with the data, while the cover and panel paint.
const lazyMap = import("./map");

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const narrow = matchMedia("(max-width: 860px)");
const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
const hasWebGL2 = (): boolean => { try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; } };
/** 3D is the default. Only a browser without WebGL2, or one with Data Saver on, starts flat ("3g" estimates and core
 *  counts were too blunt: they sent ordinary phones and connections to 2D). A link that asks for 2D (p=0) still gets it. */
const lowEnd = !hasWebGL2() || !!conn?.saveData;
/** Only low-end devices and slow or data-saving connections start in 2D; everyone else opens in 3D with buildings. */
const flatStart = lowEnd;

function toast(text: string, ms = 3200): void {
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  window.clearTimeout(Number(el.dataset.timer));
  el.dataset.timer = String(window.setTimeout(() => { el.hidden = true; }, ms));
}

/** "+2 300" / "−1 200": an explicit sign, both ways (a storm can flood a given area less than another). */
const signed = (d: number, fmt: (n: number) => string): string => `${d >= 0 ? "+" : "\u2212"}${fmt(Math.abs(d))}`;

async function main(): Promise<void> {
  document.addEventListener("securitypolicyviolation", (e) => console.warn("CSP blocked:", e.effectiveDirective, e.blockedURI));
  const embed = document.documentElement.classList.contains("embed");
  const t0 = performance.now();
  if (!embed) {
    initAnalytics();
    initConsent();
    pageview();
    const q = new URLSearchParams(location.search);
    if (["s", "layers", "z", "view", "at", "lab"].some((k) => q.has(k))) track("deep_link_open");
  }
  applyStatic();
  const loading = $("loading");
  loading.textContent = t("loading_data");
  const dialog = $<HTMLDialogElement>("limits");
  const openLimits = (): void => { if (!dialog.open) dialog.showModal(); };
  const openLimitsTracked = (from: string): void => { if (!dialog.open) track("limits_opened", { from }); openLimits(); };

  let st: AppState = parseUrl(location.search, defaultState());
  if (!st.view && flatStart) st = { ...st, threeD: false };

  let mapReady = false;
  const intro = initIntro({
    closed: () => { track("intro_dismissed"); document.querySelector<HTMLElement>("#zone-search, .seg[aria-checked=true]")?.focus(); if (mapReady) startHint(); },
    how: () => openLimitsTracked("intro"),
  });

  // the basemap starts as soon as MapLibre is parsed; the flood layers are added when the release arrives
  const apiP: Promise<MapApi> = lazyMap.then(({ createMap }) => createMap({ state: st, reduceMotion, lowEnd, t }));
  let release: Release;
  try {
    release = await loadRelease(st.release);
  } catch (err) {
    console.error(err);
    track("load_error", { stage: "release", ms: Math.round(performance.now() - t0) });
    const retry = h("button", { type: "button", class: "inline-link" }, t("retry"));
    retry.addEventListener("click", () => location.reload());
    // in development, say which data address failed (the usual cause: a local data server that is not running)
    loading.replaceChildren(t("error"), import.meta.env.DEV ? ` (${DATA_BASE})` : "", retry);
    return;
  }
  st = { ...st, scenario: validScenario(release, st.scenario) }; // a link may name a scenario this release lacks
  setCalibration(calibrationStatus(release.validation));
  applyStatic(); // the header chip and cover text follow the release's calibration status
  intro.fill(release);
  const api = await apiP;
  api.attach(release);
  loading.textContent = t("loading_map");

  const collar = new Collar(release);
  let selected: Props | null = null;
  let panel: Panel;

  const syncUrl = (): void => history.replaceState(null, "", toUrl(st, api.view()));
  const update = (next: AppState): void => {
    const changed = next.scenario !== st.scenario;
    st = next;
    api.apply(st);
    panel.refresh(st);
    collar.render(st);
    renderSummary(release, st);
    syncUrl();
    syncHint();
    renderIns();
    if (changed) {
      track("scenario_changed", { scenario: st.scenario });
      // an open card on a point needs the depth of a newly picked matrix cell (read on demand, one archive per cell)
      const open = ins;
      if (open?.at && open.depth && open.depth[st.scenario] === undefined) {
        const at = open.at, sc = st.scenario;
        void api.depthAt(at[0], at[1], [sc]).then((d) => { if (ins === open && open.depth) { open.depth[sc] = d[sc] ?? null; renderIns(); } });
      }
      const delta = compareDelta();
      announce(`${t("announce_scenario", { name: scName(release, st.scenario), p: people(release.summary[st.scenario].people_ge_0p5m) })} ${delta}`.trim());
      if (delta) toast(delta, 6000);
      if (hintOn || !seenCompare()) { hintOn = false; markCompare(); placeHint(); }
    }
  };
  const scenario = (id: ScenarioId): void => update({ ...st, scenario: id });

  // ---- guided comparison: one tip under the storm buttons (once), then the change against S1 after each switch ------
  const COMPARE_KEY = "bft:compare:v1";
  const seenCompare = (): boolean => { try { return !!localStorage.getItem(COMPARE_KEY); } catch { return true; } };
  const markCompare = (): void => { try { localStorage.setItem(COMPARE_KEY, new Date().toISOString().slice(0, 10)); } catch { /* blocked */ } };
  let hintOn = false;
  const placeHint = (): void => {
    document.querySelectorAll(".compare-hint").forEach((e) => e.remove());
    if (!hintOn) return;
    for (const anchor of document.querySelectorAll(".scenario-segs, .sheet-segs")) {
      const close = h("button", { type: "button", class: "compare-x", "aria-label": t("compare_close"), title: t("compare_close") }, "×");
      close.addEventListener("click", () => { hintOn = false; markCompare(); placeHint(); });
      anchor.after(h("p", { class: "compare-hint", role: "note" }, h("span", {}, t("compare_hint")), close));
    }
  };
  function startHint(): void {
    if (embed || seenCompare() || st.at || hintOn) return;
    window.setTimeout(() => { if (!seenCompare() && !ins) { hintOn = true; placeHint(); } }, 1500);
  }
  /** "+X people, +Y buildings in over 0.5 m vs S1", for the open neighbourhood or else the city; empty on S1. */
  const compareDelta = (): string => {
    const sc = st.scenario;
    if (sc === "s1") return "";
    const z = ins?.zone;
    const dp = z ? z.people05[sc] - z.people05.s1 : release.summary[sc].people_ge_0p5m - release.summary.s1.people_ge_0p5m;
    const db = z ? z.buildings05[sc] - z.buildings05.s1 : release.summary[sc].buildings_ge_0p5m - release.summary.s1.buildings_ge_0p5m;
    return t("compare_delta", { where: z ? z.name : t("compare_city"), dp: signed(dp, people), db: signed(db, people) }); // same rounding for both
  };
  // buildings only exist from zoom 13 (and the city overview is 12.3): say so on the map, with a one-click way in
  const hint = h("button", { type: "button", class: "map-hint", hidden: true });
  hint.addEventListener("click", () => api.map.easeTo({ zoom: 14.2, duration: reduceMotion ? 0 : 800 }));
  $("map").append(hint);
  const syncHint = (): void => {
    const preview = !!release.catalog.building_preview;
    hint.hidden = !st.layers.buildings.on || api.map.getZoom() >= (preview ? api.buildingZoom : 13);
    hint.textContent = `${t(preview ? "hint_each_building" : st.threeD ? "hint_buildings_3d" : "hint_buildings")} →`;
  };
  // ---- the panel's two views and, on phones, the sheet's detents -------------------------------------------------
  const panelEl = $("panel");
  const insEl = $("insight");
  const setSheet = (detent: "peek" | "open" | "half" | "full"): void => {
    panelEl.dataset.sheet = detent;
    insEl.querySelector(".ins-handle")?.setAttribute("aria-expanded", String(detent !== "peek"));
    requestAnimationFrame(padForSheet);
  };
  const sheetPeek = (): void => { if (narrow.matches && panelEl.dataset.sheet !== "peek") { if (panelEl.dataset.view === "overview") panelEl.querySelector<HTMLButtonElement>(".sheet-handle")?.click(); else setSheet("peek"); } };

  // ---- area insight: a click or tap anywhere, or a neighbourhood from search and the top five -------------------------
  let ins: Insight | null = null;
  let pushed = false;           // the browser history entry we added when the card opened (Back closes it)
  let returnFocus: HTMLElement | null = null;
  const zoneOf = (p: Props | null): Zone | null => (p ? release.zones.find((z) => (p.id !== undefined ? z.id === Number(p.id) : z.name === p.name)) ?? null : null);
  const renderIns = (): void => {
    if (!ins) return;
    const top = insEl.scrollTop;
    // a re-render (depth arrived, scenario or language changed) must not drop keyboard focus
    const active = document.activeElement;
    const keep = active instanceof HTMLElement && insEl.contains(active) ? (active.id || "ins-title") : null;
    const handle = h("button", { type: "button", class: "sheet-handle ins-handle", "aria-expanded": String(panelEl.dataset.sheet !== "peek"), "aria-controls": "insight" }, t("sheet_open"));
    handle.addEventListener("click", () => setSheet(panelEl.dataset.sheet === "half" ? "full" : panelEl.dataset.sheet === "full" ? "half" : "half"));
    const card = renderInsight(ins, st, release, {
      back: () => closeInsight(),
      home: () => api.home(),
      scenario,
      zone: showZone,
      limits: () => openLimitsTracked("insight"),
      share: () => void shareLink(),
      flyover: () => { if (ins?.at) api.flyOver(ins.at, st.threeD); },
    }, Math.max(260, Math.min(360, (insEl.clientWidth || panelEl.clientWidth || 360) - 32)), narrow.matches);
    insEl.replaceChildren(handle, card);
    insEl.scrollTop = top;
    if (keep) document.getElementById(keep)?.focus({ preventScroll: true });
    api.setFlag(insightFlag(ins, st, release, narrow.matches));
    // the sheet follows the finger from the handle or the header, then settles on the nearest detent (or the next one
    // in the direction of a quick flick); the handle button is the non-drag way (WCAG 2.5.7)
    const head = card.querySelector<HTMLElement>(".ins-head")!;
    for (const el of [handle, head]) dragSheet(el);
  };
  const detentHeights = (): Record<"peek" | "half" | "full", number> => {
    const stage = $("stage").clientHeight;
    return { peek: 128, half: Math.round(stage * 0.56), full: stage - 48 };
  };
  function dragSheet(el: HTMLElement): void {
    let y0 = 0, h0 = 0, t0 = 0, last = 0, lastT = 0, active = false;
    el.addEventListener("pointerdown", (e) => {
      if (!narrow.matches || (e.target as Element).closest("button:not(.ins-handle)")) return;
      active = true; y0 = last = e.clientY; t0 = lastT = performance.now(); h0 = panelEl.offsetHeight;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!active) return;
      const H = detentHeights();
      if (Math.abs(e.clientY - y0) > 4) panelEl.classList.add("dragging");
      panelEl.style.height = `${Math.max(H.peek - 24, Math.min(H.full, h0 - (e.clientY - y0)))}px`;
      last = e.clientY; lastT = performance.now();
    });
    const end = (e: PointerEvent): void => {
      if (!active) return;
      active = false;
      const moved = Math.abs(e.clientY - y0);
      panelEl.classList.remove("dragging");
      const hNow = panelEl.offsetHeight;
      panelEl.style.height = "";
      if (moved < 6) return; // a tap: the handle's own click handles it
      const v = (last - y0) / Math.max(1, lastT - t0); // px/ms, positive = down
      const H = detentHeights();
      const order: ("peek" | "half" | "full")[] = ["peek", "half", "full"];
      let pick = order.reduce((a, b) => (Math.abs(H[b] - hNow) < Math.abs(H[a] - hNow) ? b : a));
      if (Math.abs(v) > 0.5) {
        const i = order.indexOf(panelEl.dataset.sheet as "peek" | "half" | "full");
        pick = order[Math.min(2, Math.max(0, (i < 0 ? 1 : i) + (v < 0 ? 1 : -1)))];
      }
      setSheet(pick);
      keepPinVisible();
    };
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  }
  const openInsight = (next: Insight, opts: { focus: boolean; history?: boolean }): void => {
    const first = !ins;
    if (first) returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    ins = next;
    st = { ...st, at: next.at };
    panelEl.dataset.view = "insight";
    $("panel-body").hidden = true;
    insEl.hidden = false;
    insEl.scrollTop = 0;
    api.select({ at: next.at ?? undefined, hex: next.hex ? String(next.hex.h3) : null, zone: next.zone ? { id: next.zone.id, name: next.zone.name } : null, building: next.building?.id ?? null });
    selected = { kind: next.building ? "building" : next.hex ? "hex" : "zone", ...(next.zone ? { neighbourhood: next.zone.name } : {}), ...(next.hex ?? {}), ...(next.building ?? {}) };
    if (narrow.matches && (first || panelEl.dataset.sheet === "peek" || panelEl.dataset.sheet === "open")) setSheet("half");
    renderIns();
    if (first && opts.history !== false) { history.pushState({ insight: 1 }, "", toUrl(st, api.view())); pushed = true; }
    else syncUrl();
    if (opts.focus) $("ins-title").focus({ preventScroll: true });
    announce(t("ins_announce", { name: $("ins-title").textContent ?? "", water: insightSummary(next, st, release) }));
    if (next.at) {
      const at = next.at;
      const timeout = new Promise<null>((r) => window.setTimeout(() => r(null), 5000));
      void Promise.all([Promise.race([api.depthAt(at[0], at[1], [st.scenario]), timeout]), Promise.race([api.elevationAt(at[0], at[1]), timeout])]).then(([depth, elev]) => {
        if (ins !== next) return; // replaced meanwhile
        next.depth = depth ?? { s1: null, s2: null, s3: null };
        next.elev = elev;
        // a fast click can land before the neighbourhood and hexagon tiles have drawn: look again now
        if (!next.zone || !next.hex) {
          const again = api.pickAt(at);
          next.zone ??= zoneOf(again.zone);
          next.hex ??= again.hex;
          api.select({ at, hex: next.hex ? String(next.hex.h3) : null, zone: next.zone ? { id: next.zone.id, name: next.zone.name } : null, building: next.building?.id ?? null });
        }
        renderIns();
        announce(t("ins_announce", { name: $("ins-title").textContent ?? "", water: insightSummary(next, st, release) }));
      });
    }
    keepPinVisible();
  };
  const closeInsight = (fromHistory = false): void => {
    if (!ins) return;
    ins = null;
    st = { ...st, at: null };
    api.select(null);
    panel.current(null);
    insEl.replaceChildren();
    forgetGauge(); // frees the 3D shot's WebGL context
    insEl.hidden = true;
    $("panel-body").hidden = false;
    panelEl.dataset.view = "overview";
    selected = null;
    if (narrow.matches) setSheet("peek");
    if (pushed && !fromHistory) { pushed = false; history.back(); } else { pushed = false; syncUrl(); }
    if (returnFocus && document.contains(returnFocus) && !returnFocus.closest("#insight")) returnFocus.focus({ preventScroll: true });
  };
  window.addEventListener("popstate", () => { if (ins) { pushed = false; closeInsight(true); } });
  // keep the pin (and its flag) in view: above the sheet on phones, away from the edges on wide screens. The camera only
  // pans, never zooms or tilts, and only when the point would otherwise be hidden or cut off.
  const keepPinVisible = (): void => {
    if (!ins?.at) return;
    const at = ins.at;
    window.setTimeout(() => { // after the sheet's height transition
      const box = api.map.getContainer();
      const p = api.map.project(at);
      const bottom = narrow.matches ? box.clientHeight - panelEl.offsetHeight : box.clientHeight;
      const out = p.y > bottom - 40 || p.y < 64 || p.x < 56 || p.x > box.clientWidth - 150;
      if (out) api.map.easeTo({ center: at, padding: { top: 0, left: 0, right: 0, bottom: narrow.matches ? panelEl.offsetHeight : 0 }, duration: reduceMotion ? 0 : 450 });
    }, narrow.matches ? 300 : 0);
  };
  const fromPick = (pick: Pick): Insight => ({ at: pick.at, zone: zoneOf(pick.zone), hex: pick.hex, building: pick.building, bridge: pick.bridge });
  const showZone = (z: Zone): void => {
    track("zone_selected", { zone: z.name });
    panel.current(z);
    openInsight({ at: null, zone: z, hex: null, building: null, bridge: null }, { focus: true });
    sheetPeek();
    if (!narrow.matches) { api.focusZone(z); return; }
    // On phones the sheet moves first: setting the map padding stops a camera flight in progress, so fly only after the
    // sheet's moves (and unless the card was closed meanwhile). The padding is the lowered sheet's known height, not a
    // measurement, which could catch it mid-transition.
    window.setTimeout(() => {
      if (ins?.zone !== z) return;
      api.setBottomPadding(detentHeights().peek);
      api.focusZone(z);
    }, 320);
  };

  const set3D = (on: boolean): void => { track("view_3d_toggled", { on }); st = { ...st, threeD: on }; api.set3D(on, st); panel.refresh(st); syncUrl(); syncHint(); };
  api.onToggle3D(set3D);
  // the water depth key sits on the map, bottom left above the scale (it left the panel to keep the panel short)
  const keyHost = document.createElement("div");
  keyHost.className = "maplibregl-ctrl dkey-host";
  api.map.addControl({ onAdd: () => keyHost, onRemove: () => keyHost.remove() }, "bottom-left");
  const mount = (): void => {
    renderDepthKey(keyHost, release.catalog.depth_classes);
    panel = buildPanel($("panel-body"), release, st, {
      scenario,
      layer: (id, on) => { track("layer_toggled", { layer: id, on }); update({ ...st, layers: { ...st.layers, [id]: { ...st.layers[id], on } } }); },
      opacity: (id, v) => { st = { ...st, layers: { ...st.layers, [id]: { ...st.layers[id], opacity: v } } }; api.apply(st); },
      zone: showZone,
      zoomTo: (z) => api.map.easeTo({ zoom: z, duration: reduceMotion ? 0 : 600 }),
      limits: () => openLimitsTracked("panel"),
      intro: () => intro.open(),
    }, previewSection(api));
    panel.zoom(api.map.getZoom());
    renderIns();
    api.localize(t);
    collar.render(st);
    renderSummary(release, st);
    renderLimits(release);
    padForSheet();
    syncHint();
    placeHint();
  };
  // on phones the sheet's peek strip covers the bottom of the map: frame things above it
  const padForSheet = (): void => {
    api.setBottomPadding(narrow.matches ? panelEl.offsetHeight : 0);
  };
  narrow.addEventListener("change", padForSheet);
  mount();
  const chat = initChat({ state: () => st, view: () => api.view(), selected: () => selected });

  api.onPick((pick, keyboard) => {
    track("feature_opened", { kind: pick.building ? "building" : pick.bridge ? "bridge" : pick.zone ? "zone" : "point" });
    openInsight(fromPick(pick), { focus: keyboard });
  });
  api.onPinClick(() => closeInsight());
  // the flag brings the full card into view
  api.onFlagClick(() => {
    if (!ins) return;
    if (narrow.matches) setSheet("full"); else insEl.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
    $("ins-title").focus({ preventScroll: true });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !ins || dialog.open) return;
    if (e.target instanceof Element && e.target.closest("input, textarea, #chat")) return;
    closeInsight();
  });
  // a shared point (?at=): open its insight once the layers under it have drawn
  if (st.at) {
    const at = st.at;
    void api.ready.then(() => window.setTimeout(() => openInsight(fromPick(api.pickAt(at)), { focus: false, history: false }), 300));
  }
  api.onCursor((at) => collar.cursor(at, api.elevationAt));
  async function shareLink(): Promise<void> {
    syncUrl();
    const link = location.href;
    track("share_clicked", { method: narrow.matches && typeof navigator.share === "function" ? "native" : "copy" });
    try {
      if (narrow.matches && navigator.share) await navigator.share({ title: document.title, url: link });
      else { await navigator.clipboard.writeText(link); toast(t("share_copied")); }
    } catch (err) {
      if ((err as DOMException)?.name !== "AbortError") toast(t("share_failed"));
    }
  }
  let moveTimer = 0;
  api.onMoveEnd(() => { window.clearTimeout(moveTimer); moveTimer = window.setTimeout(syncUrl, 300); panel.zoom(api.map.getZoom()); syncHint(); });
  void api.ready.then(() => {
    loading.hidden = true; mapReady = true; if (!intro.isOpen()) startHint();
    track("map_loaded", { ms: Math.round(performance.now() - t0), low_end: lowEnd, webgl2: hasWebGL2(), three_d: st.threeD, lang: document.documentElement.lang });
  });
  // test hook for the camera module's demo tours (not in the interface yet): ?tour=north or ?tour=north-path
  const tour = new URLSearchParams(location.search).get("tour");
  if (tour) void Promise.all([api.ready, import("./tours")]).then(([, m]) => m.playDemo(api.map, tour));
  if (lowEnd && !st.view && !embed) window.setTimeout(() => toast(t("no3d")), 1500);

  // header and footer
  $("lang").addEventListener("click", () => { toggleLang(); mount(); chat.rebuild(); consent.refresh(); track("language_changed", { lang: document.documentElement.lang }); });
  $("status").addEventListener("click", () => openLimitsTracked("status"));
  $("collar-sources").addEventListener("click", () => openLimitsTracked("sources"));
  $("limits-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => { if (e.target === dialog) dialog.close(); });
  $("ask").addEventListener("click", () => { if (!$("chat").hidden) sheetPeek(); });
  $("share").addEventListener("click", () => void shareLink());

  // 1, 2, 3 switch scenario while focus is on the map or in the panel (never while typing; WCAG 2.1.4)
  $("stage").addEventListener("keydown", (e) => {
    const el = e.target as HTMLElement;
    if (e.altKey || e.ctrlKey || e.metaKey || el.closest("input, textarea, select, [contenteditable], #chat")) return;
    const id = ({ "1": "s1", "2": "s2", "3": "s3" } as Record<string, ScenarioId>)[e.key];
    if (id) { e.preventDefault(); scenario(id); }
  });
}

void main();
