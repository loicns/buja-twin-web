/** Project files and exports. Everything that leaves the studio carries the same warning, in both languages. */
import type { Edit, StormId, Zone } from "./contract";
import { cellCentre, signedArea, toLonLat, type Frame, type Point } from "./ui-geo.ts";
import { blocking, faults, isRing, KIND_IDS, KINDS, MAX_EDITS, MAX_POINTS, quantities } from "./ui-model.ts";

export const LABEL_FR = "Modélisé, non calibré, sans valeur d’alerte officielle";
export const LABEL_EN = "Modelled, not calibrated, not an official warning";
export const LABEL = LABEL_FR + " / " + LABEL_EN;
export const FORMAT = "buja-design-studio";

export interface Project {
  id: string; name: string; zone: string;
  edits: Edit[];
  storm: StormId; minutes: number;
  created: string; updated: string;       // ISO dates
}
export interface ProjectFile {format: typeof FORMAT; version: 1; label: string; release: string; crs: "EPSG:32735"; project: Omit<Project, "id">}

export const DURATIONS = [180, 360];
export function projectFile(project: Project, release: string): ProjectFile {
  const {id: _, ...rest} = project;
  return {format: FORMAT, version: 1, label: LABEL, release, crs: "EPSG:32735", project: rest};
}

const record = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const text = (x: unknown, max: number): x is string => typeof x === "string" && x.trim().length > 0 && x.length <= max && !/[\u0000-\u001f\u007f]/.test(x);
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const date = (x: unknown): x is string => typeof x === "string" && x.length <= 30 && Number.isFinite(Date.parse(x));
function only(x: Record<string, unknown>, keys: string[], where: string) {
  for (const key of Object.keys(x)) if (!keys.includes(key)) throw Error(where + ": " + key.slice(0, 40));
}

/** Refuses anything unknown, malformed or out of range. Returns a fresh copy: nothing of the input object is kept. */
export function readEdits(raw: unknown, zone: Frame): Edit[] {
  if (!Array.isArray(raw) || raw.length > MAX_EDITS) throw Error("edits");
  const ids = new Set<string>();
  return raw.map((e, i) => {
    const where = "edits[" + i + "]";
    if (!record(e)) throw Error(where);
    only(e, ["id", "kind", "name", "points", "width", "size"], where);
    const {id, kind, name, points, width, size} = e;
    if (typeof id !== "string" || !/^[a-z0-9-]{1,40}$/i.test(id) || ids.has(id)) throw Error(where + ".id");
    ids.add(id);
    if (typeof kind !== "string" || !(KIND_IDS as string[]).includes(kind)) throw Error(where + ".kind");
    if (!text(name, 80)) throw Error(where + ".name");
    if (!Array.isArray(points) || points.length > MAX_POINTS ||
      !points.every(p => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]))) throw Error(where + ".points");
    if (!finite(width) || width < 0 || !finite(size)) throw Error(where + ".size");
    const edit: Edit = {id, kind: kind as Edit["kind"], name, points: points.map(p => [p[0], p[1]] as Point), width, size};
    const wrong = blocking(faults(edit, zone));
    if (wrong.length) throw Error(where + ": " + wrong.join(", "));
    return edit;
  });
}
export function readProject(raw: unknown, zones: (Frame & {id: string})[]): Omit<Project, "id"> {
  if (!record(raw) || raw.format !== FORMAT || raw.version !== 1) throw Error("format");
  only(raw, ["format", "version", "label", "release", "crs", "project"], "file");
  if (raw.crs !== "EPSG:32735" || !record(raw.project)) throw Error("project");
  const p = raw.project;
  only(p, ["name", "zone", "edits", "storm", "minutes", "created", "updated"], "project");
  const zone = zones.find(z => z.id === p.zone);
  if (!zone) throw Error("zone");
  if (!text(p.name, 80)) throw Error("name");
  if (p.storm !== "s1" && p.storm !== "s2" && p.storm !== "s3") throw Error("storm");
  if (!finite(p.minutes) || !DURATIONS.includes(p.minutes)) throw Error("minutes");
  if (!date(p.created) || !date(p.updated)) throw Error("date");
  return {name: p.name, zone: zone.id, edits: readEdits(p.edits, zone), storm: p.storm, minutes: p.minutes, created: p.created, updated: p.updated};
}

const round = (x: number, digits: number) => Number(x.toFixed(digits));
/** RFC 7946: WGS84, longitude first, outer rings counter-clockwise and closed. 7 decimals are about a centimetre. */
export function geoJson(project: Pick<Project, "name" | "zone" | "edits">): string {
  const at = (p: Point) => toLonLat(p).map(x => round(x, 7));
  return JSON.stringify({
    type: "FeatureCollection", name: project.name, note: LABEL,
    features: project.edits.map(e => {
      const p = e.points as Point[], kind = KINDS[e.kind];
      const ring = isRing(e.kind) ? (signedArea(p) < 0 ? [...p].reverse() : p) : [];
      const amounts = Object.fromEntries(Object.entries(quantities(e)).map(([k, v]) => [
        ({length: "length_m", area: "area_m2", cut: "cut_m3", fill: "fill_m3", face: "face_m2", volume: "volume_m3", section: "section_m2"} as Record<string, string>)[k], round(v, 2)]));
      return {type: "Feature", id: e.id,
        properties: {name: e.name, kind: e.kind, [e.kind === "drain" || e.kind === "pond" ? "depth_m" : "height_m"]: e.size,
          ...(kind.width ? {width_m: e.width} : {}), ...amounts, zone: project.zone, note: LABEL},
        geometry: isRing(e.kind) ? {type: "Polygon", coordinates: [[...ring, ring[0]].map(at)]} : {type: "LineString", coordinates: p.map(at)}};
    }),
  }, null, 1);
}

export function csvCell(value: string | number | null | undefined): string {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (!value) return "";
  const safe = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export const csv = (rows: (string | number | null | undefined)[][]) => "\uFEFF" + rows.map(r => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

/** ESRI ASCII grid, north row first. The format has no field for the coordinate system, so a .prj text goes with it. */
export function asciiGrid(zone: Frame, values: Float32Array, mask: Uint8Array): string {
  if (values.length !== zone.nx * zone.ny || mask.length !== values.length) throw Error("Grid mismatch");
  const lines = ["ncols " + zone.nx, "nrows " + zone.ny, "xllcorner " + zone.west, "yllcorner " + (zone.north - zone.ny * zone.cellM),
    "cellsize " + zone.cellM, "NODATA_value -9999"];
  for (let r = 0; r < zone.ny; r++) {
    const row: string[] = [];
    for (let c = 0; c < zone.nx; c++) {
      const i = r * zone.nx + c, d = values[i];
      row.push(mask[i] !== 3 || !Number.isFinite(d) ? "-9999" : String(round(d, 3)));
    }
    lines.push(row.join(" "));
  }
  return lines.join("\n") + "\n";
}
export const PRJ = 'PROJCS["WGS 84 / UTM zone 35S",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],' +
  'PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],' +
  'PARAMETER["central_meridian",27],PARAMETER["scale_factor",0.9996],PARAMETER["false_easting",500000],' +
  'PARAMETER["false_northing",10000000],UNIT["metre",1],AUTHORITY["EPSG","32735"]]';

export const fileName = (...parts: string[]) => parts.join("-").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase().slice(0, 90);
export const cellLabel = (zone: Zone, cell: number) => { const [e, n] = cellCentre(zone, cell); return Math.round(e) + " E, " + Math.round(n) + " N"; };
