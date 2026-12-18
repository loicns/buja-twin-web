"""Build the release-matched Blender still for the Ntahangwa RN5 crossing.

Run with the pipeline Python after building the data release:
    .venv/bin/python pipelines/place_render.py --dist dist/v20261217

Requires Blender on PATH.
"""

import argparse
import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import geopandas as gpd
import numpy as np
import rasterio
from PIL import Image
from rasterio.windows import Window
from shapely.geometry import box

from common import BUILDINGS, DEM, EXPORTS, OPEN_SOURCES, RUNS, burundi_mask
from package_data import LAKE_DEM_M, active_grid

PLACE_ID = "bridge-ntahangwa-rn5"
SCENARIO = "s2"
RUN_ID = "ow_2024_normal_r100"
CREDIT = (
    "Scenario visualisation by Bujumbura Flood Twin. Contains modified Copernicus DEM GLO-30 data, "
    "© DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS "
    "by the European Union and ESA, all rights reserved. Google Open Buildings (CC BY 4.0) · "
    "© OpenStreetMap contributors (ODbL)."
)


def prepare(scene: Path, run: Path) -> None:
    bridges = gpd.read_file(EXPORTS / "critical_bridges.gpkg", fid_as_index=True).to_crs(32735)
    bridge = bridges.loc[3]
    if bridge["road_ref"] != "RN5" or bridge["river"] != "Ntahangwa":
        raise ValueError("Bridge registry no longer identifies the Ntahangwa RN5 crossing")
    x, y = bridge.geometry.coords[0]

    with rasterio.open(DEM) as terrain, rasterio.open(run / "max_water_depth_10m.tif") as water:
        if (
            terrain.crs.to_epsg() != 32735
            or (terrain.crs, terrain.transform, terrain.shape) != (water.crs, water.transform, water.shape)
            or water.tags().get("run_id") != RUN_ID
            or terrain.res != (10.0, 10.0)
        ):
            raise ValueError("S2 depth and terrain must use the exact 10 m release grid")
        row, col = terrain.index(x, y)
        window = Window(col - 58, row - 43, 118, 106)
        transform = terrain.window_transform(window)
        bounds = terrain.window_bounds(window)
        ground = terrain.read(1, window=window, masked=True).filled(np.nan)
        depth = water.read(1, window=window, masked=True).filled(np.nan)
        shape = terrain.shape

    active = active_grid(run, shape, 2)[window.toslices()]
    if (np.isfinite(depth) & (depth >= 0.1) & ~active).any():
        raise ValueError("Inactive SFINCS cells contain positive depths; verify mask orientation")
    land = ground > LAKE_DEM_M
    coverage = active & land & burundi_mask(transform, ground.shape) & np.isfinite(depth)
    depth = np.where(coverage & (depth >= 0.1), depth, 0)

    buildings = gpd.read_file(BUILDINGS, bbox=bounds, columns=["source", "height_m"])
    if buildings.crs.to_epsg() != 32735 or not buildings["source"].isin(OPEN_SOURCES).all():
        raise ValueError("Confirm the scene uses the release's openly licensed building stock")
    region = box(*bounds)
    footprints = []
    for geometry, height in zip(buildings.geometry, buildings["height_m"]):
        if geometry is None or geometry.is_empty or not geometry.is_valid:
            continue
        clipped = geometry.intersection(region).simplify(0.4, preserve_topology=True)
        parts = list(clipped.geoms) if hasattr(clipped, "geoms") else [clipped]
        for part in parts:
            if part.geom_type != "Polygon" or part.area < 12:
                continue
            cx, cy = part.representative_point().coords[0]
            pc, pr = (~transform) * (cx, cy)
            base = ground[int(pr), int(pc)]
            if not np.isfinite(base) or base <= LAKE_DEM_M:
                continue
            ring = [[round(px - x, 2), round(py - y, 2)] for px, py in part.exterior.coords[:-1]]
            footprints.append([ring, float(base), float(height) if np.isfinite(height) and height > 0 else 3.5])
    np.savez_compressed(scene / "ground.npz", ground=ground, depth=depth, coverage=coverage,
                        west=bounds[0] - x, north=bounds[3] - y)
    (scene / "buildings.json").write_text(json.dumps(footprints, separators=(",", ":")))


def encode(png: Path, webp: Path) -> None:
    with Image.open(png) as img:
        frame = img.convert("RGB")
    for quality in (86, 76, 66, 56):
        frame.save(webp, format="WEBP", quality=quality, method=6)
        if webp.stat().st_size < 200_000:
            return
    raise ValueError("Blender still exceeds its 200 kB budget")


def write_json(path: Path, payload: dict) -> None:
    staged = path.with_suffix(".tmp")
    staged.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
    staged.replace(path)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", required=True, type=Path)
    args = parser.parse_args()
    release = args.dist.resolve()
    catalog_path = release / "catalog.json"
    catalog = json.loads(catalog_path.read_text())
    scenario = next((item for item in catalog["scenarios"] if item["id"] == SCENARIO), None)
    if not scenario or scenario["run_id"] != RUN_ID or catalog.get("partial_build_missing_runs"):
        raise ValueError(f"Release must be complete and use {RUN_ID} as S2")
    run = RUNS / RUN_ID
    if json.loads((run / "run.json").read_text())["model"]["domain"] != "w744":
        raise ValueError("S2 is not from the w744 domain")

    assets = release / "place-renders"
    src = f"place-renders/{PLACE_ID}-{SCENARIO}.webp"
    with TemporaryDirectory(prefix="buja-place-") as tmp:
        staging = Path(tmp)
        prepare(staging, run)
        subprocess.run(
            ["blender", "--background", "--factory-startup", "--python-exit-code", "1", "--python",
             str(Path(__file__).with_name("render_place_blender.py")), "--", str(staging)],
            check=True,
        )
        webp = staging / "still.webp"
        encode(staging / "still.png", webp)
        assets.mkdir(exist_ok=True)
        staged_image = assets / f"{PLACE_ID}-{SCENARIO}.tmp"
        staged_image.write_bytes(webp.read_bytes())
        staged_image.replace(release / src)
    index = "place-renders/index.json"
    write_json(release / index, {"version": catalog["version"], "renders": [
        {"placeId": PLACE_ID, "scenario": SCENARIO, "src": src, "credit": CREDIT},
    ]})
    # Reload because other optional release build stages can add fields while Blender is rendering.
    catalog = json.loads(catalog_path.read_text())
    catalog["place_renders"] = {"file": index}
    write_json(catalog_path, catalog)


if __name__ == "__main__":
    main()
