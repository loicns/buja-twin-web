"""Cut small zones out of finished SFINCS city runs, for the design studio (interface: web/src/zone/contract.ts).

A zone is a square of the city at 5 m. Its bed, roughness and curve numbers are the ones the 20 m city runs used in
their sub-grid tables, and its edges take their water levels from those runs, so the whole city is never recomputed.
Everything here is modelled and not calibrated.

Grids. Row 0 is the northernmost row; cell = row * nx + col. Zones are aligned to the 20 m grid, so every 5 m cell lies
in exactly one city cell (4 x 4 cells of 5 m).

Bed: inputs/elevation_5m_drainage.tif of the run, with the channels and road drains cut in. Natural ground: the
run's 10 m ground repeated to 5 m, open lake at 768 m, exactly as run_sfincs_scenario.py built the bed before cutting.
burn = max(0, natural - bed), so natural ground = ground + burn everywhere.

Ring: all cells of row 0, the last row, column 0 and the last column whose mask is not 0, by increasing cell index.
A SFINCS or browser run holds the ring at the edge levels; every other cell with mask 1 or 3 is computed.

Edge levels: the city level (zs) of the 20 m cell that contains the ring cell, every 30 min from rain onset. A ring cell
is dry (0) when the city cell is dry or its level is less than WET_M above the ring cell's bed.

Runoff that enters down a slope. On a slope the flat 20 m level only fits the low corner of the city cell. The high edge
of the zone would look dry and the thin sheet of water that arrives there would be lost (in Kinama nearly all of the
inflow). So where the city water surface falls by STEEP_M or more between the last city cell outside and the first one
inside (mean weighted by flow, over the three storms), that side of the border cell carries a discharge, not a level:
its ring cells are dry at all times, and the city flow over the 20 m face enters as an inflow in the border cell. The
flow is q = 0.9 K sqrt(drop / 20 m), K the lower of the two sides' mean of h^(5/3)/n over the 5 m beds next to the face:
the friction law and the sub-grid rule of the city run without its inertia. The factor 0.9 comes from the S2 run repeated
with its velocities stored: on the slopes of Kinama the law alone is 9 to 10 % above the run, at 120, 150, 180 and 240 min.
Flat borders and rivers keep levels.

Start: the city level at rain onset in the same way, 0 where it is less than WET_M above the bed. The city run stores
volume as sum(max(0, level - bed)) over the same 5 m beds, so the start volume equals the city's to within WET_M.

Links and inlets: a city link or inflow acts on a whole 20 m cell, whose level starts at its lowest 5 m bed. Here it acts
on the lowest 5 m cell of that city cell which is not on the ring. A pipe that leaves the zone has b = -1 and the city
level at its far end (the lowest bed there when dry). A pipe that enters the zone becomes an inflow with the discharge
the city run computed for it: its far end is often almost dry, and the level alone would make it an endless source.

  .venv/bin/python pipelines/zones.py --out dist/zones          build the demo zones
  cut_zone(name, west, north, out=...)                          one more zone (tools/zone_runner.py, POST /zones)
"""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
import os
import re
import sys
import tempfile
import unicodedata
import warnings
from pathlib import Path

import numpy as np
import rasterio
from rasterio.errors import NotGeoreferencedWarning
from rasterio.windows import Window

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import DEM, HEADLINE, MODEL_BOUNDS, RUNS, burundi_mask  # noqa: E402

REPO = Path(__file__).resolve().parents[1]
OUT = REPO / "dist/zones"
STORMS = ("s1", "s2", "s3")
ROWS, COLS = 1000, 1400           # city grid, 20 m
CITY_M, CELL_M, RATIO = 20, 5, 4
SIZE_M = 2000                     # largest zone
LAKE_Z, LAKE_BED = 770.01, 768.0  # as run_sfincs_scenario.py: open lake in the 10 m ground, and the bed given to it
WET_M = 0.01                      # the city runs' huthresh: shallower water does not flow
STEP_MIN, EDGE_MIN = 5, 30
MIN_SHOWN = 0.5                   # share of a zone that must be modelled land in Burundi
GRIDS = {"ground.gz": "<i4", "burn.gz": "<u2", "rough.gz": "<u2", "cn.gz": "<u2", "mask.gz": "u1"}
CREDIT = ("Modified Copernicus DEM GLO-30, © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided "
          "under COPERNICUS by the European Union and ESA, all rights reserved. © OpenStreetMap contributors (ODbL). "
          "Modelled with SFINCS, not calibrated.")
