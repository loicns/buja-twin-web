/** Release contract and deterministic selection rules for the intervention lab. */
export type Storm = "r10" | "r100";
export type Cmp = "after" | "before" | "diff";
export type VariantKind = "baseline" | "source" | "risk" | "intervention" | "package";
export const STORMS: Storm[] = ["r10", "r100"];
export const CMPS: Cmp[] = ["before", "after", "diff"];

export interface Bi { fr: string; en: string }
export interface LabVariant {
  kind: VariantKind;
  /** The variant it is compared with (null for the baseline). */
  vs: string | null;
  /** Rests on an assumption the app must flag (drains, curve numbers, simplified structures). */
  assumption: boolean;
  fr: string;
  en: string;
  change: Bi;
  caveat?: Bi;
}
export interface LabRun {
  id: string;
  variant: string;
  storm: Storm;
  /** Position of this run's class digit in the lab buildings' "k" string. */
  kidx: number;
  vs: string | null;
  rain_mm: number;
  tiles: string;
  value_tiles: string;
  diff_tiles: string | null;
  stats: { wet_km2_gt_0p1m: number; wet_km2_gt_0p5m: number; max_depth_m: number; change_km2?: { drier_ge_0p1m: number; wetter_ge_0p1m: number } };
  frames?: string;
  factors?: string;
}
export interface Score {
  buildings: number;
  buildings_ge_0p1m: number;
  buildings_ge_0p5m: number;
  buildings_ge_1p5m: number;
  people_ge_0p5m: number;
  wet_km2_ge_0p1m: number;
  wet_km2_ge_0p5m: number;
  vs?: string;
  buildings_better?: number;
  buildings_worse?: number;
  buildings_out_of_ge_0p5m?: number;
  buildings_into_ge_0p5m?: number;
  people_out_of_ge_0p5m?: number;
  people_into_ge_0p5m?: number;
}
export interface LabFocus { id: number; key: string; name: string; bbox_4326: [number, number, number, number] }
export interface Lab {
  version: number;
  box_4326: [number, number, number, number];
  focus: LabFocus[];
  storms: Record<Storm, { rain_T_yr: number; label: Bi }>;
  note: Bi;
  buildings: { tiles: string; k_order: string[] };
  variants: Record<string, LabVariant>;
  runs: LabRun[];
  /** group ("box" or a focus key such as "z5") -> run id -> numbers */
  scorecards: Record<string, Record<string, Score>>;
  diff_classes: { min: number | null; max: number | null; colour: string }[];
}
export interface LabState { focus: string; x: string; storm: Storm; cmp: Cmp }

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const bilingual = (v: unknown): v is Bi => record(v) && typeof v.fr === "string" && typeof v.en === "string";
/** Only release-relative files are allowed, including after URL decoding. */
const file = (v: unknown): v is string => typeof v === "string" && /^(?:[a-zA-Z0-9_-]+\/)+[a-zA-Z0-9_.-]+$/.test(v)
  && !v.split("/").some((p) => p === "." || p === "..");
const bounds = (v: unknown): boolean => Array.isArray(v) && v.length === 4 && v.every(finite)
  && v[0] >= -180 && v[2] <= 180 && v[1] >= -85 && v[3] <= 85 && v[0] < v[2] && v[1] < v[3];

