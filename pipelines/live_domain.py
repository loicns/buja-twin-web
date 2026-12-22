"""Package the full w744 model for the experimental desktop worker.

The numerical mask includes the western inflow bank. The output mask separately
restricts visible water to modeled land in Burundi. No saved storm depths are
used for solving: only time-zero water levels after the 12 h initialization.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
import os
import tempfile
import warnings
from pathlib import Path

import numpy as np
import rasterio
from common import DEM, HEADLINE, LAB, MODEL_BOUNDS, RUNS, burundi_mask
from rasterio.errors import NotGeoreferencedWarning

ROWS, COLS = 1000, 1400
CELLS = ROWS * COLS
S2 = RUNS / HEADLINE["s2"]
BLOCKED = RUNS / "x_blocked_r100"
POINTS = LAB / "02_processed/hydrology/inflow_points_glo30_w744.geojson"


def point_index(x: float, y: float, active: np.ndarray) -> int:
    col = math.floor((x - MODEL_BOUNDS[0]) / 20)
    row = math.floor((MODEL_BOUNDS[3] - y) / 20)
    i = row * COLS + col
    if not (0 <= row < ROWS and 0 <= col < COLS and active[i] == 1):
        raise ValueError(f"Inlet/outlet outside active SFINCS land at {x}, {y}")
    return i


def grid(path: Path, ratio: int) -> np.ndarray:
    with rasterio.open(path) as ds:
        if (
            ds.crs.to_epsg() != 32735
            or tuple(ds.bounds) != MODEL_BOUNDS
            or ds.shape != (ROWS * ratio, COLS * ratio)
            or ds.transform.e >= 0
        ):
            raise ValueError(f"Unexpected georeferencing for {path}")
        return ds.read(1).reshape(ROWS, ratio, COLS, ratio)


def indexed(path: Path, mapping: np.ndarray, dtype: str) -> np.ndarray:
    values = np.fromfile(path, dtype=dtype)
    if values.shape != mapping.shape or not np.isfinite(values).all():
        raise ValueError(f"Invalid indexed array {path}")
    out = np.zeros(CELLS, dtype=dtype)
    out[mapping] = values
    return out


def north_first(indices: np.ndarray) -> np.ndarray:
    """SFINCS stores 1-based column-major indices, starting at the south."""
    if (
        indices.size < 2
        or indices[0] != indices.size - 1
        or indices[1] < 1
        or indices[-1] > CELLS
        or np.any(indices[2:] <= indices[1:-1])
    ):
        raise ValueError("Invalid SFINCS index")
    col, from_south = np.divmod(indices[1:] - 1, ROWS)
    return (ROWS - 1 - from_south) * COLS + col


def connections(active: np.ndarray) -> tuple[list[dict], list[list]]:
    features = json.loads(POINTS.read_text())["features"]
    points = {p["properties"]["id"]: p for p in features}
    metadata = json.loads((S2 / "inputs/inflow_basins.json").read_text())
    src = np.loadtxt(S2 / "sfincs.src", usecols=[0, 1])
    inlets = []
    for info, (x, y) in zip(metadata, src, strict=True):
        site = point_index(x, y, active)
        feature = points[info["id"]]
        p = feature["properties"]
        if p["name"] != info["name"]:
            raise ValueError("Unexpected basin order")
        xy = feature["geometry"]["coordinates"]
        lag = round(math.dist(xy, (762605, 9628218)) / 20000 * 12)
        inlets.append(
            {
                "id": p["id"],
                "cell": site,
                "cn": p["cn_amc2"],
                "area": p["area_km2"],
                "kirpich": p["tc_hours_kirpich"],
                "length": p["flowpath_m"],
                "slope": p["slope"],
                "shift": lag,
                "name": p["name"],
                "river": bool(p["boundary_river"]),
            }
        )
    drains = []
    for x, y, xx, yy, kind, capacity in np.loadtxt(S2 / "sfincs.drn", usecols=range(6)):
        if kind != 3 or not 0 < capacity < 100:
            raise ValueError("Unsupported drainage link")
        drains.append(
            [point_index(x, y, active), point_index(xx, yy, active), float(capacity)]
        )
    if (
        len(inlets) != 36
        or sum(p["river"] for p in inlets) != 1
        or len(drains) != 320
        or round(sum(d[2] for d in drains), 1) != 106.6
    ):
        raise ValueError("Unexpected w744 hydrology")
    return inlets, drains


def warm_level(run: Path, active: np.ndarray) -> np.ndarray:
    """Store 12 h water surfaces in millimetres above 700 m. Zero denotes dry."""
    with warnings.catch_warnings():
        # NetCDF stores x and y in subdatasets rather than an affine transform.
        warnings.simplefilter("ignore", NotGeoreferencedWarning)
        source = f'netcdf:"{run}/sfincs_map.nc"'
        with rasterio.open(source + ":y") as y:
            if y.read(1, window=((0, 1), (0, 1)))[0, 0] != 9639990:
                raise ValueError("Expected a north-first map")
        with rasterio.open(source + ":zs") as ds:
            if (
                ds.shape != (ROWS, COLS)
                or ds.tags(25).get("NETCDF_DIM_time") != "43200"
                or not ds.tags().get("time#units", "").startswith("seconds")
            ):
                raise ValueError("Missing native 12 h initialization")
            z = ds.read(25, masked=True).filled(0).reshape(-1)
    wet = (z != 0) & (active > 0)
    if (
        not wet.any()
        or not np.isfinite(z).all()
        or (z[wet].min() < 760 or z[wet].max() > 1100)
    ):
        raise ValueError(f"Invalid initial water datum in {run}")
    return np.where(wet, np.rint((z - 700) * 1000), 0).astype("<u4")


def layers() -> tuple[list[np.ndarray], list[dict], list[list], np.ndarray]:
    mapping = north_first(np.fromfile(S2 / "sfincs.ind", dtype="<u4"))
    flags = indexed(S2 / "sfincs.msk", mapping, "u1")
    if np.count_nonzero(flags) != 915822 or flags.max() != 2:
        raise ValueError("Expected the complete w744 numerical domain")
    land = flags > 0
    with rasterio.open(DEM) as d:
        visible = burundi_mask(d.transform, d.shape) & (d.read(1) > 770.01)
    support = visible.reshape(ROWS, 2, COLS, 2)
    visible = support.any(axis=(1, 3)).flatten() & land
    # sfincs.scs is the SCS retention S in inches. Only convert to CN once.
    retention = indexed(S2 / "sfincs.scs", mapping, "<f4")
    cn = 1000 / (10 + retention)
    rough = grid(S2 / "inputs/manning_5m_drainage.tif", 4).mean(axis=(1, 3)).flatten()
    elevation = grid(S2 / "inputs/elevation_10m.tif", 2)
    ground = elevation.mean(axis=(1, 3)).flatten()
    if (
        np.any(cn[land] < 30)
        or np.any(cn[land] > 100)
        or np.any(rough[land] <= 0)
        or ground[land].min() < 767
        or ground[land].max() > 1100
    ):
        raise ValueError("Invalid soil, roughness or ground inputs")
    # Mean burn depth gives a conservative, cell-equivalent storage allowance.
    # Preserving two burn geometries keeps roadside blockage separate from rivers.
    arrays = [
        flags + visible.astype("u1") * 4,
        np.rint(cn * 100).astype("<u2"),
        np.rint(rough * 10000).astype("<u2"),
        np.where(land, np.rint((ground - 700) * 1000), 0).astype("<u4"),
    ]
    for run in (S2, BLOCKED):
        bed = (
            grid(run / "inputs/elevation_5m_drainage.tif", 4)
            .mean(axis=(1, 3))
            .flatten()
        )
        burn = np.maximum(0, ground - bed)
        if burn[land].max() >= 65 or not np.isfinite(burn[land]).all():
            raise ValueError("Invalid subgrid bed")
        arrays.append(np.where(land, np.rint(burn * 1000), 0).astype("<u2"))
    # Sorted elevations of the four 10 m samples within each 20 m cell.
    # These yield a piecewise linear storage curve for ground-level readings.
    samples = np.sort(elevation.transpose(0, 2, 1, 3).reshape(-1, 4), axis=1)
    low = np.where(support, elevation, np.inf).min(axis=(1, 3)).flatten()
    for values in [samples[:, 1], samples[:, 2], samples[:, 3], low]:
        mm = np.where(visible, np.rint((values - samples[:, 0]) * 1000), 0)
        if not np.isfinite(mm).all() or mm.min() < 0 or mm.max() > 65535:
            raise ValueError("Invalid land height offset")
        arrays.append(mm.astype("<u2"))
    inlets, drains = connections(flags)
    return arrays, inlets, drains, flags


def atomic(path: Path, data: bytes) -> None:
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(data)
    os.replace(tmp.name, path)


def bundle(folder: Path, name: str, arrays: list[np.ndarray]) -> dict:
    data = b"".join(a.tobytes() for a in arrays)
    compressed = gzip.compress(data, compresslevel=5, mtime=0)
    atomic(folder / name, compressed)
    return {
        "bytes": len(data),
        "encoded": len(compressed),
        "sha256": hashlib.sha256(data).hexdigest(),
    }


def build(folder: Path) -> None:
    folder.mkdir(exist_ok=True, parents=True)
    arrays, inlets, drains, flags = layers()
    fields = bundle(folder, "live-grid.bin.gz", arrays)
    levels: list[np.ndarray] = []
    cases = []
    for run in [*sorted(RUNS.glob("ow_*_r100")), BLOCKED]:
        details = json.loads((run / "run.json").read_text())
        forcing = details["forcing"]
        if (
            forcing["spinup_hours"] != 12
            or details["model"]["domain"] != "w744"
            or details["model"]["status"] != 0
            or details["drainage"]["blockage"] != (0.5 if run == BLOCKED else 0)
        ):
            raise ValueError(f"Unsupported initial conditions in {run}")
        levels.append(warm_level(run, flags))
        cases.append(
            {
                "run": run.name,
                "lake": forcing["lake_stage_m_egm2008"],
                "river": forcing["rusizi_m3s"],
                "blocked": run == BLOCKED,
            }
        )
    if len(cases) != 10:
        raise ValueError(
            "Expected nine warm-up combinations plus the blocked reference"
        )
    warm = bundle(folder, "live-warm.bin.gz", levels)
    manifest = {
        "version": 1,
        "width": COLS,
        "height": ROWS,
        "crs": 32735,
        "datum": "EGM2008",
        "bounds": MODEL_BOUNDS,
        "grid": fields,
        "warm": warm,
        "cases": cases,
        "inlets": inlets,
        "drains": drains,
    }
    atomic(
        folder / "live-domain.json",
        json.dumps(manifest, allow_nan=False, separators=(",", ":")).encode(),
    )
    print(
        f"{len(inlets)} sources, {len(drains)} drains, {len(cases)} warm states, "
        f"{fields['encoded'] + warm['encoded']:,} bytes compressed"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="City data directory")
    build(parser.parse_args().out)
