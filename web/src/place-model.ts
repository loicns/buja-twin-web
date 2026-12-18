/** Release-scoped data shared by the map and the assistant. */
export const CATEGORIES = ["port", "airport", "water", "school", "clinic", "bridge", "market"] as const;
export type Category = typeof CATEGORIES[number];
const GEOMETRIES = ["footprint", "campus", "site", "point", "approach"] as const;
export type GeometryType = typeof GEOMETRIES[number];
export type Coverage = "full" | "partial" | "none";
export interface SiteExposure { depthM: number | null; coverage: Coverage }
export interface Place {
  id: string;
  name: string;
  category: Category;
  geometryType: GeometryType;
  at: [number, number];
  bbox?: [number, number, number, number];
  source: string;
  scenarios: Record<string, SiteExposure>;
}
export interface PlaceRender { placeId: string; scenario: string; src: string; credit: string }
export type QueryAction =
  | { type: "focus"; placeId: string }
  | { type: "filter"; category: Category }
  | { type: "scenario"; scenario: string };
export interface NamedPlace { id: string; name: string }
export type DepthBand = "none" | "below" | "yellow" | "orange" | "red";

export const RELEASE_ID = /^v\d{8}[a-z]?$/;
export const PLACE_ID = /^[a-z0-9][a-z0-9_-]{0,79}$/;
export const relativeAsset = (value: unknown): value is string => typeof value === "string" &&
  /^[\w-]+(?:\/[\w-]+)*\.[a-z0-9]+$/.test(value);
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= limit;
const includes = <T extends string>(choices: readonly T[], value: unknown): value is T =>
  typeof value === "string" && choices.some((choice) => choice === value);
const position = (lon: unknown, lat: unknown): boolean =>
  typeof lon === "number" && typeof lat === "number" && Math.abs(lon) <= 180 && Math.abs(lat) <= 85;

export function readPlaces(raw: unknown, version: string, scenarios: readonly string[]): Place[] {
  if (!object(raw) || raw.version !== version || !Array.isArray(raw.places)) return [];
  const seen = new Set<string>();
  const places: Place[] = [];
  for (const row of raw.places) {
    if (!object(row) || typeof row.id !== "string" || !PLACE_ID.test(row.id) || seen.has(row.id) ||
        !text(row.name, 200) || !includes(CATEGORIES, row.category) || !includes(GEOMETRIES, row.geometryType) ||
        !text(row.source, 600) || !Array.isArray(row.at) || row.at.length !== 2 ||
        !position(row.at[0], row.at[1]) || !object(row.scenarios)) continue;
    const values: Record<string, SiteExposure> = {};
    for (const scenario of scenarios) {
      const entry = row.scenarios[scenario];
      if (!object(entry) || !includes(["full", "partial", "none"], entry.coverage)) continue;
      const depth = entry.depthM;
      if (entry.coverage === "none" ? depth !== null : typeof depth !== "number" || !Number.isFinite(depth) || depth < 0) continue;
      values[scenario] = { coverage: entry.coverage, depthM: depth as number | null };
    }
    const place: Place = { id: row.id, name: row.name, category: row.category, geometryType: row.geometryType,
      source: row.source, at: [row.at[0], row.at[1]], scenarios: values };
    const b = row.bbox;
    if (Array.isArray(b) && b.length === 4 && position(b[0], b[1]) && position(b[2], b[3]) &&
        b[0] < b[2] && b[1] < b[3]) place.bbox = [b[0], b[1], b[2], b[3]];
    seen.add(place.id);
    places.push(place);
  }
  return places;
}

export function readRenders(raw: unknown, version: string, placeIds: ReadonlySet<string>, scenarioIds: ReadonlySet<string>): PlaceRender[] {
  if (!object(raw) || raw.version !== version || !Array.isArray(raw.renders)) return [];
  return raw.renders.filter((row): row is PlaceRender => object(row) &&
    typeof row.placeId === "string" && placeIds.has(row.placeId) &&
    typeof row.scenario === "string" && scenarioIds.has(row.scenario) &&
    relativeAsset(row.src) && row.src.endsWith(".webp") && text(row.credit, 600));
}

