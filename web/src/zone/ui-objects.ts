/** Solid shapes of the designed objects. X east, Y up (metres above 770 m), Z south, as in the city view. */
import * as THREE from "three";
import { Earcut } from "three/src/extras/Earcut.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { N0, X0 } from "../city/sceneData";
import type { Edit } from "./contract";
import { densify, distance, signedArea, strip, type Point } from "./ui-geo";

/** natural: ground before the design. bed: bottom or top of the finished design, when it has been built. */
export interface Levels {natural(p: Point): number; bed?(p: Point): number}
export interface Shape {solid: THREE.BufferGeometry; dark?: THREE.BufferGeometry; edges: number[]; hole?: Point[]; top: number}

class Faces {
  at: number[] = [];
  quad(a: number[], b: number[], c: number[], d: number[]) { this.at.push(...a, ...b, ...c, ...a, ...c, ...d); }
  /** Flat polygon at one height, facing up. */
  plate(ring: Point[], y: number) {
    const flat = ring.flatMap(([e, n]) => [e - X0, N0 - n]), tri = Earcut.triangulate(flat);
    for (let i = 0; i < tri.length; i += 3) {
      const [a, b, c] = [tri[i], tri[i + 1], tri[i + 2]];
      const up = (flat[b * 2] - flat[a * 2]) * (flat[c * 2 + 1] - flat[a * 2 + 1]) - (flat[b * 2 + 1] - flat[a * 2 + 1]) * (flat[c * 2] - flat[a * 2]) < 0;
      for (const k of up ? [a, b, c] : [a, c, b]) this.at.push(flat[k * 2], y, flat[k * 2 + 1]);
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.at, 3));
    g.computeVertexNormals();
    return g;
  }
}
const v = ([e, n]: Point, y: number) => [e - X0, y, N0 - n];
const smooth = (values: number[], reach: number) => values.map((_, i) => {
  const near = values.slice(Math.max(0, i - reach), i + reach + 1);
  return near.reduce((a, b) => a + b, 0) / near.length;
});
function lines(out: number[], points: Point[], y: (i: number) => number, closed = false) {
  for (let i = 1; i < points.length; i++) out.push(...v(points[i - 1], y(i - 1)), ...v(points[i], y(i)));
  if (closed) out.push(...v(points[points.length - 1], y(points.length - 1)), ...v(points[0], y(0)));
}

