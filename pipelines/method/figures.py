"""Maps, chart data and research downloads of the public method pages (/docs/method/), from the real runs.

    BUJA_LAB_DIR=../buja_flood_forecast BUJA_TWIN_DIR=../buja_geo_twin \
      ../buja_flood_forecast/scripts/labpy pipelines/method/figures.py [name ...]

The flood lab and the 3D twin are only read. Every output goes to web/public/docs/method/{img,data}/;
web/scripts/docs.py writes data/figures.json, which lists each figure's script, runs and source files. The images carry no
text, so one file serves both languages; labels are HTML in the pages. Needs the lab's Python (xarray, scipy).
Depth outside Burundi and on the open lake is never written.
"""
import csv
import json
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import rasterio
import xarray as xr
from PIL import Image
from rasterio.features import rasterize, shapes
from rasterio.warp import Resampling, reproject
from scipy import ndimage
from shapely.geometry import box, shape

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "pipelines"))
from common import (BUILDINGS, DEM, LAB, LAKE_LEVELS, MATRIX, MODEL_BOUNDS, RUNS, RUSIZI_FLOWS, burundi,  # noqa: E402
                    burundi_mask)

OUT = ROOT / "web/public/docs/method"
IMG, DATA = OUT / "img", OUT / "data"
S = {"s1": "ow_2024_normal_r10", "s2": "ow_2024_normal_r100", "s3": "ow_s3_benchmark"}
DSM = LAB / "02_processed/terrain/glo30_dsm_10m_nosat_w744.tif"
GLO90 = LAB / "02_processed/terrain/glo90_utm35s_30m.tif"
BASINS = LAB / "02_processed/hydrology/inflow_basins_glo30_w744.tif"
POINTS = LAB / "02_processed/hydrology/inflow_points_glo30_w744.geojson"
NETWORK = LAB / "02_processed/hydrology/drainage_network_w744.gpkg"
RAINFREQ = LAB / "02_processed/hydrology/rainfall_frequency_v2.json"
COP = LAB / "06_validation_and_reports/cop_s4_reference"
STORM_CENTRE = (762605.0, 9628218.0)  # sfincs_forcing.STORM_CENTRE
STORM_SPEED = 20.0                    # km/h, the "central" inflow variant
LAKE = (203, 221, 232)
RIVER = (74, 128, 160)
YELLOW, ORANGE, RED = (242, 207, 67), (242, 139, 50), (201, 54, 44)  # web/src/city/depthBands.ts
HIT, MISS, FALSE = (0, 132, 180), (138, 63, 143), (194, 87, 26)
LAKE_DEM = 770.0
REGION = (737000, 9612000, 787000, 9669000)  # study-area map


def rel(path):
    """A source path as the public pages show it: from the project folder, never from this computer's home."""
    return str(Path(path).relative_to(LAB.parent))


def save_json(name, data, indent=None):
    DATA.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, ensure_ascii=False, indent=indent, separators=None if indent else (",", ":"))
    (DATA / name).write_text(text + "\n", encoding="utf-8")
    print(f"  data/{name}  {(DATA / name).stat().st_size / 1000:.0f} kB")


def save_webp(name, rgb, quality=72):
    IMG.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb.astype("uint8")).save(IMG / name, "WEBP", quality=quality, method=6)
    print(f"  img/{name}  {rgb.shape[1]}x{rgb.shape[0]}  {(IMG / name).stat().st_size / 1000:.0f} kB")


def save_classes(name, classes, colours):
    """A map layer as lossless WebP: class 0 is transparent, class k has exactly colours[k-1]. No blur, no new colours."""
    IMG.mkdir(parents=True, exist_ok=True)
    table = np.array([(0, 0, 0, 0)] + [(*c, 255) for c in colours], dtype="uint8")
    Image.fromarray(table[classes.astype(int)], "RGBA").save(IMG / name, "WEBP", lossless=True, quality=100, method=6)
    print(f"  img/{name}  {classes.shape[1]}x{classes.shape[0]}  {(IMG / name).stat().st_size / 1000:.0f} kB")


