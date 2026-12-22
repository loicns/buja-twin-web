/** Before/after numbers for the measures already simulated. Read from the release, never typed in. */
import {runById,runOf,scoreOf,STORMS,type Lab,type LabRun,type Storm} from "../lab-model.ts";
import {SCENARIOS,type ScenarioId} from "./records.ts";

export const MEASURES=["x_drains","x_blocked"] as const;
export type Measure=typeof MEASURES[number];
/** The city scenario with the same rain as each lab storm. */
export const SAME_RAIN:Record<Storm,ScenarioId>={r10:"s1",r100:"s2"};
export interface Choice {area?:string; measure?:Measure; storm?:Storm}
export interface MeasureRow {area:string; name:string|null; before:number; after:number; leaving:number; entering:number;
  peopleBefore:number; peopleAfter:number}
export interface MeasureResult {rows:MeasureRow[]; rusizi:number|null; scenario:ScenarioId; scenarioRusizi:number}

export function measureResult(lab:Lab,measure:Measure,storm:Storm):MeasureResult|null{
  const run=runOf(lab,measure,storm), base=runById(lab,run?.vs);
  if(!run||!base)return null;
  const rows=["box",...lab.focus.map(f=>f.key)].map(area=>{
    const after=scoreOf(lab,area,run)!, before=scoreOf(lab,area,base)!;
    return {area,name:lab.focus.find(f=>f.key===area)?.name??null,
      before:before.buildings_ge_0p5m,after:after.buildings_ge_0p5m,
      leaving:after.buildings_out_of_ge_0p5m!,entering:after.buildings_into_ge_0p5m!,
      peopleBefore:before.people_ge_0p5m,peopleAfter:after.people_ge_0p5m};
  });
  const flow=(base as LabRun&{rusizi_m3s?:unknown}).rusizi_m3s, scenario=SAME_RAIN[storm];
  return {rows,rusizi:typeof flow==="number"&&Number.isFinite(flow)?flow:null,scenario,scenarioRusizi:SCENARIOS[scenario].river};
}

/** Links from the former map carry lab, xp, rs or cmp. `missing` means they asked for something not shown here. */
export interface OldLink {choice:Choice; missing:boolean}
export function oldMeasureLink(params:URLSearchParams):OldLink|undefined{
  if(!["lab","xp","rs","cmp"].some(key=>params.has(key)))return undefined;
  const area=params.get("lab"), xp=params.get("xp"), rs=params.get("rs");
  const measure=MEASURES.find(id=>id===xp), storm=STORMS.find(id=>id===rs);
  return {choice:{area:area&&/^(box|z\d{1,4})$/.test(area)?area:undefined,measure,storm},
    missing:(xp!==null&&!measure)||(rs!==null&&!storm)};
}
