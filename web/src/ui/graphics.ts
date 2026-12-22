/**
 * Wordless flood graphics for the area card and the panel: person gauge, building gauge, icon arrays, scenario
 * buttons, depth legend, most-affected list, and the compact S1/S2/S3 scrubber.
 *
 * Framework-free. Every builder takes plain data (depth classes from the release, heights, counts, labels, lang)
 * and returns a fresh DOM node; nothing reads globals. One SVG unit is one CSS pixel: fills sit on whole pixels and
 * 1 px strokes on half pixels, so edges are crisp at 1x and 2x. Stroke system: 1 px hairline, 2 px mark.
 *
 * Animation (person and building gauges): `play(el)` runs the reveal once (water rises, landmark ticks light,
 * zoom-out to the icon array, count-up); `setState(el, { k, prevK })` moves the water between scenarios without
 * rebuilding. Both use the Web Animations API on transforms only, plus requestAnimationFrame on one text node for
 * the count. Under prefers-reduced-motion they render the end state at once.
 */

export type Lang = "en" | "fr";
/** One depth class as the release catalogue gives it. `max: null` is open-ended. A missing class (k = 0) is dry. */
export interface Band { min: number; max: number | null; colour: string }
/** Text alternative; the caller writes it in the user's language. */
export interface TextAlt { title: string; desc?: string; id?: string }

export interface Palette {
  bg: string; facade: string; hole: string; person: string; roof: string; line: string;
  text1: string; text2: string; text3: string; rule: string; edge: string; dry: string; wet: string; water: string;
}
/** Panel tokens (style.css) plus the release's depth colours that the graphics need. */
export const PALETTE: Palette = {
  bg: "#071426", facade: "#2a3544", hole: "#071426", person: "#e3e9f1", roof: "#e3e9f1", line: "#ffffff",
  text1: "#ffffff", text2: "rgba(227,233,241,.82)", text3: "rgba(227,233,241,.66)",
  rule: "rgba(255,255,255,.18)", edge: "rgba(255,255,255,.42)",
  dry: "#cfccc4", wet: "#a6c1e2", water: "#6c95c9",
};

/** Reference people (Burundi: adult mean of women 154 cm and men 167 cm; child under five). */
export const STATURE = { adult: 1.6, child: 0.95 };
/** Body landmarks as fractions of stature. */
export const LANDMARKS = { ankle: 0.039, knee: 0.285, hip: 0.53, chest: 0.72, shoulder: 0.818, chin: 0.87 };
/** Drawn when no building was clicked: the local single-storey house (median footprint 73 m²; 4.5 m keeps the house
 *  form, which the gauge uses below 5 m). */
export const TYPICAL_HOUSE = { heightM: 4.5, footprintM2: 73 };
/** Icon units: the smallest k with ceil(total / k) <= 40. */
export const UNITS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];

export interface Words {
  floors(n: number): string; icon: string; caption: string; replay: string;
}
export const WORDS: Record<Lang, Words> = {
  en: { floors: (n) => `about ${n} floor${n === 1 ? "" : "s"}`, icon: "icon", caption: "maximum modelled depth", replay: "Replay" },
  fr: { floors: (n) => `environ ${n} niveau${n === 1 ? "" : "x"}`, icon: "icône", caption: "profondeur maximale modélisée", replay: "Rejouer" },
};

// ---- timing ----------------------------------------------------------------------------------------------------
export const TIMING = { reveal: 900, rise: 450, zoomAt: 500, zoom: 450, countAt: 800, count: 450 }; // short: the whole card reveal stays under ~1.3 s
const EASE: [number, number, number, number] = [0.2, 0, 0, 1]; // --ease
const EASE_CSS = `cubic-bezier(${EASE.join(",")})`;

