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
