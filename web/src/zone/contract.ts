/**
 * Shared contract of the design studio. A zone is a small square of the city, computed at 5 m, whose edges take their
 * water levels from a finished SFINCS city run. The whole city is never recomputed.
 *
 * Files of one zone, in `<city data>/zones/<id>/`. All grids are row-major, north row first, little-endian, gzipped:
 *   zone.json           Zone below
 *   ground.gz    i4     bed in millimetres (EGM2008), rivers and drains already cut in
 *   burn.gz      u2     millimetres the bed was cut below the natural ground (0 outside channels)
 *   rough.gz     u2     Manning n × 10000
 *   cn.gz        u2     SCS curve number × 100
 *   mask.gz      u1     0 outside the model, 1 computed only, 3 computed and shown (land in Burundi)
 *   <s>-start.gz i4     water level in millimetres at rain onset, 0 where dry
 *   <s>-edge.gz  i4     water level in millimetres of every ring cell at every edge time, 0 where dry.
 *                       Order: time first, then ring cells by increasing cell index.
 * `zones/index.json` lists the ready zones as ZoneEntry[].
 */
export type StormId = "s1" | "s2" | "s3";
export const STORMS: StormId[] = ["s1", "s2", "s3"];

export interface ZoneEntry {id: string; name: {fr: string; en: string}; west: number; north: number; sizeM: number}
export interface GridFile {bytes: number; sha256: string} // of the gzipped file
export interface Storm {
  run: string;              // SFINCS run that supplies the edges
  endMinute: number;        // last minute with edge levels
  rainMmh: number[];        // one value per 5 minutes from rain onset
  edgeMinutes: number[];    // times of the edge levels, from 0
}
export interface ZoneInlet {name: string; cell: number; flow: Record<StormId, number[]>} // m³/s every 5 minutes, first at 0
/** One-way pipe, q = coef * sqrt(level a - level b) in m³/s. An end outside the zone has cell -1 and a level series (m, every 30 min). */
export interface ZoneLink {a: number; b: number; coef: number; outside?: Record<StormId, number[]>}
export interface Zone extends ZoneEntry {
  version: 1; release: string; crs: 32735; datum: "EGM2008";
  nx: number; ny: number; cellM: 5;
  storms: Record<StormId, Storm>;
  inlets: ZoneInlet[]; links: ZoneLink[];
  files: Record<string, GridFile>;
  credit: string;
}
export interface ZoneData {
  zone: Zone;
  ground: Float32Array;     // metres
  burn: Float32Array;       // metres
  rough: Float32Array;      // Manning n
  cn: Float32Array;
  mask: Uint8Array;
}
export interface StormData {id: StormId; storm: Storm; start: Float32Array /* m, NaN dry */; edge: Float32Array[] /* per edge time, m, NaN dry */}

/** What the engineer draws. Coordinates are [east, north] in EPSG:32735. */
export type EditKind = "wall" | "road" | "drain" | "pond" | "building" | "culvert";
export interface Edit {
  id: string;
  kind: EditKind;
  name: string;
  points: [number, number][]; // line for wall/road/drain, ring (not closed) for pond/building, two ends for culvert
  width: number;              // m: road and drain width, culvert width. Unused for wall, pond, building
  size: number;               // m: height of wall/road/building, depth of drain/pond, height of culvert opening
}
/** The grids a run uses. Built once from the zone and the edits; the same arrays go to the browser engine and to SFINCS. */
export interface Design {
  ground: Float32Array; burn: Float32Array; rough: Float32Array;
  links: ZoneLink[];
  notes: {edit: string; level: "info" | "warning"; fr: string; en: string}[]; // e.g. a drain that runs uphill
}

/** Results every STEP_MIN minutes. `depth` is water above natural ground (inside channels, ponds and drains it starts at the bank). */
export const STEP_MIN = 10;
export interface ZoneFrame {minute: number; depth: Float32Array; level: Float32Array /* m, NaN dry */; u: Float32Array; v: Float32Array}
export interface Balance {rain: number; infiltration: number; inflow: number; edges: number; pipes: number; storage: number; residual: number} // m³ since onset
export interface ZoneRun {
  storm: StormId; design: string;        // hash of the edits, "" for the present situation
  source: "browser" | "sfincs";
  frames: ZoneFrame[];                   // frames[k].minute === k * STEP_MIN
  peak: Float32Array;                    // maximum depth
  balance?: Balance; seconds: number; done: boolean;
}

/** src/zone/engine.ts */
export interface ZoneEngine {
  readonly adapter: string;              // graphics card name
  run(data: ZoneData, storm: StormData, design: Design, options: {
    untilMinute: number; designId: string; signal?: AbortSignal; onFrame?: (run: ZoneRun) => void;
  }): Promise<ZoneRun>;
  dispose(): void;
}
/** createEngine() rejects with NoWebGpu when this computer cannot compute. */
export class NoWebGpu extends Error {}

/**
 * Local runner (tools/zone_runner.py), http://127.0.0.1:5190. Loopback only. The same job format is meant for a cloud worker later.
 *   GET  /health                  -> {ok, solver, cores}
 *   POST /jobs                    JobRequest -> JobState   (same inputs return the finished job)
 *   GET  /jobs/<id>               -> JobState
 *   POST /jobs/<id>/cancel        -> JobState
 *   GET  /jobs/<id>/result.json   -> {storm, minutes, seconds}
 *   GET  /jobs/<id>/level.gz      i4 millimetres, 0 dry, one grid per 10 minutes in time order
 *   POST /zones                   {id?, name, west, north} -> ZoneEntry   (cuts a new zone from the finished city runs)
 */
export const RUNNER = "http://127.0.0.1:5190";
export interface JobRequest {
  zone: string; storm: StormId; untilMinute: number;
  cells: number[]; groundMm: number[]; rough: number[]; // only cells that differ from the zone files; rough = n × 10000
  links: ZoneLink[];                                    // full list
}
export interface JobState {id: string; state: "queued" | "running" | "done" | "failed" | "cancelled"; progress: number; seconds: number; message?: string}
