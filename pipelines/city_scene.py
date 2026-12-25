"""Package the bounded public twin in EPSG:32735 for the interactive city viewer.

Run with .venv/bin/python pipelines/city_scene.py --dist dist/v20261217.
Blender's pre-rotation frame uses E-760000, N-9630000 and H-770. The
browser uses east, up, south. Use the web footprint registry for identity.
On the Gatumba plain, open footprints missing from that registry are added for
display, with ids above its maximum. Exposure and the data release ignore them.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import tempfile
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import rasterio
import shapely
from common import (
    ADMIN,
    BUILDINGS_OPEN,
    DEM,
    HEADLINE,
    LAB,
    MODEL_BOUNDS,
    RUNS,
    TWIN,
    burundi_mask,
    load_buildings,
)
from package_data import active_grid
from PIL import Image
from rasterio.features import rasterize
from rasterio.transform import from_bounds
from rasterio.warp import transform_bounds
from rollups import neighbourhood_zones

WEST, SOUTH, EAST, NORTH = MODEL_BOUNDS
HEIGHT, WIDTH = 1000, 1400
BG = TWIN / "exports/blender_public_twin"
STRIDE = 20
ORIGIN = 770
TILE = 2000
COVER_SIZE = (4096, 2926)
# Gap fill, in order of priority. The layer's OpenStreetMap and Google 2.5D raster
# footprints are left out: the registry already holds them.
GAP_SOURCES = ("google_v3", "microsoft")
MAX_OVERLAP = 0.30  # same rule as the twin's build_open_buildings.py
ASPHALT_RGB = (26, 36, 51)
MAIN_ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary"}
ROAD_WIDTHS = {
    "motorway": 18,
    "trunk": 17,
    "primary": 15,
    "secondary": 12,
    "tertiary": 9,
    "residential": 6,
    "unclassified": 6,
    **{f"{kind}_link": 7 for kind in MAIN_ROADS},
}


def road_surfaces(directory: Path) -> dict[str, str]:
    """Join the local Overpass site extracts to Geofabrik by OSM way ID."""
    surfaces = {}
    for source in sorted(directory.glob("*.json")):
        for feature in json.loads(source.read_bytes())["elements"]:
            tags = feature.get("tags", {})
            if feature["type"] == "way" and tags.get("highway") and tags.get("surface"):
                surfaces[str(feature["id"])] = tags["surface"]
    return surfaces


def is_asphalt(road_class: str, surface: str | None) -> bool:
    """Use the Blender main-road material only where OSM has no surface tag."""
    if surface and surface.strip():
        return surface.strip().lower() in {"asphalt", "paved"}
    return road_class.removesuffix("_link") in MAIN_ROADS


def ribbon_mask(
    data: gpd.GeoDataFrame,
    widths: dict[str, float],
    minimum: float,
    *,
    solid: bool = False,
) -> np.ndarray:
    """Rasterize widths in metres, retaining partial coverage on the outer edges."""
    if data.empty:
        return np.zeros(COVER_SIZE[::-1], dtype="uint8")
    widths_m = data.fclass.map(widths).fillna(minimum).to_numpy()
    order = np.argsort(widths_m)
    widths_m = widths_m[order]
    paths = data.geometry.to_numpy()[order]
    polygons = shapely.buffer(paths, widths_m / 2, quad_segs=2 if solid else 1)
    # Asphalt has a solid core even on narrow streets. Preserve the existing
    # width-dependent opacity for earth roads and waterways.
    scale = 4 if solid else 2
    width, height = (dim * scale for dim in COVER_SIZE)
    values = (
        np.full(len(paths), 255, dtype="uint8")
        if solid
        else ((widths_m * 13).clip(100, 255).astype("uint8"))
    )
    mask = rasterize(
        zip(polygons, values, strict=True),
        out_shape=(height, width),
        transform=from_bounds(*MODEL_BOUNDS, width, height),
        dtype="uint8",
    )
    return np.asarray(Image.fromarray(mask).resize(COVER_SIZE, Image.Resampling.BOX))


def packed(out: Path, key: str, data: bytes) -> None:
    (out / f"scene-{key}.gz").write_bytes(gzip.compress(data, compresslevel=5, mtime=0))


def land_grid() -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    with rasterio.open(DEM) as src:
        if (
            src.crs.to_epsg() != 32735
            or src.shape != (HEIGHT * 2, WIDTH * 2)
            or tuple(src.bounds) != MODEL_BOUNDS
        ):
            raise ValueError("Expected w744 north-first 10 m public ground")
        metres = src.read(1)
        if (
            not np.isfinite(metres).all()
            or metres.min() < ORIGIN
            or metres.max() > 3000
        ):
            raise ValueError("Unexpected ground elevations")
        water = metres <= 770.01
        active = active_grid(RUNS / HEADLINE["s2"], src.shape, 2)
        country = burundi_mask(src.transform, src.shape)
        valid = (active & country & ~water).reshape(HEIGHT, 2, WIDTH, 2).any((1, 3))
    return metres, valid, country


def terrain(out: Path, raw: np.ndarray, eligible: np.ndarray) -> None:
    """Use averaged terrain posts for display. Inspections always read the model grid."""
    h = (raw - ORIGIN).reshape(HEIGHT, 2, WIDTH, 2).mean((1, 3))
    levels = np.rint(h * 20).astype("<u2")
    if levels.max() >= 32768:
        raise ValueError("Display height overflow")
    levels[eligible] |= 32768
    packed(out, "ground", levels.tobytes())
    # A distant non-pickable surface preserves the skyline at oblique camera angles.
    back = np.load(BG / "terrain_backdrop_z.npy")[::2, ::2]
    if back.shape != (381, 401) or not np.isfinite(back).all():
        raise ValueError("Unexpected geographic twin backdrop")
    packed(out, "skyline", (np.maximum(0, back) * 10).round().astype("<u2").tobytes())


def trees(out: Path, country: np.ndarray) -> np.ndarray:
    """Measured 1 m Meta/WRI canopy from the same file as the Blender public twin."""
    with np.load(BG / "trees.npz") as tree:
        x = tree["x"] + (760000 - WEST)
        z = (NORTH - 9630000) - tree["y"]
        height, size = tree["h"], tree["d"]
        valid = (x >= 0) & (z >= 0) & (x < WIDTH * STRIDE) & (z < HEIGHT * STRIDE)
        samples = np.asarray([x, z, height, size]).T[valid]
    ix = (samples[:, :2] / 10).astype(int)
    samples = samples[country[ix[:, 1], ix[:, 0]]]
    tile = (samples[:, 1] // TILE) * 14 + samples[:, 0] // TILE
    # Trees have their centres on a metre grid offset by 0.5 m.
    samples = samples[np.lexsort((-samples[:, 2], tile))]
    quant = np.rint(samples * [2, 2, 10, 10]).astype("<u2")
    packed(out, "trees", quant.tobytes())
    return samples


def support(polys: np.ndarray, eligible: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Exact intersection with analysis cells, rejecting edge-only contacts and nodata."""
    bounds = shapely.bounds(polys)
    lo = np.floor((bounds[:, 0] - WEST) / STRIDE).astype(int).clip(0, WIDTH - 1)
    hi = np.floor((bounds[:, 2] - WEST) / STRIDE).astype(int).clip(0, WIDTH - 1)
    top = np.floor((NORTH - bounds[:, 3]) / STRIDE).astype(int).clip(0, HEIGHT - 1)
    bottom = np.floor((NORTH - bounds[:, 1]) / STRIDE).astype(int).clip(0, HEIGHT - 1)
    counts = (hi + 1 - lo) * (bottom + 1 - top)
    if counts.sum() > 10_000_000:
        raise ValueError("Unexpected number of building support candidates")
    building = np.repeat(np.arange(len(polys)), counts)
    local = np.arange(len(building)) - np.repeat(counts.cumsum() - counts, counts)
    row, col = np.divmod(local, (hi + 1 - lo)[building])
    row += top[building]
    col += lo[building]
    cells = row * WIDTH + col
    accepted = eligible.ravel()[cells]
    candidates = np.flatnonzero(accepted)
    for start in range(0, len(candidates), 50000):
        k = candidates[start : start + 50000]
        east, north = WEST + STRIDE * col[k], NORTH - STRIDE * row[k]
        square = shapely.box(east, north - STRIDE, east + STRIDE, north)
        # Interior/interior intersection between two polygons implies nonzero area.
        accepted[k] = shapely.relate_pattern(polys[building[k]], square, "T********")
    return np.bincount(building[accepted], minlength=len(polys)), cells[accepted]


