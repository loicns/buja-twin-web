/**
 * Offline validation of the exact numerical core imported by the browser worker.
 * node --experimental-strip-types tools/city_validation.mjs --minutes 90
 * Uses one CPU process. No downloads, map rendering, or worker orchestration.
 */
import {createHash} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {endianness} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {gunzipSync} from 'node:zlib';
import {unpack} from '../web/src/simulation/domain.ts';
import {Solver} from '../web/src/simulation/model.ts';
import {compareArrival, compareFlow, compareGrid, compareSite, lakeFaces, referenceInflows, waterLedger} from './city_validation_metrics.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const {values} = parseArgs({options: {
  minutes: {type: 'string', default: '90'},
  dist: {type: 'string', default: join(root, 'dist/v20261217')},
}});
const horizon = Number(values.minutes);
if (!Number.isInteger(horizon) || horizon < 0 || horizon > 2160 || horizon % 30 !== 0 || !values.minutes) {
  throw new Error('--minutes must be a 30-minute multiple between 0 and 2160');
}
if (endianness() !== 'LE') throw new Error('A little-endian host is required');

const city = join(resolve(values.dist), 'city');
const file = name => readFileSync(join(city, name));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const reference = JSON.parse(file('s2.json'));
const manifest = JSON.parse(file('live-domain.json'));
const inflowPath = join(process.env.BUJA_LAB_DIR || join(root, '../buja_flood_forecast'),
  '04_models/sfincs/runs/ow_2024_normal_r100/inputs/inflows_m3s.csv');
const inflowSource = existsSync(inflowPath) ? readFileSync(inflowPath) : null;
const referenceRiver = inflowSource ? referenceInflows(inflowSource.toString('utf8')) : null;
const total = 1400 * 1000;
const settings = {rain:100.4, duration:360, start:0, lake:772.5, river:294.1, wet:false, blocked:false};
if (reference.width * reference.height !== total || reference.stepMinutes !== 30 ||
    reference.runId !== 'ow_2024_normal_r100' || !reference.grid.northFirst ||
    reference.grid.datum !== manifest.datum || reference.grid.epsg !== manifest.crs ||
    reference.grid.bounds.join() !== manifest.bounds.join() ||
    !manifest.cases.some(c => c.run === reference.runId && c.lake === settings.lake && c.river === settings.river && !c.blocked)) {
  throw new Error('Different S2 inputs, orientation, or spatial reference');
}
function liveBinary(which, length) {
  const descriptor = manifest[which];
  const bytes = gunzipSync(file('live-' + which + '.bin.gz'), {maxOutputLength: length});
  if (bytes.byteLength !== length || sha(bytes) !== descriptor.sha256) throw new Error('Invalid ' + which);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}
