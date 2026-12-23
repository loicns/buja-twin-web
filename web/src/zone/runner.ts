/** Client of the local SFINCS runner (tools/zone_runner.py). */
import { RUNNER, STEP_MIN, type Design, type JobRequest, type JobState, type StormData, type ZoneData, type ZoneEntry, type ZoneFrame, type ZoneRun } from "./contract.ts";

async function call(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(RUNNER + path, {cache: "no-store", ...init});
  if (!res.ok) {
    const text = await res.json().then((b: {error?: string; message?: string}) => b.error ?? b.message, () => undefined);
    throw new Error(text || `Runner error ${res.status}`);
  }
  return res;
}
const post = (path: string, body: unknown = {}) => call(path, {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)});

export async function runnerHealth(): Promise<{solver: string; cores: number; message?: string} | null> {
  try {
    const h = await (await call("/health", {signal: AbortSignal.timeout(2500)})).json() as {ok: boolean; solver: string; cores: number; message?: string};
    // A message means that only finished runs can be served, for example when Docker is off
    return h.ok ? {solver: h.solver, cores: h.cores, ...(h.message ? {message: h.message} : {})} : null;
  } catch { return null; }
}

/** Only the cells the engineer changed are sent. The runner holds the same zone files. */
export function jobRequest(data: ZoneData, storm: StormData, design: Design, untilMinute: number): JobRequest {
  const job: JobRequest = {zone: data.zone.id, storm: storm.id, untilMinute, cells: [], groundMm: [], rough: [], links: design.links};
  const mm = (v: number) => Math.round(v * 1000), n4 = (v: number) => Math.max(1, Math.min(65535, Math.round(v * 10000)));
  for (let i = 0; i < data.mask.length; i++) {
    if (!data.mask[i] || (mm(design.ground[i]) === mm(data.ground[i]) && n4(design.rough[i]) === n4(data.rough[i]))) continue;
    job.cells.push(i); job.groundMm.push(mm(design.ground[i])); job.rough.push(n4(design.rough[i]));
  }
  return job;
}

export function runFromLevels(data: ZoneData, design: Design, levels: Int32Array, about: Pick<ZoneRun, "storm" | "design" | "seconds">): ZoneRun {
  const n = data.mask.length, count = levels.length / n;
  if (!Number.isInteger(count) || count < 2) throw new Error("Incomplete result");
  const frames: ZoneFrame[] = [], peak = new Float32Array(n);
  for (let k = 0; k < count; k++) {
    const level = new Float32Array(n).fill(NaN), depth = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = levels[k * n + i];
      if (!v || !data.mask[i]) continue;
      level[i] = v / 1000;
      depth[i] = Math.max(0, level[i] - design.ground[i] - design.burn[i]);
      peak[i] = Math.max(peak[i], depth[i]);
    }
    frames.push({minute: k * STEP_MIN, depth, level, u: new Float32Array(n), v: new Float32Array(n)});
  }
  return {...about, source: "sfincs", frames, peak, done: true};
}

export async function verify(data: ZoneData, storm: StormData, design: Design, untilMinute: number,
                             onState: (s: JobState) => void, signal?: AbortSignal, designId = ""): Promise<ZoneRun> {
  let state = await (await post("/jobs", jobRequest(data, storm, design, untilMinute))).json() as JobState;
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(state.id)) throw new Error("Unexpected runner answer");
  onState(state);
  while (state.state === "queued" || state.state === "running") {
    await new Promise(done => setTimeout(done, 1000));
    if (signal?.aborted) {
      await post(`/jobs/${state.id}/cancel`).catch(() => {});
      throw new DOMException("Cancelled", "AbortError");
    }
    state = await (await call("/jobs/" + state.id)).json() as JobState;
    onState(state);
  }
  if (state.state !== "done") throw new Error(state.message || "The full model stopped");
  const bytes = await (await call(`/jobs/${state.id}/level.gz`)).arrayBuffer(), tag = new Uint8Array(bytes, 0, 2);
  const raw = tag[0] === 31 && tag[1] === 139
    ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer() : bytes;
  if (raw.byteLength !== 4 * data.mask.length * (untilMinute / STEP_MIN + 1)) throw new Error("Incomplete result");
  return runFromLevels(data, design, new Int32Array(raw), {storm: storm.id, design: designId, seconds: state.seconds});
}

export async function addZone(name: ZoneEntry["name"], west: number, north: number): Promise<ZoneEntry> {
  return (await post("/zones", {name, west, north})).json() as Promise<ZoneEntry>;
}
