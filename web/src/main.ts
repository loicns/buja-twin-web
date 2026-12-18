import "@fontsource-variable/manrope/wght.css";
import "@fontsource-variable/geist-mono/wght.css";
import "./style.css";
import { DATA_BASE } from "./config";
import { $, h } from "./dom";
import { calibrationStatus, loadPlaceRenders, loadRelease, scenarioIds, type Release, type ScenarioId, type Zone } from "./data";
import { applyStatic, getLang, nf, people, setCalibration, t, toggleLang } from "./i18n";
import type { MapApi, Pick, Props } from "./map";
import { defaultState, parseUrl, toUrl, type AppState } from "./state";
import { Collar } from "./ui/collar";
import { initChat } from "./ui/chat";
import { initIntro } from "./ui/intro";
import { forgetGauge, insightFlag, insightSummary, renderInsight, type Insight } from "./ui/insight";
import { renderLimits } from "./ui/limits";
import { buildPanel, type Panel } from "./ui/panel";
import { renderDepthKey, renderLabKey } from "./ui/depthkey";
import { previewSection } from "./ui/preview";
import { announce, renderSummary } from "./ui/summary";
import { initAnalytics, pageview, track } from "./analytics";
import { consent, initConsent } from "./ui/consent";
import { scName, validScenario } from "./scenario";
import { loadLab, validLab, type Lab, type LabState } from "./lab";
import { focusName, labSummary, renderLab } from "./ui/lab";
import { loadScreen, screenCredits, validScreen, type Screen, type ScreenState } from "./screen";
import { africaSummary, renderAfrica } from "./ui/africa";
import { validAction, type Place, type QueryAction } from "./place-model";
import { mountQuery, renderPlaceCard } from "./ui/places";

// MapLibre is about 1 MB: it loads in its own chunk, in parallel with the data, while the cover and panel paint.
const lazyMap = import("./map");

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const narrow = matchMedia("(max-width: 860px)");
const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
const hasWebGL2 = (): boolean => { try { return !!document.createElement("canvas").getContext("webgl2"); } catch { return false; } };
const webgl = hasWebGL2();
const lowEnd = !webgl || !!conn?.saveData;

function toast(text: string, ms = 3200): void {
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  window.clearTimeout(Number(el.dataset.timer));
  el.dataset.timer = String(window.setTimeout(() => { el.hidden = true; }, ms));
}

const namedZones = (release: Release) => release.zones.flatMap((z) => z.id == null ? [] : [{ id: `zone-${z.id}`, name: z.name, zone: z }]);

