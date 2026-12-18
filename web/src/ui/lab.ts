import { h } from "../dom";
import type { Release } from "../data";
import { getLang, nf, people, t } from "../i18n";
import { bi, focusKeys, GROUP_ORDER, runOf, scoreOf, STORMS, variantName, type Cmp, type Lab, type LabState, type Score, type Storm } from "../lab";

export interface LabHandlers {
  set(next: LabState): void;
  exit(): void;
  limits(): void;
  share(): void;
}

const MINUS = "−";
/** "+40", "−550", or "≈ 0" when the rounded change is nil. People and building counts are rounded like everywhere. */
const signed = (d: number, fmt: (n: number) => string = people): string => (d === 0 ? (fmt === people ? "≈ 0" : fmt(0)) : `${d > 0 ? "+" : MINUS}${fmt(Math.abs(d))}`);
const tone = (d: number, lowerIsBetter = true): string => (Math.abs(d) < 0.005 ? "same" : (d < 0) === lowerIsBetter ? "better" : "worse");

export const focusName = (lab: Lab, key: string): string => (key === "box" ? t("lab_box") : lab.focus.find((f) => f.key === key)?.name ?? key);
export const stormIn = (s: Storm): string => t(`lab_storm_${s}_in`);

/** People in over 0.5 m: the experiment minus its baseline, for one place (null when either is missing). */
function deltaPeople(lab: Lab, focus: string, x: string, storm: Storm): number | null {
  const run = runOf(lab, x, storm);
  const after = scoreOf(lab, focus, run);
  const before = run?.vs ? lab.scorecards[focus]?.[run.vs] : null;
  return after && before ? after.people_ge_0p5m - before.people_ge_0p5m : null;
}

/** One line for the phone's peek strip and the screen-reader announcement. */
export function labSummary(lab: Lab, ls: LabState): string {
  const run = runOf(lab, ls.x, ls.storm);
  const name = variantName(lab, ls.x);
  if (!run?.vs) {
    const s = scoreOf(lab, ls.focus, run);
    return s ? t("lab_peek_base", { n: people(s.people_ge_0p5m) }) : name;
  }
  const d = deltaPeople(lab, ls.focus, ls.x, ls.storm);
  if (d === null) return name;
  const key = Math.round(d) === 0 ? "lab_peek_same" : d < 0 ? "lab_peek_fewer" : "lab_peek_more";
  return t(key, { name, n: people(Math.abs(d)) });
}

/** Arrow keys move along a row of radio buttons (radio-group pattern), as in the outlook pickers. */
export function radioKeys(group: HTMLElement, btns: HTMLButtonElement[]): void {
  group.addEventListener("keydown", (e) => {
    const live = btns.filter((b) => !b.disabled);
    const i = live.indexOf(document.activeElement as HTMLButtonElement);
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (i < 0 || !step) return;
    e.preventDefault();
    const j = (i + step + live.length) % live.length;
    live[j].focus();
    live[j].click();
  });
}
export const radio = (on: boolean, attrs: Record<string, string | boolean | undefined>, ...kids: (Node | string | null)[]): HTMLButtonElement =>
  h("button", { type: "button", role: "radio", "aria-checked": String(on), tabindex: on ? "0" : "-1", ...attrs }, ...kids);

