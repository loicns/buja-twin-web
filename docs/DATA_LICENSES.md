# Data licences and attribution

Every layer the app shows has a row here. The attribution string goes in the map footer (the collar bar shows the
credits of the visible layers; the limits dialog lists them all).

From release **v20261128** every published layer allows commercial use with attribution. Nothing is derived from
FABDEM (CC BY-NC-SA 4.0), and no building footprint traced from Google Satellite tiles is used.

| Layer | Source | Licence | Attribution string | Published as |
|---|---|---|---|---|
| Terrain (hillshade, 3D relief, elevation readout) | Copernicus DEM GLO-30, turned into a ground model by the flood lab (morphological opening on built-up and tree cells; ESA WorldCover 2021, ETH Global Canopy Height 2020, open building footprints) | Copernicus DEM licence (free, any use, with attribution); WorldCover and ETH CC BY 4.0 | Contains modified Copernicus DEM GLO-30 data, © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved | terrain tiles + COG |
| Buildings | Google Open Buildings 2.5D + OpenStreetMap (sources `google_ai_extracted`, `google_vrt`, `default_3.5m`) | CC BY 4.0 + ODbL 1.0 | Google Open Buildings; © OpenStreetMap contributors | vector tiles |
| Rivers and streams | OpenStreetMap waterways (Geofabrik extract, 2026-10-28) | ODbL 1.0 | © OpenStreetMap contributors | vector tiles |
| Bridges, boundary, neighbourhood points | OpenStreetMap | ODbL 1.0 | © OpenStreetMap contributors | vector tiles |
| Basemap (roads, water, labels) | OpenFreeMap, OpenMapTiles, OpenStreetMap | ODbL 1.0 / CC BY 4.0 | © OpenStreetMap contributors, OpenMapTiles, OpenFreeMap | third-party vector tiles |
| Canopy height and detected trees | Meta / WRI 1 m CHM (co-registered 6 m N, 4 m E) | CC BY 4.0 | Meta & WRI High Resolution Canopy Height | raster tiles (5 m) and points |
| Flood depth S1–S3 | Own SFINCS runs (`r20_s*_central_full`, GLO-30) | CC BY 4.0 | Bujumbura Flood Twin | raster tiles + COG |
| Population | WorldPop 2020 constrained, UN-adjusted | CC BY 4.0 | WorldPop, Univ. of Southampton | aggregated only |

## Inputs of the flood runs (not published as layers)

The SFINCS runs behind S1–S3 read, besides the terrain and buildings above: Copernicus DEM GLO-90 (upstream river
basins, same licence and attribution as GLO-30), ESA WorldCover 2021 (CC BY 4.0), Meta / WRI canopy height for the
tree roughness (CC BY 4.0), ISRIC SoilGrids 2.0 (CC BY 4.0) for curve numbers, ERA5 (Copernicus Climate Change
Service) for the design storms, and Copernicus EMS EMSN191 for the benchmark. The solver is SFINCS (Deltares,
GPL-3.0), built with HydroMT-SFINCS. Full list: `meta.json` of the lab's GLO-30 export.

## Not published

- The twin's `roads_transportation` and `water_bodies` layers. Their attribute fields look like a Copernicus EMS
  product rather than OpenStreetMap, and the source is not recorded. Check the source before publishing them.
- The twin's `rivers_streams` layer (releases up to v20261127): most of its lines are drainage traced on the
  FABDEM-based hydro-enforced DEM.
- The `verified_satellite_ai` building footprints (48,334 parcels re-cut from Google Satellite tiles): Google's terms
  do not allow tracing its imagery.
- The surrogate model (`api/`, `pipelines/export_onnx.py`): it was trained on FABDEM-based runs and takes FABDEM-derived
  inputs, so the live preview must stay off (no `VITE_API_URL`) until it is retrained on GLO-30.

Releases up to v20261127 used FABDEM terrain and the satellite-traced footprints. The app no longer opens them, even from
a pinned link (`MIN_RELEASE` in `web/src/data.ts`).
