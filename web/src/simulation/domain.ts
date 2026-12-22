import type { Domain, Inlet } from "./model";

const SIZE = 1400 * 1000;

interface Descriptor { bytes: number; encoded: number; sha256: string }
export interface Manifest {
  version: number; width: number; height: number; crs: number; datum: string; bounds: number[];
  grid: Descriptor; warm: Descriptor;
  inlets: Inlet[]; drains: [number, number, number][];
  cases: {lake: number; river: number; blocked: boolean; run: string}[];
}

export function unpack(manifest: Manifest, fields: ArrayBuffer, levels: ArrayBuffer): Domain {
  const { width, height, crs, datum, bounds, inlets, drains, cases } = manifest;
  if (manifest.version !== 1 || width !== 1400 || height !== 1000 || crs !== 32735 || datum !== "EGM2008"
      || bounds.join() !== "744000,9620000,772000,9640000" || fields.byteLength !== 21 * SIZE
      || levels.byteLength !== 40 * SIZE || inlets.length !== 36 || drains.length !== 320 || cases.length !== 10) {
    throw new Error("Unsupported live simulation package");
  }
  const flags = new Uint8Array(fields, 0, SIZE);
  const cn = new Uint16Array(fields, SIZE, SIZE);
  const rough = new Uint16Array(fields, 3 * SIZE, SIZE);
  const ground = new Uint32Array(fields, 5 * SIZE, SIZE);
  const clear = new Uint16Array(fields, 9 * SIZE, SIZE);
  const blocked = new Uint16Array(fields, 11 * SIZE, SIZE);
  const terrain = new Uint16Array(fields, 13 * SIZE, SIZE * 4);
  let active = 0;
  for (let i = 0; i < SIZE; i++) {
    if (!flags[i]) continue;
    if (![1, 2, 5, 6].includes(flags[i]) || cn[i] < 3000 || cn[i] > 10000 || !rough[i]
        || ground[i] < 60000 || ground[i] > 400000) throw new Error("Invalid hydraulic grid");
    active++;
  }
  const site = (i: number) => Number.isInteger(i) && (flags[i] & 3) === 1;
  if (active !== 915822 || inlets.filter(p => p.river).length !== 1
      || !inlets.every(p => site(p.cell) && Number.isInteger(p.shift) && p.shift >= 0 && p.shift < 432
        && [p.area, p.cn, p.kirpich, p.length, p.slope].every(Number.isFinite)
        && p.area > 0 && p.area <= 1e5 && p.cn >= 30 && p.cn <= 100 && p.kirpich > 0
        && p.kirpich <= 100 && p.length > 0 && p.length < 1e6)
      || !drains.every(([a, b, q]) => site(a) && site(b) && q > 0 && q < 100)) {
    throw new Error("Invalid w744 connections");
  }
  return { width, height, flags, cn, rough, ground, clear, blocked, terrain, inlets, drains,
    cases: cases.map((c, i) => ({...c, level: new Uint32Array(levels, i * 4 * SIZE, SIZE)})) };
}

async function read(response: Response, length: number, compressed: boolean): Promise<ArrayBuffer> {
  if (!response.ok || !response.body) throw new Error("Missing live simulation data (" + response.status + ")");
  const reader = (compressed ? response.body.pipeThrough(new DecompressionStream("gzip")) : response.body).getReader();
  const bytes = new Uint8Array(length);
  let offset = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      if (value.length + offset > length) throw new Error("Simulation package exceeds expected size");
      bytes.set(value, offset);
      offset += value.length;
    }
  } finally { await reader.cancel(); }
  return offset === length ? bytes.buffer : bytes.buffer.slice(0, offset);
}

async function bundle(url: string, descriptor: Descriptor, size: number): Promise<ArrayBuffer> {
  if (descriptor.bytes !== size) throw new Error("Wrong simulation grid size");
  const response = await fetch(url);
  const bytes = await read(response, size, response.headers.get("Content-Encoding") !== "gzip");
  if (bytes.byteLength !== size) throw new Error("Incomplete simulation data");
  if (globalThis.crypto?.subtle) {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
    const hex = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("");
    if (hex !== descriptor.sha256) throw new Error("Corrupt simulation data");
  }
  return bytes;
}

export async function loadDomain(base: string): Promise<{domain: Domain; key: string}> {
  const bytes = await read(await fetch(base + "/live-domain.json"), 250000, false);
  const key = new TextDecoder().decode(bytes);
  const meta: Manifest = JSON.parse(key);
  const [fields, levels] = await Promise.all([
    bundle(base + "/live-grid.bin.gz", meta.grid, 21 * SIZE),
    bundle(base + "/live-warm.bin.gz", meta.warm, 40 * SIZE),
  ]);
  return {domain: unpack(meta, fields, levels), key};
}
