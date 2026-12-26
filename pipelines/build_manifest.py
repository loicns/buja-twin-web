"""List every source file the web app may publish, with hash and licence.

Run:  python pipelines/build_manifest.py > data_manifest.csv

Paths are written relative to the two research folders (twin:/lab:) so the
public CSV does not expose local home-directory names.
"""
import csv
import hashlib
import sys
from pathlib import Path

from common import (ADMIN, BUILDINGS, BUILDINGS_OPEN, DEM, EXPORTS as EXP, LAB, LAKE_LEVELS, PLACES_OSM, RUNS, RUSIZI_FLOWS, SCENARIOS,
                    TWIN, WATERWAYS)


# (layer id, path, licence, publish?)
SOURCES = [
    ("dem_10m",   DEM, "Copernicus DEM GLO-30 (derived ground model), (c) DLR/Airbus, free licence", "y"),
    ("buildings", BUILDINGS, "Google Open Buildings CC BY 4.0 + OSM ODbL (no satellite-traced footprints)", "y"),
    ("buildings_open_v1", BUILDINGS_OPEN, "OSM ODbL + Google Open Buildings CC BY 4.0 + Microsoft CDLA-Permissive 2.0; Gatumba-plain gap fill of the 3D city view", "derived"),
    ("roads",     EXP / "roads_transportation.gpkg", "unverified (looks like Copernicus EMS, not OSM)", "n"),
    ("rivers",    WATERWAYS, "OSM ODbL (Geofabrik extract)", "y"),
    ("bridges",   EXP / "critical_bridges.gpkg", "OSM ODbL", "y"),
    ("admin",     EXP / "administrative_boundaries.gpkg", "OSM ODbL", "y"),
    ("chm_1m",    TWIN / "vegetation/processed/meta_chm_1m_domain.tif", "Meta/WRI CC BY 4.0", "derived"),
    ("trees",     TWIN / "vegetation/processed/trees_detected.csv", "Meta/WRI CC BY 4.0 (CHM-detected)", "y"),
    ("worldpop", LAB / "01_raw/population/bdi_ppp_2020_UNadj_constrained.tif", "WorldPop CC BY 4.0", "n"),
    ("national_boundary", ADMIN, "OSM ODbL (Geofabrik extract); Burundi outline for the published-area mask", "derived"),
    ("places_osm", PLACES_OSM, "OSM ODbL (Geofabrik extract); the Gatumba-plain neighbourhood points", "derived"),
    ("rusizi_flows", RUSIZI_FLOWS, "GloFAS v4 (Copernicus EMS, CEMS-FLOODS licence) via Open-Meteo CC BY 4.0", "derived"),
    ("lake_levels", LAKE_LEVELS, "G-REALM (USDA, NASA) altimetry", "derived"),
    *[(sid, RUNS / rid / "max_water_depth_10m.tif", "own CC BY 4.0 (SFINCS on Copernicus GLO-30)", "y")
      for sid, rid in SCENARIOS.items()],
]
BLOCKLIST = ("CV_", ".env", "credentials")


def sha256(p: Path, chunk: int = 1 << 20) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        while b := f.read(chunk):
            h.update(b)
    return h.hexdigest()


def rel(p: Path) -> str:
    for tag, root in (("twin", TWIN), ("lab", LAB)):
        if p.is_relative_to(root):
            return f"{tag}:{p.relative_to(root)}"
    return p.name


def main() -> int:
    w = csv.writer(sys.stdout, lineterminator="\n")
    w.writerow(["layer", "path", "bytes", "sha256", "licence", "publish"])
    missing = 0
    for layer, path, lic, pub in SOURCES:
        if any(b in path.name for b in BLOCKLIST):
            raise SystemExit(f"refusing to manifest {path}")
        if not path.exists():
            print(f"MISSING {path}", file=sys.stderr)
            missing += 1
            continue
        w.writerow([layer, rel(path), path.stat().st_size, sha256(path), lic, pub])
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
