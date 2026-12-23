/** Mouse and keyboard on the 3D view: placing points, moving them, selecting, reading a depth. */
import type { Edit, EditKind, Zone } from "./contract";
import { num, t } from "../city/interface";
import { area, centre, distance, lineLength, nearest, rightAngle, within, type Point } from "./ui-geo";
import { blocking, faults, FAULTS, isRing, KINDS, newId } from "./ui-model";
import type { Hit, ZoneScene } from "./ui-scene";

export interface DrawHost {
  scene: ZoneScene; zone: Zone; label: HTMLElement;
  edits(): Edit[];
  selected(): string | null;
  sizes(kind: EditKind): {width: number; size: number};
  name(kind: EditKind): string;
  commit(edits: Edit[], select: string | null, tag?: string): void;
  select(id: string | null): void;
  probe(hit: Hit): void;
  tool(kind: EditKind | null, points: number): void;    // called when the tool or the number of points changes
  say(message: string): void;
}
export interface Drawing {
  readonly tool: EditKind | null;
  start(kind: EditKind | null): void;
  finish(): void; cancel(): boolean; back(): boolean; place(): void;
  refresh(): void;                                       // redraw handles after the selection or the design changed
  dispose(): void;
}
interface Drag {id: string; index: number; from: Point; edits: Edit[]; moved: boolean; now: Edit}

