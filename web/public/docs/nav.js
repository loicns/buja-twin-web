// Navigation of the documentation. Without this file every page, link and menu still works; it adds search, the marker
// of the part being read, and the forwarding of links to the former single page.
import {passage, rank} from "./search.js";

const lang = document.documentElement.lang, t = (fr, en) => lang === "fr" ? fr : en;
const $ = q => document.querySelector(q), make = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); el.append(...kids); return el; };

// links to parts of the former single page (/docs/#studio)
const moved = {see: "map/", use: "map/#use", model: "model/", measures: "planning/", studio: "planning/#studio", limits: "limits/", partners: "partners/", data: "data/"};
if ($("body.landing") && moved[location.hash.slice(1)]) location.replace(location.pathname + moved[location.hash.slice(1)]);

// ---- the tree --------------------------------------------------------------------------------------------------------
const tree = $("#tree"), links = new Map([...tree.querySelectorAll('a[href^="#"]')].map(a => [a.hash.slice(1), a]));
tree.addEventListener("click", e => { if (e.target.closest("a") && tree.matches(":popover-open")) tree.hidePopover(); });
const parts = [...links.keys()].map(id => document.getElementById(id)).filter(Boolean);
if (parts.length) {
  let queued = false;
  const mark = () => {
    queued = false;
    const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
    const now = end ? parts.at(-1) : parts.findLast(p => p.getBoundingClientRect().top < innerHeight * 0.3);
    for (const [id, a] of links) if (id === now?.id) a.setAttribute("aria-current", "location"); else a.removeAttribute("aria-current");
  };
  addEventListener("scroll", () => { if (!queued) { queued = true; requestAnimationFrame(mark); } }, {passive: true});
  mark();
}
const here = tree.querySelector('[aria-current="page"]'); // on a short screen, bring the current page into the tree's own view
if (here && here.offsetTop > tree.clientHeight - 80) tree.scrollTop = here.offsetTop - 80;

// ---- search ----------------------------------------------------------------------------------------------------------
const open = $(".find");
let index, box, input, list, status, at = -1;
const load = () => index ??= fetch(`/docs/search-${lang}.json`).then(r => { if (!r.ok) throw new Error("search index"); return r.json(); }).catch(e => { index = undefined; throw e; });
const choose = i => {
  const all = [...list.children];
  at = all.length ? (i + all.length) % all.length : -1;
  all.forEach((el, j) => el.setAttribute("aria-selected", j === at));
  if (at < 0) input.removeAttribute("aria-activedescendant");
  else { input.setAttribute("aria-activedescendant", all[at].id); all[at].scrollIntoView({block: "nearest"}); }
};
async function look() {
  const q = input.value.trim();
  let rows;
  try { rows = await load(); } catch { status.textContent = t("La recherche n’a pas pu charger. Le plan donne accès à toutes les pages.", "Search could not load. The contents list reaches every page."); return; }
  if (q !== input.value.trim()) return;
  const found = rank(rows, q);
  list.replaceChildren(...found.map((row, i) => make("li", {id: `hit-${i}`, role: "option"},
    make("a", {href: row.u, tabIndex: -1},
      make("b", {textContent: row.h || row.p}), row.h ? make("small", {textContent: row.p}) : "",
      make("span", {}, ...passage(row, q).map(([s, hit]) => hit ? make("mark", {textContent: s}) : s))))));
  input.setAttribute("aria-expanded", String(found.length > 0));
  status.textContent = !q ? t("Essayez « Manning », « Rusizi » ou « figure 6 ».", "Try “Manning”, “Rusizi” or “figure 6”.")
    : found.length ? "" : t(`Rien pour « ${q} ». Essayez un mot plus court, ou un seul mot.`, `Nothing for “${q}”. Try a shorter word, or a single word.`);
  choose(found.length ? 0 : -1);
}
function build() {
  input = make("input", {type: "search", autocomplete: "off", spellcheck: false, placeholder: t("Un mot, une équation, une figure", "A word, an equation, a figure")});
  for (const [k, v] of Object.entries({role: "combobox", "aria-expanded": "false", "aria-controls": "hits", "aria-autocomplete": "list", "aria-label": t("Rechercher dans la documentation", "Search the documentation")})) input.setAttribute(k, v);
  list = make("ul", {id: "hits"});
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", t("Résultats", "Results"));
  status = make("p", {});
  status.setAttribute("role", "status");
  const close = make("button", {type: "button", textContent: t("Fermer", "Close")});
  box = make("dialog", {className: "search"}, make("div", {}, input, close), status, list);
  box.setAttribute("aria-label", t("Recherche", "Search"));
  close.addEventListener("click", () => box.close());
  box.addEventListener("click", e => { if (e.target === box || e.target.closest("a")) box.close(); });
  input.addEventListener("input", look);
  input.addEventListener("keydown", e => {
    if (e.key === "Escape") { e.preventDefault(); box.close(); } // a search field would first empty itself
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); choose(at + (e.key === "ArrowDown" ? 1 : -1)); }
    if (e.key === "Enter" && at >= 0) { e.preventDefault(); list.children[at].querySelector("a").click(); }
  });
  document.body.append(box);
}
const show = () => { if (!box) build(); if (!box.open) box.showModal(); input.select(); look(); };
open.hidden = false;
open.addEventListener("click", show);
addEventListener("keydown", e => {
  const typing = e.target.closest?.("input,select,textarea,[contenteditable]");
  if ((e.key === "/" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey) || (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey))) { e.preventDefault(); show(); }
});