def read(path, window=None):
    with rasterio.open(path) as s:
        a = s.read(1, window=window).astype("float32")
        a[a == s.nodata] = np.nan
        return a, s.transform if window is None else s.window_transform(window)


def hillshade(z, res, exaggeration=3.0):
    """Lambert shading from the north-west and, weaker, from above: 0-1."""
    gy, gx = np.gradient(np.nan_to_num(z, nan=LAKE_DEM) * exaggeration, res)
    n = np.sqrt(gx ** 2 + gy ** 2 + 1)
    az, alt = np.radians(315), np.radians(42)
    side = (-gx * np.sin(az) * np.cos(alt) + gy * np.cos(az) * np.cos(alt) + np.sin(alt)) / n
    return np.clip(0.75 * side + 0.25 / n, 0, 1)


def paper(z, res, exaggeration=3.0, low=770, high=1500):
    """A pale shaded relief that leaves room for data colours."""
    shade = hillshade(z, res, exaggeration)
    shade = 0.62 + 0.42 * (shade - np.sin(np.radians(42)) * 0.75 - 0.25) / 0.45 + 0.26
    tint = np.clip((np.nan_to_num(z, nan=low) - low) / (high - low), 0, 1)[..., None]
    base = np.array([247, 247, 243]) * (1 - tint) + np.array([226, 222, 210]) * tint
    return np.clip(base * np.clip(shade, 0.35, 1.03)[..., None], 0, 255)


def burn(rgb, geoms, transform, colour, alpha=1.0, touched=True):
    geoms = [g for g in geoms if g is not None and not g.is_empty]
    if not geoms:
        return rgb
    m = rasterize(geoms, out_shape=rgb.shape[:2], transform=transform, all_touched=touched).astype(bool)
    rgb[m] = rgb[m] * (1 - alpha) + np.array(colour) * alpha
    return rgb


def percent(x, y, bounds):
    return [round((x - bounds[0]) / (bounds[2] - bounds[0]) * 100, 2), round((bounds[3] - y) / (bounds[3] - bounds[1]) * 100, 2)]


def svg_path(geom, bounds, scale, simplify):
    """An SVG path in units of metres/scale from the top-left corner of the map."""
    geom = geom.intersection(box(*bounds)).simplify(simplify)
    parts = []
    for g in getattr(geom, "geoms", [geom]):
        rings = [g.exterior, *g.interiors] if g.geom_type == "Polygon" else [g] if g.geom_type == "LineString" else []
        for r in rings:
            pts = [(round((x - bounds[0]) / scale), round((bounds[3] - y) / scale)) for x, y in r.coords]
            parts.append("M" + "L".join(f"{a} {b}" for a, b in pts) + ("Z" if g.geom_type == "Polygon" else ""))
    return "".join(parts)


# ---------------------------------------------------------------------------------------------------- maps

