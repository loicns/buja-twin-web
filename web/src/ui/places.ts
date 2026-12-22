import { SUPPORT_EMAIL } from "../contact";
import { h } from "../dom";
import { getLang, nf } from "../i18n";
import { depthBand, exposed, localQuery, normalizeQuery, type Category, type DepthBand, type NamedPlace, type Place, type PlaceRender, type QueryAction } from "../place-model";
import "./places.css";

const WORDS = {
  fr: {
    find: "Trouver ou demander", send: "Rechercher", ask: "Demander", hint: "Un lieu ou une question…", scope: "Aucun lieu correspondant. Le modèle couvre Bujumbura.", contact: "Collaborer avec Servant pour une autre ville", close: "Retour à la carte", clear: "Effacer le filtre",
    noSites: "Aucun site exposé recensé pour ce scénario.", unavailable: "L’assistant est indisponible. Essayez le nom d’un lieu.",
    noCoverage: "Hors couverture du modèle", below: "Moins de 10 cm d’eau modélisée",
    depth: "Hauteur d’eau maximale modélisée au sol", pointDepth: "Hauteur d’eau modélisée au point",
    overlap: "Maximum des cellules qui recoupent le site.",
    partial: "Une partie du site a été évaluée.", disclaimer: "Simulation · Aucune alerte officielle", details: "Voir le rendu Blender",
    image: "Vue simulée du secteur, avec le pont repéré et l’eau colorée selon la profondeur", imageError: "Rendu indisponible.",
    pick: "Choisissez un lieu", source: "Source", matching: "Sites exposés recensés", share: "Partager le lieu",
    categories: { port: "Ports", airport: "Aéroports", water: "Infrastructures d’eau", school: "Écoles", clinic: "Établissements de santé", bridge: "Abords de pont", market: "Marchés" },
    geometry: { footprint: "Emprise du bâtiment", campus: "Ensemble du site", site: "Emprise du site", point: "Point cartographié", approach: "Abords du pont" },
  },
  en: {
    find: "Find or ask", send: "Search", ask: "Ask", hint: "A place or a question…", scope: "No matching place. The model covers Bujumbura.", contact: "Collaborate with Servant on another city", close: "Back to map", clear: "Clear filter",
    noSites: "No listed facilities are exposed in this scenario.", unavailable: "The assistant is unavailable. Try a place name.",
    noCoverage: "No model coverage", below: "Less than 10 cm of modeled water",
    depth: "Maximum modeled water depth at ground level", pointDepth: "Modeled water depth at the mapped point",
    overlap: "Maximum of the cells that overlap the site.",
    partial: "Part of the site was assessed.", disclaimer: "Simulation · No official warning", details: "View Blender render",
    image: "Simulated view with the bridge marked and floodwater colored by depth", imageError: "Render unavailable.",
    pick: "Choose a place", source: "Source", matching: "Listed exposed facilities", share: "Share place",
    categories: { port: "Ports", airport: "Airports", water: "Water infrastructure", school: "Schools", clinic: "Health facilities", bridge: "Bridge approaches", market: "Markets" },
    geometry: { footprint: "Building footprint", campus: "Campus", site: "Site boundary", point: "Mapped point", approach: "Bridge approaches" },
  },
};
const copy = () => WORDS[getLang()];
const SHAPES: Record<DepthBand, string> = { none: "", below: "", yellow: "●", orange: "◆", red: "▲" };
const badge = (band: DepthBand) => h("span", { class: `place-band ${band}`, "aria-hidden": "true" }, SHAPES[band]);

interface QueryOptions {
  names: readonly NamedPlace[];
  places: readonly Place[];
  scenarios: ReadonlySet<string>;
  scenario(): string;
  category(): Category | null;
  apply(action: QueryAction): void;
  clearFilter(): void;
  ask?: (text: string) => void;
}

