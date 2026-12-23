# Handoff: Bujumbura flood twin web app

State as of 2026-12-22. Public-safe: no keys, no account IDs. Secrets live in Vercel and in git-ignored local files.

> **Do not push `main` to deploy without checking first.** The repo builds two front ends. A build without
> `BUJA_VIEW=city` and `VITE_CITY_URL` publishes the older map over the live 3D city view. Check that both variables are
> set for the Vercel project (`vercel env ls`) before any merge or push to `main`.

## What exists

A public, read-only view of modelled flooding in Bujumbura, live at **https://buja.servunt.com**. The live site is the
3D city view (`web/src/city/`, Three.js): S1 to S3 in 30-minute steps, scenario comparison, planning and measures panels,
place search and exports. How to build and run it is in [`web/README.md`](../web/README.md).

The older 2D/3D map (`web/src/`, MapLibre) is still built when `BUJA_VIEW` is not set. The rest of this list describes it:

- Three SFINCS storm scenarios (S1 frequent 1-in-10, S2 severe 1-in-100, S3 high lake and long rain, the Copernicus benchmark): water depth, buildings coloured by
  depth, estimated people per neighbourhood and priority hexagon, tree canopy and detected trees, rivers, bridges, terrain.
- First-visit cover (static HTML, `public/boot.js` decides before paint; `?intro=1` / `?intro=0`), a "Modélisé · non
  calibré" chip in the header on every screen, neighbourhood search with fly-to, clickable top five, depth legend in body
  terms, scenario cross-fade, share button, keys 1/2/3, a bottom sheet on phones. Opens in 3D with buildings (2D only on
  low-end devices); the 3D / 2D switch is on the map, top right. Limits dialog always reachable.
  FR (default) and EN. Cursor readout on mouse devices. Deep links and an `?embed=1` iframe mode (see `web/README.md`).
  The research behind the redesign, and the ranked backlog, are in [`UX_RESEARCH.md`](UX_RESEARCH.md).
- AI assistant (Gemini) grounded on the published data release; it refuses to forecast.
- Design language follows `/Users/loicns/Projects/servunt/docs/webmap-agent-prompt.md` (navy, hairlines, mono labels, 4 px corners max).
  The brand is **not** Servunt: no Servunt logo or name in the app.

## Where things are

| Piece | Location |
| --- | --- |
| Repo | `~/Projects/buja-twin-web`, GitHub `loicns/buja-twin-web` (public), branch `main` |
| Web app | `web/` (Vite, TypeScript, MapLibre GL 5, PMTiles; no framework) |
| Assistant | `web/api/chat.ts`, a Vercel Function (Web handler, Node runtime) |
| Hosting config | `web/vercel.json` (CSP, headers, `maxDuration`) |
| Public documentation | `/docs`, written by `web/scripts/docs.py` (run it from `web/`). `docs_shell.py` holds the plan of the documentation (`TREE`): add a page there and the side tree, landing page, breadcrumb, reading order and search follow. It also writes the shared header and footer. `docs_architecture.py` holds the architecture page. Navigation and search in the browser: `public/docs/nav.js`, `search.js`, `docs.css`, written by hand. Checks: `web/tests/docs.test.ts`. The "How Servunt built the flood twin" pages at `/docs/method/` come from `method_pages.py`, `method_pages_2.py` and `method_kit.py` beside it; edit those, never the HTML. Maps, stills and data: `pipelines/method/figures.py`, `renders.py`; the worked example: `pipelines/method/worked_example.py`. Checks: `web/tests/method.test.ts` |
| Data pipeline | `pipelines/` and `Makefile` (`make dist V=vYYYYMMDD`, then the pytest checks) |
| Live-preview API (not deployed) | `api/` (FastAPI + ONNX), `api/Dockerfile`, `pipelines/export_onnx.py` |
| CI | `.github/workflows/ci.yml` (green); `deploy-api.yml` is manual-only |
| R2 CORS policy | `infra/r2-cors.json` (pasted into the R2 dashboard by hand) |
| Sibling research folders (not in git) | `~/Projects/buja_geo_twin` (18 GB twin), `~/Projects/buja_flood_forecast` (SFINCS lab, surrogate) |

