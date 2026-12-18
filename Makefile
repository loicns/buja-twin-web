V ?= v$(shell date +%Y%m%d)
DIST = dist/$(V)
PYTHON ?= $(CURDIR)/.venv/bin/python
export PATH := $(CURDIR)/.venv/bin:$(PATH)
export PYTHON

# WorldPop people-per-pixel raster (CC BY 4.0), downloaded into the lab's 01_raw/population/
POP ?= $(CURDIR)/../buja_flood_forecast/01_raw/population/bdi_ppp_2020_UNadj_constrained.tif

.PHONY: dist test upload switch publish
dist:
	$(PYTHON) pipelines/package_data.py --out $(DIST)
	$(PYTHON) pipelines/exposure.py --dist $(DIST) --pop $(POP)
	$(PYTHON) pipelines/rollups.py --dist $(DIST)
	$(PYTHON) pipelines/places.py --dist $(DIST)
	$(PYTHON) pipelines/collect_validation.py --dist $(DIST)
	$(PYTHON) pipelines/vegetation.py --dist $(DIST)
	$(PYTHON) pipelines/lab.py --dist $(DIST)
	bash pipelines/make_tiles.sh $(DIST)
	$(PYTHON) pipelines/building_preview.py --dist $(DIST)
	DIST=$(DIST) $(PYTHON) -m pytest -q pipelines/tests/test_dist.py

.PHONY: place-render
place-render:
	$(PYTHON) pipelines/place_render.py --dist $(DIST)

test:
	DIST=$(DIST) $(PYTHON) -m pytest -q pipelines/tests/test_dist.py

# Per-building people (exposure_buildings.parquet) are never published; use RCLONE_FLAGS=--dry-run to preview.
# Needs rclone configured with a remote called r2 (Phase 1, task 9). Not run until the bucket keys exist.
# upload: copy the release next to the live one; nothing changes on the site. Preview it with ?release=$(V).
# switch: point current.json at $(V), which makes it live (roll back by switching to the previous version).
upload:
	test -f $(DIST)/catalog.json
	! grep -q partial_build_missing_runs $(DIST)/catalog.json   # a BUJA_ALLOW_MISSING=1 build is never uploaded
	rclone copy $(DIST) r2:buja-twin-data/$(V) --s3-no-check-bucket --progress $(RCLONE_FLAGS) \
	  --exclude "exposure/exposure_buildings.parquet" --exclude "exposure/_depths.parquet" --exclude "exposure/*.geojson" \
	  --header-upload "Cache-Control: public, max-age=31536000, immutable"

switch:
	rclone lsf r2:buja-twin-data/$(V)/catalog.json | grep -q catalog.json
	echo '{"current":"$(V)"}' | rclone rcat r2:buja-twin-data/current.json \
	  --header-upload "Cache-Control: no-cache"

publish: upload switch