def study():
    """Fig. 1 and 5: the region with the river basins, and where the model grid sits."""
    res = 50
    w, h = (REGION[2] - REGION[0]) // res, (REGION[3] - REGION[1]) // res
    t = rasterio.transform.from_origin(REGION[0], REGION[3], res, res)
    z = np.full((h, w), np.nan, "float32")
    with rasterio.open(GLO90) as s:
        reproject(rasterio.band(s, 1), z, src_nodata=s.nodata, dst_transform=t, dst_crs="EPSG:32735", dst_nodata=np.nan,
                  resampling=Resampling.average)
    rgb = paper(z, res, 2.2, 770, 2600)
    lake = np.nan_to_num(z, nan=0) <= LAKE_DEM + 0.6
    lab, n = ndimage.label(lake)
    if n:
        lake = lab == np.argmax(np.bincount(lab.ravel())[1:]) + 1
    rgb[lake] = LAKE
    rgb[np.isnan(z)] = (236, 236, 232)
    save_webp("region.webp", rgb, 45)
    with rasterio.open(BASINS) as s:
        ids, bt = s.read(1), s.transform
    pts = gpd.read_file(POINTS)
    basins = []
    for _, p in pts.iterrows():
        i = int(p["id"])
        if i == 1:
            continue  # the Rusizi is a boundary flow; its true catchment reaches Lake Kivu, outside the terrain data
        geom = gpd.GeoSeries([shape(g) for g, v in shapes(ids, ids == i, transform=bt) if v == i]).union_all()
        basins.append({"id": i, "d": svg_path(geom, REGION, 50, 120)})
    save_json("map-region.json", {
        "bounds_epsg32735": REGION, "unit_m": 50, "size": [w, h], "basins": basins,
        "border": svg_path(burundi().boundary, REGION, 50, 80),
        "points": [{"id": int(p["id"]), "at": percent(p.geometry.x, p.geometry.y, REGION)} for _, p in pts.iterrows()],
        "domain": [*percent(MODEL_BOUNDS[0], MODEL_BOUNDS[3], REGION), *percent(MODEL_BOUNDS[2], MODEL_BOUNDS[1], REGION)]})


def domain_base():
    """The shared base map of the model grid: relief, lake, buildings, mapped rivers."""
    z, t = read(DEM)
    z20 = np.nanmean(np.stack([z[i::2, j::2] for i in (0, 1) for j in (0, 1)]), axis=0)
    t20 = t * t.scale(2, 2)
    rgb = paper(z20, 20, 3.0)
    b = gpd.read_file(BUILDINGS, bbox=MODEL_BOUNDS, columns=["source"])
    # built share of each cell from a 5 m raster, so dense blocks read as texture and single houses as a hint
    t5 = rasterio.transform.from_origin(MODEL_BOUNDS[0], MODEL_BOUNDS[3], 5, 5)
    fine = rasterize(b.geometry.values, out_shape=(4000, 5600), transform=t5, dtype="uint8")
    share = fine.reshape(1000, 4, 1400, 4).mean(axis=(1, 3))[..., None]
    rgb = rgb * (1 - 0.75 * share) + np.array([112, 119, 134]) * 0.75 * share
    lake = z20 <= LAKE_DEM + 0.01
    rgb[lake] = LAKE
    net = gpd.read_file(NETWORK, layer="channels")
    net = net[net["provenance"].str.startswith("osm")]
    burn(rgb, net[net["cls"] != "named_river"].geometry, t20, RIVER, 0.35)
    burn(rgb, net[net["cls"] == "named_river"].geometry, t20, RIVER, 0.9)
    outside = ~burundi_mask(t20, (1000, 1400)) & ~lake
    rgb[outside] = rgb[outside] * 0.45 + np.array([214, 216, 219]) * 0.55
    save_webp("domain.webp", rgb, 52)
    points = gpd.read_file(POINTS)
    save_json("map-domain.json", {
        "bounds_epsg32735": MODEL_BOUNDS, "unit_m": 20, "size": [1400, 1000],
        "border": svg_path(burundi().boundary, MODEL_BOUNDS, 20, 20),
        "points": [{"id": int(p["id"]), "name": p["name"], "at": percent(p.geometry.x, p.geometry.y, MODEL_BOUNDS)}
                   for _, p in points.iterrows()]})


def published_depth(run):
    """Peak depth on Burundi land at 10 m, exactly as the release counts it."""
    d, t = read(RUNS / run / "max_water_depth_10m.tif")
    ground, _ = read(DEM)
    d[(ground <= LAKE_DEM + 0.01) | ~burundi_mask(t, d.shape)] = np.nan
    return d, t


