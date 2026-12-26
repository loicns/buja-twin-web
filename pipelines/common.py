"""Shared paths and inputs for the pipelines.

The two research folders are siblings of this repo. Override with
BUJA_TWIN_DIR / BUJA_LAB_DIR if they live somewhere else. No absolute paths
are hard-coded, because this repo is public.

Licence rule (from release v20261128): nothing published may derive from FABDEM (CC BY-NC-SA), and no building
footprint traced from Google Satellite tiles (source "verified_satellite_ai") may be used. Terrain is the lab's
Copernicus GLO-30 ground DEM; buildings are OpenStreetMap + Google Open Buildings only; rivers are OpenStreetMap.
"""
import os
from pathlib import Path

HERE = Path(__file__).resolve().parents[2]  # folder that holds the sibling projects
TWIN = Path(os.environ.get("BUJA_TWIN_DIR", HERE / "buja_geo_twin"))
LAB = Path(os.environ.get("BUJA_LAB_DIR", HERE / "buja_flood_forecast"))
EXPORTS = TWIN / "exports/blender_flood_twin"
RUNS = LAB / "04_models/sfincs/runs"

# Copernicus DEM GLO-30 turned into a ground model (morphological opening on built-up and tree cells, open-data
# footprints only; lab scripts/terrain/build_glo30_ground_dem.py --suffix _nosat). Same 10 m grid as the depth rasters.
# The lake is held flat at 770.0 m. This is the "ground_dem_10m.tif" of the lab's GLO-30 export.
# From v20261202 the model domain reaches west to the DR Congo bank of the Rusizi (lab scripts/flood/domain.py, key
# w744: x 744-772 km, y 9620-9640 km), so the ground and every depth raster are on that 2800 x 2000 grid. Its eastern
# 2000 columns are the earlier grid, cell for cell.
DEM = LAB / "02_processed/terrain/dem_glo30_morph_10m_nosat_w744.tif"
MODEL_BOUNDS = (744000, 9620000, 772000, 9640000)

# Buildings: OpenStreetMap footprints (source google_vrt / default_3.5m) + Google Open Buildings 2.5D
# (google_ai_extracted), with the satellite-traced parcels already removed. The lab's flood model used this layer.
BUILDINGS = LAB / "02_processed/buildings/bujumbura_buildings_3d_no_satai.shp"
# Later open layer (twin scripts/build_open_buildings.py): OpenStreetMap, Google Open Buildings v3, Microsoft Global ML
# Building Footprints and Google 2.5D, no satellite-traced footprint. Only the 3D city view reads it, to fill gaps on the
# Gatumba plain (city_scene.py). load_buildings(), the exposure and the data release do not.
BUILDINGS_OPEN = TWIN / "02_processed/buildings/bujumbura_buildings_open_v1.gpkg"
OPEN_SOURCES = {"google_ai_extracted", "google_vrt", "default_3.5m"}
AOI = (744000, 9607000, 772000, 9640000)  # building area, EPSG:32735 (minx, miny, maxx, maxy); west edge 751 km before v20261202

# Only Burundi is published. The model runs over the DR Congo bank too (the Rusizi overflows to both sides), but depth,
# buildings and people are cut at the national boundary (OpenStreetMap, Geofabrik extract, ODbL).
ADMIN = LAB / "01_raw/hydrography/osm/gis_osm_adminareas_a_free_1.shp"
PLACES_OSM = LAB / "01_raw/hydrography/osm/gis_osm_places_free_1.shp"


def burundi():
    """Burundi's national boundary as one shapely geometry in EPSG:32735."""
    import geopandas as gpd
    a = gpd.read_file(ADMIN)
    return a[a["fclass"] == "national"].to_crs(32735).geometry.union_all()


def burundi_mask(transform, shape):
    """True on raster cells (EPSG:32735 grid) whose centre is in Burundi."""
    from rasterio.features import geometry_mask
    return ~geometry_mask([burundi()], out_shape=shape, transform=transform)

# Rivers and streams: OpenStreetMap waterways (Geofabrik extract, ODbL)
WATERWAYS = TWIN / "01_raw/hydrography/osm/gis_osm_waterways_free_1.shp"