## Hosting and data

- **Vercel** project `buja-flood-twin`, Root Directory `web`, connected to the GitHub repo, production branch `main`.
  Pushing `main` deploys, and publishes the older map unless `BUJA_VIEW` is set (see the warning above). `npx vercel --prod` fails inside `web/` ("web/web does not exist") because of the root directory.
  Redeploy without a change: `git commit --allow-empty -m "Redeploy" && git push`.
- **Domain:** `buja.servunt.com`, A record to `76.76.21.21` in Route 53.
- **Env vars on Vercel:** `GEMINI_API_KEY` (sensitive). Optional `GEMINI_MODELS` (comma list, tried in order; default
  `gemini-3.1-flash-lite,gemini-flash-lite-latest,gemini-3.8-flash`), `VITE_DATA_URL`, `VITE_FEEDBACK_URL`, `VITE_API_URL`.
- **Data** is not in git. Cloudflare R2 bucket `buja-twin-data`, public through the `r2.dev` address
  `https://pub-7368a1bf7f2b44898e1f5028f7fdb733.r2.dev`. `current.json` names the live release (now `v20261217`); the app reads it first,
  so never hard-code a version. The city view is separate: it reads the package named by `VITE_CITY_URL`
  (now `v20261217/city-20261223`). A link can pin one with `?release=`. Release folders are immutable: publish a new one, then switch the pointer.
- **Private bucket** `buja-twin-private` holds the surrogate model files (`model/v1/`). Never put private files in the public bucket
  (public access covers a whole bucket).
- **rclone** remote `r2` (bucket-scoped token). Upload with the `Makefile` `publish` target, which excludes per-building people.
- **Old site:** `buja-flood-twin.pages.dev` on Cloudflare Pages is still up and can be deleted.

## Changes of 2026-12-02: Gatumba and the lake + river + rain outlook (data release `v20261202`)

- **Wider model:** x 744–772 km (lab `scripts/flood/domain.py`, key `w744`), from Kanyosha to Gatumba and over the
  Rusizi to its DR Congo bank. Only Burundi is published (depth nodata, buildings and people cut at the OSM national
  boundary; `catalog.json` carries the outline as `published_polygon_4326`, and the app says "outside the model" there).
  Inside the old grid every input is the published one cell for cell, and S1–S3 match v20261201 east of 756 km.
- **Outlook:** 27 runs = lake (769.89 / 772.50 / 772.95 m) × Rusizi (294 / 551 / 1,025 m³/s, GloFAS v4) × rain (none /
  10-yr / 100-yr), plus S3 (lab `scripts/flood/run_outlook_matrix.py`: 32 solver-hours, about 16 h two at a time). S1 and
  S2 are two of the cells (`common.py` `HEADLINE`), so ids, keys 1/2/3 and links are unchanged. Matrix cells have ids
  `o_<lake>_<rusizi>_<rain>` and links `?s=o_high_record_r100`. The panel has three pickers (lake, Rusizi, storm) and a
  "Where are we now?" strip (latest G-REALM lake level, highest flow of the latest GloFAS forecast; never rain).
- **Buildings** carry `d_s1..d_s3` (metres) and `k`, one depth-class digit per scenario in catalog order (`kidx`); the
  map reads matrix cells with MapLibre `slice`. Flood and fabric layers are created on demand, one per scenario shown.
- **Neighbourhoods:** the 45 Mairie cells keep their ids; ids 46–48 are Voronoi cells of the three OSM places on the
  Gatumba plain (Gatumba, Vugizo (village), Gasho). Canopy values are blank there (no CHM west of 752 km).
- **Before each `make dist`:** refresh the "now" inputs in the lab: `scripts/labpy scripts/forecast/fetch_forecast_forcing.py`
  (GloFAS, Open-Meteo, coordinates only) and the G-REALM file behind `lake_levels.json`. The strip greys itself after 30 days.
