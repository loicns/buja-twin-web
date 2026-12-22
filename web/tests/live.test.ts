import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { Worker } from "node:worker_threads";
import { gunzipSync } from "node:zlib";
import { editSettings, hydrograph, rainSchedule, Solver, type Domain, type Frame, type Settings } from "../src/simulation/model.ts";
import { unpack } from "../src/simulation/domain.ts";

const severe: Settings = { rain:100.4, duration:360, start:0, lake:772.5, river:294.1, wet:false, blocked:false };
const dry = {...severe, rain:0};
const mm = (rates: number[]) => rates.reduce((s, x) => s + x / 12, 0);
const close = (x:number, y:number, eps=1e-7) => assert.ok(Math.abs(x-y) < eps, x + " vs " + y);

function basin(n = 16): Domain {
  const size = n * n;
  return {
    width:n, height:n, flags:new Uint8Array(size).fill(5),
    cn:new Uint16Array(size).fill(9000), rough:new Uint16Array(size).fill(400),
    ground:new Uint32Array(size).fill(100000), clear:new Uint16Array(size), blocked:new Uint16Array(size),
    terrain:new Uint16Array(4 * size),
    cases:[{lake:772.5, river:294.1, blocked:false, level:new Uint32Array(size)}], drains:[], inlets:[],
  };
}
function until(s: Solver, second: number) {
  while (s.state.t < second) s.advance();
  assert.equal(s.state.t, second);
}

test("S2 rainfall and both timing semantics preserve totals and interval boundaries", () => {
  const more = {...severe, rain:severe.rain * 1.2};
  const rates = rainSchedule(severe);
  close(mm(rates), 100.4);
  close(mm(rates.slice(0,18)), 24.82367282);
  close(editSettings(severe,more,0).rain, 120.48);
  close(editSettings(severe,more,90).rain, 115.51526544);
  assert.deepEqual(editSettings(severe, more, 92).rates!.slice(0,19), rates.slice(0,19));
  close(editSettings(severe,more,360).rain, 100.4);
  const shift = rainSchedule({...severe, start:15, duration:60});
  assert.equal(mm(shift.slice(0,3)),0);
  close(mm(shift.slice(3,15)),100.4);
  close(mm(rainSchedule({...severe, rates:[12,24]})), 3);
});

test("malformed and oversized storms are rejected before allocation", () => {
  for (const bad of [{start:1},{duration:0},{rain:Infinity},{duration:NaN},{rates:[-1]},{rates:Array(433).fill(1)},
    {start:2155,duration:10}, {rates:[6000,1]}]) assert.throws(()=>rainSchedule({...severe,...bad}),RangeError);
  assert.throws(()=>new Solver(basin(), {...severe, lake:1000}),RangeError);
  assert.throws(()=>new Solver(basin(), {...severe, refine:-1}),RangeError);
});

test("stopped rain still reaches a lagged basin; independent river stays constant", () => {
  const p={id:2,name:"basin",area:10,cn:80,length:4000,slope:0.05,kirpich:0.5,shift:4,cell:0,river:false};
  const rates = rainSchedule({...severe, rates:[1200]});
  const discharge = hydrograph(p,severe,rates);
  assert.equal(discharge.slice(0,5).reduce((sum,a)=>sum+a,0),0);
  assert.ok(discharge[5]>0);
  const wet = hydrograph(p, {...severe, wet:true}, rates);
  assert.ok(wet.reduce((s,x)=>s+x)>discharge.reduce((s,x)=>s+x));
  assert.ok(hydrograph({...p,river:true},severe,rates).every(x=>x===severe.river));
});

test("dry closed storage, absent measurements and native masks stay distinct", () => {
  const d=basin();
  d.flags[0]=0; d.flags[1]=1;
  const s=new Solver(d,dry);
  until(s,300);
  const f=s.frame();
  assert.ok(Number.isNaN(f.depth[0])&&Number.isNaN(f.depth[1]));
  assert.equal(f.depth[2],0);
  assert.ok(Number.isNaN(f.v![2]));
  assert.equal(f.storage,0);
  assert.equal(f.balance,0);
});

test("initial display uses the same water volume as the first step on sloping land",()=>{
  const d=basin();
  const n=d.flags.length;
  d.cases[0].level[0]=100020;
  // 20 mm of mean storage only wets the lowest quarter of this cell.
  d.terrain[0]=200;
  d.terrain[n]=300;
  d.terrain[n*2]=500;
  const s=new Solver(d,dry);
  const initial=s.frame();
  close(initial.depth[0],.08);
  close(initial.storage!,8);
  s.state.t=Number.EPSILON;
  assert.deepEqual(s.frame().depth,initial.depth);
});

test("lake at rest over a stepped bed preserves water and momentum", () => {
  const d=basin();
  d.cases[0].level.fill(101000);
  d.ground.fill(100500,128);
  const s = new Solver(d,dry);
  until(s,900);
  const f = s.frame();
  assert.equal(f.depth[0],1);
  assert.equal(f.depth[200],0.5);
  assert.ok(s.state.flux.every(q=>q===0));
  close(f.balance,0);
});