# The three headline scenarios: id -> SFINCS run folder. From v20261201 they are the flood lab's drainage rebuild
# (06_validation_and_reports/drainage_rebuild/): same ground (GLO-30 morph, no satellite-traced footprints), roughness
# (mannings_n_10m_canopy_measured_nosat.tif) and storms as the v20261128 "_clean" runs, plus river channels, assumed
# road drains and collectors, and staggered river inflows (--inflows central --channels rivers_roads --collectors assumed).
# From v20261202 every scenario is a run of the lab's outlook matrix (scripts/flood/run_outlook_matrix.py) on the wider
# domain: lake stage x Rusizi flow x rain, 27 runs, plus the Copernicus benchmark. The three headline scenarios keep their
# ids, keys and links: S1 and S2 are the matrix cells with the 2024 lake, the Rusizi at its normal flow and the 10-year /
# 100-year storm; S3 is the benchmark storm with the Rusizi at its normal flow.
OUTLOOK = {
    "lake": [("mean", 769.89), ("2024", 772.50), ("high", 772.95)],                  # m EGM2008
    "rusizi": [("normal", None), ("annual_max", None), ("record", None)],          # m3/s from rusizi_flows.json
    "rain": [("r0", None), ("r10", 10), ("r100", 100)],                             # return period, years
}
RUSIZI_FLOWS = LAB / "02_processed/hydrology/rusizi_flows.json"
LAKE_LEVELS = LAB / "02_processed/hydrology/lake_levels.json"


def matrix_run(lake: str, rusizi: str, rain: str) -> str:
    return f"ow_{lake}_{rusizi}_{rain}"


HEADLINE = {"s1": matrix_run("2024", "normal", "r10"),
            "s2": matrix_run("2024", "normal", "r100"),
            "s3": "ow_s3_benchmark"}
MATRIX = {f"o_{lk}_{rs}_{rn}": matrix_run(lk, rs, rn)
          for lk, _ in OUTLOOK["lake"] for rs, _ in OUTLOOK["rusizi"] for rn, _ in OUTLOOK["rain"]}
# scenario id -> run. A matrix cell that IS a headline scenario is listed once, under its headline id.
SCENARIOS = {**HEADLINE, **{k: v for k, v in MATRIX.items() if v not in HEADLINE.values()}}
# matrix cell (lake, rusizi, rain) -> scenario id, for the app's outlook selector
CELLS = {f"{lk}|{rs}|{rn}": next(k for k, v in SCENARIOS.items() if v == matrix_run(lk, rs, rn))
         for lk, _ in OUTLOOK["lake"] for rs, _ in OUTLOOK["rusizi"] for rn, _ in OUTLOOK["rain"]}
# Development only: BUJA_ALLOW_MISSING=1 builds a release from the runs that have finished (the app disables the other
# cells). package_data.py marks such a catalog, the tests fail on it and `make upload` refuses it.
PARTIAL = bool(os.environ.get("BUJA_ALLOW_MISSING"))
if PARTIAL:
    MISSING_RUNS = [r for r in SCENARIOS.values() if not (RUNS / r / "run.json").exists()]
    SCENARIOS = {k: v for k, v in SCENARIOS.items() if v not in MISSING_RUNS}
    CELLS = {c: s for c, s in CELLS.items() if s in SCENARIOS}
else:
    MISSING_RUNS = []

# Calibration status of the published SFINCS runs: the one place to change when a calibration is accepted.
# status: "none" (no run tuned against an observation), "partial" (only some part, say the lake edge, tested against
# observations) or "calibrated" (tuned on calibration events and scored on held-out events). The app reads this from
# validation.json, so its wording follows. "basis" says what was tested; "events" lists dated observations used.
# Only move off "none" once the held-out scores meet the thresholds agreed in docs/LIMITATIONS.md.
CALIBRATION = {
    "status": "none",
    "basis": "none: no observed flood was used to tune the model; drainage and inflow timing are assumed (drainage_and_inflow_rebuild.md)",
    "events": [],
    "metrics": None,
    "date": None,
}
MODEL_LABEL = {"none": "SFINCS 20 m", "partial": "SFINCS 20 m (partly calibrated)",
               "calibrated": "SFINCS 20 m (calibrated)"}


