import type { ClassDef } from "../data";
import { h } from "../dom";
import { getLang, nf, t } from "../i18n";
import { depthLegend } from "./graphics";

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
  const summary = h("summary", { class: "dkey-sum", title: t("key_open") },
    h("span", { class: "dkey-label" }, t("key_water")), h("span", { class: "dkey-scale" }, strip, ticks), h("span", { class: "sr" }, t("key_open")));
  const legend = depthLegend({
    classes: classes.map((c) => ({ min: c.min, max: c.max, colour: c.colour })),
    labels: [t("depth_dry"), ...classes.map((_, i) => t(`depth_b${i + 1}`))],
    ariaLabel: t("gx_legend_aria"), width: 264, lang,
  });
  const words = h("ul", { class: "dkey-words" }, ...classes.map((c, i) => h("li", {},
    h("span", { class: "dkey-rng num" }, c.max === null ? t("range_over", { a: nf(c.min) }) : t("range_to", { a: nf(c.min, Number.isInteger(c.min) ? 0 : 1), b: nf(c.max, Number.isInteger(c.max) ? 0 : 1) })),
    h("span", {}, t(`depth_b${i + 1}`)))));
  const body = h("div", { class: "dkey-body" }, h("p", { class: "label" }, t("sec_depth")), legend, words, h("p", { class: "note" }, t("depth_note")),
    h("a", { class: "info-docs", href: "/scenarios.html#depth", target: "_blank", rel: "noopener" }, h("span", {}, t("info_docs"), " →")));
  const open = host.querySelector("details")?.open ?? false;
  const d = h("details", { class: "dkey" }, summary, body);
  d.open = open;
  host.replaceChildren(d);
}
