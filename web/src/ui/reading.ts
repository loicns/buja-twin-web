import { contrast, pictogram, PALETTE, STATURE, waterAlpha, type Band } from "./graphics";

/**
 * The compact water reading for the area card (phones): two round badges, the adult and child, and the house, where
 * the water rises to the modelled band and a ring sweeps to how much of the adult (or of the house's eave) it reaches;
 * beside them the band in large type and what it reaches on an adult and on a young child. About 0.8 s, once.
 *
 * A storm change from the card's switch moves the same water and cross-fades the words; nothing replays. Reduced
 * motion shows the end state. Plain DOM, SVG and Web Animations.
 */

export interface ReadingText {
  /** "0,5–1,5 m", or the dry wording. */
  band: string;
  /** What the band reaches on an adult (or the dry note), and on a child under five ("" when dry). */
  adult: string; child: string;
}
export interface ReadingOpts { classes: Band[]; k: number; text: ReadingText; labels: { person: string; house: string } }
export interface Reading { el: HTMLElement; play(): void; update(k: number, text: ReadingText): void }

const NS = "http://www.w3.org/2000/svg";
const reduced = (): boolean => matchMedia("(prefers-reduced-motion: reduce)").matches;
const s = <K extends keyof SVGElementTagNameMap>(tag: K, a: Record<string, string | number> = {}, ...kids: (Node | null)[]): SVGElementTagNameMap[K] => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
  for (const c of kids) if (c) e.append(c);
  return e;
};
const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = cls;
  e.append(...kids);
  return e;
};
let seq = 0;
const T = { rise: 800, swap: 450, text: 300 };
const EASE_OUT = "cubic-bezier(.16,1,.3,1)";
const SIZE = 60; // badge size on the page (drawn on a 72 grid)

// ---- badges ---------------------------------------------------------------------------------------------------------
const B = 72, R = 30, RING = 34, G = 60; // badge size, circle radius, ring radius, ground line (px)
interface Badge { svg: SVGSVGElement; water: SVGGElement; arc: SVGCircleElement; band: SVGRectElement; below: SVGRectElement; edge: SVGPathElement; pxm: number; refM: number; level: number }

/** The water (band and below), its wavy top edge, and the ring that sweeps to how much of the reference it reaches. */
function badge(kind: "person" | "house", label: string): Badge {
  const id = `wr${++seq}`;
  const pxm = kind === "person" ? 25 : 11; // the adult fills the circle, head to feet; the house to its eave
  const refM = kind === "person" ? STATURE.adult : 2.6;
  const svg = s("svg", { viewBox: `0 0 ${B} ${B}`, width: SIZE, height: SIZE, class: `wr-badge wr-${kind}`, role: "img", "aria-label": label });
  const clip = s("clipPath", { id: `${id}-c` }, s("circle", { cx: 36, cy: 36, r: R }));
  svg.append(s("defs", {}, clip));
  const inner = s("g", { "clip-path": `url(#${id}-c)` });
  inner.append(s("rect", { x: 0, y: 0, width: B, height: B, fill: "#0c1f38" }));
  if (kind === "person") {
    for (const [cx, H, child] of [[30, STATURE.adult * pxm, false], [47, STATURE.child * pxm, true]] as const) {
      const f = pictogram(cx, G, H, child);
      inner.append(s("g", { fill: PALETTE.person }, ...f.d.split(/(?=M)/).filter(Boolean).map((d) => s("path", { d })), s("circle", { cx, cy: f.cy, r: f.r })));
    }
  } else {
    const y = (m: number): number => G - m * pxm;
    inner.append(
      s("path", { d: `M16 ${G}V${y(2.6)}L56 ${y(3.4)}V${G}Z`, fill: PALETTE.facade, stroke: "#fff", "stroke-width": 1.2, "stroke-opacity": 0.85 }),
      s("path", { d: `M13 ${y(2.6) - 1}L59 ${y(3.4) - 1}`, stroke: PALETTE.roof, "stroke-width": 2.5 }),
      s("rect", { x: 22, y: y(2.1), width: 10, height: 2.1 * pxm, fill: PALETTE.hole }),
      s("rect", { x: 38, y: y(2.0), width: 11, height: 1.0 * pxm, fill: PALETTE.hole }));
  }
  inner.append(s("rect", { x: 0, y: G, width: B, height: B - G, fill: "#22416a" })); // the ground
  const water = s("g", { class: "wr-water" });
  const below = s("rect", { x: 0, y: G, width: B, height: 0 }), band = s("rect", { x: 0, y: G, width: B, height: 0 });
  const edge = s("path", { d: "", fill: "none", stroke: "#fff", "stroke-width": 1.5 });
  water.append(band, below, edge);
  inner.append(water);
  svg.append(inner);
  svg.append(s("circle", { cx: 36, cy: 36, r: R, fill: "none", stroke: "rgba(255,255,255,.22)", "stroke-width": 1 }));
  // the ring: a track and the swept arc (starts at 12 o'clock, clockwise)
  svg.append(s("circle", { cx: 36, cy: 36, r: RING, fill: "none", stroke: "rgba(255,255,255,.12)", "stroke-width": 3 }));
  const C = 2 * Math.PI * RING;
  const arc = s("circle", { cx: 36, cy: 36, r: RING, fill: "none", stroke: "#a6c1e2", "stroke-width": 3, "stroke-linecap": "round", "stroke-dasharray": `0 ${C}`, transform: "rotate(-90 36 36)" });
  svg.append(arc);
  return { svg, water, arc, band, below, edge, pxm, refM, level: 0 };
}
const waveD = (y: number): string => {
  let d = `M0 ${y}`;
  for (let x = 0, up = true; x < B; x += 6, up = !up) d += `Q${x + 3} ${y + (up ? -1.6 : 1.6)} ${x + 6} ${y}`;
  return d;
};
/** Put the water of class k in a badge: band from min to max (lighter), deeper below min; the ring to how much of the
 *  reference (the adult, or the house's eave) the top of the band reaches. */
