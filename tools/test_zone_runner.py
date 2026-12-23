"""The runner with synthetic zones and a stand-in solver: no Docker, no city run."""
import gzip
import http.client
import json
import sys
import threading
import time
from pathlib import Path

import numpy as np
import pytest

REPO = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(REPO), str(REPO / "pipelines/tests")]
from test_zones import write_zone  # noqa: E402

from tools import zone_runner as zr  # noqa: E402

N = 40


@pytest.fixture
def zone(tmp_path):
    return write_zone(tmp_path / "zones", n=N)


def request(zone, /, **changes):
    return {"zone": "test", "storm": "s2", "untilMinute": 60, "cells": [], "groundMm": [], "rough": [],
            "links": zone["links"], **changes}


def fake(folder, on_progress, cancelled):
    """Stands in for run_job()."""
    job = json.loads((folder / "job.json").read_text())
    for step in range(100):
        if cancelled():
            raise zr.Cancelled
        if job["untilMinute"] != 50:
            break
        on_progress(step / 100)
        time.sleep(0.05)
    if job["untilMinute"] == 40:
        raise RuntimeError("SFINCS did not finish: test")
    (folder / "level.gz").write_bytes(gzip.compress(b"\0" * 8))
    result = {"storm": job["storm"], "minutes": [0, 10], "seconds": 1.5}
    (folder / "result.json").write_text(json.dumps(result))
    return result


@pytest.fixture
def service(tmp_path, zone):
    runner = zr.Runner(tmp_path / "jobs", tmp_path / "zones", compute=fake, ready=lambda: None)
    server = zr.Server(("127.0.0.1", 0), zr.BaseHTTPRequestHandler)
    server.RequestHandlerClass = zr.handler(runner, server.server_port)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield runner, server.server_port
    server.shutdown()
    server.server_close()
    runner.close()


def call(port, method, path, body=None, **headers):
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    raw = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
    sent = {"Content-Type": "application/json"} if raw is not None else {}
    sent |= {k.replace("_", "-"): v for k, v in headers.items()}
    connection.request(method, path, raw, sent)
    response = connection.getresponse()
    blob = response.read()
    out = json.loads(blob) if response.headers.get("Content-Type") == "application/json" else blob
    return response.status, out, response.headers


def wait(port, key, *states):
    for _ in range(200):
        _, state, _ = call(port, "GET", f"/jobs/{key}")
        if state["state"] in states:
            return state
        time.sleep(0.02)
    raise AssertionError(state)


def test_job_runs_once_and_is_reused(service, zone, tmp_path):
    runner, port = service
    status, state, _ = call(port, "POST", "/jobs", request(zone))
    assert status == 200 and state["state"] in ("queued", "running", "done")
    done = wait(port, state["id"], "done")
    assert done == {"id": state["id"], "state": "done", "progress": 1, "seconds": 1.5}
    assert call(port, "GET", f"/jobs/{state['id']}/result.json")[1]["minutes"] == [0, 10]
    assert gzip.decompress(call(port, "GET", f"/jobs/{state['id']}/level.gz")[1]) == b"\0" * 8
    stamp = (tmp_path / "jobs" / state["id"] / "job.json").stat().st_mtime_ns
    assert call(port, "POST", "/jobs", request(zone))[1]["state"] == "done"
    assert (tmp_path / "jobs" / state["id"] / "job.json").stat().st_mtime_ns == stamp
    # another runner, with Docker off, still serves it, but starts nothing new
    later = zr.Runner(tmp_path / "jobs", tmp_path / "zones", compute=fake, ready=lambda: "off")
    assert later.submit(request(zone))["state"] == "done"
    with pytest.raises(zr.BadRequest, match="off"):
        later.submit(request(zone, storm="s1"))
    assert later.health() | {"cores": 0} == {"ok": True, "solver": zr.SOLVER, "cores": 0, "docker": False, "message": "off"}
    later.close()


def test_cancel_and_failure(service, zone):
    _, port = service
    key = call(port, "POST", "/jobs", request(zone, untilMinute=50))[1]["id"]
    wait(port, key, "running")
    waiting = call(port, "POST", "/jobs", request(zone, untilMinute=20))[1]
    assert waiting["state"] == "queued"
    assert call(port, "POST", f"/jobs/{waiting['id']}/cancel")[1]["state"] == "cancelled"
    assert call(port, "GET", f"/jobs/{key}/level.gz")[0] == 409
    assert call(port, "POST", f"/jobs/{key}/cancel")[1]["state"] == "cancelled"
    # the page sends "{}" with a cancel and keeps the connection open: the next request must still be understood
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    for method, path, body in (("POST", f"/jobs/{key}/cancel", b"{}"), ("GET", "/health", None)):
        connection.request(method, path, body, {"Content-Type": "application/json"} if body else {})
        response = connection.getresponse()
        assert response.status == 200 and json.loads(response.read())
    failed = call(port, "POST", "/jobs", request(zone, untilMinute=40))[1]["id"]
    assert "did not finish" in wait(port, failed, "failed")["message"]


