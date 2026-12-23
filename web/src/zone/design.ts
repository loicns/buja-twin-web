/** Turns what the engineer drew into the grids of a run. Pure functions: the same result feeds the browser and SFINCS. */
import type { Design, Edit, EditKind, ZoneData, ZoneLink } from "./contract.ts";

type Point = [number, number];
interface Step {cell: number; s: number} // a crossed cell and its distance along the line, m
const ROUGH: Partial<Record<EditKind, number>> = {drain: 0.018, pond: 0.03, road: 0.016};
export const LIMITS: Record<EditKind, {size: [number, number]; width: [number, number]}> = {
  wall: {size: [0.2, 5], width: [0, 0]}, road: {size: [0.1, 5], width: [3, 40]}, drain: {size: [0.2, 5], width: [0.4, 40]},
  pond: {size: [0.2, 6], width: [0, 0]}, building: {size: [2, 60], width: [0, 0]}, culvert: {size: [0.3, 4], width: [0.3, 10]},
};

/** Identifies a set of edits by what changes the water, not by names. */
export function designId(edits: Edit[]): string {
  if (!edits.length) return "";
  let a = 2166136261, b = 5381;
  for (const ch of JSON.stringify(edits.map(e => [e.kind, e.points, e.width, e.size]))) {
    a = Math.imul(a ^ ch.charCodeAt(0), 16777619); b = Math.imul(b, 33) ^ ch.charCodeAt(0);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

export function buildDesign(data: ZoneData, edits: Edit[]): Design {
  const {zone} = data, {nx, ny, cellM: dx} = zone, n = nx * ny;
  const ground = data.ground.slice(), burn = data.burn.slice(), rough = data.rough.slice();
  const links: ZoneLink[] = zone.links.map(l => ({...l}));
  const notes: Design["notes"] = [];
  const bank = (i: number) => ground[i] + burn[i]; // natural ground beside a channel
  const col = (e: number) => (e - zone.west) / dx, row = (y: number) => (zone.north - y) / dx;
  const at = (p: Point): number => {
    const c = Math.floor(col(p[0])), r = Math.floor(row(p[1]));
    return c < 0 || r < 0 || c >= nx || r >= ny ? -1 : r * nx + c;
  };
  const inside = (i: number) => {
    const c = i % nx, r = (i - c) / nx;
    return data.mask[i] > 0 && c > 0 && r > 0 && c < nx - 1 && r < ny - 1; // the ring keeps the city's levels
  };

  /** Every cell a line passes through, in order. Neighbours always share a side, so water can follow the line and cannot slip across it. */
  function trace(points: Point[]): Step[] {
    const out: Step[] = [];
    let s = 0;
    for (let k = 1; k < points.length; k++) {
      const [x0, y0] = [col(points[k - 1][0]), row(points[k - 1][1])], [x1, y1] = [col(points[k][0]), row(points[k][1])];
      const cells = Math.hypot(x1 - x0, y1 - y0), length = cells * dx;
      const cuts = [0, 1];
      for (const [p, q] of [[x0, x1], [y0, y1]]) {
        if (p !== q) for (let g = Math.ceil(Math.min(p, q)); g <= Math.max(p, q); g++) cuts.push((g - p) / (q - p));
      }
      cuts.sort((a, b) => a - b);
      for (let j = 1; j < cuts.length; j++) {
        if (cuts[j] - cuts[j - 1] < 1e-9) continue;
        const f = (cuts[j] + cuts[j - 1]) / 2, c = Math.floor(x0 + f * (x1 - x0)), r = Math.floor(y0 + f * (y1 - y0));
        if (c < 0 || r < 0 || c >= nx || r >= ny) continue;
        const last = out[out.length - 1], cell = r * nx + c;
        if (last?.cell === cell) continue;
        if (last) { // through a corner: add the cell beside it so that the path stays joined by sides
          const lc = last.cell % nx, lr = (last.cell - lc) / nx;
          if (Math.abs(lc - c) === 1 && Math.abs(lr - r) === 1) out.push({cell: lr * nx + c, s: s + cuts[j - 1] * length});
        }
        out.push({cell, s: s + f * length});
      }
      s += length;
    }
    return out;
  }

  /** Cells whose centre lies within `half` metres of the line, each with the distance along the line. */
  function band(points: Point[], half: number): Map<number, number> {
    const found = new Map<number, {d: number; s: number}>();
    let s = 0;
    for (let k = 1; k < points.length; k++) {
      const [ax, ay] = points[k - 1], [bx, by] = points[k], len = Math.hypot(bx - ax, by - ay) || 1e-9;
      const c0 = Math.max(0, Math.floor(col(Math.min(ax, bx) - half))), c1 = Math.min(nx - 1, Math.ceil(col(Math.max(ax, bx) + half)));
      const r0 = Math.max(0, Math.floor(row(Math.max(ay, by) + half))), r1 = Math.min(ny - 1, Math.ceil(row(Math.min(ay, by) - half)));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const x = zone.west + (c + 0.5) * dx, y = zone.north - (r + 0.5) * dx;
        const f = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / len ** 2));
        const d = Math.hypot(x - ax - f * (bx - ax), y - ay - f * (by - ay));
        const i = r * nx + c, old = found.get(i);
        if (d <= half && (!old || d < old.d)) found.set(i, {d, s: s + f * len});
      }
      s += len;
    }
    return new Map([...found].map(([i, v]) => [i, v.s]));
  }

  function polygon(ring: Point[]): number[] {
    const out: number[] = [];
    const xs = ring.map(p => col(p[0])), ys = ring.map(p => row(p[1]));
    for (let r = Math.max(0, Math.floor(Math.min(...ys))); r <= Math.min(ny - 1, Math.floor(Math.max(...ys))); r++) {
      for (let c = Math.max(0, Math.floor(Math.min(...xs))); c <= Math.min(nx - 1, Math.floor(Math.max(...xs))); c++) {
        let odd = false;
        for (let k = 0, j = ring.length - 1; k < ring.length; j = k++) {
          if ((ys[k] > r + 0.5) !== (ys[j] > r + 0.5) && c + 0.5 < (xs[j] - xs[k]) * (r + 0.5 - ys[k]) / (ys[j] - ys[k]) + xs[k]) odd = !odd;
        }
        if (odd) out.push(r * nx + c);
      }
    }
    return out;
  }

  function raise(i: number, top: number) { ground[i] = Math.max(top, bank(i)); burn[i] = 0; }
  function dig(i: number, bottom: number) {
    if (bottom >= ground[i]) return;
    burn[i] = bank(i) - bottom; ground[i] = bottom;
  }

  for (const edit of edits) {
    const say = (level: "info" | "warning", fr: string, en: string) => notes.push({edit: edit.id, level, fr, en});
    const {kind, points, size, width} = edit;
    const line = kind === "wall" || kind === "road" || kind === "drain" ? trace(points) : [];
    let used: number[] = [];
    if (kind === "wall") {
      used = [...new Set(line.map(p => p.cell))].filter(inside);
      if (used.some(i => burn[i] > 0.3)) say("warning", "Ce mur coupe un caniveau ou une rivière et bloque son eau.", "This wall cuts a drain or a river and blocks its water.");
      for (const i of used) raise(i, bank(i) + size);
    } else if (kind === "road") {
      const cells = band(points, Math.max(width / 2, 0));
      for (const p of line) if (!cells.has(p.cell)) cells.set(p.cell, p.s);
      // The crest follows the ground along the axis, averaged over 40 m, so that it stays level across the road
      const axis = line.map(p => ({s: p.s, z: bank(p.cell)}));
      const crest = (s: number) => {
        const near = axis.filter(a => Math.abs(a.s - s) <= 20);
        return near.reduce((t, a) => t + a.z, 0) / Math.max(1, near.length) + size;
      };
      used = [...cells.keys()].filter(inside);
      if (used.some(i => burn[i] > 0.3)) say("warning", "Cette route coupe un caniveau ou une rivière. Ajoutez une buse.", "This road cuts a drain or a river. Add a culvert.");
      for (const i of used) { raise(i, crest(cells.get(i)!)); rough[i] = ROUGH.road!; }
    } else if (kind === "drain") {
      const across = Math.max(1, Math.round(width / dx));
      // On the grid the drain has the same section and carries the same flow when full as the drawn one
      const depth = width * size / (across * dx), radius = width * size / (width + 2 * size);
      const manning = ROUGH.drain! * across * dx * depth ** (5 / 3) / (width * size * radius ** (2 / 3));
      const path = line.filter(p => inside(p.cell));
      if (path.length > 1) {
        const ends = [path.slice(0, 3), path.slice(-3)].map(e => e.reduce((t, p) => t + bank(p.cell), 0) / e.length);
        const down = ends[0] >= ends[1] ? path : path.slice().reverse();
        const level = new Map<number, number>();
        let bed = Infinity, dug = 0;
        for (const p of down) { bed = Math.min(bed, bank(p.cell) - depth); level.set(p.cell, bed); dug = Math.max(dug, bank(p.cell) - bed); }
        const length = Math.abs(path[path.length - 1].s - path[0].s), fall = Math.abs(ends[0] - ends[1]);
        const wide = across > 1 ? band(points, across * dx / 2) : new Map<number, number>();
        for (const [i, s] of wide) if (inside(i) && !level.has(i)) {
          const near = path.reduce((best, p) => Math.abs(p.s - s) < Math.abs(best.s - s) ? p : best, path[0]);
          level.set(i, level.get(near.cell)!);
        }
        used = [...level.keys()];
        for (const [i, z] of level) { if (z < ground[i]) rough[i] = manning; dig(i, z); }
        if (length > 0 && fall / length < 0.001) say("warning", "Pente très faible (moins de 0,1 %) : l’eau s’écoule mal.", "Very low slope (under 0.1%): water drains poorly.");
        if (dug > depth + 1) say("warning", `Le caniveau traverse une bosse : il est creusé jusqu’à ${dug.toFixed(1).replace(".", ",")} m.`, `The drain crosses a rise: it is cut up to ${dug.toFixed(1)} m deep.`);
        const out = down[down.length - 1].cell;
        const lower = [out - 1, out + 1, out - nx, out + nx].some(j => j >= 0 && j < n && !level.has(j) && data.mask[j] && ground[j] <= bed + 0.05);
        if (!lower) say("warning", "Le bas du caniveau n’atteint ni rivière, ni terrain plus bas : il se remplit puis déborde.", "The low end reaches no river or lower ground: the drain fills, then overflows.");
        if (width < dx) say("info", "Plus étroit qu’une cellule de 5 m : calculé avec une section équivalente.", "Narrower than one 5 m cell: computed with an equivalent section.");
      }
    } else if (kind === "pond") {
      used = polygon(points).filter(inside);
      if (used.length) {
        const rim = used.reduce((z, i) => Math.min(z, bank(i)), Infinity), volume = used.length * dx * dx * size;
        for (const i of used) { dig(i, rim - size); rough[i] = ROUGH.pond!; }
        say("info", `Volume utile : environ ${Math.round(volume)} m³.`, `Storage: about ${Math.round(volume)} m³.`);
      }
    } else if (kind === "building") {
      used = polygon(points).filter(inside);
      if (!used.length) { const c = at([points.reduce((t, p) => t + p[0], 0) / points.length, points.reduce((t, p) => t + p[1], 0) / points.length]); if (c >= 0 && inside(c)) used = [c]; }
      // 20 m is far above any water. The 3D view shows the full height
      const top = used.reduce((z, i) => Math.max(z, bank(i)), -Infinity) + Math.min(size, 20);
      if (used.some(i => burn[i] > 0.3)) say("warning", "Ce bâtiment est posé sur un caniveau ou une rivière.", "This building stands on a drain or a river.");
      for (const i of used) raise(i, top);
    } else if (kind === "culvert" && points.length === 2) {
      const ends = points.map(at);
      if (ends.every(i => i >= 0 && inside(i)) && ends[0] !== ends[1]) {
        used = ends;
        const [a, b] = ground[ends[0]] >= ground[ends[1]] ? ends : [ends[1], ends[0]];
        links.push({a, b, coef: 0.6 * width * size * Math.sqrt(2 * 9.81)});
        say("info", "La buse va du point haut au point bas et est calculée pleine : son débit est un maximum.", "The culvert runs from the high end to the low end and is computed full: its flow is a maximum.");
      }
    }
    if (!used.length) say("warning", "Hors de la zone calculée : sans effet.", "Outside the computed zone: no effect.");
    else if (points.some(p => { const i = at(p); return i < 0 || !inside(i); })) say("info", "La partie hors de la zone est ignorée.", "The part outside the zone is ignored.");
  }
  return {ground, burn, rough, links, notes};
}
