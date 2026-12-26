# Limitations

Read this before quoting any number from the map.

- **Flood lab experiments compare, they do not predict.** On an uncalibrated model, read the change between a run and
  its baseline, not its exact depths. Drains, collectors and their blockage are assumed, not surveyed; the ponds are a
  volume and an outlet flow, not designed structures; curve-number changes for hillside works or urban growth are
  assumptions about what they achieve. Every experiment says which of these it rests on. None says that a measure is
  sufficient or safe, or replaces an engineering study.
- **Scenario, not an official warning.** The maps are what-if storms and combinations, not forecasts of any date. The
  outlook's "Where are we now?" strip shows the latest satellite lake level and the GloFAS river forecast with their
  dates; it never forecasts rain or flooding. Use IGEBU and
  Burundi civil protection for official warnings. Do not use these numbers to decide on an evacuation.
- **Modelled, pilot version.** No river-flow record or dated flood mark was available for Bujumbura. On Burundi land,
  S1 (10-year storm) floods 48.6 km2 by 0.15 m or more over the run, S2 76.0 km2, S3 100.0 km2; inside the 20 x 20 km
  area of earlier releases that is 38.5, 61.5 and 76.1 km2 (v20261201: 38.7, 62.5, 77.4). The rest is the Gatumba
  plain, newly in the model. Releases up to v20261128 used a model with no drainage and with every river peaking at the
  same moment; it flooded 55.5, 83.4 and 91.8 km2 in the old area.
- **River inflows are the largest uncertainty.** The 35 rain-fed inflows drain about 1,146 km2,
  most of it hills; the Rusizi is a separate boundary flow. Their timing (a storm
  moving at 20 km/h, mid-range time of concentration) is assumed. For S2 the plausible range is 50.8 km2 (slower
  basins) to 83.4 km2 (all peaks together); the map shows the middle value.
- **Against Copernicus EMSN191 scenario 4** (S3 shares its rainfall and lake assumptions but uses project river inputs), land inside the hull of the Copernicus flood,
  0.15 m: CSI 0.57, hit rate 0.77, false-alarm ratio 0.32. It floods about 13 % more area than Copernicus (62 km2
  against 54 km2). This compares two models. (v20261201: CSI 0.57, hit rate 0.78, false alarms 0.32, 63 km2.) The model without drainage of
  v20261128 scored the same CSI (0.57) with a higher hit rate (0.86) and more false alarms (0.37, 74 km2).
- **Against Sentinel-1 (GFM) 2024:** Sentinel-1 saw only 0.04 km2 of flooding in the domain, against 24.0 km2 modelled
  for S2. The 2024 record is mostly lake-shore flooding, so it cannot test storm floods. Its CSI (0.001) is not a skill
  score.
- **Terrain is an approximation of the ground.** Copernicus DEM GLO-30 is a radar surface model: roofs and tree crowns
  raise it. The flood lab lowered built-up and tree cells with a morphological opening (70 m disk), about 0.2 m on
  average below 1000 m. Wide roofs (over about 140 m) are only partly removed, and the tops of small knolls can be
  trimmed. Land below the 772.50 m lake level alone: 2.9 km2 (FABDEM: 3.35 km2).
- **Buildings are incomplete.** Only open-data footprints are used (OpenStreetMap and Google Open Buildings 2.5D). The
  48,334 parcels re-cut from Google Satellite tiles in the research data are excluded, and the open layers miss many
  buildings in dense blocks, so building counts are a lower bound while flooded areas are an upper bound. People
  (WorldPop) are shared among fewer buildings, so the people totals barely change (1.29 million allocated).
  Releases up to v20261127 showed 254,532 buildings including 48,061 of those parcels; release v20261217 shows 210,956.
- **The 3D city view draws more buildings on the Gatumba plain than the release counts.** Its scene adds 6,087 open
  footprints there (4,744 Google Open Buildings v3, 1,343 Microsoft) that the release's layer misses: 15,919 on the plain
  instead of 9,832. They are display only. The release total (210,956), the exposure, people, neighbourhood and priority
  figures do not count them, and the runs did not give them building roughness. A roof there takes the modelled depth
  of the 20 m cells under it, like any other, but its number (210,957 and up) is in no published table.
- **The Gatumba plain is still not complete.** Google v3 footprints stop near x = 750 km; west of it only Microsoft and the
  coarse 2.5D shapes fill gaps. Some of those shapes join several houses into one block, and the smaller footprints under
  them are not added. No open layer used here has a building in the Gasho cell. An empty spot is not proof that nobody lives there.
- **S3 is not the worst case everywhere.** It floods the largest area, but its rain is spread evenly over 8 h while S2's is
  concentrated around hours 2 and 3. Some places are deeper in S2, even at their peak. Read all three for each place.
