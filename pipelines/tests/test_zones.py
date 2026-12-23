"""Zone packages: small synthetic grids only, no city run and no Docker."""
import gzip
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import zones  # noqa: E402


def write_zone(out: Path, zone_id: str = "test", n: int = 40) -> dict:
    """A valid zone of n x n cells: a plane falling to the west, one drain, one pipe that leaves the zone."""
    folder = out / zone_id
    bed = 780_000 + np.tile(np.arange(n) * 20, (n, 1))
    burn = np.zeros((n, n))
    bed[n // 2], burn[n // 2] = bed[n // 2] - 1000, 1000
    mask = np.full((n, n), 3)
    mask[:4, :4] = 0
    mask[4:8, :4] = 1
    bed[mask == 0] = 0
    ring = zones.ring_cells(mask)
    grids = {"ground.gz": bed, "burn.gz": burn, "rough.gz": np.full((n, n), 400), "cn.gz": np.full((n, n), 8000), "mask.gz": mask}
    files = {k: zones.write_grid(folder, k, v.astype(zones.GRIDS[k])) for k, v in grids.items()}
    storms = {}
    for s in zones.STORMS:
        start = np.zeros((n, n))
        start[n // 2, :10] = bed[n // 2, :10] + 200
        edge = np.zeros((3, ring.size))
        edge[1:, ring == (n // 2) * n] = bed[n // 2, 0] + 300
        files[f"{s}-start.gz"] = zones.write_grid(folder, f"{s}-start.gz", start.astype("<i4"))
        files[f"{s}-edge.gz"] = zones.write_grid(folder, f"{s}-edge.gz", edge.astype("<i4"))
        storms[s] = {"run": "synthetic", "endMinute": 60, "rainMmh": [12.0] * 12, "edgeMinutes": [0, 30, 60]}
    entry = {"id": zone_id, "name": {"fr": "Essai", "en": "Test"}, "west": 760000, "north": 9630000, "sizeM": n * 5}
    links = [{"a": 5 * n + 10, "b": 20 * n + 10, "coef": 0.3},
             {"a": 6 * n + 10, "b": -1, "coef": 0.5, "outside": {s: [779.0, 779.1, 779.2] for s in zones.STORMS}}]
    zone = {**entry, "version": 1, "release": "test", "crs": 32735, "datum": "EGM2008", "nx": n, "ny": n, "cellM": 5, "storms": storms,
            "inlets": [{"name": "River", "cell": 20 * n + 30, "flow": {s: [0.5] * 13 for s in zones.STORMS}}],
            "links": links, "files": files, "credit": "test"}
    zones.atomic(folder / "zone.json", json.dumps(zone).encode())
    zones.atomic(out / "index.json", json.dumps([entry]).encode())
    return zone


def test_snap_aligns_to_the_city_grid():
    assert zones.snap(760609.0, 9628391.0) == (760600, 9628400, 580, 830)
    assert zones.snap(744000, 9640000)[2:] == (0, 0)
    for west, north, size in ((743980, 9640000, 2000), (770020, 9640000, 2000), (750000, 9621980, 2000),
                              (750000, 9630000, 2020), (750000, 9630000, 1990), (float("nan"), 9630000, 2000)):
        with pytest.raises(zones.ZoneError):
            zones.snap(west, north, size)


def test_ring_is_the_active_border_in_index_order():
    mask = np.full((4, 5), 3)
    mask[0, 0] = 0
    mask[3, 4] = 1
    assert zones.ring_cells(mask).tolist() == [1, 2, 3, 4, 5, 9, 10, 14, 15, 16, 17, 18, 19]


def test_edges_are_dry_unless_the_level_is_above_the_bed():
    bed = np.full((8, 8), 780.0)
    bed[0, 3] = 780.5                                          # a kerb inside a wet city cell
    city = np.array([[[np.nan, 781], [780.005, 779]], [[780.2, 781], [780.2, 779]]], dtype=float)
    ring = zones.ring_cells(np.full((8, 8), 3))
    edge = zones.edge_levels(city, bed, ring)
    at = {int(c): k for k, c in enumerate(ring)}
    assert np.isnan(edge[0, at[0]]) and edge[1, at[0]] == 780.2
    assert np.isnan(edge[1, at[3]])                            # 780.2 is below this cell's bed
    assert edge[0, at[7]] == 781
    assert np.isnan(edge[0, at[7 * 8]])                        # 5 mm: thinner than the city run's flow limit
    assert np.isnan(edge[:, at[63]]).all()                     # level below the bed


@pytest.mark.parametrize("side", list(zones.SIDES))
def test_runoff_over_a_steep_border_is_a_discharge(side):
    """A slope of 1 % falling away from `side`, 0.10 m of water on every city cell's lowest bed, deeper on one face."""
    n = 5                                                                       # 3 zone cells and one more on every side
    turns = zones.SIDES[side]
    bed = np.rot90(780 - 0.05 * np.repeat(np.arange(20.0)[:, None], 20, 1), -turns)
    rough = np.full((20, 20), 0.05)
    city = (bed.reshape(5, 4, 5, 4).min((1, 3)) + 0.10)[None]
    flow, fall = zones.face_flow(city, bed, rough)[side]
    assert fall == pytest.approx(0.2) and (flow > 0).all()
    upper = city.max()                                                          # level of the outside cell
    outside = upper - (780 - 0.05 * np.array([2, 3]))
    inside = upper - (780 - 0.05 * np.array([4, 5]))
    k = min(np.mean(np.maximum(0, h) ** (5 / 3)) / 0.05 for h in (outside, inside))
    assert flow == pytest.approx(zones.FLOW_FACTOR * 20 * k * np.sqrt(0.01))
    opposite = {"north": "south", "south": "north", "east": "west", "west": "east"}[side]
    flows = [zones.face_flow(city, bed, rough)]
    steep = zones.steep_faces(flows)
    assert steep[side].all() and not steep[opposite].any()
    cell, ring = zones.border(side, 1, n - 2)
    assert set(ring) <= set(zones.ring_cells(np.full((12, 12), 3)).tolist())
    assert ring.size == 4 and {(int(i) // 12 // 4, int(i) % 12 // 4) for i in ring} == {cell}


@pytest.mark.parametrize("side", list(zones.SIDES))
def test_faces_are_listed_from_north_or_west(side):
    bed = np.full((20, 20), 780.0)
    city = np.full((1, 5, 5), np.nan)
    city[0][{"north": (0, 1), "south": (4, 1), "west": (1, 0), "east": (1, 4)}[side]] = 781      # beside face 0
    flow, _ = zones.face_flow(city, bed, np.full((20, 20), 0.05))[side]
    assert (flow[0] > 0).tolist() == [True, False, False]


def test_start_volume_equals_the_city_volume():
    rng = np.random.default_rng(1)
    bed = 780 + rng.random((40, 40))
    city = 780 + rng.random((10, 10)) * 1.5
    start = zones.start_level(city, bed, np.full((40, 40), 3))
    kept = np.nansum(start - bed)
    exact = np.maximum(0, np.repeat(np.repeat(city, 4, 0), 4, 1) - bed).sum()
    assert exact - 1600 * zones.WET_M <= kept <= exact
    assert np.isnan(zones.start_level(city, bed, np.zeros((40, 40)))).all()


def test_pipes_and_inflows_use_the_lowest_cell_off_the_ring():
    bed = np.arange(64.0).reshape(8, 8)
    mask = np.full((8, 8), 3)
    assert zones.lowest_cell(bed, 0, 0, mask) == 9             # not cell 0, which is on the ring
    assert zones.lowest_cell(bed, 1, 1, mask) == 36
    mask[4:, 4:] = 0
    with pytest.raises(ValueError):
        zones.lowest_cell(bed, 1, 1, mask)


@pytest.mark.skipif(not (zones.RUNS / zones.HEADLINE["s2"]).exists(), reason="the city runs are not on this computer")
def test_a_pipe_inside_one_city_cell_is_left_out(tmp_path):
    entry = zones.cut_zone("Essai", 762400, 9629600, out=tmp_path)            # holds one such pipe
    links = zones.read_zone(tmp_path / entry["id"])[0]["links"]
    assert len(links) == 14 and all(link["a"] != link["b"] for link in links)


def test_a_written_zone_reads_back_and_damage_is_found(tmp_path):
    write_zone(tmp_path)
    zone, data = zones.read_zone(tmp_path / "test")
    assert data["ground.gz"].size == 1600 and len(zone["files"]) == 11
    path = tmp_path / "test/ground.gz"
    path.write_bytes(path.read_bytes()[:-1])
    with pytest.raises(ValueError, match="ground.gz"):
        zones.read_zone(tmp_path / "test")


def test_a_level_below_the_ground_is_refused(tmp_path):
    zone = write_zone(tmp_path)
    folder = tmp_path / "test"
    start = np.frombuffer(gzip.decompress((folder / "s2-start.gz").read_bytes()), "<i4").copy()
    start[900] = 700_001
    zone["files"]["s2-start.gz"] = zones.write_grid(folder, "s2-start.gz", start)
    zones.atomic(folder / "zone.json", json.dumps(zone).encode())
    with pytest.raises(ValueError, match="below the ground"):
        zones.read_zone(folder)


def test_ids_come_from_names():
    assert zones.slug("Buyenzi, quartier industriel et port") == "buyenzi-quartier-industriel-et-p"
    assert zones.slug("Église !") == "eglise"
    assert zones.slug("???") == "zone"
    with pytest.raises(zones.ZoneError):
        zones.cut_zone("x" * 81, 760000, 9630000, out=Path("unused"))
    with pytest.raises(zones.ZoneError):
        zones.cut_zone("x", 760000, 9630000, out=Path("unused"), zone_id="../x")


BUILT = zones.OUT / "index.json"


@pytest.mark.skipif(not BUILT.exists(), reason="dist/zones is not built here")
def test_built_zones_are_complete():
    for entry in json.loads(BUILT.read_text()):
        zone, data = zones.read_zone(zones.OUT / entry["id"])
        assert {k: zone[k] for k in entry} == entry
        assert (data["mask.gz"] == 3).mean() >= zones.MIN_SHOWN
        for name, info in zone["files"].items():
            assert hashlib.sha256((zones.OUT / entry["id"] / name).read_bytes()).hexdigest() == info["sha256"]
