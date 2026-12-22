"""City playback against small fixtures and, when staged, the local release."""

from __future__ import annotations

import gzip
import hashlib
import json
import os
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import city_results as cr


def test_depth_encoding_preserves_thresholds_and_nodata() -> None:
    x = np.array([0, 0.09999, 0.1, 0.49999, 0.5, 1.49999, 1.5, np.nan])
    encoded = cr.depth_mm(x, np.isfinite(x))
    assert encoded.dtype == np.dtype("<u2")
    assert encoded.tolist() == [0, 99, 100, 499, 500, 1499, 1500, 65535]
    for bad in (-1, np.inf, np.nan, 65.536):
        with pytest.raises(ValueError):
            cr.depth_mm(np.array([bad]), np.array([True]))


def test_velocity_is_signed_masked_and_never_wraps() -> None:
    speed = np.array([0, -1.23, 2, 33, -33, np.nan, 1])
    wet = np.ones(speed.size, dtype=bool)
    wet[-1] = False
    assert cr.velocity_mm(speed, wet).tolist() == [0, -1230, 2000, -32768, -32768, -32768, -32768]


def test_only_matching_wet_replay_cells_get_flow() -> None:
    surface = np.array([771, 771, 771, 771, 771, np.nan])
    replay = np.array([771.0007, 771.002, np.nan, 771, 771, np.nan])
    depths = np.array([0.2, 0.2, 0.2, 0.0009, 0.2, 0])
    valid = np.array([True, True, True, True, False, False])
    assert cr.matching_flow_cells(surface, replay, depths, valid).tolist() == [True, False, False, False, False, False]


def test_facility_only_uses_intersected_land() -> None:
    z = np.array([[770.5, 771.0, 772.0, np.inf], [774.0, 773.0, 775.0, np.inf]])
    cells, offsets = cr.place_support(np.array([1, 4, 6, 7]), z, np.array([[770.5, 772.0]]))
    assert cells.tolist() == [0, 1]
    assert offsets.tolist() == [0.5, 3.0]
    assert cr.place_support(np.array([3, 7]), z, np.array([[770.5, 772.0]]))[0].size == 0


