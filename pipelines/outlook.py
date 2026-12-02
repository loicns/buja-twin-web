"""The outlook block of catalog.json: the three drivers of the scenario matrix, and where today stands among them.

What the app may say about "now" (the rule "scenario, not a forecast" holds):
  lake    the latest satellite level (NASA/USDA G-REALM, EGM2008) in the lab's lake_levels.json, and its date
  rusizi  the highest daily flow of the latest saved GloFAS v4 forecast (Copernicus EMS, via Open-Meteo), with its issue
          date, ranked against the 1997-2022 GloFAS annual maxima. GloFAS is uncalibrated on the Rusizi and probably
          1.5-3 times too high (lab rusizi_flows.json, bias_evidence); the rank compares GloFAS with itself, so it is
          less affected than the flow in m3/s.
  rain    nothing: no rain forecast is shown. The app points to IGEBU (Burundi's met service) for warnings.
For lake and Rusizi, the matching row is the LOWEST row at or above today's value (never a row below it), so the
outlook does not understate. Refresh the GloFAS file with the lab's scripts/forecast/fetch_forecast_forcing.py before
`make dist`; the app greys the strip when it is older than 30 days.

Run alone:  python pipelines/outlook.py      (prints the block)
"""
import json
from datetime import date

from common import CELLS, LAB, LAKE_LEVELS, OUTLOOK, RUSIZI_FLOWS

FORECASTS = LAB / "01_raw/forecast"


def latest_glofas() -> tuple[str, dict] | None:
    """(issue date, Open-Meteo response) of the newest dated forecast folder with a glofas_rusizi.json."""
    dated = sorted(p for p in FORECASTS.iterdir() if p.is_dir() and len(p.name) == 10 and p.name[4] == "-"
                   and (p / "glofas_rusizi.json").exists())
    if not dated:
        return None
    j = json.loads((dated[-1] / "glofas_rusizi.json").read_text())
    return dated[-1].name, (j[0] if isinstance(j, list) else j)


def row_at_or_above(value: float, rows: list[tuple[str, float]]) -> str:
    for key, v in rows:
        if value <= v:
            return key
    return rows[-1][0]


def outlook_block() -> dict:
    lake = json.loads(LAKE_LEVELS.read_text())
    rus = json.loads(RUSIZI_FLOWS.read_text())
    flows = rus["flows_m3s"]
    lakes = [(k, v) for k, v in OUTLOOK["lake"]]
    rusizi = [(k, float(flows[k])) for k, _ in OUTLOOK["rusizi"]]
    am = sorted(rus["annual_maxima_m3s"].values())
    out = {
        "drivers": {
            "lake": [{"key": k, "m": v} for k, v in lakes],
            "rusizi": [{"key": k, "m3s": v} for k, v in rusizi],
            "rain": [{"key": k, "T_yr": T} for k, T in OUTLOOK["rain"]],
        },
        "cells": CELLS,
        "rusizi_source": {"what": rus["source"], "years": rus["years"], "bias": rus["use"],
                          "peak_2024_m3s": rus["context"]["peak_2024_m3s"]},
        "now": {"lake": None, "rusizi": None, "rain": "not_forecast", "built": date.today().isoformat()},
    }
    lt = lake["events"]["latest"]
    out["now"]["lake"] = {"date": lt["date"], "m": lt["level_m"], "source": "G-REALM lake 315 (EGM2008)",
                          "row": row_at_or_above(lt["level_m"], lakes),
                          "peak_2024_m": lake["events"]["peak_2024"]["level_m"]}
    g = latest_glofas()
    if g:
        issue, j = g
        days = [(t, q) for t, q in zip(j["daily"]["time"], j["daily"]["river_discharge"]) if t >= issue and q is not None]
        if days:
            t_max, q_max = max(days, key=lambda d: d[1])
            out["now"]["rusizi"] = {
                "issued": issue, "until": days[-1][0], "max_m3s": round(float(q_max), 1), "max_on": t_max,
                "share_of_years_below_pct": round(100.0 * sum(a < q_max for a in am) / len(am), 1),
                "row": row_at_or_above(float(q_max), rusizi),
                "source": "GloFAS v4 forecast (Copernicus EMS) via Open-Meteo flood API"}
    return out


if __name__ == "__main__":
    print(json.dumps(outlook_block(), indent=2))
