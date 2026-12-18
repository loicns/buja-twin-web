"""Publish assessed, named facilities using the release's masked SFINCS depth grids."""

import argparse
import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import rasterio
from exactextract import exact_extract
from shapely.geometry import Point, Polygon, box

from common import EXPORTS, LAB, MODEL_BOUNDS, RUNS, burundi
from package_data import burundi_depth, release_land_grid

OSM = LAB / "01_raw/hydrography/osm"
OVERPASS = LAB / "01_raw/osm_overpass"
ATTRIBUTION = "© OpenStreetMap contributors (ODbL)"
# Reviewed named OSM features. IDs distinguish ways and nodes, even if their numeric identifiers coincide.
POLYGON_POIS = {
    "1713186": ("school", "campus", "École Internationale de Bujumbura"),
    "189031328": ("school", "campus", "Lycée du Saint-Esprit"),
    "995561196": ("clinic", "site", "Kira Hospital"),
    "784474638": ("clinic", "site", "CDS Buterere II"),
    "789912924": ("clinic", "site", "CDS Buterere I"),
}
POINT_POIS = {
    "2016886565": ("school", "point", "École Primaire Buterere I"),
    "2143925480": ("school", "point", "École Primaire Buterere II"),
    "2134880972": ("market", "point", "Marché de Buterere I"),
    "2143925444": ("market", "point", "Marché de Buterere II"),
    "5277795136": ("clinic", "point", "Centre de soin du Port de Bujumbura"),
}
BRIDGE_IDS = {
    1: "bridge-ntahangwa-mwezi", 2: "bridge-ntahangwa-rn3", 3: "bridge-ntahangwa-rn5",
    4: "bridge-muha-large", 5: "bridge-muha-liberte", 6: "bridge-kanyosha-rn3",
}


def pick_osm(path: str, ids: set[str], bounds: tuple) -> gpd.GeoDataFrame:
    rows = gpd.read_file(OSM / path, bbox=bounds, columns=["osm_id"])
    rows["osm_id"] = rows["osm_id"].astype(str)
    chosen = rows[rows["osm_id"].isin(ids)].set_index("osm_id")
    if set(chosen.index) != ids or not chosen.index.is_unique:
        raise ValueError(f"{path}: expected a unique mapping for each of {ids}")
    return chosen


def candidates() -> tuple[gpd.GeoDataFrame, dict[str, Point]]:
    bounds = tuple(gpd.GeoSeries([box(*MODEL_BOUNDS)], crs=32735).to_crs(4326).total_bounds)
    rows: list[dict] = []
    anchors: dict[str, Point] = {}

    def add(id_: str, name: str, category: str, kind: str, geom, at: Point | None = None) -> None:
        if geom.is_empty or not geom.is_valid:
            raise ValueError(f"{id_}: unusable mapped geometry")
        row = {"id": id_, "name": name, "category": category, "geometryType": kind,
               "source": ATTRIBUTION, "geometry": geom}
        rows.append(row)
        anchors[id_] = geom.representative_point() if at is None else at

    for path, registry in (("gis_osm_pois_a_free_1.shp", POLYGON_POIS), ("gis_osm_pois_free_1.shp", POINT_POIS)):
        pois = pick_osm(path, set(registry), bounds).to_crs(32735)
        for osm_id, (category, kind, name) in registry.items():
            add(f"osm-{'node' if kind == 'point' else 'area'}-{osm_id}", name, category, kind, pois.at[osm_id, "geometry"])

    airport = pick_osm("gis_osm_transport_a_free_1.shp", {"86783340"}, bounds).to_crs(32735)
    add("airport-bujumbura", "Aéroport international Melchior Ndadaye", "airport", "site", airport.at["86783340", "geometry"])
    port = next(e for e in json.loads((OVERPASS / "port.json").read_text())["elements"]
                if e["type"] == "way" and e["id"] == 46693149 and e.get("tags", {}).get("industrial") == "port")
    tower = next(e for e in json.loads((OVERPASS / "buterere.json").read_text())["elements"]
                 if e["type"] == "node" and e["id"] == 2134987230 and e.get("tags", {}).get("man_made") == "water_tower")
    extras = gpd.GeoSeries([Polygon([(v["lon"], v["lat"]) for v in port["geometry"]]), Point(tower["lon"], tower["lat"])],
                           crs=4326).to_crs(32735)
    add("port-bujumbura", "Port de Bujumbura", "port", "site", extras.iloc[0])
    add("water-buterere", "Château d’eau de Buterere", "water", "point", extras.iloc[1])

    bridges = gpd.read_file(EXPORTS / "critical_bridges.gpkg", fid_as_index=True).to_crs(32735)
    roads = gpd.read_file(OSM / "gis_osm_roads_free_1.shp", bbox=bounds, columns=["name", "ref", "bridge"]).to_crs(32735)
    roads = roads[roads["bridge"] != "T"]
    for fid, id_ in BRIDGE_IDS.items():
        bridge = bridges.loc[fid]
        at = bridge.geometry
        nearby = roads.iloc[roads.sindex.query(at.buffer(120), predicate="intersects")]
        same_name = nearby["name"].fillna("").str.casefold() == bridge["road_name"].casefold()
        ref = str(bridge["road_ref"] or "").replace(" ", "")
        same_ref = (nearby["ref"].fillna("").str.replace(" ", "") == ref) if ref else same_name
        # Assess road approaches in a ring around the crossing, excluding bridge-tagged segments and the crossing itself.
        ring = at.buffer(120).difference(at.buffer(45))
        geom = nearby[same_name | same_ref].geometry.union_all().intersection(ring).buffer(4).intersection(ring)
        if geom.is_empty and fid != 3:
            continue
        add(id_, bridge["name"], "bridge", "approach", geom, at)

    places = gpd.GeoDataFrame(rows, crs=32735).set_index("id")
    if not places.index.is_unique:
        raise ValueError("Facility identifiers must be unique")
    national_boundary = burundi()
    if any(not national_boundary.covers(anchors[id_]) for id_ in places.index):
        raise ValueError("A named facility lies outside Burundi")
    return places, anchors


