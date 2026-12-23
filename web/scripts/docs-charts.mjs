// Used by scripts/docs.py only: chart specs on stdin (JSON list of [spec, width, lang]) -> SVG strings on stdout.
import {readFileSync} from "node:fs";
import {chart} from "../public/docs/method/chart.js";
process.stdout.write(JSON.stringify(JSON.parse(readFileSync(0, "utf8")).map(a => chart(...a))));
