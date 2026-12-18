"""Flood lab ("Lab mode"): package the lab's intervention runs for the northern plain into <dist>/lab/.

Run:  python pipelines/lab.py --dist dist/v2026MMDD      (after package_data.py, exposure.py and rollups.py)

The lab runs (lab scripts/flood/run_intervention_library.py) change one thing at a time against a baseline (the
published outlook cell "2024 lake, Rusizi annual max" re-run with flow output) at the 1-in-10 and 1-in-100 storms.
They are not scenarios: they never enter SCENARIOS, the buildings' "k" string, the priority rank or the headline
numbers. This step writes, for every finished lab run:

  cog/lab_<run>.tif            depth (Burundi only, open lake 0), like the scenario COGs
  tmp/lab_<run>_rgba.tif       classed depth -> pmtiles/lab_<run>.pmtiles (make_tiles.sh)
  cog/labdiff_<run>.tif        depth change against its baseline (m), only where either is >= 0.10 m
  tmp/labdiff_<run>_rgba.tif   drier (teal) / wetter (orange) classes -> pmtiles/labdiff_<run>.pmtiles
  tmp/labv_<id>_rgba.tif       value-encoded depth for the metre probe (cm = R * 256 + G) for the lab runs and S1-S3
                               -> pmtiles/labv_<id>.pmtiles
  tmp/lab_buildings.geojsonl   buildings in the lab box with one map depth-class digit (0-5) per lab run ("k", lab.json order)
                               and the height in metres ("h")
                               -> pmtiles/lab_buildings.pmtiles. No people per building, as everywhere.
  lab/lab.json                 runs, labels, what each changes, scorecards per focus neighbourhood and for the box,
                               source counterfactuals, ponds, and the paths of frames / flow / factors / trace
  lab/hex_lab.csv              per H3 cell in the box: buildings and people (rounded) at >= 0.5 m in every lab run
  lab/runs/<run>/, lab/trace/  copied from the lab's 05_outputs/flood_lab (export_lab_products.py)

With no finished lab run the step does nothing, so a release without the lab still builds.
"""
import argparse
import json
import shutil
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
from exactextract import exact_extract
from rasterio.features import rasterize
from shapely.geometry import box, mapping

from common import (DEM, LAB_BOX, LAB_FOCUS, LAB_PRODUCTS, LAB_STORMS, LAB_VARIANTS, RUNS, lab_run, load_buildings,
                    round_people)
from building_layer import EDGES as MAP_EDGES
from exposure import depth_class, lake_masked_depth
from package_data import LAKE_DEM_M, NODATA, burundi_depth, colourise, depth_stats, to_cog

# depth change classes (m): teal = drier, orange = wetter. Changes under 0.10 m are not shown (model noise).
DIFF_EDGES = [(-np.inf, -0.50, "#0f6e64", 225), (-0.50, -0.10, "#5fb3a4", 175),
              (0.10, 0.50, "#f2a65a", 185), (0.50, np.inf, "#d4500f", 230)]
WET = 0.10
STORM_LABEL = {"r10": {"fr": "1 chance sur 10 par an", "en": "1-in-10 chance a year"},
               "r100": {"fr": "1 chance sur 100 par an", "en": "1-in-100 chance a year"}}