- **One depth cannot describe a large site.** For sites and campuses of at least 10 model cells, the city view shows the
  depth reached on at least a tenth of the cells, and the deepest point separately. The rest of the site may be shallower
  or dry. Bridge approaches and mapped points show their deepest sample.
- **Lake stage is 772.50 m EGM2008** in S1 and S2, the 2024 peak (the outlook also has 769.89 and 772.95 m). A press figure of about 777 m is a local gauge reading. The two
  must not be mixed.
- **Open lake is excluded** from wet areas and tiles (see METHODS.md).
- **The Rusizi's flow is the least certain input of the outlook.** Its three flows (294, 551 and 1,025 m3/s) come from
  the GloFAS v4 reanalysis, which is not calibrated on the Rusizi. GloFAS's long-term mean there is 311 m3/s, while
  a published mean is about 100 m3/s (Lamers 1990, cited by Wikipedia) and the largest flow recorded at the Lake Kivu
  outflow in 1941-2015 is 143 m3/s (Frontiers in Environmental Science, 2022); on 13 November 2020 GloFAS gave 256 m3/s near Gatumba while the Rwanda
  Water Resources Board measured 156 m3/s by ADCP at Kamanyola, upstream of a few Burundian tributaries. GloFAS is
  probably 1.5 to 3 times too high: read every Rusizi row as an upper value. Even the "normal" flow spills onto the
  plain in the model (2.8 km2 with the lake at its mean). The river's cross-section is also assumed (70 m wide from
  WorldCover open water, 3 m deep; the Petite Rusizi 10 m by 1.5 m), and no Rusizi stage or flow record was used.
- **The Rusizi is held constant** for the whole run, starting 12 h before the storm, so its flood and the storm always
  coincide. A real Rusizi flood lasts days and a storm hours; they need not meet. This is a high-side choice.
- **A yearly Rusizi flood without a storm is still spreading when its run ends.** Those cells show the water after
  36 h of constant flow, not a final extent: with the lake at its mean, wet land grew from 22 to 25 km2 over the last
  6 h (+11.5 % on the report's cell-average measure); with the 2024 lake, +4.5 %. A longer-lasting flood would reach
  further. The record-flow runs level off by about 24 h. The storm runs give the Rusizi 48 h, so the same caveat
  applies to their plain west of the city, to a smaller degree.
- **Only Burundi is published.** The model runs over the DR Congo bank of the Rusizi (2-4 km), because the water spills
  to both sides; that bank is masked in the depth, the counts and the tiles, and the app says "outside the model" there.
- **Gatumba-plain neighbourhoods are coarse.** OpenStreetMap names only three places there (Gatumba, Vugizo, Gasho) and
  maps no commune boundary, so the three cells are large (Gatumba's is 51 km2). Canopy and detected trees stop at
  x = 752 km; those cells show no canopy value. The lab's Google Open Buildings tiles stop at x = 747.6 km and
  OpenStreetMap maps 3 buildings west of 748.3 km, so counts on the border strip are a lower bound.
  The search of the 3D city view opens these three areas without a depth: they are not sampled sites.
- **Drainage is approximate.** Rivers, canals and OpenStreetMap drains are cut into the ground with assumed widths and
  depths; main roads get assumed side drains (caniveaux); eight central quarters get assumed underground collectors
  (coefficient from a 30 mm/h rain, a rate reached only at 1 m of head) that empty into a river or the lake. None of
  it is surveyed, and no culvert is modelled. The terrain cannot hold anything narrower than about 60 to 100 m, so
  small drains only exist through these assumptions.
- **People are approximate.** WorldPop 2020 shared by floor area; it can misplace people in informal areas. Round
  published counts to hundreds. Building heights are missing for some buildings and capped at 10 storeys.
- **Neighbourhoods are approximate** Voronoi cells, not administrative boundaries. The two cells named Mutimbuzi (a town
  and a village) have ids and labels "Mutimbuzi (town)" / "Mutimbuzi (village)".
- **Tree roughness.** The runs read Manning roughness from measured canopy (Meta / WRI 1 m canopy height, tree-cover
  fraction per 10 m cell). Canopy that overhangs roads and channels also raises their roughness. The synthetic 4 x 4 km
  "forest" block that affected every run up to release v20261127 is gone.
- **Vegetation layers are descriptive.** Nothing here shows that more trees would lower these depths: no run has
  changed vegetation, and most modelled flooding comes from river inflows draining about 1,000 km2 of hills outside the
  canopy map.
- **The live-preview surrogate (U-Net) is off.** It was trained on the earlier FABDEM-based runs and reads
  FABDEM-derived inputs, so it must not be shown until it is retrained on the GLO-30 runs.
