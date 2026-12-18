"""Scientific boundary checks independent of any data release."""
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from lab import DIFF_EDGES, paint_diff, paint_value, scorecard  # noqa: E402


def test_change_colours_include_both_threshold_boundaries():
    values = np.array([[-0.51, -0.50, -0.49, -0.10, -0.09, 0, 0.09, 0.10, 0.49, 0.50, np.nan]], dtype="float32")
    rgba = paint_diff(values, np.ones(values.shape, dtype=bool))
    assert rgba[3, 0].tolist() == [225, 225, 175, 175, 0, 0, 0, 185, 185, 230, 0]
    for i, column in [(0, 1), (1, 3), (2, 7), (3, 9)]:
        colour = DIFF_EDGES[i][2]
        assert rgba[:3, 0, column].tolist() == [int(colour[j:j + 2], 16) for j in (1, 3, 5)]
    assert not paint_diff(values, np.zeros(values.shape, dtype=bool)).any()


def test_encoded_depth_preserves_centimetres_and_masks_dry_cells():
    values = np.array([[0, 0.04, 0.05, 0.5, 2.56, 7.89]], dtype="float32")
    rgba = paint_value(values, np.ones(values.shape, dtype=bool))
    decoded = rgba[0].astype(int) * 256 + rgba[1].astype(int)
    assert decoded.tolist() == [[0, 4, 5, 50, 256, 789]]
    assert rgba[3].tolist() == [[0, 0, 255, 255, 255, 255]]


def test_scorecard_reports_improvement_and_displacement_without_rounding_buildings():
    buildings = pd.DataFrame({"c_base": [2, 2, 0, 1], "c_after": [1, 2, 2, 0], "people": [43, 12, 17, 8]})
    wet = {"after": [{5: 0.5}, {5: 0.12}]}
    result = scorecard(buildings, "after", "base", wet, [5])
    assert result["buildings_out_of_ge_0p5m"] == 1
    assert result["buildings_into_ge_0p5m"] == 1
    assert result["buildings_better"] == 2 and result["buildings_worse"] == 1
    assert result["people_out_of_ge_0p5m"] == 40 and result["people_into_ge_0p5m"] == 20
    assert result["people_ge_0p5m"] == 30
    assert result["wet_km2_ge_0p5m"] == 0.12


def test_empty_building_group_is_zero_without_losing_wet_area():
    buildings = pd.DataFrame({"c_base": pd.Series(dtype=int), "c_after": pd.Series(dtype=int), "people": pd.Series(dtype=float)})
    result = scorecard(buildings, "after", "base", {"after": [{5: 0.3}, {5: 0.1}]}, [5])
    assert result["buildings"] == result["people_ge_0p5m"] == result["buildings_into_ge_0p5m"] == 0
    assert result["wet_km2_ge_0p5m"] == 0.1
