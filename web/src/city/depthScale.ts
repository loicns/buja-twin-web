import {h} from "../dom";
import {buildingGauge, markDepth, play, rangeText, setState, TYPICAL_HOUSE} from "../ui/graphics";
import {button, lang, num, t} from "./interface";
import {DEPTH_CLASSES, depthClass} from "./depthBands";
import "./depthScale.css";

const phrases = [
  t("Moins de 10 cm", "Below 10 cm"),
  t("Chevilles à genoux", "Ankle to knee"),
  t("Genoux aux épaules", "Knee to shoulders"),
  t("Jusqu’à la tête et au-delà", "Head height and above"),
  t("Au-dessus d’une porte", "Above a doorway"),
  t("Plus d’un étage", "Over one storey"),
];

/** Reuse the pilot's street-level scene. The two waves are range limits.
 *  The smaller moving pointer tracks the exact selected sample within that range. */
export function depthScale(forTour = false) {
  const plot = h("div", {class:"probe-depth-plot"});
  const swatch = h("i", {"aria-hidden":"true"});
  const range = h("strong");
  const phrase = h("span");
  const caption = h("figcaption", {}, h("div", {}, swatch, range), phrase);
  const replay = forTour ? null : button("replayDepth", t("Rejouer l’animation", "Replay the animation"), "reset");
  const element = h("figure", {class:"probe-depth-scale", hidden:true}, plot, caption);
  let svg: SVGSVGElement | undefined;
  let previous: number | null = null;
  let wasPeak = false;
  let pending = 0;
  if (replay) replay.onclick = () => { if (svg) play(svg); };

  function update(depth:number|null, peak = false) {
    const k = depthClass(depth);
    element.hidden = k === null;
    if (replay) replay.hidden = k === null || k === 0 || peak;
    if (k === null || depth === null) {
      cancelAnimationFrame(pending);
      previous = null;
      return;
    }
    const band = DEPTH_CLASSES[k-1] ?? null;
    const label = depth === 0 ? t("Sec", "Dry") :
      (band?.max === null ? "≥ " + num(band.min, 0) : rangeText(band,lang)) + " m";
    const description = depth === 0 ? t("Aucune eau modélisée", "No modeled water") : phrases[k];
    const title = t("Eau ici", "Water here") + " · " + label;
    const desc = t("Adulte de 1,60 m, enfant de 0,95 m et maison type. ", "1.60 m adult, 0.95 m child and reference house. ") + description;
    const fresh = !svg || previous === null || wasPeak !== peak;
    // Low bands share a 2.5 m street view. Widen only when a deeper range
    // requires it. Updates within a band leave the ongoing reveal intact.
    if (!svg || fresh || Math.max(2,k) !== Math.max(2,previous ?? 0)) {
      cancelAnimationFrame(pending);
      svg = buildingGauge({classes:DEPTH_CLASSES, k, scaleKs:[k], width:326, plotH:144,
        lang, title, desc, ...TYPICAL_HOUSE});
      plot.replaceChildren(svg);
      if (!peak && k > 0) {
        const current = svg;
        pending = requestAnimationFrame(() => {
          if (current.isConnected && !element.hidden && current === svg) play(current);
        });
      }
    } else if (k !== previous) {
      cancelAnimationFrame(pending);
      setState(svg, {k, title, desc});
    }
    markDepth(svg, depth, fresh || peak);
    swatch.style.backgroundColor = band?.colour ?? "#829cb1";
    range.textContent = label;
    phrase.textContent = description;
    previous = k;
    wasPeak = peak;
  }
  return {element, replay, update};
}