def depths():
    """Fig. 6: peak depth classes, one scale. A 20 m pixel shows the deepest of its four 10 m cells."""
    out = {}
    for sid, run in S.items():
        d, _ = published_depth(run)
        area = {str(q): round(float((d >= q).sum()) * 1e-4, 2) for q in (0.1, 0.15, 0.5, 1.5)}
        c = np.select([d >= 1.5, d >= 0.5, d >= 0.1], [3, 2, 1], 0)
        c = c.reshape(1000, 2, 1400, 2).max(axis=(1, 3))
        save_classes(f"depth-{sid}.webp", c, [YELLOW, ORANGE, RED])
        out[sid] = {"run_id": run, "km2_at_or_above_m": area}
        print("   ", sid, area)
    save_json("depth-areas.json", {"area": "Burundi land, open lake excluded, 10 m cells", "scenarios": out}, 1)


# ------------------------------------------------------------------------------------------------- terrain

TERRAIN_BOX = (761000, 9624000, 764600, 9626400)


def terrain():
    """Fig. 3: the radar surface before, the ground model after, and three cuts through both."""
    win = rasterio.windows.from_bounds(*TERRAIN_BOX, rasterio.open(DSM).transform)
    before, t = read(DSM, win)
    after, _ = read(DEM, win)
    lo, hi = np.nanpercentile(after, [1, 99])
    for name, z in (("terrain-before", before), ("terrain-after", after)):
        up = ndimage.zoom(np.nan_to_num(z, nan=LAKE_DEM), 3, order=1)
        shade = hillshade(up, 10 / 3, 5.0)
        shade[-3:] = shade[-4]
        k = np.clip((up - lo) / (hi - lo), 0, 1)[..., None]
        low, mid, high = np.array([206, 221, 214]), np.array([240, 234, 212]), np.array([205, 170, 132])
        tint = np.where(k < 0.5, low + (mid - low) * k * 2, mid + (high - mid) * (k - 0.5) * 2)
        save_webp(f"{name}.webp", np.clip(tint * (0.12 + 1.18 * shade[..., None]), 0, 255), 62)
    drop = before - after
    cuts = []
    # the three west-east rows with the largest mean lowering, at least 500 m apart
    score = drop.mean(axis=1)
    rows = []
    for r in np.argsort(-score):
        if 10 < r < drop.shape[0] - 10 and all(abs(r - q) >= 50 for q in rows):
            rows.append(int(r))
        if len(rows) == 3:
            break
    for r in sorted(rows):
        cuts.append({"northing_m": round(TERRAIN_BOX[3] - (r + 0.5) * 10), "at_pct": round((r + 0.5) / drop.shape[0] * 100, 2),
                     "before_m": [round(float(v), 2) for v in before[r]], "after_m": [round(float(v), 2) for v in after[r]]})
    correction = json.loads((LAB / "02_processed/terrain/glo30_ground_correction_nosat_w744.json").read_text())
    save_json("terrain-cuts.json", {
        "bounds_epsg32735": TERRAIN_BOX, "step_m": 10, "vertical_datum": "EGM2008", "cuts": cuts,
        "window_mean_lowering_m": round(float(drop.mean()), 2), "window_max_lowering_m": round(float(drop.max()), 2),
        "domain_statistics": correction["glo30_morph"], "parameters": correction["parameters"],
        "source_before": rel(DSM), "source_after": rel(DEM)})


