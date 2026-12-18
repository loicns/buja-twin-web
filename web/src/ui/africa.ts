import { FEEDBACK_URL } from "../config";
import { h } from "../dom";
import { getLang, nf, t } from "../i18n";
import { bi } from "../lab";
import { activation, GFM_VIEWER, RETURN_PERIODS, type Screen, type ScreenState } from "../screen";
import { radio, radioKeys } from "./lab";

export interface AfricaHandlers {
  set(next: ScreenState): void;
  exit(): void;
  city(): void;
  limits(): void;
  share(): void;
}

const date = (iso: string): string => {
  const d = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat(getLang() === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric" }).format(d);
};

/** One line for the phone's peek strip and the screen-reader announcement. */
export function africaSummary(s: Screen, st: ScreenState): string {
  const ev = activation(s, st.ev);
  return ev ? `${ev.event} · ${date(ev.event_date)}` : t("africa_peek", { rp: t(`africa_${st.rp}`) });
}

const icon = (d: string): SVGElement => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("class", "ico"); s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", d); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "1.5");
  s.append(p);
  return s;
};
const ext = (href: string, text: string): HTMLAnchorElement => h("a", { href, target: "_blank", rel: "noopener", class: "ins-link" }, text);

/** The Africa flood screen: what open global data says about river floods across the continent. Screening, not our model. */
export function renderAfrica(s: Screen, st: ScreenState, hd: AfricaHandlers): HTMLElement {
  const set = (p: Partial<ScreenState>): void => hd.set({ ...st, ...p });

  // ---- head ------------------------------------------------------------------------------------------------------
  const back = h("button", { type: "button", class: "ins-back" }, icon("M10 3 5 8l5 5"), t("lab_back"));
  back.addEventListener("click", hd.exit);
  const share = h("button", { type: "button", class: "ins-share" }, t("share"));
  share.addEventListener("click", hd.share);
  const close = h("button", { type: "button", class: "icon-btn ins-close", "aria-label": t("africa_exit"), title: t("africa_exit") }, icon("M4 4l8 8M12 4l-8 8"));
  close.addEventListener("click", hd.exit);
  const head = h("div", { class: "ins-head lab-head" },
    h("div", { class: "ins-nav" }, back, share),
    h("p", { class: "ins-kicker" }, t("africa_kicker")),
    h("div", { class: "ins-titlebar" }, h("h2", { class: "ins-title", id: "africa-title", tabindex: "-1" }, t("africa_title")), close),
    h("p", { class: "ins-meta lab-badge scr-badge" }, h("span", { class: "lab-badge-sq", "aria-hidden": "true" }), t("africa_badge")),
    h("p", { class: "ins-peek" }, africaSummary(s, st)));

  // ---- what it is, first: global screening data, river floods only ----------------------------------------------------
  const lead = h("div", { class: "ins-answer lab-lead" },
    h("p", { class: "ins-body" }, bi(s.wording)),
    h("p", { class: "note" }, t("africa_lead_note")));

  // ---- river flood map ------------------------------------------------------------------------------------------------
  const rpBtns = RETURN_PERIODS.filter((rp) => s.return_periods.some((p) => p.id === rp)).map((rp) => {
    const b = radio(rp === st.rp, { "data-k": rp }, h("span", { class: "lab-seg-main" }, t(`africa_${rp}`)), h("span", { class: "lab-seg-sub" }, t("africa_rp_sub")));
    b.addEventListener("click", () => { if (rp !== st.rp) set({ rp }); });
    return b;
  });
  const rpGrp = h("div", { class: "o-seg lab-seg2", role: "radiogroup", "aria-labelledby": "africa-rp-l" }, ...rpBtns);
  radioKeys(rpGrp, rpBtns);
  const rpSec = h("section", { class: "lab-sec" }, h("h3", { class: "label", id: "africa-rp-l" }, t("africa_rp_label")), rpGrp,
    h("p", { class: "note" }, t("africa_rp_note")));

  // ---- past flood mapping (Copernicus EMS) ---------------------------------------------------------------------------
  const emsBtn = h("button", { type: "button", class: "lab-chip scr-toggle", "aria-pressed": String(st.ems) },
    t("africa_ems_toggle", { n: nf(s.events.activations.length) }));
  emsBtn.addEventListener("click", () => set({ ems: !st.ems, ev: st.ems ? null : st.ev }));
  const ev = activation(s, st.ev);
  const evCard = ev
    ? h("div", { class: "scr-event" },
      h("p", { class: "scr-ev-name" }, ev.event),
      h("p", { class: "ins-line" }, t("africa_ev_dates", { d: date(ev.event_date), a: date(ev.activated) })),
      h("p", { class: "ins-line" }, t("africa_ev_where", { c: ev.countries, n: nf(ev.aois) })),
      ext(ev.link, t("africa_ev_link", { code: ev.code })),
      h("p", { class: "note" }, ev.credit))
    : st.ems ? h("p", { class: "note" }, t("africa_ev_hint")) : null;
  const emsSec = h("section", { class: "lab-sec" }, h("h3", { class: "label" }, t("africa_ems_label")), emsBtn, evCard,
    h("p", { class: "note" }, t("africa_ems_note")));

  // ---- city labs and requests -------------------------------------------------------------------------------------------
  const open = h("button", { type: "button", class: "lab-x scr-city" },
    h("span", { class: "lab-x-top" }, h("span", { class: "lab-x-name" }, "Bujumbura"), h("span", { class: "lab-tag" }, t("africa_city_badge"))),
    h("span", { class: "lab-x-change" }, t("africa_city_line")));
  open.addEventListener("click", hd.city);
  const citySec = h("section", { class: "lab-sec" }, h("h3", { class: "label" }, t("africa_cities_label")), open,
    FEEDBACK_URL ? h("p", { class: "ins-line" }, ext(FEEDBACK_URL, t("africa_request"))) : null,
    h("p", { class: "note" }, t("africa_cities_note")));

  // ---- satellite-observed floods: on the Copernicus site, not copied here ---------------------------------------------
  const obsSec = h("section", { class: "lab-sec" }, h("h3", { class: "label" }, t("africa_obs_label")),
    h("p", { class: "ins-line" }, t("africa_obs_text")), ext(GFM_VIEWER, t("africa_obs_link")));

  // ---- limits and sources ---------------------------------------------------------------------------------------------
  const limits = h("ul", { class: "scr-limits" }, ...["africa_lim_1", "africa_lim_2", "africa_lim_3", "africa_lim_4"].map((k) => h("li", {}, t(k))));
  const jrc = s.sources.find((x) => x.id === "jrc_flood_hazard");
  const ems = s.sources.find((x) => x.id === "cems_rapid_mapping");
  const how = h("button", { type: "button", class: "ins-link" }, t("lab_note_how"));
  how.addEventListener("click", hd.limits);
  const srcSec = h("section", { class: "lab-sec" }, h("h3", { class: "label" }, t("africa_limits_label")), limits,
    h("h4", { class: "label lab-sub" }, t("africa_sources")),
    jrc ? h("p", { class: "note" }, jrc.attribution ?? jrc.name, " ", ext(jrc.url, t("africa_data_link"))) : null,
    ems ? h("p", { class: "note" }, ems.citation ?? ems.name, " ", ext(ems.url, t("africa_data_link"))) : null,
    how);

  return h("div", { class: "ins labp scrp" }, head, lead, rpSec, emsSec, citySec, obsSec, srcSec);
}
