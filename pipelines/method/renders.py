"""3D stills of the method pages: the block model of the Ntahangwa RN5 crossing and the city view with S2 water.

    BUJA_LAB_DIR=... BUJA_TWIN_DIR=... ../buja_flood_forecast/scripts/labpy pipelines/method/renders.py WORKDIR [block|city|dry ...]

block  three stills of one 1.1 x 0.8 km block: ground, + buildings, + S2 peak water (run ow_2024_normal_r100). Ground is
       the 5 m drained elevation that the run's sub-grid read, so the water sits on the surface it was computed on.
city   the lower-city camera of the public twin with the same peak water. The twin's blend file is opened, never saved.
dry    reuses the twin's two dry stills of 2026-11-30 (no render).
Stills are rendered to WORKDIR and saved as WebP in web/public/docs/method/img/. No FABDEM, no satellite-traced
footprints. Blender must be on PATH or in BLENDER.
"""
import os
import shutil
import subprocess
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import rasterio
from PIL import Image
from rasterio.features import rasterize
from shapely.geometry import box

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent)]
from common import BUILDINGS, DEM, OPEN_SOURCES, RUNS, TWIN  # noqa: E402
from figures import IMG, LAKE_DEM, S, published_depth  # noqa: E402

SIZE = (1100, 800)
DRY = TWIN.parent / "servunt/website/handoff/twin/stage1"


def bridge():
    from common import EXPORTS
    b = gpd.read_file(EXPORTS / "critical_bridges.gpkg", fid_as_index=True).to_crs(32735).loc[3]
    assert b["road_ref"] == "RN5" and b["river"] == "Ntahangwa"
    return b.geometry.x, b.geometry.y


def class_value(d):
    """Depth classes of the public map (0.1 / 0.5 / 1.5 m) as 1, 2, 3."""
    return np.select([d >= 1.5, d >= 0.5, d >= 0.1], [3, 2, 1], 0)


def block_inputs(work):
    x, y = bridge()
    x, y = round(x / 20) * 20, round(y / 20) * 20
    w, s, e, n = x - SIZE[0] / 2, y - SIZE[1] / 2, x + SIZE[0] / 2, y + SIZE[1] / 2
    with rasterio.open(RUNS / S["s2"] / "inputs/elevation_5m_drainage.tif") as r:
        fine = r.read(1, window=rasterio.windows.from_bounds(w, s, e, n, r.transform))
    d, t = published_depth(S["s2"])
    win = rasterio.windows.from_bounds(w, s, e, n, t).round_offsets().round_lengths()
    d = d[win.toslices()]
    with rasterio.open(DEM) as r:
        ground = r.read(1, window=win)
    wt = rasterio.windows.transform(win, t)
    b = gpd.read_file(BUILDINGS, bbox=(w, s, e, n), columns=["source", "height_m"])
    assert b["source"].isin(OPEN_SOURCES).all()
    rings, base, high, cls, starts = [], [], [], [], [0]
    for g, hgt in zip(b.geometry, b["height_m"]):
        g = g.intersection(box(w + 1, s + 1, e - 1, n - 1)).simplify(0.4)
        for p in getattr(g, "geoms", [g]):
            if p.geom_type != "Polygon" or p.area < 12:
                continue
            m = rasterize([p], out_shape=d.shape, transform=wt, all_touched=True).astype(bool)
            c, r = (~wt) * p.representative_point().coords[0]
            pts = np.array(p.exterior.coords[:-1]) - (x, y)
            if p.exterior.is_ccw is False:
                pts = pts[::-1]
            rings.append(pts)
            starts.append(starts[-1] + len(pts))
            base.append(float(ground[int(r), int(c)]))
            high.append(float(hgt) if np.isfinite(hgt) and hgt > 0 else 3.5)
            cls.append(int(class_value(np.nanmax(np.where(m, np.nan_to_num(d), 0)))))
    np.savez(work / "block.npz", fine=fine, depth=np.nan_to_num(d), ground=ground, rings=np.concatenate(rings), starts=starts,
             base=base, high=high, cls=cls, size=SIZE, lake=LAKE_DEM)
    print(f"block at {x:.0f} {y:.0f}: ground {fine.min():.1f}-{fine.max():.1f} m, {len(base)} buildings, by class {np.bincount(cls, minlength=4)}")


def city_inputs(work):
    d, t = published_depth(S["s2"])
    d = np.nan_to_num(d[:, 800:])  # the twin covers x 752-772 km
    np.savez_compressed(work / "city.npz", depth=d.astype("float32"))


def webp(src, name, width, quality):
    img = Image.open(src)
    if img.mode == "RGBA":  # the block model is cut out: set it on the figure's paper
        img = Image.alpha_composite(Image.new("RGBA", img.size, (244, 246, 249, 255)), img)
    img = img.convert("RGB")
    img = img.resize((width, round(img.height * width / img.width)), Image.LANCZOS)
    img.save(IMG / name, "WEBP", quality=quality, method=6)
    print(f"  img/{name} {img.size} {(IMG / name).stat().st_size / 1000:.0f} kB")


def blender(mode, work):
    exe = os.environ.get("BLENDER") or shutil.which("blender") or "/Applications/Blender.app/Contents/MacOS/Blender"
    scene = [str(TWIN / "03_blender/bujumbura_public_twin.blend")] if mode == "city" else ["--factory-startup"]
    log = work / f"{mode}.log"
    with open(log, "w") as f:
        code = subprocess.run([exe, "-b", *scene, "--python-exit-code", "1", "-P", str(HERE / "renders_blender.py"), "--", mode, str(work),
                               str(TWIN / "scripts/blender")], stdout=f, stderr=subprocess.STDOUT).returncode
    if code:
        print(log.read_text()[-3000:])
        raise SystemExit(f"Blender failed on {mode}")


if __name__ == "__main__":
    work = Path(sys.argv[1])
    work.mkdir(parents=True, exist_ok=True)
    for mode in sys.argv[2:] or ("block", "city", "dry"):
        if mode == "block":
            block_inputs(work)
            blender("block", work)
            for i, k in enumerate(("ground", "buildings", "flood"), 1):
                webp(work / f"block-{k}.png", f"block-{i}-{k}.webp", 1200, 70)
        elif mode == "city":
            city_inputs(work)
            blender("city", work)
            webp(work / "city-flood.png", "blender-lower-city-s2.webp", 1080, 50)
        elif mode == "dry":
            webp(DRY / "overview.png", "blender-overview.webp", 1080, 55)
            webp(DRY / "ntahangwa_city.png", "blender-lower-city.webp", 1080, 50)
