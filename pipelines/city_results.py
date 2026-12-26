"""Export an archived headline run for city playback on the release grids.

Run with .venv/bin/python pipelines/city_results.py --dist dist/v20261217 --scenario s1
Optionally pass --velocity-job with the directory of a completed S2 run that kept its velocities.
The reference is read only. Neither velocity maxima nor a different storm supply currents.
"""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
import math
import re
import warnings
from contextlib import ExitStack
from datetime import datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any

import numpy as np
import rasterio
from common import DEM, HEADLINE, MODEL_BOUNDS, RUNS, burundi_mask
from exactextract import exact_extract
from package_data import LAKE_DEM_M, active_grid
from places import candidates
from rasterio.errors import NotGeoreferencedWarning

RUN = RUNS / HEADLINE["s2"]
HEIGHT, WIDTH = 1000, 1400
STEP = 1800
WARMUP = 12 * 3600
ORIGIN = datetime(2000, 1, 1)
RAIN_STEP = 300
JOBS = Path(__file__).resolve().parents[1] / ".cache/local-jobs/s2"
FLOW_STAGE_TOLERANCE_M = 0.001


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def velocity_source(job: Path) -> Path:
    """Trust only a completed replay with unchanged frozen inputs and output digest."""
    job = job.resolve(strict=True)
    if job.parent != JOBS.resolve() or not re.fullmatch("[0-9a-f]{64}", job.name):
        raise ValueError("Expected a local S2 job directory")
    record = json.loads((job / "complete.json").read_text())
    inputs = json.loads((job / "inputs.json").read_text())
    key = hashlib.sha256(json.dumps(inputs, sort_keys=True).encode()).hexdigest()
    name = record["attempt"]
    if key != job.name or key != record["key"] or not re.fullmatch(r"attempt-\w+", name):
        raise ValueError("Unverified S2 completion record")
    folder = (job / name).resolve(strict=True)
    path = (folder / "sfincs_map.nc").resolve(strict=True)
    if folder.parent != job or path.parent != folder or digest(path) != record["sha256"]:
        raise ValueError("Unverified S2 map file")
    options = inputs["options"]
    if len(options) != 2 or not re.fullmatch("sha256:[0-9a-f]{64}", options[0]) or options[1] != "storevel=1":
        raise ValueError("Invalid S2 replay settings")
    names = {"sfincs_subgrid.nc", "sfincs.inp"}
    for line in (RUN / "sfincs.inp").read_text().splitlines():
        key, _, value = line.partition("=")
        if key.strip().endswith("file"):
            names.add(value.strip())
    for filename in names:
        if not re.fullmatch(r"sfincs[_.][a-z0-9_.]+", filename):
            raise ValueError("Unexpected file reference in S2 configuration")
        src = RUN / filename
        if inputs["files"].get(str(src)) != digest(src):
            raise ValueError(f"S2 input changed: {filename}")
    return path


def rain_intervals(
    run: Path, end: int, storm_hours: float, total_mm: float
) -> list[float]:
    """Five-minute interval starts, dropping warm-up and the terminal boundary sample."""
    values: list[float] = []
    with (run / "inputs/rain_mmh.csv").open(newline="") as stream:
        for i, row in enumerate(csv.DictReader(stream)):
            value = float(row["precip"])
            if (
                not math.isfinite(value)
                or value < 0
                or datetime.fromisoformat(row["time"]) != ORIGIN + timedelta(seconds=RAIN_STEP * i)
            ):
                raise ValueError(f"Invalid rain record at {i}")
            values.append(value)
    start = WARMUP // RAIN_STEP
    stop = start + int(storm_hours * 3600 / RAIN_STEP)
    if (
        len(values) != end // RAIN_STEP + 1
        or not start < stop < len(values)
        or any(values[:start])
        or not all(values[start:stop])
        or any(values[stop:])
    ):
        raise ValueError(f"{run.name}: incorrect rainfall horizon")
    result = values[start:-1]
    if not math.isclose(math.fsum(result) * RAIN_STEP / 3600, total_mm, abs_tol=0.0001):
        raise ValueError(f"{run.name}: unexpected rainfall total")
    solver_rain = np.loadtxt(run / "sfincs.precip", ndmin=2)
    if (
        solver_rain.shape != (len(values), 2)
        or not np.array_equal(solver_rain[:, 0], np.arange(len(values)) * RAIN_STEP)
        or not np.allclose(solver_rain[:, 1], values, atol=0.005000001, rtol=0)
    ):
        raise ValueError(f"{run.name}: rainfall CSV disagrees with solver forcing")
    return result