/** Reject incomplete or inconsistent releases before any map layer or scorecard uses them. O(runs × areas). */
export function parseLab(value: unknown): Lab | null {
  if (!record(value)) return null;
  const lab = value as unknown as Lab;
  if (lab.version !== 1 || !bounds(lab.box_4326) || !bilingual(lab.note) || !Array.isArray(lab.focus)
    || !record(lab.storms) || !record(lab.variants) || !record(lab.scorecards)
    || !Array.isArray(lab.runs) || !lab.runs.length || !record(lab.buildings)
    || !file(lab.buildings.tiles) || !Array.isArray(lab.buildings.k_order)) return null;
  const areas = new Set(["box"]);
  for (const f of lab.focus) {
    if (!record(f) || !Number.isInteger(f.id) || f.id <= 0 || f.key !== `z${f.id}` || areas.has(f.key)
      || typeof f.name !== "string" || !f.name || !bounds(f.bbox_4326)) return null;
    areas.add(f.key);
  }
  const kinds: VariantKind[] = ["baseline", "source", "risk", "intervention", "package"];
  for (const [id, v] of Object.entries(lab.variants)) {
    if (!/^[a-z][a-z0-9_]{1,30}$/.test(id) || !record(v) || !kinds.includes(v.kind)
      || !bilingual(v) || !bilingual(v.change) || typeof v.assumption !== "boolean"
      || (v.caveat !== undefined && !bilingual(v.caveat))) return null;
  }
  const ids = new Map<string, LabRun>(), combinations = new Set<string>();
  for (const [i, r] of lab.runs.entries()) {
    if (!record(r) || typeof r.id !== "string" || !/^[a-z][a-z0-9_]{1,60}$/.test(r.id)
      || ids.has(r.id) || !Object.hasOwn(lab.variants, r.variant) || !STORMS.includes(r.storm)
      || r.kidx !== i || lab.buildings.k_order[i] !== r.id || !finite(r.rain_mm) || r.rain_mm < 0
      || !file(r.tiles) || !file(r.value_tiles) || (r.diff_tiles !== null && !file(r.diff_tiles))
      || !record(lab.storms[r.storm]) || !bilingual(lab.storms[r.storm].label)) return null;
    const pair = `${r.variant}:${r.storm}`;
    if (combinations.has(pair)) return null;
    combinations.add(pair);
    ids.set(r.id, r);
  }
  if (lab.buildings.k_order.length !== lab.runs.length) return null;
  for (const r of lab.runs) {
    const base = r.vs === null ? null : ids.get(r.vs);
    if (r.vs !== null && (!base || base.vs !== null || base.storm !== r.storm || base.rain_mm !== r.rain_mm)) return null;
    if ((r.vs === null) !== (lab.variants[r.variant].kind === "baseline") || (!base && r.diff_tiles !== null)) return null;
    if (lab.variants[r.variant].vs !== (base?.variant ?? null)) return null;
  }
  const required: (keyof Score)[] = ["buildings", "buildings_ge_0p1m", "buildings_ge_0p5m", "buildings_ge_1p5m",
    "people_ge_0p5m", "wet_km2_ge_0p1m", "wet_km2_ge_0p5m"];
  const changes: (keyof Score)[] = ["buildings_better", "buildings_worse", "buildings_out_of_ge_0p5m",
    "buildings_into_ge_0p5m", "people_out_of_ge_0p5m", "people_into_ge_0p5m"];
  for (const area of areas) {
    const scores = lab.scorecards[area];
    if (!record(scores)) return null;
    for (const r of lab.runs) {
      const s = scores[r.id];
      if (!record(s) || [...required, ...(r.vs ? changes : [])].some((k) => !finite(s[k]) || (s[k] as number) < 0)
        || s.buildings_ge_1p5m > s.buildings_ge_0p5m || s.buildings_ge_0p5m > s.buildings_ge_0p1m
        || s.buildings_ge_0p1m > s.buildings || s.wet_km2_ge_0p5m > s.wet_km2_ge_0p1m) return null;
      if (r.vs) {
        const b = scores[r.vs];
        if (!record(b) || s.vs !== r.vs || s.buildings !== b.buildings
          || s.buildings_ge_0p5m !== b.buildings_ge_0p5m - s.buildings_out_of_ge_0p5m! + s.buildings_into_ge_0p5m!) return null;
      }
    }
  }
  const limits = [[null, -0.5], [-0.5, -0.1], [0.1, 0.5], [0.5, null]];
  if (!Array.isArray(lab.diff_classes) || lab.diff_classes.length !== limits.length
    || lab.diff_classes.some((d, i) => !record(d) || d.min !== limits[i][0] || d.max !== limits[i][1]
      || typeof d.colour !== "string" || !/^#[0-9a-fA-F]{6}$/.test(d.colour))) return null;
  return lab;
}

export const runOf = (lab: Lab, variant: string, storm: Storm): LabRun | null =>
  lab.runs.find((r) => r.variant === variant && r.storm === storm) ?? null;
export const runById = (lab: Lab, id: string | null | undefined): LabRun | null => (id ? lab.runs.find((r) => r.id === id) ?? null : null);
export const focusKeys = (lab: Lab): string[] => [...lab.focus.map((f) => f.key), "box"];
export const scoreOf = (lab: Lab, focus: string, run: LabRun | null): Score | null => (run ? lab.scorecards[focus]?.[run.id] ?? null : null);

/** Variants in the order the release lists them, grouped for the panel. */
export const GROUP_ORDER: { id: string; kinds: VariantKind[] }[] = [
  { id: "base", kinds: ["baseline"] },
  { id: "source", kinds: ["source"] },
  { id: "act", kinds: ["intervention", "package"] },
  { id: "risk", kinds: ["risk"] },
];

/** Fills in and corrects a lab state (from a link, or a first visit) against what this release holds. */
export function validLab(lab: Lab, want: Partial<LabState>): LabState {
  const keys = focusKeys(lab);
  const focus = want.focus && keys.includes(want.focus) ? want.focus : keys.includes("z5") ? "z5" : keys[0];
  const storms = STORMS.filter((s) => lab.runs.some((r) => r.storm === s));
  const storm: Storm = want.storm && storms.includes(want.storm) ? want.storm : storms.includes("r100") ? "r100" : storms[0];
  // the storm wins: an experiment not run at this storm gives way to the first one that is (its row is disabled anyway)
  let x = want.x && Object.hasOwn(lab.variants, want.x) && runOf(lab, want.x, storm) ? want.x : "";
  if (!x) {
    // first visit: the first experiment that has a run at this storm, else the baseline
    x = Object.keys(lab.variants).find((v) => lab.variants[v].kind === "intervention" && runOf(lab, v, storm))
      ?? Object.keys(lab.variants).find((v) => lab.variants[v].kind !== "baseline" && runOf(lab, v, storm))
      ?? Object.keys(lab.variants).find((v) => runOf(lab, v, storm)) ?? "x_base";
  }
  const selected = runOf(lab, x, storm);
  const hasVs = !!runById(lab, selected?.vs);
  const cmp: Cmp = hasVs ? (want.cmp && CMPS.includes(want.cmp) && (want.cmp !== "diff" || selected?.diff_tiles) ? want.cmp : selected?.diff_tiles ? "diff" : "after") : "after";
  return { focus, x, storm, cmp };
}

/** The run the map shows for a lab state: the experiment ("after", "diff") or its baseline ("before"). */
export function shownRun(lab: Lab, ls: LabState): LabRun | null {
  const run = runOf(lab, ls.x, ls.storm);
  if (!run) return null;
  return ls.cmp === "before" ? runById(lab, run.vs) ?? run : run;
}
