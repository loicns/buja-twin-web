"""How deep the water is across a large site, not only at its single deepest pixel.

A campus, hospital, port or airport covers many model cells. Its deepest one can be a kerb of shoreline: the port's
2.56 m in S2 is lake level minus ground 5 cm above the lake. This reads the packaged city grids and writes sites.json
beside them, for each site of at least MIN_CELLS cells:

  depthM / peakM      depth reached or exceeded on at least a tenth of the site's 20 m cells
  share50 / peakShare50   share of those cells with 0.5 m or more

A cell's depth is that of its lowest covered 10 m ground, as in the viewer. Bridge approaches keep their deepest
sample, because one deep spot closes a road, and mapped points have a single cell. Existing files are not changed.

Run after the three scenarios of city_results.py:  python pipelines/site_depths.py --dist dist/v20261217
"""
import argparse
import gzip
import hashlib
import json
from pathlib import Path

import numpy as np

AREA_KINDS = ("site", "campus")
MIN_CELLS = 10
TENTH = 0.1
THRESHOLD_M = 0.5
NODATA = 65535


def site_depth(depths: np.ndarray) -> tuple[float, float]:
    """(depth reached on at least a tenth of the cells, share of cells at THRESHOLD_M or more)."""
    if not depths.size or not np.isfinite(depths).all() or (depths < 0).any():
        raise ValueError("Invalid site depths")
    # round() first: 0.1 * 30 is 3.0000000000000004, and ceil would ask for a fourth cell
    count = int(np.ceil(round(TENTH * depths.size, 6)))
    return round(float(np.sort(depths)[-count]), 4), round(float(np.mean(depths >= THRESHOLD_M)), 4)


def grid(folder: Path, name: str, info: dict) -> np.ndarray:
    blob = (folder / name).read_bytes()
    if hashlib.sha256(blob).hexdigest() != info["sha256"]:
        raise ValueError(f"{name} does not match its catalogue")
    return np.frombuffer(gzip.decompress(blob), "<u2")


def summarise(folder: Path, scenario: str) -> dict:
    meta = json.loads((folder / f"{scenario}.json").read_text())
    broad = [p for p in meta["places"] if p["geometryType"] in AREA_KINDS and len(p["cells"]) >= MIN_CELLS]
    supports = [(np.asarray(p["cells"]), np.asarray(p["offsetsM"])) for p in broad]

    def read(name: str) -> list[tuple[float, float]]:
        depth = grid(folder, name, meta["files"][name])
        out = []
        for place, (cells, offsets) in zip(broad, supports, strict=True):
            mm = depth[cells]
            if (mm == NODATA).any():
                raise ValueError(f"{scenario}: {place['id']} covers cells without data")
            out.append(site_depth(np.maximum(0, mm / 1000 - offsets)))
        return out

    peak = read(f"{scenario}-peak.gz")
    frames = [read(f"{scenario}-{i}.gz") for i in range(len(meta["frames"]))]
    return {
        "version": meta["version"],
        "runId": meta["runId"],
        "places": {
            p["id"]: {
                "peakM": peak[k][0], "peakShare50": peak[k][1],
                "depthM": [f[k][0] for f in frames], "share50": [f[k][1] for f in frames],
            }
            for k, p in enumerate(broad)
        },
    }


def build(folder: Path) -> dict:
    scenarios = {key: summarise(folder, key) for key in ("s1", "s2", "s3")}
    versions = {s.pop("version") for s in scenarios.values()}
    if len(versions) != 1:
        raise ValueError(f"Scenarios come from different releases: {sorted(versions)}")
    return {
        "version": versions.pop(),
        "method": {"depth": "reached on at least a tenth of the site's 20 m cells", "share": TENTH,
                   "thresholdM": THRESHOLD_M, "kinds": list(AREA_KINDS), "minCells": MIN_CELLS},
        "scenarios": scenarios,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dist", required=True, type=Path)
    folder = parser.parse_args().dist / "city"
    data = build(folder)
    staging = folder / "sites.tmp"
    staging.write_text(json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n")
    staging.replace(folder / "sites.json")
    for key, s in data["scenarios"].items():
        print(key, {i: (p["peakM"], f"{p['peakShare50']:.0%}") for i, p in s["places"].items()})


if __name__ == "__main__":
    main()
