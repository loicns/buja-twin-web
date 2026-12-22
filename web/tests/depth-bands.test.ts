import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {join} from "node:path";
import {depthClass, DEPTH_CLASSES} from "../src/city/depthBands.ts";

test("depth classes include each lower boundary", () => {
  const cases: ReadonlyArray<readonly [number, number]> = [
    [0, 0], [0.099999, 0], [0.1, 1], [0.499999, 1],
    [0.5, 2], [1.499999, 2], [1.5, 3], [2.999999, 3],
    [3, 4], [4.999999, 4], [5, 5], [Number.MAX_VALUE, 5],
  ];
  for (const [depth, expected] of cases) {
    assert.equal(depthClass(depth), expected, `depth ${depth}`);
  }
});

test("missing and invalid depths have no class", () => {
  for (const depth of [null, undefined, NaN, Infinity, -Infinity, -0.01]) {
    assert.equal(depthClass(depth as number | null), null);
  }
});

test("all configured depth classes are reachable", () => {
  assert.equal(DEPTH_CLASSES.length, 5);
  for (const [index, band] of DEPTH_CLASSES.entries()) {
    assert.equal(depthClass(band.min), index + 1);
  }
});


test("the gauge uses the same five ranges and colours as the published city", {skip: !process.env.LIVE_DATA}, () => {
  const release = JSON.parse(readFileSync(join(process.env.LIVE_DATA!, "../catalog.json"), "utf8"));
  assert.deepEqual(DEPTH_CLASSES, release.depth_classes);
});