function fill(b: Badge, band: Band | null): { yTop: number; frac: number } {
  if (!band) {
    for (const r of [b.band, b.below]) r.setAttribute("height", "0");
    b.edge.setAttribute("opacity", "0");
    return { yTop: G, frac: 0 };
  }
  const top = band.max ?? band.min + 2, yTop = Math.max(-4, G - top * b.pxm), yMin = Math.min(G, G - band.min * b.pxm);
  const a = waterAlpha(band.colour);
  b.band.setAttribute("y", String(yTop)); b.band.setAttribute("height", String(B - yTop));
  b.band.setAttribute("fill", band.colour); b.band.setAttribute("fill-opacity", String(Math.min(0.62, a.band)));
  b.below.setAttribute("y", String(yMin)); b.below.setAttribute("height", String(B - yMin));
  b.below.setAttribute("fill", band.colour); b.below.setAttribute("fill-opacity", String(Math.min(0.5, a.below)));
  b.edge.setAttribute("d", waveD(yTop)); b.edge.setAttribute("opacity", yTop > 4 ? "1" : "0");
  b.arc.setAttribute("stroke", band.colour);
  return { yTop, frac: Math.min(1, top / b.refM) };
}
function setArc(b: Badge, frac: number): void {
  const C = 2 * Math.PI * RING;
  b.arc.setAttribute("stroke-dasharray", `${(frac * C).toFixed(1)} ${C}`);
  b.arc.setAttribute("opacity", frac > 0 ? "1" : "0");
}

export function waterReading(o: ReadingOpts): Reading {
  ensureStyles();
  const person = badge("person", o.labels.person), house = badge("house", o.labels.house);
  const big = h("p", "wr-band num"), adult = h("p", "wr-line"), child = h("p", "wr-line");
  const words = h("div", "wr-words", big, adult, child);
  const el = h("div", "wr", h("div", "wr-badges", person.svg, house.svg), words);
  let k = o.k;
  const band = (kk: number): Band | null => (kk > 0 ? o.classes[Math.min(kk, o.classes.length) - 1] : null);
  const setText = (t: ReadingText, kk: number): void => {
    big.textContent = t.band; adult.textContent = t.adult; child.textContent = t.child;
    child.hidden = !t.child;
    // the band in its own colour where it reads on the card (WCAG 4.5:1), otherwise white
    const c = band(kk)?.colour;
    big.style.color = c && contrast(c, "#071426") >= 4.5 ? c : "";
  };
  const place = (kk: number): void => { for (const b of [person, house]) { const f = fill(b, band(kk)); setArc(b, f.frac); b.level = f.yTop; } };
  setText(o.text, k);
  place(k);
  let anims: Animation[] = [];
  const stop = (): void => { anims.forEach((a) => a.cancel()); anims = []; };

  return {
    el,
    play() {
      stop();
      if (reduced()) return;
      const C = 2 * Math.PI * RING;
      for (const b of [person, house]) {
        anims.push(b.water.animate([{ transform: `translateY(${B - b.level + 4}px)` }, { transform: "translateY(0)" }], { duration: T.rise, easing: "cubic-bezier(.3,0,.25,1)", fill: "backwards" }));
        anims.push(b.arc.animate([{ strokeDasharray: `0 ${C}` }, { strokeDasharray: b.arc.getAttribute("stroke-dasharray")! }], { duration: T.rise, easing: EASE_OUT, fill: "backwards" }));
      }
      [big, adult, child].forEach((e, j) => anims.push(e.animate([{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }], { duration: T.text, delay: 250 + j * 50, easing: EASE_OUT, fill: "backwards" })));
    },
    update(next, text) {
      if (next === k && big.textContent === text.band) return;
      stop();
      const from = { p: person.level, h: house.level, pa: person.arc.getAttribute("stroke-dasharray")!, ha: house.arc.getAttribute("stroke-dasharray")! };
      k = next;
      place(k);
      setText(text, k);
      if (reduced()) return;
      for (const [b, y, arc] of [[person, from.p, from.pa], [house, from.h, from.ha]] as const) {
        anims.push(b.water.animate([{ transform: `translateY(${y - b.level}px)` }, { transform: "translateY(0)" }], { duration: T.swap, easing: EASE_OUT }));
        anims.push(b.arc.animate([{ strokeDasharray: arc }, { strokeDasharray: b.arc.getAttribute("stroke-dasharray")! }], { duration: T.swap, easing: EASE_OUT }));
      }
      [big, adult, child].forEach((e, j) => anims.push(e.animate([{ opacity: 0, transform: "translateY(4px)" }, { opacity: 1, transform: "none" }], { duration: 260, delay: j * 30, easing: EASE_OUT, fill: "backwards" })));
    },
  };
}

let styled = false;
function ensureStyles(): void {
  if (styled) return;
  styled = true;
  const css = `
.wr { display: flex; align-items: center; gap: 14px; margin-top: 8px; }
.wr-badges { flex: none; display: flex; gap: 6px; }
.wr-badge { display: block; }
.wr-words { min-width: 0; }
.wr-band { margin: 0; font-size: 1.5rem; font-weight: 700; line-height: 1.15; color: #fff; letter-spacing: -.01em; }
.wr-line { margin: 3px 0 0; font-size: var(--fs-md, 13px); line-height: 1.3; color: var(--on-dark-2, rgba(227,233,241,.82)); }
.wr-line[hidden] { display: none; }
`;
  document.head.append(Object.assign(document.createElement("style"), { textContent: css }));
}
