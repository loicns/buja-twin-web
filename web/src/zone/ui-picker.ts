/** First screen: the zones on a still image of the city. Works without a network. */
import { h } from "../dom";
import { button, icon, t } from "../city/interface";
import { DX, H, NORTH, W, WEST } from "../city/sceneData";
import type { ZoneEntry } from "./contract";
import type { Project } from "./ui-project";

export interface PickerHost {
  base: string; zones: ZoneEntry[]; projects: Project[]; runner: boolean; failed?: string;
  open(zone: string, project?: string): void;
  example?: () => void;
  create(name: string, west: number, north: number, busy: (text: string) => void): Promise<void>;
}
const SPAN_X = W * DX, SPAN_Y = H * DX, SIDE = 2000;
const NS = "http://www.w3.org/2000/svg";

export function picker(host: PickerHost): HTMLElement {
  const {zones, projects} = host;
  const svg = document.createElementNS(NS, "svg");
  // The part of the city where zones make sense: the capital and its surroundings
  const view = {x: 9000, y: 3500, w: 15000, h: 12800};
  svg.setAttribute("viewBox", `${view.x} ${view.y} ${view.w} ${view.h}`);
  svg.setAttribute("role", "group");
  svg.setAttribute("aria-label", t("Zones sur la carte de Bujumbura", "Zones on the map of Bujumbura"));
  const make = (tag: string, attrs: Record<string, string | number>, parent: Element = svg) => {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    parent.append(el);
    return el;
  };
  make("image", {href: host.base + "/scene-base.webp", x: 0, y: 0, width: SPAN_X, height: SPAN_Y, preserveAspectRatio: "none"});
  make("rect", {x: 0, y: 0, width: SPAN_X, height: SPAN_Y, class: "veil"});
  const cards = new Map<string, HTMLElement>();
  zones.forEach((z, i) => {
    const g = make("g", {class: "zone", tabindex: 0, role: "button", "aria-label": t(z.name.fr, z.name.en)});
    const x = z.west - WEST, y = NORTH - z.north;
    make("rect", {x, y, width: z.sizeM, height: z.sizeM}, g);
    make("circle", {cx: x + 330, cy: y + 330, r: 250}, g);
    make("text", {x: x + 330, y: y + 450, "text-anchor": "middle"}, g).textContent = String(i + 1);
    g.addEventListener("click", () => { if (!placing) host.open(z.id); });
    g.addEventListener("keydown", e => { if ((e as KeyboardEvent).key === "Enter") host.open(z.id); });
    for (const [type, on] of [["pointerenter", true], ["pointerleave", false]] as const) g.addEventListener(type, () => cards.get(z.id)?.classList.toggle("on", on));
  });
  const bar = make("g", {class: "bar"});
  make("path", {d: `M${view.x + 500} ${view.y + view.h - 500}h2000m-2000 -90v180m2000 -180v180`}, bar);
  make("text", {x: view.x + 1500, y: view.y + view.h - 700, "text-anchor": "middle"}, bar).textContent = "2 km";
  const square = make("rect", {width: SIDE, height: SIDE, class: "square", visibility: "hidden"});

  const list = h("div", {class: "zone-list"}, ...zones.map((z, i) => {
    const mine = projects.filter(p => p.zone === z.id).length;
    const card = h("button", {type: "button", class: "zone-card"}, h("i", {}, String(i + 1)),
      h("span", {}, h("b", {}, t(z.name.fr, z.name.en)), h("small", {}, mine ? mine + " " + (mine > 1 ? t("projets", "projects") : t("projet", "project")) : t("Aucun projet", "No project yet"))), icon("right"));
    card.onclick = () => host.open(z.id);
    cards.set(z.id, card);
    return card;
  }));
  const known = projects.filter(p => zones.some(z => z.id === p.zone)).slice(0, 4);
  const recent = known.length ? h("div", {class: "recent"}, h("div", {class: "eyebrow"}, t("PROJETS RÉCENTS", "RECENT PROJECTS")), ...known.map(p => {
    const row = h("button", {type: "button"}, h("span", {}, p.name), h("small", {}, new Date(p.updated).toLocaleDateString(t("fr", "en"), {day: "numeric", month: "short"})));
    row.onclick = () => host.open(p.zone, p.id);
    return row;
  })) : null;

  // ---- New zone
  let placing = false, west = 762000, north = 9628000;
  const name = h("input", {type: "text", id: "zone-name", maxlength: 60, placeholder: t("Nom de la zone", "Name of the zone"), "aria-label": t("Nom de la zone", "Name of the zone")});
  const status = h("p", {role: "status", class: "zone-status"}), make2 = button("create-zone", t("Préparer la zone", "Prepare the zone"), "plus", true);
  const add = button("new-zone", t("Nouvelle zone de 2 km", "New 2 km zone"), "plus", true), form = h("form", {class: "zone-form", hidden: true},
    h("p", {}, t("Cliquez sur la carte pour placer le carré de 2 km. Les flèches le déplacent de 100 m.", "Click the map to place the 2 km square. Arrow keys move it by 100 m.")), name, status, make2);
  make2.type = "submit";
  if (!host.runner) { add.disabled = true; }
  const move = (x: number, y: number) => {
    west = Math.round(Math.min(Math.max(x, 0), SPAN_X - SIDE) / 100) * 100 + WEST;
    north = NORTH - Math.round(Math.min(Math.max(y, 0), SPAN_Y - SIDE) / 100) * 100;
    square.setAttribute("x", String(west - WEST)); square.setAttribute("y", String(NORTH - north));
    status.textContent = `${west} – ${west + SIDE} E, ${north - SIDE} – ${north} N`;
  };
  add.onclick = () => {
    placing = !!form.hidden; form.hidden = !placing;
    square.setAttribute("visibility", placing ? "visible" : "hidden");
    svg.classList.toggle("placing", placing);
    add.setAttribute("aria-pressed", String(placing));
    if (placing) { move(west - WEST, NORTH - north); name.focus(); }
  };
  svg.addEventListener("click", e => {
    if (!placing) return;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM()!.inverse());
    move(p.x - SIDE / 2, p.y - SIDE / 2);
  });
  form.onkeydown = e => {
    if (e.target === name || !e.key.startsWith("Arrow")) return;
    e.preventDefault();
    move(west - WEST + (e.key === "ArrowRight" ? 100 : e.key === "ArrowLeft" ? -100 : 0), NORTH - north + (e.key === "ArrowDown" ? 100 : e.key === "ArrowUp" ? -100 : 0));
  };
  form.onsubmit = e => {
    e.preventDefault();
    if (!name.value.trim()) { status.textContent = t("Donnez un nom à la zone.", "Give the zone a name."); name.focus(); return; }
    make2.disabled = true;
    status.textContent = t("Découpe de la zone dans les calculs de la ville…", "Cutting the zone from the city runs…");
    host.create(name.value.trim(), west, north, text => status.textContent = text)
      .catch((err: unknown) => { status.textContent = t("Zone impossible à préparer : ", "The zone could not be prepared: ") + (err instanceof Error ? err.message : String(err)); })
      .finally(() => { make2.disabled = false; });
  };

  const demo = host.example ? button("example", t("Ouvrir l’exemple guidé", "Open the guided example"), "tour", true) : null;
  if (demo) { demo.className = "primary"; demo.onclick = host.example!; }
  return h("section", {id: "picker"}, h("div", {class: "picker-map"}, svg as unknown as Node),
    h("div", {class: "picker-side"},
      h("h1", {}, t("Tester un aménagement dans un quartier", "Test a design in one neighbourhood")),
      h("p", {}, t("Ouvrez une zone de 2 km, dessinez, calculez l’eau et comparez avant et après.", "Open a 2 km zone, draw, compute the water and compare before and after.")),
      demo, host.failed ? h("p", {class: "warning"}, host.failed) : null, list, recent,
      h("div", {class: "zone-new"}, add, host.runner ? null : h("small", {}, t("Demande le calcul complet sur ce Mac, qui n’est pas lancé.", "Needs the full model on this Mac, which is not running.")), form)));
}
