/** Development-only lab for the compact water reading (src/ui/reading.ts): five depth cases with the release's depth
 *  palette and the app's French copy, at the phone card's width. The buttons stand in for the card's storm switch.
 *  Not in the build: `npm run dev`, then /lab.html. */
import "./style.css";
import fr from "./i18n/fr.json";
import { waterReading, type ReadingText } from "./ui/reading";

const T = fr as Record<string, string>;
const t = (k: string): string => T[k] ?? k;
const classes = [
  { min: 0.1, max: 0.5, colour: "#d4e1f0" }, { min: 0.5, max: 1.5, colour: "#a6c1e2" }, { min: 1.5, max: 3, colour: "#6c95c9" },
  { min: 3, max: 5, colour: "#3866a6" }, { min: 5, max: null, colour: "#163d78" },
];
const fm = (v: number): string => v.toLocaleString("fr-FR");
const text = (k: number): ReadingText => {
  if (k === 0) return { band: t("ins_dry"), adult: t("wr_dry_line"), child: "" };
  const c = classes[k - 1];
  return { band: c.max === null ? `> ${fm(c.min)} m` : `${fm(c.min)}–${fm(c.max)} m`, adult: t(`depth_b${k}`), child: k === 1 ? t("child_b1") : k === 2 ? t("child_b2") : t("child_b3") };
};
const cases: [string, number[]][] = [["Dry", [0, 0, 0]], ["Ankle → knee", [1, 1, 2]], ["Knee → shoulders", [1, 2, 2]], ["Over a head", [2, 3, 3]], ["Ground floor under", [3, 4, 5]]];

const lab = document.getElementById("lab")!;
lab.style.cssText = "display:grid;align-content:start;gap:24px;padding:24px;background:#071426;min-height:100vh;font:13px var(--sans);color:#cbd5e1";
lab.innerHTML = `<header><h1 style="margin:0 0 6px;font-size:18px;color:#fff">Compact water reading (phones)</h1><p style="margin:0">Water rises in the badges, rings sweep, the band and its words beside them. The S1 / S2 / S3 buttons stand in for the card's storm switch.</p></header>`;
const grid = document.createElement("div");
grid.style.cssText = "display:flex;flex-wrap:wrap;gap:28px";
lab.append(grid);
for (const [name, ks] of cases) {
  const r = waterReading({ classes, k: ks[1], text: text(ks[1]), labels: { person: "", house: "" } });
  const box = document.createElement("figure");
  box.style.cssText = "margin:0;width:328px;display:grid;gap:10px";
  const bar = document.createElement("div");
  bar.style.cssText = "display:flex;gap:6px;align-items:center";
  bar.append(Object.assign(document.createElement("strong"), { textContent: name, style: "flex:1;color:#fff" }));
  ks.forEach((k, i) => {
    const b = Object.assign(document.createElement("button"), { textContent: `S${i + 1}`, type: "button" });
    b.style.cssText = "padding:4px 8px;background:#142c4b;color:#fff;border:1px solid rgba(255,255,255,.3);font:12px var(--mono);cursor:pointer";
    b.addEventListener("click", () => r.update(k, text(k)));
    bar.append(b);
  });
  const replay = Object.assign(document.createElement("button"), { textContent: "↻", type: "button" });
  replay.style.cssText = "padding:4px 8px;background:none;color:#fff;border:1px solid rgba(255,255,255,.3);cursor:pointer";
  replay.addEventListener("click", () => r.play());
  bar.append(replay);
  box.append(bar, r.el);
  grid.append(box);
  requestAnimationFrame(() => r.play());
}
