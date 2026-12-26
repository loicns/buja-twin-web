"""Geometry and provenance invariants for the staged city scene."""

import gzip
import hashlib
import json
import os
import sys
from pathlib import Path

import geopandas as gpd
import numpy as np
import pytest
import shapely
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import city_scene as cs
from common import burundi


def test_support_excludes_edge_contact_and_invalid_cells() -> None:
    valid = np.ones((cs.HEIGHT, cs.WIDTH), dtype=bool)
    valid[1, 1] = False
    x, y = cs.WEST, cs.NORTH
    polygons = np.array(
        [
            shapely.box(x, y - 20, x + 20, y),
            shapely.box(x + 10, y - 30, x + 30, y - 10),
            shapely.box(x + 21, y - 31, x + 30, y - 23),
        ]
    )
    counts, ids = cs.support(polygons, valid)
    assert counts.tolist() == [1, 3, 0]
    assert ids.tolist() == [0, 0, 1, cs.WIDTH]


def test_scene_files_match_inventory() -> None:
    path = Path(os.getenv("DIST", "dist/v20261217")) / "city"
    if not (path / "scene-index.json").exists():
        pytest.skip("No local scene staged")
    index = json.loads((path / "scene-index.json").read_text())
    assert index["crs"] == "EPSG:32735"
    assert index["bounds"] == list(cs.MODEL_BOUNDS)
    for filename, record in index["files"].items():
        data = (path / filename).read_bytes()
        assert record["bytes"] == len(data)
        assert record["sha256"] == hashlib.sha256(data).hexdigest()
    raw = gzip.decompress((path / "scene-buildings.gz").read_bytes())
    mesh = np.frombuffer(raw, dtype="<u4")
    version, n, rings, points, support = map(int, mesh[:5])
    assert version == 1
    assert n == index["buildings"]
    assert len(mesh) == 5 + 5 * n + rings + 2 * points + support
    assert np.unique(mesh[5 + n : 5 + 2 * n]).size == n
    assert mesh[5 + 3 * n : 5 + 4 * n].sum() == rings
    assert mesh[5 + 4 * n : 5 + 5 * n].sum() == support
    assert mesh[5 + 5 * n : 5 + 5 * n + rings].sum() == points
    ground = np.frombuffer(
        gzip.decompress((path / "scene-ground.gz").read_bytes()), dtype="<u2"
    )
    assert ground.size == cs.WIDTH * cs.HEIGHT
    assert np.all(ground[mesh[-support:]] & 32768)


def test_road_surfaces_reads_tagged_highway_ways(tmp_path: Path) -> None:
    ways = [
        {"type": "way", "id": 12, "tags": {"highway": "primary", "surface": "asphalt"}},
        {"type": "way", "id": 13, "tags": {"highway": "track", "surface": "gravel"}},
        {"type": "way", "id": 14, "tags": {"highway": "secondary"}},
        {"type": "way", "id": 15, "tags": {"surface": "paved"}},
        {"type": "node", "id": 16, "tags": {"highway": "crossing", "surface": "paved"}},
    ]
    side = {"type": "way", "id": 17, "tags": {"highway": "service", "surface": "paved"}}
    (tmp_path / "roads.json").write_text(json.dumps({"elements": ways}))
    (tmp_path / "more.json").write_text(json.dumps({"elements": [side]}))
    assert cs.road_surfaces(tmp_path) == {
        "12": "asphalt",
        "13": "gravel",
        "17": "paved",
    }


def test_road_surfaces_missing_directory(tmp_path: Path) -> None:
    assert cs.road_surfaces(tmp_path / "missing") == {}


@pytest.mark.parametrize("surface", ["asphalt", "paved"])
def test_is_asphalt_explicit_paved(surface: str) -> None:
    assert cs.is_asphalt("service", surface)


@pytest.mark.parametrize("surface", ["unpaved", "ground", "gravel", "concrete"])
def test_is_asphalt_explicit_other_overrides_class(surface: str) -> None:
    assert not cs.is_asphalt("primary", surface)


