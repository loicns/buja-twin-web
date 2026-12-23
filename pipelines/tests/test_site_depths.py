"""Large sites are described by a tenth of their area, never by one pixel."""

import json
import os
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import site_depths as sd


def test_one_deep_pixel_does_not_set_the_site_depth() -> None:
    depths = np.full(100, 0.2)
    depths[0] = 2.56
    assert sd.site_depth(depths) == (0.2, 0.01)


@pytest.mark.parametrize("n", [10, 12, 30, 51, 519, 5759])
def test_at_least_a_tenth_of_the_site_reaches_the_depth(n: int) -> None:
    depths = np.random.default_rng(n).random(n)
    value, _ = sd.site_depth(depths)
    reached = int((depths >= value - 1e-4).sum())
    assert reached >= n / 10
    assert reached - 1 < n / 10 + 1


def test_half_metre_is_counted_and_bad_values_are_refused() -> None:
    assert sd.site_depth(np.array([0.5] * 5 + [0.49] * 5))[1] == 0.5
    for bad in ([], [np.nan], [-0.1]):
        with pytest.raises(ValueError):
            sd.site_depth(np.array(bad))


def test_staged_file_matches_the_packaged_grids() -> None:
    folder = Path(os.environ.get("DIST", "dist/v20261217")) / "city"
    if not (folder / "sites.json").is_file():
        pytest.skip("sites.json not staged")
    data = json.loads((folder / "sites.json").read_text())
    assert data == sd.build(folder)
    for key, scenario in data["scenarios"].items():
        places = {p["id"]: p for p in json.loads((folder / f"{key}.json").read_text())["places"]}
        assert {"port-bujumbura", "airport-bujumbura"} <= set(scenario["places"])
        assert not any(places[i]["geometryType"] in ("approach", "point") for i in scenario["places"])
        for i, p in scenario["places"].items():
            assert p["peakM"] <= places[i]["peakM"] + 1e-3
            assert max(p["depthM"]) <= p["peakM"] + 1e-3
            assert len(p["depthM"]) == len(p["share50"]) == len(places[i]["depthM"])