# What each variant changes, in plain words. "caveat" is shown next to its numbers in the app and in the brief.
LABELS = {
    "x_base": {"fr": "Situation de référence", "en": "Baseline",
               "change": {"fr": "Drains tels que supposés dans la carte publiée, propres ; lac à 772,50 m ; Rusizi à son débit maximal annuel habituel.",
                          "en": "Drains as assumed in the published map, clean; lake at 772.50 m; Rusizi at its usual yearly peak."}},
    "a_norivers": {"fr": "Sans les rivières des collines", "en": "Without the hill rivers",
                   "change": {"fr": "Les rivières n'apportent rien : seule la pluie tombée sur la ville reste.",
                              "en": "The rivers bring nothing: only the rain that falls on the city is left."}},
    "a_nolocal": {"fr": "Sans la pluie sur la ville", "en": "Without rain on the city",
                  "change": {"fr": "La pluie ne tombe que sur les collines et arrive par les rivières.",
                             "en": "The rain falls only on the hills and arrives through the rivers."}},
    "x_blocked": {"fr": "Drains à moitié bouchés", "en": "Drains half blocked",
                  "change": {"fr": "Déchets et sable : les drains de rue et les collecteurs perdent la moitié de leur capacité.",
                             "en": "Waste and sand: street drains and collectors lose half their capacity."},
                  "caveat": {"fr": "Le réseau de drainage est supposé, pas relevé.", "en": "The drain network is assumed, not surveyed."}},
    "x_drains": {"fr": "Drains de rue étendus", "en": "More street drains",
                 "change": {"fr": "Des drains aussi le long des rues résidentielles, pas seulement des grands axes.",
                            "en": "Drains along residential streets too, not only the main roads."},
                 "caveat": {"fr": "Le réseau de drainage est supposé, pas relevé.", "en": "The drain network is assumed, not surveyed."}},
    "x_pond": {"fr": "Bassins de retenue en amont", "en": "Detention ponds upstream",
               "change": {"fr": "Des bassins retiennent le haut de la crue de certaines rivières avant la ville.",
                          "en": "Ponds hold back the top of the flood on some rivers before the city."},
               "caveat": {"fr": "Bassin simplifié (volume et débit de sortie), sans ouvrage dimensionné.",
                          "en": "Simplified pond (volume and outlet flow), not a designed structure."}},
    "x_park": {"fr": "Parc inondable", "en": "Retention park",
               "change": {"fr": "Un terrain bas abaissé de 1,5 m pour stocker l'eau.", "en": "Low ground lowered by 1.5 m to store water."}},
    "x_bank": {"fr": "Berge surélevée", "en": "Raised river bank",
               "change": {"fr": "Une digue de 1 m le long d'un tronçon de rivière. Regarder aussi où l'eau va ailleurs.",
                          "en": "A 1 m bank along a river reach. Also look at where the water goes instead."}},
    "x_hills": {"fr": "Conservation des sols sur les collines", "en": "Hillside soil and water conservation",
                "change": {"fr": "Les sols des bassins en amont absorbent davantage (numéro de courbe -8).",
                           "en": "Upstream soils soak up more (curve number -8)."},
                "caveat": {"fr": "Hypothèse sur l'effet des aménagements, non mesurée ici.",
                           "en": "An assumption about what the works achieve, not measured here."}},
    "x_growth": {"fr": "Croissance urbaine sans mesures", "en": "Urban growth, no measures",
                 "change": {"fr": "Plus de surfaces dures en amont (numéro de courbe +5).", "en": "More hard surfaces upstream (curve number +5)."},
                 "caveat": {"fr": "Hypothèse d'urbanisation, pas une projection.", "en": "A growth assumption, not a projection."}},
    "x_pkg2": {"fr": "Ensemble complet", "en": "Full package",
               "change": {"fr": "Drains étendus + bassins + parc inondable + conservation des sols.",
                          "en": "More drains + ponds + retention park + soil conservation."},
               "caveat": {"fr": "Combine plusieurs hypothèses.", "en": "Combines several assumptions."}},
}


def available() -> list[tuple[str, str, str]]:
    """(variant, storm, run_id) of every finished lab run, in LAB_VARIANTS order."""
    out = []
    for v in LAB_VARIANTS:
        for s in LAB_STORMS:
            rid = lab_run(v, s)
            f = RUNS / rid / "run.json"
            if f.exists():
                m = json.loads(f.read_text())["model"]
                if m.get("status") == 0 and m.get("domain") == "w744":
                    out.append((v, s, rid))
    return out


def write_like(path: Path, arr: np.ndarray, like: Path) -> None:
    with rasterio.open(like) as r:
        prof = r.profile
    prof.update(dtype="float32", nodata=NODATA, compress="deflate")
    with rasterio.open(path, "w", **prof) as o:
        o.write(arr.astype("float32"), 1)


