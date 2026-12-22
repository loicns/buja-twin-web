import type {Frame,Settings} from "../simulation/engine";
import {CELLS,reading,site,type Catalog,type Probe,flowAt} from "./records";

interface Entry {
  values: (number|null)[];
  checkpoint?: Promise<Blob|undefined>;
  fields: Omit<Frame,"depth"|"u"|"v"|"resolution">;
}
type Point = {minute:number;depth:number|null;u?:number;v?:number};
async function compress(frame:Frame):Promise<Blob>{
  const parts=[frame.depth,frame.u,frame.v].filter(v=>v!==undefined).map(v=>v as Float32Array<ArrayBuffer>);
  return new Response(new Blob(parts).stream().pipeThrough(new CompressionStream("gzip"))).blob();
}

/** Only half-hour frames go to the history. A lost history is never used as a solver checkpoint. */
export class Experiment {
  readonly id="local-"+Date.now().toString(36);
  readonly records=new Map<number,Entry>();
  last?:Frame;
  resolution?:Uint8Array;
  tracked:Point[]=[];
  incomplete=false;
  private bytes=0;
  constructor(public settings:Settings,readonly meta:Catalog){}
  add(frame:Frame,probe?:Probe) {
    this.last=frame;
    if(frame.settings)this.settings=frame.settings;
    if(frame.resolution)this.resolution=frame.resolution;
    const {depth,u,v,resolution,...fields}=frame;
    const entry:Entry={fields,values:this.meta.places.map(p=>reading(depth,site(p)).depth)};
    const existing=this.records.get(frame.minute);
    if(existing?.checkpoint)entry.checkpoint=existing.checkpoint;
    else if(frame.minute%30===0 && this.bytes<150_000_000 && typeof CompressionStream!=="undefined"){
      entry.checkpoint=compress(frame).then(blob=>{this.bytes+=blob.size;return blob;}).catch(()=>{this.incomplete=true;return undefined;});
    }else if(frame.minute%30===0)this.incomplete=true;
    this.records.set(frame.minute,entry);
    if(probe&&!probe.place){
      const {depth:d,index}=reading(depth,probe);
      const flow=flowAt(frame,index);
      if(this.tracked.at(-1)?.minute===frame.minute)this.tracked.pop();
      this.tracked.push({minute:frame.minute,depth:d,u:flow?.u,v:flow?.v});
    }
  }
  at(probe:Probe):Point[]{
    const index=probe.place?this.meta.places.indexOf(probe.place):-1;
    return index<0?this.tracked:Array.from(this.records,([minute,entry])=>({minute,depth:entry.values[index]}));
  }
  async frame(minute:number):Promise<Frame|undefined>{
    if(this.last?.minute===minute)return this.last;
    const entry=this.records.get(minute);
    const bytes=await entry?.checkpoint;
    if(!bytes||!entry)return;
    const buffer=await new Response(bytes.stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    const data=new Float32Array(buffer);
    if(data.length!==CELLS&&data.length!==3*CELLS)throw Error("Incomplete local frame");
    return {...entry.fields,depth:data.subarray(0,CELLS),
      u:data.length>CELLS?data.subarray(CELLS,CELLS*2):undefined,
      v:data.length>CELLS?data.subarray(CELLS*2):undefined};
  }
}

