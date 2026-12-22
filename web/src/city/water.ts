/** East/north metres per second in the release become X/south in the viewer.
 *  The visibility cutoffs apply to drawing only. Numerical samples are immutable. */
export const SURFACE_MIN = 0.02;
export const CURRENT_MIN = 0.03;
export const DATUM = 770;

export function packWater(output:Float32Array, bed:Float32Array, depth:Float32Array,
                          u?:Float32Array, v?:Float32Array, difference=false) {
  if(output.length!==depth.length*4 || bed.length!==depth.length ||
     (u && u.length!==depth.length) || (v && v.length!==depth.length)) throw Error("Water grid mismatch");
  for(let i=0,j=0;i<depth.length;i++,j+=4){
    const d=depth[i];
    output[j]=Number.isFinite(d)?d:0;
    output[j+1]=output[j+2]=output[j+3]=0;
    if(difference || !(d>=SURFACE_MIN) || !Number.isFinite(d) || !Number.isFinite(bed[i])) continue;
    // Both producers report depth above the lowest covered 10 m land sample.
    output[j+1]=bed[i]-DATUM+d;
    if(!u || !v)continue;
    const e=u[i], n=v[i];
    if(!Number.isFinite(e)||!Number.isFinite(n)||e*e+n*n<CURRENT_MIN*CURRENT_MIN)continue;
    output[j+2]=e;
    output[j+3]=-n;
  }
}