def gap_fill(
    registry: gpd.GeoDataFrame,
    candidates: gpd.GeoDataFrame,
    region: shapely.Geometry,
) -> gpd.GeoDataFrame:
    """Open footprints the registry misses inside `region`, with ids after its maximum.

    Candidates are taken by source priority, then in the order given. One is kept
    when registry and already accepted footprints cover less than MAX_OVERLAP of it.
    """
    c = candidates[candidates.source.isin(GAP_SOURCES)]
    c = c.explode(index_parts=False).reset_index(drop=True)
    c = c[c.geometry.representative_point().within(region)]
    c = c.iloc[np.argsort(c.source.map(GAP_SOURCES.index).to_numpy(), kind="stable")]
    geom = c.geometry.to_numpy()
    held = registry.geometry.to_numpy()

    def overlaps(others: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
        i, j = shapely.STRtree(others).query(geom, predicate="intersects")
        return i, j, shapely.area(shapely.intersection(geom[i], others[j]))

    i, _, area = overlaps(held)
    covered = np.bincount(i, area, minlength=len(geom))
    limit = MAX_OVERLAP * shapely.area(geom)
    i, j, area = overlaps(geom)
    later = (j > i) & (area > 0)
    clashes: dict[int, list[tuple[int, float]]] = {}
    for first, second, shared in zip(i[later], j[later], area[later], strict=True):
        clashes.setdefault(first, []).append((second, shared))
    keep = np.zeros(len(geom), dtype=bool)
    for k in range(len(geom)):
        keep[k] = covered[k] < limit[k]
        if keep[k]:
            for other, shared in clashes.get(k, ()):
                covered[other] += shared
    added = c[keep][["source", "height_m", "geometry"]].reset_index(drop=True)
    added.insert(0, "bid", registry.bid.max() + 1 + np.arange(len(added)))
    return added


def gatumba_plain() -> shapely.Geometry:
    """The cells of Gatumba, Vugizo and Gasho: Burundi land west of the Mairie."""
    zones = neighbourhood_zones()
    return zones[zones.group == "gatumba_plain"].to_crs(32735).geometry.union_all()


def scene_buildings() -> gpd.GeoDataFrame:
    """The public registry, then the footprints added on the Gatumba plain."""
    registry = load_buildings()
    plain = gatumba_plain()
    # File order fixes the new ids, whatever order the spatial index returns.
    candidates = gpd.read_file(
        BUILDINGS_OPEN,
        bbox=plain.bounds,
        columns=["source", "height_m"],
        fid_as_index=True,
    ).sort_index()
    if candidates.crs != registry.crs:
        raise ValueError("Unexpected projection of the open footprints")
    added = gap_fill(registry, candidates, plain)
    return pd.concat([registry.assign(added=False), added.assign(added=True)])


def polygons(out: Path, eligible: np.ndarray) -> gpd.GeoDataFrame:
    """One columnar binary stream, grouped spatially for per-tile frustum culling."""
    table = scene_buildings()
    b = table.cx[WEST:EAST, SOUTH:NORTH].copy()
    b = b[
        b.geometry.is_valid
        & (b.geometry.geom_type == "Polygon")
        & (b.geometry.area >= 1)
    ]
    centroids = b.geometry.representative_point()
    b = b.assign(x=centroids.x - WEST, z=NORTH - centroids.y)
    b = b[(b.x >= 0) & (b.z >= 0) & (b.x < WIDTH * STRIDE) & (b.z < HEIGHT * STRIDE)]
    key = (b.z // TILE) * 14 + b.x // TILE
    b = b.assign(tile=key).sort_values(["tile", "z", "x"])
    geom = b.geometry.to_numpy()
    n, ids = support(geom, eligible)
    # Keep full precision for exposure. Remove sub-metre facets only in
    # display geometry, where source rasters otherwise introduce millions of edges.
    display = shapely.simplify(geom, 0.75, preserve_topology=True)
    rings, parent = shapely.get_rings(display, return_index=True)
    num_rings = np.bincount(parent)
    points_per_ring = shapely.get_num_coordinates(rings)
    coords = shapely.get_coordinates(rings)
    # Rings repeat the first coordinate. The client closes the loop implicitly.
    keep = np.ones(len(coords), bool)
    keep[points_per_ring.cumsum() - 1] = False
    xy = np.rint((coords[keep] - [WEST, NORTH]) * [10, -10]).astype("<i4")
    height = np.rint(b.height_m.fillna(3.5).to_numpy() * 10)
    meta = np.asarray([b.tile, b.bid, height, num_rings, n])
    if not np.isfinite(meta).all() or height.min() < 1 or height.max() > 2000:
        raise ValueError("Unexpected building data")
    header = np.array([1, len(b), len(rings), len(xy), len(ids)], dtype="<u4")
    packed(
        out,
        "buildings",
        b"".join(
            [
                header.tobytes(),
                meta.astype("<u4").tobytes(),
                (points_per_ring - 1).astype("<u4").tobytes(),
                xy.tobytes(),
                ids.astype("<u4").tobytes(),
            ]
        ),
    )
    print(
        f"{len(b)} public footprints · {len(ids)} active footprint-cell intersections",
        flush=True,
    )
    return b


def cover(
    out: Path,
    raw: np.ndarray,
    country: np.ndarray,
    b: gpd.GeoDataFrame,
    tree: np.ndarray,
) -> None:
    """Bake WorldCover, open roads, channel ribbons and ambient occlusion into albedo."""
    tx = from_bounds(*MODEL_BOUNDS, *COVER_SIZE)
    shape = COVER_SIZE[::-1]
    with Image.open(BG / "ground_backdrop.png") as image:
        # Blender backdrop is 721–801 km E and 9592–9668 km N, at 20 m per texel.
        bg = image.crop((1150, 1400, 2550, 2400)).resize(
            COVER_SIZE, Image.Resampling.BILINEAR
        )
    with Image.open(BG / "ground_domain.png") as image:
        start = round(COVER_SIZE[0] * 8 / 28)
        bg.paste(
            image.resize(
                (COVER_SIZE[0] - start, COVER_SIZE[1]), Image.Resampling.BILINEAR
            ),
            (start, 0),
        )
    rgb = np.asarray(bg.convert("RGB")).copy()
    # Keep Blender's palette with a little less red on bare city streets.
    rgb[:, :, 1] = np.minimum(255, rgb[:, :, 1].astype(int) + 6)
    bbox = transform_bounds("EPSG:32735", "EPSG:4326", *MODEL_BOUNDS)

    roads = gpd.read_file(
        ADMIN.parent / "gis_osm_roads_free_1.shp",
        bbox=bbox,
        columns=["osm_id", "fclass", "bridge"],
    ).to_crs(32735)
    surfaces = road_surfaces(LAB / "01_raw/osm_overpass")
    asphalt = np.array(
        [
            is_asphalt(kind, surfaces.get(str(way)))
            for kind, way in zip(roads.fclass, roads.osm_id, strict=True)
        ],
        dtype=bool,
    )
    bridge = roads.bridge.eq("T").to_numpy()
    waterways = gpd.read_file(
        ADMIN.parent / "gis_osm_waterways_free_1.shp", bbox=bbox, columns=["fclass"]
    ).to_crs(32735)
    national = np.asarray(
        Image.fromarray(country.astype("uint8")).resize(
            COVER_SIZE, Image.Resampling.NEAREST
        )
    )
    water = np.asarray(
        Image.fromarray((raw <= 770.01).astype("uint8")).resize(
            COVER_SIZE, Image.Resampling.NEAREST
        ),
        dtype=bool,
    )
    surface = Image.fromarray(rgb)
    extent = (0, 0, *COVER_SIZE)
    earth = ribbon_mask(roads[~asphalt], ROAD_WIDTHS, 3)
    surface.paste((223, 207, 170), extent, Image.fromarray(earth * national))
    rivers = ribbon_mask(
        waterways, {"river": 21, "canal": 7, "stream": 5, "drain": 3}, 4
    )
    channel = (rivers.clip(max=110).astype("uint16") * 255 // 110).astype("uint8")
    surface.paste((47, 104, 124), extent, Image.fromarray(channel * national))
    rgb = np.asarray(surface).copy()
    # Only mapped bridge decks cross the channel. Flood water is drawn later
    # by the viewer and remains independent of the display material.
    street = ribbon_mask(roads[asphalt & ~bridge], ROAD_WIDTHS, 6, solid=True)
    deck = ribbon_mask(roads[asphalt & bridge], ROAD_WIDTHS, 6, solid=True)
    coverage = np.maximum(deck, street.astype("uint16") * (255 - channel) // 255)
    coverage = coverage.astype("uint8") * national
    coverage[water] = 0
    # Baked contact shade gives context even at distances where individual crowns disappear.
    roofs = rasterize(
        b.geometry.to_numpy(), out_shape=shape, transform=tx, dtype="uint8"
    )
    shadow = np.roll(roofs, (1, 1), axis=(0, 1))
    shadow[(tree[:, 1] / -tx.e).astype(int), (tree[:, 0] / tx.a).astype(int)] = 1
    rgb[shadow == 1] = (rgb[shadow == 1] * 0.72).astype("uint8")
    rgb[water] = [40, 99, 127]
    # Pack the road mask in lossless alpha for zoomed-in edge reconstruction.
    # Keep alpha >= 128 so browser premultiplication preserves the ground RGB.
    # Existing RGB-only textures decode with alpha 255 (no extra road layer).
    texture = Image.fromarray(rgb)
    texture.putalpha(Image.fromarray(255 - coverage // 2))
    texture.save(out / "scene-surface.webp", quality=87, method=4)
    # A static plan view is appropriate for software-only browsers. Keep the same extent.
    plan = Image.fromarray(rgb)
    plan.paste(ASPHALT_RGB, extent, Image.fromarray(coverage))
    rgb = np.asarray(plan).copy()
    rgb[roofs == 1] = [215, 211, 195]
    Image.fromarray(rgb).resize((2800, 2000), Image.Resampling.LANCZOS).save(
        out / "scene-base.webp", quality=87, method=4
    )


def build(dest: Path) -> None:
    dest.mkdir(exist_ok=True, parents=True)
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        stage = Path(tmp)
        ground, valid, country = land_grid()
        terrain(stage, ground, valid)
        canopy = trees(stage, country)
        print(f"{len(canopy)} canopy instances", flush=True)
        b = polygons(stage, valid)
        added = b[b.added].source.value_counts()
        cover(stage, ground, country, b, canopy)
        index = {
            "schema": 1,
            "crs": "EPSG:32735",
            "vertical": "EGM2008",
            "bounds": list(MODEL_BOUNDS),
            "width": WIDTH,
            "height": HEIGHT,
            "cellMetres": STRIDE,
            "buildings": len(b),
            "buildingsAdded": {k: int(added.get(k, 0)) for k in GAP_SOURCES},
            "trees": len(canopy),
            "sources": [
                "Blender Public Twin",
                "Copernicus DEM GLO-30",
                "ESA WorldCover 2021",
                "© OpenStreetMap contributors",
                "Google Open Buildings",
                "Microsoft Global ML Building Footprints (CDLA-Permissive-2.0)",
                "Meta/WRI canopy",
            ],
            "files": {
                p.name: {
                    "bytes": p.stat().st_size,
                    "sha256": hashlib.sha256(p.read_bytes()).hexdigest(),
                }
                for p in stage.iterdir()
            },
        }
        for path in sorted(stage.iterdir()):
            path.replace(dest / path.name)
        (stage / "scene-index.json").write_text(json.dumps(index, indent=2) + "\n")
        (stage / "scene-index.json").replace(dest / "scene-index.json")
        print(json.dumps(index, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, required=True)
    build(parser.parse_args().dist / "city")
