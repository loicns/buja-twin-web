#!/usr/bin/env bash
# Build the PMTiles from the research exports. Run package_data.py first (it writes cog/ and tmp/).
# Usage: bash pipelines/make_tiles.sh dist/vYYYYMMDD
# Needs: ogr2ogr, gdal_translate, gdaladdo, gdal_fillnodata.py (GDAL), tippecanoe, pmtiles, and a Python with
# rasterio, mercantile, pillow (set PYTHON=.venv/bin/python)
set -euo pipefail
DIST=${1:?usage: make_tiles.sh dist/vYYYYMMDD}
SIBLINGS=$(cd "$(dirname "$0")/../.." && pwd)
TWIN_ROOT=${BUJA_TWIN_DIR:-$SIBLINGS/buja_geo_twin}
TWIN=$TWIN_ROOT/exports/blender_flood_twin
# map area for clipped vectors (lon/lat of the building AOI x 744-772 km, y 9607-9640 km, EPSG:32735; see common.py;
# the west edge was 751 km before v20261202)
AOI_4326="29.19575 -3.55293 29.44832 -3.25401"
mkdir -p "$DIST/pmtiles" "$DIST/tmp"

# 1. Vectors: GPKG (EPSG:32735) -> FlatGeobuf (EPSG:4326) -> PMTiles.
#    Roads and water-body polygons are not published: their attribute fields (OBJ_TYPE, DET_METHOD, aoi_id) look like a
#    Copernicus EMS product, not the OpenStreetMap source the licence table names. The basemap draws roads and water.
#    Bridges keep only name, river and road; clearance and failure notes have no recorded source.
#    Rivers are OpenStreetMap waterways (Geofabrik extract, ODbL). The twin's rivers_streams.gpkg is NOT used: most of its
#    lines are drainage traced on the FABDEM-based hydro-enforced DEM (non-commercial licence).
# shellcheck disable=SC2086
ogr2ogr -f FlatGeobuf -nln rivers_streams -nlt PROMOTE_TO_MULTI -spat $AOI_4326 -clipsrc spat_extent \
  -sql "SELECT fclass AS type, name FROM gis_osm_waterways_free_1" \
  "$DIST/tmp/rivers_streams.fgb" "$TWIN_ROOT/01_raw/hydrography/osm/gis_osm_waterways_free_1.shp"
ogr2ogr -f FlatGeobuf -t_srs EPSG:4326 -dialect SQLite -sql "SELECT geom, name, river, road_name, road_ref FROM critical_river_bridges" \
  "$DIST/tmp/critical_bridges.fgb" "$TWIN/critical_bridges.gpkg"
ogr2ogr -f FlatGeobuf -t_srs EPSG:4326 "$DIST/tmp/boundary.fgb" "$TWIN/administrative_boundaries.gpkg" bujumbura_mairie_boundary
ogr2ogr -f FlatGeobuf -t_srs EPSG:4326 "$DIST/tmp/places.fgb" "$TWIN/administrative_boundaries.gpkg" neighbourhood_places
# buildings: footprint + height + area (+ flood depths when exposure/ exists)
"${PYTHON:-python3}" "$(dirname "$0")/building_layer.py" --dist "$DIST" --out "$DIST/tmp/buildings.geojsonl"
tippecanoe -o "$DIST/pmtiles/buildings.pmtiles" -l buildings -Z13 -z16 \
  --drop-densest-as-needed --extend-zooms-if-still-dropping \
  --use-attribute-for-id=id --force "$DIST/tmp/buildings.geojsonl"
tippecanoe -o "$DIST/pmtiles/context.pmtiles" -Z6 -z14 --no-tile-size-limit --force \
  -L rivers:"$DIST/tmp/rivers_streams.fgb" -L bridges:"$DIST/tmp/critical_bridges.fgb" \
  -L boundary:"$DIST/tmp/boundary.fgb" -L places:"$DIST/tmp/places.fgb"

# Exposure layers (made by exposure.py + rollups.py): H3 hexes and approximate neighbourhoods
if [ -f "$DIST/exposure/hex.geojson" ]; then
  tippecanoe -o "$DIST/pmtiles/hex.pmtiles" -l hex -Z8 -z15 --no-tile-size-limit --force "$DIST/exposure/hex.geojson"
  tippecanoe -o "$DIST/pmtiles/zones.pmtiles" -l zones -Z8 -z15 --no-tile-size-limit --force "$DIST/exposure/zones.geojson"
