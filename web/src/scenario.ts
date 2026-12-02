import { isHeadline, scenarioOf, type Release, type ScenarioId } from "./data";
import { nf, t } from "./i18n";

/**
 * Names for any scenario of the release. The three headline storms keep their words ("Orage sévère"); a cell of the
 * outlook matrix is named by its three drivers ("Lac 2024 · Rusizi : crue annuelle · pluie 1 chance sur 100").
 */
export function scName(r: Release, id: ScenarioId): string {
  if (isHeadline(id)) return t(`sc_${id}`);
  const d = scenarioOf(r, id)?.drivers;
  if (!d) return id;
  return t("o_name", { lake: t(`o_lake_${d.lake}`), rus: t(`o_rus_${d.rusizi}`), rain: t(`o_rain_${d.rain}`) });
}

/** "S1", "S2", "S3", or the short code of a matrix cell. */
export function scCode(id: ScenarioId): string {
  return isHeadline(id) ? id.toUpperCase() : t("o_code");
}

/** The yearly-chance line under a name. */
export function scNote(r: Release, id: ScenarioId): string {
  if (isHeadline(id)) return t(`sc_${id}_note`);
  const s = scenarioOf(r, id);
  if (!s) return "";
  return t("o_note", { lake: nf(s.lake_stage_m_egm2008, 2), q: nf(Math.round(s.rusizi_m3s ?? 0)), rain: t(`o_rain_${s.drivers?.rain ?? "r0"}_long`) });
}

/** The scenario id a link asked for, if this release has it; else the default (S2). */
export function validScenario(r: Release, id: ScenarioId): ScenarioId {
  return scenarioOf(r, id) ? id : "s2";
}