PIPE_NAME = "Collecteur / Storm drain"   # inflows that are city pipes, not rivers
RUNOFF_NAME = "Ruissellement amont / Upstream runoff"   # inflows that are sheet flow over a steep border
STEEP_M = 0.10                    # fall of the city water surface over one 20 m face from which runoff is a discharge
FLOW_FACTOR = 0.9                 # steady friction flow -> flow of the city run (see above)
MIN_FLOW = 0.005                  # m3/s, smaller inflows of that kind are left out
SIDES = {"north": 0, "east": 1, "south": 2, "west": 3}  # quarter turns that bring the side to the top

# Best demo zone first. West and north edges, EPSG:32735.
ZONES = [
    ("buyenzi-port", {"fr": "Buyenzi, quartier industriel et port", "en": "Buyenzi, industrial quarter and port"},
     760600, 9628400),
    ("kinama-kamenge", {"fr": "Kinama et Kamenge", "en": "Kinama and Kamenge"}, 764000, 9632800),
    ("buterere", {"fr": "Buterere", "en": "Buterere"}, 760400, 9632200),
]


class ZoneError(ValueError):
    """The requested square cannot become a zone. The message is meant for the user."""


# ---- city grid -----------------------------------------------------------------------------------------------------
def snap(west: float, north: float, size: int = SIZE_M) -> tuple[int, int, int, int]:
    """(west, north, city row, city column) of the zone, moved to the nearest 20 m line."""
    if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (west, north, size)):
        raise ZoneError("West, north and size must be numbers (EPSG:32735, metres).")
    if size > SIZE_M or size < 200 or size % CITY_M:
        raise ZoneError(f"A zone is at most {SIZE_M} m wide, and a multiple of {CITY_M} m.")
    x0, y0, x1, y1 = MODEL_BOUNDS
    col = math.floor((west - x0) / CITY_M + 0.5)
    row = math.floor((y1 - north) / CITY_M + 0.5)
    n = int(size) // CITY_M
    if col < 0 or row < 0 or col + n > COLS or row + n > ROWS:
        raise ZoneError(f"The square leaves the modelled area ({x0}-{x1} m east, {y0}-{y1} m north, EPSG:32735). / "
                        "Le carré sort de la zone modélisée.")
    return x0 + col * CITY_M, y1 - row * CITY_M, row, col


def up(grid: np.ndarray, ratio: int = RATIO) -> np.ndarray:
    return np.repeat(np.repeat(grid, ratio, 0), ratio, 1)


def window(path: Path, row: int, col: int, n: int, ratio: int) -> np.ndarray:
    """The zone's part of a raster on the model grid with `ratio` pixels per 20 m."""
    with rasterio.open(path) as ds:
        if ds.crs.to_epsg() != 32735 or tuple(ds.bounds) != MODEL_BOUNDS or ds.shape != (ROWS * ratio, COLS * ratio):
            raise ValueError(f"Unexpected georeferencing for {path}")
        out = ds.read(1, window=Window(col * ratio, row * ratio, n * ratio, n * ratio))
    if not np.isfinite(out).all():
        raise ValueError(f"Missing values in {path}")
    return out


def indexed(run: Path, name: str, dtype: str) -> np.ndarray:
    """A SFINCS binary input on the full 20 m grid, north first (the index is 1-based, by column, from the south)."""
    index = np.fromfile(run / "sfincs.ind", dtype="<u4")
    values = np.fromfile(run / name, dtype=dtype)
    if index[0] != index.size - 1 or values.size != index.size - 1 or not np.isfinite(values).all():
        raise ValueError(f"Invalid indexed array {name} in {run}")
    col, south = np.divmod(index[1:].astype(np.int64) - 1, ROWS)
    out = np.zeros((ROWS, COLS), values.dtype)
    out[ROWS - 1 - south, col] = values
    return out