def subgrid():
    """Fig. 4: one real 20 m cell on the Ntahangwa, its sixteen 5 m ground pixels and the table SFINCS reads."""
    run = RUNS / S["s2"]
    z5, t5 = read(run / "inputs/elevation_5m_drainage.tif")
    sbg = xr.open_dataset(run / "sfincs_subgrid.nc")
    with xr.open_dataset(run / "sfincs_map.nc", decode_times=False) as m:
        active = m["msk"].values > 0          # (n, m), n from the south
        zsmax = np.nanmax(m["zsmax"].values, axis=0)
    # the solver numbers active cells column by column (m outer, n inner)
    order = np.full(active.shape, -1, int)
    order.T[active.T] = np.arange(active.sum())
    best = None
    target = (760600.0, 9626000.0)            # lower Ntahangwa
    n0, m0 = int((target[1] - MODEL_BOUNDS[1]) / 20), int((target[0] - MODEL_BOUNDS[0]) / 20)
    for n in range(n0 - 40, n0 + 40):
        for mm in range(m0 - 40, m0 + 40):
            row = 4000 - (n + 1) * 4
            px = z5[row:row + 4, mm * 4:mm * 4 + 4]
            if order[n, mm] < 0 or not np.isfinite(px).all() or px.min() <= 770.5:
                continue
            rise, wet = float(px.max() - px.min()), float(zsmax[n, mm] - px.min())
            # a channel through part of the cell, wet in the run
            channel = int((px < px.min() + 0.4 * rise).sum())
            if 1.5 < rise < 3.0 and 4 <= channel <= 8 and np.isfinite(wet) and wet > 0.8:
                value = -abs(rise - 2.2) - abs(channel - 6) * 0.1 + min(wet, rise) * 0.2
                if best is None or value > best[0]:
                    best = (value, n, mm, px, wet)
    _, n, mm, px, wet = best
    ip = order[n, mm]
    levels = sbg["z_level"].values[ip]
    vmax = float(sbg["z_volmax"].values[ip])
    # check that the solver's own table is the one these pixels give
    check = [float(np.clip(z - px, 0, None).sum() * 25) for z in levels]
    expected = np.linspace(0, vmax, len(levels))
    err = float(np.max(np.abs(np.array(check) - expected)))
    print(f"   cell n={n} m={mm}: range {px.min():.2f}-{px.max():.2f} m, table volume error {err:.3f} m3 of {vmax:.1f}")
    assert err < 0.02 * vmax, "the pixels do not reproduce the solver's volume table"
    save_json("subgrid-cell.json", {
        "run_id": S["s2"], "cell": {"m": int(mm) + 1, "n": int(n) + 1, "west_m": MODEL_BOUNDS[0] + mm * 20, "south_m": MODEL_BOUNDS[1] + n * 20, "size_m": 20},
        "pixel_m": 5, "ground_m": [[round(float(v), 3) for v in r] for r in px], "table_levels_m": [round(float(v), 3) for v in levels],
        "table_volume_max_m3": round(vmax, 2), "peak_level_m": round(float(zsmax[n, mm]), 3), "max_table_volume_error_m3": round(err, 4)})


# ----------------------------------------------------------------------------------------------- hydrology

