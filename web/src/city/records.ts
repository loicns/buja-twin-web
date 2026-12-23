/** Numerical samples remain distinct from display surfaces, missing points and event peaks. */
import { gunzipSync } from "fflate";

export const WIDTH = 1400, CELLS = WIDTH * 1000;
export interface Place {
  id: string; name: string; category: string; geometryType: string; coverage: string; e: number; n: number;
  depthM: (number | null)[]; peakM: number | null; cells: number[]; offsetsM: number[];
  broad?: Broad;
}
/** A large site: depth reached on at least a tenth of its cells, and the share of cells at 0.5 m or more. */
export interface Broad {peakM:number; peakShare50:number; depthM:number[]; share50:number[]}
interface Area {wetKm2:number; exposedKm2:number}
export interface Catalog {
  version:string; runId:string; width:number; height:number; stepMinutes:number; velocity:boolean;
  grid:{epsg:number;datum:string;bounds:number[];northFirst:boolean;cellM:number};
  warmupMinutes:number; peakIncludesWarmup:boolean;
  places: Place[]; rainMmh:number[]; peak: Area; frames: (Area & {minutes:number;flowCells?:number})[];
  velocitySource?: {method:string;maxStageDifferenceM:number;mapSha256:string}|null;
  files: Record<string, {bytes:number;sha256:string}>; credit:string;
}
export interface Sample {minute:number; depth:Float32Array; u?:Float32Array; v?:Float32Array}
export interface Probe {east:number;north:number;index:number;cells?:number[];building?:number;place?:Place}
export const time = (minute:number) => [Math.floor(minute/60), minute%60].map(x=>String(x).padStart(2,"0")).join(":");
export const valid = (n:number) => Number.isFinite(n) ? n : null;
export const band = (n:number|null) => n===null || !Number.isFinite(n) ? "missing" : n>=1.5 ? "red" : n>=0.5 ? "orange" : n>=0.1 ? "yellow" : "low";
export const gridIndex = (east:number,north:number) => {
  const x=Math.floor((east-744000)/20), y=Math.floor((9640000-north)/20);
  return x<0 || x>=WIDTH || y<0 || y>=1000 ? -1 : y*WIDTH+x;
};

/** Release contracts. Durations exclude the 12-hour hydraulic warm-up. */
export const SCENARIOS = {
  s1:{run:"ow_2024_normal_r10",rain:64.6,hours:6,lake:772.50,river:294.1,end:2160},
  s2:{run:"ow_2024_normal_r100",rain:100.4,hours:6,lake:772.50,river:294.1,end:2160},
  s3:{run:"ow_s3_benchmark",rain:162.5,hours:8,lake:772.95,river:294.1,end:960},
} as const;
export type ScenarioId=keyof typeof SCENARIOS;
export const SCENARIO_IDS=Object.keys(SCENARIOS) as ScenarioId[];
export function scenarioId(value:string|null):ScenarioId|undefined {
  return SCENARIO_IDS.find(id=>id===value);
}
export function archiveId(meta:Catalog):ScenarioId {
  const id=SCENARIO_IDS.find(id=>SCENARIOS[id].run===meta.runId);
  if(!id)throw Error("Unrecognized SFINCS run");
  return id;
}
export function catalog(raw:Catalog,expected?:ScenarioId):Catalog {
  const id=archiveId(raw), spec=SCENARIOS[id];
  const count=spec.end/30+1;
  const area=(a:Area)=>Number.isFinite(a.wetKm2)&&Number.isFinite(a.exposedKm2)&&
    a.wetKm2>=a.exposedKm2&&a.exposedKm2>=0&&a.wetKm2<=560;
  const file=(suffix:string)=>{
    const info=raw.files[id+"-"+suffix+".gz"];
    return info && Number.isInteger(info.bytes) && info.bytes>0 && info.bytes<=10_000_000 && /^[a-f0-9]{64}$/.test(info.sha256);
  };
  if ((expected!==undefined&&id!==expected) || !raw.version || raw.width!==1400 || raw.height!==1000 ||
    raw.grid?.epsg!==32735 || raw.grid.datum!=="EGM2008" || raw.grid.northFirst!==true ||
    raw.grid.cellM!==20 || raw.grid.bounds.join()!=="744000,9620000,772000,9640000" ||
    raw.warmupMinutes!==720 || raw.peakIncludesWarmup!==true ||
    raw.stepMinutes!==30 || raw.frames.length!==count || !area(raw.peak) ||
    typeof raw.velocity!=="boolean" || (raw.velocity&&(id!=="s2"||
      raw.velocitySource?.method!=="signed SFINCS replay"||raw.velocitySource.maxStageDifferenceM!==.001||
      !/^[a-f0-9]{64}$/.test(raw.velocitySource.mapSha256))) ||
    !file("ground") || !file("peak") || raw.frames.some((f,i)=>f.minutes!==i*30 || !area(f) ||
      !file(String(i)) || (raw.velocity&&(!file("u-"+i)||!file("v-"+i)))) ||
    raw.rainMmh.length!==spec.end/5 || !raw.rainMmh.every((x,i)=>Number.isFinite(x)&&x>=0&&(i<spec.hours*12||x===0)) ||
    Math.abs(raw.rainMmh.reduce((sum,rate)=>sum+rate/12,0)-spec.rain)>.001 ||
    !raw.places.length || new Set(raw.places.map(p=>p.id)).size!==raw.places.length ||
    !raw.places.every(p=>typeof p.name==="string" && typeof p.id==="string" && p.depthM.length===count &&
      p.cells.length===p.offsetsM.length && p.cells.every(i=>Number.isInteger(i) && i>=0 && i<CELLS) &&
      p.offsetsM.every(Number.isFinite) && gridIndex(p.e,p.n)>=0 &&
      [p.peakM,...p.depthM].every(x=>x===null || (Number.isFinite(x) && x>=0)))) throw Error("Invalid "+id+" package");
  return raw;
}

