# Methods

A screening-level flood exposure analysis for Bujumbura. Everything is **modelled** (pilot version); see
[LIMITATIONS.md](LIMITATIONS.md). The equations, figures and a worked example are on the public pages at
`/docs/method/` (French) and `/docs/en/method/` (English).

## Area

From release v20261202 the model covers **x 744–772 km, y 9620–9640 km** (EPSG:32735; lab `scripts/flood/domain.py`,
key `w744`): Kanyosha to Gatumba and over the Rusizi to its DR Congo bank. The Burundi / DR Congo border (OpenStreetMap
national boundary) runs at x = 746.1–748.5 km there; the DR Congo bank is modelled because the Rusizi overflows to both
sides, and a domain edge on the border would wall the water in. **Only Burundi is published**: depth outside the national
boundary is set to nodata, and buildings and people are counted in Burundi only. Earlier releases stopped at x = 752 km.

Inside the old 20 × 20 km grid every input is the published one, cell for cell (the GLO-30 surface, roughness, curve
numbers, the 28 inflows and the drainage network; lab `tests/test_gatumba_outlook.py`), and the new S1–S3 match the
v20261201 runs east of 756 km (agreement 0.999–1.0 on land wet at 0.15 m; 99 % of depth differences under 1 cm). The
ground model differs only in the first 190 m east of the old edge, where the opening and pit fill now see past it.

## Scenarios

Three headline storms (keys 1, 2, 3) and the **outlook**: every combination of three lake levels, three Rusizi flows and
three rains, 27 runs (lab `scripts/flood/run_outlook_matrix.py`). S1 and S2 are two of the 27. Their return
periods describe the design rainfall alone. S3 uses the rain and lake assumptions from Copernicus EMSN191
scenario 4 with the project's river inputs. The project computed all three SFINCS runs.

| Id | Name | Lab run | Rain | Lake (EGM2008) | Rusizi |
|---|---|---|---|---|---|
| S1 | Frequent storm | `ow_2024_normal_r10` | 64.6 mm in 6 h (10-yr) | 772.50 m | 294 m³/s (normal) |
| S2 | Severe storm | `ow_2024_normal_r100` | 100.4 mm in 6 h (100-yr) | 772.50 m | 294 m³/s (normal) |
| S3 | High lake, long rain (Copernicus benchmark) | `ow_s3_benchmark` | 162.5 mm in 8 h | 772.95 m | 294 m³/s (normal) |

Outlook drivers (`o_<lake>_<rusizi>_<rain>` in `catalog.json`):

| Driver | Levels |
|---|---|
| Lake Tanganyika | `mean` 769.89 m (1992–2026 mean), `2024` 772.50 m (2024 peak), `high` 772.95 m (Copernicus EMSN191 scenario 4); G-REALM altimetry |
| Rusizi | `normal` 294 m³/s (median daily flow), `annual_max` 551 m³/s (median annual maximum), `record` 1,025 m³/s (2016, the largest); GloFAS v4 reanalysis 1997–2022 |
| Rain | `r0` none, `r10` 64.6 mm in 6 h, `r100` 100.4 mm in 6 h (ERA5 design storms, as S1 / S2) |

SFINCS 2.5.0 (built with hydromt-sfincs 2.0.0) at 20 m, rivers included, every run with the same set-up (lab
`scripts/flood/run_sfincs_scenario.py --domain w744 --dem glo30_morph_nosat --manning-file
mannings_n_10m_canopy_measured_nosat_w744.tif --res 20 --subgrid-px 4 --inflows central --channels rivers_roads
--collectors assumed`):

- **Ground:** Copernicus DEM GLO-30, made into a ground model by a morphological opening (70 m disk) on built-up and tree
  cells (ESA WorldCover 2021 and open building footprints), never above the radar surface and with no artificial pits.
  The lake is flat at 770.0 m; the solver puts a synthetic 768 m bed under open water.
- **Rivers:** 35 rain-fed inflows (the 28 of earlier releases, unchanged, plus 7 small basins on the plain and the DR
  Congo hills west of the Rusizi), basins drawn by D8 routing on Copernicus GLO-90. SCS runoff; time of concentration
  the geometric mean of Kirpich and the NRCS lag equation; the storm moves across the basins at 20 km/h, so peaks
  arrive in turn.