test("nonnegative, conservative transfer over fine and coarse interfaces", () => {
  const d=basin(32);
  d.cases[0].level[0]=101000;
  const s=new Solver(d,dry);
  assert.deepEqual(Array.from(new Set(s.grid.width)).sort((a,b)=>a-b), [20,40,80]);
  s.advance();
  assert.ok(s.state.water[s.grid.owner[1]]>0);
  assert.ok(s.state.water[s.grid.owner[32]]>0);
  assert.ok(s.frame().u![0]>0);
  assert.ok(s.frame().v![0]<0);
  until(s,300);
  assert.ok(s.state.water.every(x => x>=0 && Number.isFinite(x)));
  close(s.frame().balance,0);
  assert.equal(new Solver(d,{...dry,refine:1023}).frame(true).resolution![1023],20);
});

test("a one-way drain transfers once, limited by sender volume and blockage", () => {
  const d=basin();
  // Isolate the receiving cell to exclude its immediate spill to neighbours.
  d.flags[254]=0; d.flags[239]=0;
  d.drains.push([0,255,0.33]);
  d.cases[0].level[0]=101000;
  const s=new Solver(d,dry), b=new Solver(d,{...dry,blocked:true});
  s.advance(); b.advance();
  close(s.state.water[s.grid.owner[255]], 2*b.state.water[b.grid.owner[255]]);
  assert.equal(b.frame().warmApprox,true);
  close(b.frame().balance,0);
});

test("editing and checkpoint replay preserve the same physical result", () => {
  const d=basin();
  const original = {...severe, duration:30};
  const s=new Solver(d,original);
  until(s,600);
  const altered={...original,rain:120};
  const branch=s.edit(altered,10);
  const whole=new Solver(d,editSettings(original,altered,10));
  until(branch,1200); until(whole,1200);
  assert.deepEqual(branch.state,whole.state);
  const restored=new Solver(d,branch.settings,structuredClone(branch.state));
  until(branch,1800); until(restored,1800);
  assert.deepEqual(branch.state,restored.state);
  close(branch.frame().balance,0,1e-6);
  assert.throws(()=>new Solver(d,branch.settings,{...branch.state, water:new Float64Array(0)}));
  assert.equal(branch.edit(altered,5).state.t,0);
});

const city=process.env.LIVE_DATA;
test("full w744 package reproduces S2 river volume over 48 h including warm-up", {skip: !city}, () => {
  const read=(name:string)=>readFileSync(path.join(city!,"live-"+name));
  const meta=JSON.parse(read("domain.json").toString());
  const decode=(name:string)=>Uint8Array.from(gunzipSync(read(name+".bin.gz"))).buffer;
  const d=unpack(meta,decode("grid"),decode("warm"));
  let total=12 * 3600 * severe.river;
  for(const p of d.inlets) {
    const f=hydrograph(p,severe,rainSchedule(severe));
    for(let i=1;i<f.length;i++)total+=150*(f[i]+f[i-1]);
  }
  close(total,107392656.686,0.001);
  assert.equal(d.drains.length,320);
  const s=new Solver(d,severe);
  assert.equal(s.grid.area.reduce((v, a)=>v+a),915822*400);
  const initial=s.frame().depth;
  s.state.t=Number.EPSILON;
  assert.deepEqual(s.frame().depth,initial,"time alone must not change wet cells on the full grid");
  assert.throws(()=>unpack(meta,new ArrayBuffer(10),new ArrayBuffer(10)));
});

test("actual desktop worker loads, pauses, resumes and edits at committed five-minute states",
  {skip:!city, timeout:60000}, async () => {
    const {build}=await import("esbuild");
    const bundle=await build({entryPoints:["src/simulation/worker.ts"],write:false,bundle:true,format:"iife"});
    const source = `
      const {parentPort}=require("node:worker_threads");
      const {readFileSync}=require("node:fs");
      globalThis.self=globalThis;
      globalThis.fetch=async path =>new Response(readFileSync(path));
      self.postMessage=(m,t)=>parentPort.postMessage(m,t);
      ${bundle.outputFiles[0].text}
      parentPort.on("message", data => self.onmessage({data}));
    `;
    const worker=new Worker(source,{eval:true});
    try {
      let generation=1;
      const send=(type:string, fields={})=>worker.postMessage({type,base:path.resolve(city!),generation,...fields});
      const frame=()=>new Promise<Frame>((resolve, reject) => {
        worker.once("error",reject);
        worker.once("message",data => data.error ? reject(Error(data.error)) : resolve(data.frame));
      });
      send("start",{settings:severe});
      const first=await frame();
      assert.equal(first.minute,0);
      assert.ok(first.resolution instanceof Uint8Array);
      const step=await frame();
      assert.equal(step.minute,5);
      send("pause");
      const paused=await frame();
      assert.ok(paused.paused);
      assert.equal(paused.minute,5);
      assert.deepEqual(paused.depth,step.depth);
      send("resume");
      assert.equal((await frame()).paused,false);
      generation++;
      send("edit",{settings:{...severe,rain:120},minute:5});
      const edit=await frame();
      assert.equal(edit.minute,5);
      assert.deepEqual(edit.depth,paused.depth);
      const advanced=await frame();
      assert.equal(advanced.minute,10);
      assert.ok(advanced.rainMm>step.rainMm);
      close(advanced.balance,0,0.01);
    } finally {
      await worker.terminate();
    }
  });
