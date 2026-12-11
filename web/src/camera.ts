/**
 * Camera moves: short area-to-area flights, a slow idle orbit, and tours described as data (keyframes, or a line to
 * follow). Every move stops as soon as the user touches the map or a key (MapLibre also cancels its own animations on
 * input), and every move becomes an instant jump when the reader asks for reduced motion or the device is low-end.
 *
 * MapLibre is only imported as types here: this module adds nothing to the main chunk if it is ever imported there.
 */
import type { Map as MlMap } from "maplibre-gl";

export type LngLat2 = [number, number];
/** West, south, east, north (degrees), the order the release uses for zone boxes. */
export type Bbox = [number, number, number, number];
export type CameraTarget = { bounds: Bbox } | { center: LngLat2; zoom: number };

/** One stop of a tour. Durations in ms; `hold` waits after arriving. `fly` uses the zoom-out arc (for long hops). */
export interface Keyframe {
  center: LngLat2; zoom: number; pitch: number; bearing: number; duration: number;
  hold?: number; fly?: boolean; easing?: "inOut" | "out" | "linear";
}

/** A running move that can be stopped. `done` resolves true if it played to the end, false if it was interrupted. */
export interface Playback { stop(): void; done: Promise<boolean> }

const EASE = {
  inOut: (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  out: (t: number): number => 1 - (1 - t) ** 3,
  linear: (t: number): number => t,
};
/** The arc of an area-to-area flight: how far it zooms out mid-way (MapLibre's default is 1.42). */
const CURVE = 1.4;

// ---- motion preferences ---------------------------------------------------------------------------------------------

let lowEnd = false;
let flat = (): boolean => false;

/** `lowEnd`: the device opened in 2D because it is slow (no WebGL2, Data Saver): moves jump. `flat`: the map is in 2D
 *  now (by choice or not): tours keep north up and stay untilted, and the orbit does not run. */
export function configureCamera(o: { lowEnd?: boolean; flat?: () => boolean }): void {
  if (o.lowEnd !== undefined) lowEnd = o.lowEnd;
  if (o.flat) flat = o.flat;
}
/** Moves jump instead of animating (read live, so a change of the system setting applies at once). */
export const instant = (): boolean =>
  lowEnd || (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);

// ---- helpers ----------------------------------------------------------------------------------------------------------

const USER_INPUT = ["mousedown", "touchstart", "wheel"] as const;

/** Calls `cb` once, on the first mouse, touch, wheel or key input; returns a function that removes the listeners. */
export function onUserInput(map: MlMap, cb: () => void): () => void {
  const el = map.getContainer();
  const opts: AddEventListenerOptions = { capture: true, passive: true };
  const off = (): void => {
    for (const t of USER_INPUT) el.removeEventListener(t, fire, opts);
    document.removeEventListener("keydown", fire, true);
  };
  const fire = (): void => { off(); cb(); };
  for (const t of USER_INPUT) el.addEventListener(t, fire, opts);
  document.addEventListener("keydown", fire, true);
  return off;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const wrap180 = (d: number): number => ((((d + 180) % 360) + 360) % 360) - 180;

/** Web Mercator world pixels (512 px tiles) at zoom z. */
const world = ([lng, lat]: LngLat2, z: number): [number, number] => {
  const size = 512 * 2 ** z;
  const y = Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
  return [((lng + 180) / 360) * size, (0.5 - y / (2 * Math.PI)) * size];
};

/** Length of a flyTo path in "screenfuls" (van Wijk and Nuij, as MapLibre computes it): the basis for its duration. */
function arcLength(map: MlMap, to: LngLat2, zoom: number, rho: number): number {
  const c = map.getCenter();
  const z0 = map.getZoom();
  const box = map.getContainer();
  const w0 = Math.max(box.clientWidth, box.clientHeight, 1);
  const w1 = w0 / 2 ** (zoom - z0);
  const [x0, y0] = world([c.lng, c.lat], z0);
  const [x1, y1] = world(to, z0);
  const u1 = Math.hypot(x1 - x0, y1 - y0);
  if (u1 < 1e-6) return Math.abs(Math.log(w1 / w0)) / rho;
  const rho2 = rho * rho;
  const r = (i: 0 | 1): number => {
    const b = (w1 * w1 - w0 * w0 + (i ? -1 : 1) * rho2 * rho2 * u1 * u1) / (2 * (i ? w1 : w0) * rho2 * u1);
    return Math.log(Math.sqrt(b * b + 1) - b);
  };
  const s = (r(1) - r(0)) / rho;
  return Number.isFinite(s) ? s : 0;
}

interface Cam { center: LngLat2; zoom: number; pitch: number; bearing: number }

/**
 * Starts a camera animation and resolves when it ends: true if it ran its course, false if the user, or another move,
 * cut it short (MapLibre ends a move early, with moveend, when another starts). Timing, not position, decides: the
 * map's max bounds can clamp a target near the edge. A timer backs up moveend, in case there is nothing to animate.
 */
function animate(map: MlMap, duration: number, start: () => void): Promise<boolean> {
  return new Promise((resolve) => {
    let touched = false;
    const offInput = onUserInput(map, () => { touched = true; });
    let timer = 0;
    const t0 = performance.now();
    const finish = (): void => {
      map.off("moveend", finish);
      window.clearTimeout(timer);
      offInput();
      resolve(!touched && performance.now() - t0 >= duration * 0.9);
    };
    map.on("moveend", finish); // before start(): a zero-length move ends synchronously
    timer = window.setTimeout(finish, duration + 800);
    start();
  });
}

// ---- area to area ----------------------------------------------------------------------------------------------------

export interface FlyOptions {
  /** Around a bounding box, in px, on top of the map's own padding (the phone sheet). */
  padding?: number;
  maxZoom?: number;
  /** Defaults: keep the current pitch (0 in 2D) and bearing. */
  pitch?: number;
  bearing?: number;
  curve?: number;
  /** Duration bounds in ms: short hops take the minimum, the longest flights the maximum. */
  minDuration?: number;
  maxDuration?: number;
}

/** Where `target` puts the camera, without moving it. Fits a box at the target bearing, inside the map's padding. */
export function cameraFor(map: MlMap, target: CameraTarget, o: FlyOptions = {}): Cam {
  const bearing = o.bearing ?? (flat() ? 0 : map.getBearing());
  const pitch = flat() ? 0 : o.pitch ?? map.getPitch();
  if ("center" in target) return { center: target.center, zoom: Math.min(target.zoom, o.maxZoom ?? 24), pitch, bearing };
  const [w, s, e, n] = target.bounds;
  const fit = map.cameraForBounds([[w, s], [e, n]], { padding: o.padding ?? 48, maxZoom: o.maxZoom, bearing });
  const c = fit?.center ? (Array.isArray(fit.center) ? fit.center : "lng" in fit.center ? [fit.center.lng, fit.center.lat] : [fit.center.lon, fit.center.lat]) : [(w + e) / 2, (s + n) / 2];
  return { center: c as LngLat2, zoom: fit?.zoom ?? map.getZoom(), pitch, bearing };
}

/**
 * Area-to-area move: a flyTo that rises a little mid-way (curve 1.4), with pitch and bearing eased along. Its duration
 * grows with the distance and zoom change, kept within about 1 to 2 s. Jumps when motion is reduced.
 */
export function flyBetween(map: MlMap, target: CameraTarget, o: FlyOptions = {}): Promise<boolean> {
  const cam = cameraFor(map, target, o);
  if (instant()) return animate(map, 0, () => map.jumpTo(cam));
  const curve = o.curve ?? CURVE;
  const duration = Math.round(clamp(600 + 550 * arcLength(map, cam.center, cam.zoom, curve), o.minDuration ?? 1000, o.maxDuration ?? 2000));
  return animate(map, duration, () => map.flyTo({ ...cam, curve, duration, easing: EASE.inOut, essential: false }));
}

// ---- idle orbit ------------------------------------------------------------------------------------------------------

export interface OrbitOptions {
  /** Degrees per second (positive turns clockwise). */
  speed?: number;
  /** Wait this long, with the camera still, before turning. */
  idleMs?: number;
}

/**
 * Slowly turns the camera around the centre of the view, after a moment of stillness. For a focused area while the
 * reader is idle. Stops for good on any user input, or if another move takes the camera. Returns the stop function.
 * Does nothing in 2D or when motion is reduced.
 */
export function orbit(map: MlMap, o: OrbitOptions = {}): () => void {
  if (instant() || flat()) return () => {};
  const speed = o.speed ?? 2.5;
  const seg = 45 * Math.sign(speed || 1); // one easeTo per eighth of a turn: few events, constant speed
  const segMs = (Math.abs(seg) / Math.abs(speed || 1)) * 1000;
  let stopped = false;
  let spinning = false;
  let target = 0;
  let timer = 0;
  const step = (): void => {
    if (stopped) return;
    if (map.isMoving()) { timer = window.setTimeout(step, 250); return; } // let a flight land first
    target = map.getBearing() + seg;
    spinning = true;
    map.once("moveend", next);
    map.easeTo({ bearing: target, duration: segMs, easing: EASE.linear, essential: false });
  };
  const next = (): void => {
    spinning = false;
    if (stopped) return;
    if (Math.abs(wrap180(map.getBearing() - target)) > 0.5) { stop(); return; } // something else moved the camera
    step();
  };
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    window.clearTimeout(timer);
    offInput();
    map.off("moveend", next);
    if (spinning) map.stop();
  };
  const offInput = onUserInput(map, stop);
  timer = window.setTimeout(step, o.idleMs ?? 3000);
  return stop;
}

// ---- tours -----------------------------------------------------------------------------------------------------------

/** A playback that is already over (nothing to animate). */
const settled = (ok: boolean): Playback => ({ stop: () => {}, done: Promise.resolve(ok) });

/**
 * Plays keyframes in order (easeTo, or flyTo for `fly` frames), waiting `hold` ms at each. Stops on user input or
 * `stop()`. When motion is reduced it jumps to the last keyframe.
 */
export function playTour(map: MlMap, frames: Keyframe[], o: { interruptible?: boolean } = {}): Playback {
  if (!frames.length) return settled(true);
  const cam = (k: Keyframe): Cam => ({ center: k.center, zoom: k.zoom, pitch: flat() ? 0 : k.pitch, bearing: flat() ? 0 : k.bearing });
  if (instant()) {
    const end = cam(frames[frames.length - 1]);
    return { stop: () => {}, done: animate(map, 0, () => map.jumpTo(end)) };
  }
  let stopped = false;
  let wake: () => void = () => {};
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    offInput();
    wake();
    if (map.isMoving()) map.stop();
  };
  const offInput = o.interruptible === false ? () => {} : onUserInput(map, stop);
  const sleep = (ms: number): Promise<void> => new Promise((r) => {
    const t = window.setTimeout(r, ms);
    wake = () => { window.clearTimeout(t); r(); };
  });
  const done = (async (): Promise<boolean> => {
    for (const k of frames) {
      if (stopped) break;
      const c = cam(k);
      const easing = EASE[k.easing ?? "inOut"];
      const ok = await animate(map, k.duration, () => (k.fly
        ? map.flyTo({ ...c, duration: k.duration, curve: CURVE, easing, essential: false })
        : map.easeTo({ ...c, duration: k.duration, easing, essential: false })));
      if (!ok) { stop(); break; }
      if (k.hold && !stopped) await sleep(k.hold);
    }
    offInput();
    return !stopped;
  })();
  return { stop, done };
}

