import type {Catalog,Place,ScenarioId} from "./records";

/** Camera target in EPSG:32735. Yaw is measured around the Y axis from south. */
export interface Pose {east:number;north:number;distance:number;yaw:number;tilt:number}

export const rn5Pose:Pose={east:761058,north:9627169,distance:380,yaw:-2.33,tilt:1.09};

export function rn5Samples(id:ScenarioId,frames:Catalog["frames"],bridge:Pick<Place,"depthM">|undefined){
  const depths=bridge?.depthM??[];
  const deepest=depths.reduce<number>((best,value,index)=>value!==null&&value>(depths[best]??-1)?index:best,0);
  const wetAt=depths.findIndex(value=>value!==null&&value>=.1);
  const startAt=Math.min(Math.max(0,(wetAt<0?deepest:wetAt)-2),Math.max(0,frames.length-7));
  const preview=frames.slice(startAt,startAt+7).map(frame=>frame.minutes);
  // Use the established wet approaches sample for the severe-storm demonstration.
  const sampleIndex=id==="s2"&&(depths[12]??0)>=.1?12:deepest;
  return {preview,depthMinute:bridge?frames[sampleIndex]?.minutes:undefined};
}