def read(path: Path) -> np.ndarray:
    with rasterio.open(path) as r:
        return r.read(1).astype("float32")


def rgba_from_cog(cog: Path, dst: Path, paint) -> None:
    """paint(values, valid) -> uint8 (4, h, w); written as a tiled RGBA GeoTIFF on the COG's grid."""
    with rasterio.open(cog) as r:
        v = r.read(1).astype("float32")
        prof = r.profile
    rgba = paint(v, v != NODATA)
    prof.update(driver="GTiff", count=4, dtype="uint8", nodata=None, photometric="RGB", compress="deflate",
                tiled=True, blockxsize=512, blockysize=512)
    prof.pop("predictor", None)
    prof.pop("interleave", None)
    with rasterio.open(dst, "w", **prof) as o:
        o.write(rgba)
        o.colorinterp = [rasterio.enums.ColorInterp.red, rasterio.enums.ColorInterp.green,
                         rasterio.enums.ColorInterp.blue, rasterio.enums.ColorInterp.alpha]


def paint_diff(v: np.ndarray, ok: np.ndarray) -> np.ndarray:
    """Show changes of at least 10 cm; exactly -50 cm belongs to the strong decrease band."""
    rgba = np.zeros((4, *v.shape), dtype="uint8")
    for lo, hi, hexc, a in DIFF_EDGES:
        interval = (v > lo) & (v <= hi) if hi < 0 else (v >= lo) & (v < hi)
        m = ok & np.isfinite(v) & interval
        for b, val in enumerate([int(hexc[i:i + 2], 16) for i in (1, 3, 5)] + [a]):
            rgba[b][m] = val
    return rgba


def paint_value(v, ok):
    """cm = R * 256 + G (blue unused); alpha 255 where depth >= 0.05 m."""
    cm = np.clip(np.round(np.where(ok, v, 0) * 100), 0, 65535).astype("uint32")
    rgba = np.zeros((4, *v.shape), dtype="uint8")
    rgba[0], rgba[1] = (cm >> 8).astype("uint8"), (cm & 255).astype("uint8")
    rgba[3] = np.where(ok & (v >= 0.05), 255, 0).astype("uint8")
    return rgba


def zone_raster(zones: gpd.GeoDataFrame) -> np.ndarray:
    with rasterio.open(DEM) as r:
        return rasterize([(g, int(i)) for g, i in zip(zones.to_crs(32735).geometry, zones["id"])],
                         out_shape=r.shape, transform=r.transform, fill=0, dtype="int32")