export function mountQuery(host: HTMLElement, opts: QueryOptions): { refresh(): void } {
  const form = h("form", { class: "place-query", role: "search" });
  const input = h("input", { type: "search", id: "place-query-input", name: "place-query", maxlength: 600, autocomplete: "off" });
  const submit = h("button", { type: "submit" });
  const results = h("div", { class: "place-query-results", hidden: true });
  const status = h("p", { class: "sr", role: "status" });
  const list = h("ul", {});
  const trigger = document.querySelector<HTMLButtonElement>("#find-trigger")!;
  trigger.hidden = false;
  const dismiss = (restore = false): void => {
    host.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    if (restore) trigger.focus();
  };
  const open = (): void => {
    const chat = document.getElementById("chat");
    if (chat && !chat.hidden) document.getElementById("chat-close")?.click();
    host.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    input.focus();
  };
  trigger.addEventListener("click", () => host.hidden ? open() : dismiss(true));
  host.parentElement?.addEventListener("focusout", (event) => {
    if (event.relatedTarget instanceof Node && !host.parentElement?.contains(event.relatedTarget)) dismiss();
  });
  document.addEventListener("pointerdown", (event) => {
    if (!host.hidden && event.target instanceof Node && !host.parentElement?.contains(event.target)) dismiss();
  });
  host.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); dismiss(true); }
  });
  const empty = h("p", { class: "place-empty", role: "status", hidden: true });
  results.append(list, empty);
  form.append(input, submit);
  host.replaceChildren(form, results, status);

  const placeButton = (item: NamedPlace): HTMLLIElement => {
    const site = opts.places.find((p) => p.id === item.id);
    const band = depthBand(site?.scenarios[opts.scenario()]);
    const ranges = { yellow: "10–<50 cm", orange: `50 cm–<${nf(1.5, 1)} m`, red: `≥${nf(1.5, 1)} m` };
    const depth = band === "none" || band === "below" ? null : ranges[band];
    const button = h("button", { type: "button" }, badge(band), h("span", {}, item.name),
      depth ? h("span", { class: "place-query-depth" }, depth) : null);
    button.addEventListener("click", () => { input.value = ""; dismiss(true); opts.apply({ type: "focus", placeId: item.id }); refresh(); });
    return h("li", {}, button);
  };

  function refresh(): void {
    const words = copy();
    trigger.querySelector("span")!.textContent = words.find;
    trigger.title = words.find;
    trigger.setAttribute("aria-label", words.find);
    input.placeholder = words.hint;
    input.setAttribute("aria-label", words.find);
    submit.textContent = words.send;
    const q = normalizeQuery(input.value);
    const category = opts.category();
    const matches = q.length > 1
      ? opts.names.filter(({ name }) => normalizeQuery(name).includes(q)).slice(0, 6)
      : category ? opts.places.filter((p) => p.category === category && exposed(p, opts.scenario()))
        .sort((a, b) => (b.scenarios[opts.scenario()].depthM ?? 0) - (a.scenarios[opts.scenario()].depthM ?? 0)) : [];
    const unmatched = q.length > 1 && !matches.length && !localQuery(input.value, opts.names, opts.scenarios);
    empty.hidden = !unmatched;
    if (unmatched) empty.replaceChildren(words.scope, " ", h("a", { href: `mailto:${SUPPORT_EMAIL}` }, words.contact, ` · ${SUPPORT_EMAIL}`));
    submit.textContent = unmatched && opts.ask ? words.ask : words.send;
    results.hidden = !matches.length && !category && !unmatched;
    const existing = results.querySelector(".place-query-label");
    existing?.remove();
    if (category && !q) {
      const button = h("button", { type: "button", class: "link-btn" }, words.clear);
      button.addEventListener("click", opts.clearFilter);
      results.prepend(h("div", { class: "place-query-label" }, h("strong", {},
        matches.length ? `${words.categories[category]} · ${nf(matches.length)}` : words.noSites), button));
      status.textContent = matches.length ? `${words.matching} · ${nf(matches.length)}` : words.noSites;
    }
    list.replaceChildren(...matches.map(placeButton));
  }
  input.addEventListener("input", refresh);
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" && !results.hidden) {
      event.preventDefault();
      list.querySelector("button")?.focus();
    }

  });
  list.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = Array.from(list.querySelectorAll("button"));
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) return;
    event.preventDefault();
    if (event.key === "ArrowUp" && current === 0) input.focus();
    else buttons[Math.min(buttons.length - 1, current + (event.key === "ArrowUp" ? -1 : 1))].focus();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    const action = localQuery(text, opts.names, opts.scenarios);
    if (action) {
      input.value = "";
      status.textContent = "";
      if (action.type !== "filter") dismiss(true);
      opts.apply(action);
      refresh();
      return;
    }
    const options = list.querySelectorAll("button");
    if (options.length) {
      status.textContent = copy().pick;
      options[0].focus();
      return;
    }
    if (opts.ask) { dismiss(); opts.ask(text); input.value = ""; refresh(); }
    else status.textContent = copy().unavailable;
  });
  refresh();
  return { refresh };
}

export function renderPlaceCard(site: Place, scenario: string, releaseBase: string, renders: Promise<PlaceRender[]>,
  back: () => void, share: () => void): HTMLElement {
  const words = copy();
  const value = site.scenarios[scenario];
  const band = depthBand(value);
  const reading = band === "none" ? words.noCoverage : band === "below" ? words.below
    : `${site.geometryType === "point" ? words.pointDepth : words.depth} · ${nf(value!.depthM!, 2)} m`;
  const title = h("h2", { id: "ins-title", tabindex: -1 }, site.name);
  const b = h("button", { class: "link-btn", type: "button" }, words.close);
  b.addEventListener("click", back);
  const shareButton = h("button", { class: "link-btn", type: "button" }, words.share);
  shareButton.addEventListener("click", share);
  const more = h("div", {});
  const card = h("article", { class: "place-card" }, h("header", { class: "ins-head" }, b, title),
    h("p", { class: "place-reading" }, badge(band), reading),
    h("p", {}, words.geometry[site.geometryType], value?.coverage === "partial" ? ` · ${words.partial}` : null),
    site.geometryType !== "point" && band !== "none" && band !== "below" ? h("p", { class: "note" }, words.overlap) : null,
    h("p", { class: "note" }, words.disclaimer),
    more, h("p", { class: "note" }, `${words.source} · ${site.source}`), shareButton);
  void renders.then((entries) => {
    const render = entries.find((item) => item.placeId === site.id && item.scenario === scenario);
    if (!render || !more.isConnected) return;
    const details = h("details", { class: "place-render" }, h("summary", {}, words.details));
    details.addEventListener("toggle", async () => {
      if (!details.open || details.querySelector("figure")) return;
      const figure = h("figure", { "aria-busy": "true" });
      details.append(figure);
      try {
        const response = await fetch(`${releaseBase}/${render.src}`);
        if (!response.ok) throw new Error(String(response.status));
        const blob = await response.blob();
        if (!details.isConnected) return;
        const url = URL.createObjectURL(blob);
        const img = h("img", { decoding: "async", alt: words.image });
        img.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
        img.addEventListener("error", () => {
          URL.revokeObjectURL(url);
          img.replaceWith(h("p", {}, words.imageError));
        }, { once: true });
        img.src = url;
        figure.append(img, h("figcaption", { class: "note" }, render.credit));
      } catch {
        figure.replaceChildren(h("p", {}, words.imageError));
      } finally {
        figure.removeAttribute("aria-busy");
      }
    });
    more.append(details);
  });
  return card;
}