@pytest.mark.parametrize("surface", [None, ""])
@pytest.mark.parametrize(
    "road_class",
    [
        base + suffix
        for base in ("motorway", "trunk", "primary", "secondary", "tertiary")
        for suffix in ("", "_link")
    ],
)
def test_is_asphalt_major_road_fallback(road_class: str, surface: str | None) -> None:
    assert cs.is_asphalt(road_class, surface)


@pytest.mark.parametrize(
    "road_class", ["residential", "service", "track", "unclassified"]
)
def test_is_asphalt_minor_road_fallback(road_class: str) -> None:
    assert not cs.is_asphalt(road_class, None)


def test_asphalt_has_solid_core_and_partial_edges(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(cs, "COVER_SIZE", (16, 8))
    monkeypatch.setattr(cs, "MODEL_BOUNDS", (0, 0, 16, 8))
    road = gpd.GeoDataFrame(
        {"fclass": ["service"]}, geometry=[shapely.LineString([(2, 4), (14, 4)])]
    )
    mask = cs.ribbon_mask(road, {}, 3, solid=True)
    assert mask.shape == (8, 16)
    assert mask[0, 8] == 0
    assert 0 < mask[2, 8] < 255
    assert mask[3, 8] == 255
    assert cs.ribbon_mask(road, {}, 3)[3, 8] == 100
    assert not cs.ribbon_mask(road.iloc[:0], {}, 3, solid=True).any()


def test_staged_road_texture_and_static_view() -> None:
    path = Path(os.getenv("DIST", "dist/v20261217")) / "city"
    if not (path / "scene-index.json").exists():
        pytest.skip("No local scene staged")

    # The RN5 inspection point is on a mapped paved crossing in both views.
    def rn5(image: Image.Image) -> tuple[int, int]:
        return (
            int((761058.27 - cs.WEST) * image.width / (cs.EAST - cs.WEST)),
            int((cs.NORTH - 9627171.58) * image.height / (cs.NORTH - cs.SOUTH)),
        )

    with Image.open(path / "scene-surface.webp") as texture:
        assert texture.getchannel("A").getextrema() == (128, 255)
        assert texture.getpixel(rn5(texture))[3] < 165
    with Image.open(path / "scene-base.webp") as plan:
        red, green, blue = plan.getpixel(rn5(plan))
        assert red < blue and max(red, green, blue) < 85


def footprints(rows: list[tuple[str, shapely.Geometry]]) -> gpd.GeoDataFrame:
    source, geometry = zip(*rows, strict=True)
    return gpd.GeoDataFrame(
        {"source": source, "height_m": 3.0}, geometry=list(geometry), crs=32735
    )


def test_gap_fill_ids_priority_overlap_and_region() -> None:
    registry = footprints([("google_vrt", shapely.box(0, 0, 10, 10))])
    registry.insert(0, "bid", [41])
    box = shapely.box
    candidates = footprints(
        [
            ("microsoft", box(50, 0, 60, 10)),  # 0: loses to the Google one below
            ("microsoft", box(8, 0, 18, 10)),  # 1: 20 % on the registry
            ("google_v3", box(7, 20, 17, 30)),  # 2: free
            ("google_v3", box(52, 0, 62, 10)),  # 3: free, and before Microsoft
            ("google_v3", box(7, 0, 17, 10)),  # 4: exactly 30 % is too much
            ("google_v3", box(195, 0, 215, 10)),  # 5: centre outside the region
            ("osm", box(80, 0, 90, 10)),  # 6: not a gap source
            ("google_2p5d_raster", box(80, 20, 90, 30)),  # 7: not a gap source
            ("microsoft", shapely.MultiPolygon([box(16, 0, 26, 10)])),  # 8: 20 % on 1
            ("microsoft", box(24.2, 0, 34.2, 10)),  # 9: 18 % on 8
            ("microsoft", box(14, 5, 24, 15)),  # 10: 20 % on 1 and 40 % on 8
        ]
    )
    added = cs.gap_fill(registry, candidates, box(-10, -10, 200, 200))
    assert added.source.tolist() == ["google_v3"] * 2 + ["microsoft"] * 3
    assert added.geometry.bounds.minx.tolist() == [7, 52, 8, 16, 24.2]
    assert added.bid.tolist() == [42, 43, 44, 45, 46]
    assert set(added.geometry.geom_type) == {"Polygon"}
    assert registry.bid.tolist() == [41]


def test_gap_fill_adds_partial_overlaps_together() -> None:
    registry = footprints(
        [("osm", shapely.box(0, 0, 2, 10)), ("osm", shapely.box(8, 0, 10, 10))]
    )
    registry.insert(0, "bid", [1, 2])
    candidate = footprints([("google_v3", shapely.box(0, 0, 10, 10))])
    region = shapely.box(-5, -5, 20, 20)
    assert cs.gap_fill(registry, candidate, region).empty
    assert len(cs.gap_fill(registry.iloc[:1], candidate, region)) == 1


@pytest.fixture(scope="module")
def registry() -> gpd.GeoDataFrame:
    if not (cs.BUILDINGS_OPEN.exists() and cs.DEM.exists()):
        pytest.skip("No research folders")
    return cs.load_buildings()


@pytest.fixture(scope="module")
def drawn(registry: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    # Reading the registry takes most of the time: do it once.
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(cs, "load_buildings", registry.copy)
        return cs.scene_buildings()


def test_scene_keeps_the_registry_and_fills_only_the_plain(
    registry: gpd.GeoDataFrame,
    drawn: gpd.GeoDataFrame,
) -> None:
    held, added = drawn[~drawn.added], drawn[drawn.added]
    assert held.bid.tolist() == registry.bid.tolist()
    assert (held.geometry.to_numpy() == registry.geometry.to_numpy()).all()
    first = registry.bid.max() + 1
    assert added.bid.tolist() == list(range(first, first + len(added)))
    assert set(added.source) == set(cs.GAP_SOURCES)
    points = added.geometry.representative_point()
    assert points.within(cs.gatumba_plain()).all()
    assert points.within(burundi()).all()
    assert added.height_m.between(2, 120).all()


def test_added_footprints_respect_the_overlap_rule(drawn: gpd.GeoDataFrame) -> None:
    geometry = drawn.geometry.to_numpy()
    rows = np.flatnonzero(drawn.added)
    a, b = shapely.STRtree(geometry).query(geometry[rows], predicate="intersects")
    a = rows[a]
    # Rows are in order of acceptance: only what came before an added footprint counts.
    a, b = a[b < a], b[b < a]
    shared = shapely.area(shapely.intersection(geometry[a], geometry[b]))
    share = np.bincount(a, shared, minlength=len(geometry)) / shapely.area(geometry)
    assert share.max() < cs.MAX_OVERLAP


def test_staged_scene_draws_the_gap_fill(drawn: gpd.GeoDataFrame) -> None:
    path = Path(os.getenv("DIST", "dist/v20261217")) / "city"
    if not (path / "scene-index.json").exists():
        pytest.skip("No local scene staged")
    index = json.loads((path / "scene-index.json").read_text())
    if "buildingsAdded" not in index:
        pytest.skip("Scene built before the gap fill")
    added = drawn[drawn.added]
    assert index["buildingsAdded"] == added.source.value_counts().to_dict()
    assert any("CDLA-Permissive-2.0" in source for source in index["sources"])
    raw = gzip.decompress((path / "scene-buildings.gz").read_bytes())
    mesh = np.frombuffer(raw, dtype="<u4")
    ids = mesh[5 + mesh[1] : 5 + 2 * mesh[1]]
    assert set(ids[ids > drawn.bid[~drawn.added].max()]) == set(added.bid)