// ---- tiny DOM ----------------------------------------------------------------------------------------------------
const NS = "http://www.w3.org/2000/svg";
type Attrs = Record<string, string | number | undefined | null>;
type Kid = Node | string | null | undefined | false;
function s<K extends keyof SVGElementTagNameMap>(tag: K, a: Attrs = {}, ...kids: Kid[]): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  setA(e, a);
  for (const k of kids) if (k !== null && k !== undefined && k !== false) e.append(k);
  return e;
}
function h<K extends keyof HTMLElementTagNameMap>(tag: K, a: Attrs = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  setA(e, a);
  for (const k of kids) if (k !== null && k !== undefined && k !== false) e.append(k);
  return e;
}
function setA(e: Element, a: Attrs): void {
  for (const [k, v] of Object.entries(a)) {
    if (v === null) e.removeAttribute(k);
    else if (v !== undefined) e.setAttribute(k, String(v));
  }
}
const R = Math.round;
const r2 = (v: number): number => Math.round(v * 100) / 100;
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v));
let seq = 0;
const uid = (): string => `gx${(++seq).toString(36)}`;
const reduced = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---- colour ------------------------------------------------------------------------------------------------------
const rgb = (c: string): number[] => {
  const x = c.replace("#", "");
  const f = x.length === 3 ? [...x].map((ch) => ch + ch).join("") : x;
  return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16));
};
const toHex = (v: number[]): string => "#" + v.map((n) => clamp(R(n), 0, 255).toString(16).padStart(2, "0")).join("");
const lum = (c: string): number => {
  const [r, g, b] = rgb(c).map((v) => { const n = v / 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG contrast ratio of two opaque hex colours. */
export const contrast = (a: string, b: string): number => {
  const x = lum(a), y = lum(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** `fg` at opacity `a` over `bg`, as an opaque hex colour. */
export const over = (fg: string, bg: string, a: number): string => { const b = rgb(bg); return toHex(rgb(fg).map((v, i) => v * a + b[i] * (1 - a))); };
const inkOn = (c: string, pal: Palette): string => (contrast(c, "#ffffff") >= contrast(c, pal.bg) ? "#ffffff" : pal.bg);

/**
 * Water opacity for one class colour on the navy panel. The band (min to max) takes the lowest opacity that keeps
 * 3:1 against the navy and against the figure; dark classes that cannot reach it cap at .85 and rely on their
 * dashed edges. Below min the water is denser (total about .8).
 */
export function waterAlpha(colour: string, pal: Palette = PALETTE): { band: number; below: number; total: number } {
  let band = 0.85, best = -1;
  for (let a = 0.45; a <= 0.851; a += 0.05) {
    const m = over(colour, pal.bg, a);
    const score = Math.min(contrast(m, pal.bg), contrast(m, pal.person));
    if (score >= 3) { band = r2(a); best = 99; break; }
    if (score > best) { best = score; band = r2(a); }
  }
  const total = Math.min(0.95, Math.max(0.8, band + 0.15));
  return { band, below: r2(1 - (1 - total) / (1 - band)), total };
}
/** QA numbers for the gallery and NOTES: band fill against navy and against the figure. */
export function bandContrast(colour: string, pal: Palette = PALETTE): { alpha: number; vsNavy: number; vsFigure: number; belowVsNavy: number } {
  const a = waterAlpha(colour, pal);
  const m = over(colour, pal.bg, a.band), b = over(colour, pal.bg, a.total);
  return { alpha: a.band, vsNavy: r2(contrast(m, pal.bg)), vsFigure: r2(contrast(m, pal.person)), belowVsNavy: r2(contrast(b, pal.bg)) };
}

// ---- numbers -----------------------------------------------------------------------------------------------------
const nf = (lang: Lang, v: number, d = 0): string =>
  new Intl.NumberFormat(lang === "fr" ? "fr-FR" : "en-GB", { minimumFractionDigits: d, maximumFractionDigits: d }).format(v);
const fm = (lang: Lang, m: number): string => nf(lang, m, Number.isInteger(r2(m)) ? 0 : 1);
/** People counts are published rounded: to 10 below 1,000 and to 100 above. */
const roundPeople = (n: number): number => (n >= 1000 ? R(n / 100) * 100 : R(n / 10) * 10);
/** Smallest unit with ceil(total / k) <= max. */
export const pickUnit = (total: number, max = 40): number => UNITS.find((k) => Math.ceil(total / k) <= max) ?? Math.ceil(total / max);
/** Range text for a class: "<0.1", "0.1–0.5", ">5". */
export function rangeText(b: Band | null, lang: Lang = "en", dryBelow = 0.1): string {
  if (!b) return `<${fm(lang, dryBelow)}`;
  return b.max === null ? `>${fm(lang, b.min)}` : `${fm(lang, b.min)}–${fm(lang, b.max)}`;
}
export const bandOf = (classes: Band[], k: number): Band | null => (k <= 0 ? null : classes[Math.min(k, classes.length) - 1]);

// ---- easing ------------------------------------------------------------------------------------------------------
function bez(t: number, a: number, b: number): number { const u = 1 - t; return 3 * u * u * t * a + 3 * u * t * t * b + t * t * t; }
/** Time fraction at which the eased progress reaches p (to light a landmark as the water passes it). */
function timeAt(p: number): number {
  if (p <= 0) return 0;
  if (p >= 1) return 1;
  let lo = 0, hi = 1;
  for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (bez(m, EASE[1], EASE[3]) < p) lo = m; else hi = m; }
  return bez((lo + hi) / 2, EASE[0], EASE[2]);
}
const easeOut = (t: number): number => 1 - (1 - t) ** 3;

// ---- frame -------------------------------------------------------------------------------------------------------
const MONO = '"Geist Mono Variable", ui-monospace, "SFMono-Regular", Menlo, monospace';
const SANS = '"Manrope Variable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const FS = 11; // --fs-xs
const CH = FS * 0.6; // mono advance
const GUTTER = 30; // axis label column; the axis line is at x = 30.5
const TOP = 20;
const STRIP = 3;
const BIG = 4000;

function frame(w: number, alt: TextAlt, cls: string): { svg: SVGSVGElement; defs: SVGDefsElement; id: string; title: SVGTitleElement; desc: SVGDescElement } {
  const id = alt.id ?? uid();
  const title = s("title", { id: `${id}-t` }, alt.title);
  const desc = s("desc", { id: `${id}-d` }, alt.desc ?? "");
  const svg = s("svg", { width: w, viewBox: `0 0 ${w} 10`, role: "img", class: cls, "aria-labelledby": `${id}-t ${id}-d`, "font-family": MONO, "font-size": FS }, title, desc);
  const defs = s("defs");
  svg.append(defs);
  return { svg, defs, id, title, desc };
}
const setHeight = (svg: SVGSVGElement, w: number, hgt: number): void => setA(svg, { height: hgt, viewBox: `0 0 ${w} ${hgt}` });

// ---- scale and axis --------------------------------------------------------------------------------------------------
interface Scale { am: number; step: number; pxm: number; top: number; ground: number; left: number; right: number; y(m: number): number }
function makeScale(am: number, step: number, target: number, left: number, right: number, top: number): Scale {
  const n = Math.round(am / step);
  const gap = Math.max(4, R(target / n));
  const plotH = gap * n, ground = top + plotH, pxm = plotH / am;
  return { am, step, pxm, top, ground, left, right, y: (m) => ground - m * pxm };
}
function niceAxis(need: number): [number, number] {
  for (const st of [0.5, 1, 2, 5, 10, 20]) {
    const am = Math.ceil(need / st - 1e-9) * st;
    if (am / st <= 8) return [am, st];
  }
  return [Math.ceil(need / 50) * 50, 50];
}
const bandTop = (b: Band | null): number => (b ? (b.max ?? b.min * 1.25 + 1) : 0);

function axis(sc: Scale, strong: { m: number; colour: string }[], lang: Lang, pal: Palette): SVGGElement {
  const g = s("g", { class: "gx-axis" });
  const ax = GUTTER + 0.5, lx = GUTTER - 7;
  g.append(s("text", { x: lx, y: 10, "text-anchor": "end", fill: pal.text3 }, "m"));
  g.append(s("path", { d: `M${ax} ${sc.top - 6}V${sc.ground}`, stroke: pal.rule, "stroke-width": 1, fill: "none" }));
  const n = Math.round(sc.am / sc.step);
  const every = (sc.ground - sc.top) / n >= 18 ? 1 : 2;
  // strong labels (the class bounds), pushed apart when they collide
  const sl = strong.filter((t) => t.m <= sc.am + 1e-9).map((t) => ({ ...t, y: R(sc.y(t.m)), ly: R(sc.y(t.m)) })).sort((a, b) => a.y - b.y);
  for (let i = 1; i < sl.length; i++) {
    const d = sl[i].ly - sl[i - 1].ly;
    if (d < 11) { const p = (11 - d) / 2; sl[i - 1].ly -= Math.ceil(p); sl[i].ly += Math.ceil(p); }
  }
  let ticks = "";
  for (let i = 0; i <= n; i++) {
    const m = i * sc.step, y = R(sc.y(m));
    ticks += `M${GUTTER - 3} ${y + 0.5}H${GUTTER + 1}`;
    if (i % every !== 0 || sl.some((t) => Math.abs(t.ly - y) < 14)) continue;
    g.append(s("text", { x: lx, y: y + 4, "text-anchor": "end", fill: pal.text3 }, fm(lang, m)));
  }
  g.append(s("path", { d: ticks, stroke: pal.text3, "stroke-width": 1, fill: "none" }));
  for (const t of sl) {
    g.append(s("path", { d: `M${GUTTER - 5} ${t.y + 0.5}H${GUTTER + 1}`, stroke: t.colour, "stroke-width": 1, fill: "none" }));
    g.append(s("text", { x: lx - 1, y: t.ly + 4, "text-anchor": "end", fill: t.colour, "font-weight": 600 }, fm(lang, t.m)));
  }
  return g;
}

const AMP = 1.5, HALF = 8;
function wave(x0: number, x1: number, y: number): string {
  let d = `M${x0} ${y}`, x = x0, up = true;
  while (x < x1 - 0.01) {
    const nx = Math.min(x + HALF, x1), k = (nx - x) / HALF;
    d += `Q${r2((x + nx) / 2)} ${r2(y + (up ? -2 : 2) * AMP * k)} ${r2(nx)} ${y}`;
    x = nx; up = !up;
  }
  return d;
}

// ---- people ------------------------------------------------------------------------------------------------------
/** Proportions as fractions of stature (widths are half-widths). */
interface Body { chin: number; shoulder: number; hip: number; crotch: number; hand: number; shW: number; hipW: number; legGap: number; armGap: number; armW: number; neckW: number }
const ADULT: Body = { chin: LANDMARKS.chin, shoulder: LANDMARKS.shoulder, hip: LANDMARKS.hip, crotch: 0.48, hand: 0.44, shW: 0.118, hipW: 0.095, legGap: 0.012, armGap: 0.016, armW: 0.042, neckW: 0.028 };
const CHILD: Body = { chin: 0.79, shoulder: 0.74, hip: 0.45, crotch: 0.41, hand: 0.4, shW: 0.14, hipW: 0.12, legGap: 0.016, armGap: 0.018, armW: 0.055, neckW: 0.04 };

/** Silhouette paths for a figure H px tall standing at (cx, g); `i` insets every edge (0.5 for a crisp 1 px outline). */
function figPaths(cx: number, g: number, H: number, b: Body, i: number): { d: string; neck: string | null; cy: number; r: number; half: number } {
  if (H >= 30) return pictogram(cx, g, H, b === CHILD);
  const yTop = g - H;
  const yChin = R(g - b.chin * H), yS = R(g - b.shoulder * H), yC = R(g - b.crotch * H), yHand = R(g - b.hand * H);
  const X = (v: number): number => r2(cx + v);
  let r = Math.max(1.5, (yChin - yTop) / 2);
  const cy = yTop + r;
  if (H >= 22) {
    const sh = R((b.shW + b.armW) * H), lo = R(b.hipW * H), li = lo >= 3 ? Math.max(1, R(b.legGap * H)) : 0;
    const rr = Math.min(3, Math.max(1, R(0.03 * H)));
    let d = `M${X(-sh + i + rr)} ${yS + i}H${X(sh - i - rr)}Q${X(sh - i)} ${yS + i} ${X(sh - i)} ${yS + i + rr}V${yHand - i}H${X(lo - i)}V${g - i}`;
    if (li) d += `H${X(li + i)}V${yC - i}H${X(-li - i)}V${g - i}`;
    d += `H${X(-lo + i)}V${yHand - i}H${X(-sh + i)}V${yS + i + rr}Q${X(-sh + i)} ${yS + i} ${X(-sh + i + rr)} ${yS + i}Z`;
    return { d, neck: null, cy, r: r - i, half: sh };
  }
  const w = Math.max(3, R(2 * b.shW * H)), L = Math.floor(w / 2), Rt = w - L;
  r = Math.max(1.5, Math.min(r, H * 0.14));
  const cy2 = yTop + r, yS2 = Math.max(yS, R(cy2 + r + 1));
  return { d: `M${X(-L + i)} ${yS2 + i}H${X(Rt - i)}V${g - i}H${X(-L + i)}Z`, neck: null, cy: cy2, r: r - i, half: Rt };
}
/** A pill (stadium) of width w between two points: arms and legs. */
function pill(x0: number, y0: number, x1: number, y1: number, w: number): string {
  const r = w / 2, L = Math.hypot(x1 - x0, y1 - y0) || 1, nx = ((y1 - y0) / L) * r, ny = (-(x1 - x0) / L) * r;
  return `M${r2(x0 + nx)} ${r2(y0 + ny)}A${r2(r)} ${r2(r)} 0 0 0 ${r2(x0 - nx)} ${r2(y0 - ny)}L${r2(x1 - nx)} ${r2(y1 - ny)}A${r2(r)} ${r2(r)} 0 0 0 ${r2(x1 + nx)} ${r2(y1 + ny)}Z`;
}
/** A standing figure in the family of Apple's SF Symbols "figure.stand": a large round head clear of the body, rounded
 *  shoulders flowing into a narrow tapered torso, thick limbs with round ends (arms joined at the shoulders and angled a
 *  little away, legs set apart). It reads as a person at a glance, in any language, and stays legible at 30 px. */
export function pictogram(cx: number, g: number, H: number, child: boolean): { d: string; neck: string | null; cy: number; r: number; half: number } {
  // fractions of stature, measured up from the ground (a young child: bigger head, shorter legs, sturdier limbs)
  const P = child
    ? { r: 0.12, yS: 0.7, sh: 0.19, yHip: 0.4, hip: 0.13, arm: 0.11, armX: 0.165, handX: 0.22, hand: 0.37, leg: 0.13, legX: 0.065 }
    : { r: 0.09, yS: 0.78, sh: 0.17, yHip: 0.45, hip: 0.11, arm: 0.09, armX: 0.15, handX: 0.205, hand: 0.45, leg: 0.11, legX: 0.058 };
  const r = P.r * H, cy = g - H + r, yS = g - P.yS * H, yHip = g - P.yHip * H, sh = P.sh * H, hp = P.hip * H, rs = sh * 0.5;
  const X = (v: number): number => r2(cx + v);
  // torso: round shoulders (a quarter turn each), straight taper to the hips, round at the bottom
  let d = `M${X(-sh + rs)} ${r2(yS)}H${X(sh - rs)}Q${X(sh)} ${r2(yS)} ${X(sh)} ${r2(yS + rs)}L${X(hp)} ${r2(yHip - hp * 0.5)}Q${X(hp)} ${r2(yHip)} ${X(hp * 0.4)} ${r2(yHip)}` +
    `H${X(-hp * 0.4)}Q${X(-hp)} ${r2(yHip)} ${X(-hp)} ${r2(yHip - hp * 0.5)}L${X(-sh)} ${r2(yS + rs)}Q${X(-sh)} ${r2(yS)} ${X(-sh + rs)} ${r2(yS)}Z`;
  const aw = P.arm * H, lw = P.leg * H;
  for (const sg of [1, -1]) {
    // arm from inside the shoulder's curve, slightly out to the hand
    d += pill(cx + sg * P.armX * H, yS + aw * 0.55, cx + sg * P.handX * H, g - P.hand * H, aw);
    // leg from inside the hip to the ground (the round end is the foot)
    d += pill(cx + sg * P.legX * H, yHip - lw * 0.6, cx + sg * P.legX * H, g - lw / 2, lw);
  }
  return { d, neck: null, cy: r2(cy), r: r2(r), half: P.handX * H + aw / 2 + 1 };
}
const figHalf = (H: number, b: Body): number => figPaths(0, 0, H, b, 0).half + 1;

interface Thing { solid(): SVGElement; ghost(): SVGElement }
const parts = (d: string): SVGPathElement[] => d.split(/(?=M)/).filter(Boolean).map((p) => s("path", { d: p }));
function figure(cx: number, g: number, H: number, b: Body, pal: Palette): Thing {
  return {
    // each part its own path: overlapping parts never cancel out under any fill rule
    solid: () => {
      const f = figPaths(cx, g, H, b, 0);
      return s("g", { fill: pal.person }, ...parts(f.d), f.neck ? s("path", { d: f.neck }) : null, s("circle", { cx, cy: r2(f.cy), r: r2(f.r) }));
    },
    ghost: () => {
      const f = figPaths(cx, g, H, b, 0.5);
      return s("g", {}, ...parts(f.d), f.neck ? s("path", { d: f.neck }) : null, s("circle", { cx, cy: r2(f.cy), r: r2(f.r) }));
    },
  };
}

// ---- buildings -----------------------------------------------------------------------------------------------------
type Rect4 = [number, number, number, number];
interface Bld { solid: SVGGElement; outline: SVGGElement; openings: Rect4[]; top: number; cx: number; x0: number; x1: number; floors: number }
/** Building elevation. h < 5 m: local single-storey house (plinth, door, small window, shallow mono-pitch corrugated
 *  roof, eaves at about 2.6 m). h >= 5 m: flat-roofed block with storey lines every 3 m. */
/** close: the right edge of the frame (px) when the wall is a close-up cut by it, so the door and window fit inside. */
function buildingArt(x0: number, g: number, u: number, hM: number, wPx: number, pal: Palette, close: number | false = false): Bld {
  const x1 = x0 + wPx;
  const pp = Math.max(1, R(0.15 * u)), ph = Math.max(2, R(0.3 * u)), yPl = g - ph;
  const yOf = (m: number): number => R(g - m * u);
  const solid = s("g", { class: "gx-bld" });
  const outline = s("g", { fill: "none", stroke: pal.line, "stroke-width": 1.5, "stroke-opacity": 0.9 });
  const holes: Rect4[] = [];
  const hole = (x: number, y: number, w: number, hh: number): void => { if (w >= 2 && hh >= 2) holes.push([x, y, w, hh]); };
  solid.append(s("rect", { x: x0 - pp, y: yPl, width: wPx + 2 * pp, height: ph, fill: pal.facade }));
  outline.append(s("rect", { x: x0 - pp + 0.5, y: yPl + 0.5, width: wPx + 2 * pp - 1, height: ph - 1 }));
  let top: number;
  if (hM < 5) {
    const eave = Math.min(2.6, hM - 0.3);
    const tR = Math.max(2, R(0.15 * u)), oh = Math.max(1, R(0.3 * u));
    const yEave = yOf(eave), yHigh = yOf(hM);
    const bot = (x: number): number => yEave + ((yHigh + tR - yEave) * (x - x0)) / (x1 - x0);
    const xl = x0 - oh, xr = x1 + oh;
    top = yHigh;
    solid.append(s("path", { d: `M${x0} ${yPl}V${yEave}L${x1} ${r2(yHigh + tR)}V${yPl}Z`, fill: pal.facade }));
    solid.append(s("path", { d: `M${xl} ${r2(bot(xl))}L${xr} ${r2(bot(xr))}V${r2(bot(xr) - tR)}L${xl} ${r2(bot(xl) - tR)}Z`, fill: pal.roof }));
    if (tR >= 4) {
      let ribs = "";
      for (let x = xl + 2; x < xr - 1; x += 3) ribs += `M${x + 0.5} ${r2(bot(x) - tR + 1)}V${r2(bot(x) - 1)}`;
      solid.append(s("path", { d: ribs, stroke: pal.bg, "stroke-opacity": 0.35, "stroke-width": 1, fill: "none" }));
    }
    // close up, the door and the window sit near the corner, so both stay in the frame
    const dw = Math.max(2, R(0.9 * u)), dx = x0 + (close !== false ? R(0.35 * u) : Math.max(2, R(0.18 * wPx))), dTop = yOf(Math.min(2.3, eave - 0.2));
    hole(dx, dTop, dw, yPl - dTop);
    const ws = Math.max(2, R(0.9 * u)), wTop = yOf(Math.min(2.1, eave - 0.3)), wBot = yOf(1.0);
    let wx = close !== false ? dx + dw + R(0.6 * u) : x0 + R(0.6 * wPx);
    if (close !== false) wx = Math.min(wx, close - 8 - ws); // slide it in rather than cut it
    if (close === false || wx >= dx + dw + 6) hole(wx, wTop, ws, wBot - wTop);
    outline.append(s("path", { d: `M${x0 + 0.5} ${yPl}V${yEave + 0.5}L${x1 - 0.5} ${r2(yHigh + tR + 0.5)}V${yPl}` }));
    outline.append(s("path", { d: `M${xl + 0.5} ${r2(bot(xl) - 0.5)}L${xr - 0.5} ${r2(bot(xr) - 0.5)}V${r2(bot(xr) - tR + 0.5)}L${xl + 0.5} ${r2(bot(xl) - tR + 0.5)}Z` }));
  } else {
    const yT = yOf(hM), cap = Math.max(2, R(0.2 * u));
    top = yT;
    solid.append(s("rect", { x: x0, y: yT, width: wPx, height: yPl - yT, fill: pal.facade }));
    solid.append(s("rect", { x: x0 - 1, y: yT, width: wPx + 2, height: cap, fill: pal.roof }));
    let lines = "";
    for (let m = 3; m < hM - 0.5; m += 3) lines += `M${x0 + 1} ${yOf(m) + 0.5}H${x1 - 1}`;
    if (lines) solid.append(s("path", { d: lines, stroke: pal.bg, "stroke-width": 1, fill: "none" }));
    const cols = Math.max(1, Math.floor(wPx / u / 2.8)), ww = Math.max(2, R(0.9 * u));
    for (let base = 0; base < hM - 2.2; base += 3) {
      const topM = Math.min(base + 3, hM - 0.2);
      if (topM - base < 2.2) continue;
      const sill = base + 1.0, wt = Math.min(sill + 1.2, topM - 0.4);
      for (let c = 0; c < cols; c++) {
        const x = R(x0 + ((c + 0.5) * wPx) / cols - ww / 2);
        if (base === 0 && c === 0) { const d = yOf(2.3); hole(x, d, ww, yPl - d); continue; }
        hole(x, yOf(wt), ww, yOf(sill) - yOf(wt));
      }
    }
    outline.append(s("rect", { x: x0 + 0.5, y: yT + 0.5, width: wPx - 1, height: yPl - yT }));
  }
  for (const [x, y, w, hh] of holes) solid.append(s("rect", { x, y, width: w, height: hh, fill: pal.hole }));
  return { solid, outline, openings: holes, top, cx: R((x0 + x1) / 2), x0, x1, floors: clamp(R(hM / 3), 1, 10) };
}

// ---- scene -------------------------------------------------------------------------------------------------------------
interface SceneSpec {
  width: number; plotH: number; band: Band | null; scaleBands: (Band | null)[];
  building: { heightM: number; footprintM2?: number } | null;
  axis: boolean; people: boolean; child: boolean; landmarks: boolean; label: boolean;
  lang: Lang; pal: Palette; words: Words; dryBelow: number;
  /** Framed on the people, like a photo from the street: the scale follows the water, not the building, and the
   *  building is a close-up wall (door, window) cut by the frame. Deep water widens the frame to the whole house. */
  close?: boolean;
}
interface Scene {
  root: SVGGElement; sc: Scale; height: number; focus: [number, number];
  maxEls: SVGElement[]; minEls: SVGElement[];
  ticks: { m: number; el: SVGElement }[];
  levels(b: Band | null): { yMax: number; yMin: number; topM: number };
  place(b: Band | null): void;
  lit(b: Band | null, m: number): boolean;
}
const LM_KEYS: [keyof typeof LANDMARKS | "head", number][] = [["ankle", LANDMARKS.ankle], ["knee", LANDMARKS.knee], ["hip", LANDMARKS.hip], ["chest", LANDMARKS.chest], ["head", 1]];

function scene(sp: SceneSpec, defs: SVGDefsElement, id: string): Scene {
  const pal = sp.pal, W = sp.width;
  let am: number, st: number;
  if (!sp.building) [am, st] = [2, 0.5];
  else if (sp.close) [am, st] = niceAxis(Math.max(2, ...sp.scaleBands.map(bandTop), bandTop(sp.band)) * 1.1);
  else [am, st] = niceAxis(Math.max(sp.building.heightM, 2, ...sp.scaleBands.map(bandTop), bandTop(sp.band)) * 1.08);
  const left = sp.axis ? GUTTER + 1 : 0;
  const sc = makeScale(am, st, sp.plotH, left, W, sp.axis ? TOP : 4);
  const u = sc.pxm, g = sc.ground, plotW = W - left;
  const root = s("g", { class: "gx-scene" });

  // layout: [landmark ticks][adult][child]  ([building] on the right when there is one)
  const aH = R(STATURE.adult * u), cH = R(STATURE.child * u);
  const aHalf = sp.people ? figHalf(aH, ADULT) : 0, cHalf = sp.people && sp.child ? figHalf(cH, CHILD) : 0;
  const gap1 = sp.child ? Math.max(4, R(0.22 * u)) : 0;
  const lmOn = sp.landmarks && sp.people && aH >= 60 && !sp.close; // close up, the body itself is the scale
  const lm = lmOn ? 12 : 0;
  const peopleW = sp.people ? lm + 2 * aHalf + (sp.child ? gap1 + 2 * cHalf : 0) : 0;
  let x = 0, bld: Bld | null = null;
  if (!sp.building) x = R(left + (plotW - peopleW) / 2);
  else {
    const hM = sp.building.heightM, house = hM < 5;
    const wM = sp.building.footprintM2 ? clamp(Math.sqrt(sp.building.footprintM2), 4, 30) : house ? 7 : 10;
    const ext = Math.max(1, R(0.15 * u)) + (house ? Math.max(1, R(0.3 * u)) : 1);
    const gap2 = sp.people ? Math.max(8, R((sp.close ? 0.45 : 0.8) * u)) : 0, margin = sp.axis ? 8 : 3;
    const avail = plotW - 2 * margin - peopleW - gap2 - 2 * ext;
    if (sp.close) {
      // the people a little in from the axis, the wall from beside them to past the frame's right edge
      x = left + Math.max(10, R(0.25 * u));
      bld = buildingArt(x + peopleW + gap2 + ext, g, u, hM, Math.max(R(wM * u), W - (x + peopleW + gap2)), pal, W);
    } else {
      const bw = clamp(R(wM * u), 12, Math.max(12, avail));
      x = R(left + (plotW - (peopleW + gap2 + 2 * ext + bw)) / 2);
      bld = buildingArt(x + peopleW + gap2 + ext, g, u, hM, bw, pal);
    }
  }
  const ax = x + lm + aHalf, cx = ax + aHalf + gap1 + cHalf;
  const things: Thing[] = sp.people ? [figure(ax, g, aH, ADULT, pal)] : [];
  if (sp.people && sp.child) things.push(figure(cx, g, cH, CHILD, pal));

  const clip = (name: string, ...kids: SVGElement[]): string => { defs.append(s("clipPath", { id: `${id}-${name}` }, ...kids)); return `url(#${id}-${name})`; };
  const plotClip = clip("plot", s("rect", { x: left, y: sc.top, width: plotW, height: g - sc.top }));
  const downRect = (x0: number, w: number): SVGRectElement => s("rect", { x: x0, y: g, width: w, height: BIG });

  // 1 building, 2 water inside its openings, 3 people above the water
  const bldClip = sp.close ? clip("bld", s("rect", { x: left, y: sc.top, width: plotW, height: g - sc.top + STRIP })) : null;
  if (bld) root.append(bldClip ? s("g", { "clip-path": bldClip }, bld.solid) : bld.solid);
  const inner: SVGRectElement[] = [];
  if (bld && bld.openings.length) {
    const oc = clip("open", ...bld.openings.map(([ox, oy, ow, oh]) => s("rect", { x: ox, y: oy, width: ow, height: oh })));
    const bx = bld.x0 - 4, bw2 = bld.x1 - bld.x0 + 8;
    inner.push(downRect(bx, bw2), downRect(bx, bw2));
    root.append(s("g", { "clip-path": oc }, ...inner));
  }
  const aboveR = s("rect", { x: 0, y: g - BIG, width: W, height: BIG });
  if (things.length) root.append(s("g", { "clip-path": clip("above", aboveR) }, ...things.map((t) => t.solid())));
  // 4 water outside
  const bandR = downRect(left, plotW), belowR = downRect(left, plotW);
  root.append(s("g", { "clip-path": plotClip, class: "gx-water" }, bandR, belowR));
  if (bld) root.append(bldClip ? s("g", { "clip-path": bldClip }, bld.outline) : bld.outline);
  // 5 people under the water, as an outline in the colour that reads on the water there
  const bmR = s("rect", { x: 0, y: g, width: W, height: BIG }), bnR = s("rect", { x: 0, y: g, width: W, height: BIG });
  // one outline around the whole figure (no seams where arms, legs and body overlap): a 3 px stroke of every part,
  // then every part filled over it in the water's own colour, faintly tinted, which leaves only the outer 1.5 px
  const ghostLayer = (): { g: SVGGElement; line: SVGGElement; fill: SVGGElement } => {
    const line = s("g", { fill: "none", "stroke-width": 3, "stroke-linejoin": "round" }, ...things.map((t) => t.ghost()));
    const fill = s("g", { stroke: "none" }, ...things.map((t) => t.ghost()));
    return { g: s("g", {}, line, fill), line, fill };
  };
  const gb = ghostLayer(), gn = ghostLayer();
  const ghostBand = s("g", { "clip-path": clip("bm", bmR) }, gb.g);
  const ghostBelow = s("g", { "clip-path": clip("bn", bnR) }, gn.g);
  if (things.length) root.append(ghostBand, ghostBelow);
  // 6 the band edges: dashed double wave (never one crisp line at a metre value)
  const mini = !sp.axis;
  const topW = s("path", { fill: "none", stroke: pal.line, "stroke-width": mini ? 1 : 2, "stroke-opacity": 0.9 });
  const botW = s("path", { fill: "none", stroke: pal.line, "stroke-width": 1, "stroke-opacity": 0.55 });
  const edge = (y: number): string => (mini ? `M${left} ${y + 0.5}H${W}` : wave(left, W, y));
  const openG = s("g", { fill: "none", stroke: pal.line },
    s("path", { d: `M${left} ${sc.top + 0.5}H${W}`, "stroke-width": 1, "stroke-dasharray": "2 3", "stroke-opacity": 0.66 }),
    mini ? null : s("path", { d: `M${W - 16} ${sc.top + 8}l4 -4l4 4M${W - 16} ${sc.top + 13}l4 -4l4 4`, "stroke-width": 2 }));
  root.append(s("g", { "clip-path": plotClip }, topW, botW), openG);
  // 7 dry: threshold line and warm-grey ground
  const yd = R(sc.y(sp.dryBelow)) + 0.5;
  const dryG = s("path", { d: `M${left} ${yd}H${W}`, stroke: pal.dry, "stroke-width": 1, "stroke-dasharray": "2 3", fill: "none" });
  root.insertBefore(dryG, root.firstChild);
  const strip = s("rect", { x: left, y: g, width: plotW, height: STRIP });
  root.append(strip);
  // 8 landmarks beside the adult: ankle, knee, hip, chest, head
  const ticks: { m: number; el: SVGElement }[] = [];
  if (lmOn) {
    const tx = ax - aHalf - 9;
    for (const [, f] of LM_KEYS) {
      const el = s("rect", { x: tx, y: R(g - f * aH) - 1, width: 6, height: 2, stroke: pal.bg, "stroke-width": 1, "paint-order": "stroke" });
      ticks.push({ m: f * STATURE.adult, el });
      root.append(el);
    }
  }
  // 9 axis and the floors label
  let axisG: SVGGElement | null = null;
  if (bld && sp.label && !sp.close) { // framed on the people, the storeys add nothing
    const lab = sp.words.floors(bld.floors).toLocaleUpperCase(sp.lang === "fr" ? "fr-FR" : "en-GB");
    root.append(s("text", { x: clamp(bld.cx, left + (lab.length * CH) / 2, W - (lab.length * CH) / 2), y: Math.max(10, bld.top - 6), "text-anchor": "middle", fill: pal.text3, "letter-spacing": ".06em" }, lab));
  }

  const levels = (b: Band | null): { yMax: number; yMin: number; topM: number } => {
    if (!b) return { yMax: g, yMin: g, topM: 0 };
    const open = b.max === null || b.max >= am - 1e-9;
    return { yMax: open ? -4 : R(sc.y(b.max!)), yMin: Math.min(g, R(sc.y(b.min))), topM: open ? am * 1.5 : b.max! };
  };
  const lit = (b: Band | null, m: number): boolean => !!b && (b.max === null || m <= b.max + 1e-9);
  const place = (b: Band | null): void => {
    const L = levels(b);
    for (const el of [bandR, inner[0], bmR]) if (el) setA(el, { y: L.yMax });
    for (const el of [belowR, inner[1], bnR]) if (el) setA(el, { y: L.yMin });
    setA(aboveR, { y: L.yMax - BIG });
    if (b) {
      const a = waterAlpha(b.colour, pal);
      setA(bandR, { fill: b.colour, "fill-opacity": a.band });
      setA(belowR, { fill: b.colour, "fill-opacity": a.below });
      if (inner[0]) { setA(inner[0], { fill: b.colour, "fill-opacity": 0.6 }); setA(inner[1], { fill: b.colour }); }
      // under the water the figure stays legible: its outline plus a faint fill of the same ink
      const c1 = over(b.colour, pal.bg, a.band), c2 = over(b.colour, pal.bg, a.total), i1 = inkOn(c1, pal), i2 = inkOn(c2, pal);
      setA(gb.line, { stroke: i1 }); setA(gb.fill, { fill: over(i1, c1, 0.16) });
      setA(gn.line, { stroke: i2 }); setA(gn.fill, { fill: over(i2, c2, 0.16) });
    }
    const open = !!b && L.yMax < sc.top;
    setA(topW, { d: edge(L.yMax), opacity: b && !open ? 1 : 0 });
    setA(botW, { d: wave(left, W, L.yMin), opacity: b && !mini ? 1 : 0 });
    setA(openG, { opacity: open ? 1 : 0 });
    setA(dryG, { opacity: b ? 0 : 1 });
    setA(strip, { fill: b ? pal.rule : pal.dry });
    for (const t of ticks) setA(t.el, { fill: lit(b, t.m) ? pal.line : pal.text3, "fill-opacity": lit(b, t.m) ? 1 : 0.45 });
    if (sp.axis) {
      const strong = b ? [{ m: b.min, colour: pal.text1 }, ...(b.max !== null ? [{ m: b.max, colour: pal.text1 }] : [])] : [{ m: sp.dryBelow, colour: pal.dry }];
      const next = axis(sc, strong, sp.lang, pal);
      if (axisG) axisG.replaceWith(next); else root.append(next);
      axisG = next;
    }
  };
  place(sp.band);
  const focus: [number, number] = bld ? [bld.cx, g] : [ax, g];
  return { root, sc, height: g + STRIP + 1, focus, maxEls: [bandR, inner[0], aboveR, bmR, topW].filter(Boolean) as SVGElement[], minEls: [belowR, inner[1], bnR, botW].filter(Boolean) as SVGElement[], ticks, levels, place, lit };
}

// ---- icon arrays ---------------------------------------------------------------------------------------------------------
type Kind = "building" | "person";
const GLYPH: Record<Kind, { x: number; w: number }> = { building: { x: 0, w: 14 }, person: { x: 2, w: 9 } };
const PITCH = 14, ROW = 18, BLOCK_GAP = 8;
function symbols(defs: SVGDefsElement, id: string, pal: Palette): void {
  if (defs.querySelector(`#${id}-H`)) return;
  const sym = (sid: string, ...kids: SVGElement[]): SVGSymbolElement => s("symbol", { id: `${id}-${sid}`, viewBox: "0 0 14 16", width: 14, height: 16 }, ...kids);
  defs.append(
    // local house: walls under a mono-pitch roof with a 1 px gap, door
    sym("H", s("path", { d: "M0 5.6L14 1.4V3.4L0 7.6ZM2 15V8L12 5V15Z", fill: pal.wet }), s("rect", { x: 4, y: 10, width: 3, height: 5, fill: pal.bg })),
    sym("h", s("path", { d: "M0 5.6L14 1.4V3.4L0 7.6Z", fill: pal.text3 }), s("path", { d: "M2.5 14.5V8.37L11.5 5.67V14.5ZM4.5 15V10.5H6.5V15", fill: "none", stroke: pal.text3, "stroke-width": 1 })),
    sym("P", s("path", { d: "M2 6H11V10H10V15H7V11H6V15H3V10H2Z", fill: pal.person }), s("circle", { cx: 6.5, cy: 3, r: 2, fill: pal.person })),
    sym("p", s("path", { d: "M2.5 6.5H10.5V9.5H9.5V14.5H7.5V10.5H5.5V14.5H3.5V9.5H2.5Z", fill: "none", stroke: pal.text3, "stroke-width": 1 }), s("circle", { cx: 6.5, cy: 3, r: 1.5, fill: "none", stroke: pal.text3, "stroke-width": 1 })),
  );
}
const use = (id: string, sid: string, x: number, y: number, extra: Attrs = {}): SVGUseElement => s("use", { href: `#${id}-${sid}`, x, y, width: 14, height: 16, ...extra });

interface ArrSpec { kind: Kind; count: number; of?: number; unit?: number; width: number; lang: Lang; pal: Palette; words: Words; approx: boolean }
interface ArrParts { g: SVGGElement; height: number; count: Text; fmt(n: number): string }
/** Filled = affected, outline = the rest, blocks of 10 filled from the left; the last affected icon is clip-filled. */
function arrayParts(o: ArrSpec, defs: SVGDefsElement, id: string): ArrParts {
  const pal = o.pal, W = o.width, F = o.kind === "building" ? "H" : "P", E = o.kind === "building" ? "h" : "p";
  symbols(defs, id, pal);
  const total = Math.max(o.count, o.of ?? 0);
  const k = o.unit ?? pickUnit(total);
  const slots = total > 0 ? Math.ceil(total / k) : 0;
  const filled = o.count / k;
  const perRow = W >= 20 * PITCH + BLOCK_GAP ? 20 : 10;
  const rows = Math.max(1, Math.ceil(slots / perRow));
  const fmt = (n: number): string => (o.approx ? `≈ ${nf(o.lang, roundPeople(n))}` : nf(o.lang, R(n)));
  const g = s("g", { class: "gx-array" });
  // header: the count, then "1 [icon] = k" on the right
  const count = document.createTextNode(fmt(o.count));
  const head = s("text", { x: 0, y: 14, "font-size": 13, "font-weight": 600, fill: pal.text1 }, s("tspan", {}, count));
  if (o.of !== undefined) head.append(s("tspan", { fill: pal.text3, "font-weight": 400 }, ` / ${fmt(o.of)}`));
  g.append(head);
  const eq = `= ${nf(o.lang, k)}`, gx = W - eq.length * CH - 15;
  g.append(s("text", { x: W, y: 13, "text-anchor": "end", fill: pal.text3 }, eq), use(id, E, R(gx), 1), s("text", { x: R(gx) - 2, y: 13, "text-anchor": "end", fill: pal.text3 }, "1"));
  const y0 = 24;
  let ground = "";
  if (slots === 0) g.append(use(id, E, 0, y0, { opacity: 0.5 }));
  for (let i = 0; i < slots; i++) {
    const col = i % perRow, row = Math.floor(i / perRow);
    const x = col * PITCH + (col >= 10 ? BLOCK_GAP : 0), y = y0 + row * ROW;
    const f = clamp(filled - i, 0, 1);
    if (f >= 1) g.append(use(id, F, x, y));
    else {
      g.append(use(id, E, x, y));
      if (f > 0) {
        const gl = GLYPH[o.kind];
        const cid = `${id}-c${i}`;
        defs.querySelector(`#${cid}`)?.remove();
        defs.append(s("clipPath", { id: cid }, s("rect", { x: x + gl.x, y, width: Math.max(2, R(f * gl.w)), height: 16 })));
        g.append(use(id, F, x, y, { "clip-path": `url(#${cid})` }));
      }
    }
    if (col === perRow - 1 || i === slots - 1) ground += `M0 ${y + 15.5}H${x + PITCH - 1}`;
  }
  if (ground) g.append(s("path", { d: ground, stroke: pal.rule, "stroke-width": 1, fill: "none" }));
  return { g, height: y0 + rows * ROW - 2, count, fmt };
}

export interface IconArrayOpts extends TextAlt {
  kind: Kind; count: number; of?: number; unit?: number; width?: number; approx?: boolean;
  lang?: Lang; palette?: Partial<Palette>; words?: Partial<Words>;
}
/** "N of M buildings" (kind building, of = M) or "≈ P people" (kind person, approx). Static. */
export function iconArray(o: IconArrayOpts): SVGSVGElement {
  const pal = { ...PALETTE, ...o.palette }, lang = o.lang ?? "en", W = o.width ?? 312;
  const f = frame(W, o, "gx gx-icons");
  const a = arrayParts({ kind: o.kind, count: o.count, of: o.of, unit: o.unit, width: W, lang, pal, words: { ...WORDS[lang], ...o.words }, approx: o.approx ?? o.kind === "person" }, f.defs, f.id);
  f.svg.append(a.g);
  setHeight(f.svg, W, a.height);
  return f.svg;
}

// ---- gauges (person, building) with animation ------------------------------------------------------------------------------
export interface GaugeOpts extends TextAlt {
  /** The release's depth classes, shallowest first. */
  classes: Band[];
  /** Class at this place for the shown scenario: 0 = dry (< classes[0].min), 1..n. */
  k: number;
  /** Classes of all the scenarios, so the scale stays put when the scenario changes. */
  scaleKs?: number[];
  width?: number; plotH?: number; lang?: Lang; palette?: Partial<Palette>; words?: Partial<Words>;
  /** The icon array the gauge zooms out to; omit for the gauge alone. */
  array?: { count: number; of?: number; unit?: number };
}
export interface BuildingGaugeOpts extends GaugeOpts { heightM: number; footprintM2?: number }

interface GaugeState {
  o: GaugeOpts; kind: Kind; scene: Scene; cam: SVGGElement; arr: ArrParts | null; arrHost: SVGGElement | null;
  k: number; count: number; width: number; zoom: number; anims: Animation[]; raf: number;
  defs: SVGDefsElement; id: string; title: SVGTitleElement; desc: SVGDescElement; pal: Palette; lang: Lang; words: Words;
}
const STATES = new WeakMap<Element, GaugeState>();

function gauge(o: GaugeOpts, building: { heightM: number; footprintM2?: number } | null, kind: Kind): SVGSVGElement {
  const pal = { ...PALETTE, ...o.palette }, lang = o.lang ?? "en", W = o.width ?? 312, words = { ...WORDS[lang], ...o.words };
  const f = frame(W, o, `gx gx-gauge gx-${kind}`);
  const bands = (o.scaleKs ?? [o.k]).map((k) => bandOf(o.classes, k));
  const sc = scene({ width: W, plotH: o.plotH ?? 144, band: bandOf(o.classes, o.k), scaleBands: bands, building, axis: true, people: true, child: true, landmarks: true, label: true, lang, pal, words, dryBelow: o.classes[0]?.min ?? 0.1, close: !!building }, f.defs, f.id);
  const cam = s("g", { class: "gx-cam" }, sc.root);
  f.svg.append(cam);
  let H = sc.height, arr: ArrParts | null = null, host: SVGGElement | null = null;
  if (o.array) {
    host = s("g", { transform: `translate(0 ${H + 14})` });
    arr = arrayParts({ kind, ...o.array, width: W, lang, pal, words, approx: kind === "person" }, f.defs, f.id);
    host.append(arr.g);
    cam.append(host);
    H += 14 + arr.height;
  }
  setHeight(f.svg, W, H);
  f.svg.style.overflow = "hidden";
  STATES.set(f.svg, { o, kind, scene: sc, cam, arr, arrHost: host, k: o.k, count: o.array?.count ?? 0, width: W, zoom: H / sc.height, anims: [], raf: 0, defs: f.defs, id: f.id, title: f.title, desc: f.desc, pal, lang, words });
  return f.svg;
}

/** Person gauge: adult (1.60 m) and child under five (0.95 m) at one scale. From class 3 (over 1.5 m) on, among
 *  the scenarios in scaleKs, the typical house leads and the people stay small beside it. */
export function personGauge(o: GaugeOpts): SVGSVGElement {
  const deep = Math.max(o.k, ...(o.scaleKs ?? [])) >= 3;
  return gauge(o, deep ? TYPICAL_HOUSE : null, "person");
}
/** Building gauge: the clicked building at its height, people beside it for scale, water on its facade. */
export function buildingGauge(o: BuildingGaugeOpts): SVGSVGElement {
  return gauge(o, { heightM: Math.max(1, o.heightM), footprintM2: o.footprintM2 }, "building");
}

const stateOf = (el: Element): GaugeState | undefined => {
  const svg = el.matches?.("svg.gx-gauge") ? el : el.querySelector("svg.gx-gauge");
  return svg ? STATES.get(svg) : undefined;
};
function stop(st: GaugeState): void {
  for (const a of st.anims) a.cancel();
  st.anims = [];
  cancelAnimationFrame(st.raf);
}
/** first: the reveal (the water comes up a little slower and settles, a 3 px swell past the level and back);
 *  otherwise a storm switch, quick and straight. */
function moveWater(st: GaugeState, from: Band | null, to: Band | null, delay: number, first = false): void {
  const sc = st.scene, A = sc.levels(from), B = sc.levels(to);
  const dur = first ? TIMING.reveal : TIMING.rise;
  const opts: KeyframeAnimationOptions = { duration: dur, easing: first ? "linear" : EASE_CSS, delay, fill: "backwards" };
  const slide = (els: SVGElement[], d: number): void => {
    if (!d) return;
    const frames: Keyframe[] = first && d > 0
      ? [{ transform: `translateY(${d}px)`, easing: "cubic-bezier(.3,0,.25,1)" }, { transform: "translateY(-3px)", offset: 0.78, easing: "cubic-bezier(.4,0,.4,1)" }, { transform: "translateY(0px)" }]
      : [{ transform: `translateY(${d}px)` }, { transform: "translateY(0px)" }];
    for (const el of els) st.anims.push(el.animate(frames, opts));
  };
  slide(sc.maxEls, A.yMax - B.yMax);
  slide(sc.minEls, A.yMin - B.yMin);
  // landmark ticks change as the band top passes them
  for (const t of sc.ticks) {
    const was = sc.lit(from, t.m), now = sc.lit(to, t.m);
    if (was === now) continue;
    const p = (t.m - A.topM) / (B.topM - A.topM);
    const on = { fill: st.pal.line, fillOpacity: 1 }, off = { fill: st.pal.text3, fillOpacity: 0.45 };
    st.anims.push(t.el.animate([was ? on : off, now ? on : off], { duration: 140, delay: delay + timeAt(clamp(p, 0, 1)) * dur, fill: "backwards" }));
  }
}
function countUp(st: GaugeState, from: number, to: number, delay: number): void {
  const arr = st.arr;
  if (!arr) return;
  const t0 = performance.now() + delay;
  const step = (now: number): void => {
    const t = clamp((now - t0) / TIMING.count, 0, 1);
    arr.count.textContent = arr.fmt(from + (to - from) * easeOut(t));
    if (t < 1) st.raf = requestAnimationFrame(step);
  };
  arr.count.textContent = arr.fmt(from);
  st.raf = requestAnimationFrame(step);
}

/** Run the reveal once: water rises from the ground, landmarks light, zoom out to the icon array, count up. */
export function play(el: Element): void {
  const st = stateOf(el);
  if (!st) return;
  stop(st);
  const b = bandOf(st.o.classes, st.k);
  st.scene.place(b);
  if (st.arr) st.arr.count.textContent = st.arr.fmt(st.count);
  if (reduced()) return;
  moveWater(st, null, b, 0, true);
  if (st.arr && st.arrHost) {
    const [fx] = st.scene.focus;
    st.cam.style.transformOrigin = `${fx}px 0px`;
    st.anims.push(st.cam.animate([{ transform: `scale(${r2(st.zoom)})` }, { transform: "scale(1)" }], { duration: TIMING.zoom, delay: TIMING.zoomAt, easing: EASE_CSS, fill: "backwards" }));
    st.anims.push(st.arrHost.animate([{ opacity: 0 }, { opacity: 1 }], { duration: TIMING.zoom, delay: TIMING.zoomAt + 100, easing: EASE_CSS, fill: "backwards" }));
    countUp(st, 0, st.count, TIMING.countAt);
  }
}

/** Move the gauge to class k (from prevK, or from what it shows now) without rebuilding. Pass the new area count
 *  and text alternative when the scenario changes them. */
export function setState(el: Element, next: { k: number; prevK?: number; count?: number; of?: number; title?: string; desc?: string }): void {
  const st = stateOf(el);
  if (!st) return;
  stop(st);
  const from = bandOf(st.o.classes, next.prevK ?? st.k), to = bandOf(st.o.classes, next.k);
  st.k = next.k;
  st.scene.place(to);
  if (next.title !== undefined) st.title.textContent = next.title;
  if (next.desc !== undefined) st.desc.textContent = next.desc;
  const prevCount = st.count;
  if (st.arr && st.arrHost && next.count !== undefined) {
    st.count = next.count;
    const a = arrayParts({ kind: st.kind, count: next.count, of: next.of ?? st.o.array?.of, unit: st.o.array?.unit, width: st.width, lang: st.lang, pal: st.pal, words: st.words, approx: st.kind === "person" }, st.defs, st.id);
    st.arrHost.replaceChildren(a.g);
    st.arr = a;
  }
  if (reduced()) return;
  moveWater(st, from, to, 0);
  if (st.arr && prevCount !== st.count) countUp(st, prevCount, st.count, 200);
}

/** Optional exact sample on a class-based gauge. Stay in the same metre
 *  coordinate system as the original waves, even as deep water widens the scale. */
export function markDepth(svg: SVGSVGElement, metres: number, instant = false): void {
  const st = STATES.get(svg);
  if (!st) return;
  const sc = st.scene.sc;
  let marker = svg.querySelector<SVGPathElement>(".gx-sample");
  if (!marker) {
    marker = s("path", { class: "gx-sample", d: "M-15 0L-5 -5V-2H0V2H-5V5Z",
      fill: st.pal.line, stroke: st.pal.bg, "stroke-width": 1, "aria-hidden": "true" });
    st.scene.root.append(marker);
  }
  // The open-ended band can include values above the top of the drawing.
  const visible = Number.isFinite(metres) && metres > 0 && metres <= sc.am;
  marker.style.display = visible ? "" : "none";
  marker.style.transition = instant || reduced() ? "none" : "transform 300ms ease-out";
  marker.style.transform = `translate(${sc.right}px, ${sc.y(visible ? metres : 0)}px)`;
}

/** The gauge with its permanent caption and a replay button. */
export function gaugeFigure(svg: SVGSVGElement, o: { caption?: string; replayLabel?: string; lang?: Lang } = {}): HTMLElement {
  const w = WORDS[o.lang ?? "en"];
  const btn = h("button", { type: "button", class: "gx-replay", "aria-label": o.replayLabel ?? w.replay, title: o.replayLabel ?? w.replay });
  btn.append(s("svg", { viewBox: "0 0 16 16", width: 16, height: 16, "aria-hidden": "true" },
    s("path", { d: "M12.5 9.5A4.5 4.5 0 1 1 11 4.6", fill: "none", stroke: "currentColor", "stroke-width": 2 }),
    s("path", { d: "M8.5 2.5H12.5V6.5", fill: "none", stroke: "currentColor", "stroke-width": 2 })));
  btn.addEventListener("click", () => play(svg));
  return h("figure", { class: "gx-fig" }, svg, h("figcaption", { class: "gx-cap" }, h("span", {}, o.caption ?? w.caption), btn));
}

// ---- compact S1/S2/S3 scrubber (under the gauge) -------------------------------------------------------------------------
/** level: 1 to 3 rain streaks drawn instead of the code (it reads without words); the code stays for screen readers. */
export interface ScrubItem { id: string; code: string; colour: string; range: string; title?: string; level?: 1 | 2 | 3 }
export function scrubber(o: { items: ScrubItem[]; value: string; label: string; onChange(id: string): void }): HTMLElement {
  const root = h("div", { class: "gx-scrub", role: "radiogroup", "aria-label": o.label });
  const btns = o.items.map((it) => {
    const b = h("button", { type: "button", role: "radio", "aria-checked": String(it.id === o.value), tabindex: it.id === o.value ? 0 : -1, title: it.title },
      it.level ? cloud(it.level) : h("span", { class: "gx-scrub-id" }, it.code), it.level ? h("span", { class: "sr" }, `${it.code} ${it.title ?? ""}`) : null,
      it.colour ? h("span", { class: "gx-sw", "aria-hidden": "true", style: `background:${it.colour}` }) : null, h("span", { class: "gx-scrub-v" }, it.range));
    b.addEventListener("click", () => pick(it.id));
    return b;
  });
  const pick = (id: string, focus = false): void => {
    btns.forEach((b, i) => { const on = o.items[i].id === id; setA(b, { "aria-checked": String(on), tabindex: on ? 0 : -1 }); if (on && focus) b.focus(); });
    o.onChange(id);
  };
  roving(root, btns, (i) => pick(o.items[i].id, true));
  root.append(...btns);
  return root;
}
function roving(root: HTMLElement, btns: HTMLElement[], go: (i: number) => void): void {
  root.addEventListener("keydown", (e) => {
    const i = btns.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    go((i + d + btns.length) % btns.length);
  });
}

// ---- scenario buttons ------------------------------------------------------------------------------------------------------
export interface ScenarioItem { id: string; code: string; label: string; chance: string; rainMm?: number; level: 1 | 2 | 3; title?: string }
/** Rain intensity: one cloud with 1, 2 or 3 streaks. */
export function cloud(n: number): SVGSVGElement {
  const xs = n === 1 ? [19] : n === 2 ? [15, 23] : [12, 19, 26];
  return s("svg", { class: "gx-cloud", viewBox: "0 0 36 28", width: 36, height: 28, "aria-hidden": "true" },
    s("g", { fill: "currentColor" }, s("rect", { x: 7, y: 11, width: 24, height: 5 }), s("circle", { cx: 12, cy: 11, r: 5 }), s("circle", { cx: 19, cy: 8.5, r: 6.5 }), s("circle", { cx: 26, cy: 11, r: 5 })),
    s("path", { d: xs.map((x) => `M${x} 19l-3 7`).join(""), stroke: "currentColor", "stroke-width": 2, fill: "none" }));
}
/** Water level 1/3, 2/3, 3/3 in a small gauge. */
function level(n: number, pal: Palette): SVGSVGElement {
  const hh = [8, 16, 24][n - 1];
  return s("svg", { class: "gx-level", viewBox: "0 0 12 28", width: 12, height: 28, "aria-hidden": "true" },
    s("rect", { x: 1, y: 27 - hh, width: 10, height: hh, fill: pal.water }),
    s("rect", { x: 0.5, y: 0.5, width: 11, height: 27, fill: "none", stroke: "currentColor", "stroke-opacity": 0.6, "stroke-width": 1 }));
}
export function scenarioButtons(o: { items: ScenarioItem[]; value: string; ariaLabel: string; onChange(id: string): void; lang?: Lang; palette?: Partial<Palette> }): HTMLElement {
  const pal = { ...PALETTE, ...o.palette }, lang = o.lang ?? "en";
  const root = h("div", { class: "gx-scen", role: "radiogroup", "aria-label": o.ariaLabel });
  const btns = o.items.map((it) => {
    const b = h("button", { type: "button", role: "radio", class: "gx-scen-b", "aria-checked": String(it.id === o.value), tabindex: it.id === o.value ? 0 : -1, title: it.title },
      h("span", { class: "gx-scen-pic" }, cloud(it.level), level(it.level, pal)),
      h("span", { class: "gx-scen-code" }, it.code, it.rainMm !== undefined ? h("span", { class: "gx-scen-mm" }, ` · ${nf(lang, it.rainMm)} mm`) : null),
      h("span", { class: "gx-scen-label" }, it.label),
      h("span", { class: "gx-scen-ch" }, it.chance));
    b.addEventListener("click", () => pick(it.id));
    return b;
  });
  const pick = (id: string, focus = false): void => {
    btns.forEach((b, i) => { const on = o.items[i].id === id; setA(b, { "aria-checked": String(on), tabindex: on ? 0 : -1 }); if (on && focus) b.focus(); });
    o.onChange(id);
  };
  roving(root, btns, (i) => pick(o.items[i].id, true));
  root.append(...btns);
  return root;
}

// ---- depth legend --------------------------------------------------------------------------------------------------------
/** One cell per class, dry first: person for dry to 1.5 m, house for 1.5–3 m, two-storey block above 3 m. */
export function depthLegend(o: { classes: Band[]; labels: string[]; ariaLabel: string; width?: number; lang?: Lang; palette?: Partial<Palette>; pressed?: number | null; onToggle?(k: number, on: boolean): void }): HTMLElement {
  const pal = { ...PALETTE, ...o.palette }, lang = o.lang ?? "en", W = o.width ?? 328, n = o.classes.length + 1;
  const cw = Math.floor((W - 14 - (n - 1)) / n);
  const root = h("div", { class: "gx-leg", role: o.onToggle ? "group" : "list", "aria-label": o.ariaLabel, style: `grid-template-columns:repeat(${n},${cw}px)` });
  const deepBands = o.classes.slice(3).map((c) => c);
  const cells: HTMLElement[] = [];
  for (let k = 0; k < n; k++) {
    const b = bandOf(o.classes, k), range = rangeText(b, lang, o.classes[0]?.min ?? 0.1);
    const building = k <= 2 ? null : k === 3 ? { heightM: 3.2, footprintM2: 30 } : { heightM: 6, footprintM2: 49 };
    const f = frame(cw, { title: "" }, "gx gx-leg-pic");
    f.svg.setAttribute("aria-hidden", "true");
    f.title.remove(); f.desc.remove(); f.svg.removeAttribute("role"); f.svg.removeAttribute("aria-labelledby");
    const sc = scene({ width: cw, plotH: 52, band: b, scaleBands: k >= 4 ? deepBands : [b], building, axis: false, people: !building, child: false, landmarks: false, label: false, lang, pal, words: WORDS[lang], dryBelow: o.classes[0]?.min ?? 0.1 }, f.defs, f.id);
    f.svg.append(sc.root);
    setHeight(f.svg, cw, sc.height);
    const kids = [f.svg];
    const label = `${range} m · ${o.labels[k] ?? ""}`;
    const cell = o.onToggle
      ? h("button", { type: "button", class: "gx-leg-c", "aria-pressed": String(o.pressed === k), "aria-label": label, title: o.labels[k] }, ...kids)
      : h("div", { class: "gx-leg-c", role: "listitem", "aria-label": label, title: o.labels[k] }, ...kids);
    if (o.onToggle) cell.addEventListener("click", () => {
      const on = cell.getAttribute("aria-pressed") !== "true";
      cells.forEach((c) => c.setAttribute("aria-pressed", "false"));
      cell.setAttribute("aria-pressed", String(on));
      o.onToggle!(k, on);
    });
    cells.push(cell);
  }
  root.append(...cells);
  // the scale under the strip: class bounds at the cell borders, read left to right
  const sw = n * cw + (n - 1);
  const scaleSvg = s("svg", { class: "gx gx-leg-scale", width: sw + 14, height: 16, viewBox: `0 0 ${sw + 14} 16`, "aria-hidden": "true", "font-family": MONO, "font-size": FS });
  let tk = "";
  o.classes.forEach((c, i) => {
    const x = (i + 1) * (cw + 1) - 0.5;
    tk += `M${x} 0V4`;
    scaleSvg.append(s("text", { x, y: 14, "text-anchor": "middle", fill: pal.text2 }, fm(lang, c.min)));
  });
  scaleSvg.append(s("path", { d: tk, stroke: pal.edge, "stroke-width": 1 }), s("text", { x: sw + 14, y: 14, "text-anchor": "end", fill: pal.text3 }, "m"));
  return h("div", { class: "gx-leg-wrap" }, root, scaleSvg);
}

// ---- most affected neighbourhoods ----------------------------------------------------------------------------------------
export interface AreaItem { id: string; name: string; people: number }
/** Rows of name, person-glyph bar (shared unit, last glyph clip-filled) and the rounded count. */
export function topAreas(o: { items: AreaItem[]; ariaLabel: string; onPick?(id: string): void; width?: number; unit?: number; lang?: Lang; palette?: Partial<Palette>; words?: Partial<Words> }): HTMLElement {
  const pal = { ...PALETTE, ...o.palette }, lang = o.lang ?? "en", W = o.width ?? 328;
  const max = Math.max(0, ...o.items.map((i) => i.people));
  const k = o.unit ?? pickUnit(max, 20);
  const pitch = 11, barW = Math.min(W - 24, 20 * pitch);
  const list = h("ol", { class: "gx-top", "aria-label": o.ariaLabel });
  for (const it of o.items) {
    const f = frame(barW, { title: "" }, "gx gx-top-bar");
    f.svg.setAttribute("aria-hidden", "true");
    f.title.remove(); f.desc.remove(); f.svg.removeAttribute("role"); f.svg.removeAttribute("aria-labelledby");
    symbols(f.defs, f.id, pal);
    const v = it.people / k, n = Math.ceil(v - 1e-9);
    for (let i = 0; i < n; i++) {
      const fr = clamp(v - i, 0, 1), x = i * pitch - 2;
      if (fr >= 1) f.svg.append(use(f.id, "P", x, 0));
      else {
        f.svg.append(use(f.id, "p", x, 0));
        f.defs.append(s("clipPath", { id: `${f.id}-c${i}` }, s("rect", { x: x + 2, y: 0, width: Math.max(2, R(fr * 9)), height: 16 })));
        f.svg.append(use(f.id, "P", x, 0, { "clip-path": `url(#${f.id}-c${i})` }));
      }
    }
    setHeight(f.svg, barW, 16);
    const num = `≈ ${nf(lang, roundPeople(it.people))}`;
    const b = h(o.onPick ? "button" : "div", { class: "gx-top-b", type: o.onPick ? "button" : undefined },
      h("span", { class: "gx-top-n" }, it.name), h("span", { class: "gx-top-v" }, num), f.svg);
    if (o.onPick) b.addEventListener("click", () => o.onPick!(it.id));
    list.append(h("li", {}, b));
  }
  const words = { ...WORDS[lang], ...o.words };
  const lf = frame(14, { title: "" }, "gx");
  lf.svg.setAttribute("aria-hidden", "true");
  lf.title.remove(); lf.desc.remove(); lf.svg.removeAttribute("role"); lf.svg.removeAttribute("aria-labelledby");
  symbols(lf.defs, lf.id, pal);
  lf.svg.append(use(lf.id, "P", 0, 0));
  setHeight(lf.svg, 14, 16);
  const legend = h("p", { class: "gx-unit" }, "1 ", lf.svg, ` = ${nf(lang, k)}`, h("span", { class: "gx-sr" }, ` (1 ${words.icon} = ${nf(lang, k)})`));
  return h("div", { class: "gx-top-wrap" }, list, legend);
}

// ---- styles --------------------------------------------------------------------------------------------------------------
/** Component CSS; uses the app's tokens with fallbacks. Inject once or copy into style.css. */
export const GX_CSS = `
.gx { display: block; }
.gx-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
.gx-fig { margin: 0; }
.gx-cap { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 4px; font: 500 var(--fs-xs, 11px)/1.3 var(--mono, ${MONO}); letter-spacing: var(--track, .06em); text-transform: uppercase; color: var(--on-dark-3, ${PALETTE.text3}); }
.gx-replay { display: inline-grid; place-items: center; width: 44px; height: 44px; margin-right: -14px; padding: 0; background: transparent; color: var(--on-dark-2, ${PALETTE.text2}); border: 0; cursor: pointer; }
.gx-replay:hover { color: #fff; }
.gx-replay svg { display: block; }
.gx-sw { width: 10px; height: 10px; border: 1px solid var(--edge-dark, ${PALETTE.edge}); flex: none; }
.gx-scrub, .gx-scen, .gx-leg { display: grid; border: 1px solid var(--edge-dark, ${PALETTE.edge}); }
.gx-scrub { grid-template-columns: repeat(3, minmax(0, 1fr)); margin-top: 8px; }
.gx-scrub button, .gx-scen-b, .gx-leg-c, .gx-top-b { font: inherit; color: var(--white, #fff); background: transparent; border: 0; cursor: pointer; transition: background var(--dur, 140ms) var(--ease, cubic-bezier(.2,0,0,1)), color var(--dur, 140ms) var(--ease, cubic-bezier(.2,0,0,1)); }
.gx-scrub button { display: flex; align-items: center; gap: 6px; min-height: 44px; padding: 0 8px; border-left: 1px solid var(--rule-dark-2, rgba(255,255,255,.18)); font-family: var(--mono, monospace); font-size: var(--fs-xs, 11px); letter-spacing: var(--track, .06em); }
.gx-scrub button:first-child, .gx-scen-b:first-child, .gx-leg-c:first-child { border-left: 0; }
.gx-scrub .gx-cloud { flex: none; width: 24px; height: 19px; }
.gx-scrub-v { margin-left: auto; font-variant-numeric: tabular-nums; letter-spacing: .02em; white-space: nowrap; }
.gx-scrub button:hover:not([aria-checked="true"]), .gx-scen-b:hover:not([aria-checked="true"]), .gx-leg-c:hover:not([aria-pressed="true"]), .gx-top-b:hover { background: var(--navy-800, #142c4b); }
.gx-scrub button[aria-checked="true"], .gx-scen-b[aria-checked="true"], .gx-leg-c[aria-pressed="true"] { background: #fff; color: var(--navy-950, #071426); }
.gx-scrub button[aria-checked="true"] .gx-sw { border-color: rgba(7,20,38,.35); }
.gx-scen { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.gx-scen-b { display: grid; align-content: start; gap: 6px; min-height: 44px; padding: 10px 8px 12px; text-align: left; border-left: 1px solid var(--rule-dark-2, rgba(255,255,255,.18)); }
.gx-scen-pic { display: flex; align-items: flex-end; justify-content: space-between; }
.gx-scen-pic svg { display: block; }
.gx-scen-code { font: 600 var(--fs-xs, 11px)/1 var(--mono, monospace); letter-spacing: var(--track, .06em); }
.gx-scen-mm { font-weight: 400; opacity: .8; }
.gx-scen-label { font: 700 var(--fs-sm, 12px)/1.25 var(--sans, ${SANS}); }
.gx-scen-ch { font: 400 var(--fs-xs, 11px)/1.3 var(--mono, monospace); letter-spacing: .02em; opacity: .8; font-variant-numeric: tabular-nums; }
.gx-leg { justify-content: start; width: max-content; }
.gx-leg-scale { display: block; margin-top: 2px; overflow: visible; }
.gx-leg-c { display: grid; justify-items: center; min-height: 44px; padding: 0; border-left: 1px solid var(--rule-dark-2, rgba(255,255,255,.18)); }
div.gx-leg-c { cursor: default; }
.gx-leg-pic { display: block; }
.gx-leg-c[aria-pressed="true"] .gx-leg-pic { background: var(--navy-950, #071426); }
.gx-top { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--rule-dark, rgba(255,255,255,.10)); }
.gx-top li { border-bottom: 1px solid var(--rule-dark, rgba(255,255,255,.10)); }
.gx-top-b { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; align-items: baseline; width: 100%; min-height: 44px; padding: 8px 0 10px; text-align: left; }
div.gx-top-b { cursor: default; }
.gx-top-n { font: 600 var(--fs-md, 13px)/1.2 var(--sans, ${SANS}); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.gx-top-v { font: 500 var(--fs-sm, 12px)/1 var(--mono, monospace); font-variant-numeric: tabular-nums; color: var(--on-dark-2, ${PALETTE.text2}); }
.gx-top-bar { grid-column: 1 / -1; }
.gx-unit { display: flex; align-items: center; justify-content: flex-end; gap: 2px; margin: 6px 0 0; font: 400 var(--fs-xs, 11px)/1 var(--mono, monospace); color: var(--on-dark-3, ${PALETTE.text3}); }
@media (prefers-reduced-motion: reduce) { .gx-scrub button, .gx-scen-b, .gx-leg-c, .gx-top-b { transition: none; } }
`;

let styled = false;
/** Adds the component CSS once (style-src allows inline styles in vercel.json). */
export function ensureStyles(): void {
  if (styled || typeof document === "undefined") return;
  styled = true;
  const st = document.createElement("style");
  st.dataset.gx = "1";
  st.textContent = GX_CSS;
  document.head.append(st);
}
