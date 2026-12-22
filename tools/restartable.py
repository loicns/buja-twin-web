"""Restart existing Bujumbura jobs locally. Reissue the same command to recover.

Run with .venv/bin/python tools/restartable.py [--plan] {checks,orbit,s2}.
Nothing here publishes data, runs the web application or saves a source scene.
"""

from __future__ import annotations

import argparse
import fcntl
import hashlib
import json
import math
import os
import shutil
import subprocess
import sys
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from pathlib import Path
from tempfile import mkdtemp
from typing import Any
from uuid import uuid4

import numpy as np
import rasterio
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache" / "local-jobs"
GEO = ROOT.parent / "buja_geo_twin"
FLOOD = ROOT.parent / "servunt/website/handoff/flood"
S2 = ROOT.parent / "buja_flood_forecast/04_models/sfincs/runs/ow_2024_normal_r100"
IMAGE = "deltares/sfincs-cpu:latest"
BLEND = Path("03_blender/bujumbura_public_twin.blend")
SCRIPT = Path("scripts/blender/flood_public_twin.py")
LEGACY = "glo30morph_rain100_lake2024_clean"


@contextmanager
def keep_awake(enabled: bool) -> Iterator[None]:
    """Limit the idle sleep assertion to the lifetime of this foreground job."""
    if not enabled or sys.platform != "darwin":
        yield
        return
    with subprocess.Popen(
        ["/usr/bin/caffeinate", "-i", "-w", str(os.getpid())]
    ) as guard:
        try:
            yield
        finally:
            guard.terminate()


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def save(path: Path, record: dict[str, Any]) -> None:
    """A partial write never replaces the last complete checkpoint."""
    tmp = path.with_name(f".{path.name}.{uuid4().hex}")
    with tmp.open("x") as stream:
        json.dump(record, stream, allow_nan=False, sort_keys=True)
        stream.flush()
        os.fsync(stream.fileno())
    tmp.replace(path)


def read(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_bytes())
        return data if isinstance(data, dict) else {}
    except (FileNotFoundError, ValueError):
        return {}


def workspace(
    name: str, inputs: Iterable[Path], options: list[str], plan: bool
) -> Path:
    paths = sorted({Path(__file__).resolve(), *inputs})
    record = {"files": {str(p): digest(p) for p in paths}, "options": options}
    key = hashlib.sha256(json.dumps(record, sort_keys=True).encode()).hexdigest()
    job = CACHE / name / key
    print(job, flush=True)
    if not plan:
        job.mkdir(parents=True, exist_ok=True)
        save(job / "inputs.json", record)
    return job


def launch(args: list[str], directory: Path, lock_fd: int, cwd: Path = ROOT) -> None:
    print(f"Starting {args[0]} · log in {directory}", flush=True)
    with (directory / "command.log").open("xb") as log:
        subprocess.run(
            args,
            cwd=cwd,
            stdout=log,
            stderr=subprocess.STDOUT,
            check=True,
            pass_fds=(lock_fd,),
        )


def checks(plan: bool, fd: int) -> None:
    """Cache successful test commands separately and retry only failed or stale steps."""
    for name, command, trees, files, version in [
        (
            "data-test",
            ["make", "test", "V=v20261217"],
            ["pipelines", "dist/v20261217"],
            ["Makefile"],
            sys.version,
        ),
        (
            "web-test",
            [
                "env",
                f"LAB_JSON={ROOT / 'dist/v20261217/lab/lab.json'}",
                "npm",
                "--prefix",
                "web",
                "test",
            ],
            ["web/src", "web/tests"],
            [
                "web/package.json",
                "web/package-lock.json",
                "dist/v20261217/lab/lab.json",
            ],
            subprocess.check_output(["node", "-v"], text=True),
        ),
    ]:
        inputs = [ROOT / f for f in files]
        for tree in trees:
            base = ROOT / tree
            if not base.is_dir():
                raise FileNotFoundError(base)
            inputs.extend(
                p
                for p in base.rglob("*")
                if p.is_file() and "__pycache__" not in p.parts
            )
        job = workspace(name, inputs, [*command, version], plan)
        record = job / "complete.json"
        status = read(record)
        if status.get("key") == job.name and any(
            log.parent.name == status.get("attempt")
            and digest(log) == status.get("sha256")
            for log in job.glob("attempt-*/command.log")
        ):
            print(f"Verified previous {name} success")
        elif not plan:
            attempt = Path(mkdtemp(dir=job, prefix="attempt-"))
            launch(command, attempt, fd)
            save(
                record,
                {
                    "key": job.name,
                    "attempt": attempt.name,
                    "sha256": digest(attempt / "command.log"),
                },
            )


