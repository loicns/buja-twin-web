"""Local job runner of the design studio: computes one zone design at 5 m with SFINCS in Docker.

  .venv/bin/python tools/zone_runner.py [--port 5190]

API: web/src/zone/contract.ts. Loopback only, one job at a time, no upload. Results are modelled and not calibrated.

A job is a folder, .cache/zone-jobs/<id>/, that holds everything it needs:
  job.json      size of the grid, storm, minutes, position of the zone in the SFINCS grid
  sfincs/       SFINCS inputs, then its log
  result.json   {storm, minutes, seconds}, written last: its presence means that the job finished
  waiting       empty, there from the request until the job ends: a runner that starts again takes these jobs up
  level.gz      i4 millimetres, 0 dry, north row first, one grid per 10 minutes
prepare() writes a folder from a zone and a request. run_job() takes that folder and nothing else, so another worker
could run the same folder. The id is a hash of the inputs: the same request returns the finished job, also when
Docker is off.

SFINCS model of a zone. Regular 5 m grid without sub-grid tables (the 5 m cells are the sub-grid pixels of the city
run). Same rain, curve numbers (scsfile), Manning, one-way pipes (sfincs.drn, type 3) and numerical settings as the
city runs, but for huthresh: 1 mm, not 10 mm. Without sub-grid tables SFINCS takes huthresh off the flow depth of every
face, so with 10 mm the thin runoff on slopes stays where it falls. Depths under 10 mm are reported as dry. Time 0 is rain onset. Ring cells are water level boundaries (mask 2), one boundary point per
cell at its exact centre, so each cell gets its own series. Where the edge is dry the level is the bed: water may
leave there and none can enter. A pipe end outside the zone is a small basin south of the zone: a boundary cell held at
the city level, next to one computed cell on which the pipe acts.
"""
from __future__ import annotations

import argparse
import atexit
import gzip
import hashlib
import json
import math
import os
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import warnings
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "pipelines"))
import zones as zonelib  # noqa: E402

IMAGE = "deltares/sfincs-cpu:latest"
SOLVER = "SFINCS 2.5.0"
MODEL = 1                      # raise when prepare() or collect() changes, so that old results are not reused
JOBS = REPO / ".cache/zone-jobs"
LABEL = "bujumbura-zone-runner"
PORT = 5190
STEP_MIN = 10
MAX_BODY = 12_000_000
MAX_QUEUE = 12
MAX_ZONES = 40
TIME_LIMIT_S = 3600
HUTHRESH_M = 0.001
BASIN_M = 1.5                  # water depth kept in the basins of outside pipe ends
JOB_ID = r"[0-9a-f]{24}"
ORIGIN = re.compile(r"http://(localhost|127\.0\.0\.1)(:\d{1,5})?")
DOCKER_OFF = ("Docker is not running on this computer. Open Docker Desktop, wait until it is ready, then start the run "
              "again. / Docker ne fonctionne pas sur cet ordinateur. Ouvrez Docker Desktop, puis relancez le calcul.")
NO_IMAGE = f"The SFINCS image {IMAGE} is not installed in Docker on this computer. / L’image SFINCS n’est pas installée."


