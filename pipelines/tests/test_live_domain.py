"""Validate w744 worker support, source order and packaged scenario integrity."""

import gzip
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import live_domain as live


def test_points_and_mask_orientation() -> None:
    indices = np.array([3, 1, 1000, 1400000], dtype="<u4")
    assert live.north_first(indices).tolist() == [1398600, 0, 1399]
    values = np.ones(live.CELLS)
    assert live.point_index(744010, 9639990, values) == 0
    assert live.point_index(771990, 9620010, values) == live.CELLS - 1
    with pytest.raises(ValueError):
        live.point_index(743999, 9639990, values)
    values[0] = 2
    with pytest.raises(ValueError):
        live.point_index(744010, 9639990, values)


@pytest.mark.parametrize("indices", [[0], [1, 0], [2, 1000], [2, 1, 1], [1, 1400001]])
def test_malformed_indices_rejected(indices: list[int]) -> None:
    with pytest.raises(ValueError):
        live.north_first(np.array(indices, dtype="<u4"))


def test_grid_bundle_integrity(tmp_path: Path) -> None:
    a, b = np.arange(4, dtype="u1"), np.arange(8, dtype="<u2")
    meta = live.bundle(tmp_path, "test.bin.gz", [a, b])
    raw = gzip.decompress((tmp_path / "test.bin.gz").read_bytes())
    assert raw == a.tobytes() + b.tobytes()
    assert len(raw) == meta["bytes"]
    assert hashlib.sha256(raw).hexdigest() == meta["sha256"]


def test_local_package() -> None:
    folder = Path(__file__).resolve().parents[2] / "dist/v20261217/city"
    manifest = folder / "live-domain.json"
    if not manifest.exists():
        pytest.skip("No generated w744 package")
    meta = json.loads(manifest.read_text())
    assert len(meta["cases"]) == 10
    assert len(meta["inlets"]) == 36
    assert len(meta["drains"]) == 320
    for name, length in (("grid", 21), ("warm", 40)):
        raw = gzip.decompress((folder / f"live-{name}.bin.gz").read_bytes())
        assert hashlib.sha256(raw).hexdigest() == meta[name]["sha256"]
        assert len(raw) == length * live.CELLS
        if name == "grid":
            flags = np.frombuffer(raw, dtype="u1", count=live.CELLS)
            assert np.count_nonzero(flags) == 915822
            assert np.count_nonzero(flags & 4) == 769017
        else:
            warm = np.frombuffer(raw, dtype="<u4").reshape(10, -1)
            assert all(np.count_nonzero(level) > 50000 for level in warm)
