"""Checks on a built data release.  Run:  DIST=dist/v20261121 pytest -q pipelines/tests/test_dist.py"""
import io
import json
import os
import subprocess
from pathlib import Path

import numpy as np
import pytest

ROOT = Path(__file__).resolve().parents[2]


def _default_dist() -> Path:
    found = sorted((ROOT / "dist").glob("v*")) if (ROOT / "dist").exists() else []
    return found[-1] if found else ROOT / "dist/latest"


DIST = Path(os.environ.get("DIST", _default_dist()))


def catalog() -> dict:
    return json.loads((DIST / "catalog.json").read_text())


def pmtiles_files() -> list[Path]:
    return sorted((DIST / "pmtiles").glob("*.pmtiles"))


def _sids() -> list[str]:
    return [s["id"] for s in catalog()["scenarios"]]


def _outlook() -> bool:
    return "outlook" in catalog()  # from v20261202: the lake x Rusizi x rain matrix


def test_not_a_partial_development_build():
    """BUJA_ALLOW_MISSING=1 builds are for local testing only and must never be uploaded."""
    assert "partial_build_missing_runs" not in catalog(), catalog()["partial_build_missing_runs"]


def test_catalog_files_exist():
    cat = catalog()
    assert len(cat["scenarios"]) == (28 if _outlook() else 3)
    assert [s["id"] for s in cat["scenarios"]][:3] == ["s1", "s2", "s3"]
    for s in cat["scenarios"]:
        assert (DIST / s["tiles"]).is_file(), s["tiles"]
        assert (DIST / s["cog"]).is_file(), s["cog"]


@pytest.mark.parametrize("cog", sorted((DIST / "cog").glob("*.tif")), ids=lambda p: p.name)
def test_cogs_valid(cog):
    from rio_cogeo.cogeo import cog_validate

    ok, errors, _ = cog_validate(str(cog))
    assert ok, errors


