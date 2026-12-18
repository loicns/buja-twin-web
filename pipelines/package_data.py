"""twin + lab rasters -> web-ready COGs, classed flood rasters and catalog.json.

Run:  python pipelines/package_data.py --out dist/v20261121
Needs GDAL command-line tools (gdalwarp) on PATH, plus rasterio and numpy.
"""
import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
import rasterio
from rasterio.warp import transform_bounds

from common import (CALIBRATION, CELLS, DEM, HEADLINE, MISSING_RUNS, MODEL_BOUNDS, MODEL_LABEL, PARTIAL, RUNS, SCENARIOS,
                    burundi, burundi_mask)
from outlook import outlook_block

EDGES = [0.10, 0.50, 1.50, 3.00, 5.00]  # Keep the five analytical classes and their encoded alpha values.
HEX = ["#f2cf43", "#f28b32", "#c9362c", "#c9362c", "#c9362c"]
ALPHA = [150, 175, 195, 215, 235]
DRY_ALPHA = 1  # Distinguish covered land below 0.10 m from transparent NoData when sampling the tiles.
COLOURS = [(*(int(h[i:i + 2], 16) for i in (1, 3, 5)), a) for h, a in zip(HEX, ALPHA)]
NODATA = -9999
# The GLO-30 ground DEM holds open Lake Tanganyika flat at exactly 770.0 m (land is at least 770.05 m), and SFINCS
# reports lake stage minus 770 (about 2.5 m) over those cells. That is open water, not flooding.
LAKE_DEM_M = 770.01
DEM_SRC = DEM  # Copernicus DEM GLO-30 ground (morph, open-data footprints); see common.py


def sh(*cmd: str) -> None:
    print("+", " ".join(cmd), flush=True)
    subprocess.run(cmd, check=True)


def to_cog(src: Path, dst: Path, resampling: str) -> None:
    """Reproject to EPSG:3857 and write a Cloud-Optimised GeoTIFF."""
    dst.parent.mkdir(parents=True, exist_ok=True)
    sh("gdalwarp", "-overwrite", "-t_srs", "EPSG:3857", "-r", resampling,
       "-srcnodata", str(NODATA), "-dstnodata", str(NODATA),
       "-of", "COG", "-co", "COMPRESS=DEFLATE", "-co", "PREDICTOR=3",
       "-co", "BLOCKSIZE=512", "-co", "OVERVIEWS=AUTO", "-co", "RESAMPLING=" + resampling.upper(),
       str(src), str(dst))


def active_grid(run: Path, shape: tuple[int, int], cell_ratio: int) -> np.ndarray:
    """Decode SFINCS's indexed, south-first mask and expand it onto the north-first depth grid."""
    height, width = shape
    if cell_ratio < 1 or height % cell_ratio or width % cell_ratio:
        raise ValueError(f"{run.name}: incompatible solver and depth resolutions")
    rows, cols = height // cell_ratio, width // cell_ratio
    index = np.fromfile(run / "sfincs.ind", dtype="<u4")
    flags = np.fromfile(run / "sfincs.msk", dtype="uint8")
    if (len(index) != len(flags) + 1 or not flags.size or index[0] != len(flags)
            or np.any(index[1:] < 1) or np.any(index[1:] > rows * cols)
            or np.any(index[2:] <= index[1:-1])):
        raise ValueError(f"{run.name}: invalid SFINCS activation mask")
    active = np.zeros(rows * cols, dtype=bool)
    active[index[1:] - 1] = flags > 0
    north_first = active.reshape(cols, rows).T[::-1, :]
    return north_first.repeat(cell_ratio, axis=0).repeat(cell_ratio, axis=1)


def burundi_depth(src: Path, dst: Path, solver_resolution: float | None = None,
                  land_grid=None) -> None:
    """Keep depth on modeled land in Burundi and preserve NoData elsewhere."""
    land, grid_transform, grid_crs = land_grid if land_grid is not None else release_land_grid()
    with rasterio.open(src) as r:
        if r.transform != grid_transform or r.crs != grid_crs or r.shape != land.shape:
            raise ValueError(f"{src} is not on the DEM grid")
        d = r.read(1).astype("float32")
        prof = r.profile
        valid = land & np.isfinite(d) & (d >= 0)
        if solver_resolution is not None:
            ratio = solver_resolution / r.res[0]
            if not ratio.is_integer():
                raise ValueError(f"{src}: solver resolution is not aligned with the depth grid")
            valid &= active_grid(src.parent, r.shape, int(ratio))
        if r.nodata is not None:
            valid &= d != r.nodata
        d[~valid] = NODATA
    prof.update(nodata=NODATA, compress="deflate")
    dst.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(dst, "w", **prof) as o:
        o.write(d, 1)


def release_land_grid():
    with rasterio.open(DEM_SRC) as dem:
        land = (dem.read(1, masked=True) > LAKE_DEM_M).filled(False)
        land &= burundi_mask(dem.transform, dem.shape)
        return land, dem.transform, dem.crs


def published_polygon() -> list:
    """Burundi inside the model bounds, as lon/lat rings (simplified to ~20 m), so the app can tell 'outside the
    published area' (the modelled DR Congo bank) from 'dry'."""
    import geopandas as gpd
    from shapely.geometry import box, mapping

    g = burundi().intersection(box(*MODEL_BOUNDS)).simplify(20)
    g = gpd.GeoSeries([g], crs=32735).to_crs(4326).iloc[0]
    polys = [g] if g.geom_type == "Polygon" else list(g.geoms)
    return [[[[round(x, 5), round(y, 5)] for x, y in ring] for ring in mapping(pl)["coordinates"]] for pl in polys]