def exposure(places: gpd.GeoDataFrame, file: Path) -> dict[str, dict]:
    areas = places[places.geometry.geom_type != "Point"]
    points = places[places.geometry.geom_type == "Point"]
    entries: dict[str, dict] = {}
    with rasterio.open(file) as src:
        source = areas.reset_index().rename(columns={"id": "place_id"})
        results = exact_extract(src, source, ["max", "count"], include_cols=["place_id"], output="pandas")
        for row in results.itertuples():
            if row.count <= 0 or not np.isfinite(row.max):
                entries[row.place_id] = {"coverage": "none", "depthM": None}
                continue
            total = areas.at[row.place_id, "geometry"].area / abs(src.transform.a * src.transform.e)
            coverage = "partial" if row.count < total * 0.999 else "full"
            entries[row.place_id] = {"coverage": coverage, "depthM": round(float(row.max), 5)}
        for id_, value in zip(points.index, src.sample([(p.x, p.y) for p in points.geometry], masked=True)):
            depth = value[0]
            entries[id_] = ({"coverage": "none", "depthM": None} if np.ma.is_masked(depth) or not np.isfinite(depth)
                            else {"coverage": "full", "depthM": round(float(depth), 5)})
    return entries


def write_json(path: Path, data: dict) -> None:
    staging = path.with_suffix(".tmp")
    staging.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n")
    staging.replace(path)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dist", required=True, type=Path)
    args = parser.parse_args()
    root = args.dist
    catalog_path = root / "catalog.json"
    catalog = json.loads(catalog_path.read_text())
    places, anchors = candidates()
    wgs84 = places.to_crs(4326)
    points = gpd.GeoSeries(anchors, crs=32735).to_crs(4326)
    result = {}
    for id_, row in wgs84.drop(columns="geometry").iterrows():
        point = points.at[id_]
        payload = {"id": id_, **row.to_dict(), "at": [round(point.x, 6), round(point.y, 6)], "scenarios": {}}
        if row["geometryType"] != "point":
            payload["bbox"] = [round(c, 6) for c in wgs84.at[id_, "geometry"].bounds]
        result[id_] = payload
    land = release_land_grid()
    for scenario in catalog["scenarios"]:
        key = scenario["id"]
        run = RUNS / scenario["run_id"]
        model = json.loads((run / "run.json").read_text())["model"]
        if model["status"] != 0 or model["domain"] != "w744":
            raise ValueError(f"{key}: incompatible or incomplete hydraulic run")
        masked = root / "tmp" / f"depth_{key}_bdi.tif"
        # Rebuild the masked source when creating the index for a standalone staged fixture.
        if not masked.exists():
            burundi_depth(run / "max_water_depth_10m.tif", masked, model["res_m"], land)
        for id_, values in exposure(places, masked).items():
            result[id_]["scenarios"][key] = values
    file = "exposure/places.json"
    (root / file).parent.mkdir(parents=True, exist_ok=True)
    write_json(root / file, {"version": catalog["version"], "places": list(result.values())})
    catalog["places"] = {"file": file}
    write_json(catalog_path, catalog)
    print(f"Wrote {len(result)} assessed facilities for {len(catalog['scenarios'])} scenarios")


if __name__ == "__main__":
    main()