function showListOnly(release: Release, initial: AppState): void {
  const panel = $("panel");
  panel.dataset.sheet = "full";
  document.documentElement.classList.add("map-unavailable", "has-place-query");
  const overview = $("panel-overview");
  const zones = namedZones(release);
  let st = initial;
  let selected: string | null = initial.place;
  let renders: ReturnType<typeof loadPlaceRenders> | undefined;
  const fr = () => getLang() === "fr";
  function show(): void {
    const place = release.places.find((p) => p.id === selected);
    if (place) {
      overview.replaceChildren(renderPlaceCard(place, st.scenario, release.base, renders ??= loadPlaceRenders(release),
        () => { selected = null; show(); $("find-trigger").focus(); },
        () => {
          const q = new URLSearchParams({ release: release.catalog.version, s: st.scenario, place: place.id });
          void navigator.clipboard.writeText(`${location.origin}${location.pathname}?${q}`).then(() => toast(t("share_copied"))).catch(() => toast(t("share_failed")));
        }));
      return;
    }
    const rank = (z: Zone) => z.buildings05[st.scenario] ?? 0;
    const current = zones.find((z) => z.id === selected);
    const top = current ? [current.zone] : [...release.zones].filter((z) => rank(z) > 0)
      .sort((a, b) => rank(b) - rank(a)).slice(0, 3);
    const items = top.map((z) => {
      const label = `${z.name} · ${nf(rank(z))}`;
      if (current || z.id == null) return h("li", {}, label);
      const button = h("button", { class: "link-btn", type: "button" }, label);
      button.addEventListener("click", () => { selected = `zone-${z.id}`; show(); $("list-place-title").focus(); });
      return h("li", {}, button);
    });
    const back = h("button", { class: "link-btn", type: "button" }, fr() ? "Tous les quartiers" : "All areas");
    back.addEventListener("click", () => { selected = null; show(); $("list-place-title").focus(); });
    overview.replaceChildren(h("div", { class: "place-card" },
      h("h2", { id: "list-place-title", tabindex: -1 }, scName(release, st.scenario)),
      h("p", {}, fr() ? "Simulation · Aucune alerte officielle" : "Simulation · No official warning"),
      h("p", {}, fr() ? "Bâtiments modélisés sous 50 cm d’eau ou plus" : "Buildings modeled in 50 cm of water or more"),
      h("ul", {}, ...items), current ? back : null));
  }
  const query = mountQuery($("place-search"), {
    names: [...release.places, ...zones], places: release.places, scenarios: new Set(scenarioIds(release)),
    scenario: () => st.scenario, category: () => st.facilityCategory,
    apply: (action) => {
      if (action.type === "focus") selected = action.placeId;
      if (action.type === "scenario") st = { ...st, scenario: action.scenario };
      if (action.type === "filter") st = { ...st, facilityCategory: action.category };
      show();
    },
    clearFilter: () => { st = { ...st, facilityCategory: null }; query.refresh(); },
  });
  $("lang").addEventListener("click", () => { toggleLang(); query.refresh(); show(); });
  $("status").addEventListener("click", () => { renderLimits(release); $<HTMLDialogElement>("limits").showModal(); });
  $("limits-close").addEventListener("click", () => $<HTMLDialogElement>("limits").close());
  for (const id of ["lab-btn", "africa-btn", "share", "ask"]) { const el = document.getElementById(id); if (el) el.hidden = true; }
  show();
}

