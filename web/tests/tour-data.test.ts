import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { catalog, flowAt, reading, site, unpack, type Catalog, type Sample } from "../src/city/records.ts";

import { rn5Samples } from "../src/city/tourPath.ts";

test("the guide previews only frames in the active scenario, even during late flooding", () => {
  const frames=Array.from({length:33},(_,i)=>({minutes:i*30,wetKm2:0,exposedKm2:0}));
  const depthM=frames.map((_,i)=>i<32?0:0.5);
  const benchmark=rn5Samples("s3",frames,{depthM});
  assert.deepEqual(benchmark.preview,[780,810,840,870,900,930,960]);
  assert.equal(benchmark.depthMinute,960);
  depthM[12]=.45;
  assert.equal(rn5Samples("s2",frames,{depthM}).depthMinute,360);
  assert.equal(rn5Samples("s1",frames,undefined).depthMinute,undefined);
});

const directory = process.env.LIVE_DATA;
const enabled = !!directory && existsSync(path.join(directory, "s2-u-8.gz"));
const close = (actual: number, expected: number, tolerance = 0.00001) =>
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} vs ${expected}`);

test("published tour locations use supported depth and velocity cells", { skip: !enabled }, () => {
  const read = (name: string) => readFileSync(path.join(directory!, name));
  const meta = catalog(JSON.parse(read("s2.json").toString()) as Catalog);
  assert.equal(meta.velocity, true);
  const place = (id: string) => {
    const found = meta.places.find(p => p.id === id);
    assert.ok(found, id);
    return found;
  };
  const frame = (index: number): Sample => ({
    minute: index * 30,
    depth: unpack(read(`s2-${index}.gz`), "depth"),
    u: unpack(read(`s2-u-${index}.gz`), "flow"),
    v: unpack(read(`s2-v-${index}.gz`), "flow"),
  });
  const morning = frame(8);
  for (const [id, index, u, v] of [
    ["port-bujumbura", 931836, -1.135, -0.035],
    ["bridge-ntahangwa-rn5", 906653, -0.308, -0.953],
  ] as const) {
    const result = reading(morning.depth, site(place(id)));
    assert.equal(result.index, index);
    assert.ok(result.depth !== null && result.depth > 0);
    const flow = flowAt(morning, result.index);
    assert.ok(flow);
    close(flow.u, u);
    close(flow.v, v);
  }
  const later = frame(12);
  const bridge = place("bridge-ntahangwa-rn5");
  const result = reading(later.depth, site(bridge));
  assert.ok(result.depth !== null);
  close(result.depth, 0.901, 0.002);
  assert.equal(bridge.cells.length, 22);
  assert.ok(bridge.cells.every(index => flowAt(later, index) === null));
  const cds = reading(unpack(read("s2-15.gz"), "depth"), site(place("osm-area-784474638")));
  assert.ok(cds.depth !== null);
  close(cds.depth, 0.317, 0.002);
});

test("the RN5 guide target stays on supported Bujumbura terrain", {skip: !enabled}, async()=>{
  const {gunzipSync}=await import("node:zlib");
  const {rn5Pose}=await import("../src/city/tourPath.ts");
  const {gridIndex}=await import("../src/city/records.ts");
  const ground=gunzipSync(readFileSync(path.join(directory!,"scene-ground.gz")));
  const index=gridIndex(rn5Pose.east,rn5Pose.north);
  assert.ok(index>=0 && (ground.readUInt16LE(index*2)&32768)!==0);
});