def test_a_new_runner_takes_up_unfinished_jobs(tmp_path, zone):
    first = zr.Runner(tmp_path / "jobs", tmp_path / "zones", compute=fake, ready=lambda: None)
    cut, waiting, dropped = (first.submit(request(zone, untilMinute=m))["id"] for m in (50, 20, 30))
    first.cancel(dropped)
    first.close()                                              # while the first job runs and the second waits
    second = zr.Runner(tmp_path / "jobs", tmp_path / "zones", compute=lambda f, p, c: fake(f, p, lambda: True) if f.name == cut else fake(f, p, c),
                       ready=lambda: None)
    for _ in range(200):
        if second.state(waiting)["state"] == "done":
            break
        time.sleep(0.02)
    assert second.state(waiting)["state"] == "done" and second.state(cut)["state"] == "cancelled"
    with pytest.raises(zr.BadRequest):
        second.state(dropped)
    assert not list((tmp_path / "jobs").glob("*/waiting"))
    second.close()


def test_only_local_pages_may_call(service, zone):
    _, port = service
    good = "http://localhost:5173"
    status, _, headers = call(port, "GET", "/health", Origin=good)
    assert status == 200 and headers["Access-Control-Allow-Origin"] == good
    for origin in ("https://example.org", "http://localhost.example.org", "http://127.0.0.1.example.org:80", "null", "https://localhost:1"):
        status, _, headers = call(port, "GET", "/health", Origin=origin)
        assert status == 403 and headers["Access-Control-Allow-Origin"] is None
        assert call(port, "OPTIONS", "/jobs", Origin=origin)[0] == 403
    assert call(port, "GET", "/health", Host="attacker.example:80")[0] == 403
    assert call(port, "OPTIONS", "/jobs", Origin=good)[0] == 204
    assert call(port, "POST", "/jobs", b"{}", Content_Type="text/plain")[0] == 415
    assert call(port, "POST", "/jobs", b'{"a": NaN}')[0] == 400
    assert call(port, "POST", "/jobs", b"[" * 100_000)[0] == 400
    assert call(port, "GET", "/jobs/../../etc/passwd")[0] == 404
    assert call(port, "GET", "/jobs/" + "0" * 24)[0] == 404
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    connection.putrequest("POST", "/jobs")
    connection.putheader("Content-Type", "application/json")
    connection.putheader("Content-Length", str(zr.MAX_BODY + 1))
    connection.endheaders()
    assert connection.getresponse().status == 413


def one(cell=500, ground=781_000, rough=400):
    return {"cells": [cell], "groundMm": [ground], "rough": [rough]}


@pytest.mark.parametrize("bad", [
    {"zone": "../test"}, {"zone": 3}, {"storm": "s4"}, {"untilMinute": 55}, {"untilMinute": 70}, {"untilMinute": True},
    {"untilMinute": 60.0}, {"cells": [1]}, {"cells": "1"}, one(cell=-1), one(cell=N * N), one(cell=0), one(ground=900_000),
    one(ground=781_000.5), one(rough=0), {"cells": [500, 500], "groundMm": [781_000] * 2, "rough": [400] * 2},
    {"links": {}}, {"links": [{"a": 500, "b": 500, "coef": 1}]}, {"links": [{"a": 500, "b": 501}]},
    {"links": [{"a": 500, "b": 501, "coef": -1}]}, {"links": [{"a": 500, "b": -1, "coef": 1}]},
    {"links": [{"a": 500, "b": -1, "coef": 1, "outside": {"s2": [1, 2, 3]}}]}, {"links": [{"a": 500, "b": 0, "coef": 1}]},
    {"extra": 1},
])
def test_bad_requests_are_refused(zone, tmp_path, bad):
    with pytest.raises(zr.BadRequest):
        zr.clean_request(request(zone, **bad), tmp_path / "zones")


def test_id_follows_the_inputs(zone, tmp_path):
    def key(**changes):
        clean, z, _ = zr.clean_request(request(zone, **changes), tmp_path / "zones")
        return zr.job_id(clean, z)
    a = {"cells": [500, 400], "groundMm": [781_000, 782_000], "rough": [400, 300]}
    b = {"cells": [400, 500], "groundMm": [782_000, 781_000], "rough": [300, 400]}
    assert key(**a) == key(**b) != key()
    assert key(storm="s1") != key() == key()
    assert key(links=[]) != key()