export interface FollowOptions {
  /** Ground speed in m/s, or a total `duration` in ms (wins over speed). */
  speed?: number;
  duration?: number;
  zoom?: number;
  pitch?: number;
  /** The camera faces the point this many metres further along the line. */
  lookAhead?: number;
  /** Seconds for the heading to catch up with a turn: higher is calmer. */
  turnLag?: number;
}

const R = 6371008.8;
const rad = Math.PI / 180;
const metres = (a: LngLat2, b: LngLat2): number => {
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad * Math.cos(((a[1] + b[1]) / 2) * rad);
  return Math.hypot(dLat, dLng) * R; // equirectangular: exact enough over a city
};
const heading = (a: LngLat2, b: LngLat2): number =>
  Math.atan2((b[0] - a[0]) * Math.cos(((a[1] + b[1]) / 2) * rad), b[1] - a[1]) / rad;

/** A line measured once, then sampled at any distance along it. */
function measure(line: LngLat2[]): { length: number; at(d: number): LngLat2 } {
  const cum = [0];
  for (let i = 1; i < line.length; i++) cum.push(cum[i - 1] + metres(line[i - 1], line[i]));
  const length = cum[cum.length - 1];
  return {
    length,
    at(d) {
      const x = clamp(d, 0, length);
      let i = 1;
      while (i < cum.length - 1 && cum[i] < x) i++;
      const seg = cum[i] - cum[i - 1] || 1;
      const t = (x - cum[i - 1]) / seg;
      const [a, b] = [line[i - 1], line[i]];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    },
  };
}

