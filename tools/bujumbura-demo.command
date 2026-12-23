#!/bin/zsh
# Double-click on the presentation Mac. Serve only the reviewed local build.
set -euo pipefail
cd "${0:A:h}/../web"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
origin="http://127.0.0.1:5174"
city="../dist/v20261217/city"
lab="../dist/v20261217/lab/lab.json"
if [[ ! -x node_modules/.bin/vite || ! -s dist/index.html ]] || ! command -v node >/dev/null; then
  print -u2 "Local demo build unavailable. See web/README.md."
  exit 1
fi
for file in s1.json s2.json s3.json sites.json scene-index.json live-domain.json; do
  if [[ ! -s "$city/$file" ]]; then
    print -u2 "Missing local demo file: $city/$file"
    exit 1
  fi
done
if [[ ! -s "$lab" ]]; then
  print -u2 "Missing local demo file: $lab"
  exit 1
fi
# Reuse an existing viewer only when its scenario data matches this release.
if curl --silent --fail --max-time 2 "$origin/city-data/s3.json" | cmp -s - "$city/s3.json"; then
  print "Bujumbura · $origin/?lang=fr"
  if [[ "${1:-}" != --check ]]; then open "$origin/?lang=fr"; fi
  exit 0
fi
if [[ "${1:-}" == --check ]]; then
  print "Local build present. The viewer is not running on port 5174."
  exit 0
fi
print "Bujumbura · $origin/?lang=fr"
print "Keep this window open during the demonstration. Press Control-C to stop."
export BUJA_VIEW=city
exec node_modules/.bin/vite preview --host 127.0.0.1 --port 5174 --strictPort --open '/?lang=fr'