def test_sfincs_inputs(zone, tmp_path):
    edit = {"cells": [500, 20 * N], "groundMm": [785_000, 780_000], "rough": [400, 500]}
    clean, z, data = zr.clean_request(request(zone, **edit), tmp_path / "zones")
    zr.prepare(tmp_path / "job", clean, z, data)
    work = tmp_path / "job/sfincs"
    inp = dict(line.split(" = ") for line in (work / "sfincs.inp").read_text().splitlines())
    inp = {k.strip(): v for k, v in inp.items()}
    rows = int(inp["nmax"])
    assert rows == N + 3 and inp["tstop"] == "20000101 010000" and float(inp["y0"]) == 9630000 - rows * 5
    index = np.fromfile(work / "sfincs.ind", "<i4")
    assert index[0] == index.size - 1 == N * N - 16 + 2
    col, south = np.divmod(index[1:] - 1, rows)

    def grid(name, dtype):
        out = np.zeros((rows, N))
        out[rows - 1 - south, col] = np.fromfile(work / name, dtype)
        return out
    msk, bed, ini = grid("sfincs.msk", "u1"), grid("sfincs.dep", "<f4"), grid("sfincs.ini", "<f4")
    mask = data["mask.gz"].reshape(N, N)
    assert np.flatnonzero(msk[:N] == 2).tolist() == zr.zonelib.ring_cells(mask).tolist()
    assert bed[500 // N, 500 % N] == 785 and grid("sfincs.man", "<f4")[20, 0] == pytest.approx(0.05)
    assert grid("sfincs.scs", "<f4")[10, 10] == pytest.approx(2.5)                       # S = 1000/80 - 10 inches
    assert ini[20, 5] == pytest.approx(data["s2-start.gz"][20 * N + 5] / 1000, abs=1e-3)
    assert ini[10, 10] == bed[10, 10]                                                     # dry cells start at the bed
    assert msk[N + 1, :3].tolist() == [2, 1, 0] and not msk[N].any()                      # basin of the outside pipe end
    points = np.loadtxt(work / "sfincs.bnd")
    levels = np.loadtxt(work / "sfincs.bzs")
    assert len(points) == zr.zonelib.ring_cells(mask).size + 1 == levels.shape[1] - 1
    assert levels[:, 0].tolist() == [0, 1800, 3600] and levels[:, -1].tolist() == [779, 779.1, 779.2]
    at = int(np.flatnonzero((points == [760002.5, 9630000 - 20.5 * 5]).all(1))[0])
    assert levels[:, at + 1].tolist() == [780, 780, 780]                                  # raised above the edge level: dry
    pipes = np.loadtxt(work / "sfincs.drn", ndmin=2)
    assert pipes[:, 4].tolist() == [3, 3] and pipes[1, 2:4].tolist() == [760007.5, 9630000 - (N + 1.5) * 5]
    assert np.loadtxt(work / "sfincs.dis").shape == (13, 2)


def test_progress_lines():
    assert zr.progress_of("  45% complete,  2240.8 s remaining ...") == 0.45
    assert zr.progress_of(" 100% complete,     0.0 s remaining ...") == 1
    assert zr.progress_of(" Time in simulation : 3888.934 (100.0%)") is None


def test_new_zones(tmp_path, zone, monkeypatch):
    runner = zr.Runner(tmp_path / "jobs", tmp_path / "zones", compute=fake, ready=lambda: None)
    made = []

    def cut(name, west, north, *, out, zone_id):
        if west > 765_000:
            raise zr.zonelib.ZoneError("mostly lake")
        made.append((zone_id, west, north))
        return {"id": zone_id}
    monkeypatch.setattr(zr.zonelib, "cut_zone", cut)
    assert runner.new_zone({"name": "Essai 1", "west": 750_009, "north": 9_630_000}) == {"id": "essai-1"}
    assert runner.new_zone({"name": "Test", "west": 750_000, "north": 9_630_000}) == {"id": "test-2"}
    assert made[0] == ("essai-1", 750_000, 9_630_000)
    for body, status in (({"name": "x", "west": 766_000, "north": 9_630_000}, 422), ({"name": "x", "west": 0, "north": 1}, 422),
                         ({"name": "x", "west": 750_000, "north": 9_630_000, "id": "test"}, 409),
                         ({"name": "x", "west": "750000", "north": 9_630_000}, 400), ({"name": 4, "west": 750_000, "north": 9_630_000}, 400), ([], 400)):
        with pytest.raises(zr.BadRequest) as error:
            runner.new_zone(body)
        assert error.value.status == status
    runner.close()