def hydrology():
    """The basins, the storms and what the runs were given, for the runoff calculator and the worked example."""
    pts = gpd.read_file(POINTS).set_index("id")
    freq = json.loads(RAINFREQ.read_text())
    era = freq["sources"]["ERA5_6h"]
    rus = json.loads(RUSIZI_FLOWS.read_text())
    lake = json.loads(LAKE_LEVELS.read_text())
    basins, runs = [], {}
    for sid, run in S.items():
        meta = {r["id"]: r for r in json.loads((RUNS / run / "inputs/inflow_basins.json").read_text())}
        info = json.loads((RUNS / run / "run.json").read_text())
        with open(RUNS / run / "inputs/inflows_m3s.csv") as f:
            rows = list(csv.reader(f))
        ids = [int(c) for c in rows[0][1:]]
        q = np.array([[float(v) for v in r[1:]] for r in rows[1:]])
        k0 = int(info["forcing"]["spinup_hours"] * 12)
        q = q[k0:]
        rain = [j for j, i in enumerate(ids) if i != 1]
        total = q[:, rain].sum(axis=1)
        runs[sid] = {"run_id": run, "rain_mm": info["forcing"]["rain_mm"], "storm_hours": info["forcing"]["storm_hours"],
                     "shape": info["forcing"]["shape"], "lake_m": info["forcing"]["lake_stage_m_egm2008"],
                     "hours": round((len(q) - 1) / 12, 2), "rusizi_m3s": info["forcing"]["rusizi_m3s"],
                     "peaks_m3s": {str(ids[j]): round(float(q[:, j].max()), 6) for j in rain},
                     "volumes_m3": {str(ids[j]): round(float(q[:-1, j].sum() * 300), 1) for j in rain},
                     "runoff_mm": {str(i): meta[i]["runoff_mm"] for i in meta if i != 1},
                     "sum_of_peaks_m3s": round(float(q[:, rain].max(axis=0).sum()), 1), "peak_of_sum_m3s": round(float(total.max()), 1),
                     "total_m3s_every_30min": [round(float(v), 1) for v in total[::6]],
                     "ntahangwa_m3s_every_30min": [round(float(v), 2) for v in q[::6, ids.index(6)]]}
    for i, p in pts.iterrows():
        if i == 1:
            continue
        basins.append({"id": int(i), "name": p["name"], "area_km2": float(p["area_km2"]), "flowpath_m": float(p["flowpath_m"]),
                       "slope": float(p["slope"]), "tc_kirpich_h": float(p["tc_hours_kirpich"]), "cn": float(p["cn_amc2"]),
                       "x": round(float(p.geometry.x), 2), "y": round(float(p.geometry.y), 2),
                       "z_top_m": float(p["z_top_m"]), "z_outlet_m": float(p["z_outlet_m"])})
    save_json("hydrology.json", {
        "about": "Rain-fed inflows of the published runs. Modelled; no river-flow record exists for these basins in the project.",
        "storm_centre_epsg32735": STORM_CENTRE, "storm_speed_kmh": STORM_SPEED, "dt_h": "1/12", "basins": basins, "runs": runs,
        "source": [rel(POINTS), *[rel(RUNS / r / "inputs/inflows_m3s.csv") for r in S.values()]]})
    save_json("drivers.json", {
        "era5_6h": {"years": era["n_years"], "period": "1981-2024", "mean_annual_max_mm": era["mean_annual_max_mm"],
                    "largest_annual_max_mm": era["max_mm"], "gumbel_mm": era["gumbel"]["return_level_mm"], "gev_mm": era["gev"]["return_level_mm"],
                    "gev_shape": era["gev"]["shape_xi"], "source": rel(RAINFREQ)},
        "rusizi_glofas_v4": {"flows_m3s": rus["flows_m3s"], "annual_maxima_m3s": rus["annual_maxima_m3s"], "notice": rus["notice"],
                             "use": rus["use"], "source": rel(RUSIZI_FLOWS)},
        "lake_grealm_315": {"stats_m_egm2008": lake["series_stats_m"], "peak_2024": lake["events"]["peak_2024"], "latest": lake["events"]["latest"],
                            "source": rel(LAKE_LEVELS)}}, 1)


# ----------------------------------------------------------------------------------------------- scenarios

PLACES = {"bridge-ntahangwa-rn5": "Ntahangwa RN5", "osm-area-784474638": "CDS Buterere II", "osm-area-189031328": "Lycée du Saint-Esprit"}


def places():
    """Fig. 7: S2 depth at three named places, every half hour from rain onset, as the published release holds it."""
    release = Path(__import__("os").environ.get("BUJA_RELEASE", ROOT / "dist/v20261217"))
    s2 = json.loads((release / "city/s2.json").read_text())
    assert s2["runId"] == S["s2"] and s2["stepMinutes"] == 30
    found = {p["id"]: p for p in s2["places"]}
    rain, _ = [], None
    with open(RUNS / S["s2"] / "inputs/rain_mmh.csv") as f:
        rows = list(csv.reader(f))[1:]
    rain = [float(r[1]) for r in rows][144:]
    save_json("places-s2.json", {
        "run_id": S["s2"], "release": s2["version"], "step_min": 30, "from": "rain onset",
        "rain_mmh_every_30min": [round(float(np.mean(rain[i:i + 6])), 2) for i in range(0, 432, 6)],
        "places": [{"id": k, "name": found[k]["name"], "peak_m": round(found[k]["peakM"], 3), "easting": found[k]["e"], "northing": found[k]["n"],
                    "map_pct": percent(found[k]["e"], found[k]["n"], MODEL_BOUNDS), "depth_m": found[k]["depthM"]} for k in PLACES]})