export function shape(edit: Pick<Edit, "kind" | "points" | "width" | "size">, levels: Levels): Shape | null {
  const points = edit.points.filter((p, i, all) => !i || distance(p, all[i - 1]) > .05) as Point[];
  if (points.length < 2) return null;
  const f = new Faces(), dark = new Faces(), edges: number[] = [];
  const {natural} = levels, {size, width} = edit;
  let hole: Point[] | undefined, top = -Infinity;

  if (edit.kind === "wall") {
    const line = densify(points, 5), {left, right} = strip(line, .35);
    const y = line.map(p => natural(p) + size), low = line.map(p => natural(p) - 1);
    for (let i = 1; i < line.length; i++) {
      const j = i - 1;
      f.quad(v(left[j], low[j]), v(left[j], y[j]), v(left[i], y[i]), v(left[i], low[i]));
      f.quad(v(right[i], low[i]), v(right[i], y[i]), v(right[j], y[j]), v(right[j], low[j]));
      f.quad(v(left[j], y[j]), v(right[j], y[j]), v(right[i], y[i]), v(left[i], y[i]));
    }
    for (const [i, a, b] of [[0, right, left], [line.length - 1, left, right]] as [number, Point[], Point[]][])
      f.quad(v(a[i], low[i]), v(a[i], y[i]), v(b[i], y[i]), v(b[i], low[i]));
    lines(edges, line, i => y[i] + .35);
    top = Math.max(...y);
  } else if (edit.kind === "road") {
    const line = densify(points, 5), crest = smooth(line.map(p => natural(p)), 4).map(z => z + size), out = width / 2 + 1.5 * size;
    const {left, right} = strip(line, width / 2), foot = strip(line, out);
    const low = (p: Point) => natural(p) - .4;
    for (let i = 1; i < line.length; i++) {
      const j = i - 1;
      dark.quad(v(left[j], crest[j]), v(right[j], crest[j]), v(right[i], crest[i]), v(left[i], crest[i]));
      f.quad(v(foot.left[j], low(foot.left[j])), v(left[j], crest[j]), v(left[i], crest[i]), v(foot.left[i], low(foot.left[i])));
      f.quad(v(foot.right[i], low(foot.right[i])), v(right[i], crest[i]), v(right[j], crest[j]), v(foot.right[j], low(foot.right[j])));
    }
    for (const [i, a, b] of [[0, right, left], [line.length - 1, left, right]] as [number, Point[], Point[]][])
      f.quad(v(a[i], low(a[i]) - .6), v(a[i], crest[i]), v(b[i], crest[i]), v(b[i], low(b[i]) - .6));
    lines(edges, left, i => crest[i] + .06);
    lines(edges, right, i => crest[i] + .06);
    top = Math.max(...crest);
  } else if (edit.kind === "drain") {
    const line = densify(points, 5), {left, right} = strip(line, width / 2), rim = strip(line, width / 2 + .6);
    const bed = levels.bed ? smooth(line.map(p => Math.min(levels.bed!(p), natural(p) - .15)), 2) : line.map(p => natural(p) - size);
    const y = (p: Point) => natural(p) + .12;
    for (let i = 1; i < line.length; i++) {
      const j = i - 1;
      dark.quad(v(left[j], bed[j]), v(right[j], bed[j]), v(right[i], bed[i]), v(left[i], bed[i]));
      f.quad(v(left[j], y(left[j])), v(left[j], bed[j]), v(left[i], bed[i]), v(left[i], y(left[i])));
      f.quad(v(right[i], y(right[i])), v(right[i], bed[i]), v(right[j], bed[j]), v(right[j], y(right[j])));
      f.quad(v(rim.left[j], y(rim.left[j])), v(left[j], y(left[j])), v(left[i], y(left[i])), v(rim.left[i], y(rim.left[i])));
      f.quad(v(right[j], y(right[j])), v(rim.right[j], y(rim.right[j])), v(rim.right[i], y(rim.right[i])), v(right[i], y(right[i])));
    }
    for (const i of [0, line.length - 1]) f.quad(v(left[i], bed[i]), v(left[i], y(left[i])), v(right[i], y(right[i])), v(right[i], bed[i]));
    lines(edges, rim.left, i => y(rim.left[i]) + .04);
    lines(edges, rim.right, i => y(rim.right[i]) + .04);
    hole = [...left, ...right.slice().reverse()];
    top = Math.max(...line.map(natural));
  } else if (edit.kind === "pond" || edit.kind === "building") {
    if (points.length < 3) return null;
    // Counter-clockwise on the map, so that sides face outwards for a building and inwards for a pond
    const corners = signedArea(points) < 0 ? [...points].reverse() : points, ring = densify(corners, 5, true);
    if (edit.kind === "pond") {
      const rim = Math.min(...ring.map(natural)), floor = levels.bed ? Math.min(...corners.map(levels.bed), rim - .15) : rim - size;
      const y = (p: Point) => natural(p) + .12, outer = strip(ring, .8, true).right;
      dark.plate(corners, floor);
      for (let i = 1; i < ring.length; i++) {
        const [a, b] = [ring[i - 1], ring[i]];
        f.quad(v(b, y(b)), v(b, floor), v(a, floor), v(a, y(a)));
        f.quad(v(a, y(a)), v(outer[i - 1], y(outer[i - 1])), v(outer[i], y(outer[i])), v(b, y(b)));
      }
      lines(edges, outer, i => y(outer[i]) + .04);
      hole = corners;
      top = rim;
    } else {
      const roof = Math.max(...ring.map(natural)) + size;
      for (let i = 1; i < ring.length; i++) {
        const [a, b] = [ring[i - 1], ring[i]], [la, lb] = [natural(a) - 1, natural(b) - 1];
        f.quad(v(a, la), v(b, lb), v(b, roof), v(a, roof));
      }
      f.plate(corners, roof);
      lines(edges, corners, () => roof + .05, true);
      for (const p of corners) edges.push(...v(p, natural(p)), ...v(p, roof));
      top = roof;
    }
  } else {
    const [a, b] = points, d = distance(a, b), u: Point = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
    const half = width / 2 + .8;
    for (const [end, way] of [[a, -1], [b, 1]] as [Point, number][]) {
      const y = natural(end), high = y + .6, low = y - size - .4;
      const corner = (along: number, across: number): Point => [end[0] + way * u[0] * along - u[1] * across, end[1] + way * u[1] * along + u[0] * across];
      const box = [corner(0, -half), corner(0, half), corner(-.8, half), corner(-.8, -half)];
      const ring = signedArea(box) < 0 ? box.reverse() : box;
      ring.forEach((p, i) => { const q = ring[(i + 1) % 4]; f.quad(v(p, low), v(q, low), v(q, high), v(p, high)); });
      f.plate(ring, high);
      const w = width / 2, mouth = [corner(.05, -w), corner(.05, w)];
      dark.quad(v(mouth[0], y - size), v(mouth[0], y - .1), v(mouth[1], y - .1), v(mouth[1], y - size));
      dark.quad(v(mouth[1], y - size), v(mouth[1], y - .1), v(mouth[0], y - .1), v(mouth[0], y - size));
      top = Math.max(top, high);
      lines(edges, ring, () => high + .05, true);
    }
    edges.push(...v(a, natural(a) + .7), ...v(b, natural(b) + .7));
  }
  return {solid: f.geometry(), dark: dark.at.length ? dark.geometry() : undefined, edges, hole, top};
}

export function outline(positions: number[], material: LineMaterial): LineSegments2 {
  const line = new LineSegments2(new LineSegmentsGeometry().setPositions(positions), material);
  line.renderOrder = 6;
  return line;
}