@pytest.mark.parametrize("f", pmtiles_files(), ids=lambda p: p.name)
def test_pmtiles_verify(f):
    r = subprocess.run(["pmtiles", "verify", str(f)], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr


def test_all_expected_pmtiles_present():
    names = {p.stem for p in pmtiles_files()}
    expected = {"buildings", "context", "terrain", "hex", "zones", "canopy", "trees", *(f"depth_{s}" for s in _sids())}
    if "building_preview" in catalog():  # from v20261128
        expected |= {f"bprev_{s}" for s in _sids()}
    assert names == expected


def test_total_size_under_2gb():
    total = sum(p.stat().st_size for p in DIST.rglob("*") if p.is_file())
    assert total < 2 * 1024**3, f"{total / 1e9:.2f} GB"


def test_no_private_files():
    bad = [p for p in DIST.rglob("*") if p.name.startswith("CV_") or p.suffix in {".env", ".pem", ".pdf"}]
    assert not bad, bad


def _tiles(name: str):
    from pmtiles.reader import MmapSource, Reader, all_tiles

    with open(DIST / "pmtiles" / f"{name}.pmtiles", "rb") as f:
        get_bytes = MmapSource(f)  # a function (offset, length) -> bytes
        return list(all_tiles(get_bytes)), Reader(get_bytes).header()


def test_buildings_tiles_under_500kb():
    tiles, header = _tiles("buildings")
    assert header["min_zoom"] >= 13 and header["max_zoom"] <= 16
    biggest = max(len(data) for _, data in tiles)
    assert biggest < 500 * 1024, f"biggest buildings tile is {biggest / 1024:.0f} KB"


def test_terrain_decodes_to_real_elevation():
    """A terrarium tile must decode to Bujumbura's elevation range (lake 770 m up to ~1900 m)."""
    from PIL import Image

    tiles, header = _tiles("terrain")
    assert header["max_zoom"] == 14
    (z, x, y), data = next(t for t in tiles if t[0][0] == 12)
    rgb = np.asarray(Image.open(io.BytesIO(data)).convert("RGB")).astype("float64")
    elev = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
    assert 769.9 <= elev.min() and elev.max() <= 1900, (elev.min(), elev.max())


def test_depth_tiles_use_the_five_classes():
    from PIL import Image

    tiles, _ = _tiles("depth_s2")
    alphas = set()
    for _, data in tiles:
        a = np.asarray(Image.open(io.BytesIO(data)).convert("RGBA"))[..., 3]
        alphas |= set(np.unique(a).tolist())
    assert len(alphas & {150, 175, 195, 215, 235}) >= 4, alphas  # five navy-blue classes; a class may be absent in a mild scenario


def _first_tile(name: str, z: int) -> dict:
    import gzip

    import mapbox_vector_tile as mvt

    tiles, _ = _tiles(name)
    data = next(d for (tz, _, _), d in tiles if tz == z)
    try:
        data = gzip.decompress(data)
    except OSError:
        pass
    return mvt.decode(data)


def _all_tiles(name: str, z: int) -> list[dict]:
    import gzip

    import mapbox_vector_tile as mvt

    out = []
    for (tz, _, _), d in _tiles(name)[0]:
        if tz != z:
            continue
        try:
            d = gzip.decompress(d)
        except OSError:
            pass
        out.append(mvt.decode(d))
    return out


def test_building_tiles_carry_numeric_depths():
    feat = _first_tile("buildings", 15)["buildings"]["features"][0]
    assert isinstance(feat["id"], int)  # the GeoPackage fid, usable with MapLibre feature-state
    props = feat["properties"]
    for k in ("h", "a", "d_s1", "d_s2", "d_s3"):
        assert isinstance(props[k], (int, float)), (k, props)
    assert "people" not in props  # people are published per hex and neighbourhood only
    if _outlook():  # one depth class digit per scenario, in catalog order (kidx)
        assert isinstance(props["k"], str) and len(props["k"]) == len(_sids()) and set(props["k"]) <= set("012345"), props["k"]
        assert all(s["kidx"] == i for i, s in enumerate(catalog()["scenarios"]))


def test_hex_and_zone_tiles_have_people_and_rank():
    hx = _first_tile("hex", 12)["hex"]["features"][0]["properties"]
    assert {"buildings", "people", "p_s2", "priority", "rank_s2"} <= set(hx)
    assert "buildings_ge_0p5m_s2" in _first_tile("zones", 12)["zones"]["features"][0]["properties"]


def test_exposure_outputs_are_complete_and_consistent():
    import pandas as pd

    ex = DIST / "exposure"
    b = pd.read_parquet(ex / "exposure_buildings.parquet")
    assert len(b) > 200_000 and b["bid"].is_unique
    for s in _sids():
        assert b[f"d_{s}"].notna().all() and (b[f"d_{s}"] >= 0).all()
        assert ((b[f"c_{s}"] >= 2) == (b[f"d_{s}"] >= 0.5)).all()
    summary = json.loads((ex / "exposure_summary.json").read_text())
    assert summary["people_method"]["share_in_pixels_without_buildings"] < 0.05  # people lost to empty pixels
    assert abs(b["people"].sum() - summary["people_total"]) < 2
    top = pd.read_csv(ex / "top20_hexes.csv")
    assert len(top) == 20 and top["rank_s2"].is_monotonic_increasing and top["p_s2"].iloc[0] > 0


def test_catalog_describes_depth_and_vegetation_classes():
    cat = catalog()
    assert [c["min"] for c in cat["depth_classes"]] == [0.1, 0.5, 1.5, 3.0, 5.0]
    assert cat["vegetation"]["trees"] > 250_000 and len(cat["vegetation"]["canopy_classes"]) == 4


def test_tree_tiles_are_light_and_numeric():
    tiles, header = _tiles("trees")
    assert header["min_zoom"] >= 15
    assert max(len(d) for _, d in tiles) < 500 * 1024
    props = _first_tile("trees", 15)["trees"]["features"][0]["properties"]
    assert isinstance(props["h"], (int, float)) and isinstance(props["d"], (int, float))


def test_canopy_tiles_have_four_green_classes():
    from PIL import Image

    tiles, _ = _tiles("canopy")
    alphas = set()
    for _, data in tiles:
        alphas |= set(np.unique(np.asarray(Image.open(io.BytesIO(data)).convert("RGBA"))[..., 3]).tolist())
    assert len(alphas & {170, 190, 210, 230}) >= 3, alphas


def test_zones_have_unique_ids_bounds_and_canopy():
    """Neighbourhoods are keyed by id (two OSM places share a name), carry a fly-to box and a canopy share."""
    import pandas as pd

    z = pd.read_csv(DIST / "exposure" / "exposure_zones.csv")
    assert z["id"].is_unique and z["name"].is_unique
    w, s, e, n = catalog()["bounds_4326"]
    assert ((z["minx"] < z["maxx"]) & (z["miny"] < z["maxy"])).all()
    assert z["minx"].min() >= w - 0.1 and z["maxx"].max() <= e + 0.1 and z["miny"].min() >= s - 0.1 and z["maxy"].max() <= n + 0.1
    assert ((z["lon"] >= z["minx"]) & (z["lon"] <= z["maxx"]) & (z["lat"] >= z["miny"]) & (z["lat"] <= z["maxy"])).all()
    # cells outside the canopy mosaic (the Gatumba plain, from v20261202) carry no value rather than a false 0
    known = z["canopy_pct"].notna()
    assert known.sum() >= 45 and z.loc[known, "canopy_pct"].between(0, 100).all() and (z.loc[known, "trees_ha"] >= 0).all()
    assert "roughness_test_pct" not in z  # the GLO-30 clean runs read measured canopy, no synthetic block
    # each building sits in at most one neighbourhood, so the zone totals cannot exceed the city total
    assert z["buildings"].sum() <= json.loads((DIST / "exposure" / "exposure_summary.json").read_text())["buildings_total"]
    feats = [f for t in _all_tiles("zones", 12) for f in t["zones"]["features"]]
    assert all({"id", "name"} <= set(f["properties"]) for f in feats)
    assert any("canopy_pct" in f["properties"] for f in feats)   # absent (null) only on the Gatumba-plain cells


def test_building_preview_covers_z10_to_z13_and_is_light():
    """The zoomed-out building fabric: one small raster per scenario, handing over to the vector footprints at z14."""
    cat = catalog()
    if "building_preview" not in cat:
        pytest.skip("release before v20261128")
    from PIL import Image

    for sid, rel in cat["building_preview"]["files"].items():
        tiles, header = _tiles(Path(rel).stem)
        assert (header["min_zoom"], header["max_zoom"]) == (10, 13), sid
        assert (DIST / rel).stat().st_size < 3 * 1024**2, sid
        alphas = set()
        for _, data in tiles:
            alphas |= set(np.unique(np.asarray(Image.open(io.BytesIO(data)).convert("RGBA"))[..., 3]).tolist())
        assert max(alphas) == 255 and min(a for a in alphas if a) >= 20, (sid, min(alphas), max(alphas))


def test_licence_clean_sources():
    """From v20261128: GLO-30 terrain and runs only, open-data buildings only (no FABDEM, no satellite-traced parcels)."""
    import pandas as pd

    cat = catalog()
    assert "GLO-30" in cat.get("terrain", ""), cat.get("terrain")
    import sys

    sys.path.insert(0, str(ROOT / "pipelines"))
    from common import RUNS                      # the lab run behind each scenario must use licence-clean inputs

    for s in cat["scenarios"]:
        model = json.loads((RUNS / s["run_id"] / "run.json").read_text())["model"]
        sfx = "_nosat_w744.tif" if _outlook() else "_nosat.tif"   # the wider domain's files carry its key
        assert "glo30_morph" in model["dem"] and model["dem"].endswith(sfx), (s["run_id"], model["dem"])
        assert model["manning_file"].endswith(f"canopy_measured{sfx}"), (s["run_id"], model["manning_file"])
    b = pd.read_parquet(DIST / "exposure" / "exposure_buildings.parquet", columns=["source"])
    assert set(b["source"]) <= {"google_ai_extracted", "google_vrt", "default_3.5m"}, set(b["source"])
    text = " ".join(p.read_text(errors="ignore") for p in DIST.rglob("*.json"))
    assert "FABDEM" not in text and "verified_satellite_ai" not in text


def test_calibration_status_is_consistent():
    """validation.json says how far the model was tuned against observations; 'calibrated' needs evidence behind it."""
    cal = json.loads((DIST / "validation.json").read_text())["calibration"]
    if isinstance(cal, str):  # releases up to v20261128 carry a plain sentence, which only ever said "none"
        assert cal.startswith("none"), cal
        return
    assert cal["status"] in {"none", "partial", "calibrated"}, cal["status"]
    assert cal["basis"], "say what was tested"
    if cal["status"] == "none":
        assert not cal["events"] and cal["metrics"] is None, "status none but evidence listed: update the status"
    else:
        assert cal["events"] and cal["metrics"] and cal["date"], "partial/calibrated needs events, held-out metrics and a date"
    import sys

    models = {s["model"] for s in catalog()["scenarios"]}
    sys.path.insert(0, str(ROOT / "pipelines"))
    from common import MODEL_LABEL
    assert models == {MODEL_LABEL[cal["status"]]}, models


def test_outlook_matrix_is_complete_and_consistent():
    """From v20261202: 27 cells (3 lake x 3 Rusizi x 3 rain), each a finished wider-domain run; S1 and S2 are cells."""
    if not _outlook():
        pytest.skip("release before v20261202")
    cat = catalog()
    o = cat["outlook"]
    assert len(o["cells"]) == 27 and set(o["cells"].values()) <= set(_sids())
    assert o["cells"]["2024|normal|r10"] == "s1" and o["cells"]["2024|normal|r100"] == "s2"
    by = {s["id"]: s for s in cat["scenarios"]}
    for cell, sid in o["cells"].items():
        lake, rus, rain = cell.split("|")
        s = by[sid]
        assert s["drivers"] == {"lake": lake, "rusizi": rus, "rain": rain}, (sid, s["drivers"])
        assert abs(s["lake_stage_m_egm2008"] - next(d["m"] for d in o["drivers"]["lake"] if d["key"] == lake)) < 0.006
        assert abs(s["rusizi_m3s"] - next(d["m3s"] for d in o["drivers"]["rusizi"] if d["key"] == rus)) < 0.06
        assert (s["rain_mm"] == 0) == (rain == "r0")
    # more water in, more land wet: within each lake and rain, the Rusizi rows must not shrink the wet area
    for lake in ("mean", "2024", "high"):
        for rain in ("r0", "r10", "r100"):
            w = [by[o["cells"][f"{lake}|{r}|{rain}"]]["stats"]["wet_km2_gt_0p1m"] for r in ("normal", "annual_max", "record")]
            assert w[0] <= w[1] + 0.5 and w[1] <= w[2] + 0.5, (lake, rain, w)
    now = o["now"]
    assert now["rain"] == "not_forecast"  # the app never shows a rain forecast
    assert now["lake"]["row"] in {"mean", "2024", "high"}


def test_depth_is_published_for_burundi_only():
    """The model covers the DR Congo bank of the Rusizi; the published depth must stop at the border."""
    if not _outlook():
        pytest.skip("release before v20261202")
    import rasterio
    from pyproj import Transformer

    lon, lat = Transformer.from_crs(32735, 3857, always_xy=True).transform(745000, 9634000)   # DR Congo bank
    with rasterio.open(DIST / "cog/depth_o_high_record_r100.tif") as r:
        v = next(r.sample([(lon, lat)]))[0]
        assert v == r.nodata, v
    assert "Burundi only" in catalog()["published_area"]


def test_new_zones_are_appended_after_the_mairie():
    import pandas as pd

    z = pd.read_csv(DIST / "exposure" / "exposure_zones.csv").sort_values("id")
    if "group" not in z:
        pytest.skip("release before v20261202")
    mairie = z[z["group"] == "mairie"]
    assert len(mairie) == 45 and mairie["id"].max() == 45  # the published ids stay put
    assert "Gatumba" in set(z.loc[z["group"] == "gatumba_plain", "name"])