def png_valid(path: Path) -> bool:
    try:
        with Image.open(path, formats=["PNG"]) as im:
            if im.size != (1920, 1080):
                return False
            im.load()
        return True
    except (OSError, ValueError, Image.DecompressionBombError):
        return False


def collect(job: Path, output: Path, frames: list[int]) -> None:
    """Recover only the script's completed frames, including after a nonzero exit."""
    orbit = read(output / "render_log.json").get("orbit")
    if not isinstance(orbit, dict) or orbit.get("frames") != 720:
        return
    rows = orbit.get("per_frame")
    if not isinstance(rows, dict):
        return
    for frame in frames:
        item = rows.get(str(frame))
        when = item.get("t_h") if isinstance(item, dict) else None
        if type(when) not in (int, float) or not math.isclose(
            when, (frame - 1) * 36 / 719, abs_tol=0.00051
        ):
            continue
        src = output / "orbit" / f"frame_{frame:04}.png"
        if png_valid(src):
            dst = job / src.name
            src.replace(dst)
            save(
                dst.with_suffix(".json"),
                {
                    "key": job.name,
                    "frame": frame,
                    "sha256": digest(dst),
                    "scenario": LEGACY,
                    "reading": item,
                },
            )


def done(job: Path, frame: int) -> bool:
    path = job / f"frame_{frame:04}.png"
    meta = read(path.with_suffix(".json"))
    return (
        meta.get("key") == job.name
        and meta.get("frame") == frame
        and meta.get("scenario") == LEGACY
        and png_valid(path)
        and meta.get("sha256") == digest(path)
    )


def orbit_job(first: int, last: int, plan: bool, fd: int) -> None:
    if not 1 <= first <= last <= 720:
        raise ValueError("Use 1 <= first <= last <= 720")
    if read(FLOOD / "meta.json").get("run_id") != LEGACY:
        raise ValueError(
            "This visual reference requires the original 36-hour flood handoff"
        )
    print(f"Visual reference only · {LEGACY} · not S2")
    assets = [
        GEO / BLEND,
        GEO / SCRIPT,
        GEO / SCRIPT.with_name("public_twin_common.py"),
        FLOOD / "meta.json",
        FLOOD / "depth_hourly.npz",
    ]
    assets.extend(
        p for p in (GEO / "exports/blender_public_twin").iterdir() if p.is_file()
    )
    blender = shutil.which("blender")
    if not blender:
        raise FileNotFoundError("Blender required on PATH")
    version = subprocess.check_output([blender, "--version"], text=True)
    job = workspace(
        "orbit", [*assets, Path(blender)], [version, "HD", "32 samples"], plan
    )
    frames = [i for i in range(first, last + 1) if not done(job, i)]
    if frames and not plan:
        # Hard termination may pre-empt the finally block. Never trust partial logs.
        for folder in job.glob("attempt-*/out"):
            collect(job, folder, frames)
            frames = [i for i in frames if not done(job, i)]
            if not frames:
                break
    print(f"{len(frames)} of {last - first + 1} frames pending")
    if not frames or plan:
        return
    # Both script files derive ROOT from __file__. Keep ALL generated .blend files here.
    stage = Path(mkdtemp(dir=job, prefix="attempt-"))
    for src in assets:
        dst = stage / (
            src.relative_to(GEO)
            if src.is_relative_to(GEO)
            else Path("flood") / src.name
        )
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dst)
    output = stage / "out"
    args = [
        blender,
        "--background",
        "--factory-startup",
        "--disable-autoexec",
        str(stage / BLEND),
        "--python-exit-code",
        "1",
        "--python",
        str(stage / SCRIPT),
        "--",
        "--orbit-only",
        "--flood-dir",
        str(stage / "flood"),
        "--out",
        str(output),
        "--samples",
        "32",
        "--frames",
        ",".join(map(str, frames)),
    ]
    try:
        launch(args, stage, fd, stage)
    finally:
        collect(job, output, frames)
    if any(not done(job, f) for f in frames):
        raise ValueError(
            f"Incomplete render in {stage}. Rerun the same command to retry missing frames."
        )


