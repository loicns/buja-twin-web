/** Independent comparisons on matching 20 m maximum-depth supports. */
export const BANDS = [0.1, 0.5, 1.5];

function errors(values) {
  if (!values.length) return {count: 0, median: null, p90: null, max: null};
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return {
    count: values.length,
    median: values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2,
    p90: values[Math.ceil(values.length * 0.9) - 1],
    max: values.at(-1),
  };
}

/** Never use an all-dry comparison as evidence of perfect agreement. */
export function compareGrid(referenceMm, liveM, minute, referenceArrival, liveArrival) {
  const n = referenceMm.length;
  if (liveM.length !== n || referenceArrival.length !== n || liveArrival.length !== n) {
    throw new RangeError('Incompatible depth grids');
  }
  let shared = 0, referenceOnly = 0, liveOnly = 0;
  const bands = BANDS.map(thresholdM => ({thresholdM, hit: 0, miss: 0, falseWet: 0}));
  const absErrors = [];
  let signedSum = 0;
  for (let i = 0; i < n; i++) {
    const ref = referenceMm[i], live = liveM[i];
    if (ref === 65535 || !Number.isFinite(live)) {
      if (ref !== 65535) referenceOnly++;
      if (Number.isFinite(live)) liveOnly++;
      continue;
    }
    if (live < 0) throw new RangeError('Negative live depth');
    shared++;
    if (ref >= 100 && referenceArrival[i] === -1) referenceArrival[i] = minute;
    if (live >= 0.1 && liveArrival[i] === -1) liveArrival[i] = minute;
    if (ref < 100 && live < 0.1) continue;
    for (const counts of bands) {
      const a = ref >= counts.thresholdM * 1000, b = live >= counts.thresholdM;
      if (a && b) counts.hit++;
      else if (a) counts.miss++;
      else if (b) counts.falseWet++;
    }
    if (ref >= 100 && live >= 0.1) {
      const delta = live - ref / 1000;
      absErrors.push(Math.abs(delta));
      signedSum += delta;
    }
  }
  return {
    sharedCells: shared, referenceOnly, liveOnly,
    commonWetAbsoluteErrorM: errors(absErrors),
    commonWetBiasM: absErrors.length ? signedSum / absErrors.length : null,
    bands: bands.map(b => {
      const union = b.hit + b.miss + b.falseWet;
      return {...b, iou: union ? b.hit / union : null,
        referenceSupportKm2: (b.hit + b.miss) / 2500, liveSupportKm2: (b.hit + b.falseWet) / 2500};
    }),
  };
}

/** Compare first observed arrivals at the same sample cadence, excluding initially wet supports. */
export function compareArrival(ref, live) {
  if (ref.length !== live.length) throw new RangeError('Incompatible arrival arrays');
  let eitherInitiallyWet = 0, missed = 0, extra = 0, within = 0;
  const differences = [];
  for (let i = 0; i < ref.length; i++) {
    if (ref[i] === 0 || live[i] === 0) { eitherInitiallyWet++; continue; }
    if (ref[i] > 0 && live[i] > 0) {
      const diff = Math.abs(ref[i] - live[i]);
      if (diff <= 30) within++;
      differences.push(diff);
    } else if (ref[i] > 0) missed++;
    else if (live[i] > 0) extra++;
  }
  return {
    eitherInitiallyWet, missed, extra, absoluteErrorMinutes: errors(differences),
    withinOneSampleFraction: differences.length ? within / differences.length : null,
  };
}

export function compareSite(site, sample, depth) {
  let peak = -Infinity;
  if (site.cells.length !== site.offsetsM.length) throw new Error('Incorrect place offsets');
  for (let i = 0; i < site.cells.length; i++) {
    const h = depth[site.cells[i]];
    if (Number.isFinite(h)) peak = Math.max(peak, h - site.offsetsM[i], 0);
  }
  const liveM = Number.isFinite(peak) ? peak : null;
  const referenceM = site.depthM[sample];
  if (!(referenceM === null || Number.isFinite(referenceM))) throw new Error('Missing reference sample');
  const deltaM = referenceM !== null && liveM !== null ? liveM - referenceM : null;
  return {
    id: site.id, name: site.name, support: site.geometryType, referenceM, liveM, deltaM,
    changedThresholdsM: deltaM === null ? [] : BANDS.filter(t => (referenceM >= t) !== (liveM >= t)),
  };
}