def matrix():
    """The 27 combinations and S3."""
    path = LAB / "06_validation_and_reports/outlook_matrix/outlook_matrix_areas.csv"
    with open(path) as f:
        rows = {r["run_id"]: r for r in csv.DictReader(f)}
    keep = ("lake", "rusizi", "rain")
    num = {"lake_m": "lake_m", "rusizi_m3s": "rusizi_m3s", "rain_mm": "rain_mm", "wet_km2_burundi": "wet_km2",
           "wet_km2_gatumba_plain": "wet_km2_gatumba_plain", "wet_change_last_6h_pct": "change_last_6h_pct", "residual_pct": "lake_outflow_residual_pct"}
    runs = []
    for run in [*MATRIX.values(), S["s3"]]:
        r = rows[run]
        runs.append({"run_id": run, **{k: r[k] for k in keep}, **{v: float(r[k]) for k, v in num.items()}})
    assert len(runs) == 28
    for sid, run in S.items():  # the table and the rasters must agree
        d, _ = published_depth(run)
        km2 = float((d >= 0.15).sum()) * 1e-4
        ref = next(r["wet_km2"] for r in runs if r["run_id"] == run)
        assert abs(km2 - ref) < 0.02, (run, km2, ref)
    save_json("matrix.json", {"area": "Burundi land with at least 0.15 m of modelled water, km2, open lake excluded", "source": rel(path), "runs": runs})


def exposure():
    """Buildings and people reached in every run, from the published exposure summary. People to the nearest hundred."""
    release = Path(__import__("os").environ.get("BUJA_RELEASE", ROOT / "dist/v20261217"))
    d = json.loads((release / "exposure/exposure_summary.json").read_text())
    runs = {"s1": S["s1"], "s2": S["s2"], "s3": S["s3"], **{k: v for k, v in MATRIX.items() if k in d}}
    out = {}
    for sid, run in runs.items():
        r = d[sid]
        out[run] = {**{k: r[k] for k in ("buildings_ge_0p1m", "buildings_ge_0p5m", "buildings_ge_1p5m")}, "people_ge_0p5m_rounded": round(r["people_ge_0p5m"], -2)}
    assert len(out) == 28, len(out)
    save_json("exposure.json", {"release": release.name, "area": "Burundi", "buildings_total": d["buildings_total"], "people_method": d["people_method"], "runs": out})


# ---------------------------------------------------------------------------------------------- evaluation

