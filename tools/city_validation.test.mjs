import {strict as assert} from 'node:assert';
import test from 'node:test';
import {compareArrival, compareFlow, compareGrid, compareSite, lakeFaces, referenceInflows, waterLedger} from './city_validation_metrics.mjs';

test('wet classes include each lower bound, count both disagreement directions and exclude missing samples', () => {
  const reference = Uint16Array.from([0, 100, 500, 1500, 65535, 0, 500]);
  const live = [0, .1, .499, 1.5, 1, .12, NaN];
  const a = new Int16Array(7).fill(-1), b = a.slice();
  const result = compareGrid(reference, live, 30, a, b);
  assert.equal(result.sharedCells, 5);
  assert.equal(result.liveOnly, 1);
  assert.equal(result.referenceOnly, 1);
  assert.deepEqual(result.bands.map(v => [v.hit, v.miss, v.falseWet]), [[3, 0, 1], [1, 1, 0], [1, 0, 0]]);
  assert.deepEqual(result.bands.map(v => v.iou), [.75, .5, 1]);
  compareGrid(reference, live, 60, a, b);
  assert.deepEqual([...b], [-1, 30, 30, 30, -1, 30, -1]);
  assert.throws(() => compareGrid(reference, [0], 0, a, b));
});

test('dry or unobserved cells cannot imply perfect agreement', () => {
  const times = new Int16Array(2).fill(-1);
  const result = compareGrid([0, 65535], [0, NaN], 0, times, times);
  assert.equal(result.bands[0].iou, null);
  assert.equal(result.commonWetAbsoluteErrorM.median, null);
  assert.equal(compareArrival(times, times).withinOneSampleFraction, null);
});

test('arrival excludes initially wet locations, reports missing and extra, and uses 30-minute tolerance', () => {
  const result = compareArrival([0, -1, 30, 30, 30, 30, -1], [30, 0, -1, 60, 30, 90, 60]);
  assert.equal(result.eitherInitiallyWet, 2);
  assert.equal(result.missed, 1);
  assert.equal(result.extra, 1);
  assert.equal(result.absoluteErrorMinutes.count, 3);
  assert.equal(result.withinOneSampleFraction, 2 / 3);
});

test('facility comparisons respect only the supported pixels', () => {
  const site = {id:'A', name:'A', geometryType:'approach', depthM:[.5], cells:[0,1], offsetsM:[.4,0]};
  const reading = compareSite(site, 0, [.6, .4, 7]);
  assert.equal(reading.liveM, .4);
  assert.deepEqual(reading.changedThresholdsM, [.5]);
  assert.equal(compareSite(site, 0, [NaN, NaN]).deltaM, null);
});

test('direction errors are circular and ignore dry, missing and stagnant observations', () => {
  const flow = compareFlow([100,100,100,100,100,0], [1000,1000,1000,-32768,0,1000], [0,0,0,-32768,0,0],
    {depth:[1,1,1,1,1,1], u:[1,-1,0,1,0,1],v:[0,0,1,0,0,0]});
  assert.equal(flow.absoluteAngleDegrees.median, 90);
  assert.equal(flow.absoluteAngleDegrees.max, 180);
  assert.equal(flow.opposedFraction, 1/3);
  assert.equal(flow.missing, 1);
  assert.equal(flow.stagnant, 1);
  assert.equal(flow.absoluteSpeedErrorMps.count, 4);
});

test('mass check treats signed lake exchange as an external flux', () => {
  const state = {storage:99, initial:100, rainMm:10, area:1000, infiltration:3, inflow:4, lakeFlux:-12, lakeIn:1, lakeOut:13};
  assert.equal(waterLedger(state).residualM3, 0);
  assert.equal(waterLedger({...state, storage:100}).residualFraction, 1 / 16);
  assert.throws(() => waterLedger({...state, area:NaN}));
});

test('lake boundary sign depends on fixed endpoint and not face orientation', () => {
  const faces = lakeFaces({left:[0,1,2,3], right:[1,2,3,0], fixed:[1,0,0,1], face:[-40,40,20,80]});
  assert.deepEqual(faces, [{id:0,width:40}, {id:2,width:-20}]);
});

test('inflow budget excludes warm-up and rejects repeated timestamps', () => {
  const header = ['time', ...Array.from({length:36}, (_, i) => i + 1)].join(',');
  const rows = Array.from({length:577}, (_, i) => {
    const timestamp = new Date(Date.UTC(2000,0,1) + i * 300000).toISOString().slice(0,19);
    return [timestamp, i < 144 ? 3 : 1, ...Array(35).fill(0)].join(',');
  });
  const totals = referenceInflows([header, ...rows].join('\n'));
  assert.equal(totals.length, 433);
  assert.equal(totals[0], 0);
  assert.equal(totals[18], 5400);
  rows[1] = rows[0];
  assert.throws(() => referenceInflows([header,...rows].join('\n')));
});
