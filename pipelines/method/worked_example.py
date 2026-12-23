#!/usr/bin/env python3
"""Worked example of docs page 3: rain -> runoff -> peak flow for one basin, with nothing but the standard library.

Run:  python3 pipelines/method/worked_example.py [--basin 6] [--scenario s2] [--run-csv PATH]

The basin (area, longest flow path, slope, curve number) and the storm come from the public file
web/public/docs/method/data/hydrology.json. The result is checked against the peak the published run was given; with
--run-csv (the lab's runs/<run id>/inputs/inflows_m3s.csv) it is checked against every five-minute value instead.
Numbers in [brackets] are the equation numbers of the page.
"""
import argparse
import csv
import json
from math import ceil, exp, hypot, sqrt
from pathlib import Path

DATA = Path(__file__).resolve().parents[2] / "web/public/docs/method/data/hydrology.json"
DT = 1 / 12  # h, five minutes
UNITS = {"S": "mm", "Ia": "mm", "runoff": "mm", "Tc": "h", "wait": "h", "tp": "h", "qp": "m3/s for 1 mm", "peak": "", "volume": "million m3"}


def cumulative_rain(u, shape):
    """Share of the storm's rain fallen by time u = t / D."""
    u = min(1.0, u)
    if shape == "uniform":
        return u
    s = [1 / (1 + exp(-10 * (x - 0.35))) for x in (u, 0.0, 1.0)]
    return (s[0] - s[1]) / (s[2] - s[1])


def inflow(basin, storm, centre, speed):
    steps = round(storm["hours"] / DT)
    s_mm = 25400 / basin["cn"] - 254
    # the lab stored Kirpich's time to two decimals and used that value
    kirpich = basin["tc_kirpich_h"]
    lag = (basin["flowpath_m"] * 3.28084) ** 0.8 * (1000 / basin["cn"] - 9) ** 0.7 / (1900 * max(basin["slope"] * 100, 0.5) ** 0.5)
    tc = sqrt(kirpich * lag / 0.6)
    wait = hypot(basin["x"] - centre[0], basin["y"] - centre[1]) / 1000 / speed
    shift = round(wait / DT)
    tp = 0.6 * max(tc, DT) + 0.5 * DT
    qp = 0.208 * basin["area_km2"] / tp
    unit = [qp * (i * DT / tp * exp(1 - i * DT / tp)) ** 3.3 for i in range(ceil((5 * tp + DT) / DT - 1e-9))]
    scale = basin["area_km2"] * 1000 / (sum(unit) * DT * 3600)  # one millimetre in, one millimetre out
    flow, runoff = [0.0] * steps, 0.0
    for i in range(shift, steps):
        rain = storm["rain_mm"] * cumulative_rain((i - shift + 1) * DT / storm["storm_hours"], storm["shape"])
        total = (rain - 0.2 * s_mm) ** 2 / (rain + 0.8 * s_mm) if rain > 0.2 * s_mm else 0.0
        for k, u in enumerate(unit[:steps - i]):
            flow[i + k] += (total - runoff) * u * scale
        runoff = total
    return {"S_mm": s_mm, "Ia_mm": 0.2 * s_mm, "runoff_mm": runoff, "Tc_kirpich_h": kirpich, "Tc_nrcs_h": lag / 0.6, "Tc_h": tc,
            "wait_h": wait, "tp_h": tp, "qp_m3s_per_mm": qp * scale, "peak_m3s": max(flow), "peak_at_h": flow.index(max(flow)) * DT,
            "volume_million_m3": sum(flow) * DT * 3600 / 1e6}, flow


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--basin", type=int, default=6)
    ap.add_argument("--scenario", default="s2", choices=["s1", "s2", "s3"])
    ap.add_argument("--run-csv", type=Path)
    a = ap.parse_args()
    data = json.loads(DATA.read_text())
    basin = next(b for b in data["basins"] if b["id"] == a.basin)
    storm = data["runs"][a.scenario]
    out, flow = inflow(basin, storm, data["storm_centre_epsg32735"], data["storm_speed_kmh"])
    print(f"{basin['name']} (inflow {basin['id']}): {basin['area_km2']} km2, flow path {basin['flowpath_m']:.0f} m, slope {basin['slope']}, CN {basin['cn']}")
    print(f"{a.scenario.upper()}: {storm['rain_mm']} mm in {storm['storm_hours']} h, {storm['shape']}")
    for key, label in (("S_mm", "[5] potential retention S"), ("Ia_mm", "[6] initial loss 0.2 S"), ("runoff_mm", "[6] runoff Q"),
                       ("Tc_kirpich_h", "[7] Tc, Kirpich"), ("Tc_nrcs_h", "[8] Tc, NRCS lag"), ("Tc_h", "[9] Tc, geometric mean"),
                       ("wait_h", "[10] storm arrival"), ("tp_h", "[11] time to peak"), ("qp_m3s_per_mm", "[11] unit peak"),
                       ("peak_m3s", "[13] peak flow, m3/s"), ("peak_at_h", "     peak, h after rain starts"), ("volume_million_m3", "     volume")):
        print(f"  {label:<32}{out[key]:9.3f}  {UNITS[key.split('_')[0]]}")
    if a.run_csv:
        with a.run_csv.open() as f:
            rows = list(csv.DictReader(f))
        want = [float(r[str(a.basin)]) for r in rows]
        want = want[len(want) - 1 - len(flow):-1]  # the file starts before the rain and repeats its last row
        gap = max(abs(x - y) for x, y in zip(flow, want))
        print(f"largest difference from {storm['run_id']} at any five-minute step: {gap:.2e} m3/s")
    else:
        gap = abs(out["peak_m3s"] - storm["peaks_m3s"][str(a.basin)])
        print(f"peak in {storm['run_id']}: {storm['peaks_m3s'][str(a.basin)]:.3f} m3/s; difference {gap:.1e}")
    if gap > 2e-3:
        raise SystemExit("does not match the run")


if __name__ == "__main__":
    main()