class CityRun:
    """Water levels and forcing of one finished city run."""

    def __init__(self, storm: str):
        self.storm, self.path = storm, RUNS / HEADLINE[storm]
        info = json.loads((self.path / "run.json").read_text())
        if info["model"]["status"] != 0 or info["model"]["domain"] != "w744":
            raise ValueError(f"{self.path.name} is not a finished run on the w744 domain")
        self.onset = round(info["forcing"]["spinup_hours"] * 3600)
        self.end_minute = round(info["model"]["sim_hours"] * 60) - self.onset // 60
        self.edge_minutes = list(range(0, self.end_minute + 1, EDGE_MIN))

    def _series(self, name: str) -> np.ndarray:
        """Columns of an ASCII time series from rain onset to the end, one row per 5 minutes."""
        table = np.loadtxt(self.path / name, ndmin=2)
        table = table[table[:, 0] >= self.onset]
        expected = self.onset + np.arange(self.end_minute // STEP_MIN + 1) * STEP_MIN * 60
        if table.shape[0] != expected.size or not np.array_equal(table[:, 0], expected):
            raise ValueError(f"{name} of {self.path.name} is not a 5-minute series up to the end of the run")
        return table[:, 1:]

    def rain(self) -> np.ndarray:
        return self._series("sfincs.precip")[:-1, 0]

    def inflows(self) -> tuple[np.ndarray, np.ndarray, list[str]]:
        names = [b["name"] for b in json.loads((self.path / "inputs/inflow_basins.json").read_text())]
        xy = np.loadtxt(self.path / "sfincs.src", usecols=[0, 1])
        q = self._series("sfincs.dis")
        if not len(names) == len(xy) == q.shape[1]:
            raise ValueError(f"Inflow points and discharges of {self.path.name} do not match")
        return xy, q, names

    def pipe_flow(self) -> np.ndarray:
        """Discharge of every city pipe [5 min from onset, pipe], m3/s, from the run's 10-minute history file."""
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", NotGeoreferencedWarning)
            source = f'netcdf:"{self.path}/sfincs_his.nc"'
            # GDAL takes the time axis for a north axis and turns it over unless told not to
            with rasterio.Env(GDAL_NETCDF_BOTTOMUP="NO"), rasterio.open(source + ":drainage_discharge") as ds:
                q = np.atleast_2d(ds.read(1)).astype(float)
        times = np.arange(q.shape[0]) * 600                               # dthisout of the city runs, checked here:
        if times[-1] != self.onset + self.end_minute * 60 or not np.isfinite(q).all() or q.min() < 0 or q.max() > 100 or q[0].any():
            raise ValueError(f"Unexpected pipe discharges in {self.path.name}")
        wanted = self.onset + np.arange(self.end_minute // STEP_MIN + 1) * STEP_MIN * 60
        return np.stack([np.interp(wanted, times, column) for column in q.T], 1)

    def levels(self, row: int, col: int, n: int, more: list[tuple[int, int]]) -> tuple[np.ndarray, np.ndarray]:
        """zs [edge time, row, col] of the zone and [edge time, k] of more city cells, NaN where dry."""
        r0, r1 = min([row, *(r for r, _ in more)]), max([row + n - 1, *(r for r, _ in more)]) + 1
        c0, c1 = min([col, *(c for _, c in more)]), max([col + n - 1, *(c for _, c in more)]) + 1
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", NotGeoreferencedWarning)  # x and y are sub-datasets of the NetCDF
            source = f'netcdf:"{self.path}/sfincs_map.nc"'
            with rasterio.open(source + ":y") as y:
                if y.read(1, window=((0, 1), (0, 1)))[0, 0] != MODEL_BOUNDS[3] - CITY_M / 2:
                    raise ValueError("Expected a north-first map")
            bands = [1 + (self.onset + m * 60) // 1800 for m in self.edge_minutes]
            with rasterio.open(source + ":zs") as ds:
                times = [int(float(ds.tags(b)["NETCDF_DIM_time"])) for b in (bands[0], bands[-1])]
                if ds.shape != (ROWS, COLS) or times != [self.onset, self.onset + self.end_minute * 60]:
                    raise ValueError(f"Unexpected map times in {self.path.name}")
                z = ds.read(bands, window=Window(c0, r0, c1 - c0, r1 - r0), masked=True).astype(float).filled(np.nan)
        z[(z == 0) | (z < 700)] = np.nan
        if np.nanmax(z, initial=700) > 1100:
            raise ValueError(f"Invalid water level in {self.path.name}")
        extra = np.stack([z[:, r - r0, c - c0] for r, c in more], 1) if more else np.empty((len(z), 0))
        return z[:, row - r0:row - r0 + n, col - c0:col - c0 + n], extra


# ---- one zone ------------------------------------------------------------------------------------------------------
def ring_cells(mask: np.ndarray) -> np.ndarray:
    """Indices of the ring: border cells with a non-zero mask, by increasing cell index."""
    border = np.zeros(mask.shape, bool)
    border[[0, -1], :] = border[:, [0, -1]] = True
    return np.flatnonzero(border & (mask > 0))


def edge_levels(city: np.ndarray, bed: np.ndarray, ring: np.ndarray) -> np.ndarray:
    """Levels [time, ring cell] in metres, NaN dry, from the city levels [time, city row, city col] of the zone."""
    r, c = np.divmod(ring, bed.shape[1])
    level = city[:, r // RATIO, c // RATIO]
    return np.where(level - bed.ravel()[ring] >= WET_M, level, np.nan)


def face_flow(city: np.ndarray, bed: np.ndarray, rough: np.ndarray) -> dict[str, tuple[np.ndarray, np.ndarray]]:
    """Discharge into the zone (m3/s) and fall of the water surface (m) at every 20 m face of its border.

    The arrays hold the zone and one city cell more on every side. Returns side -> (flow, fall), each [time, face],
    faces from west to east or from north to south.
    """
    low = bed.reshape(city.shape[1], RATIO, city.shape[2], RATIO).min((1, 3))
    level = np.where(np.isfinite(city), city, low)
    out = {}
    for side, turns in SIDES.items():
        b, n = np.rot90(bed, turns), np.rot90(rough, turns)
        z = np.rot90(level, turns, axes=(1, 2))[:, :2, 1:-1]
        upper = z.max(1)

        def conveyance(first, b=b, n=n, upper=upper):
            """Mean of h^(5/3)/n over the half city cell of two rows from `first`."""
            half = [a[first:first + RATIO // 2, RATIO:-RATIO].T.reshape(-1, RATIO * RATIO // 2) for a in (b, n)]
            return (np.maximum(0, upper[:, :, None] - half[0]) ** (5 / 3) / half[1]).mean(2)

        fall = z[:, 0] - z[:, 1]
        flow = FLOW_FACTOR * CITY_M * np.minimum(conveyance(RATIO // 2), conveyance(RATIO)) * np.sqrt(np.abs(fall) / CITY_M) * np.sign(fall)
        # after an odd number of turns to the top, the order along the side is south to north or east to west: undo it
        out[side] = (flow, fall) if side in ("north", "east") else (flow[:, ::-1], fall[:, ::-1])
    return out


def steep_faces(flows: list[dict]) -> dict[str, np.ndarray]:
    """Faces (True) where water enters down a slope, the same for all storms."""
    out = {}
    for side in SIDES:
        entering = [np.maximum(f[side][0], 0) for f in flows]
        total = sum(q.sum(0) for q in entering)
        fall = sum((q * f[side][1]).sum(0) for q, f in zip(entering, flows, strict=True)) / np.maximum(total, 1e-12)
        out[side] = (fall >= STEEP_M) & (np.max([q.max(0) for q in entering], 0) >= MIN_FLOW)
    return out


def border(side: str, face: int, n: int) -> tuple[tuple[int, int], np.ndarray]:
    """City cell (zone row, column) inside a face, and the four ring cells along it, for a zone of n x n city cells."""
    along = np.arange(face * RATIO, face * RATIO + RATIO)
    size = n * RATIO
    return {"north": ((0, face), along), "south": ((n - 1, face), (size - 1) * size + along),
            "west": ((face, 0), along * size), "east": ((face, n - 1), along * size + size - 1)}[side]


def start_level(city: np.ndarray, bed: np.ndarray, mask: np.ndarray) -> np.ndarray:
    level = up(city)
    return np.where((mask > 0) & (level - bed >= WET_M), level, np.nan)


def lowest_cell(bed: np.ndarray, row: int, col: int, mask: np.ndarray) -> int:
    """The lowest 5 m cell of a city cell (zone rows and columns), leaving out the ring."""
    ny, nx = bed.shape
    best = None
    for r in range(row * RATIO, row * RATIO + RATIO):
        for c in range(col * RATIO, col * RATIO + RATIO):
            if 0 < r < ny - 1 and 0 < c < nx - 1 and mask[r, c] and (best is None or bed[r, c] < best[0]):
                best = (bed[r, c], r * nx + c)
    if best is None:
        raise ValueError("A link or inflow falls on an inactive cell")
    return best[1]


def city_cell(x: float, y: float) -> tuple[int, int]:
    return math.floor((MODEL_BOUNDS[3] - y) / CITY_M), math.floor((x - MODEL_BOUNDS[0]) / CITY_M)


def millimetres(level: np.ndarray) -> np.ndarray:
    return np.where(np.isfinite(level), np.rint(np.nan_to_num(level) * 1000), 0).astype("<i4")


def grids(row: int, col: int, n: int) -> dict[str, np.ndarray]:
    run = RUNS / HEADLINE["s2"]
    z10 = window(run / "inputs/elevation_10m.tif", row, col, n, 2)
    bed = window(run / "inputs/elevation_5m_drainage.tif", row, col, n, RATIO).astype(float)
    natural = up(np.where(z10 <= LAKE_Z, LAKE_BED, z10), 2).astype(float)
    rough = window(run / "inputs/manning_5m_drainage.tif", row, col, n, RATIO)
    part = np.s_[row:row + n, col:col + n]
    active = indexed(run, "sfincs.msk", "u1")[part] > 0
    retention = indexed(run, "sfincs.scs", "<f4")[part]                   # S in inches
    with rasterio.open(DEM) as d:
        w = Window(col * 2, row * 2, n * 2, n * 2)
        land = burundi_mask(d.window_transform(w), (n * 2, n * 2)) & (d.read(1, window=w) > LAKE_Z)
    act5 = up(active)
    mask = np.where(act5, np.where(up(land, 2), 3, 1), 0).astype("u1")
    shown = float((mask == 3).mean())
    if shown < MIN_SHOWN:
        raise ZoneError(f"Only {shown:.0%} of this square is modelled land in Burundi (at least {MIN_SHOWN:.0%} is "
                        "needed). Move it away from the lake, the border or the edge of the model. / Ce carré contient trop "
                        "peu de terres modélisées au Burundi. Éloignez-le du lac, de la frontière ou du bord du modèle.")
    bed_mm = np.where(act5, np.rint(bed * 1000), 0)
    burn = np.where(act5, np.maximum(0, np.rint(natural * 1000) - bed_mm), 0)
    cn = np.where(act5, 1000 / (10 + up(retention)), 0)
    n_mm = np.where(act5, rough * 10000, 0)
    if (bed_mm[act5].min() < 760_000 or bed_mm[act5].max() > 1_100_000 or burn.max() > 65_000
            or cn[act5].min() < 30 or cn[act5].max() > 100 or n_mm[act5].min() <= 0 or n_mm.max() > 65_000):
        raise ValueError("Invalid ground, roughness or soil values")
    return {"ground.gz": bed_mm.astype("<i4"), "burn.gz": burn.astype("<u2"), "rough.gz": np.rint(n_mm).astype("<u2"),
            "cn.gz": np.rint(cn * 100).astype("<u2"), "mask.gz": mask}


def same_model() -> None:
    """The three storms share one ground, roughness, soil and pipe network; a zone stores them once."""
    first = RUNS / HEADLINE["s1"]
    for name in ("sfincs.ind", "sfincs.msk", "sfincs.scs", "sfincs.drn", "sfincs.src",
                 "inputs/elevation_5m_drainage.tif", "inputs/manning_5m_drainage.tif", "inputs/elevation_10m.tif"):
        a = (first / name).read_bytes()
        for storm in STORMS[1:]:
            if (RUNS / HEADLINE[storm] / name).read_bytes() != a:
                raise ValueError(f"{name} differs between the city runs")


# ---- files ---------------------------------------------------------------------------------------------------------
def atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".tmp-", delete=False) as tmp:
        tmp.write(data)
    os.chmod(tmp.name, 0o644)
    os.replace(tmp.name, path)


def write_grid(folder: Path, name: str, values: np.ndarray) -> dict:
    blob = gzip.compress(values.tobytes(), compresslevel=6, mtime=0)
    atomic(folder / name, blob)
    return {"bytes": len(blob), "sha256": hashlib.sha256(blob).hexdigest()}


def read_grid(folder: Path, name: str, info: dict, dtype: str) -> np.ndarray:
    blob = (folder / name).read_bytes()
    if len(blob) != info["bytes"] or hashlib.sha256(blob).hexdigest() != info["sha256"]:
        raise ValueError(f"{name} does not match zone.json")
    return np.frombuffer(gzip.decompress(blob), dtype)


def read_zone(folder: Path) -> tuple[dict, dict[str, np.ndarray]]:
    """Load a zone and check every file: size, hash, value range and finite numbers."""
    zone = json.loads((folder / "zone.json").read_text())
    cells = zone["nx"] * zone["ny"]
    if (zone["version"], zone["crs"], zone["cellM"]) != (1, 32735, CELL_M) or cells * CELL_M ** 2 != zone["sizeM"] ** 2:
        raise ValueError("Unsupported zone")
    data = {name: read_grid(folder, name, zone["files"][name], dtype) for name, dtype in GRIDS.items()}
    if any(a.size != cells for a in data.values()):
        raise ValueError("A grid has the wrong size")
    active = data["mask.gz"] > 0
    bed = data["ground.gz"]
    ring = ring_cells(data["mask.gz"].reshape(zone["ny"], zone["nx"]))
    if not np.isin(data["mask.gz"], (0, 1, 3)).all() or not (bed[active] > 700_000).all():
        raise ValueError("Invalid mask or ground")
    for s in STORMS:
        storm = zone["storms"][s]
        start = read_grid(folder, f"{s}-start.gz", zone["files"][f"{s}-start.gz"], "<i4")
        edge = read_grid(folder, f"{s}-edge.gz", zone["files"][f"{s}-edge.gz"], "<i4")
        times = storm["edgeMinutes"]
        if start.size != cells or edge.size != ring.size * len(times):
            raise ValueError(f"{s}: wrong number of levels")
        edge = edge.reshape(len(times), ring.size)
        if times[0] != 0 or times[-1] != storm["endMinute"] or (np.diff(times) <= 0).any():
            raise ValueError(f"{s}: wrong edge times")
        if ((start != 0) & ((start <= bed) | ~active)).any() or ((edge != 0) & (edge <= bed[ring])).any():
            raise ValueError(f"{s}: a level is below the ground")
        series = [storm["rainMmh"], *(i["flow"][s] for i in zone["inlets"]),
                  *(link["outside"][s] for link in zone["links"] if "outside" in link)]
        if not all(np.isfinite(v).all() and min(v) >= 0 for v in series):
            raise ValueError(f"{s}: invalid rain, flow or level series")
        if len(storm["rainMmh"]) * STEP_MIN != storm["endMinute"]:
            raise ValueError(f"{s}: rain does not cover the storm")
        data[f"{s}-start.gz"], data[f"{s}-edge.gz"] = start, edge
    for link in zone["links"]:
        ends = [link["a"], link["b"]]
        if ("outside" in link) != (-1 in ends) or ends == [-1, -1] or link["coef"] <= 0:
            raise ValueError("Invalid link")
        if any(e != -1 and not (0 <= e < cells and active[e]) for e in ends):
            raise ValueError("A link ends on an inactive cell")
    if any(not (0 <= i["cell"] < cells and active[i["cell"]]) for i in zone["inlets"]):
        raise ValueError("An inflow is on an inactive cell")
    return zone, data


def slug(text: str) -> str:
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")[:32].strip("-") or "zone"


def current_release() -> str:
    path = REPO / "dist/current.json"
    return json.loads(path.read_text())["current"] if path.exists() else "v20261217"


def cut_zone(name: str | dict, west: float, north: float, *, out: Path = OUT, zone_id: str | None = None,
             size: int = SIZE_M) -> dict:
    """Write one zone and list it in index.json. Returns its ZoneEntry. Raises ZoneError with a message for the user."""
    names = {"fr": name, "en": name} if isinstance(name, str) else {k: name[k] for k in ("fr", "en")}
    if not all(isinstance(v, str) and 0 < len(v.strip()) <= 80 for v in names.values()):
        raise ZoneError("Give the zone a name of at most 80 characters.")
    zone_id = zone_id or slug(names["fr"])
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,39}", zone_id):
        raise ZoneError("A zone id uses lower-case letters, digits and hyphens (at most 40).")
    west, north, row, col = snap(west, north, size)
    n = size // CITY_M
    arrays = grids(row, col, n)
    mask = arrays["mask.gz"]
    bed = arrays["ground.gz"] / 1000
    ring = ring_cells(mask)
    folder = out / zone_id
    files = {k: write_grid(folder, k, v) for k, v in arrays.items()}

    drn = np.loadtxt(RUNS / HEADLINE["s2"] / "sfincs.drn", usecols=range(6), ndmin=2)
    if not (drn[:, 4] == 3).all() or not (drn[:, 5] > 0).all():
        raise ValueError("Unsupported pipe type in sfincs.drn")
    inside = lambda rc: row <= rc[0] < row + n and col <= rc[1] < col + n  # noqa: E731
    links, outside, entering = [], {}, {}                                 # entering: receiving cell -> city pipes
    for pipe, (x, y, xx, yy, _, coef) in enumerate(drn):
        ends = [city_cell(x, y), city_cell(xx, yy)]
        if not any(map(inside, ends)):
            continue
        cells = [lowest_cell(bed, r - row, c - col, mask) if inside((r, c)) else -1 for r, c in ends]
        if cells[0] == -1:
            entering.setdefault(cells[1], []).append(pipe)
            continue
        if cells[0] == cells[1]:
            continue                                                      # a pipe inside one city cell moves no water
        links.append({"a": cells[0], "b": cells[1], "coef": float(coef)})
        if cells[1] == -1:
            links[-1]["outside"] = {}
            outside[len(links) - 1] = ends[1]

    storms, inlets = {}, {}
    runs = {s: CityRun(s) for s in STORMS}
    # one city cell more on every side; a zone on the edge of the model has nothing outside and keeps levels
    inner = 0 < row and 0 < col and row + n < ROWS and col + n < COLS
    steep = {side: np.zeros(n, bool) for side in SIDES}
    if inner:
        path = runs["s2"].path / "inputs"
        wide = [window(path / name, row - 1, col - 1, n + 2, RATIO).astype(float)
                for name in ("elevation_5m_drainage.tif", "manning_5m_drainage.tif")]
        flows = {s: face_flow(runs[s].levels(row - 1, col - 1, n + 2, [])[0], *wide) for s in STORMS}
        steep = steep_faces(list(flows.values()))
    dry = np.zeros(mask.size, bool)
    for side, faces in steep.items():
        for face in np.flatnonzero(faces):
            dry[border(side, face, n)[1]] = True
    for s in STORMS:
        run = runs[s]
        rain = run.rain()
        storms[s] = {"run": run.path.name, "endMinute": run.end_minute, "rainMmh": [round(float(v), 3) for v in rain],
                     "edgeMinutes": run.edge_minutes}
        city, beyond = run.levels(row, col, n, list(outside.values()))
        files[f"{s}-start.gz"] = write_grid(folder, f"{s}-start.gz", millimetres(start_level(city[0], bed, mask)))
        files[f"{s}-edge.gz"] = write_grid(folder, f"{s}-edge.gz",
                                             millimetres(np.where(dry[ring], np.nan, edge_levels(city, bed, ring))))
        for k, (i, (r, c)) in enumerate(outside.items()):
            low = float(window(run.path / "inputs/elevation_5m_drainage.tif", r, c, 1, RATIO).min())
            links[i]["outside"][s] = [round(float(v), 3) for v in np.fmax(beyond[:, k], low)]
        xy, q, labels = run.inflows()
        for k, (x, y) in enumerate(xy):
            r, c = city_cell(x, y)
            if inside((r, c)):
                entry = inlets.setdefault(k, {"name": labels[k], "cell": lowest_cell(bed, r - row, c - col, mask),
                                              "flow": {}})
                entry["flow"][s] = [round(float(v), 3) for v in q[:, k]]
        minutes = np.arange(run.end_minute // STEP_MIN + 1) * STEP_MIN
        for side, faces in steep.items():
            for face in np.flatnonzero(faces):
                (r, c), _ = border(side, face, n)
                cell = lowest_cell(bed, r, c, mask)
                q = np.interp(minutes, run.edge_minutes, np.maximum(flows[s][side][0][:, face], 0))
                entry = inlets.setdefault((side, face), {"name": RUNOFF_NAME, "cell": cell, "flow": {}})
                entry["flow"][s] = [round(float(v), 3) for v in q]
        if entering:
            q = run.pipe_flow()
            if q.shape[1] != len(drn):
                raise ValueError(f"Pipe discharges of {run.path.name} do not match sfincs.drn")
            for cell, pipes in entering.items():
                entry = inlets.setdefault(("pipe", cell), {"name": PIPE_NAME, "cell": cell, "flow": {}})
                entry["flow"][s] = [round(float(v), 3) for v in q[:, pipes].sum(1)]

    entry = {"id": zone_id, "name": names, "west": west, "north": north, "sizeM": size}
    zone = {**entry, "version": 1, "release": current_release(), "crs": 32735, "datum": "EGM2008",
            "nx": size // CELL_M, "ny": size // CELL_M, "cellM": CELL_M, "storms": storms,
            "inlets": list(inlets.values()), "links": links, "files": files, "credit": CREDIT}
    atomic(folder / "zone.json", json.dumps(zone, allow_nan=False, ensure_ascii=False, separators=(",", ":")).encode())
    read_zone(folder)
    index = out / "index.json"
    listed = json.loads(index.read_text()) if index.exists() else []
    at = next((i for i, z in enumerate(listed) if z["id"] == zone_id), len(listed))
    listed[at:at + 1] = [entry]
    atomic(index, json.dumps(listed, ensure_ascii=False, indent=1).encode())
    return entry


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, default=OUT)
    out = parser.parse_args().out
    same_model()
    for zone_id, name, west, north in ZONES:
        cut_zone(name, west, north, out=out, zone_id=zone_id)
        zone, data = read_zone(out / zone_id)
        mask = data["mask.gz"]
        size = sum(f["bytes"] for f in zone["files"].values()) / 1e6
        print(f"{zone_id}: {(mask == 3).mean():.0%} shown, {len(zone['links'])} pipes "
              f"({sum('outside' in v for v in zone['links'])} leave the zone), {len(zone['inlets'])} inflows, {size:.2f} MB")
    order = [z[0] for z in ZONES]
    listed = json.loads((out / "index.json").read_text())
    listed.sort(key=lambda z: order.index(z["id"]) if z["id"] in order else len(order))
    atomic(out / "index.json", json.dumps(listed, ensure_ascii=False, indent=1).encode())


if __name__ == "__main__":
    main()
