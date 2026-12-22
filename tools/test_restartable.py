"""Exercise failure recovery using only temporary data and stand-in commands."""

import subprocess
from pathlib import Path

import pytest
from PIL import Image

from tools import restartable as jobs


def fixture_frame(out: Path, when: float = 0.0) -> None:
    (out / "orbit").mkdir(parents=True, exist_ok=True)
    Image.new("RGB", (1920, 1080)).save(out / "orbit/frame_0001.png")
    jobs.save(
        out / "render_log.json",
        {"orbit": {"frames": 720, "per_frame": {"1": {"t_h": when}}}},
    )


def test_only_verified_frames_survive_an_interruption(tmp_path: Path) -> None:
    out = tmp_path / "attempt-a/out"
    fixture_frame(out)
    jobs.collect(tmp_path, out, [1, 2])
    assert jobs.done(tmp_path, 1)
    assert not jobs.done(tmp_path, 2)
    (tmp_path / "frame_0001.png").write_bytes(b"truncated")
    assert not jobs.done(tmp_path, 1)
    fixture_frame(out, 2.0)
    jobs.collect(tmp_path, out, [1])
    assert not jobs.done(tmp_path, 1)
    (out / "render_log.json").write_bytes(b'{"orbit":')
    jobs.collect(tmp_path, out, [1])
    assert not jobs.done(tmp_path, 1)


def test_recover_orphan_and_retry_only_missing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    geo, flood = tmp_path / "geo", tmp_path / "flood"
    for name in ("GEO", "FLOOD", "CACHE"):
        monkeypatch.setattr(
            jobs, name, {"GEO": geo, "FLOOD": flood, "CACHE": tmp_path / "cache"}[name]
        )
    for path in [
        geo / jobs.BLEND,
        geo / jobs.SCRIPT,
        geo / jobs.SCRIPT.with_name("public_twin_common.py"),
        geo / "exports/blender_public_twin/buildings.npz",
        flood / "depth_hourly.npz",
    ]:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"original")
    jobs.save(flood / "meta.json", {"run_id": jobs.LEGACY})
    monkeypatch.setattr(jobs.shutil, "which", lambda cmd: jobs.sys.executable)
    monkeypatch.setattr(
        jobs.subprocess, "check_output", lambda *args, **kwargs: "Blender test"
    )
    calls: list[str] = []

    def interrupt(args: list[str], stage: Path, fd: int, cwd: Path) -> None:
        calls.append(args[-1])
        assert (stage / jobs.BLEND).read_bytes() == (geo / jobs.BLEND).read_bytes()
        assert str(stage / jobs.SCRIPT) in args
        assert str(geo / jobs.SCRIPT) not in args
        raise KeyboardInterrupt

    monkeypatch.setattr(jobs, "launch", interrupt)
    with pytest.raises(KeyboardInterrupt):
        jobs.orbit_job(1, 2, False, 1)
    attempt = next(jobs.CACHE.glob("orbit/*/attempt-*"))
    fixture_frame(attempt / "out")
    with pytest.raises(KeyboardInterrupt):
        jobs.orbit_job(1, 2, False, 1)
    jobs.orbit_job(1, 1, False, 1)
    assert calls == ["1,2", "2"]
    assert (geo / jobs.BLEND).read_bytes() == b"original"
    (geo / jobs.BLEND).write_bytes(b"changed")
    with pytest.raises(KeyboardInterrupt):
        jobs.orbit_job(1, 1, False, 1)
    assert calls[-1] == "1"


@pytest.mark.parametrize("first,last", [(0, 1), (1, 721), (5, 4)])
def test_invalid_range(first: int, last: int) -> None:
    with pytest.raises(ValueError):
        jobs.orbit_job(first, last, True, 0)


def test_native_restart_is_isolated_and_corruption_rebuilds(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    source = tmp_path / "source"
    source.mkdir()
    for name in [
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
    ]:
        (source / f"sfincs.{name}").write_bytes(b"copy")
    (source / "sfincs_subgrid.nc").write_bytes(b"table")
    (source / "sfincs.inp").write_text("storevel = 0\n")
    monkeypatch.setattr(jobs, "S2", source)
    monkeypatch.setattr(jobs, "CACHE", tmp_path / "cache")
    monkeypatch.setattr(
        jobs.subprocess, "check_output", lambda *a, **kw: "sha256:" + "a" * 64
    )
    monkeypatch.setattr(jobs, "validate_map", lambda directory, variables: None)
    attempts: list[Path] = []

    def simulate(args: list[str], folder: Path, fd: int) -> None:
        attempts.append(folder)
        assert folder != source and f"{folder}:/data" in args
        assert "never" in args and "none" in args
        assert (folder / "sfincs.inp").read_text().strip().endswith("= 1")
        (folder / "sfincs_map.nc").write_bytes(b"map")
        if len(attempts) == 1:
            raise subprocess.CalledProcessError(1, args)

    monkeypatch.setattr(jobs, "launch", simulate)
    with pytest.raises(subprocess.CalledProcessError):
        jobs.native(False, 0)
    jobs.native(False, 0)
    jobs.native(False, 0)
    assert len(set(attempts)) == 2
    (attempts[-1] / "sfincs_map.nc").write_bytes(b"damage")
    jobs.native(False, 0)
    assert len(set(attempts)) == 3
    assert (source / "sfincs.inp").read_text() == "storevel = 0\n"


def test_failed_solver_log_cannot_pass(tmp_path: Path) -> None:
    (tmp_path / "sfincs.log").write_text("v2.5.0 start")
    with pytest.raises(ValueError, match="completed"):
        jobs.validate_map(tmp_path, ("zs",))
