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

EDGES = [0.10, 0.50, 1.50, 3.00, 5.00]  # depth class edges (m): five navy-blue classes
HEX = ["#d4e1f0", "#a6c1e2", "#6c95c9", "#3866a6", "#163d78"]
ALPHA = [150, 175, 195, 215, 235]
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


def burundi_depth(src: Path, dst: Path) -> None:
    """The run's depth with open lake set to 0 and everything outside Burundi set to nodata: the model reaches the DR
    Congo bank of the Rusizi (it overflows to both sides), but only Burundi is published."""
    with rasterio.open(src) as r, rasterio.open(DEM_SRC) as dem:
        assert r.transform == dem.transform and r.shape == dem.shape, f"{src} is not on the DEM grid"
        d = r.read(1).astype("float32")
        prof = r.profile
        d[(dem.read(1) <= LAKE_DEM_M) & (d != NODATA)] = 0.0
        d[~burundi_mask(r.transform, r.shape)] = NODATA
    prof.update(nodata=NODATA, compress="deflate")
    dst.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(dst, "w", **prof) as o:
        o.write(d, 1)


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
    """4 depth classes -> RGBA GeoTIFF (dry and open lake = transparent)."""
    with rasterio.open(depth_cog) as r:
        d = r.read(1, masked=True).filled(0).astype("float32")
        prof = r.profile
    with rasterio.open(dem_cog) as r:  # same warp grid as the depth COG
        dem = r.read(1, masked=True)
    d[(dem <= LAKE_DEM_M).filled(False)] = 0.0
    rgba = np.zeros((4, *d.shape), dtype="uint8")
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

    catalog = {"version": out.name, "crs": "EPSG:3857",
               "bounds_4326": [round(west, 5), round(south, 5), round(east, 5), round(north, 5)],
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
        burundi_depth(run / "max_water_depth_10m.tif", src)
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
