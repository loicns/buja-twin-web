import type { ClassDef } from "../data";
import { h } from "../dom";
import { getLang, nf, t } from "../i18n";
import { depthLegend } from "./graphics";
import type { Lab } from "../lab";

/** The change map has different units and colours from the absolute-depth map. */
export function renderLabKey(host: HTMLElement, classes: Lab["diff_classes"]): void {
  const labels = ["lab_d_much_drier", "lab_d_drier", "lab_d_wetter", "lab_d_much_wetter"];
  const rows = h("ul", { class: "dkey-words" }, ...classes.map((c, i) => {
    const sw = h("span", { class: "sw", "aria-hidden": "true" });
    sw.style.background = c.colour;
    return h("li", {}, sw, h("span", {}, t(labels[i])));
  }));
  const strip = h("span", { class: "dkey-strip", "aria-hidden": "true" }, ...classes.map((c) => {
    const sw = h("span", { class: "dkey-sw" });
    sw.style.background = c.colour;
    return sw;
  }));
  const key = h("details", { class: "dkey" },
    h("summary", { class: "dkey-sum" }, h("span", { class: "dkey-label" }, t("lab_cmp_diff")), strip),
    h("div", { class: "dkey-body" }, rows, h("p", { class: "note" }, t("lab_d_note"))));
  key.open = host.querySelector("details")?.open ?? false;
  host.replaceChildren(key);
}

/**
 * The water depth key, on the map rather than in the panel: a small strip of the five depth colours with "Eau" / "Water"
 * and the class bounds under it. A tap opens what each colour means (a pictogram and a few words per class) and the
 * method page. A native <details>, so it opens and closes by keyboard and screen reader with no script.
 */
export function renderDepthKey(host: HTMLElement, classes: ClassDef[]): void {
  const lang = getLang();
  const bounds = classes.map((c) => c.min);
  const strip = h("span", { class: "dkey-strip", "aria-hidden": "true" },
    ...classes.map((c) => { const sw = h("span", { class: "dkey-sw" }); sw.style.background = c.colour; return sw; }));
  const ticks = h("span", { class: "dkey-ticks", "aria-hidden": "true" }, ...bounds.map((m, i) => {
    const e = h("span", {}, nf(m, Number.isInteger(m) ? 0 : 1) + (i === bounds.length - 1 ? " m" : ""));
    e.style.left = `${i * 34}px`;
    return e;
  }));
  const bands: ClassDef[] = [];
  for (const cls of classes) {
    const last = bands.at(-1);
    if (last?.colour === cls.colour && last.max === cls.min) last.max = cls.max;
    else bands.push({ ...cls });
  }
  const format = (m: number): string => nf(m, Number.isInteger(m) ? 0 : 1);
  const range = ({ min, max }: ClassDef): string => max === null ? `≥${format(min)}` : `${format(min)}–<${format(max)}`;
  const compact = bands.length === 3 ? h("span", { class: "dkey-bands" },
    ...bands.map((band, i) => {
      const shape = h("span", { class: `dkey-shape dkey-shape-${i}`, "aria-hidden": "true" });
      shape.style.backgroundColor = band.colour;
      return h("span", { class: "dkey-band" }, shape, `${range(band)} m`);
    })) : h("span", { class: "dkey-scale" }, strip, ticks);
  const summary = h("summary", { class: "dkey-sum", title: t("key_open") },
    h("span", { class: "dkey-label" }, t("key_water")), compact, h("span", { class: "sr" }, t("key_open")));
  const legend = depthLegend({
    classes: classes.map((c) => ({ min: c.min, max: c.max, colour: c.colour })),
    labels: [t("depth_dry"), ...classes.map((_, i) => t(`depth_b${i + 1}`))],
    ariaLabel: t("gx_legend_aria"), width: 264, lang,
  });
  const words = h("ul", { class: "dkey-words" }, ...classes.map((c, i) => h("li", {},
    h("span", { class: "dkey-rng num" }, `${range(c)} m`),
    h("span", {}, t(`depth_b${i + 1}`)))));
  const body = h("div", { class: "dkey-body" }, h("p", { class: "label" }, t("sec_depth")), legend, words, h("p", { class: "note" }, t("depth_note")),
    h("a", { class: "info-docs", href: "/scenarios.html#depth", target: "_blank", rel: "noopener" }, h("span", {}, t("info_docs"), " →")));
  const open = host.querySelector("details")?.open ?? false;
  const d = h("details", { class: "dkey" }, summary, body);
  d.open = open;
  host.replaceChildren(d);
}
