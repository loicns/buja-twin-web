import { STORMS, type GridFile, type StormData, type StormId, type Zone, type ZoneData, type ZoneEntry } from "./contract.ts";

const ID = /^[a-z0-9-]{1,40}$/;
const LIMIT = 40_000_000;

function check(ok: unknown, what: string): asserts ok { if (!ok) throw new Error("Invalid zone data: " + what); }

async function grid(base: string, zone: Zone, name: string): Promise<ArrayBuffer> {
  const info: GridFile | undefined = zone.files[name + ".gz"];
  check(info && info.bytes > 0 && info.bytes < LIMIT, name);
  const res = await fetch(`${base}/zones/${zone.id}/${name}.gz`);
  if (!res.ok) throw new Error(`Zone file unavailable: ${name} (${res.status})`);
  const packed = await res.arrayBuffer(), tag = new Uint8Array(packed, 0, Math.min(2, packed.byteLength));
  // The manifest describes the packed file. A host that unpacks it on the way is still checked by the grid sizes.
  if (tag[0] !== 31 || tag[1] !== 139) return packed;
  check(packed.byteLength === info.bytes, name + " size");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", packed));
  check([...digest].map(b => b.toString(16).padStart(2, "0")).join("") === info.sha256, name + " checksum");
  return new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

export async function loadIndex(base: string): Promise<ZoneEntry[]> {
  const res = await fetch(base + "/zones/index.json", {cache: "no-store"});
  if (!res.ok) throw new Error(`No zones (${res.status})`);
  const list = await res.json() as ZoneEntry[];
  check(Array.isArray(list) && list.every(z => ID.test(z.id) && typeof z.name?.fr === "string" && typeof z.name?.en === "string"
    && [z.west, z.north, z.sizeM].every(Number.isFinite)), "index");
  return list;
}

export function checkZone(z: Zone, id: string): Zone {
  const n = z.nx * z.ny;
  check(z.version === 1 && z.id === id && z.crs === 32735 && z.datum === "EGM2008" && z.cellM === 5, "header");
  check(Number.isInteger(z.nx) && Number.isInteger(z.ny) && z.nx >= 20 && z.ny >= 20 && n <= 1_000_000, "size");
  const cell = (i: number) => Number.isInteger(i) && i >= 0 && i < n;
  for (const s of STORMS) {
    const storm = z.storms[s];
    check(storm && storm.endMinute > 0 && storm.edgeMinutes[0] === 0 && storm.edgeMinutes.every((m, i, a) => !i || m > a[i - 1])
      && storm.edgeMinutes[storm.edgeMinutes.length - 1] >= storm.endMinute
      && storm.rainMmh.every(r => Number.isFinite(r) && r >= 0), "storm " + s);
    check(z.inlets.every(p => cell(p.cell) && p.flow[s]?.every(q => Number.isFinite(q) && q >= 0)), "inlets");
  }
  check(z.links.every(l => (cell(l.a) || l.a === -1) && (cell(l.b) || l.b === -1) && (l.a >= 0 || l.b >= 0) && l.coef > 0
    && ((l.a >= 0 && l.b >= 0) || STORMS.every(s => l.outside?.[s]?.every(Number.isFinite)))), "links");
  return z;
}

export async function loadZone(base: string, id: string): Promise<ZoneData> {
  check(ID.test(id), "id");
  const res = await fetch(`${base}/zones/${id}/zone.json`, {cache: "no-store"});
  if (!res.ok) throw new Error(`Zone unavailable (${res.status})`);
  const zone = checkZone(await res.json() as Zone, id);
  const n = zone.nx * zone.ny;
  const [ground, burn, rough, cn, mask] = await Promise.all(["ground", "burn", "rough", "cn", "mask"].map(f => grid(base, zone, f)));
  check(ground.byteLength === 4 * n && [burn, rough, cn].every(b => b.byteLength === 2 * n) && mask.byteLength === n, "grid sizes");
  const data: ZoneData = {
    zone,
    ground: Float32Array.from(new Int32Array(ground), v => v / 1000),
    burn: Float32Array.from(new Uint16Array(burn), v => v / 1000),
    rough: Float32Array.from(new Uint16Array(rough), v => v / 10000),
    cn: Float32Array.from(new Uint16Array(cn), v => v / 100),
    mask: new Uint8Array(mask),
  };
  for (let i = 0; i < n; i++) if (data.mask[i]) check(data.rough[i] > 0 && data.cn[i] >= 30 && data.cn[i] <= 100, "cell " + i);
  return data;
}

/** Cells of the outer ring that belong to the model, by increasing index. Edge files follow this order. */
export function ringCells(zone: Pick<Zone, "nx" | "ny">, mask: Uint8Array): number[] {
  const {nx, ny} = zone, out: number[] = [];
  for (let i = 0; i < nx * ny; i++) {
    const c = i % nx, r = (i - c) / nx;
    if (mask[i] && (c === 0 || r === 0 || c === nx - 1 || r === ny - 1)) out.push(i);
  }
  return out;
}

export async function loadStorm(base: string, data: ZoneData, id: StormId): Promise<StormData> {
  const {zone, mask} = data, storm = zone.storms[id];
  const [start, edge] = await Promise.all([grid(base, zone, id + "-start"), grid(base, zone, id + "-edge")]);
  const ring = ringCells(zone, mask).length, metres = (v: number) => v === 0 ? NaN : v / 1000;
  check(start.byteLength === 4 * mask.length && edge.byteLength === 4 * ring * storm.edgeMinutes.length, id + " levels");
  return {id, storm, start: Float32Array.from(new Int32Array(start), metres),
    edge: storm.edgeMinutes.map((_, k) => Float32Array.from(new Int32Array(edge, 4 * ring * k, ring), metres))};
}
