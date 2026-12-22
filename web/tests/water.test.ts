import assert from "node:assert/strict";
import test from "node:test";
import {packWater} from "../src/city/water.ts";

const floats=(...values:number[])=>new Float32Array(values);

test("water elevation uses the minimum land datum and north points toward negative Z",()=>{
  const output=new Float32Array(16);
  packWater(output,floats(771,772,773,774),floats(.5,1,.25,1.5),floats(-1,1,0,0),floats(0,0,1,-1));
  assert.deepEqual(Array.from(output,x=>x||0),[.5,1.5,-1,0, 1,3,1,0, .25,3.25,0,-1, 1.5,5.5,0,1]);
});
test("dry, missing, calm and unpaired currents cannot leak into the next frame",()=>{
  const out=new Float32Array(24).fill(57);
  const depth=floats(0,NaN,.4,.5,1,.12);
  const bed=floats(772,771,NaN,772,772,773);
  packWater(out,bed,depth,floats(2,2,2,.01,NaN,1),floats(1,3,1,.01,3,NaN));
  assert.deepEqual(Array.from(out.slice(0,8)),Array(8).fill(0));
  assert.equal(out[9],0);
  for(let i=0;i<6;i++)assert.deepEqual(Array.from(out.slice(i*4+2,i*4+4)),[0,0]);
  assert.equal(out[13],2.5);
  assert.equal(out[17],3);
  packWater(out,bed,depth,undefined,undefined,true);
  assert.equal(out[12],.5);
  assert.equal(out[13],0);
  assert.throws(()=>packWater(out,bed,floats(1,2,3)),/grid mismatch/);
});
