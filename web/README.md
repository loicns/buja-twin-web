# Buja Flood Twin

## Local city demo

On the presentation Mac, double-click [bujumbura-demo.command](../tools/bujumbura-demo.command).
It reuses the viewer on port 5174 or starts a loopback-only preview of the compiled city. Keep its
terminal open. [Launch the guide in French](http://127.0.0.1:5174/?lang=fr) or
[open the RN5 approaches at hour four](http://127.0.0.1:5174/?lang=en&scenario=s2&minute=240&place=bridge-ntahangwa-rn5).
The guide appears once per session and can be reopened in the header.

From this directory, use the installed dependencies and the staged `../dist/v20261217/city` data.

```sh
LIVE_DATA=../dist/v20261217/city LAB_JSON=../dist/v20261217/lab/lab.json npm test
BUJA_VIEW=city npm run build
BUJA_VIEW=city npm run preview -- --host 127.0.0.1 --port 5174
```

The web build and the scientific archives are separate. The Vite server reads the latter under
`/city-data`. `CITY_DIST=/path/to/release` serves another local release folder. The scenario selector requires the three manifests and all their grids. From the repo
root, rebuild S1 or S3 with `.venv/bin/python pipelines/city_results.py --dist dist/v20261217 --scenario s1`
or the same command with `--scenario s3`. To retain S2 currents, pass `--scenario s2 --velocity-job`
followed by the verified S2 job directory described in [local jobs](../tools/README.md).

Then run `.venv/bin/python pipelines/site_depths.py --dist dist/v20261217`. It adds `sites.json`: for large sites, the depth
reached on a tenth of the area. Without this file the viewer shows every site's deepest sample.

| Reference | Rain | Lake EGM2008 | Post-warm-up frames | Direction |
| --- | --- | --- | --- | --- |
| S1 | 64.6 mm in 6 h | 772.50 m | 73 through 36 h | unavailable |
| S2 | 100.4 mm in 6 h | 772.50 m | 73 through 36 h | signed replay where stage matches within 1 mm |
| S3 | 162.5 mm in 8 h | 772.95 m | 33 through 16 h | unavailable |

The project computed all three references. S1 and S2 use ERA5 design rain. S3 uses Copernicus
EMSN191 scenario 4 rain and lake assumptions with local river inputs. Read [methods](../docs/METHODS.md)
and [limitations](../docs/LIMITATIONS.md) before interpreting results. Each peak combines local maxima
including 12 h of initialization. A threshold crossing identifies a location for field review.

**Planning** has two tabs. *Sites to review* ranks sites from timed samples and prepares an optional study
request; it makes no paid AI calls and sends nothing. *Measures before / after* reads `lab/lab.json` from the same
release and shows extended and half-blocked drains, for both storms, on the northern plain and in each listed
neighbourhood. Drains are assumed. Its baseline uses a higher Rusizi flow than S1 and S2, so do not mix the figures.
Links from the former map (`lab`, `xp`, `rs`, `cmp`) open this tab.

**Search** finds places by name or category, and three areas of the Gatumba plain (`src/city/areas.ts`), which show no depth. It is not AI: questions get a plain refusal, never a loosely matching place.
**Compare** shows each scenario's peak first, then the displayed hour on request.
**Exports** are labelled experimental and not calibrated.

**Browser simulator (Advanced): local only.** It does not agree with SFINCS yet, so the public build leaves it out.
Run it with `VITE_SIMULATOR=1 BUJA_VIEW=city npm run dev`. Never set that variable on a public build. Comparisons with
an archive include differences between the two solvers.

## Design studio (local)

```bash
.venv/bin/python pipelines/zones.py --out dist/zones   # once: cut the zones from the finished city runs
npm --prefix web run build:demo                        # city view and studio, into dist/demo-app
open tools/bujumbura-demo.command                      # viewer on 5174, and the SFINCS runner on 5190 if Docker is on
```

For development: `VITE_STUDIO=1 BUJA_VIEW=city npm run dev`, then `/studio.html`. `/zone-check.html` checks the engine against
known answers. `VITE_STUDIO` adds the studio to a build: leave it unset for the public site. The runner accepts requests from this
computer only, one job at a time, and reuses finished jobs. See "Design studio" in [METHODS.md](../docs/METHODS.md).

## Map pilot

Vite + TypeScript + MapLibre GL 5 + PMTiles. No framework and no backend: the app reads the data release
that `current.json` points to on R2.

```bash
npm install
npm run dev        # http://localhost:5173 (that port is allowed by the R2 CORS policy)
npm run build      # type-checks, then builds dist/
```

Build-time options (all optional): `VITE_DATA_URL` (public data origin), `VITE_FEEDBACK_URL` (shows a feedback link).
Defaults live in `src/config.ts`. Hosting is Vercel (`vercel.json` sets the security headers); push `main` to deploy.

Structure: `public/boot.js` runs before first paint (cover and embed classes); `src/main.ts` paints the panel and loads
MapLibre (`src/map.ts`) in its own chunk; `src/ui/` holds the panel, search, popups, cover, collar and limits dialog.
Copy lives in `src/i18n/{fr,en}.json`, generated by `python3 scripts/i18n.py` from one table: edit the script, not the JSON.

## Assistant (Gemini)

`api/chat.ts` is a Vercel Function that answers questions about the map with Google Gemini, grounded on the published data
release. The key is only ever read on the server.

- Local: copy `.env.example` to `.env.local`, paste the key, run `npx vercel dev --listen 3000` and, in another terminal, `npm run dev`
  (Vite proxies `/api` to port 3000).
- Production: add `GEMINI_API_KEY` in Vercel (Project Settings, Environment Variables), then redeploy.
- Set a quota or spend alert in Google AI Studio. The function also caps use itself, best effort (in each instance's memory;
  serverless instances do not share it): `CHAT_IP_MAX` questions per visitor IP per 10 minutes (default 10) and
  `CHAT_DAILY_MAX` questions sent to Gemini per UTC day (default 400, under the free-tier flash-lite daily quota).
- Over a cap, or when Gemini answers 429/5xx, fails or times out, the visitor gets a data-only answer instead of an error:
  "the assistant is busy; here is what the map says", then the three storms and the most affected neighbourhoods from the
  release (people rounded as in the app). After every model answers 429/503, Gemini is skipped for a minute.
- Check: `node scripts/chat-check.ts` runs the handler with Gemini mocked (normal answer, caps, 429, 500, timeout).

## Hosting on Vercel with buja.servunt.com

The existing `buja-flood-twin` project uses `web` as its root directory. For the
city viewer deployment, set `BUJA_VIEW=city` and pass a versioned `VITE_CITY_URL`
as build environment values. The reviewed demo package is at
`https://pub-7368a1bf7f2b44898e1f5028f7fdb733.r2.dev/v20261217/city-20261225`.
Its city assets are independent of the map pilot's `current.json` pointer.

Stage future packages under a fresh prefix. Verify scenario, terrain and solver
files before deployment. Keep the R2 origin in the image and connection sources
in `vercel.json`, and verify browser access for the target origin against
`../infra/r2-cors.json`. Use `vercel deploy --prod --skip-domain` with the two
build variables, exercise all three archives and Planning on the candidate,
then promote that deployment. Record the previous deployment for rollback.

## Embedding

```html
<iframe src="https://buja.servunt.com/?embed=1&s=2&layers=flood,buildings" title="Bujumbura modelled flood map"
        style="width:100%;height:560px;border:0" loading="lazy"></iframe>
```

`embed=1` hides the header, panel and first-visit cover. Other link options: `s` (1 to 3), `layers` (comma list: flood, buildings, priority, zones, canopy,
trees, rivers, bridges, terrain), `z`, `x`, `y`, `b`, `p` (view), `o` (opacity, e.g. `o=flood:60`), `release` (pin a data version),
`intro` (`1` always shows the first-visit cover, `0` never; by default it shows once, on a visit with no state in the link).
Framing is allowed from servunt.com only (see `vercel.json`).

## Intervention lab

A release with `catalog.lab.file` enables Flood lab. The loader validates the lab manifest, same-storm baselines,
scorecard consistency and building class order before displaying it. Releases without a lab retain the city map.
Choose an area, storm and experiment, then Before, After or Change. The Change legend describes ground depth
in metres; building colours describe depth bands gained or lost. Building counts are exact counts of modelled
footprints; population figures are rounded estimates. The assistant supports city scenarios and is unavailable
inside the experimental lab.

Use the `web-lab` launch configuration to serve `dist/lablocal` on 5183 and Vite on 5175. A reproducible link is
`http://localhost:5175/?release=v20261216&lab=z5&xp=x_drains&rs=r100&cmp=diff&intro=0`.
The local `v20261212` fixture currently contains ten completed runs: baseline, no hill inflows, no city rain,
half-blocked drains and extended drains, each at both storms. Other interventions require completed model runs.
The original fixture was copied from `v20261202` and retains that catalogue version. The local `v20261216`
release gives the intervention data its own catalogue version and regenerates all eight change archives with
correct inclusive -0.50/-0.10 m boundaries. `lab/build.json` records its derivation and pipeline source hashes.
Published immutable releases remain unchanged.

Verification (Node 22.18+):

```bash
npm test
LAB_JSON=../dist/lablocal/v20261216/lab/lab.json npm test
npm run build
cd ..
DIST=dist/lablocal/v20261216 .venv/bin/python -m pytest -q pipelines/tests
```

A passing software check does not calibrate the flood model.
