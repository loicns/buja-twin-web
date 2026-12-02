"""Write the buildings GeoJSON lines for tippecanoe: footprint + the few attributes the app needs.

Includes the flood depths d_s1..d_s3 (metres) when exposure/exposure_buildings.parquet exists, and from v20261202 "k":
one character per scenario, in catalog order (catalog.json "kidx"), giving the building's depth class in that scenario:
0 dry (< 0.1 m), 1 to 5 the five depth classes of package_data.py. 28 numbers per building would weigh several times
more in the tiles; the app reads a class with MapLibre's "slice".
People per building are NOT published: people are shown per H3 hex and neighbourhood only.

Run:  python pipelines/building_layer.py --dist dist/v20261122 --out dist/v20261122/tmp/buildings.geojsonl
"""
import argparse
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd

from common import HEADLINE, SCENARIOS, load_buildings

EDGES = [0.10, 0.50, 1.50, 3.00, 5.00]  # package_data.py


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()

    g = load_buildings()  # open data only: OSM + Google Open Buildings (common.py)
    out = gpd.GeoDataFrame({"id": g["bid"].to_numpy(),
                            "h": (np.round(g["height_m"].fillna(3) * 2) / 2).to_numpy(),   # 0.5 m steps
                            "a": np.round(g["area_m2"]).astype("int32").to_numpy()},
                           geometry=g.geometry.to_numpy(), crs=g.crs)
    exp = Path(a.dist) / "exposure/exposure_buildings.parquet"
    if exp.exists():
        e = pd.read_parquet(exp, columns=["bid", *[f"d_{s}" for s in SCENARIOS]]).set_index("bid")
        assert len(e) == len(out) and e.index.is_unique
        e = e.loc[out["id"]]
        for s in HEADLINE:
            out[f"d_{s}"] = e[f"d_{s}"].to_numpy().round(2)
        cls = np.stack([np.searchsorted(EDGES, e[f"d_{s}"].to_numpy(), side="right") for s in SCENARIOS], axis=1)
        out["k"] = ["".join(map(str, row)) for row in cls]
    # GeoJSON lines, not FlatGeobuf: tippecanoe reads FlatGeobuf integers as strings and renumbers features
    out.to_crs(4326).to_file(a.out, driver="GeoJSONSeq")
    print("wrote", len(out), "buildings", list(out.columns))


if __name__ == "__main__":
    main()
