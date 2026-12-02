import { $ } from "../dom";
import type { Release } from "../data";
import { nf, people, t } from "../i18n";
import type { AppState } from "../state";
import { scName, scNote } from "../scenario";

/** A plain-text description of the map for screen readers (the canvas points to it with aria-describedby). Not a live
 *  region: changes are announced once, briefly, through #announce instead. */
export function renderSummary(release: Release, st: AppState): void {
  const sc = release.catalog.scenarios.find((s) => s.id === st.scenario) ?? release.catalog.scenarios[0];
  const ex = release.summary[st.scenario];
  const top = [...release.zones].sort((a, b) => b.people05[st.scenario] - a.people05[st.scenario]).slice(0, 3).map((z) => z.name).join(", ");
  $("summary").textContent = t("summary", {
    scenario: `${scName(release, st.scenario)}, ${scNote(release, st.scenario)}`,
    detail: t("sc_detail", { rain: nf(sc.rain_mm, 0), h: nf(sc.storm_hours), lake: nf(sc.lake_stage_m_egm2008, 2) }),
    km: nf(sc.stats.wet_km2_gt_0p5m, 0),
    b: nf(Math.round(ex.buildings_ge_0p5m / 100) * 100),
    p: people(ex.people_ge_0p5m),
    top,
  });
}

export function announce(text: string): void {
  const el = $("announce");
  el.textContent = "";
  window.setTimeout(() => { el.textContent = text; }, 50); // re-set so the same text is read again
}
