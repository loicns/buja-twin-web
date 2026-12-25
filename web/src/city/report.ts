/** A single frozen selection, supplied by the city viewer. All depths are metres. */
export interface Report {
  lang: "fr" | "en";
  run: string;
  precomputed?: boolean;
  time: string;
  notes: string[];
  places: {id: string; name: string; category: string; original: number | null; modified: number | null}[];
  history?: {minute: number; depth: number | null; u?: number; v?: number}[];
  selected: string;
  image?: string;
}

const copy = {
  en: {
    title: "Bujumbura · Flood simulation", warn: "Modelled scenario · Not an official warning",
    limit: "Modelled scenario, computed with SFINCS. Official warnings come from IGEBU and civil protection. Exposure refers to modelled water on land. At bridges it refers to approach roads. Method and limits: buja.servunt.com/docs/en",
    print: "Print / Save as PDF", blocked: "Allow a pop-up to print this report.",
    single: "Modelled depth", sample: "One precomputed scenario. Blank values indicate missing data.",
    section: "Water depth by site", history: "Selected depth over time",
    site: "Site", base: "Original", changed: "Modified", diff: "Change",
    source: "Changes are modified minus original. Blank values and dashes indicate unavailable data.",
    legend: "Depth bands", colours: ["Yellow", "Orange", "Red"],
    empty: "No site readings available.", comparison: "Sites crossing 0.50 m", entered: "up", left: "down",
  },
  fr: {
    title: "Bujumbura · Simulation d’inondation", warn: "Scénario modélisé · Sans valeur d’alerte officielle",
    limit: "Scénario modélisé, calculé avec SFINCS. Les alertes officielles viennent de l’IGEBU et de la protection civile. L’exposition concerne l’eau modélisée sur le sol et, pour les ponts, sur leurs voies d’accès. Méthode et limites : buja.servunt.com/docs",
    print: "Imprimer / Enregistrer en PDF", blocked: "Autorisez une fenêtre pour imprimer ce rapport.",
    single: "Hauteur modélisée", sample: "Scénario précalculé. Les cases vides signalent des données manquantes.",
    section: "Hauteur d’eau par site", history: "Évolution de la hauteur d’eau au point choisi",
    site: "Site", base: "Initial", changed: "Modifié", diff: "Écart",
    source: "Écart = modifié moins initial. Un tiret ou une case vide indique une donnée indisponible.",
    legend: "Hauteurs d’eau", colours: ["Jaune", "Orange", "Rouge"],
    empty: "Aucune mesure disponible.", comparison: "Sites franchissant 0,50 m", entered: "en hausse", left: "en baisse",
  },
} as const;

type Value = string | number | null | undefined;
const finite = (value: Value): value is number => typeof value === "number" && Number.isFinite(value);

function change(site: Report["places"][number]): {delta: number | null; crossing: string} {
  const {original, modified} = site;
  if (!finite(original) || !finite(modified)) return {delta: null, crossing: ""};
  const crossing = original < .5 && modified >= .5 ? "up" : original >= .5 && modified < .5 ? "down" : "same";
  return {delta: modified - original, crossing};
}

