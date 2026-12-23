/** The design studio: one 2 km zone, drawn objects, a draft on the graphics card and the full model on this Mac. */
import { strToU8, zipSync } from "fflate";
import { h, $ } from "../dom";
import { button, dialog, forcing, icon, lang, notify, num, scenarioName, t } from "../city/interface";
import { SCENARIOS, time } from "../city/records";
import { NoWebGpu, STEP_MIN, STORMS, type Design, type Edit, type EditKind, type StormData, type StormId, type ZoneData, type ZoneEngine, type ZoneEntry, type ZoneRun } from "./contract";
import { buildDesign, designId } from "./design";
import { createEngine } from "./engine";
import { loadIndex, loadStorm, loadZone } from "./load";
import { addZone, runnerHealth, verify } from "./runner";
import { loadAssets } from "./ui-assets";
import { example, EXAMPLE_ZONE, secondIdea } from "./ui-demo";
import { drawing, type Drawing } from "./ui-draw";
import { cellAt, cellCentre, centre, densify, footprint, lineLength, strip, type Point } from "./ui-geo";
import { copyEdits, History, isRing, KINDS, newId, nextName } from "./ui-model";
import { amounts, designPanel, kindName, probePanel, resultsPanel } from "./ui-panels";
import { picker } from "./ui-picker";
import { asciiGrid, csv, DURATIONS, fileName, geoJson, LABEL, LABEL_EN, LABEL_FR, PRJ, projectFile, readProject, type Project } from "./ui-project";
import { printSheet } from "./ui-report";
import { createZoneScene, type Hit, type Layer, type ZoneScene } from "./ui-scene";
import { agreement, balanceShare, between, depthAt, depthGrid, houseDepth, largestRise, moved, summary, touched, type Agreement, type Change, type Summary } from "./ui-stats";
import { allProjects, removeProject, saveProject } from "./ui-store";
import { peakFrame } from "./ui-water";
import "../city/style.css";
import "./ui-style.css";

const base = (import.meta.env.VITE_CITY_URL || "/city-data").replace(/\/$/, "");
const small = matchMedia("(max-width:820px)");
type View = "before" | "after" | "change";
type Source = ZoneRun["source"];
interface Job {kind: "draft" | "full"; text: string; share: number | null; stop: AbortController}
const message = (e: unknown) => e instanceof Error ? e.message : String(e);
const aborted = (e: unknown) => e instanceof DOMException && e.name === "AbortError";

let zones: ZoneEntry[] = [], engine: ZoneEngine | null = null, noGpu = "", runner: {solver: string; cores: number; message?: string} | null = null;
let leave: (() => void) | undefined;

// ---- Page ------------------------------------------------------------------------------------------------------
document.documentElement.lang = lang;
document.title = "Buja Flood Twin · " + t("Atelier", "Studio");
const home = h("a", {id: "brand", href: "/?lang=" + lang, title: t("Revenir à la vue de la ville", "Back to the city view")}, icon("logo"), h("b", {}, "Buja Flood Twin"), h("span", {}, t("Atelier", "Studio")));
const header = h("header", {}, home, h("div", {id: "place"}), h("div", {id: "actions"},
  button("zones", t("Zones", "Zones"), "places", true), button("projects", t("Projets", "Projects"), "layers", true),
  button("guide", t("Guide", "Guide"), "tour", true), button("export", t("Exporter", "Export"), "download", true),
  h("a", {id: "city-link", href: "/?lang=" + lang}, icon("back"), h("span", {}, t("Vue de la ville", "City view"))), button("language", lang === "en" ? "FR" : "EN")));
const main = h("div", {id: "body"}), foot = h("div", {id: "status"});
$("city").replaceChildren(header, main, foot, h("dialog", {id: "dialog", "aria-labelledby": "dialog-title"}));
const method = button("method", t("Méthode et limites", "Method and limits"), "info", true);
method.onclick = methods;
foot.append(h("span", {}, t("Scénario modélisé, sans valeur d’alerte officielle. Le calcul rapide est une esquisse : les cellules de 5 m n’ajoutent aucun détail de levé, le relief vient d’un produit satellite à 30 m.",
  "Modelled scenario, not an official warning. Draft results are a sketch: 5 m cells do not add survey detail, the terrain comes from a 30 m satellite product.")), method);
$("language").onclick = () => {
  try { localStorage.setItem("lang", lang === "en" ? "fr" : "en"); } catch { /* the address carries it */ }
  const url = new URL(location.href); url.searchParams.set("lang", lang === "en" ? "fr" : "en"); location.assign(url);
};
$("zones").onclick = () => { void showPicker(); };
const inZone = (on: boolean) => { for (const id of ["zones", "projects", "guide", "export"]) $(id).hidden = !on; };

function methods() {
  const p = (fr: string, en: string) => h("p", {}, t(fr, en));
  dialog(t("Méthode et limites", "Method and limits"),
    p("Une zone est un carré de 2 km calculé avec des cellules de 5 m. La ville entière n’est jamais recalculée.", "A zone is a 2 km square computed with 5 m cells. The whole city is never recomputed."),
    p("Esquisse : calcul rapide sur la carte graphique de cet ordinateur. Vérification : modèle complet SFINCS, sur ce Mac.", "Draft: a fast calculation on this computer’s graphics card. Verification: the full SFINCS model, on this Mac."),
    p("L’eau aux bords de la zone vient du calcul de la ville déjà terminé et ne réagit pas au dessin. Près des bords, les résultats sont moins fiables.", "Water at the edges of the zone comes from the finished city run and does not react to the drawing. Results near the zone’s edge are less reliable."),
    p("Le relief vient d’un produit satellite à 30 m. Les cellules de 5 m n’ajoutent aucun détail de levé. Un projet réel demande un levé de terrain.", "The terrain comes from a 30 m satellite product. 5 m cells do not add survey detail. A real project needs a ground survey."),
    p("Une cellule est comptée si elle est à terre et calculée. Un bâtiment est compté si l’eau atteint le seuil sur une cellule qu’il couvre. Les bâtiments existants n’arrêtent pas l’eau dans le calcul.", "A cell counts when it is computed land. A building counts when water reaches the threshold on a cell it covers. Existing buildings do not block water in the calculation."),
    p("Les pluies et niveaux du lac sont des scénarios. Aucun résultat n’est calibré sur une inondation mesurée. Rien ici ne vaut alerte officielle.", "Rain and lake levels are scenarios. No result is calibrated against a measured flood. Nothing here is an official warning."));
}

// ---- First screen ----------------------------------------------------------------------------------------------
async function showPicker(failed?: string) {
  leave?.(); leave = undefined;
  inZone(false);
  $("place").replaceChildren();
  history.replaceState(null, "", location.pathname + "?lang=" + lang);
  main.replaceChildren(h("div", {class: "wait"}, h("span", {}, t("Ouverture de l’atelier", "Opening the studio")), h("progress", {})));
  let projects: Project[] = [];
  try { zones = await loadIndex(base); } catch (e) { failed ??= t("Aucune zone n’est prête sur cet ordinateur. ", "No zone is ready on this computer. ") + message(e); zones = []; }
  try { projects = await allProjects(); } catch { failed ??= t("Ce navigateur ne permet pas d’enregistrer les projets.", "This browser cannot save projects."); }
  runner = await runnerHealth();
  main.replaceChildren(picker({base, zones, projects, runner: !!runner, failed,
    open: (zone, project) => { void openZone(zone, project); },
    example: zones.some(z => z.id === EXAMPLE_ZONE) ? () => { void openZone(EXAMPLE_ZONE, "example"); } : undefined,
    async create(name, west, north, busy) {
      const made = await addZone({fr: name, en: name}, west, north);
      busy(t("Zone prête.", "Zone ready."));
      zones = await loadIndex(base);
      await openZone(made.id);
    }}));
}

// ---- One zone --------------------------------------------------------------------------------------------------
async function openZone(id: string, wanted?: string) {
  leave?.();
  const gone = new AbortController();
  let release = () => {};
  leave = () => { gone.abort(); release(); };
  const wait = h("div", {class: "wait"}, h("span", {}, t("Chargement de la zone", "Loading the zone")), h("progress", {}));
  main.replaceChildren(wait);
  try {
    const stage = h("div", {id: "stage"}), data = await loadZone(base, id), assets = await loadAssets(base, data.zone, gone.signal);
    if (gone.signal.aborted) return;
    const view = h("section", {id: "view"}, stage);
    main.replaceChildren(view, wait);
    const scene = await createZoneScene(stage, data, assets, t("Zone en 3D", "Zone in 3D"), gone.signal);
    if (gone.signal.aborted) { scene.dispose(); return; }
    release = () => scene.dispose();
    const stored = (await allProjects().catch(() => [])).filter(p => p.zone === id);
    let project = wanted === "example" ? undefined : stored.find(p => p.id === wanted) ?? stored[0];
    if (wanted === "example") {
      const ready = example();
      project = {...blank(id), name: ready.name, edits: ready.edits, storm: ready.storm, minutes: ready.minutes};
      const same = [designId(ready.edits), designId(secondIdea())], old = stored.find(p => p.name === ready.name && same.includes(designId(p.edits)));
      if (old) project = {...old, edits: ready.edits, storm: ready.storm, minutes: ready.minutes};
    }
    release = studio(view, data, scene, project ?? blank(id), wanted === "example");
    wait.remove();
  } catch (e) {
    if (gone.signal.aborted) return;
    console.error(e);
    const again = button("retry", t("Réessayer", "Try again"), "reset", true), back = button("go-back", t("Choisir une autre zone", "Choose another zone"), "back", true);
    again.onclick = () => { void openZone(id, wanted); };
    back.onclick = () => { void showPicker(); };
    main.replaceChildren(h("div", {class: "wait failed"}, h("b", {}, t("La zone n’a pas pu être ouverte.", "The zone could not be opened.")), h("span", {}, message(e)), h("div", {class: "buttons"}, again, back)));
  }
}
const now = () => new Date().toISOString();
const blank = (zone: string): Project => ({id: newId(), name: t("Projet sans titre", "Untitled project"), zone, edits: [], storm: "s2", minutes: 360, created: now(), updated: now()});

