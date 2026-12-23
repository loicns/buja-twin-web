import assert from "node:assert/strict";
import {existsSync, readFileSync} from "node:fs";
import path from "node:path";
import test from "node:test";
import {AHEAD, catalog, deepestValue, Published, publishedValue, shareOver50, siteReading, unpack, withSites,
  type Catalog, type Place} from "../src/city/records.ts";

const directory=process.env.LIVE_DATA;
const staged=!!directory&&existsSync(path.join(directory,"sites.json"));
const read=(name:string)=>readFileSync(path.join(directory!,name));
const json=(name:string)=>JSON.parse(read(name).toString());
const load=(id:"s1"|"s2"|"s3")=>withSites(catalog(json(id+".json") as Catalog,id),json("sites.json"));

const wide=(n:number)=>({cells:Array.from({length:n},(_,i)=>i),offsetsM:Array(n).fill(0),depthM:[9],peakM:9,
  broad:{peakM:.3,peakShare50:.02,depthM:[.2],share50:[.01]}}) as unknown as Place;

test("one deep cell does not set the depth of a large site",()=>{
  const p=wide(100), a=new Float32Array(100).fill(.25);
  a[0]=2.5;
  assert.equal(siteReading(a,p),.25);
  assert.equal(siteReading(a.fill(NaN,3,4),p),null);
  // 0.1 * 30 is 3.0000000000000004: the third deepest cell completes a tenth, not the fourth.
  assert.equal(siteReading(Float32Array.from({length:30},(_,i)=>30-i),wide(30)),28);
  assert.equal(publishedValue(p,-1),.3);
  assert.equal(publishedValue(p,0),.2);
  assert.equal(deepestValue(p,0),9);
  assert.equal(shareOver50(p,-1),.02);
});

test("without a summary a place keeps its deepest sample",()=>{
  const p={...wide(20),broad:undefined} as Place;
  assert.equal(publishedValue(p,0),9);
  assert.equal(shareOver50(p,0),null);
});

test("the site summary matches the grids, and one from another release is refused",{skip:!staged},()=>{
  const plain=catalog(json("s2.json") as Catalog,"s2"), file=json("sites.json");
  assert.throws(()=>withSites(plain,{...file,version:"other"}));
  assert.throws(()=>withSites(plain,null));
  assert.throws(()=>withSites({...plain,runId:"other"},file));
  const broken=structuredClone(file);
  broken.scenarios.s2.places["port-bujumbura"].share50[0]=1.2;
  assert.throws(()=>withSites(plain,broken));
  for(const id of ["s1","s2","s3"] as const){
    const meta=load(id), at=12;
    const depth=unpack(read(`${id}-${at}.gz`),"depth"), peak=unpack(read(`${id}-peak.gz`),"depth");
    for(const p of meta.places.filter(p=>p.broad)){
      assert.ok(Math.abs(siteReading(depth,p)!-publishedValue(p,at*30)!)<.0002,p.name);
      assert.ok(Math.abs(siteReading(peak,p)!-publishedValue(p,-1)!)<.0002,p.name);
    }
  }
});

test("a strip of shoreline no longer ranks the port above the RN5 bridge",{skip:!staged},()=>{
  const ranked=load("s2").places.sort((a,b)=>(publishedValue(b,-1)??-1)-(publishedValue(a,-1)??-1));
  assert.equal(ranked[0].id,"bridge-ntahangwa-rn5");
  // The approach itself keeps its deepest sample: one deep spot closes a road.
  assert.equal(ranked[0].broad,undefined);
});

test("upcoming frames load once, in order, and a failed preload is retried when shown",{skip:!staged},async()=>{
  const original=globalThis.fetch;
  const asked:string[]=[];
  let fail=true;
  globalThis.fetch=(async(input:RequestInfo|URL)=>{
    const name=String(input).split("/").at(-1)!;
    asked.push(name);
    return name==="s1-2.gz"&&fail?new Response(null,{status:503}):new Response(new Uint8Array(read(name)));
  }) as typeof fetch;
  try{
    const run=new Published("/data",load("s1"));
    await run.frame(0);
    run.preload([30,60,90,120,150]);
    assert.deepEqual(asked,["s1-0.gz","s1-1.gz","s1-2.gz","s1-3.gz","s1-4.gz"]);
    assert.equal(AHEAD,4);
    assert.equal((await run.frame(30)).minute,30);
    await assert.rejects(run.frame(60));
    fail=false;
    assert.equal((await run.frame(60)).minute,60);
    await run.frame(0);
    assert.equal(asked.filter(n=>n==="s1-1.gz").length,1);
    assert.equal(asked.filter(n=>n==="s1-0.gz").length,1,"the frame on screen stays loaded");
    run.preload([2160,2190,2220]);
    assert.equal(asked.at(-1),"s1-72.gz");
  }finally{globalThis.fetch=original;}
});