function csvCell(value: Value): string {
  if (typeof value === "number") return finite(value) ? String(value) : "";
  if (!value) return "";
  // Quote text and guard formulas after any leading whitespace, preserving signed numeric columns.
  const safe = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(value) || /^[\t\r\n]/.test(value)
    ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

/** One rectangular file with stable unit-bearing headers. A zero is distinct from a missing measurement. */
export function reportCsv(data: Report): string {
  const words = copy[data.lang];
  const rows = ["record,run,time,selected,status,id,name,category,original_m,modified_m,delta_m,crossing_0_50m,minute,depth_m,u_east_m_s,v_north_m_s,note"];
  const context = [data.run, data.time, data.selected, words.warn];
  const row = (kind: string, details: Value[], note = "") => {
    rows.push([kind, ...context, ...details, ...Array(11 - details.length).fill(""), note].map(csvCell).join(","));
  };
  row("snapshot", [], words.limit);
  for (const note of [data.precomputed?words.sample:words.source, ...data.notes]) row("note", [], note);
  for (const site of data.places) {
    const {delta, crossing} = change(site);
    row("site", [site.id, site.name, site.category, site.original, site.modified, delta, crossing]);
  }
  for (const p of data.history ?? []) {
    row("sample", [null, null, null, null, null, null, null, p.minute, p.depth, p.u, p.v]);
  }
  return rows.join("\r\n") + "\r\n";
}

export function downloadCsv(data: Report): void {
  const file = new Blob(["\uFEFF", reportCsv(data)], {type: "text/csv;charset=utf-8"});
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "bujumbura-" + (data.run.replace(/[^a-z0-9_-]/gi, "_").slice(0, 64) || "run") + ".csv";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

const css = `
@page{size:A4 portrait;margin:13mm}
*{box-sizing:border-box}
body{color:#132239;font:10pt/1.35 system-ui,sans-serif;margin:18px auto;max-width:184mm;overflow-wrap:anywhere}
h1{font-size:18pt;margin:4mm 0 1mm}
h2{font-size:11pt;margin:3mm 0 1mm}
header{font-size:10pt;font-weight:700;letter-spacing:.06em;text-transform:uppercase;border-block:2px solid;padding:2mm 0;color:#993218}
p{margin:1.5mm 0}
button{float:right;padding:8px 14px;border:1px solid;color:#0a3251;background:white;cursor:pointer}
aside,footer{font-size:8pt;color:#475569}
section{display:flex;align-items:center;gap:4mm;break-inside:avoid}
img,figure{max-width:100%;min-width:0;flex:1;margin:0}
img{max-height:47mm;object-fit:contain}
figcaption{font-size:9pt;font-weight:bold}
svg{width:100%;height:31mm;display:block}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums;font-size:8.5pt}
th,td{text-align:right;padding:.65mm 1mm;border-bottom:1px solid #d3dce4}
th{border-block:1px solid #64748b}
tr{break-inside:avoid}
th:first-child,td:first-child{text-align:left;width:49%}
footer{margin-top:3mm}
.watermark{display:none}
.key{display:flex;gap:4mm;align-items:center;font-size:8.5pt;margin:1.5mm 0}
.band:before{content:"";display:inline-block;border-left:2mm solid var(--tone);height:2mm;margin-right:1mm;print-color-adjust:exact}
.yellow{--tone:#f2cf43}.orange{--tone:#f28b32}.red{--tone:#c9362c}
@media print{button{display:none}body{margin:0}
.watermark{display:block;position:fixed;bottom:0;right:0;transform:translateY(9mm);font-size:8pt;text-transform:uppercase;font-weight:700}}
`;

/** Draw the actual sampled history. Missing observations interrupt the line. */
function historyChart(doc: Document, parent: HTMLElement, data: Report, format: (v: Value) => string): void {
  const samples = data.history ?? [];
  if (samples.length < 2) return;
  let first = Infinity, last = -Infinity, high = -Infinity;
  for (const point of samples) {
    if (!finite(point.minute)) continue;
    first = Math.min(first, point.minute);
    last = Math.max(last, point.minute);
    if (finite(point.depth)) high = Math.max(high, point.depth);
  }
  if (last <= first || !finite(high)) return;
  const figure = doc.createElement("figure");
  const cap = doc.createElement("figcaption");
  cap.textContent = copy[data.lang].history + " · " + format(high) + " m max";
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 320 94");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", cap.textContent);
  const path = doc.createElementNS(ns, "path");
  let move = true;
  const commands: string[] = [];
  for (const {minute, depth} of samples) {
    if (!finite(minute) || !finite(depth)) { move = true; continue; }
    const x = 2 + (minute - first) * 316 / (last - first);
    const y = 91 - depth * 88 / Math.max(high, 0.001);
    commands.push((move ? "M" : "L") + x.toFixed(2) + " " + y.toFixed(2));
    move = false;
  }
  path.setAttribute("d", commands.join(" "));
  path.setAttribute("fill", "none");
  path.setAttribute("stroke", "#116590");
  path.setAttribute("stroke-width", "2");
  svg.append(path);
  svg.style.borderBottom = "1px solid #a7b8c9";
  figure.append(cap, svg, first + " – " + last + " min");
  parent.append(figure);
}

/** Build the print document in the browser. No network requests or interpolated HTML. */
export function printReport(data: Report): void {
  const words = copy[data.lang];
  const popup = window.open("", "_blank");
  if (!popup) { window.alert(words.blocked); return; }
  popup.opener = null;
  const doc = popup.document;
  doc.documentElement.lang = data.lang;
  doc.title = words.title;
  const numbers = new Intl.NumberFormat(data.lang, {minimumFractionDigits: 2, maximumFractionDigits: 3});
  const format = (v: Value) => finite(v) ? numbers.format(v) : "—";
  function put<K extends keyof HTMLElementTagNameMap>(tag: K, text = "", parent: HTMLElement = doc.body) {
    const element = doc.createElement(tag);
    element.textContent = text;
    parent.append(element);
    return element;
  }
  put("style", css, doc.head);
  put("header", words.warn);
  put("div", words.warn).className = "watermark";
  put("button", words.print).onclick = () => popup?.print();
  put("h1", words.title);
  put("strong", [data.run, data.time, data.selected].filter(Boolean).join(" · "));
  put("p", words.limit);
  const preview = put("section");
  let loaded: Promise<void> = Promise.resolve();
  if (data.image && /^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+=*$/.test(data.image)) {
    const image = put("img", "", preview);
    image.alt = data.selected;
    image.src = data.image;
    loaded = image.decode().catch(() => image.remove());
  }
  historyChart(doc, preview, data, format);
  put("h2", words.section + " (m)");
  const changes = data.places.map(change);
  const bands = [{name:"yellow", min:.10}, {name:"orange", min:.50}, {name:"red", min:1.50}];
  const key = put("div", words.legend);
  key.className = "key";
  bands.forEach(({name, min}, i) => {
    put("span", words.colours[i] + " ≥ " + format(min) + " m", key).className = "band " + name;
  });
  if (changes.some(c => c.delta !== null)) {
    const count = (way: string) => changes.filter(c => c.crossing === way).length;
    put("p", [words.comparison, count("up") + " " + words.entered, count("down") + " " + words.left].join(" · "));
  }
  if (!data.places.length) put("p", words.empty);
  else {
    const table = put("table");
    const header = table.createTHead().insertRow();
    for (const label of data.precomputed?[words.site,words.single]:[words.site, words.base, words.changed, words.diff]) put("th", label, header).scope = "col";
    const body = table.createTBody();
    data.places.forEach((p, i) => {
      const delta = changes[i].delta;
      const row = body.insertRow();
      const difference = (delta !== null && delta > 0 ? "+" : "") + format(delta);
      put("td", p.name, row);
      for (const value of data.precomputed?[p.original]:[p.original, p.modified]) {
        const cell = put("td", format(value), row);
        if (finite(value)) bands.forEach(({name, min}, j) => {
          if (value >= min) {
            cell.className = "band " + name;
            cell.setAttribute("aria-label", cell.textContent + " m · " + words.colours[j]);
          }
        });
      }
      if(!data.precomputed)put("td", difference, row);
    });
  }
  put("aside", data.precomputed?words.sample:words.source);
  for (const note of data.notes) put("p", note);
  put("footer", "© OpenStreetMap contributors · Google Open Buildings · Microsoft Building Footprints · Modified Copernicus DEM GLO-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA. All rights reserved.");
  void loaded.then(() => { if (!popup.closed) { popup.focus(); popup.print(); } });
}
