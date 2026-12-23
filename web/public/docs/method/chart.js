// Line and step charts for the method pages, as SVG text. The same function draws them when the pages are written
// (scripts/docs.py, through node) and again in the browser at the width of the screen, so they work without scripts.
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"})[c]);
export const number = (v, d = 0, lang = "en") => {
  const s = Math.abs(v).toFixed(d), [a, b] = s.split(".");
  const whole = a.replace(/\B(?=(\d{3})+$)/g, lang === "fr" ? "\u202f" : ",");
  return (v < 0 && +s ? "−" : "") + whole + (b ? (lang === "fr" ? "," : ".") + b : "");
};
export const COLOURS = ["#0084b4", "#c2571a", "#8a3f8f"];

const nice = (min, max, count) => {
  const raw = (max - min) / count, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(k => k * p).find(k => k >= raw * 0.999);
  const out = [];
  for (let v = Math.ceil(min / step - 1e-9) * step; v <= max + step * 1e-6; v += step) out.push(+v.toFixed(10));
  return out;
};
const places = ticks => Math.min(3, Math.max(0, ...ticks.map(t => (String(t).split(".")[1] ?? "").length)));

/** spec: {title, x:[label, min, max, ticks?], y:[label, min, max], h, s:[{n, c, x0, dx, v, w?, dash?, area?, step?}], ref:[{y|x, n}], mark:[{x, y, n}]} */
export function chart(spec, width, lang) {
  const w = Math.round(width), h = spec.h ?? 230, [xl, x0, x1, xt] = spec.x, [yl, y0, y1] = spec.y;
  const yt = nice(y0, y1, h < 160 ? 2 : 4), xs = xt ?? nice(x0, x1, w < 420 ? 4 : 7), dy = places(yt), dx = places(xs);
  const left = 14 + 7 * Math.max(...yt.map(t => number(t, dy, lang).length)), right = 14, top = 26, bottom = 40;
  const X = v => left + (v - x0) / (x1 - x0) * (w - left - right), Y = v => h - bottom - (v - y0) / (y1 - y0) * (h - top - bottom);
  const f = v => v.toFixed(1);
  let g = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${esc(spec.title)}">`;
  for (const t of yt) g += `<path class="grid" d="M${left} ${f(Y(t))}H${w - right}"/><text class="tick" x="${left - 6}" y="${f(Y(t) + 4)}" text-anchor="end">${number(t, dy, lang)}</text>`;
  for (const t of xs) g += `<path class="axis" d="M${f(X(t))} ${h - bottom}v4"/><text class="tick" x="${f(X(t))}" y="${h - bottom + 17}" text-anchor="middle">${number(t, dx, lang)}</text>`;
  g += `<path class="axis" d="M${left} ${h - bottom}H${w - right}"/><text class="name" x="4" y="12">${esc(yl)}</text><text class="name" x="${w - right}" y="${h - 5}" text-anchor="end">${esc(xl)}</text>`;
  for (const r of spec.ref ?? []) {
    if (r.y !== undefined) g += `<path class="ref" d="M${left} ${f(Y(r.y))}H${w - right}"/><text class="note" x="${w - right}" y="${f(Y(r.y) - 5)}" text-anchor="end">${esc(r.n)}</text>`;
    else g += `<path class="ref" d="M${f(X(r.x))} ${top}V${h - bottom}"/><text class="note" x="${f(X(r.x) + (r.left ? -5 : 5))}" y="${top + 9}"${r.left ? ' text-anchor="end"' : ""}>${esc(r.n)}</text>`;
  }
  for (const s of spec.s) {
    const pts = [...s.v].map((v, i) => [Math.max(x0, s.x0 + i * s.dx), v]).filter(([x, v]) => x <= x1 + 1e-9 && v != null);
    let d = "", last;
    for (const [x, v] of pts) { d += last === undefined ? `M${f(X(x))} ${f(Y(v))}` : s.step ? `H${f(X(x))}V${f(Y(v))}` : `L${f(X(x))} ${f(Y(v))}`; last = v; }
    if (s.area && pts.length) g += `<path fill="${s.c}" fill-opacity=".12" d="${d}V${f(Y(Math.max(y0, 0)))}H${f(X(pts[0][0]))}Z"/>`;
    g += `<path fill="none" stroke="${s.c}" stroke-width="${s.w ?? 2}" stroke-linejoin="round" stroke-linecap="round"${s.dash ? ' stroke-dasharray="2 5"' : ""} d="${d}"/>`;
  }
  for (const m of spec.mark ?? []) {
    const end = X(m.x) > w * 0.66;
    g += `<circle cx="${f(X(m.x))}" cy="${f(Y(m.y))}" r="4.5" fill="${m.c ?? "#182234"}" stroke="#fff" stroke-width="2"/><text class="mark" x="${f(X(m.x) + (end ? -9 : 9))}" y="${f(Y(m.y) + (m.below ? 16 : -7))}"${end ? ' text-anchor="end"' : ""}>${esc(m.n)}</text>`;
  }
  return g + `<g class="hover" visibility="hidden"><path class="cross" d="M0 ${top}V${h - bottom}"/></g></svg>`;
}

/** The screen position <-> data value of a chart, for the crosshair. */
export function scaleOf(spec, width, lang) {
  const [, x0, x1] = spec.x, yt = nice(spec.y[1], spec.y[2], (spec.h ?? 230) < 160 ? 2 : 4), dy = places(yt);
  const left = 14 + 7 * Math.max(...yt.map(t => number(t, dy, lang).length)), right = 14;
  return {toX: px => x0 + (px - left) / (width - left - right) * (x1 - x0), toPx: x => left + (x - x0) / (x1 - x0) * (width - left - right)};
}