- **Rusizi:** a boundary river, not an SCS basin (its catchment reaches Lake Kivu, outside the terrain data). It enters
  at the north edge on the OpenStreetMap main channel (D8 on the flat delta put it 1.7 km west, on the small border
  branch) at a **constant** discharge for the whole run. After 12 h of initialization with the Rusizi and lake alone,
  S1 and S2 cover 36 h from rain onset (48 h total). S3 covers 16 h from rain onset (28 h total). The city viewer
  shows half-hour samples from onset and a separate peak that includes initialization. Runs without a storm last
  36 h. The flows come from the GloFAS v4 reanalysis
  (lab `scripts/flood/rusizi_design_flows.py`), which is not calibrated on the Rusizi: see LIMITATIONS.md.
- **Drainage:** river and canal channels (OpenStreetMap, named rivers with their own sections) and assumed side drains
  on main roads are cut into a 5 m copy of the ground used by the sub-grid; inflows with no mapped channel get a
  channel traced downhill. The main Rusizi is 70 m wide (open water measured along it in ESA WorldCover 2021: 71–81 m)
  and 3 m deep (assumed); the Petite Rusizi, the border branch past Gatumba, 10 m by 1.5 m (assumed; WorldCover sees
  almost no open water there). Assumed underground collectors in eight central quarters (four documented, four assumed)
  are 320 one-way SFINCS drainage links, 253 to a river and 67 to the lake. Their coefficient comes from 30 mm/h of
  rain on a 200 m square, but the flow is Q = 0.333·√Δh, so that rate holds only at 1 m of head. Sources and assumptions:
  `buja_flood_forecast/06_validation_and_reports/drainage_rebuild/drainage_and_inflow_rebuild.md`.
- **Roughness:** measured canopy (Meta / WRI 1 m canopy height, tree-cover fraction per 10 m cell); buildings n = 0.18;
  roads 0.020; elsewhere 0.035. The new strip uses the same rules on the same sources (lab
  `scripts/terrain/build_domain_roughness.py`, which first reproduces the published raster exactly).
- **Buildings in the model and in the app:** OpenStreetMap and Google Open Buildings 2.5D only. The 3D city view adds footprints on
  the Gatumba plain for display (see below).
- **Curve numbers:** ISRIC SoilGrids and land cover; built-up cells without soil data use group D, CN 92.
- Depth is the maximum over the run. Each run reports whether it was still filling at its end (`settling` in
  `run.json`). One of the 28 was: lake at its mean, yearly Rusizi flood, no storm (`ow_mean_annual_max_r0`), where wet
  land grew 11.5 % in its last 6 h. The same flood with the 2024 lake grew 4.5 %. See LIMITATIONS.md.

All 28 were run for release v20261202 (2026-12-01 and 02). Report: lab
`06_validation_and_reports/outlook_matrix/outlook_matrix_report.md`.

## Where are we now (the outlook's "now" strip)

The app never forecasts rain or flooding. Under the outlook it shows two observed or third-party values, with dates:
the latest Lake Tanganyika level from G-REALM (`lake_levels.json` of the lab) and the highest daily Rusizi flow in the
latest saved GloFAS v4 30-day forecast (Open-Meteo flood API), ranked against the 1997–2022 GloFAS annual maxima. For
each, the matching row is the lowest row at or above today's value, so the outlook never understates. The rain row says
there is no rain forecast here and points to IGEBU. Values older than 30 days are greyed out. `pipelines/outlook.py`
builds this block at `make dist`; refresh the GloFAS file first with the lab's `scripts/forecast/fetch_forecast_forcing.py`.

## Depth per building

The maximum modelled water depth under each building footprint, computed with exactextract on the 10 m grid
(both layers are EPSG:32735). Open Lake Tanganyika is removed first: the GLO-30 ground holds the lake flat at 770.0 m and
SFINCS reports lake stage minus 770 m (about 2.5 m) over those cells, which is open water, not flooding.
Depth classes: dry below 0.1 m, low 0.1 to 0.5 m, moderate 0.5 to 1.5 m, high 1.5 m and above.

## Depth per named site (city view)

A port or an airport covers hundreds of model cells, and its deepest one can be a strip of shoreline: the port's deepest
sample in S2 (2.56 m) is little more than the lake level minus ground at 770.05 m. For each mapped site or campus of at
least 10 cells, `pipelines/site_depths.py` therefore reports the depth reached or exceeded on at least a tenth of its 20 m
cells (0.83 m at the port) and the share of cells at 0.5 m or more (21 %). A cell's depth is that of its lowest covered
10 m ground, so both are high-side values. Bridge approaches keep their deepest sample, because one deep spot closes a
road; mapped points have one cell. Results go to `city/sites.json`, beside unchanged scenario files.

## Buildings added on the Gatumba plain (city view)

