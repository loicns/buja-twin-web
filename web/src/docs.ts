/** The method page (scenarios.html): French or English, following the app's language (localStorage "lang"), with a
 *  switch. Anchors from the app (#depth) land on the right language's section. */
import "@fontsource-variable/manrope/wght.css";
import "@fontsource-variable/geist-mono/wght.css";
import "./docs.css";

type Lang = "fr" | "en";
const qs = new URLSearchParams(location.search).get("lang");
let lang: Lang = qs === "en" || qs === "fr" ? qs : (() => { try { return localStorage.getItem("lang") === "en" ? "en" : "fr"; } catch { return "fr"; } })();
const btn = document.getElementById("doc-lang") as HTMLButtonElement;

function show(l: Lang, keepHash = true): void {
  lang = l;
  document.documentElement.lang = l;
  for (const m of document.querySelectorAll<HTMLElement>("main[data-lang]")) m.hidden = m.dataset.lang !== l;
  btn.textContent = l === "fr" ? "EN" : "FR";
  btn.setAttribute("aria-label", l === "fr" ? "Read in English" : "Lire en français");
  document.title = l === "fr" ? "Scénarios d'inondation · méthode — Buja Flood Twin" : "Flood scenarios · method — Buja Flood Twin";
  try { localStorage.setItem("lang", l); } catch { /* ignore */ }
  if (keepHash && location.hash) {
    const id = location.hash.slice(1), target = l === "en" && id === "depth" ? "depth-en" : l === "fr" && id === "depth-en" ? "depth" : id;
    document.getElementById(target)?.scrollIntoView();
  }
}
btn.addEventListener("click", () => show(lang === "fr" ? "en" : "fr", false));
show(lang);
