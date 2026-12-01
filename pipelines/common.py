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
DEM = LAB / "02_processed/terrain/dem_glo30_morph_10m_nosat.tif"

# Buildings: OpenStreetMap footprints (source google_vrt / default_3.5m) + Google Open Buildings 2.5D
# (google_ai_extracted), with the satellite-traced parcels already removed. The lab's flood model used this layer.
BUILDINGS = LAB / "02_processed/buildings/bujumbura_buildings_3d_no_satai.shp"
OPEN_SOURCES = {"google_ai_extracted", "google_vrt", "default_3.5m"}
AOI = (751000, 9607000, 772000, 9640000)  # building area, EPSG:32735 (minx, miny, maxx, maxy)

# Rivers and streams: OpenStreetMap waterways (Geofabrik extract, ODbL)
WATERWAYS = TWIN / "01_raw/hydrography/osm/gis_osm_waterways_free_1.shp"

# The three headline scenarios: id -> SFINCS run folder. All three are GLO-30 "clean" runs: morph ground without
# satellite-traced footprints, measured canopy roughness (mannings_n_10m_canopy_measured_nosat.tif), GLO-90 inflows.
SCENARIOS = {"s1": "glo30morph_rain10_lake2024_clean",
             "s2": "glo30morph_rain100_lake2024_clean",
             "s3": "glo30morph_bench_cop_s4_clean"}

# Calibration status of the published SFINCS runs: the one place to change when a calibration is accepted.
# status: "none" (no run tuned against an observation), "partial" (only some part, say the lake edge, tested against
# observations) or "calibrated" (tuned on calibration events and scored on held-out events). The app reads this from
# validation.json, so its wording follows. "basis" says what was tested; "events" lists dated observations used.
# Only move off "none" once the held-out scores meet the thresholds agreed in docs/LIMITATIONS.md.
CALIBRATION = {
    "status": "none",
    "basis": "none: no observed flood was used to tune the model (phase5_overflood_diagnosis.md)",
    "events": [],
    "metrics": None,
    "date": None,
}
MODEL_LABEL = {"none": "SFINCS 20 m", "partial": "SFINCS 20 m (partly calibrated)",
               "calibrated": "SFINCS 20 m (calibrated)"}


def load_buildings(columns: list[str] | None = None):
    """Open-data buildings inside the map area, with a stable 1-based id `bid` and area_m2.

    The map area is the twin's building AOI, x 751-772 km, y 9607-9640 km (EPSG:32735), as in earlier releases: the
    20 x 20 km model grid plus the southern Mairie. building_layer.py and exposure.py both call this, so ids match.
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
    b = b[pts.within(area).to_numpy()].reset_index(drop=True)
    b.insert(0, "bid", np.arange(1, len(b) + 1, dtype="int64"))
    b["area_m2"] = b.geometry.area.round(1)
    return b
