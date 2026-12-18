import { DATA_BASE } from "./config";
import { readPlaces, readRenders, relativeAsset, type Place, type PlaceRender } from "./place-model";
import { parseCsv } from "./csv";

/** "s1", "s2", "s3" (the headline storms, keys 1/2/3) or, from v20261202, a cell of the outlook matrix ("o_high_record_r10"). */
export type ScenarioId = string;
/** The three headline scenarios: always present, always in this order. */
export const SCENARIO_IDS: ScenarioId[] = ["s1", "s2", "s3"];
export const isHeadline = (id: ScenarioId): boolean => SCENARIO_IDS.includes(id);

export type LakeKey = "mean" | "2024" | "high";
export type RusiziKey = "normal" | "annual_max" | "record";
export type RainKey = "r0" | "r10" | "r100";
export interface Drivers { lake: LakeKey; rusizi: RusiziKey; rain: RainKey }
export const LAKE_KEYS: LakeKey[] = ["mean", "2024", "high"];
export const RUSIZI_KEYS: RusiziKey[] = ["normal", "annual_max", "record"];
export const RAIN_KEYS: RainKey[] = ["r0", "r10", "r100"];
/** From v20261202 (pipelines/outlook.py): the lake x Rusizi x rain matrix and where today stands in it. */
export interface Outlook {
  drivers: { lake: { key: LakeKey; m: number }[]; rusizi: { key: RusiziKey; m3s: number }[]; rain: { key: RainKey; T_yr: number | null }[] };
  /** "lake|rusizi|rain" -> scenario id */
  cells: Record<string, ScenarioId>;
  rusizi_source: { what: string; years: [number, number]; bias: string; peak_2024_m3s: number };
  now: {
    lake: { date: string; m: number; row: LakeKey; peak_2024_m: number } | null;
    rusizi: { issued: string; until: string; max_m3s: number; max_on: string; share_of_years_below_pct: number; row: RusiziKey } | null;
    /** Always "not_forecast": the app never shows a rain forecast. */
    rain: "not_forecast";
    built: string;
  };
}
export const cellKey = (d: Drivers): string => `${d.lake}|${d.rusizi}|${d.rain}`;

export interface Scenario {
  id: ScenarioId;
  run_id: string;
  label: string;
  rain_mm: number;
  rain_T_yr: number | null;
  storm_hours: number;
  lake_stage_m_egm2008: number;
  stats: { wet_km2_gt_0p1m: number; wet_km2_gt_0p5m: number; max_depth_m: number };
  /** From v20261202: the matrix cell (null for the S3 benchmark), the Rusizi flow (m3/s) and the character of this
   *  scenario in the buildings' "k" string. */
  drivers?: Drivers | null;
  rusizi_m3s?: number | null;
  kidx?: number;
  headline?: boolean;
}
export interface ClassDef { min: number; max: number | null; colour: string }
export interface Catalog {
  version: string;
  bounds_4326: [number, number, number, number];
  depth_classes: ClassDef[];
  depth_dry_alpha?: number;
  vegetation: { trees: number; canopy_km2_ge_2m: number; canopy_classes: ClassDef[] };
  scenarios: Scenario[];
  /** From v20261128: zoomed-out building fabric rasters, one per scenario (pipelines/building_preview.py). */
  building_preview?: { files: Record<ScenarioId, string>; min_zoom: number; max_zoom: number };
  outlook?: Outlook;
  published_area?: string;
  /** From v20261202: Burundi inside the model bounds (polygons of lon/lat rings). The model also covers the DR Congo
   *  bank of the Rusizi, which is not published. */
  published_polygon_4326?: number[][][][];
  /** From the first release with a flood lab (pipelines/lab.py): where its lab.json is and how many runs it holds. */
  lab?: { file: string; runs: number };
  /** From the first release with the Africa flood screen (pipelines/africa_screen.py): where its screen.json is. */
  screen?: { path: string; kind: string };
  places?: { file: string };
  place_renders?: { file: string };
}