class BadRequest(ValueError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


class Cancelled(Exception):
    pass


# ---- request -------------------------------------------------------------------------------------------------------
def integer(value, low: int, high: int, what: str) -> int:
    if type(value) is not int or not low <= value <= high:
        raise BadRequest(f"{what} must be a whole number from {low} to {high}.")
    return value


def number(value, low: float, high: float, what: str) -> float:
    if type(value) not in (int, float) or not math.isfinite(value) or not low <= value <= high:
        raise BadRequest(f"{what} must be a number from {low:g} to {high:g}.")
    return float(value)


def integers(values, what: str) -> np.ndarray:
    if not isinstance(values, list) or not all(type(v) is int and abs(v) < 2 ** 31 for v in values):
        raise BadRequest(f"{what} must be a list of whole numbers.")
    return np.array(values, dtype=np.int64)


def clean_request(body, zone_dir: Path) -> tuple[dict, dict, dict]:
    """Check a JobRequest. Returns (request in canonical form, zone, zone data)."""
    fields = {"zone", "storm", "untilMinute", "cells", "groundMm", "rough", "links"}
    if not isinstance(body, dict) or set(body) != fields:
        raise BadRequest(f"A job has exactly these fields: {', '.join(sorted(fields))}.")
    if not isinstance(body["zone"], str) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,39}", body["zone"]):
        raise BadRequest("Invalid zone id.")
    folder = zone_dir / body["zone"]
    if not (folder / "zone.json").is_file():
        raise BadRequest("Unknown zone.", 404)
    if body["storm"] not in zonelib.STORMS:
        raise BadRequest("The storm must be s1, s2 or s3.")
    zone, data = zonelib.read_zone(folder)
    storm = zone["storms"][body["storm"]]
    until = integer(body["untilMinute"], STEP_MIN, storm["endMinute"], "untilMinute")
    if until % STEP_MIN:
        raise BadRequest(f"untilMinute must be a multiple of {STEP_MIN}.")

    total = zone["nx"] * zone["ny"]
    cells, ground, rough = (integers(body[k], k) for k in ("cells", "groundMm", "rough"))
    if not cells.size == ground.size == rough.size or cells.size > total:
        raise BadRequest("cells, groundMm and rough must have the same length.")
    if cells.size:
        order = np.argsort(cells, kind="stable")
        cells, ground, rough = cells[order], ground[order], rough[order]
        if cells[0] < 0 or cells[-1] >= total or (np.diff(cells) == 0).any():
            raise BadRequest("A changed cell is outside the zone or listed twice.")
        if (data["mask.gz"][cells] == 0).any():
            raise BadRequest("A changed cell is outside the model.")
        change = np.abs(ground - data["ground.gz"][cells])
        if change.max() > 40_000:
            raise BadRequest("The ground can change by at most 40 m.")
        if rough.min() < 50 or rough.max() > 10_000:
            raise BadRequest("Roughness must be from 50 to 10000 (Manning n x 10000).")

    if not isinstance(body["links"], list) or len(body["links"]) > 600:
        raise BadRequest("links must be a list of at most 600 pipes.")
    links = []
    for link in body["links"]:
        if not isinstance(link, dict) or not {"a", "b", "coef"} <= set(link) <= {"a", "b", "coef", "outside"}:
            raise BadRequest("A pipe has the fields a, b, coef and, when one end leaves the zone, outside.")
        a, b = (integer(link[k], -1, total - 1, f"Pipe end {k}") for k in "ab")
        if a == b or any(e >= 0 and data["mask.gz"][e] == 0 for e in (a, b)):
            raise BadRequest("The two ends of a pipe must be different cells inside the model.")
        out = {"a": a, "b": b, "coef": number(link["coef"], 0, 1000, "Pipe coefficient")}
        if -1 in (a, b):
            series = link.get("outside", {})
            series = series.get(body["storm"]) if isinstance(series, dict) else None
            if not isinstance(series, list) or len(series) != len(storm["edgeMinutes"]):
                raise BadRequest("A pipe that leaves the zone needs one outside level per edge time.")
            out["level"] = [round(number(v, 700, 1200, "Outside level"), 3) for v in series]
        if out["coef"] > 0:
            links.append(out)
    request = {"zone": zone["id"], "storm": body["storm"], "untilMinute": until, "cells": cells.tolist(),
               "groundMm": ground.tolist(), "rough": rough.tolist(), "links": links}
    return request, zone, data


