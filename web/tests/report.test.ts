import assert from "node:assert/strict";
import test from "node:test";
import {parseCsv} from "../src/csv.ts";
import {printReport, reportCsv, type Report} from "../src/city/report.ts";

const fixture: Report = {
  lang: "fr", run: "S2 vs exp.1", time: "+02:00", selected: 'RN5, "Ntahangwa"',
  notes: ["+20 % de pluie\nDébut à 01:30"],
  places: [
    {id: "1", name: "École", category: "school", original: .25, modified: .5},
    {id: "2", name: "Pont", category: "bridge", original: .5, modified: .25},
    {id: "3", name: "Port", category: "port", original: null, modified: 0},
    {id: "4", name: "Clinique", category: "clinic", original: .5, modified: .5},
  ],
  history: [{minute: 0, depth: 0}, {minute: 30, depth: .51, u: -.25, v: .75}, {minute: 60, depth: null}],
};

test("CSV preserves the snapshot, selection and signed numeric fields in one rectangular table", () => {
  const rows = parseCsv(reportCsv(fixture));
  assert.equal(rows[0].record, "snapshot");
  assert.equal(rows[0].time, "'+02:00");
  assert.ok(rows.every(row => row.run === fixture.run && row.selected === fixture.selected));
  assert.ok(rows.every(row => row.status.includes("Scénario modélisé")));
  assert.ok(rows.some(row => row.note === "'" + fixture.notes[0]));
  const sites = rows.filter(row => row.record === "site");
  assert.deepEqual(sites.map(row => row.crossing_0_50m), ["up", "down", "", "same"]);
  assert.deepEqual(sites.map(row => row.delta_m), ["0.25", "-0.25", "", "0"]);
  assert.equal(sites[2].original_m, "");
  assert.equal(sites[2].modified_m, "0");
  const samples = rows.filter(row => row.record === "sample");
  assert.deepEqual(samples.map(row => [row.minute, row.depth_m, row.u_east_m_s, row.v_north_m_s]),
    [["0", "0", "", ""], ["30", "0.51", "-0.25", "0.75"], ["60", "", "", ""]]);
});

test("CSV escapes formula-like text, quotes and delimiters without confusing absent data with zero", () => {
  const notes = [" =SUM(1, 2)", "\tcell", "\u200b@x", "\n-3", "＝FORMULA()", 'A, "B"\r\nC'];
  const rows = parseCsv(reportCsv({...fixture, lang: "en", notes, places: [], history: [
    {minute: 10, depth: NaN, u: Infinity, v: -Infinity},
  ]}));
  assert.equal(rows[0].status, "Modelled scenario · Not an official warning");
  for (const value of notes.slice(0, -1)) assert.ok(rows.some(row => row.note === "'" + value));
  assert.equal(rows.at(-2)?.note, notes.at(-1));
  assert.equal(rows.at(-1)?.depth_m, "");
  assert.equal(rows.at(-1)?.u_east_m_s, "");
  assert.equal(rows.at(-1)?.v_north_m_s, "");
});

test("the CSV carries the public scenario label in both languages", () => {
  for (const [lang, label] of [["en", "Modelled scenario · Not an official warning"], ["fr", "Scénario modélisé · Sans valeur d’alerte officielle"]] as const) {
    const csv = reportCsv({...fixture, lang});
    assert.ok(csv.includes(label));
    assert.doesNotMatch(csv, /internal/i);
    assert.doesNotMatch(csv, /interne/i);
  }
});

test("snapshot-only downloads remain labeled if no places or history are available", () => {
  const rows = parseCsv(reportCsv({...fixture, history: undefined, notes: [], places: []}));
  assert.deepEqual(rows.map(row => row.record), ["snapshot", "note"]);
});

test("a blocked print window is explained in the user's language", t => {
  let message = "";
  const before = Object.getOwnPropertyDescriptor(globalThis, "window");
  t.after(() => {
    if (before) Object.defineProperty(globalThis, "window", before);
    else Reflect.deleteProperty(globalThis, "window");
  });
  Object.defineProperty(globalThis, "window", {configurable: true, value: {
    open: () => null, alert: (text: string) => { message = text; },
  }});
  printReport(fixture);
  assert.match(message, /Autorisez/);
});