/**
 * Moves the camera along a line (a river traced from the hills to the lake, say), facing a point a little further on.
 * Eases to the start first, then moves once per animation frame, gently accelerating and slowing at the ends. Stops on
 * user input or `stop()`. When motion is reduced it jumps to the end of the line.
 */
export function followPath(map: MlMap, line: LngLat2[], o: FollowOptions = {}): Playback {
  if (line.length < 2) return settled(false);
  const path = measure(line);
  const zoom = o.zoom ?? 15;
  const pitch = flat() ? 0 : o.pitch ?? 60;
  const look = o.lookAhead ?? 400;
  const lag = o.turnLag ?? 0.8;
  const face = (d: number): number => {
    if (flat()) return 0;
    const a = path.at(Math.min(d, path.length - 1));
    const b = path.at(Math.min(path.length, d + look));
    return heading(a, b);
  };
  if (instant() || path.length < 1) {
    const end: Cam = { center: line[line.length - 1], zoom, pitch, bearing: face(Math.max(0, path.length - look)) };
    return { stop: () => {}, done: animate(map, 0, () => map.jumpTo(end)) };
  }
  const total = o.duration ?? (path.length / (o.speed ?? 220)) * 1000;
  let stopped = false;
  let raf = 0;
  let finishRun: (ok: boolean) => void = () => {};
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    offInput();
    if (map.isMoving()) map.stop();
    finishRun(false);
  };
  const offInput = onUserInput(map, stop);
  const done = (async (): Promise<boolean> => {
    const first: Cam = { center: line[0], zoom, pitch, bearing: face(0) };
    const ok = await animate(map, 1200, () => map.easeTo({ ...first, duration: 1200, easing: EASE.inOut, essential: false }));
    if (!ok || stopped) { stop(); return false; }
    return new Promise<boolean>((resolve) => {
      finishRun = resolve;
      let t0 = 0;
      let prev = 0;
      let bearing = first.bearing;
      const frame = (now: number): void => {
        if (stopped) return;
        if (!t0) { t0 = now; prev = now; }
        const t = Math.min(1, (now - t0) / total);
        const dt = (now - prev) / 1000;
        prev = now;
        const d = EASE.inOut(t) * 0.5 + t * 0.5; // half eased, half constant: starts and stops softly, cruises between
        bearing += wrap180(face(d * path.length) - bearing) * Math.min(1, dt / lag);
        map.jumpTo({ center: path.at(d * path.length), zoom, pitch, bearing });
        if (t < 1) raf = requestAnimationFrame(frame);
        else { stopped = true; offInput(); resolve(true); }
      };
      raf = requestAnimationFrame(frame);
    });
  })();
  return { stop, done };
}
