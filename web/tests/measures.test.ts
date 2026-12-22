import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {parseLab, type Storm} from "../src/lab-model.ts";
import {measureResult, MEASURES, oldMeasureLink} from "../src/city/measureModel.ts";

const file=process.env.LAB_JSON;
const skip=file?false:"set LAB_JSON to the release's lab.json";

test("extended drains, 100-year storm, whole northern plain: published counts",{skip},()=>{
  const r=measureResult(parseLab(JSON.parse(readFileSync(file!,"utf8")))!,"x_drains","r100")!;
  const {before,after,leaving,entering,peopleBefore,peopleAfter}=r.rows[0];
  assert.deepEqual([before,after,leaving,entering,peopleBefore,peopleAfter],[3268,3121,174,27,19400,18500]);
  assert.deepEqual(r.rows.map(x=>x.name),[null,"Buterere","Mutakura","Kinama","Carama"]);
  assert.ok(r.rusizi!>r.scenarioRusizi,"the before case uses a higher Rusizi flow than S2");
});
test("every shown measure balances in every area and storm",{skip},()=>{
  const lab=parseLab(JSON.parse(readFileSync(file!,"utf8")))!;
  for(const id of MEASURES)for(const storm of ["r10","r100"] as Storm[]){
    assert.equal(lab.variants[id].assumption,true);
    for(const row of measureResult(lab,id,storm)!.rows){
      assert.equal(row.before-row.leaving+row.entering,row.after,[id,storm,row.area].join());
      assert.ok(row.peopleBefore%10===0&&row.peopleAfter%10===0,"people stay rounded");
    }
  }
});
test("links from the former map open the matching measure or say what is missing",()=>{
  const read=(q:string)=>oldMeasureLink(new URLSearchParams(q));
  assert.deepEqual(read("release=v20261216&lab=z5&xp=x_blocked&rs=r10&cmp=diff"),{choice:{area:"z5",measure:"x_blocked",storm:"r10"},missing:false});
  assert.equal(read("lab=z5&xp=a_norivers&rs=r100")!.missing,true);
  assert.equal(read("rs=r500")!.missing,true);
  assert.equal(read("cmp=diff")!.missing,false);
  assert.equal(read("scenario=s2&minute=240&place=bridge-ntahangwa-rn5"),undefined);
});
