"""Collect the lab's validation scores for the published runs into one JSON the app and LIMITATIONS.md quote.

Run:  python pipelines/collect_validation.py --dist dist/v20261128
"""
import argparse
import json
from pathlib import Path

from common import LAB, SCENARIOS

V = LAB / "06_validation_and_reports"
# validate_extent.py scores of the S3 run against Copernicus EMSN191 Scenario 4 depth >= 0.15 m, on land inside the
# convex hull of the Copernicus flood (scripts/flood/score_glo30_benchmark.sh); the box score is kept alongside
COP = V / "cop_s4_reference/scores/cops4_{run}_{fp}_glo30_scores.json"


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", required=True)
    out = Path(ap.parse_args().dist) / "validation.json"
    hull = json.loads(COP.with_name(COP.name.format(run=SCENARIOS["s3"], fp="hull")).read_text())
    box = json.loads(COP.with_name(COP.name.format(run=SCENARIOS["s3"], fp="box")).read_text())
    gfm = json.loads((V / f"sfincs_{SCENARIOS['s2']}_scores.json").read_text())
    doc = {
        "sfincs_vs_copernicus_s4": {"run": SCENARIOS["s3"], "csi": round(hull["strict"]["CSI"], 3),
                                    "hit_rate": round(hull["strict"]["hit_rate"], 3), "far": round(hull["strict"]["FAR"], 3),
                                    "model_km2": hull["model_wet_km2_in_domain"], "copernicus_km2": hull["observed_wet_km2_in_domain"],
                                    "csi_box": round(box["strict"]["CSI"], 3), "csi_tol20m": round(hull["tolerance_20m"]["CSI"], 3),
                                    "note": "wet-hull score, threshold 0.15 m; model to model (Copernicus was not calibrated either)"},
        "sfincs_rain100_vs_gfm_2024": {"run": SCENARIOS["s2"], "observed_km2": gfm["observed_wet_km2_in_domain"],
                                       "model_km2": gfm["model_wet_km2_in_domain"],
                                       "hit_rate": gfm["strict"]["hit_rate"],
                                       "note": "Sentinel-1 saw almost no flooding in 2024, so this cannot test storm floods; do not quote its CSI"},
        "terrain": "Copernicus DEM GLO-30 ground model (morph)",
        "calibration": "none: SFINCS is uncalibrated; drainage and inflow timing are assumed (drainage_and_inflow_rebuild.md)",
    }
    out.write_text(json.dumps(doc, indent=2) + "\n")
    print(json.dumps(doc["sfincs_vs_copernicus_s4"]))


if __name__ == "__main__":
    main()