def agreement():
    """Fig. 8: S3 against Copernicus EMSN191 scenario 4 (model against model), and the score for other thresholds."""
    depth, t = read(RUNS / S["s3"] / "max_water_depth_10m_base.tif")
    cop = rasterio.open(COP / "observed_wet.tif").read(1) == 1
    dom = {fp: (rasterio.open(COP / f"observable_{fp}_glo30.tif").read(1) == 1) & np.isfinite(depth) for fp in ("hull", "box")}

    def score(wet, ref, d, tol):
        m, o = wet & d, ref & d
        if tol:
            st = np.ones((2 * tol + 1,) * 2, bool)
            mn, on = ndimage.binary_dilation(m, st), ndimage.binary_dilation(o, st)
            return int((m & on).sum()), int((o & ~mn).sum()), int((m & ~on).sum())
        return int((m & o).sum()), int((o & ~m).sum()), int((m & ~o).sum())

    table = []
    for fp, d in dom.items():
        for tol in (0, 1, 2, 3):
            for thr in (0.05, 0.10, 0.15, 0.20, 0.25, 0.30, 0.40, 0.50, 0.75, 1.00):
                h, m, f = score(depth >= thr, cop, d, tol)
                table.append({"area": fp, "tolerance_m": tol * 10, "twin_threshold_m": thr, "hits": h, "misses": m, "false_alarms": f,
                              "correct_dry": int(d.sum()) - h - m - f if tol == 0 else None})
    stored = json.loads((COP / "scores/cops4_ow_s3_benchmark_hull_glo30_scores.json").read_text())
    ref = next(r for r in table if r["area"] == "hull" and r["tolerance_m"] == 0 and r["twin_threshold_m"] == 0.15)
    for k in ("hits", "misses", "false_alarms"):
        assert ref[k] == stored["strict"][k], (k, ref[k], stored["strict"][k])
    tol2 = next(r for r in table if r["area"] == "hull" and r["tolerance_m"] == 20 and r["twin_threshold_m"] == 0.15)
    assert tol2["hits"] == stored["tolerance_20m"]["hits"]
    r, c = np.where(dom["hull"])
    # the map frame: the hull, padded to whole 200 m
    r0, r1, c0, c1 = r.min() // 20 * 20, -(-(r.max() + 1) // 20) * 20, c.min() // 20 * 20, -(-(c.max() + 1) // 20) * 20
    bounds = (int(t.c + c0 * 10), int(t.f - r1 * 10), int(t.c + c1 * 10), int(t.f - r0 * 10))
    wet = depth >= 0.15
    cls = np.select([wet & cop, ~wet & cop, wet & ~cop], [1, 2, 3], 0) * dom["hull"]
    cls = cls[r0:r1, c0:c1]
    save_classes("agreement.webp", cls, [HIT, MISS, FALSE])
    hull = gpd.GeoSeries([shape(g) for g, v in shapes(ndimage.binary_closing(dom["hull"], iterations=8).astype("uint8"),
                                                       transform=t) if v == 1]).union_all().convex_hull
    save_json("evaluation.json", {
        "what": "Model against model: SFINCS run ow_s3_benchmark against the modelled extent of Copernicus EMSN191 scenario 4. No observation is involved.",
        "cell_m": 10, "reference_threshold_m": 0.15, "map_bounds_epsg32735": bounds, "map_size": [int(c1 - c0), int(r1 - r0)],
        "hull": svg_path(hull, bounds, 10, 30), "base_crop_pct": [*percent(bounds[0], bounds[3], MODEL_BOUNDS), *percent(bounds[2], bounds[1], MODEL_BOUNDS)],
        "domain_cells": {k: int(v.sum()) for k, v in dom.items()}, "scores": table})


# ------------------------------------------------------------------------------------------------ run list

def run_list():
    """Settings and results of S1-S3 for the reproducibility page."""
    out = []
    for sid, run in S.items():
        info = json.loads((RUNS / run / "run.json").read_text())
        inp = dict(line.split("=", 1) for line in (RUNS / run / "sfincs.inp").read_text().splitlines() if "=" in line)
        out.append({"scenario": sid, "run_id": run, "created": info["created"][:10], "forcing": info["forcing"],
                    "model": {k: v for k, v in info["model"].items() if k != "status"}, "drainage": info["drainage"], "volume_balance": info["volume_balance"],
                    "settling": info["settling"], "sfincs_inp": {k.strip(): v.strip() for k, v in inp.items()}})
    save_json("runs.json", {"solver": "SFINCS v2.5.0 Hautacam Release 2026.02 (build string in each run's log)", "runs": out}, 1)
    with xr.open_dataset(RUNS / S["s2"] / "sfincs_his.nc", decode_times=False) as h:
        q = np.abs(h["drainage_discharge"].values)
    peak = q.max(axis=0)
    print(f"   S2 links: summed flow peaks at {q.sum(axis=1).max():.1f} m3/s, largest {peak.max():.2f}, above 0.333: {(peak > 0.333).sum()} of {peak.size}")


FIGURES = {f.__name__: f for f in (study, domain_base, depths, terrain, subgrid, hydrology, places, matrix, exposure, agreement, run_list)}

if __name__ == "__main__":
    for name in sys.argv[1:] or FIGURES:
        print(name)
        FIGURES[name]()