/** Compare vectors only on jointly wet land. A stagnant sample has no bearing. */
export function compareFlow(refMm, eastMm, northMm, frame) {
  const {depth, u, v} = frame;
  if (!u || !v || [eastMm, northMm, depth, u, v].some(grid => grid.length !== refMm.length)) {
    throw new Error('Incompatible velocity grids');
  }
  const angles = [], speed = [];
  let reversed = 0, missing = 0, stagnant = 0;
  for (let i = 0; i < refMm.length; i++) {
    if (refMm[i] === 65535 || refMm[i] < 100 || !(depth[i] >= 0.1)) continue;
    if (eastMm[i] === -32768 || northMm[i] === -32768 || !Number.isFinite(u[i]) || !Number.isFinite(v[i])) {
      missing++;
      continue;
    }
    const x = eastMm[i] / 1000, y = northMm[i] / 1000;
    const s1 = Math.hypot(x, y), s2 = Math.hypot(u[i], v[i]);
    speed.push(Math.abs(s2 - s1));
    if (s1 < 0.01 || s2 < 0.01) { stagnant++; continue; }
    const dot = x * u[i] + y * v[i];
    const cross = x * v[i] - y * u[i];
    if (dot < 0) reversed++;
    angles.push(Math.atan2(Math.abs(cross), dot) * 180 / Math.PI);
  }
  return {
    missing, stagnant, absoluteSpeedErrorMps: errors(speed), absoluteAngleDegrees: errors(angles),
    opposedFraction: angles.length ? reversed / angles.length : null,
  };
}

/** Include the open lake in the budget. Internal collector transfers cancel. */
export function waterLedger({storage, initial, rainMm, area, infiltration, inflow, lakeFlux, lakeIn, lakeOut}) {
  const directRain = area * rainMm / 1000;
  const residualM3 = storage - initial - directRain + infiltration - inflow - lakeFlux;
  const scale = Math.max(1, directRain + inflow + lakeIn, infiltration + lakeOut);
  if (!Number.isFinite(residualM3) || !Number.isFinite(scale)) throw new Error('Invalid water budget');
  return {storageM3: storage, storageChangeM3: storage - initial, directRainM3: directRain,
    infiltrationM3: infiltration, riverM3: inflow, lakeNetInM3: lakeFlux, lakeInM3: lakeIn,
    lakeOutM3: lakeOut, residualM3, residualFraction: Math.abs(residualM3) / scale};
}

/** Project positive face flux into the modeled domain, omitting internal and fixed-to-fixed exchanges. */
export function lakeFaces({left, right, fixed, face}) {
  const result = [];
  for (let i = 0; i < face.length; i++) {
    const sign = fixed[left[i]] - fixed[right[i]];
    if (sign) result.push({id:i, width:sign * Math.abs(face[i])});
  }
  return result;
}

/** Trapezoidal integral of independently exported S2 inlet series, from the storm origin. */
export function referenceInflows(csv) {
  const [head, ...rows] = csv.trim().split(/\r?\n/);
  if (head.split(',').length !== 37 || rows.length !== 577) throw new Error('Expected 36 S2 inlets over 48 h');
  const flow = rows.map((line, i) => {
    const [label, ...values] = line.split(',');
    const milliseconds = Date.parse(label.replace(' ', 'T') + 'Z');
    if (milliseconds !== Date.UTC(2000, 0, 1) + i * 300000 || values.length !== 36) {
      throw new Error('Unexpected S2 inflow clock or column count');
    }
    return values.reduce((sum, token) => {
      const value = Number(token);
      if (!token.trim() || !Number.isFinite(value) || value < 0) throw new Error('Invalid inflow value');
      return sum + value;
    }, 0);
  });
  const cumulative = [0];
  for (let i = 145; i < flow.length; i++) cumulative.push(cumulative.at(-1) + (flow[i] + flow[i-1]) * 150);
  return cumulative;
}
