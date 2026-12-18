import assert from "node:assert/strict";
import test from "node:test";
import { depthBand, localQuery, readPlaces, readRenders, validAction } from "../src/place-model.ts";

const version = "v20261217";
const scenarios = new Set(["s1", "s2", "s3"]);
const site = { id: "school-1", name: "École du Test", category: "school", geometryType: "campus",
  at: [29.38, -3.36], source: "© OpenStreetMap contributors", scenarios: {
    s1: { depthM: null, coverage: "none" }, s2: { depthM: 1.5, coverage: "partial" },
    s3: { depthM: 7, coverage: "none" },
  } };
const names = [site, { id: "zone-2", name: "Buterere" }];

test("depth bands preserve threshold boundaries and distinguish absent coverage", () => {
  const cases = [[0, "below"], [0.099, "below"], [0.1, "yellow"], [0.4999, "yellow"], [0.5, "orange"], [1.499, "orange"], [1.5, "red"]] as const;
  for (const [depthM, expected] of cases) assert.equal(depthBand({ depthM, coverage: "full" }), expected);
  assert.equal(depthBand({ depthM: null, coverage: "none" }), "none");
});

test("the manifest must match the release and invalid coverage entries cannot appear dry", () => {
  assert.deepEqual(readPlaces({ version: "v20261212", places: [site] }, version, [...scenarios]), []);
  const places = readPlaces({ version, places: [site, site, { ...site, id: "bad", at: [500, 0] }] }, version, [...scenarios]);
  assert.equal(places.length, 1);
  assert.equal(depthBand(places[0].scenarios.s2), "red");
  assert.equal(places[0].scenarios.s3, undefined);
});

test("local French and English requests use stable IDs and retain unsupported constraints", () => {
  assert.deepEqual(localQuery("Montre-moi Buterere", names, scenarios), { type: "focus", placeId: "zone-2" });
  assert.deepEqual(localQuery("Ecole du Test", names, scenarios), { type: "focus", placeId: "school-1" });
  assert.deepEqual(localQuery("Which schools are exposed?", names, scenarios), { type: "filter", category: "school" });
  assert.deepEqual(localQuery("Show scenario S3", names, scenarios), { type: "scenario", scenario: "s3" });
  assert.equal(localQuery("Show hospitals in Kigali", names, scenarios), null);
  assert.equal(localQuery("Montre les écoles à Goma", names, scenarios), null);
  assert.deepEqual(localQuery("Liste les centres de santé de Bujumbura", names, scenarios), { type: "filter", category: "clinic" });
  assert.equal(localQuery("Show hospitals near the river", names, scenarios), null);
  assert.equal(localQuery("Show me Buterere tomorrow", names, scenarios), null);
});

test("server and client accept only allowlisted actions and stored place coordinates", () => {
  const ids = new Set(names.map(({ id }) => id));
  assert.equal(validAction({ type: "focus", placeId: "unknown", coordinates: [0, 0] }, ids, scenarios), null);
  assert.deepEqual(validAction({ type: "focus", placeId: "school-1", coordinates: [0, 0] }, ids, scenarios),
    { type: "focus", placeId: "school-1" });
  assert.equal(validAction({ type: "scenario", scenario: "s4" }, ids, scenarios), null);
  assert.equal(validAction({ type: "filter", category: "evacuation" }, ids, scenarios), null);
});

test("a render needs the same release, an available place and a safe relative asset path", () => {
  const ids = new Set(["school-1"]);
  const render = { placeId: "school-1", scenario: "s2", src: "place-renders/test.webp", credit: "Example attribution" };
  assert.deepEqual(readRenders({ version, renders: [render, { ...render, src: "../test.webp" },
    { ...render, scenario: "s4" }] }, version, ids, scenarios), [render]);
  assert.deepEqual(readRenders({ version: "v20261212", renders: [render] }, version, ids, scenarios), []);
});