/** Whether a point is in the published area (always true for releases without a published polygon). */
export function inPublished(cat: Catalog, lng: number, lat: number): boolean {
  const polys = cat.published_polygon_4326;
  if (!polys) return true;
  const inRing = (r: number[][]): boolean => {
    let inside = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [xi, yi] = r[i], [xj, yj] = r[j];
      if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  return polys.some(([outer, ...holes]) => inRing(outer) && !holes.some(inRing));
}
export interface ScenarioExposure {
  buildings_ge_0p1m: number;
  buildings_ge_0p5m: number;
  buildings_ge_1p5m: number;
  people_ge_0p5m: number;
}
export type Summary = Record<ScenarioId, ScenarioExposure> & { buildings_total: number; people_total: number };
/** Every scenario of the release, headline first (three before v20261202, 28 from it). */
export const scenarioIds = (r: Release): ScenarioId[] => r.catalog.scenarios.map((s) => s.id);
export const scenarioOf = (r: Release, id: ScenarioId): Scenario | undefined => r.catalog.scenarios.find((s) => s.id === id);
export interface Zone {
  /** Stable id from the release (null in releases before v20261127, which keyed zones by name). */
  id: number | null;
  name: string;
  buildings: number;
  people: number;
  buildings05: Record<ScenarioId, number>;
  people05: Record<ScenarioId, number>;
  /** [west, south, east, north] and a label point, for flying to the zone; null in older releases. */
  bbox: [number, number, number, number] | null;
  at: [number, number] | null;
  /** Share of ground under canopy of 2 m or more, and detected trees per hectare (descriptive; not a model input). */
  canopyPct: number | null;
  treesHa: number | null;
  /** "mairie" or, from v20261202, "gatumba_plain" (cells west of the Mairie, to the DR Congo border). */
  group: string | null;
}
export type CalibrationStatus = "none" | "partial" | "calibrated";
export interface Validation {
  /** Older releases (up to v20261128) carry a plain string here; read it with calibrationStatus(). */
  calibration?: string | { status: CalibrationStatus; basis: string; events: string[]; metrics: unknown; date: string | null };
  sfincs_vs_copernicus_s4: { csi: number; hit_rate: number; far: number; model_km2: number; copernicus_km2: number };
  sfincs_rain100_vs_gfm_2024: { observed_km2: number; model_km2: number; hit_rate: number };
}
/** What the release says about calibration. Anything unrecognised, and every older release, counts as "none". */
export function calibrationStatus(v: Validation): CalibrationStatus {
  const s = typeof v.calibration === "object" && v.calibration ? v.calibration.status : "none";
  return s === "partial" || s === "calibrated" ? s : "none";
}
export interface Release {
  base: string;
  catalog: Catalog;
  summary: Summary;
  zones: Zone[];
  validation: Validation;
  places: Place[];
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return (await r.json()) as T;
}

/**
 * Oldest release a link may pin. Releases before v20261128 are built on FABDEM terrain (non-commercial licence) and
 * include satellite-traced building footprints, so a pin to one of them opens the live release instead.
 */
export const MIN_RELEASE = "v20261128";
const pinnable = (v: string | null): v is string => !!v && /^v\d{8}[a-z]?$/.test(v) && v >= MIN_RELEASE;

export async function loadRelease(pin: string | null = null): Promise<Release> {
  // Never hard-code a version: current.json names the live release. A link may pin one (?release=v...).
  const current = pinnable(pin) ? pin : (await getJson<{ current: string }>(`${DATA_BASE}/current.json`)).current;
  const base = `${DATA_BASE}/${current}`;
  const [catalog, summary, zonesCsv, validation] = await Promise.all([
    getJson<Catalog>(`${base}/catalog.json`),
    getJson<Summary>(`${base}/exposure/exposure_summary.json`),
    fetch(`${base}/exposure/exposure_zones.csv`).then((r) => {
      if (!r.ok) throw new Error(`Exposure zones unavailable for ${current}`);
      return r.text();
    }),
    getJson<Validation>(`${base}/validation.json`),
  ]);
  const opt = (v: string | undefined): number | null => (v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
  const ids = catalog.scenarios.map((s) => s.id);
  const zones: Zone[] = parseCsv(zonesCsv).map((r) => ({
    id: opt(r.id),
    name: r.name,
    buildings: Number(r.buildings),
    people: Number(r.people),
    buildings05: Object.fromEntries(ids.map((s) => [s, Number(r[`buildings_ge_0p5m_${s}`] ?? 0)])),
    people05: Object.fromEntries(ids.map((s) => [s, Number(r[`people_ge_0p5m_${s}`] ?? 0)])),
    bbox: opt(r.minx) === null ? null : [Number(r.minx), Number(r.miny), Number(r.maxx), Number(r.maxy)],
    at: opt(r.lon) === null ? null : [Number(r.lon), Number(r.lat)],
    canopyPct: opt(r.canopy_pct),
    treesHa: opt(r.trees_ha),
    group: r.group || null,
  }));
  const file = catalog.places?.file;
  const places = relativeAsset(file)
    ? await getJson<unknown>(`${base}/${file}`).then((raw) => readPlaces(raw, catalog.version, ids)).catch(() => [])
    : [];
  return { base, catalog, summary, zones, validation, places };
}

export async function loadPlaceRenders(release: Release): Promise<PlaceRender[]> {
  const file = release.catalog.place_renders?.file;
  if (!relativeAsset(file)) return [];
  return getJson<unknown>(`${release.base}/${file}`).then((raw) =>
    readRenders(raw, release.catalog.version, new Set(release.places.map((p) => p.id)), new Set(scenarioIds(release))),
  ).catch(() => []);
}