def scorecard(b: pd.DataFrame, rid: str, base: str | None, wet: dict, ids) -> dict:
    """Numbers for one group of buildings (b) in run rid, against run base. Buildings are counts; people rounded."""
    c = b[f"c_{rid}"]
    s = {"buildings": int(len(b)),
         "buildings_ge_0p1m": int((c >= 1).sum()), "buildings_ge_0p5m": int((c >= 2).sum()),
         "buildings_ge_1p5m": int((c >= 3).sum()),
         "people_ge_0p5m": round_people(float(b.loc[c >= 2, "people"].sum())),
         "wet_km2_ge_0p1m": round(float(sum(wet[rid][0].get(i, 0) for i in ids)), 2),
         "wet_km2_ge_0p5m": round(float(sum(wet[rid][1].get(i, 0) for i in ids)), 2)}
    if base:
        cb = b[f"c_{base}"]
        out_ = (cb >= 2) & (c < 2)
        in_ = (cb < 2) & (c >= 2)
        s.update({"vs": base, "buildings_better": int((c < cb).sum()), "buildings_worse": int((c > cb).sum()),
                  "buildings_out_of_ge_0p5m": int(out_.sum()), "buildings_into_ge_0p5m": int(in_.sum()),
                  "people_out_of_ge_0p5m": round_people(float(b.loc[out_, "people"].sum())),
                  "people_into_ge_0p5m": round_people(float(b.loc[in_, "people"].sum()))})
    return s


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", required=True)
    dist = Path(ap.parse_args().dist)
    runs = available()
    if not runs:
        print("lab: no finished lab run, nothing to package")
        return
    rids = [r for _, _, r in runs]
    have = set(rids)
    for v, s, rid in runs:
        vs = LAB_VARIANTS[v]["vs"]
        assert vs is None or lab_run(vs, s) in have, f"{rid} needs its baseline {lab_run(vs, s)}"
    (dist / "tmp").mkdir(parents=True, exist_ok=True)
    lab = dist / "lab"
    lab.mkdir(exist_ok=True)

    # ---- depth, value tiles, differences ----
    bdi, stats = {}, {}
    for _, _, rid in runs:
        src = dist / f"tmp/lab_{rid}_bdi.tif"
        burundi_depth(RUNS / rid / "max_water_depth_10m.tif", src)
        bdi[rid] = src
        cog = dist / f"cog/lab_{rid}.tif"
        to_cog(src, cog, "nearest")
        colourise(cog, dist / "cog/dem_10m.tif", dist / f"tmp/lab_{rid}_rgba.tif")
        rgba_from_cog(cog, dist / f"tmp/labv_{rid}_rgba.tif", paint_value)
        stats[rid] = depth_stats(src)
    for sid in ("s1", "s2", "s3"):                     # the metre probe also works on the three headline storms
        rgba_from_cog(dist / f"cog/depth_{sid}.tif", dist / f"tmp/labv_{sid}_rgba.tif", paint_value)
    for v, s, rid in runs:
        vs = LAB_VARIANTS[v]["vs"]
        if not vs:
            continue
        a, b0 = read(bdi[rid]), read(bdi[lab_run(vs, s)])
        valid = (a != NODATA) & (b0 != NODATA)
        a0, bb = np.where(valid, a, 0), np.where(valid, b0, 0)
        delta = np.where(valid & (np.maximum(a0, bb) >= WET), a0 - bb, NODATA)
        tmp = dist / f"tmp/labdiff_{rid}_utm.tif"
        write_like(tmp, delta, bdi[rid])
        cog = dist / f"cog/labdiff_{rid}.tif"
        to_cog(tmp, cog, "nearest")
        rgba_from_cog(cog, dist / f"tmp/labdiff_{rid}_rgba.tif", paint_diff)
        d = delta[delta != NODATA]
        stats[rid]["change_km2"] = {"drier_ge_0p1m": round(float((d <= -0.10).sum()) * 1e-4, 2),
                                    "wetter_ge_0p1m": round(float((d >= 0.10).sum()) * 1e-4, 2)}

    # ---- wet area per neighbourhood (land, Burundi) ----
    zones = gpd.read_file(dist / "exposure/zones.geojson")
    for zid, name in LAB_FOCUS.items():
        got = zones.loc[zones["id"] == zid, "name"]
        assert len(got) == 1 and got.iloc[0] == name, f"zone {zid} is {list(got)}, expected {name}"
    zr = zone_raster(zones)
    with rasterio.open(DEM) as r:
        land = r.read(1) > LAKE_DEM_M
        px_km2 = abs(r.transform.a * r.transform.e) / 1e6
        bx0 = int((LAB_BOX[0] - r.transform.c) / r.transform.a)
        bx1 = int((LAB_BOX[2] - r.transform.c) / r.transform.a)
        by0 = int((r.transform.f - LAB_BOX[3]) / -r.transform.e)
        by1 = int((r.transform.f - LAB_BOX[1]) / -r.transform.e)
    inbox = np.zeros_like(land)
    inbox[by0:by1, bx0:bx1] = True
    zr = np.where(inbox & (zr == 0), -1, zr)          # -1 = in the box but in no neighbourhood
    wet = {}
    for rid in rids:
        d = read(bdi[rid])
        out = []
        for thr in (0.10, 0.50):
            m = land & (d >= thr) & (d != NODATA) & inbox
            ids, n = np.unique(zr[m], return_counts=True)
            out.append({int(i): float(c) * px_km2 for i, c in zip(ids, n)})
        wet[rid] = out

    # ---- buildings in the box ----
    b = load_buildings()
    rep = b.geometry.representative_point()
    b = b[rep.within(box(*LAB_BOX)).to_numpy()].reset_index(drop=True)
    for rid in rids:
        with lake_masked_depth(RUNS / rid / "max_water_depth_10m.tif") as mem, mem.open() as ds:
            z = exact_extract(ds, b[["bid", "geometry"]], ["max"], include_cols=["bid"], output="pandas")
        b = b.merge(z.rename(columns={"max": f"d_{rid}"}), on="bid", how="left")
        b[f"d_{rid}"] = b[f"d_{rid}"].fillna(0).clip(lower=0)
        b[f"c_{rid}"] = depth_class(b[f"d_{rid}"])
    ex = pd.read_parquet(dist / "exposure/exposure_buildings.parquet", columns=["bid", "people", "h3"])
    b = b.merge(ex, on="bid", how="left")
    b["people"] = b["people"].fillna(0.0)
    pts = gpd.GeoDataFrame(b[["bid"]], geometry=b.geometry.representative_point(), crs=b.crs).to_crs(4326)
    j = gpd.sjoin(pts, zones[["id", "geometry"]], predicate="within", how="left")
    b["zone"] = j.groupby(level=0)["id"].first().reindex(b.index)

    # buildings tileset: one class digit per lab run, in lab.json order
    # and its height for 3D (h, metres, as in buildings.pmtiles); no people per building, as everywhere
    # digits are the map's depth classes (0 dry, 1-5 as catalog depth_classes), as in buildings.pmtiles' "k"
    cls = np.stack([np.searchsorted(MAP_EDGES, b[f"d_{r}"].to_numpy(), side="right") for r in rids], axis=1)
    lb = gpd.GeoDataFrame(b[["bid"]].assign(k=["".join(map(str, row)) for row in cls],
                                            h=(b["height_m"].fillna(3) * 2).round() / 2),
                          geometry=b.geometry, crs=b.crs).to_crs(4326)
    with open(dist / "tmp/lab_buildings.geojsonl", "w") as f:
        for bid, k, hh, g in zip(lb["bid"], lb["k"], lb["h"], lb.geometry):
            f.write(json.dumps({"type": "Feature", "id": int(bid), "properties": {"k": k, "h": float(hh)},
                                "geometry": mapping(g)}) + "\n")

    # ---- scorecards ----
    groups = {"box": (b, [i for i in np.unique(zr[inbox]) if i != 0])}
    for zid in LAB_FOCUS:
        groups[f"z{zid}"] = (b[b["zone"] == zid], [zid])
    score = {g: {} for g in groups}
    for v, s, rid in runs:
        vs = LAB_VARIANTS[v]["vs"]
        for g, (bg, ids) in groups.items():
            score[g][rid] = scorecard(bg, rid, lab_run(vs, s) if vs else None, wet, ids)

    hexes = b.dropna(subset=["h3"]).groupby("h3")
    hx = pd.DataFrame({"buildings": hexes["bid"].count()})
    for rid in rids:
        hx[f"n_{rid}"] = hexes[f"c_{rid}"].apply(lambda c: int((c >= 2).sum()))
        hx[f"p_{rid}"] = [round_people(float(x)) for x in
                          b.assign(_p=np.where(b[f"c_{rid}"] >= 2, b["people"], 0.0)).groupby("h3")["_p"].sum().reindex(hx.index)]
    hx.reset_index().to_csv(lab / "hex_lab.csv", index=False)

    # ---- products from the lab (frames, flow, factors, trace) ----
    products = {}
    if (LAB_PRODUCTS / "trace/trace.json").exists():
        shutil.copytree(LAB_PRODUCTS / "trace", lab / "trace", dirs_exist_ok=True)
    for rid in rids:
        p = LAB_PRODUCTS / "runs" / rid
        if (p / "frames.json").exists():
            shutil.copytree(p, lab / "runs" / rid, dirs_exist_ok=True)
            products[rid] = {"frames": f"lab/runs/{rid}/frames.json", "factors": f"lab/runs/{rid}/factors.json"}

    # ---- lab.json ----
    focus = []
    for zid, name in LAB_FOCUS.items():
        z = zones[zones["id"] == zid].iloc[0]
        focus.append({"id": zid, "key": f"z{zid}", "name": name, "bbox_4326": [round(x, 5) for x in z.geometry.bounds]})
    J = {"version": 1, "box_utm": list(LAB_BOX), "box_4326": [round(x, 5) for x in
                                                               gpd.GeoSeries([box(*LAB_BOX)], crs=32735).to_crs(4326).total_bounds],
         "focus": focus, "storms": {k: {"rain_T_yr": t, "label": STORM_LABEL[k]} for k, t in LAB_STORMS.items()},
         "note": {"fr": "Expériences modélisées, non calibrées : comparer les changements, pas les hauteurs exactes. Pas une prévision.",
                  "en": "Modelled experiments, not calibrated: compare the changes, not exact depths. Not a forecast."},
         "trace": "lab/trace/trace.json" if (lab / "trace/trace.json").exists() else None,
         "buildings": {"tiles": "pmtiles/lab_buildings.pmtiles", "k_order": rids},
         "variants": {v: {**LAB_VARIANTS[v], **LABELS[v]} for v in dict.fromkeys(v for v, _, _ in runs)},
         "runs": [], "scorecards": score}
    for i, (v, s, rid) in enumerate(runs):
        meta = json.loads((RUNS / rid / "run.json").read_text())
        J["runs"].append({"id": rid, "variant": v, "storm": s, "kidx": i,
                          "vs": lab_run(LAB_VARIANTS[v]["vs"], s) if LAB_VARIANTS[v]["vs"] else None,
                          "rain_mm": meta["forcing"]["rain_mm"], "lake_stage_m_egm2008": meta["forcing"]["lake_stage_m_egm2008"],
                          "rusizi_m3s": meta["forcing"].get("rusizi_m3s"),
                          "drainage": {k: meta.get("drainage", {}).get(k) for k in ("channels", "collectors", "blockage")},
                          "interventions": meta.get("interventions"),
                          "tiles": f"pmtiles/lab_{rid}.pmtiles", "cog": f"cog/lab_{rid}.tif",
                          "value_tiles": f"pmtiles/labv_{rid}.pmtiles",
                          "diff_tiles": f"pmtiles/labdiff_{rid}.pmtiles" if LAB_VARIANTS[v]["vs"] else None,
                          "diff_cog": f"cog/labdiff_{rid}.tif" if LAB_VARIANTS[v]["vs"] else None,
                          "stats": stats[rid], "settling": meta.get("settling"), **products.get(rid, {})})
    J["headline_value_tiles"] = {sid: f"pmtiles/labv_{sid}.pmtiles" for sid in ("s1", "s2", "s3")}
    J["diff_classes"] = [{"min": None if lo == -np.inf else lo, "max": None if hi == np.inf else hi, "colour": c}
                         for lo, hi, c, _ in DIFF_EDGES]
    (lab / "lab.json").write_text(json.dumps(J, indent=1) + "\n")
    cat = json.loads((dist / "catalog.json").read_text())
    cat["lab"] = {"file": "lab/lab.json", "runs": len(runs)}
    (dist / "catalog.json").write_text(json.dumps(cat, indent=2) + "\n")
    print(json.dumps({g: {r: {k: v for k, v in sc.items() if k in ("buildings_ge_0p5m", "people_ge_0p5m",
                                                                      "buildings_out_of_ge_0p5m", "buildings_into_ge_0p5m")}
                          for r, sc in d.items()} for g, d in score.items() if g in ("box", "z5")}, indent=1))


if __name__ == "__main__":
    main()