- **Development builds:** `BUJA_ALLOW_MISSING=1 make dist V=v20261202d` packages only the finished runs (for testing the
  app while the matrix runs). The tests fail on such a build and `make upload` refuses it.
- **Local preview while another session holds port 5173:** `.claude/launch.json` entry `web-gatumba` (Vite on 5174, data
  from `dist/` on 5182; pin a release with `?release=`). R2's CORS still allows only 5173 for the published data.

## Changes of 2026-11-28

- **Data release `v20261128`: licence-clean.** Terrain, hillshade and depth come from the lab's Copernicus GLO-30 runs
  (`glo30morph_*_clean`; S1 was run for this release), buildings are OpenStreetMap + Google Open Buildings only (no
  `verified_satellite_ai`), rivers are OSM waterways. No layer derives from FABDEM, so the app can be promoted from
  servunt.com. The app ignores `?release=` pins older than v20261128 (`MIN_RELEASE` in `web/src/data.ts`).

## Changes of 2026-11-27

- **Data release `v20261127` is live** (`current.json` points to it). It adds neighbourhood ids, boxes, canopy share and
  the roughness-block flag, and fixes the duplicate Mutimbuzi. `v20261126b` stays in the bucket for pinned links.
- **Synthetic roughness block in every published run** (see `LIMITATIONS.md`): fixed by the GLO-30 clean runs of v20261128.
- Local testing against an unpublished release: `python3 pipelines/serve_dist.py dist 5181` (CORS + Range; set
  `dist/current.json` to the release) and run Vite with `VITE_DATA_URL=http://127.0.0.1:5181`. The `web-localdata`
  entry of `.claude/launch.json` does both. For the published data use plain `npm run dev` (R2's CORS policy only
  allows `localhost:5173`). "Could not load the data" in development names the address it tried.

## Rules and decisions that must not be undone

- Everything is modelled: say "modelled" next to numbers. Not a forecast, not an official warning (IGEBU, civil protection).
- Public wording (decided 23 December 2026): no "pilot", "experimental" or "not calibrated" labels in headers, badges or exports. The
  calibration status is stated once, in the limits section of each page, until a dated flood has been used. Never write "calibrated" or
  "validated" before that. Servunt Burundi is registered in Burundi.
- Open Lake Tanganyika is masked out of areas and tiles (DEM at 770.0 m shows about 2.5 m of fake "depth" there).
- From v20261202 every scenario is an `ow_*` run of the wider domain (`common.py` `SCENARIOS`); earlier, S1–S3 used `glo30morph_*_clean` / `r20_s*_central_full`. Never publish a glo30 run that is not `*_clean`, `r20_*` or `ow_*` (the others hold the synthetic roughness block).
- Lake stage is 772.50 m EGM2008 in S1 and S2, not the press gauge figure near 777 m (the outlook also has 769.89 and 772.95 m).
- Only Burundi is published: the DR Congo bank of the Rusizi is modelled (the river spills both ways) but masked everywhere.
- The Rusizi flows are GloFAS v4, uncalibrated and probably 1.5–3 times too high: always present them as upper values.
- The outlook's "now" strip shows dated observations and the GloFAS river forecast only. Never add a rain or flood
  forecast to it; the assistant may repeat it but not forecast (`web/api/chat.ts`). GloFAS needs the notice
  "Contains modified Copernicus Emergency Management Service information 2026" and the Open-Meteo credit.
