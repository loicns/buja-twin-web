import type { ClassDef, Release } from "./data";
import type { Bi } from "./lab";

/**
 * The Africa flood screen (pipelines/africa_screen.py): open global data on river floods for the whole continent,
 * shown instantly before (and outside) the deep city labs. Screening data, not our model and not a forecast.
 */
export type ReturnPeriod = "rp10" | "rp100";
export const RETURN_PERIODS: ReturnPeriod[] = ["rp10", "rp100"];

export interface Activation {
  code: string; event: string; event_date: string; activated: string; countries: string; aois: number; link: string; credit: string;
}
export interface ScreenSource { id: string; name: string; version?: string; url: string; citation?: string; attribution?: string; changes?: string }
export interface Screen {
  wording: Bi;
  bounds_4326: [number, number, number, number];
  minzoom: number;
  maxzoom: number;
  depth_classes: ClassDef[];
  return_periods: { id: ReturnPeriod; T_yr: number; label: Bi; tiles: string }[];
  events: { tiles: string; layer: string; activations: Activation[] };
  observed_floods: { service: string; attribution: string };
  sources: ScreenSource[];
}

/** ?africa=rp100&ems=0&ev=EMSR753: which river-flood map, whether past flood mapping shows, the event picked on the map. */
export interface ScreenState { rp: ReturnPeriod; ems: boolean; ev: string | null }

/** The public map viewer of the Copernicus flood services (satellite-observed floods are shown there, not copied here). */
export const GFM_VIEWER = "https://global-flood.emergency.copernicus.eu/";

export async function loadScreen(r: Release): Promise<Screen | null> {
  const path = r.catalog.screen?.path;
  if (!path) return null;
  try {
    const res = await fetch(`${r.base}/${path}`);
    if (!res.ok) throw new Error(`${res.status} ${path}`);
    const s = (await res.json()) as Screen;
    return s.return_periods?.length ? s : null;
  } catch (err) {
    console.warn("screen:", err);
    return null;
  }
}

export function validScreen(s: Screen, want: Partial<ScreenState>): ScreenState {
  const have = s.return_periods.map((p) => p.id);
  const rp = want.rp && have.includes(want.rp) ? want.rp : have.includes("rp100") ? "rp100" : have[0];
  const ev = want.ev && s.events.activations.some((a) => a.code === want.ev) ? want.ev : null;
  return { rp, ems: want.ems ?? true, ev: want.ems === false ? null : ev };
}

export const tilesOf = (s: Screen, rp: ReturnPeriod): string => s.return_periods.find((p) => p.id === rp)!.tiles;
export const activation = (s: Screen, code: string | null): Activation | null => s.events.activations.find((a) => a.code === code) ?? null;
/** Credits of the screen's layers, for the bar under the map. */
export function screenCredits(s: Screen, st: ScreenState): string[] {
  const jrc = s.sources.find((x) => x.id === "jrc_flood_hazard");
  const out = [jrc?.attribution ?? "© European Union, JRC, Copernicus EMS GloFAS"];
  if (st.ems) out.push("Copernicus Emergency Management Service (© European Union)");
  return out;
}
