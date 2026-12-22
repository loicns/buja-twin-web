import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { Ground, COUNT, W, LEFT, TOP, crossings, indexAt, makeStock, strongest, updateRoofs } from "../src/city/sceneData.ts";

test("the north-first grid never wraps at a corner",()=>{
  assert.equal(indexAt(LEFT,TOP),0);
  assert.equal(indexAt(LEFT+27999,TOP+19999),COUNT-1);
  assert.equal(indexAt(LEFT+28000,TOP),-1);
  assert.equal(indexAt(LEFT-1,TOP),-1);
  assert.equal(indexAt(LEFT,TOP+20000),-1);
});

test("display elevations interpolate without counting eligibility bits",()=>{
  const grid=new Uint16Array(COUNT);
  grid[0]=32768+100;grid[1]=200;grid[W]=300;grid[W+1]=400;
  const ground=new Ground(grid.buffer);
  assert.equal(ground.height(LEFT+10,TOP+10),5);
  assert.equal(ground.height(LEFT+20,TOP+20),12.5);
  assert.equal(ground.active(0),true);
  assert.equal(ground.active(1),false);
  assert.equal(ground.active(-1),false);
});

test("a rendered roof, selection and comparison use the same full footprint",async()=>{
  const ground=new Ground(new Uint16Array(COUNT).buffer);
  const controller=new AbortController();
  const data=new Uint32Array([1,1,1,4,2, 0,91,75,1,2, 4, 10,30,270,30,270,100,10,100, 0,1]);
  const material=new THREE.MeshBasicMaterial();
  const stock=await makeStock(data.buffer,ground,material,material,controller.signal);
  const depth=new Float32Array(COUNT);
  depth[1]=.5;
  updateRoofs(stock,depth,false);
  assert.equal(stock.values[0],.5);
  assert.equal(stock.roofs.children.length,1);
  assert.equal(stock.distant.children.length,1);
  assert.equal(strongest(stock.samples,depth,false),1);
  const reference=new Float32Array(COUNT);
  assert.deepEqual(crossings(stock,reference,depth,.5),[{id:91,original:0,modified:.5}]);
  assert.deepEqual(crossings(stock,depth,reference,.5),[{id:91,original:.5,modified:0}]);
  reference[1]=NaN;
  assert.deepEqual(crossings(stock,depth,reference,.5),[]);
  depth[0]=-1;
  updateRoofs(stock,depth,true);
  assert.equal(stock.values[0],-1);
  assert.equal(strongest(stock.samples,depth,true),0);
  assert.throws(()=>crossings(stock,depth,reference,NaN));
  assert.throws(()=>crossings(stock,depth,new Float32Array(10),.5));
});

test("reject inconsistent offset and cell arrays before GPU upload", async()=>{
  const ground=new Ground(new Uint16Array(COUNT).buffer);
  const material=new THREE.MeshBasicMaterial();
  const data=new Uint32Array([1,1,1,4,2, 0,91,75,1,2, 4, 10,30,270,30,270,100,10,100, 0,COUNT]);
  await assert.rejects(makeStock(data.buffer,ground,material,material,new AbortController().signal),/Incompatible/);
  data[9]=1;
  data[data.length-1]=1;
  await assert.rejects(makeStock(data.buffer,ground,material,material,new AbortController().signal),/Incompatible/);
});