async function main(): Promise<void> {
  document.addEventListener("securitypolicyviolation", (e) => console.warn("CSP blocked:", e.effectiveDirective, e.blockedURI));
  const embed = document.documentElement.classList.contains("embed");
  const t0 = performance.now();
  if (!embed) {
    initAnalytics();
    initConsent();
    pageview();
    const q = new URLSearchParams(location.search);
    if (["s", "layers", "z", "view", "at", "lab", "africa"].some((k) => q.has(k))) track("deep_link_open");
  }
  applyStatic();
  const loading = $("loading");
  loading.textContent = t("loading_data");
  const dialog = $<HTMLDialogElement>("limits");
  const openLimits = (): void => { if (!dialog.open) dialog.showModal(); };
  const openLimitsTracked = (from: string): void => { if (!dialog.open) track("limits_opened", { from }); openLimits(); };

  let st: AppState = parseUrl(location.search, defaultState());
  const intro = initIntro({
    closed: () => { track("intro_dismissed"); document.getElementById("find-trigger")?.focus(); },
    how: () => openLimitsTracked("intro"),
  });

  // the basemap starts as soon as MapLibre is parsed; the flood layers are added when the release arrives
  const apiP: Promise<MapApi | null> = webgl ? lazyMap.then(({ createMap }) =>
    createMap({ state: st, reduceMotion, lowEnd, t })).catch((err) => { console.error(err); return null; }) : Promise.resolve(null);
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
  st = { ...st, scenario: validScenario(release, st.scenario), release: release.catalog.version };
  const labP = loadLab(release); // small JSON; only releases with a flood lab have one
  const screenP = loadScreen(release); // likewise for the Africa flood screen
  setCalibration(calibrationStatus(release.validation));
  applyStatic(); // the header chip and cover text follow the release's calibration status
  intro.fill(release);
  const availableMap = await apiP;
  if (!availableMap) { showListOnly(release, st); loading.hidden = true; return; }
  const api: MapApi = availableMap;
  api.attach(release);
  const lab: Lab | null = await labP;
  if (lab) api.attachLab(lab);
  const wantLab = lab && st.lab ? st.lab : null; // a shared lab link opens the lab once the panel is built
  const screen: Screen | null = await screenP;
  if (screen) api.attachScreen(screen);
  const wantAfrica = screen && st.africa ? st.africa : null; // likewise a shared Africa link
  st = { ...st, lab: null, africa: null };
  if (!wantAfrica) api.apply(st); // no screen to show: the map holds to the city
  loading.textContent = t("loading_map");

  const collar = new Collar(release);
  // on the Africa screen the bar under the map credits its global sources instead of the city's layers
  const renderCollar = (): void => collar.render(st, st.africa && screen ? screenCredits(screen, st.africa) : undefined);
  let selected: Props | null = null;
  let panel: Panel;
  let query: ReturnType<typeof mountQuery> | undefined;
  let renderIndex: ReturnType<typeof loadPlaceRenders> | undefined;

  const syncUrl = (): void => history.replaceState(null, "", toUrl(st, api.view()));
  const update = (next: AppState): void => {
    const changed = next.scenario !== st.scenario;
    st = next;
    api.apply(st);
    panel.refresh(st);
    query?.refresh();
    renderCollar();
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
      announce(t("announce_scenario", { name: scName(release, st.scenario), p: people(release.summary[st.scenario].people_ge_0p5m) }));
    }
  };
  const scenario = (id: ScenarioId): void => update({ ...st, scenario: id });

  // buildings only exist from zoom 13 (and the city overview is 12.3): say so on the map, with a one-click way in
  const hint = h("button", { type: "button", class: "map-hint", hidden: true });
  hint.addEventListener("click", () => api.map.easeTo({ zoom: 14.2, duration: reduceMotion ? 0 : 800 }));
  $("map").append(hint);
  const syncHint = (): void => {
    const preview = !!release.catalog.building_preview;
    hint.hidden = !st.threeD || !!st.africa || !st.layers.buildings.on || api.map.getZoom() >= (preview ? api.buildingZoom : 13);
    hint.textContent = `${t(preview ? "hint_each_building" : st.threeD ? "hint_buildings_3d" : "hint_buildings")} →`;
  };
  // ---- the panel's two views and, on phones, the sheet's detents -------------------------------------------------
  const panelEl = $("panel");
  const insEl = $("insight");
  const setSheet = (detent: "peek" | "open" | "half" | "full"): void => {
    panelEl.dataset.sheet = detent;
    panelEl.querySelectorAll(".ins-handle").forEach((el) => el.setAttribute("aria-expanded", String(detent !== "peek")));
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
    const card = ins.place
      ? renderPlaceCard(ins.place, st.scenario, release.base, renderIndex ??= loadPlaceRenders(release), closeInsight, () => void shareLink())
      : renderInsight(ins, st, release, {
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
    api.setFlag(ins.place ? null : insightFlag(ins, st, release, narrow.matches));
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
    st = { ...st, at: next.at, place: next.place?.id ?? (next.zone?.id != null && !next.at ? `zone-${next.zone.id}` : null) };
    api.apply(st);
    panelEl.dataset.view = "insight";
    $("panel-body").hidden = true;
    insEl.hidden = false;
    insEl.scrollTop = 0;
    api.select({ at: next.at ?? undefined, hex: next.hex ? String(next.hex.h3) : null, zone: next.zone ? { id: next.zone.id, name: next.zone.name } : null, building: next.building?.id ?? null });
    selected = next.place ? { kind: "facility", placeId: next.place.id } :
      { kind: next.building ? "building" : next.hex ? "hex" : "zone", ...(next.zone ? { neighbourhood: next.zone.name } : {}), ...(next.hex ?? {}), ...(next.building ?? {}) };
    if (narrow.matches && (first || panelEl.dataset.sheet === "peek" || panelEl.dataset.sheet === "open")) setSheet("half");
    renderIns();
    if (first && opts.history !== false) { history.pushState({ insight: 1 }, "", toUrl(st, api.view())); pushed = true; }
    else syncUrl();
    if (opts.focus) $("ins-title").focus({ preventScroll: true });
    announce(next.place?.name ?? t("ins_announce", { name: $("ins-title").textContent ?? "", water: insightSummary(next, st, release) }));
    if (next.at && !next.place) {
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
    st = { ...st, at: null, place: null };
    api.apply(st);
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
  const showZone = (z: Zone, history = true): void => {
    track("zone_selected", { zone: z.name });
    panel.current(z);
    openInsight({ at: null, zone: z, hex: null, building: null, bridge: null }, { focus: history, history });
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
  const showPlace = (place: Place, focus = true, history = true): void => {
    openInsight({ at: place.at, place, zone: null, hex: null, building: null, bridge: null }, { focus, history });
    const frame = (): void => {
      if (ins?.place !== place) return;
      api.map.easeTo({ center: place.at, zoom: Math.max(14.2, api.map.getZoom()), duration: reduceMotion ? 0 : 500 });
    };
    if (narrow.matches) window.setTimeout(frame, 320); else frame();
  };

  // ---- flood lab: a third panel view (experiments for the northern plain) ---------------------------------------------
  const labEl = $("labview");
  const labBtn = $("lab-btn");
  labBtn.hidden = !lab;
  const renderLabView = (): void => {
    if (!lab || !st.lab) return;
    const top = labEl.scrollTop;
    const active = document.activeElement;
    // keep keyboard focus on the same control across a re-render (its data-k and role are stable)
    const keep = active instanceof HTMLElement && labEl.contains(active) ? { k: active.dataset.k, cls: active.className, id: active.id } : null;
    const handle = h("button", { type: "button", class: "sheet-handle ins-handle", "aria-expanded": String(panelEl.dataset.sheet !== "peek"), "aria-controls": "labview" }, t("sheet_open"));
    handle.addEventListener("click", () => setSheet(panelEl.dataset.sheet === "half" ? "full" : "half"));
    const card = renderLab(lab, release, st.lab, { set: setLab, exit: exitLab, limits: () => openLimitsTracked("lab"), share: () => void shareLink() });
    labEl.replaceChildren(handle, card);
    labEl.scrollTop = top;
    if (keep) {
      const sel = keep.id ? `#${keep.id}` : keep.k ? `[data-k="${keep.k}"]` : null;
      (sel ? labEl.querySelector<HTMLElement>(sel) : null)?.focus({ preventScroll: true });
    }
    for (const el of [handle, card.querySelector<HTMLElement>(".ins-head")!]) dragSheet(el);
  };
  const showLabView = (on: boolean): void => {
    panelEl.dataset.view = on ? "lab" : "overview";
    $("panel-body").hidden = on;
    labEl.hidden = !on;
    labBtn.setAttribute("aria-pressed", String(on));
    syncMapKey();
  };
  function setLab(next: LabState): void {
    if (!lab) return;
    const prev = st.lab;
    const v = validLab(lab, next);
    st = { ...st, lab: v };
    api.apply(st);
    renderLabView();
    syncMapKey();
    syncUrl();
    if (prev?.focus !== v.focus) api.frameLab(v);
    if (prev && (prev.x !== v.x || prev.storm !== v.storm || prev.focus !== v.focus || prev.cmp !== v.cmp))
      track("lab_changed", { focus: v.focus, experiment: v.x, storm: v.storm, view: v.cmp });
    announce(labSummary(lab, v));
  }
  function enterLab(want: Partial<LabState> = {}, frame = true): void {
    if (!lab) return;
    track("lab_opened", { from: Object.keys(want).length ? "link" : "button" });
    if (ins) closeInsight();
    if (st.africa) { st = { ...st, africa: null }; showAfricaView(false); africaEl.replaceChildren(); renderCollar(); }
    st = { ...st, lab: validLab(lab, want) };
    showLabView(true);
    if (narrow.matches) setSheet("half");
    api.apply(st);
    renderLabView();
    api.outlineLab(st.lab!);
    if (frame) {
      // on phones the sheet moves first (a padding change stops a flight in progress), as for a neighbourhood
      if (!narrow.matches) api.frameLab(st.lab!);
      else window.setTimeout(() => { if (st.lab) { api.setBottomPadding(detentHeights().half); api.frameLab(st.lab); } }, 320);
    }
    syncUrl();
    $("lab-title").focus({ preventScroll: true });
    announce(labSummary(lab, st.lab!));
  }
  function exitLab(): void {
    if (!st.lab) return;
    st = { ...st, lab: null };
    showLabView(false);
    labEl.replaceChildren();
    api.clearFocus();
    api.apply(st);
    if (narrow.matches) setSheet("peek");
    syncUrl();
    labBtn.focus({ preventScroll: true });
  }
  labBtn.addEventListener("click", () => (st.lab ? exitLab() : enterLab()));

  // ---- Africa flood screen: a fourth panel view (open global river-flood data for the continent) ---------------------
  const africaEl = $("africaview");
  const africaBtn = $("africa-btn");
  africaBtn.hidden = !screen;
  const renderAfricaView = (): void => {
    if (!screen || !st.africa) return;
    const top = africaEl.scrollTop;
    const active = document.activeElement;
    const keep = active instanceof HTMLElement && africaEl.contains(active) ? { k: active.dataset.k, id: active.id, cls: active.classList[1] } : null;
    const handle = h("button", { type: "button", class: "sheet-handle ins-handle", "aria-expanded": String(panelEl.dataset.sheet !== "peek"), "aria-controls": "africaview" }, t("sheet_open"));
    handle.addEventListener("click", () => setSheet(panelEl.dataset.sheet === "half" ? "full" : "half"));
    const card = renderAfrica(screen, st.africa, {
      set: setAfrica, exit: () => exitAfrica(), city: toCity, limits: () => openLimitsTracked("africa"), share: () => void shareLink(),
    });
    africaEl.replaceChildren(handle, card);
    africaEl.scrollTop = top;
    if (keep) {
      const sel = keep.id ? `#${keep.id}` : keep.k ? `[data-k="${keep.k}"]` : keep.cls ? `.${keep.cls}` : null;
      (sel ? africaEl.querySelector<HTMLElement>(sel) : null)?.focus({ preventScroll: true });
    }
    for (const el of [handle, card.querySelector<HTMLElement>(".ins-head")!]) dragSheet(el);
  };
  const showAfricaView = (on: boolean): void => {
    panelEl.dataset.view = on ? "africa" : "overview";
    $("panel-body").hidden = on;
    africaEl.hidden = !on;
    africaBtn.setAttribute("aria-pressed", String(on));
    syncMapKey();
  };
  function setAfrica(next: ScreenState): void {
    if (!screen) return;
    const prev = st.africa;
    const v = validScreen(screen, next);
    st = { ...st, africa: v };
    api.apply(st);
    renderAfricaView();
    renderCollar();
    syncUrl();
    if (prev && (prev.rp !== v.rp || prev.ems !== v.ems || prev.ev !== v.ev)) track("africa_changed", { rp: v.rp, ems: v.ems, event: v.ev ?? "" });
    announce(africaSummary(screen, v));
  }
  function enterAfrica(want: Partial<ScreenState> = {}, frame = true): void {
    if (!screen) return;
    track("africa_opened", { from: Object.keys(want).length ? "link" : "button" });
    if (ins) closeInsight();
    if (st.lab) { st = { ...st, lab: null }; showLabView(false); labEl.replaceChildren(); api.clearFocus(); }
    st = { ...st, africa: validScreen(screen, want) };
    showAfricaView(true);
    if (narrow.matches) setSheet("half");
    api.apply(st);
    renderAfricaView();
    renderCollar();
    syncHint();
    if (frame) {
      if (!narrow.matches) api.frameAfrica();
      else window.setTimeout(() => { if (st.africa) { api.setBottomPadding(detentHeights().half); api.frameAfrica(); } }, 320);
    }
    syncUrl();
    $("africa-title").focus({ preventScroll: true });
    announce(africaSummary(screen, st.africa!));
  }
  function exitAfrica(focusBtn = true): void {
    if (!st.africa) return;
    st = { ...st, africa: null };
    showAfricaView(false);
    africaEl.replaceChildren();
    syncHint();
    api.apply(st); // flies back to the city and holds the map there again
    renderCollar();
    if (narrow.matches) setSheet("peek");
    syncUrl();
    if (focusBtn) africaBtn.focus({ preventScroll: true });
  }
  /** From the continent to the city that has a deep lab: its lab when the release has one. */
  function toCity(): void {
    track("africa_city_opened", { city: "bujumbura" });
    exitAfrica(false);
    if (lab) enterLab(); else api.home();
  }
  africaBtn.addEventListener("click", () => (st.africa ? exitAfrica() : enterAfrica()));
  api.onCity(toCity);

  const set3D = (on: boolean): void => { track("view_3d_toggled", { on }); st = { ...st, threeD: on }; api.set3D(on, st); panel.refresh(st); syncUrl(); syncHint(); };
  api.onToggle3D(set3D);
  // the water depth key sits on the map, bottom left above the scale (it left the panel to keep the panel short)
  const keyHost = document.createElement("div");
  keyHost.className = "maplibregl-ctrl dkey-host";
  api.map.addControl({ onAdd: () => keyHost, onRemove: () => keyHost.remove() }, "bottom-left");
  const syncMapKey = (): void => {
    keyHost.hidden = !!st.africa;
    // The assistant is grounded on city scenarios, not the experimental lab runs.
    const unsupportedChat = !!(st.lab || st.africa);
    $<HTMLButtonElement>("ask").disabled = unsupportedChat;
    $("ask").title = unsupportedChat ? t("lab_chat_unavailable") : t("chat_title");
    if (unsupportedChat) { $("chat").hidden = true; $("ask").setAttribute("aria-expanded", "false"); }
    if (lab && st.lab) $("summary").textContent = `${focusName(lab, st.lab.focus)}. ${labSummary(lab, st.lab)}. ${t("lab_badge")}.`;
    else if (!st.africa) renderSummary(release, st);
    if (lab && st.lab?.cmp === "diff") renderLabKey(keyHost, lab.diff_classes);
    else renderDepthKey(keyHost, release.catalog.depth_classes);
  };
  const mount = (): void => {
    syncMapKey();
    panel = buildPanel($("panel-overview"), release, st, {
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
    renderCollar();
    if (!st.lab && !st.africa) renderSummary(release, st);
    renderLimits(release);
    padForSheet();
    syncHint();
    query?.refresh();
  };
  // on phones the sheet's peek strip covers the bottom of the map: frame things above it
  const padForSheet = (): void => {
    const height = narrow.matches ? panelEl.offsetHeight : 0;
    api.setBottomPadding(height);
    $("map").style.setProperty("--sheet-obstruction", `${height}px`);
  };
  narrow.addEventListener("change", padForSheet);
  new ResizeObserver(padForSheet).observe(panelEl);
  mount();
  const zones = namedZones(release);
  const names = [...release.places, ...zones];
  const placeIds = new Set(names.map((p) => p.id));
  const scenarios = new Set(scenarioIds(release));
  const applyQuery = (action: QueryAction): void => {
    if (st.lab) exitLab();
    if (st.africa) exitAfrica(false);
    if (action.type === "scenario") { scenario(action.scenario); return; }
    if (action.type === "filter") {
      update({ ...st, facilityCategory: action.category });
      if ($("place-search").hidden) $("find-trigger").click();
      $("place-query-input").focus();
      return;
    }
    const place = release.places.find((p) => p.id === action.placeId);
    if (place) { showPlace(place); return; }
    const z = zones.find(({ id }) => id === action.placeId);
    if (z) showZone(z.zone);
  };
  const chat = initChat({
    state: () => st, view: () => api.view(), selected: () => selected, release: release.catalog.version,
    apply: (raw) => {
      const action = validAction(raw, placeIds, scenarios);
      if (!action || st.lab || st.africa) return false;
      applyQuery(action);
      return true;
    },
  });
  document.documentElement.classList.add("has-place-query");
  query = mountQuery($("place-search"), {
    names, places: release.places, scenarios, scenario: () => st.scenario, category: () => st.facilityCategory,
    apply: applyQuery, clearFilter: () => update({ ...st, facilityCategory: null }), ask: chat.ask,
  });
  padForSheet();

  api.onPick((pick, keyboard) => {
    // on the Africa screen a click picks a Copernicus mapping area (or clears the one picked)
    if (screen && st.africa) {
      const code = pick.event?.code ? String(pick.event.code) : null;
      if (code || st.africa.ev) setAfrica({ ...st.africa, ems: true, ev: code });
      return;
    }
    // in the lab a click picks one of its neighbourhoods (the water-height probe comes later)
    if (lab && st.lab) {
      const z = zoneOf(pick.zone);
      if (z && lab.focus.some((f) => f.id === z.id)) setLab({ ...st.lab, focus: `z${z.id}` });
      else toast(t("lab_pick_zone"));
      return;
    }
    if (pick.placeId) {
      const place = release.places.find((p) => p.id === pick.placeId);
      if (place) { showPlace(place, keyboard); return; }
    }
    track("feature_opened", { kind: pick.building ? "building" : pick.bridge ? "bridge" : pick.zone ? "zone" : "point" });
    openInsight(fromPick(pick), { focus: keyboard });
  });
  api.onHome(() => {
    if (ins) closeInsight();
    api.home();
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
  if (wantLab) enterLab(wantLab, !st.view);
  if (wantAfrica) enterAfrica(wantAfrica, !st.view);
  // a shared point (?at=): open its insight once the layers under it have drawn
  const pinnedPlace = !st.lab && !st.africa && st.place ? release.places.find((p) => p.id === st.place) : null;
  const pinnedZone = !st.lab && !st.africa && st.place ? zones.find((z) => z.id === st.place) : null;
  if (pinnedPlace) void api.ready.then(() => { if (st.place === pinnedPlace.id) showPlace(pinnedPlace, false, false); });
  else if (pinnedZone) void api.ready.then(() => { if (st.place === pinnedZone.id) showZone(pinnedZone.zone, false); });
  else if (!st.lab && !st.africa && st.at) {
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
    loading.hidden = true;
    track("map_loaded", { ms: Math.round(performance.now() - t0), low_end: lowEnd, webgl2: hasWebGL2(), three_d: st.threeD, lang: document.documentElement.lang });
  });
  // test hook for the camera module's demo tours (not in the interface yet): ?tour=north or ?tour=north-path
  const tour = new URLSearchParams(location.search).get("tour");
  if (tour) void Promise.all([api.ready, import("./tours")]).then(([, m]) => m.playDemo(api.map, tour));


  // header and footer
  $("lang").addEventListener("click", () => { toggleLang(); mount(); renderLabView(); renderAfricaView(); chat.rebuild(); consent.refresh(); track("language_changed", { lang: document.documentElement.lang }); });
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
    if (st.lab || st.africa) return; // the lab and the Africa screen have their own buttons
    const id = ({ "1": "s1", "2": "s2", "3": "s3" } as Record<string, ScenarioId>)[e.key];
    if (id) { e.preventDefault(); scenario(id); }
  });
}

void main();
