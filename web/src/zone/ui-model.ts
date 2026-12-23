/** What may be drawn, with which sizes, and the undo history. No page or 3D code here. */
import type { Edit, EditKind } from "./contract";
import { LIMITS } from "./design.ts";
import { area, crossesItself, lineLength, LINES, RINGS, within, type Frame, type Point } from "./ui-geo.ts";

export interface Limit {min: number; max: number; step: number; start: number; fr: string; en: string}
export interface Kind {
  fr: string; en: string; hintFr: string; hintEn: string;
  points: number;                         // fewest points
  width?: Limit; size: Limit;
}
const limit = (fr: string, en: string, start: number, [min, max]: [number, number], step = .1): Limit => ({fr, en, start, min, max, step});
export const KINDS: Record<EditKind, Kind> = {
  wall: {fr: "Mur", en: "Wall", points: 2, hintFr: "Cliquez le long du mur", hintEn: "Click along the wall",
    size: limit("Hauteur", "Height", 1.5, LIMITS.wall.size)},
  road: {fr: "Route surélevée", en: "Raised road", points: 2, hintFr: "Cliquez le long de l’axe", hintEn: "Click along the centre line",
    width: limit("Largeur", "Width", 8, LIMITS.road.width, .5), size: limit("Hauteur", "Height", 1, LIMITS.road.size)},
  drain: {fr: "Caniveau", en: "Drain", points: 2, hintFr: "Cliquez de l’amont vers l’aval", hintEn: "Click from upstream to downstream",
    width: limit("Largeur", "Width", 3, LIMITS.drain.width, .5), size: limit("Profondeur", "Depth", 1.5, LIMITS.drain.size)},
  pond: {fr: "Bassin", en: "Pond", points: 3, hintFr: "Cliquez le contour du bassin", hintEn: "Click around the pond",
    size: limit("Profondeur", "Depth", 2, LIMITS.pond.size)},
  building: {fr: "Bâtiment", en: "Building", points: 3, hintFr: "Cliquez le contour du bâtiment", hintEn: "Click around the building",
    size: limit("Hauteur", "Height", 6, LIMITS.building.size, .5)},
  culvert: {fr: "Buse", en: "Culvert", points: 2, hintFr: "Cliquez l’entrée puis la sortie", hintEn: "Click the inlet, then the outlet",
    width: limit("Largeur", "Width", 2, LIMITS.culvert.width), size: limit("Hauteur d’ouverture", "Opening height", 1.5, LIMITS.culvert.size)},
};
export const KIND_IDS = Object.keys(KINDS) as EditKind[];
export const MAX_EDITS = 200, MAX_POINTS = 200;
export const isLine = (kind: EditKind) => LINES.includes(kind);
export const isRing = (kind: EditKind) => RINGS.includes(kind);
export const clampTo = (rule: Limit, value: number) => Math.min(rule.max, Math.max(rule.min, value));

export type Fault = "points" | "short" | "small" | "crossed" | "outside" | "partly" | "width" | "size" | "many";
/** "partly" is a warning: the part beyond the zone is ignored. Everything else must be fixed first. */
export function faults(edit: Pick<Edit, "kind" | "points" | "width" | "size">, zone: Frame): Fault[] {
  const kind = KINDS[edit.kind], found: Fault[] = [], p = edit.points as Point[];
  if (p.length < kind.points || (edit.kind === "culvert" && p.length !== 2)) return ["points"];
  if (p.length > MAX_POINTS) found.push("many");
  if (isRing(edit.kind)) {
    if (crossesItself(p)) found.push("crossed");
    else if (area(p) < 10) found.push("small");
  } else if (lineLength(p) < 2) found.push("short");
  const inside = p.filter(q => within(zone, q)).length;
  if (!inside) found.push("outside"); else if (inside < p.length) found.push("partly");
  if (kind.width && !(edit.width >= kind.width.min && edit.width <= kind.width.max)) found.push("width");
  if (!(edit.size >= kind.size.min && edit.size <= kind.size.max)) found.push("size");
  return found;
}
export const blocking = (list: Fault[]) => list.filter(f => f !== "partly");
export const FAULTS: Record<Fault, {fr: string; en: string}> = {
  points: {fr: "Il manque des points.", en: "More points are needed."},
  short: {fr: "Trop court : 2 m au moins.", en: "Too short: 2 m at least."},
  small: {fr: "Trop petit : 10 m² au moins.", en: "Too small: 10 m² at least."},
  crossed: {fr: "Le contour se croise.", en: "The outline crosses itself."},
  outside: {fr: "Hors de la zone.", en: "Outside the zone."},
  partly: {fr: "Dépasse la zone : la partie extérieure est ignorée.", en: "Extends beyond the zone: the outer part is ignored."},
  width: {fr: "Largeur hors limites.", en: "Width out of range."},
  size: {fr: "Hauteur ou profondeur hors limites.", en: "Height or depth out of range."},
  many: {fr: "Trop de points.", en: "Too many points."},
};

/** Geometric quantities from the drawing itself, before any allowance for slopes, joints or ground preparation. */
export interface Quantity {length?: number; area?: number; cut?: number; fill?: number; face?: number; volume?: number; section?: number}
export function quantities(e: Pick<Edit, "kind" | "points" | "width" | "size">): Quantity {
  const p = e.points as Point[], length = lineLength(p);
  switch (e.kind) {
    case "wall": return {length, face: length * e.size};
    case "road": return {length, area: length * e.width, fill: length * e.width * e.size};
    case "drain": return {length, area: length * e.width, cut: length * e.width * e.size};
    case "pond": return {area: area(p), cut: area(p) * e.size};
    case "building": return {area: area(p), volume: area(p) * e.size};
    case "culvert": return {length, section: e.width * e.size};
  }
}

export const newId = () => "e" + Array.from(crypto.getRandomValues(new Uint8Array(6)), b => b.toString(16).padStart(2, "0")).join("");
export const copyEdits = (edits: Edit[]): Edit[] => edits.map(e => ({...e, points: e.points.map(p => [p[0], p[1]] as Point)}));
/** "Mur 3": the first number not used by a name of the same kind. */
export function nextName(edits: Edit[], label: string): string {
  const used = new Set(edits.map(e => e.name));
  let i = 1;
  while (used.has(label + " " + i)) i++;
  return label + " " + i;
}

/** Whole-list snapshots: a design has at most a few hundred points. Changes with the same tag merge into one step. */
export class History {
  private past: Edit[][] = [];
  private future: Edit[][] = [];
  private tag = "";
  private limit: number;
  edits: Edit[];
  constructor(edits: Edit[] = [], limit = 100) { this.edits = copyEdits(edits); this.limit = limit; }
  get canUndo() { return this.past.length > 0; }
  get canRedo() { return this.future.length > 0; }
  change(next: Edit[], tag = "") {
    if (JSON.stringify(next) === JSON.stringify(this.edits)) return;
    if (!tag || tag !== this.tag) {
      this.past.push(this.edits);
      if (this.past.length > this.limit) this.past.shift();
    }
    this.tag = tag;
    this.future = [];
    this.edits = copyEdits(next);
  }
  /** The next change starts a new step even with the same tag. */
  settle() { this.tag = ""; }
  undo(): boolean {
    const last = this.past.pop();
    if (!last) return false;
    this.future.push(this.edits);
    this.edits = last;
    this.tag = "";
    return true;
  }
  redo(): boolean {
    const next = this.future.pop();
    if (!next) return false;
    this.past.push(this.edits);
    this.edits = next;
    this.tag = "";
    return true;
  }
}
