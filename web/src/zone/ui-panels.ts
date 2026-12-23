/** The two side panels. Each function rebuilds its part from plain values and reports back through callbacks. */
import { h, svgEl } from "../dom";
import { button, icon, num, t } from "../city/interface";
import { time } from "../city/records";
import type { Design, Edit, EditKind, Zone, ZoneRun } from "./contract";
import type { Point } from "./ui-geo";
import { faults, FAULTS, KIND_IDS, KINDS, MAX_EDITS, quantities, type Limit, type Quantity } from "./ui-model";
import { depthAt, type Agreement, type Change, type Summary } from "./ui-stats";

const glyphs: Record<EditKind, string> = {
  wall: "M3 18V8h18v10zM3 13h18M9 8v5M15 8v5M6 13v5M12 13v5M18 13v5",
  road: "M2 18h20M5 18l4-8h6l4 8M12 10v2m0 3v2",
  drain: "M2 8h5v8h10V8h5M9 12q1.5-1.4 3 0t3 0",
  pond: "M2 8h3l3 8h8l3-8h3M7 12q1.700-1.400 3.300 0t3.400 0 3.300 0",
  building: "M5 20V7l7-4 7 4v13zM9 10h1m4 0h1M9 14h1m4 0h1M11 20v-3h2v3",
  culvert: "M3 5h18v14H3zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8M8.500 12h7",
};
export const glyph = (kind: EditKind) => svgEl(`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${glyphs[kind]}"/></svg>`);
export const kindName = (kind: EditKind) => t(KINDS[kind].fr, KINDS[kind].en);
const mini = (id: string, title: string, sign: Parameters<typeof icon>[0] | "copy" | "trash" | "undo" | "redo", press: () => void, disabled = false) => {
  const own: Record<string, string> = {copy: "M8 8h12v12H8zM4 16V4h12", trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5", undo: "M9 5L4 10l5 5M4 10h10a6 6 0 0 1 0 12h-3", redo: "M15 5l5 5-5 5M20 10H10a6 6 0 0 0 0 12h3"};
  const b = h("button", {type: "button", id, title, "aria-label": title, disabled}, own[sign] ? svgEl(`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${own[sign]}"/></svg>`) : icon(sign as Parameters<typeof icon>[0]));
  b.onclick = press;
  return b;
};

/** Amounts in words. `measured`, from the grid: mean height of a road or depth of a pond (m), or volume cut for a drain (m³). */
export function amounts(e: Edit, measured?: number): string {
  const q: Quantity = quantities(measured !== undefined && (e.kind === "road" || e.kind === "pond") ? {...e, size: measured} : e), out: string[] = [];
  if (q.length !== undefined && e.kind !== "culvert") out.push(num(q.length, 0) + (e.kind === "wall" ? t(" m de mur", " m of wall") : " m"));
  if (e.kind === "culvert") out.push(num(q.length, 1) + " m · " + num(q.section, 1) + " m²");
  if (q.area !== undefined && (e.kind === "pond" || e.kind === "building")) out.push(num(q.area, 0) + " m²");
  if (q.cut !== undefined) out.push(num(e.kind === "drain" && measured !== undefined ? measured : q.cut, 0) + t(" m³ de déblai", " m³ cut"));
  if (q.fill !== undefined) out.push(num(q.fill, 0) + t(" m³ de remblai", " m³ fill"));
  return out.join(" · ");
}

export interface DesignView {
  project: string; edits: Edit[]; selected: string | null; notes: Design["notes"]; zone: Zone;
  tool: EditKind | null; placed: number; canUndo: boolean; canRedo: boolean;
  measured(e: Edit): number | undefined; under(e: Edit): number;
  sizes(kind: EditKind): {width: number; size: number};
}
export interface DesignActions {
  start(kind: EditKind | null): void; finish(): void; back(): void;
  select(id: string | null, fly?: boolean): void; change(id: string, patch: Partial<Edit>, tag?: string): void; size(kind: EditKind, patch: {width?: number; size?: number}): void;
  duplicate(id: string): void; remove(id: string): void; undo(): void; redo(): void; projects(): void;
}
function field(id: string, rule: Limit, value: number, change: (v: number) => void) {
  const input = h("input", {id, type: "number", min: rule.min, max: rule.max, step: rule.step, value: Number(value.toFixed(2)), inputmode: "decimal"});
  const range = num(rule.min, 1) + " – " + num(rule.max, rule.max % 1 ? 1 : 0) + " m";
  const note = h("small", {id: id + "-range"}, range);
  input.setAttribute("aria-describedby", id + "-range");
  input.oninput = () => {
    const v = input.valueAsNumber, ok = v >= rule.min && v <= rule.max;
    input.setAttribute("aria-invalid", String(!ok));
    if (ok) change(v);
  };
  input.onblur = () => { if (input.getAttribute("aria-invalid") === "true") { input.value = String(value); input.removeAttribute("aria-invalid"); } };
  return h("label", {class: "field"}, h("span", {}, t(rule.fr, rule.en)), h("span", {class: "unit"}, input, "m"), note);
}
export function designPanel(v: DesignView, a: DesignActions): Node[] {
  const title = h("button", {type: "button", class: "project-name", title: t("Projets", "Projects")}, h("span", {}, v.project), icon("right"));
  title.onclick = a.projects;
  const out: Node[] = [h("div", {class: "row"}, title, h("div", {class: "pair"},
    mini("undo", t("Annuler (Cmd Z)", "Undo (Cmd Z)"), "undo", a.undo, !v.canUndo), mini("redo", t("Rétablir (Maj Cmd Z)", "Redo (Shift Cmd Z)"), "redo", a.redo, !v.canRedo)))];
  out.push(h("div", {class: "kinds", role: "group", "aria-label": t("Dessiner", "Draw")}, ...KIND_IDS.map((kind, i) => {
    const b = h("button", {type: "button", id: "draw-" + kind, "aria-pressed": String(v.tool === kind), title: kindName(kind) + " (" + (i + 1) + ")", disabled: v.edits.length >= MAX_EDITS}, glyph(kind), h("span", {}, kindName(kind)));
    b.onclick = () => a.start(v.tool === kind ? null : kind);
    return b;
  })));
  if (v.tool) {
    const kind = v.tool, k = KINDS[kind], s = v.sizes(kind), enough = v.placed >= k.points;
    const done = h("button", {type: "button", id: "finish", disabled: !enough}, t("Terminer", "Finish")), stop = h("button", {type: "button", id: "stop-draw"}, t("Annuler", "Cancel"));
    done.onclick = a.finish; stop.onclick = () => a.start(null);
    out.push(h("section", {class: "drawing"}, h("p", {}, t(k.hintFr, k.hintEn) + ". ", kind === "culvert" ? null : t("Double-clic ou Entrée pour terminer. Maj : angle droit.", "Double-click or Enter to finish. Shift: right angle.")),
      h("div", {class: "pairs"}, k.width ? field("tool-width", k.width, s.width, width => a.size(kind, {width})) : null, field("tool-size", k.size, s.size, size => a.size(kind, {size}))),
      h("div", {class: "buttons"}, done, stop)));
  }
  if (!v.edits.length && !v.tool) out.push(h("p", {class: "empty"}, t("Choisissez un outil, puis cliquez sur le terrain.", "Choose a tool, then click on the ground.")));
  const list = h("ul", {class: "objects", "aria-label": t("Objets dessinés", "Drawn objects")});
  for (const e of v.edits) {
    const notes = v.notes.filter(n => n.edit === e.id), warned = notes.some(n => n.level === "warning") || faults(e, v.zone).length > 0, on = e.id === v.selected;
    const row = h("button", {type: "button", class: "object", "aria-expanded": String(on)}, glyph(e.kind), h("span", {}, h("b", {}, e.name), h("small", {}, amounts(e, v.measured(e)))),
      warned ? h("em", {title: t("À vérifier", "Check this"), "aria-label": t("À vérifier", "Check this")}, "!") : null);
    row.onclick = () => a.select(on ? null : e.id, true);
    const item = h("li", {class: on ? "on" : ""}, row);
    if (on) item.append(details(e, v, a, notes));
    list.append(item);
  }
  if (v.edits.length) out.push(list);
  return out;
}
function details(e: Edit, v: DesignView, a: DesignActions, notes: Design["notes"]) {
  const k = KINDS[e.kind], under = v.under(e);
  const name = h("input", {type: "text", id: "object-name", value: e.name, maxlength: 80, "aria-label": t("Nom de l’objet", "Object name")});
  name.onchange = () => { const text = name.value.replace(/[\u0000-\u001f\u007f]/g, " ").trim(); if (text) a.change(e.id, {name: text}); else name.value = e.name; };
  const points = h("details", {class: "points"}, h("summary", {}, t("Points", "Points") + " · " + e.points.length));
  const coordinates = (e.points as Point[]).map((p, i) => h("div", {class: "xy"}, h("span", {}, String(i + 1)), ...([0, 1] as const).map(axis => {
    const input = h("input", {type: "number", step: .1, value: p[axis].toFixed(1), "aria-label": (axis ? t("Nord", "North") : t("Est", "East")) + " " + (i + 1)});
    input.onchange = () => { if (Number.isFinite(input.valueAsNumber)) a.change(e.id, {points: e.points.map((q, j) => j === i ? (axis ? [q[0], input.valueAsNumber] : [input.valueAsNumber, q[1]]) as Point : q)}); };
    return input;
  })));
  points.append(h("small", {}, "EPSG:32735 · m"), ...coordinates);
  return h("div", {class: "details"}, name, h("div", {class: "pairs"},
      k.width ? field("edit-width", k.width, e.width, width => a.change(e.id, {width}, "width" + e.id)) : null, field("edit-size", k.size, e.size, size => a.change(e.id, {size}, "size" + e.id))),
    ...faults(e, v.zone).map(f => h("p", {class: "note warn"}, t(FAULTS[f].fr, FAULTS[f].en))),
    ...notes.map(n => h("p", {class: "note" + (n.level === "warning" ? " warn" : "")}, t(n.fr, n.en))),
    under ? h("p", {class: "note warn"}, under > 1 ? t(`Environ ${under} bâtiments existants se trouvent à cet endroit.`, `About ${under} existing buildings stand here.`) : t("Un bâtiment existant se trouve à cet endroit.", "One existing building stands here.")) : null,
    points, h("div", {class: "buttons"}, mini("copy-object", t("Dupliquer (Cmd D)", "Duplicate (Cmd D)"), "copy", () => a.duplicate(e.id)), mini("delete-object", t("Supprimer", "Delete"), "trash", () => a.remove(e.id))));
}

// ---- Results ---------------------------------------------------------------------------------------------------
export interface ResultView {
  before: Summary | null; after: Summary | null; rise: Change | null; moved: {upHa: number; downHa: number} | null;
  verified: boolean; stale: boolean; edits: number; minutes: number;
  balance: number | null; agreement: {value: Agreement; of: "design" | "present"} | null;
}
const signed = (d: number, digits: number) => (d > 0 ? "+" : d < 0 ? "−" : "") + num(Math.abs(d), digits);
export function resultsPanel(v: ResultView, a: {rise(): void; difference(): void}): Node[] {
  if (!v.before) return [];
  const row = (label: string, before: number, after: number | undefined, digits: number, unit: string) => {
    const d = after === undefined ? 0 : Number((after - before).toFixed(digits));
    return h("tr", {}, h("th", {scope: "row"}, label), h("td", {}, num(before, digits) + unit), h("td", {}, after === undefined ? "–" : num(after, digits) + unit),
      h("td", {class: d < 0 ? "less" : d > 0 ? "more" : ""}, after === undefined ? "" : d ? signed(d, digits) : "="));
  };
  const b = v.before, c = v.after ?? undefined, ha = " ha";
  const out: Node[] = [h("div", {class: "row"}, h("h2", {}, t("Au plus haut de l’eau", "At the highest water") + t(", sur ", ", over ") + v.minutes / 60 + " h"), h("span", {class: "tag" + (v.verified ? " full" : "")}, v.verified ? t("Modèle complet", "Full model") : t("Esquisse", "Draft"))),
    h("table", {class: "figures"}, h("thead", {}, h("tr", {}, h("td", {}), h("th", {scope: "col"}, t("Avant", "Before")), h("th", {scope: "col"}, t("Après", "After")), h("th", {scope: "col"}, t("Écart", "Change")))),
      h("tbody", {}, row(t("Surface ≥ 0,10 m", "Area ≥ 0.10 m"), b.wetHa, c?.wetHa, 1, ha), row(t("Surface ≥ 0,50 m", "Area ≥ 0.50 m"), b.deepHa, c?.deepHa, 1, ha),
        row(t("Bâtiments ≥ 0,10 m", "Buildings ≥ 0.10 m"), b.buildings, c?.buildings, 0, ""), row(t("Bâtiments ≥ 0,50 m", "Buildings ≥ 0.50 m"), b.buildingsDeep, c?.buildingsDeep, 0, "")))];
  if (v.stale) out.push(h("p", {class: "note warn"}, t("Le dessin a changé. Relancez le calcul pour voir son effet.", "The drawing has changed. Compute again to see its effect.")));
  if (v.moved) {
    const show = h("button", {type: "button", id: "show-rise"}, t("Montrer", "Show me"));
    show.onclick = a.rise;
    const map = h("button", {type: "button", id: "show-change"}, t("Voir la carte", "See the map"));
    map.onclick = a.difference;
    out.push(h("section", {class: "effects"},
      h("div", {class: "effect less"}, h("i", {}), h("span", {}, t("Moins d’eau", "Less water"), h("small", {}, t("baisse de 5 cm ou plus", "5 cm lower or more"))), h("b", {}, num(v.moved.downHa, 1) + ha)),
      h("div", {class: "effect more"}, h("i", {}), h("span", {}, t("Plus d’eau", "More water"), h("small", {}, t("hausse de 5 cm ou plus", "5 cm higher or more"))), h("b", {}, num(v.moved.upHa, 1) + ha)), map,
      v.rise ? h("div", {class: "effect rise"}, h("span", {}, t("Plus forte hausse", "Largest increase"), h("small", {}, num(v.rise.before) + " → " + num(v.rise.after) + " m")), h("b", {}, "+" + num(v.rise.rise) + " m"), show) :
        h("p", {class: "note"}, t("Aucune hausse mesurable hors du dessin.", "No measurable increase outside the drawing."))));
  }
  if (v.agreement) out.push(h("section", {class: "agree"}, h("h3", {}, t("Esquisse et modèle complet", "Draft and full model")), h("p", {},
    t(`${num(v.agreement.value.shared * 100, 0)} % de surface mouillée en commun à 0,10 m, écart médian ${num(v.agreement.value.median)} m (${v.agreement.of === "design" ? "projet" : "situation présente"}).`,
      `${num(v.agreement.value.shared * 100, 0)}% of the wet area in common at 0.10 m, median difference ${num(v.agreement.value.median)} m (${v.agreement.of === "design" ? "design" : "present situation"}).`)),
    h("small", {}, t("Deux calculs comparés entre eux, pas à des mesures. Leurs chiffres « avant » diffèrent un peu : comparez avant et après dans le même calcul.", "Two calculations compared with each other, not with measurements. Their “before” figures differ a little: compare before and after within the same calculation."))));
  if (v.balance !== null) out.push(h("p", {class: "balance"}, t("Bilan d’eau de l’esquisse : écart de ", "Water balance of the draft: residual "), h("b", {}, v.balance < .0001 ? t("moins de 0,01 %", "below 0.01%") : num(v.balance * 100) + " %")));
  return out;
}

export interface Lines {before?: ZoneRun; after?: ZoneRun; cell: number; minutes: number; minute: number}
/** Depth over time, both situations on one axis. */
export function depthChart(l: Lines): SVGElement {
  const w = 288, high = 104, x0 = 30, y1 = 84, read = (r: ZoneRun | undefined) => r?.frames.map(f => [f.minute, depthAt(r, l.cell, f.minute) ?? 0]) ?? [];
  const a = read(l.before), b = read(l.after), most = Math.max(.2, ...a.map(p => p[1]), ...b.map(p => p[1])), step = most > 2 ? 1 : most > 1 ? .5 : most > .4 ? .2 : .1, top = Math.ceil(most / step - 1e-9) * step;
  const x = (m: number) => x0 + m / l.minutes * (w - x0 - 6), y = (d: number) => y1 - d / top * (y1 - 10);
  const path = (p: number[][]) => p.map(([m, d], i) => (i ? "L" : "M") + x(m).toFixed(1) + " " + y(d).toFixed(1)).join("");
  const rules = [0, top / 2, top].map(d => `<path class="rule" d="M${x0} ${y(d).toFixed(1)}H${w - 6}"/><text x="${x0 - 5}" y="${(y(d) + 3.5).toFixed(1)}" text-anchor="end">${num(d, step < .2 || (top / 2) % .1 > .001 ? 2 : 1)}</text>`).join("");
  const hours = Array.from({length: Math.floor(l.minutes / 60) + 1}, (_, i) => i).filter(i => l.minutes <= 240 || i % 2 === 0).map(i => `<text x="${x(i * 60).toFixed(1)}" y="${high - 6}" text-anchor="${i ? i * 60 === l.minutes ? "end" : "middle" : "start"}">${i} h</text>`).join("");
  const svg = svgEl(`<svg class="depth-chart" viewBox="0 0 ${w} ${high}" role="img">${rules}${hours}${l.minute >= 0 ? `<path class="now" d="M${x(Math.min(l.minute, l.minutes)).toFixed(1)} 8V${y1}"/>` : ""}<path class="before" d="${path(a)}"/><path class="after" d="${path(b)}"/></svg>`);
  svg.setAttribute("aria-label", t("Hauteur d’eau au cours du temps, en mètres", "Water depth over time, in metres"));
  return svg;
}
export function probePanel(v: {title: string; sub: string; before: number | null; after: number | null; paired: boolean; lines: Lines}, close: () => void): Node[] {
  const shut = button("close-probe", t("Fermer", "Close"), "close");
  shut.onclick = close;
  const figure = (d: number | null) => d === null ? "–" : num(d) + " m";
  return [h("div", {class: "row"}, h("h2", {}, v.title), shut), h("small", {}, v.sub),
    h("small", {class: "when"}, t("Hauteur d’eau ", "Water depth ") + (v.lines.minute < 0 ? t("au pic", "at the peak") : t("à ", "at ") + time(Math.round(v.lines.minute)))),
    h("div", {class: "reading"}, h("span", {class: "k-before"}, t("Avant", "Before"), h("b", {}, figure(v.before))), v.paired ? h("span", {class: "k-after"}, t("Après", "After"), h("b", {}, figure(v.after))) : null), depthChart(v.lines) as unknown as Node];
}