The release's building layer misses much of Gatumba. `pipelines/city_scene.py` therefore adds footprints from a later open
layer (`bujumbura_buildings_open_v1.gpkg`, built by the twin's `scripts/build_open_buildings.py`), only inside the three
Gatumba-plain cells (Gatumba, Vugizo, Gasho; Burundi land):

- Google Open Buildings v3 first (confidence 0.738 or more), then Microsoft Global ML Building Footprints. A footprint is
  added when less than 30 % of its area overlaps footprints already drawn or added, the rule that built the layer.
- The layer's OpenStreetMap and Google 2.5D raster footprints are not used: every one on the plain is already in the release.
- Release footprints keep their ids and shapes. Added ones are numbered after the last release id (210,956).
- Heights are Open Buildings 2.5D estimates, or 3.5 m where there is none.

| Buildings drawn | Before | After |
|---|---|---|
| Whole scene | 168,708 | 174,795 |
| Gatumba plain | 9,832 | 15,919 |
| of which Gatumba / Vugizo / Gasho | 9,331 / 501 / 0 | 15,258 / 661 / 0 |

`common.load_buildings()`, the exposure and the data release are unchanged, and the flood was not run again.

## People

WorldPop 2020, UN-adjusted, constrained, 3 arc-seconds (about 93 m), CC BY 4.0. Each pixel's people are shared among
the buildings whose representative point falls in it, in proportion to floor area, where floor area is footprint times
storeys and storeys = height / 3 m, rounded and clamped to 1 to 10 (missing height means 1 storey). Pixels with people
but no building lose them: 2.9 % of the people inside the buildings' bounding box (2.4 % before v20261128, which counted the satellite-traced parcels). The allocated total is 1.29 million.
People are published per H3 hex and per neighbourhood only, never per building.

## Priority (a screening rank)

For each H3 cell (resolution 9, about 0.1 km2): people in buildings flooded 0.5 m or deeper in S2, times
(0.5 + 0.5 x the share of the three headline scenarios that flood any building in the cell at 0.5 m), converted to a
percentile rank. The 24 other outlook runs do not enter it. Its three inputs are people, S2 depth and how often the cell floods. It says where to look first, not where to act.

## Neighbourhoods

Voronoi cells around the 77 `neighbourhood_places` points, clipped to the Mairie outline. They are approximate and
labelled so in the app. They are not official administrative units. 45 cells fall inside the outline. From v20261202
three more cells cover Gatumba and the Rusizi plain west of the Mairie (Mutimbuzi commune), to the DR Congo border:
Voronoi cells of the three named OpenStreetMap places there (Gatumba, Vugizo, Gasho), clipped to Burundi land west of the
Mairie's western edge (x < 754.3 km). OpenStreetMap maps no commune boundary and no quarter names there, so these cells
are coarse (Gatumba's covers 51 km²). They take ids 46–48, so the 45 Mairie cells keep theirs; the plain village of
Vugizo is labelled "Vugizo (village)" because a Mairie quarter has the same name. Each has a
stable `id` (two places share the name Mutimbuzi; their labels carry the OSM class), a label point and a bounding box
for the app's search and fly-to (`lon`, `lat`, `minx` ... `maxy` in `exposure_zones.csv`).

## Flood lab: experiments for the northern plain (from 2026-12)

"Lab mode" lets a planner change one thing and see what the model does. Every experiment is a full SFINCS run made in
the lab (`scripts/flood/run_intervention_library.py`), never an estimate in the browser. They are not scenarios: they do
not enter the scenario list, the priority rank or the headline numbers (`pipelines/lab.py` packages them on their own).

- **Baseline:** the outlook cell "2024 lake (772.50 m), Rusizi at its usual yearly peak" re-run with flow output, at the
  1-in-10 and 1-in-100 storms (as S1 and S2, but with the Rusizi's annual maximum instead of its normal flow; the
  northern plain does not feel the Rusizi or the lake, so its depths there match S1 and S2).
- **One change at a time**, each against the baseline of the same storm: drains half blocked (`--blockage 0.5`);
  drains on residential and unclassified streets too (`--channels rivers_allroads`); detention ponds on chosen inflows
  (`--inflow-pond`: outflow held at an outlet capacity until a volume is stored, then the excess spills; mass is
  conserved, no stage-storage curve); a retention park (`--dem-patch`, ground lowered 1.5 m, depth then measured from
  the lowered ground); a raised river bank (`--dem-patch`, +1 m); hillside soil and water conservation or urban growth
  (`--cn-offset-inflow` / `--cn-offset-poly`, curve number -8 / +5); and a full package. Sites are drawn in the lab's
  `02_processed/interventions/` after the source runs below.
- **Where the water comes from:** two counterfactual runs per storm: no river inflows (only the rain on the city), and
  no rain on the model grid (only the rivers). They answer "how many of the buildings flooded 0.5 m or deeper stay below
  that without X", not a share of the water: flooding is not additive.
- **Scorecards** (`lab/lab.json`) for each focus neighbourhood (Buterere, Mutakura, Kinama, Carama) and the whole lab box
  (x 755–769 km, y 9628–9640 km): buildings by depth class, people at 0.5 m or deeper (rounded), wet land area, and
  against the baseline: buildings better or worse (depth class), buildings and people moving out of or into 0.5 m or deeper.
- **Depth change maps:** run minus baseline on the 10 m grid where either is 0.10 m or deeper; changes under 0.10 m are
  not drawn. Teal is drier, orange wetter, so an intervention that pushes water onto neighbours shows it.
- **Water over time:** the lab's `scripts/flood/export_lab_products.py` cuts the lab box out of each run's 30-minute
  water levels, from the start of the storm to 24 h after it, as depth on 20 m cells (water level minus the lowest 10 m
  ground in the cell, the same rule as the maximum-depth raster) in 5 cm steps. Runs with flow output also give velocity
  on 40 m cells; speeds above 3 m/s are capped and the known SFINCS spikes are flagged. A factors file gives the rain,
  every river inflow and the drainage set-up at the same times.
- **Upstream and downstream trace:** D8 flow directions on the published GLO-30 ground at 40 m (pyflwdir, depressions
  filled, open lake as outlet), plus the inflow catchments from GLO-90 routing. Licence-clean: no FABDEM.
- **Metre probe:** value-encoded depth tiles (cm = R x 256 + G) for the lab runs and S1–S3, so the app can read a depth
  in metres anywhere, not only a class.

## Design studio: drafts for one zone (local demonstration)

The studio (`web/studio.html`) computes a drawn wall, road, drain, pond, building or culvert in a **2 km zone at 5 m**. The
whole city is not run again: the zone's edge takes its water levels, upstream runoff and storm-drain flows from the finished
S1, S2 or S3 city run (`pipelines/zones.py`).

- **Draft:** `web/src/zone/engine.ts` runs on the user's graphics card (WebGPU). It uses the published equations of SFINCS 2.5
  on a regular grid: local inertia with first-order upwind advection, viscosity, Manning friction, curve-number losses,
  one-way pipes and the weakly reflective edge.
- **Full model:** `tools/zone_runner.py` runs SFINCS 2.5 in Docker on the same grid, forcing and drawing. It listens on this
  computer only. One job folder is one run, so a cloud worker could take the same folder later.
- **Drawings:** `web/src/zone/design.ts` changes the ground, roughness and pipes once, and both models read the result. A drain
  narrower than a cell keeps its real section and full flow. A culvert is computed full, so its flow is a maximum.
- **Checks:** `web/zone-check.html` (development only) tests still water, rain volume, losses, uniform flow, edges with a pipe
  and a slanted wall, then compares a zone with a finished SFINCS job.
- **Peak values:** the draft takes the highest water of every time step; the full model's peak is the highest of its
  10-minute outputs, so a very short peak can be missed there.
- **Agreement, draft against full model** (S2, 6 h, no drawing, area at 0.10 m or more, compared at several times between 90 and
  360 minutes): the two share at least 96 % of the wet area in Buyenzi and Buterere and 98 % in Kinama. With a 1.4 km wall in
  Buyenzi, rises and falls of 5 cm or more have the same sign on 154 ha and opposite signs on 0.4 ha.
- **Agreement, 5 m zone against the 20 m city run** (both SFINCS, S2, 360 minutes): 84 % in Buyenzi, 91 % in Buterere and 60 %
  in Kinama, where the zone holds 59 % more water. Use the Kinama zone to compare drawings, not to read a depth.
- **Limits:** 5 m cells do not add survey detail, because the terrain comes from a 30 m satellite product. The edge does not
  react to a design, so results near it are less reliable. Agreement between the two models says nothing about a real flood.

## Vegetation per neighbourhood (descriptive)

`canopy_pct`: share of the cell's ground under canopy 2 m or taller, from the 1 m Meta and WRI canopy height map,
sampled 1 in 25 cells (nearest, not maximum, so the share is unbiased). `trees_ha`: CHM-detected trees per hectare (a
lower bound under closed canopy). Median over the 45 cells: 11.9 % and 7 trees/ha; range 1.6 % (Rukaramu) to 37.1 %
(Kiriri). Neither value is a flood-protection measure. The canopy mosaic and the tree detection stop at x = 752 km,
so the three Gatumba-plain cells have no value (blank, not 0). (`roughness_test_pct`, the overlap with the synthetic roughness
block of the earlier runs, is gone from v20261128.)