/** Add the large-site summary (sites.json) to a scenario's places. A file from another release or run is refused. */
export function withSites(meta:Catalog,raw:unknown):Catalog {
  const file=raw as {version?:string;scenarios?:Record<string,{runId?:string;places?:Record<string,Broad>}>}|null;
  const entry=file?.scenarios?.[archiveId(meta)];
  if(file?.version!==meta.version||entry?.runId!==meta.runId||!entry.places)throw Error("Mismatched site summary");
  const depth=(x:unknown)=>typeof x==="number"&&Number.isFinite(x)&&x>=0;
  const share=(x:unknown)=>depth(x)&&(x as number)<=1;
  const count=meta.frames.length;
  for(const [id,b] of Object.entries(entry.places)){
    if(!meta.places.some(p=>p.id===id)||!depth(b.peakM)||!share(b.peakShare50)||b.depthM?.length!==count||
      b.share50?.length!==count||!b.depthM.every(depth)||!b.share50.every(share))throw Error("Invalid site summary");
  }
  return {...meta,places:meta.places.map(p=>entry.places![p.id]?{...p,broad:entry.places![p.id]}:p)};
}

/** Do not pair a scene with a different terrain release or compare unlike site supports. */
export function checkCompatibility(reference:Catalog,next:Catalog){
  const ground=(c:Catalog)=>c.files[archiveId(c)+"-ground.gz"].sha256;
  if(reference.version!==next.version||ground(reference)!==ground(next)||reference.places.length!==next.places.length ||
    reference.places.some(p=>{
      const q=next.places.find(other=>other.id===p.id);
      return !q||q.e!==p.e||q.n!==p.n||q.cells.length!==p.cells.length||
        q.cells.some((c,i)=>c!==p.cells[i]||q.offsetsM[i]!==p.offsetsM[i]);
    })) throw Error("Incompatible release or site data");
}

/** Event peak has its own grid. A shorter archive has no readings beyond its end. */
export function pairedMinute(minute:number,id:ScenarioId):number|null{
  if(minute===-1)return -1;
  return minute>=0&&minute<=SCENARIOS[id].end&&minute%30===0?minute:null;
}

/** Modelled depth for a building or place is supported by covered cells only. */
export function reading(a:Float32Array,p:Probe):{depth:number|null;index:number} {
  const cells=p.place?.cells??p.cells;
  let index=p.index, depth=-Infinity;
  if(!cells?.length) return {depth:p.place?null:valid(a[index]),index};
  for(let k=0;k<cells.length;k++) {
    const i=cells[k], d=Math.max(0,a[i]-(p.place?.offsetsM[k]??0));
    if(d>depth){depth=d;index=i;}
  }
  return {depth:valid(depth), index};
}
export const site = (p:Place): Probe => ({place:p,east:p.e,north:p.n,index:gridIndex(p.e,p.n)});
/** Deepest sample of a place. Right for a bridge approach, misleading for a port or an airport. */
export const deepestValue = (p:Place,minute:number) => minute<0?p.peakM:p.depthM[minute/30]??null;
/** The depth shown for a place: a tenth of the area for a large site, the deepest sample otherwise. */
export const publishedSeries = (p:Place):(number|null)[] => p.broad?.depthM??p.depthM;
export const publishedValue = (p:Place,minute:number) => !p.broad?deepestValue(p,minute):
  minute<0?p.broad.peakM:p.broad.depthM[minute/30]??null;
export const shareOver50 = (p:Place,minute:number) => !p.broad?null:minute<0?p.broad.peakShare50:p.broad.share50[minute/30]??null;

