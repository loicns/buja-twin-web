# Bujumbura Flood Twin (web)

Built by Servunt Burundi. Live at [buja.servunt.com](https://buja.servunt.com), with [documentation in French and English](https://buja.servunt.com/docs/).

Modelled flood scenarios for Bujumbura, Burundi, in an interactive 3D city view and a web map: a 10 m terrain model from the Copernicus DEM GLO-30, about 211,000 open-data buildings (OpenStreetMap and Google Open Buildings, with heights where available), and a SFINCS hydrodynamic model coupling Lake Tanganyika levels with river and rainfall flooding. All results are computed in advance. A machine-learning surrogate (U-Net) exists in `api/` but is off: it was trained on earlier FABDEM runs and must be retrained first.

This repository holds the public web map, the live-preview API and the data and DevOps pipelines. Large data lives in object storage, not in git.

**Area:** Kanyosha to Gatumba and the DR Congo border (the model covers the Congolese bank of the Rusizi too; only
Burundi is published).

**Three headline scenarios**
- S1: frequent event (`ow_2024_normal_r10`, 64.6 mm / 6 h, lake 772.50 m, Rusizi 294 m³/s)
- S2: severe event (`ow_2024_normal_r100`, 100.4 mm / 6 h, lake 772.50 m, Rusizi 294 m³/s)
- S3: high lake, long rain, the Copernicus benchmark (`ow_s3_benchmark`, 162.5 mm / 8 h, lake 772.95 m, Rusizi 294 m³/s)

S3 floods the largest area but is not the worst case everywhere: its rain is spread evenly, so some places are deeper in S2.

**Outlook:** 27 runs crossing Lake Tanganyika (769.89 / 772.50 / 772.95 m), the Rusizi (294 / 551 / 1,025 m³/s,
GloFAS v4, read as upper values) and rain (none / 10-year / 100-year storm), with a "where are we now" strip of dated
lake and river observations. Never a rain or flood forecast.

All three runs use the flood lab's Copernicus GLO-30 ground model, measured tree roughness and open-data building
footprints. Every published layer allows commercial use with attribution ([`docs/DATA_LICENSES.md`](docs/DATA_LICENSES.md)).

> **Scenario, not an official warning.** The maps show what-if storms, not forecasts. The model has not been calibrated on a dated flood in Bujumbura, and its drainage and river timing are assumed. Do not use it for evacuation or emergency decisions; official warnings come from IGEBU and Burundi's civil protection.

Terrain: contains modified Copernicus DEM GLO-30 data, © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH
2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved.

See [methods](docs/METHODS.md), [limitations](docs/LIMITATIONS.md) and [data licences](docs/DATA_LICENSES.md).

## Build the data release

```bash
python3 -m venv .venv && .venv/bin/pip install -r pipelines/requirements-dev.txt
brew install gdal tippecanoe pmtiles          # macOS; GDAL command-line tools must be on PATH
make dist V=v20270101                          # COGs, PMTiles, catalog.json, then the checks
```

The two research folders (`buja_geo_twin`, `buja_flood_forecast`) are expected next to this repo, or set
`BUJA_TWIN_DIR` / `BUJA_LAB_DIR`. Output goes to `dist/<version>/` (not tracked by git).

The release includes a named facility index sampled from each run’s covered land. A facility card identifies
whether the sample represents its mapped building or site, a mapped point, or a bridge approach. The map’s
yellow, orange and red bands indicate modelled water depth.

Use `make place-render V=v20261217` after building that local release to add the optional scenario-matched
Ntahangwa Blender still. Blender must be on PATH. Use a fresh version for a new publication and open its
pinned preview before updating the release pointer.
