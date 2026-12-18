"""Zoomed-out building preview: the real footprints as a light raster "city fabric", one per scenario.

Why a raster: individual footprints cannot be drawn honestly below zoom 14. At z13 tippecanoe already keeps only about
half of the buildings (densest dropped to stay under the tile size limit) and z12 would keep far fewer, so the
city would look sparse and patchy, and fill-extrusion of so many polygons is heavy. A raster built from every footprint
keeps the real texture of the city at a fixed, tiny cost, drapes on the 3D terrain for free, and hands over to the
vector footprints at zoom 14, where their tiles are complete.

Each z13 pixel (about 19 m) is computed from a 4 x 4 supersample (about 4.8 m) of the footprints:
  colour = the depth palette class of the deepest water under any building in the pixel (dry: warm grey), the same
           rule as the vector buildings ("highest water under the footprint");
  alpha  = building coverage of the pixel, so dense areas read darker than scattered houses.
Zoom 12 to 10 are 2 x 2 averages. Output: pmtiles/bprev_<scenario>.pmtiles, and catalog.json "building_preview".

Run:  python pipelines/building_preview.py --dist dist/v20261128     (after exposure.py; needs gdal_translate,
      gdaladdo and the pmtiles CLI on PATH)
"""
import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
import pandas as pd
import rasterio
from common import SCENARIOS, load_buildings
from rasterio.features import rasterize
from rasterio.transform import from_origin

ORIGIN = 20037508.342789244                                  # Web Mercator half-width
Z = 13
PX = 2 * ORIGIN / (256 * 2**Z)                               # z13 pixel, about 19.1 m
SS = 4                                                       # supersampling per axis


def rgb(h: str) -> tuple[int, int, int]:
    return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))  # type: ignore[return-value]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", required=True)
    dist = Path(ap.parse_args().dist)
    cat_path = dist / "catalog.json"
    cat = json.loads(cat_path.read_text())
    depth_classes = cat["depth_classes"]
    edges = [entry["min"] for entry in depth_classes]
    colors = ["#cfccc4", *(entry["colour"] for entry in depth_classes)]
    tmp = dist / "tmp"
    tmp.mkdir(parents=True, exist_ok=True)

    # the same open-data buildings, with the same ids, as building_layer.py and exposure.py (no satellite-traced parcels)
    g = load_buildings().set_index("bid").to_crs(3857)
    e = pd.read_parquet(dist / "exposure/exposure_buildings.parquet", columns=["bid", *[f"d_{s}" for s in SCENARIOS]]).set_index("bid")
    assert len(e) == len(g) and e.index.is_unique
    e = e.loc[g.index]

    # grid snapped to the z13 tile pixels, so the tiles are cut without resampling
    w, s, east, n = g.total_bounds
    col0, row0 = np.floor((w + ORIGIN) / PX), np.floor((ORIGIN - n) / PX)
    col1, row1 = np.ceil((east + ORIGIN) / PX), np.ceil((ORIGIN - s) / PX)
    width, height = int(col1 - col0), int(row1 - row0)
    x0, y0 = -ORIGIN + col0 * PX, ORIGIN - row0 * PX
    fine = from_origin(x0, y0, PX / SS, PX / SS)
    coarse = from_origin(x0, y0, PX, PX)

    files, info = {}, {}
    for sid in SCENARIOS:
        cls = np.digitize(e[f"d_{sid}"].fillna(0).to_numpy(), edges) + 1  # 1 = dry ... 6 = over 5 m
        order = np.argsort(cls, kind="stable")                          # deeper burns last, so it wins
        burned = rasterize(((geom, int(c)) for geom, c in zip(g.geometry.to_numpy()[order], cls[order])),
                           out_shape=(height * SS, width * SS), transform=fine, fill=0, dtype="uint8")
        blocks = burned.reshape(height, SS, width, SS)
        top = blocks.max(axis=(1, 3))
        cover = (blocks > 0).mean(axis=(1, 3))
        rgba = np.zeros((4, height, width), dtype="uint8")
        for k, h in enumerate(colors, start=1):
            m = top == k
            for b, v in enumerate(rgb(h)):
                rgba[b][m] = v
        on = top > 0
        rgba[3][on] = np.round(90 + 165 * cover[on]).astype("uint8")

        tif, mbt, pm = tmp / f"bprev_{sid}.tif", tmp / f"bprev_{sid}.mbtiles", dist / "pmtiles" / f"bprev_{sid}.pmtiles"
        prof = {"driver": "GTiff", "width": width, "height": height, "count": 4, "dtype": "uint8", "crs": "EPSG:3857",
                "transform": coarse, "compress": "deflate", "tiled": True, "blockxsize": 512, "blockysize": 512, "photometric": "RGB"}
        with rasterio.open(tif, "w", **prof) as o:
            o.write(rgba)
            o.colorinterp = [rasterio.enums.ColorInterp.red, rasterio.enums.ColorInterp.green,
                             rasterio.enums.ColorInterp.blue, rasterio.enums.ColorInterp.alpha]
        mbt.unlink(missing_ok=True)
        subprocess.run(["gdal_translate", "-q", "-of", "MBTILES", "-co", "TILE_FORMAT=PNG", "-co", "ZOOM_LEVEL_STRATEGY=AUTO",
                        str(tif), str(mbt)], check=True)
        subprocess.run(["gdaladdo", "-q", "-r", "average", str(mbt), "2", "4", "8"], check=True)  # z12, z11, z10
        subprocess.run(["pmtiles", "convert", str(mbt), str(pm)], check=True, capture_output=True)
        # intermediates: only the PMTiles are part of the release
        tif.unlink()
        mbt.unlink()
        files[sid] = f"pmtiles/{pm.name}"
        info[sid] = {"pixels_with_buildings": int(on.sum()), "kb": round(pm.stat().st_size / 1024)}

    cat = json.loads(cat_path.read_text())
    cat["building_preview"] = {"files": files, "min_zoom": 10, "max_zoom": Z, "pixel_m": round(PX, 2),
                               "colour": "deepest water under any building in the pixel; dry = warm grey",
                               "alpha": "building coverage of the pixel"}
    cat_path.write_text(json.dumps(cat, indent=2) + "\n")
    print(json.dumps(info))


if __name__ == "__main__":
    main()
