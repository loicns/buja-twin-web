/** Areas the search can open besides the sampled sites. They have no depth reading of their own.
 * Gatumba, Vugizo and Gasho are the only places OpenStreetMap names on the plain west of the city.
 * `e` and `n` (EPSG:32735) are the middle of the built-up part, or the mapped point where no footprint is known (Gasho). */
export interface Area {id:string; name:string; fr:string; en:string; e:number; n:number; widthM:number; heightM:number}

export const AREAS:Area[]=[
  {id:"area-gatumba",name:"Gatumba",fr:"Gatumba",en:"Gatumba",e:751300,n:9631300,widthM:4800,heightM:2800},
  // A quarter of Bujumbura is also called Vugizo.
  {id:"area-vugizo",name:"Vugizo",fr:"Vugizo (plaine de Gatumba)",en:"Vugizo (Gatumba plain)",e:749500,n:9637700,widthM:1400,heightM:1700},
  {id:"area-gasho",name:"Gasho",fr:"Gasho (plaine de Gatumba)",en:"Gasho (Gatumba plain)",e:748838,n:9638907,widthM:1400,heightM:1400},
];

/** Camera distance that shows the whole area, seen from the south at `tilt` radians from the vertical. */
export function areaDistance(a:Pick<Area,"widthM"|"heightM">,aspect:number,fovDegrees:number,tilt:number):number{
  const half=Math.tan(fovDegrees*Math.PI/360), across=a.widthM/2, along=a.heightM/2;
  // The near edge is closer to the camera than the target, so it needs the extra distance.
  return 1.1*(along*Math.sin(tilt)+Math.max(across/(half*aspect),along*Math.cos(tilt)/half));
}