def depth_stats(src: Path) -> dict:
    """Wet LAND areas in Burundi from the ORIGINAL UTM grid (src is burundi_depth()'s output), so km2 are true
    ground areas (open lake and the DR Congo bank excluded)."""
    with rasterio.open(src) as r:
        d = r.read(1, masked=True).filled(0).astype("float32")
        px_km2 = abs(r.transform.a * r.transform.e) / 1e6
    return {"wet_km2_gt_0p1m": round(float((d >= 0.10).sum() * px_km2), 2),
            "wet_km2_gt_0p5m": round(float((d >= 0.50).sum() * px_km2), 2),
            "max_depth_m": round(float(d.max()), 2)}


def colourise(depth_cog: Path, dem_cog: Path, rgba_tif: Path) -> None:
    """Encode five depth classes with three display colors (dry and NoData are transparent)."""
    with rasterio.open(depth_cog) as r:
        depth = r.read(1, masked=True)
        d = depth.filled(0).astype("float32")
        prof = r.profile
    with rasterio.open(dem_cog) as r:  # same warp grid as the depth COG
        dem = r.read(1, masked=True)
    d[(dem <= LAKE_DEM_M).filled(False)] = 0.0
    rgba = np.zeros((4, *d.shape), dtype="uint8")
    rgba[3][~np.ma.getmaskarray(depth) & (d < EDGES[0]) & (dem > LAKE_DEM_M).filled(False)] = DRY_ALPHA
    for i, lo in enumerate(EDGES):
        hi = EDGES[i + 1] if i + 1 < len(EDGES) else np.inf
        m = (d >= lo) & (d < hi)
        for b in range(4):
            rgba[b][m] = COLOURS[i][b]
    rgba_tif.parent.mkdir(parents=True, exist_ok=True)
    prof.update(driver="GTiff", count=4, dtype="uint8", nodata=None, photometric="RGB",
                compress="deflate", tiled=True, blockxsize=512, blockysize=512)
    prof.pop("predictor", None)
    prof.pop("interleave", None)
    with rasterio.open(rgba_tif, "w", **prof) as o:
        o.write(rgba)
        o.colorinterp = [rasterio.enums.ColorInterp.red, rasterio.enums.ColorInterp.green,
                         rasterio.enums.ColorInterp.blue, rasterio.enums.ColorInterp.alpha]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    out = Path(ap.parse_args().out)

    dem_cog = out / "cog/dem_10m.tif"
    to_cog(DEM_SRC, dem_cog, "bilinear")
    with rasterio.open(dem_cog) as r:
        west, south, east, north = transform_bounds(r.crs, "EPSG:4326", *r.bounds)
    land_grid = release_land_grid()

    catalog = {"version": out.name, "crs": "EPSG:3857",
               "bounds_4326": [round(west, 5), round(south, 5), round(east, 5), round(north, 5)],
               "depth_dry_alpha": DRY_ALPHA,
               "depth_classes": [{"min": lo, "max": EDGES[i + 1] if i + 1 < len(EDGES) else None, "colour": HEX[i]}
                                 for i, lo in enumerate(EDGES)],
               "stats_note": "wet areas are land cells only; open Lake Tanganyika (DEM at 770.0 m) is excluded",
               "terrain": "Copernicus DEM GLO-30 (ground model: morphological opening on built-up and tree cells)",
               "published_area": "Burundi only: the model also covers the DR Congo bank of the Rusizi, which is masked",
               "scenarios": [], "outlook": outlook_block()}
    catalog["published_polygon_4326"] = published_polygon()
    drivers = {sid: dict(zip(("lake", "rusizi", "rain"), cell.split("|"))) for cell, sid in CELLS.items()}
    missing = [r for r in SCENARIOS.values() if not (RUNS / r / "run.json").exists()]
    if missing:
        raise SystemExit(f"{len(missing)} runs of the outlook matrix are not finished: {missing}")
    if PARTIAL:   # development build (BUJA_ALLOW_MISSING=1): never uploaded
        catalog["partial_build_missing_runs"] = MISSING_RUNS
    for i, (sid, run_id) in enumerate(SCENARIOS.items()):
        run = RUNS / run_id
        meta = json.loads((run / "run.json").read_text())
        assert meta["model"]["status"] == 0 and meta["model"].get("domain") == "w744", (run_id, meta["model"])
        f = meta["forcing"]
        src = out / f"tmp/depth_{sid}_bdi.tif"
        burundi_depth(run / "max_water_depth_10m.tif", src, meta["model"]["res_m"], land_grid)
        cog = out / f"cog/depth_{sid}.tif"
        to_cog(src, cog, "nearest")  # nearest: never invent depths between cells
        colourise(cog, dem_cog, out / f"tmp/depth_{sid}_rgba.tif")
        catalog["scenarios"].append({
            "id": sid, "run_id": run_id, "label": meta["label"], "headline": sid in HEADLINE,
            "drivers": drivers.get(sid), "kidx": i,   # kidx: this scenario's character in the buildings' "k" string
            "rain_mm": f["rain_mm"], "rain_T_yr": f["rain_T_yr"], "storm_hours": f["storm_hours"],
            "lake_stage_m_egm2008": f["lake_stage_m_egm2008"], "rusizi_m3s": f.get("rusizi_m3s"),
            "model": MODEL_LABEL[CALIBRATION["status"]],
            "tiles": f"pmtiles/depth_{sid}.pmtiles", "cog": f"cog/depth_{sid}.tif",
            "stats": depth_stats(src), "settling": meta.get("settling")})
    (out / "catalog.json").write_text(json.dumps(catalog, indent=2) + "\n")
    print(json.dumps([s["stats"] for s in catalog["scenarios"]], indent=1))


if __name__ == "__main__":
    main()
