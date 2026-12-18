import { LAYERS, LAYER_BY_ID, type LayerId } from "./layers";
import { isHeadline, type ScenarioId } from "./data";
import type { Cmp, LabState, Storm } from "./lab";
import type { ReturnPeriod, ScreenState } from "./screen";
import { CATEGORIES, PLACE_ID } from "./place-model";
import type { Category } from "./place-model";

export interface View { z: number; x: number; y: number; b: number; p: number }
export interface LayerState { on: boolean; opacity: number }
export interface AppState {
  scenario: ScenarioId;
  layers: Record<LayerId, LayerState>;
  threeD: boolean;
  /** Pinned data release from the link, else the one current.json names. */
  release: string | null;
  view: View | null;
  /** The point of an open area insight (shareable as ?at=lng,lat), else null. */
  at: [number, number] | null;
  place: string | null;
  facilityCategory: Category | null;
  embed: boolean;
  /** Lab mode (?lab=z5&xp=x_drains&rs=r100&cmp=diff; "x" is the camera), else null. Checked against the release's lab once it loads. */
  lab: LabState | null;
  /** The Africa flood screen (?africa=rp100&ems=0&ev=EMSR753), else null. Never on at the same time as the lab. */
  africa: ScreenState | null;
}

export function defaultState(): AppState {
  return {
    scenario: "s2",
    layers: Object.fromEntries(LAYERS.map((l) => [l.id, { on: l.defaultOn, opacity: l.defaultOpacity }])) as Record<LayerId, LayerState>,
    threeD: false,
    release: null,
    view: null,
    at: null,
    place: null,
    facilityCategory: null,
    embed: false,
    lab: null,
    africa: null,
  };
}

const num = (v: string | null): number | null => {
  if (v === null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Deep links: /?layers=flood,buildings&s=2&z=14.2&x=29.37&y=-3.36&b=-20&p=55&o=flood:80,canopy:60&release=v20261126b
 * Unknown ids and out-of-range values are ignored, so a stale link still opens.
 */
export function parseUrl(search: string, base: AppState): AppState {
  const q = new URLSearchParams(search);
  const st: AppState = structuredClone(base);

  // s=2 (headline storms), s=s2, or from v20261202 a cell of the outlook matrix (s=o_high_record_r10); an id the loaded
  // release does not have falls back to S2 once it has loaded (scenario.ts validScenario)
  const s = q.get("s");
  if (s && /^[123]$/.test(s)) st.scenario = `s${s}`;
  else if (s && /^(s[123]|o_[a-z0-9_]{3,40})$/.test(s)) st.scenario = s;

  const layers = q.get("layers");
  if (layers !== null) {
    const wanted = new Set(layers.split(",").map((x) => x.trim()));
    for (const l of LAYERS) st.layers[l.id].on = wanted.has(l.id);
  }
  for (const part of (q.get("o") ?? "").split(",")) {
    const [id, pct] = part.split(":");
    const v = num(pct ?? null);
    if (id in LAYER_BY_ID && v !== null) st.layers[id as LayerId].opacity = Math.min(1, Math.max(0, v / 100));
  }

  const z = num(q.get("z")), x = num(q.get("x")), y = num(q.get("y"));
  const africa = q.get("africa");
  if (z !== null && x !== null && y !== null && z >= 0 && z <= 20 && Math.abs(x) <= 180 && Math.abs(y) <= 90) {
    st.view = { z, x, y, b: num(q.get("b")) ?? 0, p: Math.min(75, Math.max(0, num(q.get("p")) ?? 0)) };
    st.threeD = st.view.p > 0;
  }
  const at = (q.get("at") ?? "").split(",").map(num);
  if (at.length === 2 && at[0] !== null && at[1] !== null && Math.abs(at[0]) <= 180 && Math.abs(at[1]) <= 85) st.at = [at[0], at[1]];
  const place = q.get("place");
  if (place && PLACE_ID.test(place)) st.place = place;
  st.facilityCategory = CATEGORIES.find((category) => category === q.get("category")) ?? null;
  st.embed = q.has("embed");
  const rel = q.get("release");
  if (rel && /^v\d{8}[a-z]?$/.test(rel)) st.release = rel;
  const lab = q.get("lab");
  if (lab && /^(box|z\d{1,4})$/.test(lab)) {
    const x = q.get("xp") ?? "", rs = q.get("rs"), cmp = q.get("cmp");
    st.lab = {
      focus: lab,
      x: /^[a-z][a-z0-9_]{1,30}$/.test(x) ? x : "",
      storm: (rs === "r10" || rs === "r100" ? rs : "r100") as Storm,
      cmp: (cmp === "before" || cmp === "after" || cmp === "diff" ? cmp : "diff") as Cmp,
    };
  }
  if (africa === "rp10" || africa === "rp100") {
    const ev = q.get("ev");
    st.africa = { rp: africa as ReturnPeriod, ems: q.get("ems") !== "0", ev: ev && /^EMSR\d{3,4}$/.test(ev) ? ev : null };
    st.lab = null;
  }
  return st;
}

export function toUrl(st: AppState, view: View): string {
  const q = new URLSearchParams();
  q.set("s", isHeadline(st.scenario) ? st.scenario.slice(1) : st.scenario);
  q.set("layers", LAYERS.filter((l) => st.layers[l.id].on).map((l) => l.id).join(","));
  const op = LAYERS.filter((l) => Math.abs(st.layers[l.id].opacity - l.defaultOpacity) > 0.005)
    .map((l) => `${l.id}:${Math.round(st.layers[l.id].opacity * 100)}`);
  if (op.length) q.set("o", op.join(","));
  q.set("z", view.z.toFixed(2));
  q.set("x", view.x.toFixed(4));
  q.set("y", view.y.toFixed(4));
  if (Math.abs(view.b) > 0.5) q.set("b", view.b.toFixed(0));
  q.set("p", view.p.toFixed(0));
  if (st.at) q.set("at", `${st.at[0].toFixed(5)},${st.at[1].toFixed(5)}`);
  if (st.place) q.set("place", st.place);
  if (st.facilityCategory) q.set("category", st.facilityCategory);
  if (st.embed) q.set("embed", "1");
  if (st.release) q.set("release", st.release);
  if (st.africa) {
    q.set("africa", st.africa.rp);
    if (!st.africa.ems) q.set("ems", "0");
    if (st.africa.ev) q.set("ev", st.africa.ev);
  }
  if (st.lab) { q.set("lab", st.lab.focus); q.set("xp", st.lab.x); q.set("rs", st.lab.storm); q.set("cmp", st.lab.cmp); }
  return `?${q.toString().replace(/%2C/g, ",").replace(/%3A/g, ":")}`;
}