def job_id(request: dict, zone: dict) -> str:
    """The same inputs give the same id: the design, the zone's own files and its forcing."""
    key = {"model": MODEL, "solver": SOLVER, "request": request, "files": zone["files"], "inlets": zone["inlets"],
           "storm": zone["storms"][request["storm"]], "west": zone["west"], "north": zone["north"]}
    return hashlib.sha256(json.dumps(key, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:24]


# ---- SFINCS inputs -------------------------------------------------------------------------------------------------
def series_text(times, columns: np.ndarray, decimals: int = 3) -> str:
    return "".join(f"{t:.1f} " + " ".join(f"{v:.{decimals}f}" for v in row) + "\n" for t, row in zip(times, columns, strict=True))


def prepare(folder: Path, request: dict, zone: dict, data: dict) -> None:
    """Write a self-contained job folder."""
    nx, ny, dx = zone["nx"], zone["ny"], zone["cellM"]
    s, storm = request["storm"], zone["storms"][request["storm"]]
    ground, rough = data["ground.gz"].astype(np.int64), data["rough.gz"].astype(np.int64)
    cells = np.array(request["cells"], dtype=np.int64)
    ground[cells], rough[cells] = request["groundMm"], request["rough"]
    bed = ground.reshape(ny, nx) / 1000
    mask = data["mask.gz"].reshape(ny, nx)
    ring = zonelib.ring_cells(mask)
    msk = (mask > 0).astype("u1")
    msk.ravel()[ring] = 2
    start = data[f"{s}-start.gz"].reshape(ny, nx) / 1000
    level0 = np.maximum(start, bed)
    edge = data[f"{s}-edge.gz"].reshape(-1, ring.size) / 1000
    edge = np.maximum(edge, bed.ravel()[ring])
    retention = np.where(mask > 0, 1000 / (np.maximum(data["cn.gz"].reshape(ny, nx), 1) / 100) - 10, 0)
    manning = rough.reshape(ny, nx) / 10000
    until = request["untilMinute"]
    stop = until * 60
    last = next(i for i, m in enumerate(storm["edgeMinutes"]) if m >= until) + 1
    edge_s = [m * 60 for m in storm["edgeMinutes"][:last]]

    # Basins of the outside pipe ends: rows of (held cell, computed cell, gap) below an empty row
    outside = [link for link in request["links"] if -1 in (link["a"], link["b"])]
    per_row = nx // 3
    extra = 0 if not outside else 1 + 2 * math.ceil(len(outside) / per_row)
    shape = (ny + extra, nx)

    def grow(values, fill=0.0):
        return np.vstack([values, np.full((extra, nx), fill, values.dtype)]) if extra else values

    bed, msk, level0, manning, retention = grow(bed), grow(msk), grow(level0), grow(manning, 0.03), grow(retention)
    west, south = zone["west"], zone["north"] - shape[0] * dx

    def centre(row, col):
        return west + (col + 0.5) * dx, zone["north"] - (row + 0.5) * dx

    points = [centre(*divmod(int(c), nx)) for c in ring]
    levels = [edge[:last]]
    basins = []
    for k, link in enumerate(outside):
        row, col = ny + 1 + 2 * (k // per_row), 3 * (k % per_row)
        level = np.array(link["level"][:last])
        bed[row, col:col + 2] = level.min() - BASIN_M
        level0[row, col:col + 2] = level[0]
        msk[row, col], msk[row, col + 1] = 2, 1
        points.append(centre(row, col))
        levels.append(level[:, None])
        basins.append(centre(row, col + 1))

    work = folder / "sfincs"
    work.mkdir(parents=True, exist_ok=True)
    flat = np.flatnonzero(msk[::-1].T.ravel() > 0)                       # by column, from the south, as SFINCS counts

    def binary(name, values, dtype):
        (work / name).write_bytes(values[::-1].T.ravel()[flat].astype(dtype).tobytes())

    np.concatenate([[flat.size], flat + 1]).astype("<i4").tofile(work / "sfincs.ind")
    binary("sfincs.msk", msk, "u1")
    binary("sfincs.dep", bed, "<f4")
    binary("sfincs.ini", level0, "<f4")                                    # v2.5.0 reads binary ini files as real*4
    binary("sfincs.man", manning, "<f4")
    binary("sfincs.scs", retention, "<f4")
    (work / "sfincs.bnd").write_text("".join(f"{x:.1f} {y:.1f}\n" for x, y in points))
    (work / "sfincs.bzs").write_text(series_text(edge_s, np.hstack(levels)))
    rain = np.array([*storm["rainMmh"], storm["rainMmh"][-1]])
    (work / "sfincs.precip").write_text(series_text(np.arange(rain.size) * 300, rain[:, None]))
    files = {"depfile": "dep", "inifile": "ini", "mskfile": "msk", "indexfile": "ind", "manningfile": "man",
             "scsfile": "scs", "bndfile": "bnd", "bzsfile": "bzs", "prcfile": "precip"}
    if zone["inlets"]:
        flow = np.array([i["flow"][s] for i in zone["inlets"]]).T
        xy = [centre(*divmod(i["cell"], nx)) for i in zone["inlets"]]
        (work / "sfincs.src").write_text("".join(f"{x:.1f} {y:.1f}\n" for x, y in xy))
        (work / "sfincs.dis").write_text(series_text(np.arange(len(flow)) * 300, flow))
        files |= {"srcfile": "src", "disfile": "dis"}
    if request["links"]:
        basin = iter(basins)
        lines = []
        for link in request["links"]:
            ends = [centre(*divmod(e, nx)) if e >= 0 else next(basin) for e in (link["a"], link["b"])]
            lines.append(" ".join(f"{v:.1f}" for end in ends for v in end) + f" 3 {link['coef']:.4f} 0 0 0 0\n")
        (work / "sfincs.drn").write_text("".join(lines))
        files["drnfile"] = "drn"
    settings = {
        "mmax": nx, "nmax": shape[0], "dx": float(dx), "dy": float(dx), "x0": float(west), "y0": float(south),
        "rotation": 0.0, "tref": "20000101 000000", "tstart": "20000101 000000",
        "tstop": time.strftime("%Y%m%d %H%M%S", time.gmtime(946684800 + stop)), "tspinup": 0.0,
        "dtmapout": STEP_MIN * 60.0, "dtmaxout": 0.0, "dthisout": 600.0, "trstout": -999.0,
        "alpha": 0.5, "huthresh": HUTHRESH_M, "advection": 1, "viscosity": 1, "crsgeo": 0, "epsg": zone["crs"],
        "outputformat": "net", "storevelmax": 0, "storevel": 0, "storecumprcp": 0, "storemeteo": 0,
        **{key: f"sfincs.{name}" for key, name in files.items()},
    }
    (work / "sfincs.inp").write_text("".join(f"{k:<20} = {v}\n" for k, v in settings.items()))
    job = {"model": MODEL, "zone": zone["id"], "storm": s, "untilMinute": until, "nx": nx, "ny": ny,
           "rows": shape[0], "changedCells": len(request["cells"]), "links": len(request["links"])}
    zonelib.atomic(folder / "job.json", json.dumps(job).encode())


# ---- solver --------------------------------------------------------------------------------------------------------
def docker_ready() -> str | None:
    """None when SFINCS can run, otherwise a message for the user."""
    try:
        up = subprocess.run(["docker", "version", "--format", "{{.Server.Version}}"], capture_output=True, timeout=10)
        if up.returncode != 0:
            return DOCKER_OFF
        image = subprocess.run(["docker", "image", "inspect", "-f", "{{.Id}}", IMAGE], capture_output=True, timeout=10)
        return None if image.returncode == 0 else NO_IMAGE
    except (OSError, subprocess.TimeoutExpired):
        return DOCKER_OFF


def remove_container(name: str) -> None:
    subprocess.run(["docker", "rm", "-f", name], capture_output=True, timeout=60)


def progress_of(line: str) -> float | None:
    found = re.match(r"\s*(\d{1,3})% complete", line)
    return min(100, int(found[1])) / 100 if found else None


def solve(folder: Path, on_progress=lambda value: None, cancelled=lambda: False) -> float:
    """Run SFINCS on <folder>/sfincs. Returns the seconds it took."""
    job = json.loads((folder / "job.json").read_text())
    work = (folder / "sfincs").resolve()
    name = "buja-zone-" + folder.name[:40]
    remove_container(name)
    (work / "sfincs_map.nc").unlink(missing_ok=True)
    command = ["docker", "run", "--rm", "--name", name, "--label", LABEL, "--network", "none", "--pull", "never",
               "--platform", "linux/amd64", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
               "-v", f"{work}:/data", IMAGE]
    began = time.monotonic()
    failure = None
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace")
    finished = threading.Event()

    def watch():
        nonlocal failure
        while not finished.wait(0.5):
            if cancelled() or time.monotonic() - began > TIME_LIMIT_S:
                failure = "cancelled" if cancelled() else "The run took too long and was stopped."
                remove_container(name)
                if not finished.wait(5):
                    process.kill()
                return

    watcher = threading.Thread(target=watch, daemon=True)
    watcher.start()
    try:
        with open(work / "stdout.log", "w") as log:
            for line in process.stdout:
                log.write(line)
                log.flush()
                value = progress_of(line)
                if value is not None:
                    on_progress(value)
        code = process.wait()
    finally:
        finished.set()
        watcher.join()
        if process.poll() is None:
            process.kill()
            remove_container(name)
    if failure == "cancelled" or cancelled():
        raise Cancelled
    text = (work / "stdout.log").read_text()
    if failure or code != 0 or "Simulation finished" not in text or not (work / "sfincs_map.nc").exists():
        reason = failure or next((ln.strip() for ln in reversed(text.splitlines()) if "rror" in ln), "") or f"exit code {code}"
        raise RuntimeError(f"SFINCS did not finish: {reason[:300]}")
    if f"v{SOLVER.split()[-1]}" not in text:
        raise RuntimeError(f"The Docker image is not {SOLVER}.")
    if job["rows"] < job["ny"]:
        raise RuntimeError("Invalid job folder")
    return time.monotonic() - began


def read_levels(path: Path, job: dict) -> np.ndarray:
    """zs of the zone [time, row, col], millimetres, north first, 0 dry."""
    import rasterio
    from rasterio.errors import NotGeoreferencedWarning
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", NotGeoreferencedWarning)
        with rasterio.open(f'netcdf:"{path}":y') as ds:
            y = ds.read(1)[:, 0]
        with rasterio.open(f'netcdf:"{path}":zs') as ds:
            times = [round(float(ds.tags(b)["NETCDF_DIM_time"])) for b in range(1, ds.count + 1)]
            z = ds.read(masked=True).astype(float).filled(0)
        with rasterio.open(f'netcdf:"{path}":zb') as ds:
            bed = ds.read(1, masked=True).astype(float).filled(1e9)
    wanted = list(range(0, job["untilMinute"] * 60 + 1, STEP_MIN * 60))
    if times != wanted or z.shape != (len(wanted), job["rows"], job["nx"]):
        raise RuntimeError("SFINCS returned an unexpected set of times or cells")
    if y[0] < y[-1]:
        z, bed = z[:, ::-1], bed[::-1]
    z, bed = z[:, :job["ny"]], bed[:job["ny"]]
    if not np.isfinite(z).all() or z.max() > 1200:
        raise RuntimeError("SFINCS returned invalid water levels (the run became unstable)")
    return np.where((z > 700) & (z - bed >= zonelib.WET_M - 5e-4), np.rint(z * 1000), 0).astype("<i4")


def run_job(folder: Path, on_progress=lambda value: None, cancelled=lambda: False) -> dict:
    """Compute a prepared job folder: the one entry point a worker needs."""
    folder = Path(folder)
    job = json.loads((folder / "job.json").read_text())
    try:
        seconds = solve(folder, on_progress, cancelled)
        level = read_levels(folder / "sfincs/sfincs_map.nc", job)
    except BaseException:
        (folder / "sfincs/sfincs_map.nc").unlink(missing_ok=True)          # a stopped run must not fill the disk
        raise
    zonelib.atomic(folder / "level.gz", gzip.compress(level.tobytes(), compresslevel=5, mtime=0))
    result = {"storm": job["storm"], "minutes": list(range(0, job["untilMinute"] + 1, STEP_MIN)), "seconds": round(seconds, 1)}
    zonelib.atomic(folder / "result.json", json.dumps(result).encode())
    (folder / "sfincs/sfincs_map.nc").unlink(missing_ok=True)              # 25 MB, and level.gz holds the same levels
    return result


# ---- queue ---------------------------------------------------------------------------------------------------------
class Runner:
    def __init__(self, jobs: Path = JOBS, zone_dir: Path = zonelib.OUT, compute=run_job, ready=docker_ready):
        self.jobs, self.zone_dir, self.compute, self.ready = Path(jobs), Path(zone_dir), compute, ready
        self.jobs.mkdir(parents=True, exist_ok=True)
        self.states: dict[str, dict] = {}
        self.queue: list[str] = []
        self.stop_requested: set[str] = set()
        self.started: dict[str, float] = {}
        self.wake = threading.Condition(threading.RLock())
        self.zone_lock = threading.Lock()
        self.closing = False
        self.checked = (-1e9, None)
        self._resume()
        self.thread = threading.Thread(target=self._work, daemon=True)
        self.thread.start()

    def _resume(self) -> None:
        """Queue the jobs that were waiting or running when the last runner stopped, oldest request first."""
        for mark in sorted(self.jobs.glob("*/waiting"), key=lambda p: p.stat().st_mtime_ns):
            folder = mark.parent
            try:
                usable = re.fullmatch(JOB_ID, folder.name) and json.loads((folder / "job.json").read_text())["model"] == MODEL
            except (OSError, ValueError, KeyError):
                usable = False
            if not usable or (folder / "result.json").exists():
                mark.unlink(missing_ok=True)
                continue
            self.states[folder.name] = {"id": folder.name, "state": "queued", "progress": 0, "seconds": 0}
            self.queue.append(folder.name)

    def message(self) -> str | None:
        """Why SFINCS cannot run now, checked at most every 5 s."""
        at, text = self.checked
        if time.monotonic() - at > 5:
            text = self.ready()
            self.checked = (time.monotonic(), text)
        return text

    def health(self) -> dict:
        """ok means that the runner answers. With Docker off it still serves finished runs, and says so in `message`."""
        problem = self.message()
        return {"ok": True, "solver": SOLVER, "cores": os.cpu_count() or 1, "docker": problem is None,
                **({"message": problem} if problem else {})}

    def state(self, key: str) -> dict:
        with self.wake:
            if key not in self.states:
                try:
                    seconds = json.loads((self.jobs / key / "result.json").read_text())["seconds"]
                    if not (self.jobs / key / "level.gz").is_file():
                        raise FileNotFoundError
                except (OSError, ValueError, KeyError):
                    raise BadRequest("Unknown job.", 404) from None
                self.states[key] = {"id": key, "state": "done", "progress": 1, "seconds": seconds}
            state = dict(self.states[key])
            if state["state"] == "running":
                state["seconds"] = round(time.monotonic() - self.started[key], 1)
            return state

    def submit(self, body) -> dict:
        request, zone, data = clean_request(body, self.zone_dir)
        key = job_id(request, zone)
        with self.wake:
            try:
                known = self.state(key)
                if known["state"] in ("queued", "running", "done") and key not in self.stop_requested:
                    return known
                if known["state"] in ("queued", "running"):
                    raise BadRequest("This run is being cancelled. Try again in a few seconds.", 409)
            except BadRequest as error:
                if error.status != 404:
                    raise
            problem = self.message()
            if problem:
                raise BadRequest(problem, 503)
            if len(self.queue) >= MAX_QUEUE:
                raise BadRequest("Too many runs are waiting. Cancel one or try again later.", 429)
            shutil.rmtree(self.jobs / key, ignore_errors=True)
            prepare(self.jobs / key, request, zone, data)
            (self.jobs / key / "waiting").touch()
            self.states[key] = {"id": key, "state": "queued", "progress": 0, "seconds": 0}
            self.queue.append(key)
            self.wake.notify_all()
            return dict(self.states[key])

    def cancel(self, key: str) -> dict:
        with self.wake:
            state = self.state(key)
            if state["state"] == "queued":
                self.queue.remove(key)
                (self.jobs / key / "waiting").unlink(missing_ok=True)
                self.states[key].update(state="cancelled", message="Cancelled.")
            elif state["state"] == "running":
                self.stop_requested.add(key)
                self.wake.wait_for(lambda: self.states[key]["state"] != "running", timeout=20)
            return self.state(key)

    def _work(self) -> None:
        while True:
            with self.wake:
                self.wake.wait_for(lambda: self.queue or self.closing)
                if self.closing:
                    return
                key = self.queue.pop(0)
                self.started[key] = time.monotonic()
                self.states[key].update(state="running")
            try:
                result = self.compute(self.jobs / key, lambda v, k=key: self.states[k].update(progress=round(0.99 * v, 3)),
                                      lambda k=key: self.closing or k in self.stop_requested)
                final = {"state": "done", "progress": 1, "seconds": result["seconds"]}
            except Cancelled:
                final = {"state": "cancelled", "message": "Cancelled."}
            except Exception as error:  # noqa: BLE001 - the worker must survive any job
                print(f"job {key} failed: {error!r}", file=sys.stderr)
                self.checked = (-1e9, None)
                text = self.message() or (str(error) if isinstance(error, RuntimeError) else "The run failed; see the runner's window.")
                final = {"state": "failed", "message": text}
            if final["state"] == "done" or not self.closing:             # a job cut short by closing is taken up next time
                (self.jobs / key / "waiting").unlink(missing_ok=True)
            with self.wake:
                if final["state"] != "done":
                    final["seconds"] = round(time.monotonic() - self.started[key], 1)
                self.states[key].update(final)
                self.stop_requested.discard(key)
                self.wake.notify_all()

    def file(self, key: str, name: str) -> bytes:
        if self.state(key)["state"] != "done":
            raise BadRequest("This run has no result yet.", 409)
        return (self.jobs / key / name).read_bytes()

    def new_zone(self, body) -> dict:
        if not isinstance(body, dict) or not {"name", "west", "north"} <= set(body) <= {"id", "name", "west", "north"}:
            raise BadRequest("A zone has the fields name, west, north and, if wanted, id.")
        name, zone_id = body["name"], body.get("id")
        if not isinstance(name, str) and not (isinstance(name, dict) and set(name) == {"fr", "en"}):
            raise BadRequest("The name must be a text, or {fr, en}.")
        if zone_id is not None and not isinstance(zone_id, str):
            raise BadRequest("Invalid zone id.")
        west, north = (number(body[k], 0, 1e8, k) for k in ("west", "north"))
        with self.zone_lock:
            index = self.zone_dir / "index.json"
            listed = json.loads(index.read_text()) if index.exists() else []
            try:
                west, north, _, _ = zonelib.snap(west, north)
                same = [z for z in listed if (z["west"], z["north"], z["sizeM"]) == (west, north, zonelib.SIZE_M)
                        and zone_id in (None, z["id"])]
                if same:
                    return same[0]
                taken = {z["id"] for z in listed}
                if zone_id in taken:
                    raise BadRequest("Another zone already has this id.", 409)
                if len(listed) >= MAX_ZONES:
                    raise BadRequest("Too many zones on this computer.", 409)
                if zone_id is None:
                    base = zonelib.slug(name if isinstance(name, str) else name["fr"])
                    zone_id = next(i for i in (base, *(f"{base}-{k}" for k in range(2, MAX_ZONES + 2))) if i not in taken)
                return zonelib.cut_zone(name, west, north, out=self.zone_dir, zone_id=zone_id)
            except zonelib.ZoneError as error:
                raise BadRequest(str(error), 422) from None
            except OSError:
                raise BadRequest("The city runs are not on this computer, so no new zone can be cut.", 503) from None

    def close(self) -> None:
        with self.wake:
            self.closing = True
            self.wake.notify_all()
        self.thread.join(timeout=20)


# ---- HTTP ----------------------------------------------------------------------------------------------------------
def handler(runner: Runner, port: int):
    hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        server_version, sys_version = "zone-runner", ""
        timeout = 30

        def log_message(self, *_):
            pass

        def send(self, status: int, blob: bytes = b"", kind: str = "application/json") -> None:
            self.send_response(status)
            origin = self.headers.get("Origin", "")
            if ORIGIN.fullmatch(origin):
                self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            if status >= 400:
                self.close_connection = True
                self.send_header("Connection", "close")
            if blob:
                self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(blob)))
            self.end_headers()
            self.wfile.write(blob)

        def answer(self, action) -> None:
            try:
                if self.headers.get("Host", "").lower() not in hosts:
                    raise BadRequest("Unknown host.", 403)
                origin = self.headers.get("Origin")
                if origin is not None and not ORIGIN.fullmatch(origin):
                    raise BadRequest("This page may not use the runner.", 403)
                out = action()
                if isinstance(out, bytes):
                    self.send(200, out, "application/octet-stream")
                else:
                    self.send(200, json.dumps(out, ensure_ascii=False).encode())
            except BadRequest as error:
                self.send(error.status, json.dumps({"message": str(error)}, ensure_ascii=False).encode())
            except (BrokenPipeError, ConnectionResetError, TimeoutError):
                self.close_connection = True
            except Exception as error:  # noqa: BLE001
                print(f"request failed: {error!r}", file=sys.stderr)
                self.send(500, b'{"message":"The runner had an internal error; see its window."}')

        def body(self):
            if self.headers.get("Content-Type", "").split(";")[0].strip() != "application/json":
                raise BadRequest("Send JSON.", 415)
            length = self.headers.get("Content-Length", "")
            if not re.fullmatch(r"\d{1,9}", length) or "Transfer-Encoding" in self.headers:
                raise BadRequest("Content-Length is required.", 411)
            if int(length) > MAX_BODY:
                raise BadRequest("The request is too large.", 413)

            def refuse(_):
                raise ValueError("not a finite number")
            try:
                return json.loads(self.rfile.read(int(length)), parse_constant=refuse)
            except (ValueError, RecursionError):
                raise BadRequest("Invalid JSON.") from None

        def do_OPTIONS(self):
            host = self.headers.get("Host", "").lower()
            origin = self.headers.get("Origin", "")
            if host not in hosts or not ORIGIN.fullmatch(origin):
                self.send(403)
                return
            self.send_response(204)
            for key, value in {"Access-Control-Allow-Origin": origin, "Vary": "Origin",
                               "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type",
                               "Access-Control-Allow-Private-Network": "true", "Access-Control-Max-Age": "600",
                               "Content-Length": "0"}.items():
                self.send_header(key, value)
            self.end_headers()

        def do_GET(self):
            def action():
                if self.path == "/health":
                    return runner.health()
                found = re.fullmatch(rf"/jobs/({JOB_ID})(?:/(result\.json|level\.gz))?", self.path)
                if not found:
                    raise BadRequest("Not found.", 404)
                if found[2] is None:
                    return runner.state(found[1])
                blob = runner.file(found[1], found[2])
                return json.loads(blob) if found[2] == "result.json" else blob
            self.answer(action)

        def do_POST(self):
            def action():
                found = re.fullmatch(rf"/jobs/({JOB_ID})/cancel", self.path)
                if found:
                    if self.headers.get("Content-Length", "0") != "0":
                        self.body()                                      # read it, or it would be taken for the next request
                    return runner.cancel(found[1])
                if self.path == "/jobs":
                    return runner.submit(self.body())
                if self.path == "/zones":
                    return runner.new_zone(self.body())
                raise BadRequest("Not found.", 404)
            self.answer(action)

    return Handler


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def remove_leftovers() -> None:
    """Containers of a runner that was killed. Only ours: they carry LABEL."""
    try:
        found = subprocess.run(["docker", "ps", "-aq", "--filter", f"label={LABEL}"], capture_output=True, text=True, timeout=10)
        for name in found.stdout.split():
            remove_container(name)
    except (OSError, subprocess.TimeoutExpired):
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--port", type=int, default=PORT)
    port = parser.parse_args().port
    try:
        server = Server(("127.0.0.1", port), BaseHTTPRequestHandler)     # takes the port first: only one runner at a time
    except OSError as error:
        raise SystemExit(f"Port {port} is in use. The runner may already be running. ({error})") from None
    remove_leftovers()
    runner = Runner()
    server.RequestHandlerClass = handler(runner, port)
    atexit.register(runner.close)
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    print(f"Zone runner: http://127.0.0.1:{port}  ({runner.message() or SOLVER + ' ready'})  Ctrl-C stops it.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