export function validAction(raw: unknown, placeIds: ReadonlySet<string>, scenarioIds: ReadonlySet<string>): QueryAction | null {
  if (!object(raw)) return null;
  if (raw.type === "focus" && typeof raw.placeId === "string" && placeIds.has(raw.placeId)) return { type: "focus", placeId: raw.placeId };
  if (raw.type === "filter" && includes(CATEGORIES, raw.category)) return { type: "filter", category: raw.category };
  if (raw.type === "scenario" && typeof raw.scenario === "string" && scenarioIds.has(raw.scenario)) return { type: "scenario", scenario: raw.scenario };
  return null;
}

export function depthBand(value: SiteExposure | undefined): DepthBand {
  const d = value?.depthM;
  if (d == null || value?.coverage === "none") return "none";
  if (d < 0.1) return "below";
  if (d < 0.5) return "yellow";
  if (d < 1.5) return "orange";
  return "red";
}

export const exposed = (place: Place, scenario: string): boolean => (place.scenarios[scenario]?.depthM ?? -1) >= 0.1;
export const normalizeQuery = (text: string): string => text.normalize("NFD").replace(/\p{Diacritic}/gu, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const asksAboutCurrentConditions = (text: string): boolean =>
  /\b(tomorrow|today|demain|aujourd hui|yesterday|hier|maintenant|tonight|live|forecasts?|previsions?|current|actuel(?:le)?|now)\b/
    .test(normalizeQuery(text));
export const isCitywideCategory = (text: string, places: readonly NamedPlace[]): boolean => {
  // A citywide filter cannot represent a visitor’s geographic qualifier.
  const q = normalizeQuery(text).replace(/\b(?:in|a|dans|de) bujumbura\b/g, " ")
    .replace(/\bcentres? de sante\b/g, "cliniques");
  return !/\b(in|within|dans|a|en|de|near|pres|around|autour|compare|versus|contre|plus de|moins de|over|above|under|below|cm|metres|meters)\b/.test(q) &&
    !places.some(({ name }) => q.includes(normalizeQuery(name)));
};

const CATEGORY_TERMS: Record<Category, RegExp> = {
  port: /\b(port|harbou?rs?|docks?)\b/,
  airport: /\b(airports?|aeroports?|runways?|pistes?)\b/,
  water: /\b(water treatment|potable|traitement|pompage|regideso)\b/,
  school: /\b(schools?|ecoles?|lycees?|colleges?)\b/,
  clinic: /\b(cliniques?|clinics?|hopit(al|aux)|hospitals?|centres? de sante)\b/,
  bridge: /\b(bridges?|ponts?)\b/,
  market: /\b(markets?|marches?)\b/,
};

export function localQuery(text: string, places: readonly NamedPlace[], scenarioIds: ReadonlySet<string>): QueryAction | null {
  const q = normalizeQuery(text);
  if (!q || asksAboutCurrentConditions(q)) return null;
  const direct = places.filter(({ name }) => normalizeQuery(name) === q);
  if (direct.length === 1) return { type: "focus", placeId: direct[0].id };
  const storm = /^(?:(?:show(?: me)?|open|affiche|ouvre|montre(?: moi)?|scenario) )?(?:scenario )?s ?([123])$/.exec(q)?.[1];
  if (storm && scenarioIds.has(`s${storm}`)) return { type: "scenario", scenario: `s${storm}` };
  const named = places.filter(({ name }) => {
    const n = normalizeQuery(name);
    return n.length >= 4 && new RegExp(`\\b${n}\\b`).test(q);
  });
  if (named.length === 1 && /^(show(?: me)?|open|find|montre(?: moi)?|affiche|ouvre|ou est|where is|est ce que)\b/.test(q))
    return { type: "focus", placeId: named[0].id };
  const hasCategory = Object.entries(CATEGORY_TERMS).filter(([, match]) => match.test(q));
  if (hasCategory.length === 1 && /^(which|show(?: me)?|list|quels?|quelles?|montre(?: moi)?|affiche|liste)\b/.test(q) &&
      isCitywideCategory(q, places))
    return { type: "filter", category: hasCategory[0][0] as Category };
  return null;
}