- People are never published per building; only per hexagon and neighbourhood, rounded (ten below 1,000, hundred above).
- Neighbourhoods are Voronoi cells of 77 OSM points, labelled approximate. Priority is a screening rank.
- Vegetation: only CHM-detected trees (`provenance = measured_chm`). The legacy random-point trees are quarantined and must never be used.
- `roads_transportation` and `water_bodies` are **not** published: their fields look like a Copernicus EMS product, not OSM. Verify first.
- No FABDEM anywhere (CC BY-NC-SA): terrain is the Copernicus DEM GLO-30 ground model, with its attribution. No building footprint traced from Google Satellite (`verified_satellite_ai`). Rivers are OSM, not the twin's DEM-drainage `rivers_streams`. The surrogate (`api/`) is FABDEM-trained: keep the preview off until it is retrained.
- Assistant: key only server-side; never in a `VITE_` variable or in a committed file.
- Neighbourhoods are keyed by `id`, never by name (two OSM places are both called Mutimbuzi).
- Vegetation layers are descriptive: the runs read measured canopy as roughness, but never claim trees would lower these depths.
- Return periods are written as a yearly chance ("1 chance sur 100 par an"), depths in body terms first.

## Gotchas

- Add data sources on MapLibre `style.load`, not `load`: `load` waits for the basemap's first full render. Do not use
  `idle`, `map.loaded()` or `isSourceLoaded()` as "ready": the Positron style's `ne2_shaded` source never reports loaded
  and a few 3D edge tiles can stay "loading", so those may never turn true. `map.ts` uses tile events plus a quiet period.
- MapLibre's CSS loads lazily with the map chunk, after `style.css`: scope overrides of `.maplibregl-*` under `#map`.
- The built-in browser pane throttles rendering while hidden; measure load times in a visible tab
  (`performance.getEntriesByType("mark")` has `bft:*` marks).

- Gemini's newest models are often overloaded (503) or slow; the lite models answer in about 2-3 s. List the models a key can use with
  a `curl` to `/v1beta/models`. In zsh write `${m}:generateContent`, not `$m:generateContent`.
- First tile loads from the free `r2.dev` address can take 10-15 s (no edge caching). A custom domain would fix it, but needs a
  Cloudflare zone.
- New origins need two edits: the R2 CORS policy (dashboard) and the CSP `connect-src` / `frame-ancestors` in `web/vercel.json`.
- `web/.dev.vars` (git-ignored) holds a local key; `web/.env.example` documents `.env.local`, which is what Vercel's local dev reads.
- The `.env*` pattern in the root `.gitignore` hides `.env.example`; it was added with `git add -f`.

## Open work, in rough priority

1. **Live-preview sliders.** The code is built and tested locally (`api/`, `web/src/ui/preview.ts`). To go live: AWS account and $10 budget,
   `aws configure sso`, Docker Desktop, then ECR, Lambda container, Function URL, reserved concurrency (commands are in the Phase 4 doc),
   set `VITE_API_URL` on Vercel. The Dockerfile has never been built here and the Lambda cold start is unmeasured.
2. Lighthouse (mobile), a throttled Fast 3G run, Safari and Firefox checks, a screen-reader pass (a keyboard pass was
   done for the redesign). Move the data off `r2.dev` (see `UX_RESEARCH.md` §6).
3. Rate limiting for `/api/chat` beyond the best-effort per-IP check (Vercel Firewall), and a quota alert in Google AI Studio.
4. Decide on the free-tier Gemini privacy note (Google may use free-tier prompts) before wide sharing.
5. Optional: swipe compare, contours, a post-curve-number-fix S1 run, an A4 priority map.
6. Phase 5 workflows: SFINCS on demand and the daily forecast (GitHub Actions); `deploy-api.yml` still needs the AWS role and secrets.
7. Phase 6: stakeholder pilot, feedback form (`VITE_FEEDBACK_URL`), the RICH Hub inquiry email (draft in
   `~/Projects/buja_flood_forecast/05_outputs/communication/rich_hub_inquiry.md`, address unverified) and the EOI.
8. Housekeeping: delete the Cloudflare Pages project; tag the live data release (`data-v20261217`); update the Phase 0 doc (second bucket).

## Run it

```bash
cd ~/Projects/buja-twin-web/web && npm install && npm run dev        # http://localhost:5173 (allowed by the R2 CORS policy)
cd ~/Projects/buja-twin-web && make dist V=v20270101                  # rebuild a data release (needs the sibling folders, rclone)
```