def test_north_first_or_reversed_but_never_misregistered(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(cr, "HEIGHT", 2)
    monkeypatch.setattr(cr, "WIDTH", 2)
    x, y = np.meshgrid([744010, 744030], [9639990, 9639970])
    assert cr.north_first(x, y)
    assert not cr.north_first(x, y[::-1])
    with pytest.raises(ValueError):
        cr.north_first(x, y + 1)
    with pytest.raises(ValueError):
        cr.north_first(x + 10, y)


def test_unverified_velocity_fails_closed(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        cr.velocity_source(tmp_path)


@pytest.mark.parametrize("scenario_id", ["s1", "s3"])
def test_s2_replay_cannot_be_used_for_another_scenario(tmp_path: Path, scenario_id: str) -> None:
    with pytest.raises(ValueError, match="only available for S2"):
        cr.build(tmp_path, tmp_path, tmp_path, scenario_id)


def test_velocity_replay_requires_unchanged_input_and_output(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    frozen = tmp_path / "reference"
    frozen.mkdir()
    (frozen / "sfincs.inp").write_text("sbgfile = sfincs_subgrid.nc\n")
    (frozen / "sfincs_subgrid.nc").write_bytes(b"grid")
    monkeypatch.setattr(cr, "RUN", frozen)
    monkeypatch.setattr(cr, "JOBS", tmp_path / "jobs")
    inputs = {
        "options": ["sha256:" + "a" * 64, "storevel=1"],
        "files": {str(p): cr.digest(p) for p in frozen.iterdir()},
    }
    encoded = json.dumps(inputs, sort_keys=True)
    job = cr.JOBS / hashlib.sha256(encoded.encode()).hexdigest()
    folder = job / "attempt-demo"
    folder.mkdir(parents=True)
    (job / "inputs.json").write_text(encoded)
    output = folder / "sfincs_map.nc"
    output.write_bytes(b"signed velocity")
    with pytest.raises(FileNotFoundError):
        cr.velocity_source(job)
    complete = {"key": job.name, "attempt": folder.name, "sha256": cr.digest(output)}
    (job / "complete.json").write_text(json.dumps(complete))
    assert cr.velocity_source(job) == output
    output.write_bytes(b"incomplete")
    with pytest.raises(ValueError, match="map file"):
        cr.velocity_source(job)
    output.write_bytes(b"signed velocity")
    (frozen / "sfincs_subgrid.nc").write_bytes(b"other grid")
    with pytest.raises(ValueError, match="input changed"):
        cr.velocity_source(job)


def test_gzip_roundtrip_and_hash(tmp_path: Path) -> None:
    z = np.array([0, 3, 65535], dtype="<u2")
    name = "s2-test.gz"
    record = cr.save_grid(tmp_path, name, z)
    blob = (tmp_path / name).read_bytes()
    assert gzip.decompress(blob) == z.tobytes()
    assert record == {"bytes": len(blob), "sha256": hashlib.sha256(blob).hexdigest()}


@pytest.mark.parametrize(
    ("scenario_id", "end", "storm", "rain_mm"),
    [("s1", 2160, 360, 64.6), ("s2", 2160, 360, 100.4), ("s3", 960, 480, 162.5)],
)
def test_published_frames_match_release_when_staged(
    scenario_id: str, end: int, storm: int, rain_mm: float
) -> None:
    dist = Path(os.environ.get("DIST", "dist/v20261217"))
    folder = dist / "city"
    path = folder / f"{scenario_id}.json"
    if not path.is_file():
        pytest.skip(f"{scenario_id} local export unavailable")
    meta = json.loads(path.read_text())
    cat = json.loads((dist / "catalog.json").read_text())
    assert meta["version"] == cat["version"]
    assert meta["warmupMinutes"] == 720
    assert meta["peakIncludesWarmup"] is True
    assert meta["stepMinutes"] == 30
    assert len(meta["rainMmh"]) == end // 5
    assert sum(meta["rainMmh"]) / 12 == pytest.approx(rain_mm)
    assert all(r > 0 for r in meta["rainMmh"][: storm // 5])
    assert not any(meta["rainMmh"][storm // 5 :])
    if scenario_id == "s2":
        assert sum(meta["rainMmh"][:18]) / 12 == pytest.approx(24.8237, abs=0.0001)
    if scenario_id == "s3":
        assert meta["rainMmh"][: storm // 5] == pytest.approx([20.3125] * (storm // 5))
    assert [r["minutes"] for r in meta["frames"]] == list(range(0, end + 1, 30))
    scenario = next(s for s in cat["scenarios"] if s["id"] == scenario_id)
    assert meta["runId"] == scenario["run_id"]
    assert round(meta["peak"]["wetKm2"], 2) == scenario["stats"]["wet_km2_gt_0p1m"]
    assert round(meta["peak"]["exposedKm2"], 2) == scenario["stats"]["wet_km2_gt_0p5m"]
    release_places = json.loads((dist / "exposure/places.json").read_text())["places"]
    assert [p["id"] for p in meta["places"]] == [p["id"] for p in release_places]
    for place, published in zip(meta["places"], release_places, strict=True):
        published = published["scenarios"][scenario_id]
        assert place["coverage"] == published["coverage"]
        assert place["peakM"] == published["depthM"]
        assert len(place["cells"]) == len(place["offsetsM"])
        assert len(place["depthM"]) == len(meta["frames"])
    rn5 = next(p for p in meta["places"] if p["id"] == "bridge-ntahangwa-rn5")
    assert rn5["geometryType"] == "approach"
    assert 0 < max(rn5["depthM"]) <= rn5["peakM"]
    if scenario_id != "s2":
        assert meta["velocity"] is False
        assert meta["velocitySource"] is None
    assert len(meta["files"]) == 2 + len(meta["frames"]) * (3 if meta["velocity"] else 1)
    for filename, checks in meta["files"].items():
        assert filename.startswith(f"{scenario_id}-")
        blob = (folder / filename).read_bytes()
        assert checks["bytes"] == len(blob)
        assert checks["sha256"] == hashlib.sha256(blob).hexdigest()
    peak = np.frombuffer(gzip.decompress((folder / f"{scenario_id}-peak.gz").read_bytes()), "<u2")
    ground_path = folder / f"{scenario_id}-ground.gz"
    if (folder / "s2-ground.gz").exists():
        assert cr.digest(ground_path) == cr.digest(folder / "s2-ground.gz")
    ground = np.frombuffer(gzip.decompress(ground_path.read_bytes()), "<i4")
    assert len(ground) == 1400000
    assert np.array_equal(ground == -2147483648, peak == 65535)
    for i in range(len(meta["frames"])):
        frame = np.frombuffer(gzip.decompress((folder / f"{scenario_id}-{i}.gz").read_bytes()), "<u2")
        assert np.array_equal(frame == 65535, peak == 65535)
        assert np.all(frame <= peak)
        for place in meta["places"]:
            depth = place["depthM"][i]
            if place["cells"]:
                estimate = max(0.0, max(frame[place["cells"]] / 1000 - place["offsetsM"]))
                assert estimate == pytest.approx(depth, abs=0.001)
            else:
                assert depth is None
        for axis in ("u", "v"):
            assert (f"{scenario_id}-{axis}-{i}.gz" in meta["files"]) is meta["velocity"]
        if meta["velocity"]:
            u, v = (
                np.frombuffer(gzip.decompress((folder / f"s2-{k}-{i}.gz").read_bytes()), "<i2") for k in ("u", "v")
            )
            assert np.array_equal(u == -32768, v == -32768)
            assert np.all(u[(frame == 0) | (frame == 65535)] == -32768)
            assert np.count_nonzero(u != -32768) == meta["frames"][i]["flowCells"]