export function drawing(host: DrawHost): Drawing {
  const {scene, zone, label} = host, {canvas} = scene, stop = new AbortController(), on = {signal: stop.signal};
  let tool: EditKind | null = null, points: Point[] = [], cursor: Point | null = null, snapped = false;
  let down: {x: number; y: number; id: number} | null = null, drag: Drag | null = null, last: PointerEvent | null = null, shift = false;
  const fault = (list: ReturnType<typeof blocking>) => t(FAULTS[list[0]].fr, FAULTS[list[0]].en);

  const measure = (kind: EditKind, p: Point[]) => {
    if (isRing(kind)) return p.length > 2 ? num(area(p), 0) + " m²" : num(lineLength(p), 1) + " m";
    const total = lineLength(p), side = p.length > 1 ? distance(p[p.length - 2], p[p.length - 1]) : 0;
    return num(total, 1) + " m" + (p.length > 2 ? " · " + t("côté ", "side ") + num(side, 1) + " m" : "");
  };
  function tip(text: string, bad = false) {
    label.hidden = !text || !last;
    if (label.hidden) return;
    label.textContent = text;
    label.classList.toggle("bad", bad);
    const box = canvas.getBoundingClientRect();
    label.style.transform = `translate(${Math.min(box.width - 190, last!.clientX - box.left + 18)}px,${Math.max(8, last!.clientY - box.top - 34)}px)`;
  }
  /** Snap to existing points first, then to right angles while Shift is held. */
  function settle(raw: Point, chain: Point[], skip?: string): Point {
    const known = host.edits().filter(e => e.id !== skip).flatMap(e => e.points as Point[]);
    if (tool && isRing(tool) && chain.length > 2) known.push(chain[0]);
    const hit = nearest(raw, known, 11 * scene.metresPerPixel());
    snapped = !!hit;
    if (hit) return [hit[0], hit[1]];
    const from = chain[chain.length - 1];
    if (shift && from) return rightAngle(chain[chain.length - 2], from, raw);
    return [Math.round(raw[0] * 10) / 10, Math.round(raw[1] * 10) / 10];
  }
  function preview() {
    if (tool) {
      const next = cursor ? [...points, cursor] : points, edit = {kind: tool, points: next, ...host.sizes(tool)};
      const wrong = next.length >= KINDS[tool].points ? blocking(faults(edit, zone)) : [];
      const outside = !!cursor && !within(zone, cursor);
      scene.ghost({edit, bad: outside || wrong.length > 0, handles: next, active: cursor ? next.length - 1 : -1});
      if (!cursor) return tip("");
      tip(outside ? t("Hors de la zone", "Outside the zone") : wrong.includes("crossed") ? t(FAULTS.crossed.fr, FAULTS.crossed.en) :
        (points.length ? measure(tool, next) : t(KINDS[tool].hintFr, KINDS[tool].hintEn)) + (snapped ? " · " + t("accroché", "snapped") : ""), outside || wrong.length > 0);
      return;
    }
    const edit = drag?.now ?? host.edits().find(e => e.id === host.selected());
    if (!edit) { scene.ghost(null); tip(""); return; }
    const handles = [...edit.points as Point[], centre(edit.points)];
    if (drag) {
      const wrong = blocking(faults(edit, zone));
      scene.ghost({edit, handles, active: drag.index, bad: wrong.length > 0});
      tip(wrong.length ? fault(wrong) : measure(edit.kind, edit.points), wrong.length > 0);
    } else {
      scene.ghost({edit: {...edit, points: []}, handles, active: handles.length - 1});
      tip("");
    }
  }
  function start(kind: EditKind | null) {
    tool = kind; points = []; cursor = null; drag = null;
    canvas.style.cursor = kind ? "crosshair" : "grab";
    if (kind) host.select(null);
    host.tool(tool, 0);
    preview();
  }
  function finish() {
    if (!tool) return;
    const kind = tool, edit: Edit = {id: newId(), kind, name: host.name(kind), points: points.map(p => [p[0], p[1]] as Point), ...host.sizes(kind)};
    const wrong = blocking(faults(edit, zone));
    if (wrong.length) { host.say(fault(wrong)); return; }
    start(null);
    host.commit([...host.edits(), edit], edit.id);
  }
  function put(p: Point) {
    if (!tool) return;
    const before = points[points.length - 1];
    if (before && distance(before, p) < 4 * scene.metresPerPixel()) return; // second half of a double click
    if (isRing(tool) && points.length > 2 && distance(points[0], p) < .01) { finish(); return; }
    if (!within(zone, p)) { host.say(t("Ce point est hors de la zone.", "This point is outside the zone.")); return; }
    points.push(p);
    host.tool(tool, points.length);
    if (tool === "culvert" && points.length === 2) finish(); else preview();
  }
  function grip(e: PointerEvent): number {
    const edit = tool ? undefined : host.edits().find(x => x.id === host.selected());
    if (!edit) return -1;
    const box = canvas.getBoundingClientRect(), all = [...edit.points as Point[], centre(edit.points)];
    let best = -1, limit = 13;
    all.forEach((p, i) => {
      const s = scene.screen(p, .5), d = Math.hypot(s.x - e.clientX + box.left, s.y - e.clientY + box.top);
      if (s.seen && d < limit) { limit = d; best = i; }
    });
    return best;
  }

  // The parent sees the press before the camera controls do: a grip takes the drag, everything else moves the camera.
  canvas.parentElement!.addEventListener("pointerdown", e => {
    if (e.target !== canvas) return;
    last = e; shift = e.shiftKey;
    if (e.button || !e.isPrimary) { down = null; return; }
    down = {x: e.clientX, y: e.clientY, id: e.pointerId};
    const index = grip(e), edit = host.edits().find(x => x.id === host.selected());
    if (index < 0 || !edit) return;
    const from = scene.ground(e);
    if (!from) return;
    drag = {id: edit.id, index, from, edits: host.edits(), moved: false, now: edit};
    scene.orbiting(false);
    canvas.setPointerCapture(e.pointerId);
    canvas.focus();
    e.stopPropagation();
  }, {...on, capture: true});
  let queued = false;
  function follow() {
    queued = false;
    if (stop.signal.aborted || !last) return;
    if (drag) {
      if (!drag.moved && down && Math.hypot(last.clientX - down.x, last.clientY - down.y) < 3) return;
      const raw = scene.ground(last), base = drag.edits.find(x => x.id === drag!.id);
      if (!raw || !base) return;
      drag.moved = true;
      const p = base.points as Point[], index = drag.index;
      if (index === p.length) {
        const dx = raw[0] - drag.from[0], dy = raw[1] - drag.from[1];
        drag.now = {...base, points: p.map(q => [Math.round((q[0] + dx) * 10) / 10, Math.round((q[1] + dy) * 10) / 10] as Point)};
      } else {
        const chain = index > 0 ? p.slice(Math.max(0, index - 2), index) : [p[2], p[1]].filter(Boolean), moved = settle(raw, chain, base.id);
        drag.now = {...base, points: p.map((q, i) => i === index ? moved : q)};
      }
      preview();
    } else if (tool) {
      if (last.buttons) return;
      const raw = scene.ground(last);
      cursor = raw && settle(raw, points);
      preview();
    } else canvas.style.cursor = last.buttons ? "grabbing" : grip(last) >= 0 ? "move" : "grab";
  }
  canvas.addEventListener("pointermove", e => {
    last = e; shift = e.shiftKey;
    if (!queued) { queued = true; requestAnimationFrame(follow); }
  }, on);
  function release(e: PointerEvent, cancelled = false) {
    last = e; shift = e.shiftKey;
    if (drag) {
      follow();
      const done = drag;
      drag = null; down = null;
      scene.orbiting(true);
      const wrong = blocking(faults(done.now, zone));
      if (done.moved && !cancelled && !wrong.length) host.commit(host.edits().map(x => x.id === done.id ? done.now : x), done.id);
      else if (done.moved && wrong.length) host.say(fault(wrong));
      preview();
      return;
    }
    const click = down && !cancelled && down.id === e.pointerId && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5;
    down = null;
    if (!click) return;
    if (tool) {
      const raw = scene.ground(e);
      if (raw) put(settle(raw, points));
      return;
    }
    const id = scene.object(e, host.edits());
    if (id) { host.select(id); return; }
    const hit = scene.pick(e);
    if (host.selected()) host.select(null);
    if (hit && hit.cell >= 0) host.probe(hit);
  }
  canvas.addEventListener("pointerup", e => release(e), on);
  canvas.addEventListener("pointercancel", e => release(e, true), on);
  canvas.addEventListener("pointerleave", () => { if (tool && !drag) { cursor = null; preview(); } }, on);
  canvas.addEventListener("dblclick", () => { if (tool && points.length >= KINDS[tool].points) finish(); }, on);
  for (const type of ["keydown", "keyup"] as const) document.addEventListener(type, e => {
    if (e.key !== "Shift" || shift === (type === "keydown")) return;
    shift = type === "keydown";
    if (tool && last && cursor) follow();
  }, on);
  canvas.style.cursor = "grab";

  return {
    get tool() { return tool; },
    start, finish, refresh: preview,
    cancel() {
      if (drag) { drag = null; down = null; scene.orbiting(true); preview(); return true; }
      if (!tool) return false;
      start(null);
      return true;
    },
    back() {
      if (!tool) return false;
      points.pop();
      host.tool(tool, points.length);
      preview();
      return true;
    },
    /** Keyboard only: a point under the middle of the view. */
    place() {
      const box = canvas.getBoundingClientRect(), p = scene.ground({clientX: box.left + box.width / 2, clientY: box.top + box.height / 2});
      if (p) put(settle(p, points));
    },
    dispose() { stop.abort(); scene.ghost(null); label.hidden = true; },
  };
}
