import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { catalog, checkCompatibility, Published, type Catalog } from "../src/city/records.ts";

const directory = process.env.LIVE_DATA;
const read = (name: string) => readFileSync(path.join(directory!, name));
const scenarios = ["s1", "s2", "s3"] as const;
const metadata = (id: typeof scenarios[number]) =>
  catalog(JSON.parse(read(id + ".json").toString()) as Catalog, id);

test("all published scenarios have complete, authentic grids and timelines", { skip: !directory }, () => {
  const reference = metadata("s1");
  for (const id of scenarios) {
    const meta = metadata(id);
    checkCompatibility(reference, meta);
    const last = id === "s3" ? 960 : 2160;
    assert.equal(meta.frames.length, last / 30 + 1);
    assert.equal(meta.rainMmh.length, last / 5);
    assert.ok(meta.rainMmh.every(rain => Number.isFinite(rain) && rain >= 0));
    assert.deepEqual(meta.frames.map(frame => frame.minutes), Array.from({ length: last / 30 + 1 }, (_, i) => i * 30));
    assert.ok(meta.places.length > 0);
    for (const place of meta.places) assert.equal(place.depthM.length, meta.frames.length);
    for (const [name, info] of Object.entries(meta.files)) {
      const bytes = read(name);
      assert.equal(bytes.length, info.bytes, name);
      assert.equal(createHash("sha256").update(bytes).digest("hex"), info.sha256, name);
    }
    for (let i = 0; i <= last / 30; i++) assert.ok(meta.files[`${id}-${i}.gz`]);
    assert.ok(meta.files[`${id}-peak.gz`]);
    const wrong = id === "s1" ? "s2" : "s1";
    assert.throws(() => catalog(meta, wrong));
    assert.throws(() => catalog({ ...meta, rainMmh: meta.rainMmh.slice(1) }, id));
    assert.throws(() => catalog({ ...meta, frames: meta.frames.slice(1) }, id));
    assert.throws(() => catalog({ ...meta, files: {} }, id));
    assert.throws(() => catalog({ ...meta, rainMmh: meta.rainMmh.map(() => 0) }, id));
    assert.throws(() => catalog({ ...meta, width: 1 }, id));
    assert.throws(() => catalog({ ...meta, grid: { ...meta.grid, northFirst: false } }, id));
    assert.throws(() => catalog({ ...meta, grid: { ...meta.grid, datum: "local" } }, id));
    assert.throws(() => catalog({ ...meta, warmupMinutes: 0 }, id));
    assert.throws(() => checkCompatibility(reference, { ...meta, version: "other" }));
    const altered = structuredClone(meta);
    altered.places[0].n += 20;
    assert.throws(() => checkCompatibility(reference, altered));
    assert.throws(() => catalog({ ...meta, frames: meta.frames.map((f, i) => i === 1 ? { ...f, minutes: 1 } : f) }, id));
  }
});

test("published frames use the selected scenario and enforce its duration", { skip: !directory }, async () => {
  const original = globalThis.fetch;
  try {
    for (const id of ["s1", "s3"] as const) {
      const meta = metadata(id);
      const requested: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const name = String(input).split("/").at(-1)!;
        requested.push(name);
        return new Response(new Uint8Array(read(name)));
      }) as typeof fetch;
      const published = new Published("/data", meta);
      const peak = await published.frame(-1);
      assert.equal(peak.minute, -1);
      assert.equal(requested[0], id + "-peak.gz");
      const last = id === "s3" ? 960 : 2160;
      const frame = await published.frame(last);
      assert.equal(frame.minute, last);
      assert.equal(frame.u,undefined);
      assert.equal(frame.v,undefined);
      assert.ok(requested.includes(`${id}-${last / 30}.gz`));
      assert.ok(requested.every(name => name.startsWith(id + "-")));
      assert.throws(() => published.frame(last + 30));
      assert.throws(() => published.frame(1));
    }
  } finally {
    globalThis.fetch = original;
  }
});


test("meeting fixture compares the same RN5 approach support and time", {skip: !directory}, () => {
  const readings=scenarios.map(id=>{
    const bridge=metadata(id).places.find(place=>place.id==="bridge-ntahangwa-rn5");
    assert.equal(bridge?.geometryType,"approach");
    return bridge.depthM[8]?.toFixed(2);
  });
  assert.deepEqual(readings,["0.04","0.66","0.54"]);
});