/** The same measure read from a grid, for local runs. Mirrors site_depth() in pipelines/site_depths.py. */
export function siteReading(a:Float32Array,p:Place):number|null {
  if(!p.broad)return reading(a,site(p)).depth;
  const depths=p.cells.map((i,k)=>Math.max(0,a[i]-p.offsetsM[k]));
  if(!depths.every(Number.isFinite))return null;
  return depths.sort((x,y)=>y-x)[Math.ceil(+(depths.length/10).toFixed(6))-1];
}

export function delta(after:Float32Array,before:Float32Array) {
  if(after.length!==before.length) throw new Error("Grid mismatch");
  const out=new Float32Array(after.length);
  for(let i=0;i<out.length;i++)out[i]=after[i]-before[i];
  return out;
}
export function unpack(data:Uint8Array, field:"depth"|"ground"|"flow", size=CELLS) {
  const expected=size*(field==="ground"?4:2);
  if(data.length<18 || new DataView(data.buffer,data.byteOffset).getUint32(data.length-4,true)!==expected) throw Error("Incorrect grid size");
  const raw=gunzipSync(data,{out:new Uint8Array(expected)});
  if(raw.length!==expected)throw Error("Incomplete data");
  const samples = field==="ground"? new Int32Array(raw.buffer,raw.byteOffset,size) :
    field==="depth" ? new Uint16Array(raw.buffer,raw.byteOffset,size) : new Int16Array(raw.buffer,raw.byteOffset,size);
  const missing=field==="ground"?-2147483648:field==="depth"?65535:-32768;
  const out=new Float32Array(size);
  for(let i=0;i<size;i++)out[i]=samples[i]===missing?NaN:samples[i]/1000;
  return out;
}

/** Frames kept decoded: the one on screen, the one before it and those loading ahead. An S2 frame takes 17 MB. */
export const AHEAD=4;
export class Published {
  private recent=new Map<number,Promise<Sample>>();
  readonly base:string;
  readonly meta:Catalog;
  readonly id:ScenarioId;
  constructor(base:string,meta:Catalog){this.base=base;this.meta=meta;this.id=archiveId(meta);}
  async grid(file:string,field:"depth"|"ground"|"flow", signal?:AbortSignal) {
    const info=this.meta.files[file];
    if(!info || info.bytes<=0 || info.bytes>10_000_000) throw Error("Unknown grid");
    const res=await fetch(this.base+"/"+file,{signal});
    if(!res.ok)throw Error("Missing "+file);
    const bytes=await res.arrayBuffer();
    if(bytes.byteLength!==info.bytes)throw Error("Truncated "+file);
    if(globalThis.crypto?.subtle){
      const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
      if (Array.from(hash,b=>b.toString(16).padStart(2,"0")).join("")!==info.sha256) throw Error("Stale "+file);
    }
    return unpack(new Uint8Array(bytes),field);
  }
  frame(minute:number):Promise<Sample>{
    if(pairedMinute(minute,this.id)===null)throw Error("Unavailable instant");
    const hit=this.recent.get(minute);
    if(hit){this.recent.delete(minute);this.recent.set(minute,hit);return hit;}
    const key=minute<0?"peak":String(minute/30);
    const load=async():Promise<Sample>=>{
      const depth=await this.grid(this.id+"-"+key+".gz","depth");
      if(minute<0||!this.meta.velocity)return {minute,depth};
      const [u,v]=await Promise.all(["u","v"].map(c=>this.grid(this.id+"-"+c+"-"+key+".gz","flow")));
      return {minute,depth,u,v};
    };
    const pending:Promise<Sample>=load().catch(e=>{if(this.recent.get(minute)===pending)this.recent.delete(minute);throw e;});
    if(this.recent.size>=AHEAD+2)this.recent.delete(this.recent.keys().next().value!);
    this.recent.set(minute,pending);
    return pending;
  }
  /** Start loading frames that will be shown soon. A failure is silent here: showing the frame tries again. */
  preload(minutes:number[],ahead=AHEAD){
    for(const minute of minutes.slice(0,ahead))
      if(pairedMinute(minute,this.id)!==null)this.frame(minute).catch(()=>{});
  }
}

export function flowAt(frame:Sample,index:number) {
  const u=frame.u?.[index],v=frame.v?.[index];
  if(u===undefined||v===undefined||!Number.isFinite(u)||!Number.isFinite(v)||!(frame.depth[index]>0))return null;
  const speed=Math.hypot(u,v);
  return {u,v,speed,bearing:speed<0.01?null:Math.round((Math.atan2(u,v)*180/Math.PI+360)%360)%360};
}
export function sampleHistory(values:(number|null)[],step:number) {
  let peak:number|null=null, arrival:number|null=null, peakTime:number|null=null;
  values.forEach((d,i)=>{
    if(d===null)return;
    if(peak===null||d>peak){peak=d;peakTime=i*step;}
    if(arrival===null&&d>=0.1)arrival=i*step;
  });
  return {peak,peakTime,arrival};
}