def validate_map(folder: Path, variables: tuple[str, ...]) -> None:
    log = (folder / "sfincs.log").read_text()
    if (
        "v2.5.0" not in log
        or "Simulation finished" not in log
        or "Closing off SFINCS" not in log
    ):
        raise ValueError("Expected a completed SFINCS 2.5.0 run")
    for var in variables:
        with rasterio.open(f'netcdf:"{folder / "sfincs_map.nc"}":{var}') as ds:
            if (
                ds.shape != (1000, 1400)
                or ds.count != 97
                or not ds.tags().get("time#units", "").startswith("seconds")
            ):
                raise ValueError(f"Unexpected dimensions or units for {var}")
            for band in ds.indexes:
                if float(ds.tags(band)["NETCDF_DIM_time"]) != (band - 1) * 1800:
                    raise ValueError(f"Wrong timestamp at {var} band {band}")
                values = ds.read(band, masked=True)
                if not values.count() or not np.isfinite(values).all():
                    raise ValueError(f"Invalid {var} band {band}")


def native(plan: bool, fd: int) -> None:
    """Replay only frozen S2 input files in an isolated local container, with velocity."""
    sources = [
        S2 / f"sfincs.{ext}"
        for ext in [
            "inp",
            "bnd",
            "bzs",
            "dep",
            "dis",
            "drn",
            "ind",
            "ini",
            "man",
            "msk",
            "precip",
            "scs",
            "src",
        ]
    ]
    sources.append(S2 / "sfincs_subgrid.nc")
    config = (S2 / "sfincs.inp").read_text().splitlines()
    vel = [
        i for i, line in enumerate(config) if line.split("=")[0].strip() == "storevel"
    ]
    if len(vel) != 1:
        raise ValueError("Expected a single storevel setting")
    config[vel[0]] = "storevel             = 1"
    if plan:
        print(
            f"S2 · {len(sources)} inputs · 48 h · signed velocity · requires local {IMAGE}"
        )
        for path in sources:
            if not path.is_file():
                raise FileNotFoundError(path)
        return
    image = subprocess.check_output(
        ["docker", "image", "inspect", "-f", "{{.Id}}", IMAGE], text=True
    ).strip()
    if not image.startswith("sha256:") or len(image) != 71:
        raise ValueError("Expected a local immutable image ID")
    job = workspace("s2", sources, [image, "storevel=1"], False)
    complete = job / "complete.json"
    status = read(complete)
    for previous in job.glob("attempt-*"):
        if status.get("attempt") == previous.name and status.get("key") == job.name:
            path = previous / "sfincs_map.nc"
            if path.is_file() and digest(path) == status.get("sha256"):
                try:
                    validate_map(previous, ("zs", "u", "v"))
                except (OSError, KeyError, ValueError) as exc:
                    print(f"Prior run failed verification: {exc}", file=sys.stderr)
                    continue
                print(f"Reusing verified S2 output in {previous}")
                return
    stage = Path(mkdtemp(dir=job, prefix="attempt-"))
    for src in sources:
        shutil.copyfile(src, stage / src.name)
    (stage / "sfincs.inp").write_text("\n".join(config) + "\n")
    launch(
        [
            "docker",
            "run",
            "--name",
            "buja-s2-" + job.name[:20],
            "--rm",
            "--network",
            "none",
            "--pull",
            "never",
            "--platform",
            "linux/amd64",
            "-v",
            f"{stage}:/data",
            image,
        ],
        stage,
        fd,
    )
    validate_map(stage, ("zs", "u", "v"))
    save(
        complete,
        {
            "key": job.name,
            "attempt": stage.name,
            "sha256": digest(stage / "sfincs_map.nc"),
        },
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--plan", action="store_true", help="Inspect only. No renders, tests or solves."
    )
    sub = parser.add_subparsers(dest="job", required=True)
    sub.add_parser("checks")
    sub.add_parser("s2")
    render = sub.add_parser("orbit")
    render.add_argument("--first", type=int, required=True)
    render.add_argument("--last", type=int, required=True)
    args = parser.parse_args()
    CACHE.mkdir(parents=True, exist_ok=True)
    with (CACHE / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with keep_awake(not args.plan):
            if args.job == "checks":
                checks(args.plan, lock.fileno())
            elif args.job == "s2":
                native(args.plan, lock.fileno())
            else:
                orbit_job(args.first, args.last, args.plan, lock.fileno())


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(130)
    except BlockingIOError:
        sys.exit("Another local job is running. Retry after it exits.")
    except (OSError, subprocess.CalledProcessError, ValueError, KeyError) as exc:
        sys.exit(f"Local job failed: {exc}")