export function renderLab(lab: Lab, _release: Release, ls: LabState, hd: LabHandlers): HTMLElement {
  const set = (p: Partial<LabState>): void => hd.set({ ...ls, ...p });
  const run = runOf(lab, ls.x, ls.storm);
  const base = run?.vs ? lab.runs.find((r) => r.id === run.vs) ?? null : null;
  const where = focusName(lab, ls.focus);
  const v = lab.variants[ls.x];

  // ---- head ----------------------------------------------------------------------------------------------------
  const icon = (d: string): SVGElement => {
    const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 16 16"); s.setAttribute("class", "ico"); s.setAttribute("aria-hidden", "true");
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "1.5");
    s.append(p);
    return s;
  };
  const back = h("button", { type: "button", class: "ins-back" }, icon("M10 3 5 8l5 5"), t("lab_back"));
  back.addEventListener("click", hd.exit);
  const share = h("button", { type: "button", class: "ins-share" }, t("share"));
  share.addEventListener("click", hd.share);
  const close = h("button", { type: "button", class: "icon-btn ins-close", "aria-label": t("lab_exit"), title: t("lab_exit") }, icon("M4 4l8 8M12 4l-8 8"));
  close.addEventListener("click", hd.exit);
  const head = h("div", { class: "ins-head lab-head" },
    h("div", { class: "ins-nav" }, back, share),
    h("p", { class: "ins-kicker" }, t("lab_kicker")),
    h("div", { class: "ins-titlebar" }, h("h2", { class: "ins-title", id: "lab-title", tabindex: "-1" }, where), close),
    h("p", { class: "ins-meta lab-badge" }, h("span", { class: "lab-badge-sq", "aria-hidden": "true" }), t("lab_badge")),
    h("p", { class: "ins-peek" }, labSummary(lab, ls)));

  // ---- the answer first: how many people this experiment moves in or out of deep water ------------------------------
  const score = scoreOf(lab, ls.focus, run);
  const before = base ? lab.scorecards[ls.focus]?.[base.id] ?? null : null;
  const lead = h("div", { class: "ins-answer lab-lead" });
  if (score && before) {
    const d = score.people_ge_0p5m - before.people_ge_0p5m;
    const k = Math.round(d) === 0 ? "lab_lead_same" : d < 0 ? "lab_lead_fewer" : "lab_lead_more";
    lead.append(...[
      h("p", { class: "ins-kicker" }, variantName(lab, ls.x)),
      Math.round(d) === 0 ? null : h("p", { class: `ins-big lab-big ${tone(d)}` }, `${d < 0 ? MINUS : "+"}${people(Math.abs(d))}`),
      h("p", { class: "ins-body" }, t(k, { where, storm: stormIn(ls.storm) }))].filter((x): x is HTMLParagraphElement => !!x));
  } else if (score) {
    lead.append(h("p", { class: "ins-kicker" }, variantName(lab, ls.x)),
      h("p", { class: "ins-big lab-big" }, `${t("approx")} ${people(score.people_ge_0p5m)}`),
      h("p", { class: "ins-body" }, t("lab_lead_base", { where, storm: stormIn(ls.storm) })));
  }

  // ---- area ------------------------------------------------------------------------------------------------------
  const areaBtns = focusKeys(lab).map((key) => {
    const b = radio(key === ls.focus, { class: "lab-chip", "data-k": key }, focusName(lab, key));
    b.addEventListener("click", () => { if (key !== ls.focus) set({ focus: key }); });
    return b;
  });
  const areaGrp = h("div", { class: "lab-chips", role: "radiogroup", "aria-labelledby": "lab-area-l" }, ...areaBtns);
  radioKeys(areaGrp, areaBtns);

  // ---- storm -----------------------------------------------------------------------------------------------------
  const stormBtns = STORMS.map((s) => {
    const r = lab.runs.find((x) => x.storm === s);
    const b = radio(s === ls.storm, { "data-k": s, disabled: !r, title: bi(lab.storms[s]?.label) },
      h("span", { class: "lab-seg-main" }, t(`lab_storm_${s}`)),
      r ? h("span", { class: "lab-seg-sub" }, t("lab_rain", { mm: nf(r.rain_mm, 1) })) : null);
    // keep the experiment when it exists at the other storm; otherwise validLab picks another one
    b.addEventListener("click", () => { if (s !== ls.storm) set({ storm: s }); });
    return b;
  });
  const stormGrp = h("div", { class: "o-seg lab-seg2", role: "radiogroup", "aria-labelledby": "lab-storm-l" }, ...stormBtns);
  radioKeys(stormGrp, stormBtns);

  // ---- experiments, grouped; each row shows its change in people for this place and storm ---------------------------
  const expBtns: HTMLButtonElement[] = [];
  const groups = GROUP_ORDER.map((g) => {
    const vs = Object.keys(lab.variants).filter((k) => g.kinds.includes(lab.variants[k].kind));
    if (!vs.length) return null;
    return h("div", { class: "lab-grp" },
      h("h3", { class: "label" }, t(`lab_grp_${g.id}`)),
      h("div", { class: "lab-list" }, ...vs.map((k) => {
        const lv = lab.variants[k];
        const r = runOf(lab, k, ls.storm);
        const d = deltaPeople(lab, ls.focus, k, ls.storm);
        const s = scoreOf(lab, ls.focus, r);
        const value = !r ? h("span", { class: "lab-dx none" }, t("lab_not_run"))
          : d !== null ? h("span", { class: `lab-dx ${tone(d)}`, "aria-label": t("lab_dx_aria", { dp: signed(d) }) }, signed(d))
            : s ? h("span", { class: "lab-dx" }, `${t("approx")} ${people(s.people_ge_0p5m)}`) : null;
        const b = radio(k === ls.x, { class: "lab-x", "data-k": k, disabled: !r },
          h("span", { class: "lab-x-top" }, h("span", { class: "lab-x-name" }, lv[getLang()]),
            lv.assumption ? h("span", { class: "lab-tag", title: t("lab_assumption_t") }, t("lab_assumption")) : null, value),
          h("span", { class: "lab-x-change" }, bi(lv.change)));
        b.addEventListener("click", () => { if (k !== ls.x) set({ x: k }); });
        expBtns.push(b);
        return b;
      })));
  });
  const expGrp = h("div", { class: "lab-exps", role: "radiogroup", "aria-labelledby": "lab-exp-l" }, ...groups);
  radioKeys(expGrp, expBtns);
  const deltaNote = h("p", { class: "note" }, t("lab_dx_note", { storm: stormIn(ls.storm) }));

  // ---- what the map shows ------------------------------------------------------------------------------------------
  let viewSec: HTMLElement | null = null;
  if (base) {
    const cmpBtns = (["before", "after", ...(run?.diff_tiles ? ["diff" as Cmp] : [])] as Cmp[]).map((c) => {
      const b = radio(c === ls.cmp, { "data-k": c, title: t(`lab_cmp_${c}_t`) }, t(`lab_cmp_${c}`));
      b.addEventListener("click", () => { if (c !== ls.cmp) set({ cmp: c }); });
      return b;
    });
    const cmpGrp = h("div", { class: "o-seg", role: "radiogroup", "aria-labelledby": "lab-view-l" }, ...cmpBtns);
    radioKeys(cmpGrp, cmpBtns);
    const sw = (colour: string, label: string): HTMLElement => {
      const s = h("span", { class: "sw", "aria-hidden": "true" });
      s.style.background = colour;
      return h("li", {}, s, label);
    };
    const c = lab.diff_classes.map((d) => d.colour);
    viewSec = h("section", { class: "lab-sec" },
      h("h3", { class: "label", id: "lab-view-l" }, t("lab_view")), cmpGrp,
      ls.cmp === "diff"
        ? h("div", { class: "lab-legend" },
          h("ul", { class: "sws" }, sw(c[0], t("lab_d_much_drier")), sw(c[1], t("lab_d_drier")), sw(c[2], t("lab_d_wetter")), sw(c[3], t("lab_d_much_wetter"))),
          h("p", { class: "note" }, t("lab_d_note")))
        : h("p", { class: "note" }, t(ls.cmp === "before" ? "lab_cmp_before_t" : "lab_cmp_after_t")));
  }

  // ---- scorecard ---------------------------------------------------------------------------------------------------
  let scoreSec: HTMLElement | null = null;
  if (score) {
    const row = (label: string, a: number | null, b: number, fmt: (n: number) => string, lowerIsBetter = true): HTMLElement => {
      const d = a === null ? null : b - a;
      return h("tr", {}, h("th", { scope: "row" }, label),
        a === null ? null : h("td", {}, fmt(a)),
        h("td", {}, fmt(b)),
        d === null ? null : h("td", { class: `lab-d ${tone(d, lowerIsBetter)}` }, signed(Math.round(d * 100) / 100, fmt === ppl ? people : fmt)));
    };
    const km = (n: number): string => nf(n, 2);
    const ppl = (n: number): string => `${t("approx")} ${people(n)}`;
    const cnt = (n: number): string => nf(n);
    const cmpCols = !!before;
    const table = h("table", { class: "ins-table lab-table" },
      h("thead", {}, h("tr", {}, h("th", { scope: "col" }, ""),
        cmpCols ? h("th", { scope: "col" }, t("lab_col_before")) : null,
        h("th", { scope: "col" }, cmpCols ? t("lab_col_after") : t("lab_col_value")),
        cmpCols ? h("th", { scope: "col" }, t("lab_col_change")) : null)),
      h("tbody", {},
        row(t("lab_row_people"), before?.people_ge_0p5m ?? null, score.people_ge_0p5m, ppl),
        row(t("lab_row_b05"), before?.buildings_ge_0p5m ?? null, score.buildings_ge_0p5m, cnt),
        row(t("lab_row_b01"), before?.buildings_ge_0p1m ?? null, score.buildings_ge_0p1m, cnt),
        row(t("lab_row_wet"), before?.wet_km2_ge_0p5m ?? null, score.wet_km2_ge_0p5m, km)));
    const lines: (HTMLElement | null)[] = [];
    if (before) {
      const s: Score = score;
      lines.push(
        h("p", { class: "ins-line" }, t("lab_out", { n: nf(s.buildings_out_of_ge_0p5m ?? 0), p: people(s.people_out_of_ge_0p5m ?? 0) })),
        h("p", { class: "ins-line" }, t("lab_into", { n: nf(s.buildings_into_ge_0p5m ?? 0), p: people(s.people_into_ge_0p5m ?? 0) })),
        h("p", { class: "ins-line" }, t("lab_better", { b: nf(s.buildings_better ?? 0), w: nf(s.buildings_worse ?? 0) })));
      if ((s.buildings_worse ?? 0) > 0 && v?.kind !== "risk") lines.push(h("p", { class: "ins-warn" }, t("lab_worse_warn")));
      // does it hold at the other storm?
      const other = STORMS.find((x) => x !== ls.storm)!;
      const od = deltaPeople(lab, ls.focus, ls.x, other);
      lines.push(h("h4", { class: "label lab-sub" }, t("lab_robust")),
        h("p", { class: "ins-line" }, od === null ? t("lab_other_none", { storm: stormIn(other) }) : t("lab_other_storm", { storm: stormIn(other), dp: signed(od) })));
    }
    if (v?.kind === "source") lines.push(h("p", { class: "note" }, t("lab_source_note")));
    if (v?.caveat) lines.push(h("p", { class: "ins-warn" }, bi(v.caveat)));
    scoreSec = h("section", { class: "lab-sec" }, h("h3", { class: "label" }, t("lab_score", { where })), table, h("p", { class: "note" }, t("lab_rounding")), ...lines);
  }

  // ---- footer ------------------------------------------------------------------------------------------------------
  const how = h("button", { type: "button", class: "ins-link" }, t("lab_note_how"));
  how.addEventListener("click", hd.limits);
  const foot = h("section", { class: "lab-sec" }, h("p", { class: "note" }, bi(lab.note)), how);

  return h("div", { class: "ins labp" }, head, lead,
    h("section", { class: "lab-sec" }, h("h3", { class: "label", id: "lab-area-l" }, t("lab_area")), areaGrp),
    h("section", { class: "lab-sec" }, h("h3", { class: "label", id: "lab-storm-l" }, t("lab_storm")), stormGrp),
    h("section", { class: "lab-sec" }, h("h3", { class: "label", id: "lab-exp-l" }, t("lab_exp")), expGrp, deltaNote),
    viewSec, scoreSec, foot);
}