function studio(view: HTMLElement, data: ZoneData, scene: ZoneScene, project: Project, guided: boolean): () => void {
  const {zone} = data, stop = new AbortController(), on = {signal: stop.signal}, houses = scene.houses;
  let work = new History(project.edits), selected: string | null = null;
  let design: Design = buildDesign(data, work.edits), key = designId(work.edits), changedCells = touched(data.ground, design.ground);
  const plain = buildDesign(data, []);
  const runs = new Map<string, ZoneRun>(), storms = new Map<StormId, StormData>(), sizes = new Map<EditKind, {width: number; size: number}>();
  let mode: View = "before", source: Source = "browser", minute = -1, playing = false, following = true;
  let draft: Job | null = null, full: Job | null = null, wantDesign = false, failed: {kind: Job["kind"]; text: string} | null = null;
  let spot: Hit | null = null, minutes = project.minutes, storm = project.storm, saveTimer = 0;
  const layers: Record<Layer, boolean> = {trees: true, classes: true, flow: true, grid: false, buildings: true};

  history.replaceState(null, "", location.pathname + "?zone=" + zone.id + "&lang=" + lang);
  inZone(true);
  $("place").replaceChildren(h("b", {}, t(zone.name.fr, zone.name.en)));

  // ---- Layout
  const left = h("aside", {id: "design", class: "box", "aria-label": t("Dessin", "Drawing")}), right = h("aside", {id: "outcome", class: "box", "aria-label": t("Calcul et résultats", "Computation and results")});
  const runBox = h("section", {id: "runs"}), probeBox = h("section", {id: "probe", hidden: true}), resultBox = h("section", {id: "figures"});
  const machine = h("small", {class: "machine"});
  right.append(runBox, probeBox, resultBox, machine);
  const switcher = h("div", {id: "switch", class: "box", role: "group", "aria-label": t("Situation affichée", "Situation shown")}), label = h("div", {id: "cursor-label", hidden: true});
  const compass = button("north", t("Nord en haut", "North up")), needle = h("span", {}, "N");
  compass.replaceChildren(needle);
  const flatButton = button("flat", t("Vue de dessus (T)", "Top view (T)"), "plan"), treeButton = button("trees", t("Arbres", "Trees")), colours = button("classes", t("Couleurs de profondeur", "Depth colours"), "layers"), flowButton = button("flow", t("Courant", "Flow"), "flow"), gridButton = button("grid", t("Grille de 100 m", "100 m grid"));
  treeButton.replaceChildren(svg("M12 21v-6M12 3a5 5 0 0 1 4.500 7.200A4 4 0 0 1 14 15h-4a4 4 0 0 1-2.500-4.800A5 5 0 0 1 12 3z")); gridButton.replaceChildren(svg("M4 4h16v16H4zM4 9.300h16M4 14.700h16M9.300 4v16M14.700 4v16"));
  const tools = h("nav", {id: "tools", class: "box", "aria-label": t("Caméra et calques", "Camera and layers")}, compass, button("home", t("Vue d’ensemble (Début)", "Overview (Home)"), "target"), button("plus", t("Zoom avant", "Zoom in"), "plus"), button("minus", t("Zoom arrière", "Zoom out"), "minus"), flatButton, gridButton, treeButton, colours, flowButton);
  const legend = h("div", {id: "legend", class: "box"}), scale = h("div", {id: "scale"}, h("i", {}), h("span", {}));
  const callout = h("div", {id: "callout", hidden: true}), guide = h("div", {id: "guide-card", class: "box", hidden: true});
  const slider = h("input", {id: "timeline", type: "range", min: 0, max: minutes, step: 1, value: 0, "aria-label": t("Temps depuis le début de la pluie", "Time since the rain began")});
  const rain = h("div", {id: "rainbars", "aria-hidden": true}), ticks = h("div", {id: "ticks"}), clock = h("strong", {id: "time"}), clockNote = h("small", {id: "mode"});
  const playButton = button("play", t("Lecture (Espace)", "Play (Space)"), "play"), peakButton = button("peak", t("Pic", "Peak"), "peak", true);
  const footer = h("footer", {}, h("div", {id: "controls"}, playButton, h("div", {id: "clock"}, clock, clockNote)), h("div", {id: "track"}, rain, slider, ticks), peakButton);
  view.append(left, right, switcher, tools, h("div", {id: "base"}, legend, scale), label, callout, guide, h("div", {id: "message", role: "status", hidden: true}),
    h("div", {id: "phone"}, t("Sur un petit écran, l’atelier se consulte seulement. Ouvrez-le sur un ordinateur pour dessiner et calculer.", "On a small screen the studio is view only. Open it on a computer to draw and compute.")));
  main.append(footer);

  // ---- Runs kept in memory
  const runKey = (s: StormId, m: number, d: string, from: Source) => [s, m, d, from].join(":");
  const find = (d: string, from: Source) => runs.get(runKey(storm, minutes, d, from));
  const keep = (r: ZoneRun, m: number) => {
    const k = runKey(r.storm, m, r.design, r.source);
    runs.delete(k); runs.set(k, r);
    // About 90 MB for six hours: the oldest results go first, never those on screen.
    const shown = new Set((["browser", "sfincs"] as Source[]).flatMap(s => [runKey(storm, minutes, "", s), runKey(storm, minutes, key, s)]));
    for (const old of runs.keys()) { if (runs.size <= 8) break; if (!shown.has(old) && old !== k) runs.delete(old); }
  };
  const ready = (r: ZoneRun | undefined) => r?.done ? r : undefined;
  const now_ = () => {
    let from = source;
    if (!ready(find("", from)) && !find("", from)?.frames.length) { const other = from === "browser" ? "sfincs" : "browser"; if (find("", other)?.frames.length || find(key, other)?.frames.length) from = other; }
    return {from, before: find("", from), after: key ? find(key, from) : undefined};
  };
  async function stormData(s: StormId) {
    const hit = storms.get(s);
    if (hit) return hit;
    const made = await loadStorm(base, data, s);
    storms.set(s, made);
    return made;
  }

  // ---- What the 3D view shows
  let resultKey = 0;
  const serial = new WeakMap<ZoneRun, number>(), tag = (r: ZoneRun) => { let n = serial.get(r); if (n === undefined) serial.set(r, n = ++resultKey); return n + (r.done ? "" : "p"); };
  function shownView(): View {
    const {before, after} = now_();
    if (mode === "change") return before?.frames.length && after?.frames.length ? "change" : after?.frames.length ? "after" : "before";
    return mode === "after" && !after?.frames.length ? "before" : mode;
  }
  function paint() {
    const {before, after} = now_(), what = shownView(), at = Math.max(0, minute);
    if (what === "change" && before && after) {
      if (minute < 0) { const pair: [Float32Array, Float32Array] = [before.peak, after.peak]; scene.water({kind: "change", key: tag(before) + "/" + tag(after) + ":peak" + after.frames.length, a: pair, b: pair, mix: 0, skip: changedCells}); }
      else {
        const p = between(before, at), q = between(after, at);
        if (p && q) scene.water({kind: "change", key: tag(before) + "/" + tag(after) + ":" + q.a.minute, a: [p.a.depth, q.a.depth], b: [p.b.depth, q.b.depth], mix: q.mix, skip: changedCells});
      }
    } else {
      const run = what === "after" ? after : before, ground = what === "after" ? design : plain;
      if (!run?.frames.length) scene.water({kind: "none"});
      else if (minute < 0) { const f = peakFrame(run, ground.ground, ground.burn); scene.water({kind: "frames", key: tag(run) + ":peak" + run.frames.length, a: f, b: f, mix: 0, ground: ground.ground}); }
      else { const f = between(run, at)!; scene.water({kind: "frames", key: tag(run), a: f.a, b: f.b, mix: f.mix, ground: ground.ground}); }
    }
    scene.layer("flow", layers.flow && now_().from === "browser" && minute >= 0);
    clock.textContent = minute < 0 ? t("Pic", "Peak") : time(Math.round(minute));
    clockNote.textContent = minute < 0 ? t("maximum par point", "maximum per point") : t("depuis la pluie", "since the rain");
    if (minute >= 0 && Number(slider.value) !== Math.round(minute)) slider.value = String(Math.round(minute));
    if (minute < 0) slider.value = String(minutes);
    slider.style.setProperty("--progress", (minute < 0 ? 100 : minute / minutes * 100) + "%");
    slider.setAttribute("aria-valuetext", clock.textContent);
    peakButton.setAttribute("aria-pressed", String(minute < 0));
  }
  let outlined = false;
  // The present situation shows a computed design as outlines, unless one of its objects is being edited
  const planOnly = () => shownView() === "before" && !selected && !!now_().after?.frames.length;
  function draw3d() {
    outlined = planOnly();
    scene.setDesign(work.edits, design, selected, outlined);
  }

  // ---- Figures, computed once per finished pair
  interface Figures {before: Summary; after: Summary | null; rise: Change | null; moved: {upHa: number; downHa: number} | null; agreement: {value: Agreement; of: "design" | "present"} | null}
  let figureKey = "", figures: Figures | null = null;
  function compare(): Figures | null {
    const {before: b, after: a} = now_(), before = ready(b), after = ready(a);
    if (!before) return null;
    const twin = key && ready(find(key, "browser")) && ready(find(key, "sfincs")) ? key : ready(find("", "browser")) && ready(find("", "sfincs")) ? "" : null;
    const k = [tag(before), after && tag(after), twin, storm, minutes].join();
    if (k === figureKey) return figures;
    figureKey = k;
    const both = twin === null ? null : agreement(find(twin, "browser")!.peak, find(twin, "sfincs")!.peak, data.mask);
    return figures = {before: summary(before.peak, data.mask, houses), after: after ? summary(after.peak, data.mask, houses) : null,
      rise: after ? largestRise(before.peak, after.peak, data.mask, changedCells) : null, moved: after ? moved(before.peak, after.peak, data.mask, changedCells) : null,
      agreement: both && {value: both, of: twin ? "design" : "present"}};
  }

  // ---- Panels
  function measured(e: Edit): number | undefined {
    const p = e.points as Point[], bank = (i: number) => data.ground[i] + data.burn[i];
    if (e.kind === "pond") {
      const cells = footprint(zone, p).filter(i => changedCells[i]);
      return cells.length ? cells.reduce((s, i) => s + bank(i) - design.ground[i], 0) / cells.length : undefined;
    }
    if (e.kind !== "road" && e.kind !== "drain") return undefined;
    const along = densify(p, 5).map(q => cellAt(zone, q)).filter(i => i >= 0 && changedCells[i]);
    if (!along.length) return undefined;
    const mean = along.reduce((s, i) => s + Math.abs(design.ground[i] - bank(i)), 0) / along.length;
    // The grid drain is a whole number of cells wide with the drawn section, see buildDesign()
    return e.kind === "road" ? mean : mean * Math.max(1, Math.round(e.width / zone.cellM)) * zone.cellM * lineLength(p);
  }
  function under(e: Edit): number {
    if (e.kind === "wall" || e.kind === "culvert") return 0;
    const edges = isRing(e.kind) ? null : strip(densify(e.points as Point[], 5), e.width / 2);
    const cells = new Set(footprint(zone, edges ? [...edges.left, ...edges.right.reverse()] : e.points as Point[]));
    let count = 0;
    for (let b = 0; b < houses.ids.length; b++) for (let j = houses.offsets[b]; j < houses.offsets[b + 1]; j++) if (cells.has(houses.cells[j])) { count++; break; }
    return count;
  }
  const size = (kind: EditKind) => sizes.get(kind) ?? {width: KINDS[kind].width?.start ?? 0, size: KINDS[kind].size.start};
  function renderDesign() {
    const active = document.activeElement?.id, open = left.querySelector<HTMLDetailsElement>(".points")?.open, top = left.scrollTop;
    left.replaceChildren(...designPanel({project: project.name, edits: work.edits, selected, notes: design.notes, zone, tool: pen.tool, placed, canUndo: work.canUndo, canRedo: work.canRedo, measured, under, sizes: size}, {
      start: k => pen.start(k), finish: () => pen.finish(), back: () => pen.back(),
      select: (id, fly) => { select(id); const e = fly && work.edits.find(x => x.id === id); if (e) scene.fly(centre(e.points), Math.max(260, Math.min(1500, lineLength(e.points) * 1.3))); },
      change: (id, patch, tagged) => commit(work.edits.map(e => e.id === id ? {...e, ...patch} : e), id, tagged),
      size: (kind, patch) => { sizes.set(kind, {...size(kind), ...patch}); pen.refresh(); },
      duplicate, remove, undo, redo, projects: showProjects}));
    if (open) { const d = left.querySelector<HTMLDetailsElement>(".points"); if (d) d.open = true; }
    left.scrollTop = top;
    if (active && left.querySelector("#" + CSS.escape(active))) $(active).focus({preventScroll: true});
  }
  function renderRuns() {
    const busy = draft ?? null, focus = document.activeElement?.id;
    const stormRow = h("div", {class: "segments", role: "group", "aria-label": t("Scénario", "Scenario")}, ...STORMS.map(s => {
      const b = h("button", {type: "button", id: "storm-" + s, "aria-pressed": String(s === storm), title: s.toUpperCase() + " · " + scenarioName(s) + " · " + forcing(s)}, h("b", {}, s.toUpperCase()), h("small", {}, num(SCENARIOS[s].rain, 0) + " mm"));
      b.onclick = () => choose(s, minutes);
      return b;
    }));
    const lengthRow = h("div", {class: "segments", role: "group", "aria-label": t("Durée calculée", "Computed duration")}, ...DURATIONS.map(m => {
      const b = h("button", {type: "button", id: "length-" + m, "aria-pressed": String(m === minutes)}, m / 60 + " h");
      b.onclick = () => choose(storm, m);
      return b;
    }));
    const done = !!ready(find(key, "browser")), go = button("compute", busy ? t("Arrêter le calcul", "Stop the calculation") : done ? t("Esquisse à jour", "Draft up to date") : t("Calculer l’esquisse", "Compute draft"), busy ? "close" : "play", true);
    go.className = busy ? "" : "primary";
    if (busy && !(key && !wantDesign && !ready(find(key, "browser")))) go.onclick = () => { wantDesign = false; busy.stop.abort(); };
    else {
      if (busy) { go.className = "primary"; go.replaceChildren(icon("play"), h("span", {}, t("Calculer l’esquisse", "Compute draft"))); }
      go.disabled = !!noGpu || (done && !busy);
      go.onclick = () => { wantDesign = true; mode = key ? "after" : "before"; void computeDraft(); };
    }
    const checked = !!ready(find(key, "sfincs")), check = button("verify", full ? t("Arrêter la vérification", "Stop the verification") : checked ? t("Modèle complet à jour", "Full model up to date") : t("Vérifier avec le modèle complet", "Verify with the full model"), full ? "close" : "target", true);
    check.disabled = !full && (!runner || checked);
    check.onclick = () => { if (full) full.stop.abort(); else void computeFull(); };
    const progress = (job: Job) => h("div", {class: "progress", role: "status"}, h("span", {}, job.text), h("b", {}, job.share === null ? "" : Math.round(job.share * 100) + " %"), h("progress", job.share === null ? {} : {max: 1, value: job.share}));
    const again = failed && h("button", {type: "button", id: "again"}, t("Réessayer", "Try again"));
    if (again && failed) { const kind = failed.kind; again.onclick = () => { failed = null; if (kind === "draft") { wantDesign = true; void computeDraft(); } else void computeFull(); }; }
    runBox.replaceChildren(h("div", {class: "row"}, h("h2", {}, scenarioName(storm)), h("small", {}, num(SCENARIOS[storm].rain, 1) + " mm / " + SCENARIOS[storm].hours + " h")),
      h("small", {class: "forcing"}, t("Niveau du lac ", "Lake level ") + num(SCENARIOS[storm].lake) + " m"), h("div", {class: "choices-row"}, stormRow, lengthRow), go,
      draft ? progress(draft) : null as unknown as Node, check, full ? progress(full) : null as unknown as Node,
      failed ? h("div", {class: "note warn"}, h("p", {}, failed.text), again) : null as unknown as Node);
    machine.replaceChildren(noGpu ? noGpu : engine ? t("Esquisse sur cette carte graphique : ", "Draft on this graphics card: ") + engine.adapter : t("Recherche de la carte graphique…", "Looking for the graphics card…"), h("br"),
        runner ? runner.message ?? t(`Modèle complet : ${runner.solver}, ${runner.cores} cœurs`, `Full model: ${runner.solver}, ${runner.cores} cores`) : t("Modèle complet non lancé sur ce Mac. " + (noGpu ? "" : "L’esquisse fonctionne sans lui."), "Full model not running on this Mac. " + (noGpu ? "" : "The draft works without it.")));

    for (const n of [...runBox.childNodes]) if (n.nodeType === 3 && n.textContent === "null") n.remove();
    if (focus && runBox.querySelector("#" + CSS.escape(focus))) $(focus).focus({preventScroll: true});
  }
  function renderResults() {
    const f = compare(), {from, after} = now_(), run = ready(find(key, "browser")) ?? ready(find("", "browser"));
    resultBox.replaceChildren(...resultsPanel({before: f?.before ?? null, after: f?.after ?? null, rise: f?.rise ?? null, moved: f?.moved ?? null, verified: from === "sfincs",
      stale: !!key && !after?.frames.length && !draft && !full && [...runs.values()].some(r => r.design !== "" && r.design !== key), edits: work.edits.length, minutes,
      balance: from === "browser" && run?.balance ? balanceShare(run.balance) : null, agreement: f?.agreement ?? null}, {rise: showRise, difference: () => { mode = "change"; minute = -1; play(false); refresh(); }}));
  }
  function renderSwitch() {
    const {from, before, after} = now_(), what = shownView();
    const item = (id: View, text: string, enabled: boolean) => {
      const b = h("button", {type: "button", id: "view-" + id, "aria-pressed": String(what === id), disabled: !enabled}, text);
      b.onclick = () => { mode = id; callout.hidden = true; refresh(); };
      return b;
    };
    const parts: Node[] = [item("before", t("Avant", "Before"), !!before?.frames.length), item("after", t("Après", "After"), !!after?.frames.length), item("change", t("Différence", "Difference"), !!before?.frames.length && !!after?.frames.length)];
    const both = (["browser", "sfincs"] as Source[]).every(s => find("", s)?.frames.length || find(key, s)?.frames.length);
    if (both) parts.push(h("span", {class: "split"}), ...(["browser", "sfincs"] as Source[]).map(s => {
      const b = h("button", {type: "button", id: "from-" + s, "aria-pressed": String(from === s)}, s === "browser" ? t("Esquisse", "Draft") : t("Modèle complet", "Full model"));
      b.onclick = () => { source = s; refresh(); };
      return b;
    }));
    switcher.replaceChildren(...parts);
    const swatch = (name: string, text: string) => h("span", {}, h("i", {class: name}), text), deep = (d: number) => num(d, d < .1 ? 2 : 1);
    legend.replaceChildren(...(what === "change" ? [h("b", {}, t("Écart de hauteur", "Change in depth")), swatch("d2", "< −" + deep(.5)), swatch("d1", "−" + deep(.05)), swatch("u1", "+" + deep(.05)), swatch("u2", "> +" + deep(.5) + " m")] :
      [h("b", {}, t("Hauteur d’eau", "Water depth")), swatch("film", "< " + deep(.1)), swatch("yellow", deep(.1)), swatch("orange", deep(.5)), swatch("deep", "≥ " + deep(1.5) + " m")]));
  }
  function renderProbe() {
    probeBox.hidden = !spot;
    if (!spot) return;
    const {before, after} = now_(), cell = spot.cell, house = spot.building, m = minute;
    const read = (r: ZoneRun | undefined): number | null => {
      if (!r?.frames.length) return null;
      if (house !== undefined) return houseDepth(depthGrid(r, m), houses, house, data.mask);
      return m < 0 ? Math.max(0, r.peak[cell] || 0) : depthAt(r, cell, m);
    };
    probeBox.replaceChildren(...probePanel({title: house !== undefined ? t("Bâtiment existant", "Existing building") : t("Point sur le terrain", "Point on the ground"),
      sub: Math.round(spot.point[0]) + " E · " + Math.round(spot.point[1]) + " N · " + t("sol ", "ground ") + num(data.ground[cell] + data.burn[cell], 1) + " m" + (data.burn[cell] > .05 ? t(" · dans un cours d’eau ou caniveau", " · in a river or drain") : ""),
      before: read(before), after: read(after), paired: !!after?.frames.length, lines: {before, after, cell: house === undefined ? cell : deepest(house, before), minutes, minute: m}}, () => { spot = null; scene.marker(null); renderProbe(); }));
  }
  function deepest(house: number, run: ZoneRun | undefined): number {
    let best = houses.cells[houses.offsets[house]];
    if (run) for (let j = houses.offsets[house]; j < houses.offsets[house + 1]; j++) if (run.peak[houses.cells[j]] > (run.peak[best] || 0)) best = houses.cells[j];
    return best;
  }
  function renderTime() {
    slider.max = String(minutes);
    ticks.replaceChildren(...Array.from({length: 7}, (_, i) => h("span", {}, num(minutes / 360 * i, minutes === 180 && i % 2 ? 1 : 0) + " h")));
    const rates = data.zone.storms[storm].rainMmh.slice(0, minutes / 5), top = Math.max(1, ...data.zone.storms[storm].rainMmh);
    rain.replaceChildren(...Array.from({length: minutes / 5}, (_, i) => { const bar = h("i"); bar.style.height = 100 * (rates[i] ?? 0) / top + "%"; return bar; }));
  }
  function refresh(all = true) {
    const plan = planOnly();
    if (plan !== outlined) draw3d();
    paint(); renderSwitch(); renderProbe();
    if (all) { renderRuns(); renderResults(); }
  }

  // ---- Project and objects
  let placed = 0;
  function save() {
    clearTimeout(saveTimer);
    project = {...project, edits: copyEdits(work.edits), storm, minutes, updated: now()};
    saveTimer = window.setTimeout(() => { saveProject(project).catch(() => notify(t("Projet non enregistré sur cet appareil. Exportez-le en fichier.", "Project not saved on this device. Export it as a file."))); }, 250);
  }
  function rebuild() {
    design = buildDesign(data, work.edits); key = designId(work.edits); changedCells = touched(data.ground, design.ground);
    callout.hidden = true;
    draw3d(); pen.refresh(); renderDesign(); refresh();
  }
  function commit(edits: Edit[], select_: string | null, tagged = "") {
    work.change(edits, tagged);
    selected = select_ && work.edits.some(e => e.id === select_) ? select_ : null;
    save(); rebuild();
  }
  function select(id: string | null) {
    if (selected === id) return;
    selected = id; work.settle();
    draw3d(); pen.refresh(); renderDesign();
  }
  const undo = () => { if (work.undo()) { if (!work.edits.some(e => e.id === selected)) selected = null; save(); rebuild(); } };
  const redo = () => { if (work.redo()) { if (!work.edits.some(e => e.id === selected)) selected = null; save(); rebuild(); } };
  function duplicate(id: string) {
    const e = work.edits.find(x => x.id === id);
    if (!e) return;
    const copy: Edit = {...e, id: newId(), name: nextName(work.edits, kindName(e.kind)), points: e.points.map(p => [p[0] + 15, p[1] - 15] as Point)};
    commit([...work.edits, copy], copy.id);
  }
  const remove = (id: string) => { const e = work.edits.find(x => x.id === id); commit(work.edits.filter(x => x.id !== id), null); if (e) notify(e.name + t(" supprimé. Cmd Z pour annuler.", " deleted. Cmd Z to undo.")); };

  const pen: Drawing = drawing({scene, zone, label, edits: () => work.edits, selected: () => selected, sizes: size, name: kind => nextName(work.edits, kindName(kind)), commit, select,
    probe: hit => { spot = hit; callout.hidden = true; scene.marker(hit.building === undefined ? hit.point : cellCentre(zone, deepest(hit.building, now_().before))); renderProbe(); probeBox.scrollIntoView({block: "nearest"}); },
    tool: (_, count) => { placed = count; renderDesign(); }, say: notify});

  // ---- Computing
  async function gpu(): Promise<ZoneEngine | null> {
    if (engine || noGpu) return engine;
    try { engine = await createEngine(); } catch (e) {
      noGpu = e instanceof NoWebGpu ? t("Ce navigateur ne peut pas calculer sur la carte graphique (WebGPU absent). Vous pouvez toujours dessiner et enregistrer.", "This browser cannot compute on the graphics card (no WebGPU). You can still draw and save.") :
        t("Carte graphique indisponible : ", "Graphics card unavailable: ") + message(e);
    }
    renderRuns();
    return engine;
  }
  /** Runs what is missing for the present choice: the present situation first, then the design when it was asked for. */
  // After a verification the view stays on the full model, which has no result for a new drawing
  const showDraft = () => { if (key && !ready(find(key, "sfincs"))) source = "browser"; };
  async function computeDraft() {
    if (draft) { renderRuns(); return; }
    failed = null;
    if (wantDesign) showDraft();
    const card = await gpu();
    if (!card || stop.signal.aborted || draft) return;
    const job: Job = draft = {kind: "draft", text: "", share: 0, stop: new AbortController()};
    const quit = () => job.stop.abort();
    stop.signal.addEventListener("abort", quit, {once: true});
    try {
      for (;;) {
        const target = !ready(find("", "browser")) ? {edits: [] as Edit[], id: ""} : wantDesign && key && !ready(find(key, "browser")) ? {edits: copyEdits(work.edits), id: key} : null;
        if (!target) break;
        const s = storm, m = minutes, built = target.id ? design : plain;
        job.text = target.id ? t("Calcul avec le dessin", "Computing with the drawing") : t("Calcul de la situation présente", "Computing the present situation");
        job.share = 0;
        const input = await stormData(s);
        if (job.stop.signal.aborted) throw new DOMException("Cancelled", "AbortError");
        renderRuns();
        const waiting = !!target.id && guideOn && stepNow < 2; // the guide is still on the present situation
        if (target.id && target.id === key && !waiting) mode = mode === "before" ? "after" : mode;
        following = !playing && !waiting;
        const result = await card.run(data, input, built, {untilMinute: m, designId: target.id, signal: job.stop.signal, onFrame: run => {
          if (stop.signal.aborted || !run.frames.length) return;
          const last = run.frames[run.frames.length - 1].minute;
          job.share = last / m;
          if (s !== storm || m !== minutes || (target.id && target.id !== key)) { if (target.id) job.stop.abort(); return; }
          keep(run, m);
          if (following) minute = last;
          refresh(false); renderRuns();
        }});
        keep(result, m);
        if (s === storm && m === minutes && following) minute = -1;
        if (target.id && target.id === key) wantDesign = false;
        refresh();
      }
    } catch (e) {
      for (const [k, r] of runs) if (r.source === "browser" && !r.done) runs.delete(k);
      if (!aborted(e) && !stop.signal.aborted) { console.error(e); failed = {kind: "draft", text: t("L’esquisse s’est arrêtée : ", "The draft stopped: ") + message(e)}; engine?.dispose(); engine = null; }
      else if (!stop.signal.aborted) notify(t("Calcul arrêté.", "Calculation stopped."));
      if (minute >= 0) minute = -1;
    } finally {
      stop.signal.removeEventListener("abort", quit);
      draft = null;
      if (!stop.signal.aborted) refresh();
    }
  }
  async function computeFull() {
    if (full) return;
    failed = null;
    const job: Job = full = {kind: "full", text: "", share: null, stop: new AbortController()}, s = storm, m = minutes, id = key, built = design;
    const quit = () => job.stop.abort();
    stop.signal.addEventListener("abort", quit, {once: true});
    try {
      const input = await stormData(s);
      for (const d of id ? ["", id] : [""]) {
        if (runs.get(runKey(s, m, d, "sfincs"))?.done) continue;
        job.text = d ? t("Modèle complet avec le dessin", "Full model with the drawing") : t("Modèle complet, situation présente", "Full model, present situation");
        job.share = null;
        renderRuns();
        const result = await verify(data, input, d ? built : plain, m, state => {
          job.share = state.state === "queued" ? null : Math.min(1, Math.max(0, state.progress));
          if (!stop.signal.aborted) renderRuns();
        }, job.stop.signal, d);
        if (stop.signal.aborted) return;
        keep(result, m);
        refresh();
      }
      if (s === storm && m === minutes && id === key) { source = "sfincs"; if (id && mode === "before") mode = "after"; minute = -1; }
      notify(t("Vérification terminée.", "Verification finished."));
    } catch (e) {
      if (stop.signal.aborted) return;
      if (aborted(e)) notify(t("Vérification arrêtée.", "Verification stopped."));
      else { console.error(e); failed = {kind: "full", text: e instanceof TypeError ? t("Le programme du modèle complet ne répond plus. L’esquisse est gardée. Relancez-le, puis réessayez.", "The full-model program no longer answers. The draft is kept. Start it again, then retry.") :
        t("Le modèle complet s’est arrêté : ", "The full model stopped: ") + message(e)}; runner = await runnerHealth(); }
    } finally {
      stop.signal.removeEventListener("abort", quit);
      full = null;
      if (!stop.signal.aborted) refresh();
    }
  }
  function choose(s: StormId, m: number) {
    if (s === storm && m === minutes) return;
    storm = s; minutes = m; minute = -1; failed = null; callout.hidden = true;
    play(false); save(); renderTime();
    if (draft) draft.stop.abort();
    refresh();
    const again = () => { if (draft) window.setTimeout(again, 60); else if (!stop.signal.aborted) void computeDraft(); };
    if (!ready(find("", "browser"))) again();
  }

  // ---- Time
  let clockAt = 0, probeAt = 0;
  function play(onNow: boolean) {
    playing = onNow; clockAt = 0;
    playButton.replaceChildren(icon(playing ? "pause" : "play"));
    playButton.title = playing ? t("Pause (Espace)", "Pause (Space)") : t("Lecture (Espace)", "Play (Space)");
    playButton.setAttribute("aria-label", playButton.title);
    if (!playing) return;
    const {before, after} = now_(), end = (after ?? before)?.frames.at(-1)?.minute;
    if (!end) { playing = false; playButton.replaceChildren(icon("play")); return; }
    if (minute < 0 || minute >= end) minute = 0;
    following = false;
    requestAnimationFrame(tick);
  }
  function tick(at: number) {
    if (!playing || stop.signal.aborted) return;
    const {before, after} = now_(), end = (after ?? before)?.frames.at(-1)?.minute ?? 0;
    // The whole run in about 24 seconds
    if (clockAt) minute = Math.min(end, minute + Math.min(100, at - clockAt) / 1000 * minutes / 24);
    clockAt = at;
    paint();
    if (spot && at - probeAt > 150) { probeAt = at; renderProbe(); }
    if (minute >= end) play(false); else requestAnimationFrame(tick);
  }
  playButton.onclick = () => play(!playing);
  peakButton.onclick = () => { play(false); minute = -1; following = false; refresh(false); };
  slider.oninput = () => { play(false); following = false; minute = Number(slider.value); callout.hidden = true; refresh(false); };

  function showRise() {
    const f = compare();
    if (!f?.rise) return;
    const p = cellCentre(zone, f.rise.cell);
    play(false); mode = "change"; minute = -1; following = false;
    if (selected) select(null);
    spot = {point: p, cell: f.rise.cell};
    refresh(false);
    scene.marker(p, "rise"); scene.fly(p, 420);
    callout.replaceChildren(h("b", {}, "+" + num(f.rise.rise) + " m"), h("span", {}, t("plus forte hausse", "largest increase")));
    callout.hidden = false;
  }

  // ---- Camera and layers
  let flat = false;
  scene.onView((yaw, mpp) => {
    needle.style.transform = `rotate(${yaw}rad)`;
    const wanted = 110 * mpp, unit = 10 ** Math.floor(Math.log10(wanted)), length = [5, 2, 1].map(k => k * unit).find(k => k <= wanted) ?? unit;
    (scale.firstElementChild as HTMLElement).style.width = length / mpp + "px";
    scale.lastElementChild!.textContent = length >= 1000 ? length / 1000 + " km" : length + " m";
    if (!callout.hidden && spot) { const s = scene.screen(spot.point, 3); callout.style.transform = `translate(${s.x}px,${s.y}px)`; callout.classList.toggle("off", !s.seen); }
  });
  const setFlat = (value: boolean) => { flat = value; scene.top(flat); flatButton.setAttribute("aria-pressed", String(flat)); };
  flatButton.onclick = () => setFlat(!flat);
  compass.onclick = () => scene.turn(0, 0, true);
  $("home").onclick = () => scene.home(); $("plus").onclick = () => scene.zoom(1.5); $("minus").onclick = () => scene.zoom(1 / 1.5);
  for (const [b, name] of [[treeButton, "trees"], [colours, "classes"], [flowButton, "flow"], [gridButton, "grid"]] as [HTMLButtonElement, Layer][]) {
    b.setAttribute("aria-pressed", String(layers[name]));
    b.onclick = () => { layers[name] = !layers[name]; b.setAttribute("aria-pressed", String(layers[name])); scene.layer(name, layers[name]); if (name === "flow") paint(); };
  }
  scene.animate(true);

  document.addEventListener("keydown", e => {
    const modal = $<HTMLDialogElement>("dialog").open, el = e.target as HTMLElement, typing = el.matches("input:not([type=range]),select,textarea");
    if (modal || small.matches) return;
    const cmd = e.metaKey || e.ctrlKey, letter = e.key.toLowerCase();
    if (cmd && letter === "z" && !typing) { e.preventDefault(); if (pen.tool) pen.back(); else if (e.shiftKey) redo(); else undo(); return; }
    if (cmd && letter === "d" && selected && !typing) { e.preventDefault(); duplicate(selected); return; }
    if (e.key === "Escape") { if (typing) el.blur(); else if (!pen.cancel()) { if (selected) select(null); else if (spot) { spot = null; callout.hidden = true; scene.marker(null); renderProbe(); } } return; }
    if (cmd || e.altKey || typing) return;
    const onButton = el.matches("button,a,summary");
    if (e.key === "Enter" && pen.tool && !onButton) { e.preventDefault(); pen.finish(); }
    else if ((e.key === "Backspace" || e.key === "Delete") && (pen.tool || selected)) { e.preventDefault(); if (pen.tool) pen.back(); else if (selected) remove(selected); }
    else if (e.key === " " && !onButton) { e.preventDefault(); play(!playing); }
    else if (/^[1-6]$/.test(e.key)) { const kind = (Object.keys(KINDS) as EditKind[])[Number(e.key) - 1]; pen.start(pen.tool === kind ? null : kind); }
    else if (letter === "t") setFlat(!flat);
    else if (letter === "p" && pen.tool) pen.place();
    else if (e.key === "Home" && el === scene.canvas) scene.home();
    else if ((e.key === "+" || e.key === "=") && el === scene.canvas) scene.zoom(1.35);
    else if (e.key === "-" && el === scene.canvas) scene.zoom(1 / 1.35);
    else if (e.key.startsWith("Arrow") && el === scene.canvas) {
      e.preventDefault();
      const dx = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0, dy = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0, step = e.shiftKey ? 10 : 1;
      if (selected && !pen.tool) commit(work.edits.map(x => x.id === selected ? {...x, points: x.points.map(p => [p[0] + dx * step, p[1] + dy * step] as Point)} : x), selected, "nudge" + selected);
      else scene.turn(-dx * .14, dy * -.11);
    }
  }, on);

  // ---- Projects
  function swap(next: Project) {
    clearTimeout(saveTimer);
    pen.cancel();
    if (draft) draft.stop.abort();
    if (full) full.stop.abort();
    project = next; work = new History(next.edits); selected = null; spot = null; scene.marker(null); storm = next.storm; minutes = next.minutes; minute = -1; mode = "before"; source = "browser"; wantDesign = false; failed = null;
    play(false); save(); renderTime(); rebuild();
    const start = () => { if (draft || full) window.setTimeout(start, 60); else if (!stop.signal.aborted) void computeDraft(); };
    start();
  }
  async function showProjects() {
    clearTimeout(saveTimer);
    await saveProject({...project, edits: copyEdits(work.edits), storm, minutes}).catch(() => undefined);
    const list = (await allProjects().catch(() => [])).filter(p => p.zone === zone.id), rows = h("div", {class: "project-list"});
    for (const p of list) {
      const mine = p.id === project.id, name = h("input", {type: "text", value: p.name, maxlength: 80, "aria-label": t("Nom du projet", "Project name")});
      name.onchange = async () => {
        const text = name.value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
        if (!text) { name.value = p.name; return; }
        p.name = text;
        if (mine) { project = {...project, name: text}; renderDesign(); }
        await saveProject(p);
      };
      const open = h("button", {type: "button", disabled: mine}, mine ? t("Ouvert", "Open now") : t("Ouvrir", "Open"));
      open.onclick = () => { $<HTMLDialogElement>("dialog").close(); swap(p); };
      const twin = h("button", {type: "button"}, t("Dupliquer", "Duplicate"));
      twin.onclick = async () => { await saveProject({...p, id: newId(), name: (p.name + t(" (copie)", " (copy)")).slice(0, 80), created: now(), updated: now()}); void showProjects(); };
      const drop = h("button", {type: "button"}, t("Supprimer", "Delete"));
      drop.onclick = () => {
        const yes = h("button", {type: "button", class: "danger"}, t("Supprimer", "Delete")), no = h("button", {type: "button"}, t("Garder", "Keep"));
        dialog(t("Supprimer ce projet ?", "Delete this project?"), h("p", {}, p.name + ". " + t("Cette action est définitive sur cet appareil.", "This cannot be undone on this device.")), h("div", {class: "buttons"}, no, yes));
        no.onclick = () => { void showProjects(); };
        yes.onclick = async () => {
          await removeProject(p.id);
          if (mine) { const rest = list.filter(q => q.id !== p.id); swap(rest[0] ?? blank(zone.id)); }
          void showProjects();
        };
      };
      rows.append(h("div", {class: "project" + (mine ? " on" : "")}, name, h("small", {}, p.edits.length + " " + (t(p.edits.length > 1 ? "objets" : "objet", p.edits.length === 1 ? "object" : "objects")) + " · " + p.storm.toUpperCase() + " · " + new Date(p.updated).toLocaleString(lang, {dateStyle: "medium", timeStyle: "short"})), h("div", {class: "buttons"}, open, twin, drop)));
    }
    const fresh = button("new-project", t("Nouveau projet", "New project"), "plus", true), file = h("input", {type: "file", accept: ".json,application/json", id: "project-file", hidden: true}), bring = button("import-project", t("Importer un fichier", "Import a file"), "download", true), status = h("p", {role: "status", class: "note"});
    fresh.onclick = () => { $<HTMLDialogElement>("dialog").close(); swap(blank(zone.id)); };
    bring.onclick = () => file.click();
    file.onchange = async () => {
      const f = file.files?.[0];
      if (!f) return;
      try {
        if (f.size > 2_000_000) throw Error("size");
        const read = readProject(JSON.parse(await f.text()), zones.map(z => ({id: z.id, west: z.west, north: z.north, nx: z.sizeM / 5, ny: z.sizeM / 5, cellM: 5})));
        const made: Project = {...read, id: newId()};
        await saveProject(made);
        $<HTMLDialogElement>("dialog").close();
        if (made.zone === zone.id) swap(made); else await openZone(made.zone, made.id);
        notify(t("Projet importé.", "Project imported."));
      } catch (e) { status.textContent = t("Fichier refusé. Élément non valide : ", "File refused. Invalid item: ") + message(e); status.classList.add("warn"); }
      file.value = "";
    };
    dialog(t("Projets de cette zone", "Projects in this zone"), h("p", {}, t("Enregistrés automatiquement sur cet appareil.", "Saved automatically on this device.")), rows, h("div", {class: "buttons"}, fresh, bring, file), status);
  }
  $("projects").onclick = () => { void showProjects(); };

  // ---- Exports
  function give(name: string, content: BlobPart, type: string) {
    const url = URL.createObjectURL(new Blob([content], {type})), link = h("a", {href: url, download: name});
    document.body.append(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  const stem = (extra: string) => fileName("buja", project.name, storm, minutes / 60 + "h", extra) + "";
  function rows(): (string | number | null)[][] {
    const f = compare(), {from, before, after} = now_(), out: (string | number | null)[][] = [["section", "name", "unit", "before", "after", "change", "note"]];
    const line = (section: string, name: string, unit: string, a: number | null, b: number | null, note = "") => out.push([section, name, unit, a === null ? null : Number(a.toFixed(4)), b === null ? null : Number(b.toFixed(4)), a !== null && b !== null ? Number((b - a).toFixed(4)) : null, note]);
    for (const text of [LABEL_FR, LABEL_EN]) out.push(["notice", text, "", null, null, null, ""]);
    out.push(["run", zone.id + " / " + storm + " / " + minutes + " min / " + (from === "sfincs" ? "SFINCS" : "draft") + " / " + zone.release, "", null, null, null, project.name]);
    if (f) {
      line("peak", "wet area >= 0.10 m", "ha", f.before.wetHa, f.after?.wetHa ?? null); line("peak", "wet area >= 0.50 m", "ha", f.before.deepHa, f.after?.deepHa ?? null);
      line("peak", "existing buildings >= 0.10 m", "count", f.before.buildings, f.after?.buildings ?? null); line("peak", "existing buildings >= 0.50 m", "count", f.before.buildingsDeep, f.after?.buildingsDeep ?? null);
      if (f.moved) { out.push(["peak", "area lower by 0.05 m or more", "ha", null, f.moved.downHa, null, ""], ["peak", "area higher by 0.05 m or more", "ha", null, f.moved.upHa, null, ""]); }
      if (f.rise) { const [e, n] = cellCentre(zone, f.rise.cell); line("peak", "largest increase", "m", f.rise.before, f.rise.after, e + " E " + n + " N EPSG:32735"); }
      if (f.agreement) out.push(["agreement", "wet area in common, draft and SFINCS", "share", null, f.agreement.value.shared, null, f.agreement.of], ["agreement", "median depth difference", "m", null, f.agreement.value.median, null, f.agreement.of]);
    }
    for (const e of work.edits) out.push(["object", e.name, "", null, e.size, null, e.kind + (KINDS[e.kind].width ? " width " + e.width + " m" : "") + " / " + amounts(e, measured(e))]);
    if (before?.done) before.frames.forEach((b, i) => {
      const count = (d: Float32Array) => { let k = 0; for (let j = 0; j < d.length; j++) if (data.mask[j] === 3 && d[j] >= .1) k++; return k * .0025; };
      line("time", "wet area >= 0.10 m at " + b.minute + " min", "ha", count(b.depth), after?.done && after.frames[i] ? count(after.frames[i].depth) : null);
      if (spot) line("time", "depth at " + Math.round(spot.point[0]) + " E " + Math.round(spot.point[1]) + " N, " + b.minute + " min", "m", depthAt(before, spot.cell, b.minute), after?.done ? depthAt(after, spot.cell, b.minute) : null);
    });
    return out;
  }
  // The zone's credit names SFINCS. A draft was not computed with it, only its edge levels were.
  const credit = (from: ZoneRun["source"]) => from === "sfincs" ? zone.credit : zone.credit.replace("Modelled with SFINCS, not calibrated.", "Draft computed in the browser, edge levels from a SFINCS city run, not calibrated.");
  function gridFile() {
    const {from, before, after} = now_(), what = shownView(), run = what === "after" ? after : before;
    if (!run?.done || (what === "change" && !after?.done)) { notify(t("Attendez la fin du calcul pour exporter.", "Wait for the calculation to finish before exporting.")); return; }
    let values = depthGrid(run, minute < 0 ? -1 : Math.round(minute / STEP_MIN) * STEP_MIN);
    if (what === "change" && before?.done && after?.done) { const m = minute < 0 ? -1 : Math.round(minute / STEP_MIN) * STEP_MIN, a = depthGrid(before, m), b = depthGrid(after, m); values = b.map((x, i) => (x || 0) - (a[i] || 0)); }
    const name = stem([what, minute < 0 ? "peak" : Math.round(minute / STEP_MIN) * STEP_MIN + "min"].join("-"));
    const note = [LABEL_FR, LABEL_EN, "", "EPSG:32735 (WGS 84 / UTM 35S), 5 m, " + (what === "change" ? "depth after minus before" : "water depth above natural ground") + ", metres, NODATA -9999",
      "Run: " + zone.id + ", " + storm + ", " + minutes + " min, " + (from === "sfincs" ? "SFINCS" : "browser draft") + ", release " + zone.release, "Terrain: 30 m satellite product. 5 m cells do not add survey detail.", "", credit(from)].join("\n");
    give(name + ".zip", zipSync({[name + ".asc"]: strToU8(asciiGrid(zone, values, data.mask)), [name + ".prj"]: strToU8(PRJ), "README.txt": strToU8(note)}) as Uint8Array<ArrayBuffer>, "application/zip");
  }
  async function modelFile() {
    const {GLTFExporter} = await import("three/addons/exporters/GLTFExporter.js"), root = scene.model();
    root.userData = {note: LABEL, crs: "EPSG:32735", centre: [zone.west + zone.sizeM / 2, zone.north - zone.sizeM / 2], heightAbove: "770 m EGM2008", credit: credit(now_().from)};
    root.name = LABEL_EN;
    const out = await new GLTFExporter().parseAsync(root, {binary: true}) as ArrayBuffer;
    give(stem("3d") + ".glb", out, "model/gltf-binary");
  }
  async function report() {
    const f = compare(), {from} = now_(), text = (x: number | undefined | null, d: number, u: string) => x === undefined || x === null ? "–" : num(x, d) + u, ha = " ha";
    const diff = (a: number, b: number | undefined, d: number, u: string) => b === undefined ? "" : (b - a > 0 ? "+" : "") + num(b - a, d) + u;
    const line = (name: string, a: number, b: number | undefined, d: number, u: string) => [name, text(a, d, u), text(b, d, u), diff(a, b, d, u)];
    const facts = f ? [line(t("Surface ≥ 0,10 m", "Area ≥ 0.10 m"), f.before.wetHa, f.after?.wetHa, 1, ha), line(t("Surface ≥ 0,50 m", "Area ≥ 0.50 m"), f.before.deepHa, f.after?.deepHa, 1, ha),
      line(t("Bâtiments ≥ 0,10 m", "Buildings ≥ 0.10 m"), f.before.buildings, f.after?.buildings, 0, ""), line(t("Bâtiments ≥ 0,50 m", "Buildings ≥ 0.50 m"), f.before.buildingsDeep, f.after?.buildingsDeep, 0, "")] : [];
    const listed = 14, left = work.edits.length - listed;
    const notes = [...(left > 0 ? [t(`${left} autres objets du dessin ne sont pas listés ici.`, `${left} more objects of the drawing are not listed here.`)] : []), ...(f?.moved ? [t(`Baisse de 5 cm ou plus sur ${num(f.moved.downHa, 1)} ha. Hausse de 5 cm ou plus sur ${num(f.moved.upHa, 1)} ha.`, `Lower by 5 cm or more on ${num(f.moved.downHa, 1)} ha. Higher by 5 cm or more on ${num(f.moved.upHa, 1)} ha.`)] : []),
      ...(f?.rise ? [t("Plus forte hausse : +", "Largest increase: +") + num(f.rise.rise) + " m, " + cellCentre(zone, f.rise.cell).map(Math.round).join(" E, ") + " N."] : []),
      ...(f?.agreement ? [t(`Esquisse et modèle complet : ${num(f.agreement.value.shared * 100, 0)} % de surface mouillée en commun, écart médian ${num(f.agreement.value.median)} m.`, `Draft and full model: ${num(f.agreement.value.shared * 100, 0)}% of the wet area in common, median difference ${num(f.agreement.value.median)} m.`)] : [t("Résultat d’esquisse, pas encore comparé au modèle complet.", "Draft result, not yet compared with the full model.")]),
      t("Les cellules de 5 m n’ajoutent aucun détail de levé : le relief vient d’un produit satellite à 30 m.", "5 m cells do not add survey detail: the terrain comes from a 30 m satellite product."),
      t("Près des bords de la zone, les résultats sont moins fiables : l’eau y vient du calcul de la ville et ne réagit pas au dessin.", "Results near the zone’s edge are less reliable: water there comes from the city run and does not react to the drawing.")];
    const key = legend.cloneNode(true) as Element, view = shownView();
    key.prepend(h("b", {}, (view === "change" ? t("Différence", "Difference") : view === "after" ? t("Après", "After") : t("Avant", "Before")) + ", " + (minute < 0 ? t("au pic", "at the peak") : t("à ", "at ") + time(Math.round(minute)))));
    await printSheet({key, title: project.name, sub: t(zone.name.fr, zone.name.en) + " · " + storm.toUpperCase() + " " + scenarioName(storm) + " · " + forcing(storm) + " · " + minutes / 60 + " h · " + (from === "sfincs" ? "SFINCS" : t("Esquisse", "Draft")) + " · " + new Date().toLocaleDateString(lang),
      image: scene.snapshot(1600, 860), facts, head: [t("Au plus haut de l’eau", "At the highest water"), t("Avant", "Before"), t("Après", "After"), t("Écart", "Change")],
      objectHead: [t("Objet", "Object"), t("Type", "Type"), t("Dimensions", "Sizes"), t("Quantités", "Quantities")],
      objects: work.edits.slice(0, listed).map(e => [e.name, kindName(e.kind), (KINDS[e.kind].width ? num(e.width, 1) + " × " : "") + num(e.size, 1) + " m", amounts(e, measured(e))]), notes, credit: credit(from)});
  }
  $("export").onclick = () => {
    const {before} = now_(), has = !!before?.done;
    const item = (id: string, title: string, text: string, act: () => void | Promise<void>, enabled = true) => {
      const b = h("button", {type: "button", id, disabled: !enabled}, h("b", {}, title), h("small", {}, text));
      b.onclick = async () => { b.disabled = true; try { await act(); } catch (e) { console.error(e); notify(t("Export impossible : ", "Export failed: ") + message(e)); } b.disabled = false; };
      return b;
    };
    dialog(t("Exporter", "Export"), h("p", {class: "warning"}, t(LABEL_FR, LABEL_EN)), h("div", {class: "exports"},
      item("export-report", t("Rapport d’une page", "One-page report"), t("Vue actuelle, chiffres, quantités. À imprimer ou en PDF.", "Current view, figures, quantities. Print or PDF."), () => { $<HTMLDialogElement>("dialog").close(); return report(); }, has),
      item("export-csv", t("Résultats", "Results"), "CSV", () => give(stem("results") + ".csv", csv(rows()), "text/csv;charset=utf-8"), has),
      item("export-grid", t("Hauteur d’eau affichée", "Water depth on screen"), "ESRI ASCII · EPSG:32735 · 5 m", gridFile, has),
      item("export-geojson", t("Dessin", "Drawing"), "GeoJSON · EPSG:4326", () => give(stem("design") + ".geojson", geoJson({...project, edits: work.edits}), "application/geo+json"), work.edits.length > 0),
      item("export-model", t("Maquette 3D", "3D model"), "glTF (.glb)", modelFile),
      item("export-project", t("Projet", "Project"), t("Fichier .json à ouvrir dans l’atelier", ".json file to open in the studio"), () => give(fileName("buja", project.name) + ".json", JSON.stringify(projectFile({...project, edits: work.edits, storm, minutes}, zone.release), null, 1), "application/json"))));
  };

  // ---- Guided path. Every number in it is read from the results on screen.
  let stepNow = 0, guideOn = false;
  const waiting = () => noGpu ? t("Pas encore de résultat pour ce dessin. Ce navigateur ne peut pas calculer l’esquisse.", "No result for this drawing yet. This browser cannot compute the draft.") :
    draft ? t("Calcul en cours sur cet ordinateur.", "Computing on this computer.") : t("Pas encore de résultat pour ce dessin. Appuyez sur Calculer l’esquisse.", "No result for this drawing yet. Press Compute draft.");
  const first = designId(example().edits), second = designId(secondIdea());
  const isExample = () => zone.id === EXAMPLE_ZONE && (key === first || key === second);
  // A run of the previous drawing stops by itself; start once it has
  const again = () => { if (draft) window.setTimeout(again, 60); else if (!stop.signal.aborted) void computeDraft(); };
  // The first steps speak of the long wall, the others of the short one. A drawing the user changed is never replaced.
  function showIdea(id: string) { if (isExample() && key !== id) commit(id === first ? example().edits : secondIdea(), null); }
  interface Step {title: string; text(): string; enter(): void; second?: boolean}
  const all: Step[] = [
    {title: t("La situation présente", "The present situation"), enter() { play(false); select(null); mode = "before"; minute = ready(find("", "browser")) ? -1 : minute; scene.home(); refresh(); },
      text() { const b = compare()?.before; return b ? t(`Avec cette pluie, ${num(b.wetHa, 0)} ha dépassent 10 cm d’eau et ${num(b.buildings, 0)} bâtiments sont touchés.`, `With this rain, ${num(b.wetHa, 0)} ha exceed 10 cm of water and ${num(b.buildings, 0)} buildings are touched.`) : waiting(); }},
    {title: t("Le dessin", "The drawing"), enter() { const e = work.edits[0]; if (!e) return; select(e.id); scene.fly(centre(e.points), 900); },
      text() { const e = work.edits[0]; return e ? e.name + t(" : ", ": ") + num(e.size, 1) + " m, " + num(lineLength(e.points), 0) + " m. " + t("Déplacez un point ou changez la hauteur, puis relancez le calcul.", "Move a point or change the height, then compute again.") : t("Choisissez un outil à gauche et dessinez.", "Choose a tool on the left and draw."); }},
    {title: t("Moins d’eau ici", "Less water here"), enter() { select(null); wantDesign = true; if (key && !ready(find(key, "browser"))) void computeDraft(); mode = "change"; minute = ready(find(key, "browser")) ? -1 : minute; scene.home(); refresh(); },
      text() { const m = compare()?.moved, f = compare(); return m && f?.after ? t(`En vert, l’eau baisse de 5 cm ou plus sur ${num(m.downHa, 0)} ha. La surface à 10 cm passe de ${num(f.before.wetHa, 0)} à ${num(f.after.wetHa, 0)} ha.`, `In green, water is lower by 5 cm or more on ${num(m.downHa, 0)} ha. The area at 10 cm goes from ${num(f.before.wetHa, 0)} to ${num(f.after.wetHa, 0)} ha.`) : waiting(); }},
    {title: t("Plus d’eau là", "More water there"), enter() { if (compare()?.rise) showRise(); },
      text() {
        const f = compare();
        if (!f?.moved || !f.after) return waiting();
        const place = f.rise ? t(`En orange, l’eau monte de 5 cm ou plus sur ${num(f.moved.upHa, 0)} ha, jusqu’à +${num(f.rise.rise)} m à cet endroit. `, `In orange, water is higher by 5 cm or more on ${num(f.moved.upHa, 0)} ha, up to +${num(f.rise.rise)} m at this spot. `) : t("Aucune hausse mesurable hors du dessin. ", "No measurable increase outside the drawing. ");
        return place + t(`Bâtiments touchés : ${num(f.before.buildings, 0)} avant, ${num(f.after.buildings, 0)} après.`, `Buildings touched: ${num(f.before.buildings, 0)} before, ${num(f.after.buildings, 0)} after.`);
      }},
    {title: t("Une meilleure idée", "A better idea"), second: true, enter() { callout.hidden = true; spot = null; scene.marker(null); wantDesign = true; mode = "change"; showDraft(); if (!ready(find(key, "browser"))) again(); else minute = -1; const e = work.edits[0]; if (e) scene.fly(centre(e.points), 1300); refresh(); },
      text() {
        const f = compare();
        return t("Un mur plus court, sur l’autre rive. ", "A shorter wall, on the other bank. ") + (f?.after && f.moved ? t(`Bâtiments touchés : ${num(f.before.buildings, 0)} avant, ${num(f.after.buildings, 0)} après. L’eau monte de 5 cm ou plus sur ${num(f.moved.upHa, 1)} ha.`, `Buildings touched: ${num(f.before.buildings, 0)} before, ${num(f.after.buildings, 0)} after. Water rises by 5 cm or more on ${num(f.moved.upHa, 1)} ha.`) : waiting());
      }},
    {title: t("Vérifier, puis améliorer", "Verify, then improve"), second: true, enter() { callout.hidden = true; scene.home(); },
      text() { return (runner ? t("Lancez la vérification avec le modèle complet, à droite. ", "Start the verification with the full model, on the right. ") : t("Le modèle complet n’est pas lancé sur ce Mac. ", "The full model is not running on this Mac. ")) + (design.notes.some(n => n.level === "warning") ? t("Une remarque signale un point à revoir : essayez une buse ou un caniveau, puis recalculez.", "A note points at something to review: try a culvert or a drain, then compute again.") : t("Essayez un bassin ou un caniveau, puis recalculez.", "Try a pond or a drain, then compute again.")); }},
  ];
  let steps = all;
  function renderGuide() {
    guide.hidden = !guideOn;
    if (!guideOn) return;
    const s = steps[stepNow], shut = button("guide-close", t("Fermer le guide", "Close the guide"), "close"), back = h("button", {type: "button", id: "guide-back", disabled: !stepNow}, t("Retour", "Back")), next = h("button", {type: "button", id: "guide-next", class: "primary"}, stepNow === steps.length - 1 ? t("Terminer", "Finish") : t("Suivant", "Next"));
    shut.onclick = () => { guideOn = false; renderGuide(); };
    back.onclick = () => goto(stepNow - 1);
    next.onclick = () => { if (stepNow === steps.length - 1) { guideOn = false; renderGuide(); } else goto(stepNow + 1); };
    const text = s.text(), old = guide.querySelector("p");
    if (guide.dataset.step === String(stepNow) && old) { if (old.textContent !== text) old.textContent = text; return; }
    guide.dataset.step = String(stepNow);
    guide.replaceChildren(h("div", {class: "row"}, h("span", {class: "eyebrow"}, stepNow + 1 + " / " + steps.length), shut), h("h2", {}, s.title), h("p", {"aria-live": "polite"}, text), h("div", {class: "buttons"}, back, next));
  }
  function goto(i: number) {
    steps = all.filter(s => s.title !== all[4].title || isExample());
    stepNow = Math.max(0, Math.min(steps.length - 1, i));
    showIdea(steps[stepNow].second ? second : first);
    steps[stepNow].enter(); renderGuide();
  }
  const guideTimer = window.setInterval(() => {
    if (!guideOn) return;
    renderGuide();
    // A step reached before its result: show it as soon as it is there
    if (stepNow === 3 && callout.hidden && compare()?.rise && !guide.dataset.shown) { guide.dataset.shown = "1"; showRise(); }
  }, 400);
  $("guide").onclick = () => { guideOn = !guideOn; delete guide.dataset.shown; delete guide.dataset.step; if (guideOn) goto(0); else renderGuide(); };

  // ---- Start
  renderTime(); renderDesign(); draw3d(); save(); refresh();
  if (guided) { guideOn = true; wantDesign = true; goto(0); }
  void computeDraft();
  const runnerState = () => runner ? runner.message ?? "ready" : "";
  const health = async () => { const was = runnerState(); runner = await runnerHealth(); if (!stop.signal.aborted && was !== runnerState() && !full) renderRuns(); };
  void health();
  const healthTimer = window.setInterval(() => { if (!document.hidden && !full) void health(); }, 8000);
  Object.assign(window, {studio: {scene, data, runs, get design() { return design; }, get minute() { return minute; }}});
  return () => {
    stop.abort(); clearInterval(guideTimer); clearInterval(healthTimer); clearTimeout(saveTimer);
    void saveProject({...project, edits: copyEdits(work.edits), storm, minutes}).catch(() => undefined);
    playing = false; pen.dispose(); runs.clear(); scene.dispose();
  };
}
function svg(d: string) { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"), p = document.createElementNS("http://www.w3.org/2000/svg", "path"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); p.setAttribute("d", d); s.append(p); return s; }

const asked = new URLSearchParams(location.search), start = asked.get("zone");
if (!("WebGL2RenderingContext" in window)) main.replaceChildren(h("div", {class: "wait failed"}, t("Ce navigateur ne peut pas afficher la 3D.", "This browser cannot show 3D.")));
else if (start || asked.has("example")) {
  inZone(false);
  zones = await loadIndex(base).catch(() => []);
  void (async () => { runner = await runnerHealth(); })();
  const id = start ?? EXAMPLE_ZONE;
  if (zones.some(z => z.id === id)) await openZone(id, asked.has("example") ? "example" : undefined); else await showPicker(t("Cette zone n’est pas sur cet ordinateur.", "This zone is not on this computer."));
} else await showPicker();