def validate_run(run: Path, scenario: dict[str, Any]) -> int:
    record = json.loads((run / "run.json").read_text())
    model, forcing = record["model"], record["forcing"]
    end = int(model["sim_hours"] * 3600)
    if (
        scenario["run_id"] != run.name
        or record["run_id"] != run.name
        or model["status"] != 0
        or model["domain"] != "w744"
        or model["res_m"] != 20
        or model["domain_bounds"] != list(MODEL_BOUNDS)
        or model["dem"] != f"02_processed/terrain/{DEM.name}"
        or model["dtmapout_s"] != STEP
        or forcing["spinup_hours"] * 3600 != WARMUP
        or not WARMUP < end == model["sim_hours"] * 3600
        or end % STEP
        or any(forcing[key] != scenario[key] for key in (
            "rain_mm", "rain_T_yr", "storm_hours", "lake_stage_m_egm2008", "rusizi_m3s"
        ))
    ):
        raise ValueError(f"{run.name}: run metadata disagrees with release")
    config = {}
    for line in (run / "sfincs.inp").read_text().splitlines():
        key, equals, value = line.partition("=")
        if equals:
            config[key.strip()] = value.strip()
    epoch = ORIGIN.strftime("%Y%m%d %H%M%S")
    if (
        config["tref"] != epoch
        or config["tstart"] != epoch
        or config["tstop"] != (ORIGIN + timedelta(seconds=end)).strftime("%Y%m%d %H%M%S")
        or float(config["dtmapout"]) != STEP
        or float(config["dtmaxout"]) != end
        or config["prcfile"] != "sfincs.precip"
        or config["bzsfile"] != "sfincs.bzs"
        or config["disfile"] != "sfincs.dis"
    ):
        raise ValueError(f"{run.name}: incompatible solver settings")
    lake = np.loadtxt(run / "sfincs.bzs", ndmin=2)
    river = np.loadtxt(run / "sfincs.dis", ndmin=2)
    with (run / "inputs/inflows_m3s.csv").open(newline="") as stream:
        rows = csv.reader(stream)
        rusizi_column = next(rows).index("1")
        runoff = np.array([row[1:] for row in rows], dtype=np.float64)
    if (
        lake.shape[1] < 2
        or not np.array_equal(lake[:, 0], [0, end])
        or not np.all(lake[:, 1:] == forcing["lake_stage_m_egm2008"])
        or river[:, 1:].shape != runoff.shape
        or not np.array_equal(river[:, 0], np.arange(end // RAIN_STEP + 1) * RAIN_STEP)
        or not np.allclose(river[:, 1:], runoff, atol=0.000500001, rtol=0)
        or not np.all(river[:, rusizi_column] == forcing["rusizi_m3s"])
    ):
        raise ValueError(f"{run.name}: stage or Rusizi boundary disagrees with release")
    return end


def north_first(x: np.ndarray, y: np.ndarray) -> bool:
    """NetCDF drivers may already have inverted rows. Verify both coordinate axes."""
    if (
        x.shape != (HEIGHT, WIDTH)
        or y.shape != x.shape
        or not np.all(x == MODEL_BOUNDS[0] + np.arange(WIDTH) * 20 + 10)
    ):
        raise ValueError("Unexpected horizontal indexes")
    north = (MODEL_BOUNDS[3] - np.arange(HEIGHT) * 20 - 10)[:, None]
    if np.all(y == north):
        return True
    if np.all(y[::-1] == north):
        return False
    raise ValueError("Unexpected vertical indexes")


def terrain(run: Path) -> tuple[np.ndarray, np.ndarray]:
    """Keep the minimum valid DEM height for max land depth within each 20 m cell."""
    with rasterio.open(DEM) as dem:
        if (
            dem.shape != (HEIGHT * 2, WIDTH * 2)
            or dem.crs.to_epsg() != 32735
            or tuple(dem.bounds) != MODEL_BOUNDS
            or dem.res != (10, 10)
            or dem.tags().get("VERTICAL_DATUM") != "EGM2008"
        ):
            raise ValueError("Expected the release GLO-30 ground in EPSG:32735 / EGM2008")
        z = dem.read(1, masked=True).astype("float32").filled(np.inf)
        valid = (z > LAKE_DEM_M) & burundi_mask(dem.transform, dem.shape) & active_grid(run, dem.shape, 2)
    z[~valid] = np.inf
    return z, z.reshape(HEIGHT, 2, WIDTH, 2).min(axis=(1, 3))


def depth_mm(depth: np.ndarray, valid: np.ndarray) -> np.ndarray:
    """Floor before conversion so millimetre encoding never promotes a depth band."""
    mm = np.floor(depth[valid].astype("float64") * 1000)
    if not np.isfinite(mm).all() or np.any((mm < 0) | (mm >= 65535)):
        raise ValueError("Invalid or unrepresentable depth")
    result = np.full(depth.shape, 65535, dtype="<u2")
    result[valid] = mm.astype("<u2")
    return result


def velocity_mm(values: np.ndarray, wet: np.ndarray) -> np.ndarray:
    """Null a missing or out-of-range component instead of wrapping its sign."""
    mm = np.rint(values * 1000)
    usable = wet & np.isfinite(mm) & (np.abs(mm) <= 32767)
    output = np.full(values.shape, -32768, dtype="<i2")
    output[usable] = mm[usable].astype("<i2")
    return output


def matching_flow_cells(
    stage: np.ndarray, replay: np.ndarray, depth: np.ndarray, valid: np.ndarray
) -> np.ndarray:
    """Only pair signed replay velocity with matching, wet archived S2 cells."""
    candidates = valid & (depth >= 0.001) & np.isfinite(stage) & np.isfinite(replay)
    delta = np.full(stage.shape, np.inf)
    np.subtract(stage, replay, out=delta, where=candidates)
    return np.abs(delta) <= FLOW_STAGE_TOLERANCE_M


def place_support(
    indices: np.ndarray, ground: np.ndarray, cell_ground: np.ndarray
) -> tuple[np.ndarray, np.ndarray]:
    """A facility may touch only the higher portion of a model cell."""
    indices = indices[np.isfinite(ground.ravel()[indices])]
    row, col = np.divmod(indices, ground.shape[1])
    cells, groups = np.unique((row // 2) * cell_ground.shape[1] + col // 2, return_inverse=True)
    heights = np.full(len(cells), np.inf)
    np.minimum.at(heights, groups, ground.ravel()[indices])
    return cells, heights - cell_ground.ravel()[cells]


def places_for_release(
    dist: Path, version: str, scenario_id: str, z: np.ndarray, low: np.ndarray
) -> list[dict[str, Any]]:
    source = json.loads((dist / "exposure/places.json").read_text())
    registry, anchors = candidates()
    if source["version"] != version or set(registry.index) != {p["id"] for p in source["places"]}:
        raise ValueError("Mismatched places release")
    polygons = registry[registry.geometry.geom_type != "Point"].reset_index().rename(columns={"id": "place_id"})
    with rasterio.open(DEM) as dem:
        features = exact_extract(dem, polygons, ["cell_id"], include_cols=["place_id"], output="pandas")
        ids = {p.place_id: p.cell_id for p in features.itertuples()}
        for key, point in anchors.items():
            if key not in ids:
                row, col = dem.index(point.x, point.y)
                ids[key] = np.array([row * dem.width + col])
    places = []
    for item in source["places"]:
        key = item["id"]
        published = item["scenarios"][scenario_id]
        cells, offsets = place_support(ids[key], z, low)
        anchor = anchors[key]
        if published["coverage"] not in {"full", "partial", "none"} or (
            bool(cells.size) != (published["coverage"] != "none")
        ):
            raise ValueError(f"{scenario_id}: place coverage mismatch for {key}")
        places.append(
            {k: item[k] for k in ("id", "name", "geometryType", "category")}
            | {
                "e": round(anchor.x, 3),
                "n": round(anchor.y, 3),
                "coverage": published["coverage"],
                "peakM": published["depthM"],
                "depthM": [],
                "cells": cells.tolist(),
                "offsetsM": offsets.tolist(),
            }
        )
    return places


def area(depth10: np.ndarray) -> dict[str, float]:
    return {
        "wetKm2": round(np.count_nonzero(depth10 >= 0.10) / 10000, 4),
        "exposedKm2": round(np.count_nonzero(depth10 >= 0.50) / 10000, 4),
    }


def save_grid(folder: Path, name: str, data: np.ndarray) -> dict[str, Any]:
    encoded = gzip.compress(data.tobytes(), compresslevel=4, mtime=0)
    (folder / name).write_bytes(encoded)
    return {"bytes": len(encoded), "sha256": hashlib.sha256(encoded).hexdigest()}


class Map:
    """Read regular SFINCS NetCDF variables in the same grid order as the release DEM."""

    def __init__(
        self, stack: ExitStack, path: Path, components: tuple[str, ...], run: Path, end: int
    ) -> None:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", NotGeoreferencedWarning)
            self.variables = {
                key: stack.enter_context(rasterio.open(f'netcdf:"{path}":{key}'))
                for key in ("x", "y", "msk", *components)
            }
        self.north = north_first(self.variables["x"].read(1), self.variables["y"].read(1))
        if not np.array_equal(self.read("msk", 1) > 0, active_grid(run, (HEIGHT, WIDTH), 1)):
            raise ValueError(f"{run.name}: model domain mask mismatch")
        for key in components:
            ds = self.variables[key]
            if ds.shape != (HEIGHT, WIDTH):
                raise ValueError(f"Unexpected grid for {key}")
            attrs = ds.tags(1)
            if key in ("u", "v"):
                axis = "eastward" if key == "u" else "northward"
                if attrs.get("units") != "m s-1" or attrs.get("standard_name") != axis + "_sea_water_velocity":
                    raise ValueError(f"Unexpected velocity axis or units for {key}")
            elif attrs.get("units") != "m":
                raise ValueError(f"Unexpected water level units for {key}")
            if key == "zsmax":
                if ds.count != 1 or float(ds.tags(1)["NETCDF_DIM_timemax"]) != end:
                    raise ValueError("Incompatible event peak")
                continue
            if (
                ds.count != end // STEP + 1
                or ds.tags()["time#units"] != "seconds since 2000-01-01 00:00:00"
                or any(float(ds.tags(i)["NETCDF_DIM_time"]) != (i - 1) * STEP for i in ds.indexes)
            ):
                raise ValueError(f"Incorrect sample times for {key}")

    def read(self, key: str, band: int) -> np.ndarray:
        data = self.variables[key].read(band, masked=True).astype("float32")
        values = data.filled(np.nan)
        if not np.isfinite(values).any() or not np.isfinite(data).all():
            raise ValueError(f"Empty {key} band {band}")
        return values if self.north else values[::-1]


def build(dist: Path, out: Path, velocity_job: Path | None, scenario_id: str = "s2") -> dict[str, Any]:
    if velocity_job is not None and scenario_id != "s2":
        raise ValueError("A signed velocity replay is only available for S2")
    run = RUNS / HEADLINE[scenario_id]
    catalog = json.loads((dist / "catalog.json").read_text())
    scenario = next((s for s in catalog["scenarios"] if s["id"] == scenario_id), None)
    if not scenario or not scenario["headline"] or catalog.get("partial_build_missing_runs"):
        raise ValueError(f"A complete w744 {scenario_id.upper()} release is required")
    end = validate_run(run, scenario)
    rain = rain_intervals(run, end, scenario["storm_hours"], scenario["rain_mm"])
    z, low = terrain(run)
    valid = np.isfinite(low)
    places = places_for_release(dist, catalog["version"], scenario_id, z, low)
    ground = np.full(low.shape, -2147483648, dtype="<i4")
    ground[valid] = np.rint(low[valid].astype("float64") * 1000).astype("<i4")
    ground_name = f"{scenario_id}-ground.gz"
    files = {ground_name: save_grid(out, ground_name, ground)}
    frames: list[dict[str, Any]] = []
    replay_path = velocity_source(velocity_job) if velocity_job else None
    with ExitStack() as stack:
        ref = Map(stack, run / "sfincs_map.nc", ("zsmax", "zs"), run, end)
        flow = Map(stack, replay_path, ("zs", "u", "v"), run, end) if replay_path else None
        peak = ref.read("zsmax", 1)
        peak10 = np.maximum(0, np.nan_to_num(peak, nan=0).repeat(2, 0).repeat(2, 1) - z)
        stats = area(peak10)
        with rasterio.open(run / "max_water_depth_10m.tif") as published:
            if (
                published.tags()["run_id"] != run.name
                or published.shape != z.shape
                or published.crs.to_epsg() != 32735
                or tuple(published.bounds) != MODEL_BOUNDS
                or published.res != (10, 10)
                or not np.array_equal(np.where(np.isfinite(z), published.read(1), 0), peak10)
            ):
                raise ValueError(f"{run.name}: reconstructed peak disagrees with source raster")
        if (
            round(stats["wetKm2"], 2) != scenario["stats"]["wet_km2_gt_0p1m"]
            or round(stats["exposedKm2"], 2) != scenario["stats"]["wet_km2_gt_0p5m"]
            or round(float(peak10.max()), 2) != scenario["stats"]["max_depth_m"]
        ):
            raise ValueError(f"{run.name}: reconstructed peak disagrees with release statistics")
        supports = []
        for p in places:
            cells = np.asarray(p["cells"], dtype=np.intp)
            heights = low.ravel()[cells] + np.asarray(p["offsetsM"])
            supports.append((cells, heights))
            value = round(float(np.maximum(0, peak.ravel()[cells] - heights).max()), 5) if cells.size else None
            if value != p["peakM"]:
                raise ValueError(f"Place support mismatch for {p['id']}: {value} vs {p['peakM']}")
        name = f"{scenario_id}-peak.gz"
        peak20 = peak10.reshape(HEIGHT, 2, WIDTH, 2).max(axis=(1, 3))
        files[name] = save_grid(out, name, depth_mm(peak20, valid))
        first = WARMUP // STEP + 1
        for index, band in enumerate(range(first, end // STEP + 2)):
            stage = ref.read("zs", band)
            # SFINCS leaves zs masked over dry active land. Invalid coverage is handled independently.
            surface = np.nan_to_num(stage, nan=0)
            depth = np.maximum(0, surface - low)
            if np.any(depth > peak20 + 0.001):
                raise ValueError(f"Timed depth exceeds event peak at sample {index}")
            depth10 = np.maximum(0, surface.repeat(2, 0).repeat(2, 1) - z)
            frames.append({"minutes": index * STEP // 60, **area(depth10)})
            name = f"{scenario_id}-{index}.gz"
            files[name] = save_grid(out, name, depth_mm(depth, valid))
            for p, (cells, heights) in zip(places, supports, strict=True):
                reading = float(np.maximum(0, surface.ravel()[cells] - heights).max()) if cells.size else None
                p["depthM"].append(reading)
            if flow:
                matching = matching_flow_cells(stage, flow.read("zs", band), depth, valid)
                u, v = (velocity_mm(flow.read(k, band), matching) for k in ("u", "v"))
                missing = (u == -32768) | (v == -32768)
                frames[-1]["flowCells"] = int(np.count_nonzero(~missing))
                frames[-1]["flowDepthMismatchCells"] = int(np.count_nonzero(valid & (depth >= 0.001) & ~matching))
                for key, component in (("u", u), ("v", v)):
                    component[missing] = -32768
                    name = f"{scenario_id}-{key}-{index}.gz"
                    files[name] = save_grid(out, name, component)
    return {
        "version": catalog["version"],
        "runId": run.name,
        "width": WIDTH,
        "height": HEIGHT,
        "stepMinutes": STEP // 60,
        "velocity": bool(velocity_job),
        "velocitySource": (
            {"method": "signed SFINCS replay", "maxStageDifferenceM": FLOW_STAGE_TOLERANCE_M,
             "mapSha256": json.loads((velocity_job / "complete.json").read_text())["sha256"]}
            if velocity_job else None
        ),
        "rainMmh": rain,
        "places": places,
        "peak": stats,
        "frames": frames,
        "files": files,
        "grid": {
            "epsg": 32735,
            "datum": "EGM2008",
            "bounds": MODEL_BOUNDS,
            "northFirst": True,
            "cellM": 20,
            "ground": "lowest covered 10 m land pixel",
            "depth": "maximum on covered 10 m land",
        },
        "warmupMinutes": WARMUP // 60,
        "peakIncludesWarmup": True,
        "encoding": {
            "gzip": True,
            "littleEndian": True,
            "depth": "uint16 mm",
            "depthNoData": 65535,
            "ground": "int32 mm",
            "groundNoData": -2147483648,
            "velocity": "int16 mm/s",
            "velocityNoData": -32768,
        },
        "credit": "Modified Copernicus DEM GLO-30, © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH "
        "2014-2018, provided under COPERNICUS by the European Union and ESA, all rights reserved. "
        "© OpenStreetMap contributors (ODbL).",
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", required=True, type=Path)
    parser.add_argument("--scenario", choices=tuple(HEADLINE), default="s2")
    parser.add_argument("--velocity-job", type=Path)
    args = parser.parse_args()
    if args.velocity_job and args.scenario != "s2":
        parser.error("--velocity-job requires --scenario s2")
    output = args.dist / "city"
    output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=f"{args.scenario}-", dir=output) as tmp:
        folder = Path(tmp)
        meta = build(args.dist, folder, args.velocity_job, args.scenario)
        index = folder / f"{args.scenario}.json"
        index.write_text(json.dumps(meta, separators=(",", ":"), allow_nan=False, ensure_ascii=False) + "\n")
        for filename in meta["files"]:
            (folder / filename).replace(output / filename)
        index.replace(output / index.name)
    print(f"{args.scenario}: {len(meta['frames'])} frames, {len(meta['places'])} facilities, velocity={meta['velocity']}")


if __name__ == "__main__":
    main()
