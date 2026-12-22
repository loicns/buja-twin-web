# Local Bujumbura jobs

Run from the web repository root with the project Python environment (Python 3.11 or later). The helper handles existing local jobs. It never publishes data or opens the live site.

```sh
.venv/bin/python tools/restartable.py --plan orbit --first 1 --last 3
.venv/bin/python tools/restartable.py --plan s2
.venv/bin/python tools/restartable.py checks
```

Each active Mac job uses its own idle sleep assertion. Check it with `pmset -g assertions`. The display can sleep. Keep the lid open and power connected. Use Ctrl-C to stop, then repeat the same command. The helper serializes jobs on this machine. Review the printed folder and its attempt logs after a failure.

## Recovery boundaries

- **Checks** run data tests on `v20261217` and web tests with that release’s lab file. Repeating the command checks inputs and successful log digests. Use the underlying test commands directly when testing changes to installed dependencies.
- **Orbit** renders the original 36-hour geographic twin reference. It requires Blender on PATH and the adjacent `buja_geo_twin` and `servunt/website/handoff/flood` folders. The historical animation has its own storm, sampling method and depth bands. Keep it separate from S2 results.
- **S2** replays the adjacent forecast project’s frozen w744 inputs with time-varying velocity enabled. The job needs Docker and a locally installed, trusted `deltares/sfincs-cpu:latest` image compatible with the recorded 2.5.0 run. The helper resolves the local image ID and disables network access and image pulls. A plan check only verifies the input files. No continuous restart state exists in this reference. Interrupted solves restart in a fresh attempt. A recorded success is reusable after checking the digest, solver log, timestamps and the three map series. Scientific comparison and publication remain separate steps.

## Running the expensive jobs

Check free space first. Every attempt retains a copy of the working inputs and logs, and the render may also create large Blender backup files. Start with a small frame range. The example commands below launch actual work.

```sh
df -h .
.venv/bin/python tools/restartable.py orbit --first 1 --last 3
.venv/bin/python tools/restartable.py s2
```

Expand the orbit range up to frame 720 after visual review. The helper reuses each checked 1920 × 1080 PNG and matching time record. It retries frames with incomplete logs, invalid dimensions or changed file contents. A hard stop can lose the last uncommitted work. No source scene or original SFINCS run directory is used as an output destination.

Keep `.cache/local-jobs/` intact while recovering work. Changing source files, runner code or settings can select a new job directory. Back up any needed results outside this ignored cache. The jobs operate only on trusted local project files. The recovery tests use temporary fixtures and stand-in commands.

```sh
.venv/bin/python -m pytest -q tools/test_restartable.py
```
