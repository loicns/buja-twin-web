# Limitations

Read this before quoting any number from the map.

- **Scenario, not an official warning.** The three maps are what-if storms, not forecasts of any date. Use IGEBU and
  Burundi civil protection for official warnings. Do not use these numbers to decide on an evacuation.
- **Modelled and uncalibrated.** SFINCS has not been tuned to any observed storm flood (no river-flow record or dated
  flood mark exists for Bujumbura). S1 (10-year storm) floods 38.7 km2 of land by 0.15 m or more over the run, S2
  62.5 km2, S3 77.4 km2 (`run.json` of the lab runs). Releases up to v20261128 used a model with no drainage and with
  every river peaking at the same moment; it flooded 55.5, 83.4 and 91.8 km2.
- **River inflows are the largest uncertainty.** The 28 inflows drain about 1,016 km2 of hills. Their timing (a storm
  moving at 20 km/h, mid-range time of concentration) is assumed. For S2 the plausible range is 50.8 km2 (slower
  basins) to 83.4 km2 (all peaks together); the map shows the middle value.
- **Against Copernicus EMSN191 scenario 4** (same forcing as S3), land inside the hull of the Copernicus flood,
  0.15 m: CSI 0.57, hit rate 0.78, false-alarm ratio 0.32. It floods about 16 % more area than Copernicus (63 km2
  against 54 km2). This compares two models: Copernicus was not calibrated either. The model without drainage of
  v20261128 scored the same CSI (0.57) with a higher hit rate (0.86) and more false alarms (0.37, 74 km2).
- **Against Sentinel-1 (GFM) 2024:** Sentinel-1 saw only 0.04 km2 of flooding in the domain, against 24.2 km2 modelled
  for S2. The 2024 record is mostly lake-shore flooding, so it cannot test storm floods. Its CSI (0.001) is not a skill
  score.
- **Terrain is an approximation of the ground.** Copernicus DEM GLO-30 is a radar surface model: roofs and tree crowns
  raise it. The flood lab lowered built-up and tree cells with a morphological opening (70 m disk), about 0.2 m on
  average below 1000 m. Wide roofs (over about 140 m) are only partly removed, and the tops of small knolls can be
  trimmed. Land below the 772.50 m lake level alone: 2.9 km2 (FABDEM: 3.35 km2).
- **Buildings are incomplete.** Only open-data footprints are used (OpenStreetMap and Google Open Buildings 2.5D). The
  48,334 parcels re-cut from Google Satellite tiles in the research data are excluded, and the open layers miss many
  buildings in dense blocks, so building counts are a lower bound while flooded areas are an upper bound. People
  (WorldPop) are shared among fewer buildings, so the people totals barely change (1.27 million allocated).
  Releases up to v20261127 showed 254,532 buildings including 48,061 of those parcels; this release shows 206,411.
- **Lake stage is 772.50 m EGM2008**, the 2024 peak. A press figure of about 777 m is a local gauge reading. The two
  must not be mixed.
- **Open lake is excluded** from wet areas and tiles (see METHODS.md). The Rusizi delta west of Gatumba is not
  modelled.
- **Drainage is approximate.** Rivers, canals and OpenStreetMap drains are cut into the ground with assumed widths and
  depths; main roads get assumed side drains (caniveaux); eight central quarters get assumed underground collectors
  (30 mm/h design rate) that empty into the nearest river. None of it is surveyed, and no culvert is modelled. The
  terrain cannot hold anything narrower than about 60 to 100 m, so small drains only exist through these assumptions.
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