fi

# 2. Terrain: DEM -> Terrarium RGB -> PMTiles (MapLibre raster-dem, encoding "terrarium").
#    Terrarium = (R*256 + G + B/256) - 32768. terrain_tiles.py replaces rio-rgbify, which breaks on current GDAL.
#    The warped DEM has nodata slivers at the rotated edges: fill them so no -9999 m spikes are encoded.
gdal_fillnodata.py -md 20 -q "$DIST/cog/dem_10m.tif" "$DIST/tmp/dem_filled.tif"
"${PYTHON:-python3}" "$(dirname "$0")/terrain_tiles.py" "$DIST/tmp/dem_filled.tif" "$DIST/tmp/terrain.mbtiles" --min-z 8 --max-z 14
pmtiles convert "$DIST/tmp/terrain.mbtiles" "$DIST/pmtiles/terrain.pmtiles"

# 3. Flood depth: classed RGBA -> PNG MBTiles (+overviews) -> PMTiles, one per scenario in catalog.json (28 from v20261202)
SIDS=$("${PYTHON:-python3}" -c "import json,sys; print(' '.join(s['id'] for s in json.load(open(sys.argv[1]))['scenarios']))" "$DIST/catalog.json")
for s in $SIDS; do
  gdal_translate -q -of MBTILES -co TILE_FORMAT=PNG -co ZOOM_LEVEL_STRATEGY=UPPER \
    "$DIST/tmp/depth_${s}_rgba.tif" "$DIST/tmp/depth_$s.mbtiles"
  gdaladdo -q -r nearest "$DIST/tmp/depth_$s.mbtiles" 2 4 8 16
  pmtiles convert "$DIST/tmp/depth_$s.mbtiles" "$DIST/pmtiles/depth_$s.pmtiles"
done

# 4. Vegetation (made by vegetation.py): canopy height classes as raster tiles, detected trees as points from z15
if [ -f "$DIST/tmp/canopy_rgba.tif" ]; then
  gdal_translate -q -of MBTILES -co TILE_FORMAT=PNG -co ZOOM_LEVEL_STRATEGY=UPPER \
    "$DIST/tmp/canopy_rgba.tif" "$DIST/tmp/canopy.mbtiles"
  gdaladdo -q -r nearest "$DIST/tmp/canopy.mbtiles" 2 4 8 16
  pmtiles convert "$DIST/tmp/canopy.mbtiles" "$DIST/pmtiles/canopy.pmtiles"
  tippecanoe -o "$DIST/pmtiles/trees.pmtiles" -l trees -Z15 -z16 --drop-densest-as-needed \
    --extend-zooms-if-still-dropping --force "$DIST/tmp/trees.geojsonl"
fi

# 5. Flood lab (made by lab.py, only when lab runs exist): classed depth, depth change and value-encoded depth per lab
#    run (+ value tiles for S1-S3), and the lab box's buildings with one class digit per lab run.
for f in "$DIST"/tmp/lab_*_rgba.tif "$DIST"/tmp/labdiff_*_rgba.tif "$DIST"/tmp/labv_*_rgba.tif; do
  [ -f "$f" ] || continue
  n=$(basename "$f" _rgba.tif)
  gdal_translate -q -of MBTILES -co TILE_FORMAT=PNG -co ZOOM_LEVEL_STRATEGY=UPPER "$f" "$DIST/tmp/$n.mbtiles"
  gdaladdo -q -r nearest "$DIST/tmp/$n.mbtiles" 2 4 8 16
  pmtiles convert "$DIST/tmp/$n.mbtiles" "$DIST/pmtiles/$n.pmtiles"
done
if [ -f "$DIST/tmp/lab_buildings.geojsonl" ]; then
  tippecanoe -o "$DIST/pmtiles/lab_buildings.pmtiles" -l lab_buildings -Z13 -z16 \
    --drop-densest-as-needed --extend-zooms-if-still-dropping --use-attribute-for-id=id --force \
    "$DIST/tmp/lab_buildings.geojsonl"
fi

for f in "$DIST"/pmtiles/*.pmtiles; do pmtiles verify "$f"; done
du -sh "$DIST"/pmtiles/* "$DIST"/cog/*
rm -rf "$DIST/tmp"