function referenceGrid(index, axis) {
  const name = 's2-' + (axis ? axis + '-' : '') + index + '.gz';
  const z = file(name);
  if (sha(z) !== reference.files[name].sha256) throw new Error('Stale time sample ' + name);
  const bytes = gunzipSync(z, {maxOutputLength: total * 2});
  if (bytes.byteLength !== total * 2) throw new Error('Incomplete time sample ' + name);
  return axis ? new Int16Array(bytes.buffer, bytes.byteOffset, total) : new Uint16Array(bytes.buffer, bytes.byteOffset, total);
}
const start = performance.now();
const domain = unpack(manifest, liveBinary('grid', total * 21), liveBinary('warm', total * 40));
const s = new Solver(domain, settings);
const boundary = lakeFaces(s.grid);
if (!boundary.length) throw new Error('Open lake boundary required');
const countByWidth = {};
for (const w of s.grid.width) countByWidth[w] = (countByWidth[w] ?? 0) + 1;
let area = 0;
for (const flag of domain.flags) if ((flag & 3) === 1) area += 400;
const meta = {
  label: 'Experimental comparison of two models. No field validation or operational use.',
  version: reference.version, run: reference.runId, settings, minutes: horizon, node: process.version,
  inputs: Object.fromEntries(['s2.json','live-domain.json'].map(name => [name,sha(file(name))])),
  code: Object.fromEntries(['web/src/simulation/model.ts','web/src/simulation/domain.ts',
    'tools/city_validation.mjs','tools/city_validation_metrics.mjs'].map(name => [name, sha(readFileSync(join(root,name)))])),
  scope: 'Full w744 computation. Shared covered land only. Support areas count 20 m squares containing wet 10 m land pixels, not 10 m flooded area.',
  time: 'Elapsed minutes after the 12 h warm-up. Both models sampled every 30 min. Arrivals exclude supports wet at t=0 in either run.',
  limits: 'Live numerical core under Node. Browser rendering and messaging excluded. The ledger integrates signed lake-face fluxes at each step, directly sums storage, and uses model loss estimates. First arrival is limited to the test horizon.',
  referenceInflowsSha256: inflowSource ? sha(inflowSource) : null, lakeFaces: boundary.length,
  countByWidth, numericalAreaM2: area, initializationMs: performance.now() - start,
};
const original = new Int16Array(total).fill(-1), experimental = new Int16Array(total).fill(-1);
let lakeIn = 0, lakeOut = 0, steps = 0, computeMs = 0;
const frames = [];
for (let minute = 0; minute <= horizon; minute += 30) {
  const index = minute / 30;
  const before = performance.now();
  while (s.state.t < minute * 60) {
    const time = s.state.t;
    s.advance();
    if (!(s.state.t > time) || s.state.t > minute * 60) throw new Error('Wrong model time step');
    for (const face of boundary) {
      const exchange = s.state.flux[face.id] * face.width * (s.state.t - time);
      if (exchange > 0) lakeIn += exchange;
      else lakeOut -= exchange;
    }
    steps++;
  }
  const f = s.frame();
  computeMs += performance.now() - before;
  if (f.minute !== minute || reference.frames[index].minutes !== minute) throw new Error('Time axes diverged');
  const rainMm = reference.rainMmh.slice(0, minute / 5).reduce((a, b) => a + b / 12, 0);
  if (Math.abs(rainMm - f.rainMm) > 1e-6) throw new Error('Mismatched rain forcing');
  const depths = referenceGrid(index);
  const grid = compareGrid(depths, f.depth, minute, original, experimental);
  const flow = reference.velocity ? compareFlow(depths, referenceGrid(index,'u'),referenceGrid(index,'v'), f) : null;
  if (grid.referenceOnly || grid.liveOnly || !grid.sharedCells) throw new Error('Model masks diverged');
  const sites = reference.places.map(p => compareSite(p, index, f.depth));
  let storage = 0;
  for (let i = 0; i < s.state.water.length; i++) {
    if (!s.grid.fixed[i]) storage += s.state.water[i] * s.grid.width[i] ** 2;
  }
  const ledger = waterLedger({...f, initial:s.state.initial, rainMm, area, storage, lakeIn, lakeOut, lakeFlux:lakeIn - lakeOut});
  ledger.lakeReportedDifferenceM3 = f.lakeFlux - ledger.lakeNetInM3;
  ledger.riverReferenceM3 = referenceRiver?.[minute / 5] ?? null;
  ledger.riverDifferenceM3 = referenceRiver ? f.inflow - ledger.riverReferenceM3 : null;
  if (Math.abs(f.balance - ledger.residualM3) > 1e-4) throw new Error('Reported balance differs from recomputed balance');
  frames.push({minute, steps, computeMs, rainMm, grid, flow, ledger, sites});
  console.log('Minute', minute, 'IoU at 0.1 m', grid.bands[0].iou, 'residual m³', ledger.residualM3,
    'site class changes', sites.filter(x => x.changedThresholdsM.length).length);
}
const arrival = compareArrival(original, experimental);
const summary = {
  elapsedMs: performance.now() - start, computeMs, steps, peakRSSMiB: process.resourceUsage().maxRSS / 1024,
  simulatedSecondsPerComputeSecond: horizon ? horizon * 60000 / computeMs : null,
  worstRelativeBudgetResidual: Math.max(...frames.map(f => f.ledger.residualFraction)),
  minWetIoU: Math.min(...frames.map(f => f.grid.bands[0].iou ?? 0)),
  maxJointWetMedianErrorM: Math.max(...frames.map(f => f.grid.commonWetAbsoluteErrorM.median ?? 0)),
  status: 'Internal diagnostic only. Peak-event and independent observation tests outstanding.',
};
const directory = join(root, '.cache/evidence');
mkdirSync(directory, {recursive:true});
const output = join(directory, 'city-validation-' + horizon + '.json');
const tmp = output + '.' + process.pid + '.tmp';
writeFileSync(tmp, JSON.stringify({meta, summary, arrival, frames}, null, 2) + '\n', {flag:'wx'});
renameSync(tmp, output);
console.log(summary, arrival, output);