def load_buildings(columns: list[str] | None = None):
    """Open-data buildings inside the map area, with a stable 1-based id `bid` and area_m2.

    The map area is x 744-772 km, y 9607-9640 km (EPSG:32735): the model grid plus the southern Mairie, and from
    v20261202 Gatumba to the DR Congo border. Buildings whose representative point is outside Burundi are left out.
    building_layer.py and exposure.py both call this, so ids match.
    """
    import geopandas as gpd
    import numpy as np
    from shapely.geometry import box

    cols = sorted({"source", "height_m", *(columns or [])})
    b = gpd.read_file(BUILDINGS, columns=cols)
    bad = ~b["source"].isin(OPEN_SOURCES)
    assert not bad.any(), f"non-open building sources: {b.loc[bad, 'source'].value_counts().to_dict()}"
    area = box(*AOI)
    pts = b.geometry.representative_point()
    keep = pts.within(area).to_numpy() & pts.within(burundi()).to_numpy()
    b = b[keep].reset_index(drop=True)
    b.insert(0, "bid", np.arange(1, len(b) + 1, dtype="int64"))
    b["area_m2"] = b.geometry.area.round(1)
    return b


# ---- Flood lab ("Lab mode", from 2026-12): intervention runs for the northern plain --------------------------------
# The lab runs (lab scripts/flood/run_intervention_library.py) are NOT scenarios: they never enter SCENARIOS, the
# buildings' "k" string, the priority rank or the headline numbers. pipelines/lab.py packages them on their own into
# <dist>/lab/, with a separate buildings tileset for the lab box. Frames, flow, factors and the trace grid come from the
# lab's scripts/flood/export_lab_products.py (they need xarray / pyflwdir, which this venv does not carry).
LAB_PRODUCTS = LAB / "05_outputs/flood_lab"
# Buterere, Mutakura, Kinama, Carama, Kamenge, Cibitoke and the northern rivers up to the model's north edge
# (EPSG:32735). Entirely east of the Burundi / DR Congo border (x <= 748.5 km), so nothing in it is masked.
LAB_BOX = (755000, 9628000, 769000, 9640000)
# focus neighbourhoods: zone id -> name; pipelines/lab.py checks the names against rollups' zones (ids are stable).
LAB_FOCUS = {5: "Buterere", 28: "Mutakura", 20: "Kinama", 8: "Carama"}
LAB_STORMS = {"r10": 10, "r100": 100}          # yearly chance 1 in 10 / 1 in 100 (ERA5 6 h design depths, as S1 / S2)
# variant -> kind, the variant it is compared with, and whether it rests on an assumption that the app must flag
LAB_VARIANTS = {
    "x_base":     {"kind": "baseline", "vs": None, "assumption": False},
    "a_norivers": {"kind": "source", "vs": "x_base", "assumption": False},
    "a_nolocal":  {"kind": "source", "vs": "x_base", "assumption": False},
    "x_blocked":  {"kind": "risk", "vs": "x_base", "assumption": True},
    "x_drains":   {"kind": "intervention", "vs": "x_base", "assumption": True},
    "x_pond":     {"kind": "intervention", "vs": "x_base", "assumption": True},
    "x_park":     {"kind": "intervention", "vs": "x_base", "assumption": False},
    "x_bank":     {"kind": "intervention", "vs": "x_base", "assumption": False},
    "x_hills":    {"kind": "intervention", "vs": "x_base", "assumption": True},
    "x_growth":   {"kind": "risk", "vs": "x_base", "assumption": True},
    "x_pkg2":     {"kind": "package", "vs": "x_base", "assumption": True},
}


def lab_run(variant: str, storm: str) -> str:
    return f"{variant}_{storm}"


def round_people(n: float) -> int:
    """People are published rounded: to ten below 1,000, to a hundred above (HANDOFF rules)."""
    return int(round(n, -1)) if n < 1000 else int(round(n, -2))
