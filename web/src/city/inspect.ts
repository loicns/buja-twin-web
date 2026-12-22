import {h,$} from "../dom";
import {button,num,t,scenarioName,forcing} from "./interface";
import {archiveId, SCENARIOS, type ScenarioId, band, flowAt, gridIndex, publishedValue, reading, site, time, type Place, type Probe, type Sample, type Catalog} from "./records";
import type {Experiment} from "./history";
import {depthScale} from "./depthScale";

export type Source="published"|"local"|"original"|"difference";
export interface View {
  mode:Source;
  frame:Sample;
  other?:Sample;
  exp?:Experiment;
  original?:Experiment;
}
export function placeValue(p:Place,v:View) {
  const current=reading(v.frame.depth,site(p)).depth;
  if(v.mode==="published"||(v.mode==="original"&&!v.original))return publishedValue(p,v.frame.minute);
  if(v.mode!=="difference")return current;
  const old=v.other?(v.original?reading(v.other.depth,site(p)).depth:publishedValue(p,v.other.minute)):null;
  return old===null||current===null?null:current-old;
}

export const depthText=(n:number|null,diff=false)=>n===null?"—":(diff&&n>0?"+":"")+num(n)+" m";
const metric=(label:string,value:string)=>h("div",{class:"metric"},h("span",{},label),h("strong",{},value));
export const shortName=(p:Place)=>p.id==="bridge-ntahangwa-rn5"?t("Pont Ntahangwa · RN5","Ntahangwa bridge · RN5"):
  p.category==="airport"?t("Aéroport Melchior Ndadaye","Melchior Ndadaye Airport"):p.name;
export function locationRow(p:Place,v:View,choose:(p:Place)=>void) {
  const value=placeValue(p,v), diff=v.mode==="difference";
  const row=h("button",{class:"site",title:p.name,type:"button"},h("i",{class:diff?"change":band(value)}),
    h("span",{},shortName(p)),h("b",{},depthText(value,diff)));
  row.onclick=()=>choose(p);
  return row;
}
export function overview(meta:Catalog,v:View,pick:(p:Place)=>void,open:()=>void,collapsed:boolean){
  const id=archiveId(meta);
  const peak=v.frame.minute<0;
  const published=v.mode==="published";
  const collapse=button("collapse",t("Réduire ou afficher","Collapse or expand"),collapsed?"right":"minus");
  collapse.onclick=open;
  const top=h("div",{class:"row"},h("span",{class:"eyebrow"},
    published?id.toUpperCase()+"  /  "+t("PRÉCALCULÉ","PRECOMPUTED"):t("SIMULATION LOCALE","LOCAL SIMULATION")),collapse);
  const title=h("h1",{},published?scenarioName(id):
    v.mode==="difference"?t("Écart de profondeur","Depth difference"):v.mode==="original"?t("Référence","Original"):t("Scénario modifié","Custom storm"));
  const rows=meta.places.filter(p=>(placeValue(p,v)??-Infinity)>=.1).sort((a,b)=>(placeValue(b,v)??-Infinity)-(placeValue(a,v)??-Infinity));
  const wet=published?(peak?meta.peak:meta.frames[v.frame.minute/30]).wetKm2:null;
  const summary=h("div",{class:"subtitle"},published?h("div",{class:"forcing"},forcing(id)):null,published?
    num(wet,1)+" km² "+t("à partir de 10 cm","at or above 10 cm"):
    t("Calcul expérimental","Experimental calculation"));
  const bottom=h("div",{class:"rank"},h("div",{class:"eyebrow"},v.mode==="difference"?t("ÉCARTS LES PLUS ÉLEVÉS","LARGEST INCREASES"):
    t("SITES LES PLUS EXPOSÉS","MOST EXPOSED SITES")),...rows.slice(0,3).map(p=>locationRow(p,v,pick)));
  if(!rows.length)bottom.append(h("small",{},t("Aucun site mesuré à ce seuil.","No sampled site reaches this threshold.")));
  $("inspector").className="box overview"+(collapsed?" condensed":"");
  $("inspector").replaceChildren(top,title,summary,bottom);
}
export interface HistoryPoint {minute:number; depth:number|null; u?:number; v?:number}
export function chart(records:HistoryPoint[],minute:number,end:number,seek:(at:number)=>void){
  const chart=h("button",{type:"button",class:"chart","aria-label":t("Historique des profondeurs","Depth history")});
  const max=Math.max(0.1,...records.map(s=>s.depth??0));
  const canvas=h("canvas",{width:650,height:118});
  chart.append(canvas);
  const ctx=canvas.getContext("2d")!;
  const x=(m:number)=>m/end*646+2, y=(n:number)=>116-107*n/max;
  ctx.strokeStyle="#39516c";ctx.lineWidth=1;
  for(const level of [0,0.1,0.5,1.5]){
    ctx.beginPath();ctx.moveTo(0,y(level));ctx.lineTo(650,y(level));ctx.stroke();
  }
  ctx.lineWidth=4;ctx.strokeStyle="#76d6ef";ctx.beginPath();
  let last=-1;
  for(const s of records) {
    if(s.depth===null){last=-1;continue;}
    if(last<0||s.minute-last>30)ctx.moveTo(x(s.minute),y(s.depth));
    else ctx.lineTo(x(s.minute),y(s.depth));
    last=s.minute;
  }
  ctx.stroke();
  if(minute>=0){ctx.fillStyle="#fff";ctx.fillRect(x(minute)-1,0,2,118);}
  chart.onclick=e=>{
    const rect=chart.getBoundingClientRect();
    const m=e.detail===0?0:end*(e.clientX-rect.left)/rect.width;
    seek(records.reduce((a,b)=>Math.abs(b.minute-m)<Math.abs(a.minute-m)?b:a).minute);
  };
  return chart;
}
function detailPanel(probe: Probe) {
  const numbers = h("div"), notes = h("div"), scale = depthScale();
  const sample = h("div",{class:"depth"});
  const body = h("div", {class:"readings"}, numbers,
    h("div",{class:"depth-heading"},sample,scale.replay),scale.element,notes);
  return {probe, body, numbers, notes, sample, scale};
}

const detailPanels = new WeakMap<HTMLElement, ReturnType<typeof detailPanel>>();

export function details(p:Probe,v:View,id:ScenarioId,ground:Float32Array,history:HistoryPoint[],clear:()=>void,
                        seek:(at:number)=>void,loadSeries?:()=>void) {
  const {index,depth}=reading(v.frame.depth,p);
  const value=p.place&&v.mode!=="difference"?placeValue(p.place,v):depth;
  const other=v.other?(p.place&&!v.original?publishedValue(p.place,v.other.minute):reading(v.other.depth,p).depth):null;
  const local=v.mode==="original"?v.original:v.exp;
  const live=v.mode!=="published"&&local;
  const flow=flowAt(v.frame,index);
  const elevation=ground[index];
  const back=button("close-inspect",t("Fermer","Close"),"close");
  back.onclick=clear;
  const label=p.place?.geometryType==="approach"?t("ABORDS DU PONT","BRIDGE APPROACHES"):
    p.place?t("SITE","SITE"):p.building?t("EMPRISE DU BÂTIMENT","BUILDING FOOTPRINT"):t("POINT AU SOL","GROUND POINT");
  const title=p.place?shortName(p.place):p.building?t("Bâtiment ","Building ")+p.building:
    Math.round(p.east)+" E · "+Math.round(p.north)+" N";
  const inspector=$("inspector");
  const previous=detailPanels.get(inspector);
  const panel=previous?.probe===p&&previous.body.parentElement===inspector?previous:detailPanel(p);
  const peakFrame=v.frame.minute<0;
  panel.numbers.replaceChildren(
    h("div",{class:"row"},h("span",{class:"eyebrow"},label),back),h("h1",{},title));
  const source=!live&&v.mode!=="difference"?id.toUpperCase():t("Local","Local");
  const end=live?2160:SCENARIOS[id].end;
  panel.sample.replaceChildren(
    h("span",{},(peakFrame?t("Pic","Peak"):t("Eau ici","Water here"))+" · "+source),
    h("strong",{},depthText(value)),
    peakFrame?"":h("small",{},time(v.frame.minute)));
  if(v.mode==="difference")panel.numbers.append(h("p",{},t("Original","Original")+" "+depthText(other)+" · Δ "+depthText(
    other===null||value===null?null:value-other,true)));
  // Keep the same diagram mounted so scrubbing retargets the current waterline.
  panel.scale.update(v.mode==="difference"?null:value,peakFrame);
  const cell=live?local.resolution?.[index]??20:20;
  const extra=h("details",{class:"probe-extra"},
    h("summary",{},t("Données et historique","Readings and history")));
  extra.open=inspector.querySelector<HTMLDetailsElement>(".probe-extra")?.open
    ?? !matchMedia("(max-width:780px)").matches;
  extra.append(h("div",{class:"metrics"},
    metric(t("Altitude du sol","Ground level"),Number.isFinite(elevation)?num(elevation)+" m":"—"),
    metric(t("Maille","Grid cell"),cell+" m"),
    metric(t("Vitesse","Flow speed"),flow?num(flow.speed)+" m/s":"—"),
    metric(t("Direction","Bearing"),flow?.bearing!=null?flow.bearing+"°":"—")));
  extra.append(h("small",{},t("EGM2008 · sol minimal de la maille","EGM2008 · minimum cell ground")+
    (flow?"":v.frame.minute<0?t(" · pic sans direction"," · no direction for peak"):
      t(" · courant indisponible"," · flow unavailable"))));
  const missing=!Number.isFinite(elevation)||value===null?
    h("p",{},t("Données manquantes à cet endroit.","No data at this location.")):null;
  if(history.length>1) {
    const valid=history.filter(s=>s.depth!==null);
    if(valid.length){
      const first=valid.find(s=>s.depth!>=0.1);
      const peak=valid.reduce((a,b)=>b.depth!>a.depth!?b:a);
      extra.append(chart(history,v.frame.minute,end,seek),
        h("div",{class:"row axis"},h("small",{},"0 h"),h("small",{},end/60+" h")),
        h("div",{class:"metrics"},metric(t("Premier relevé ≥ 10 cm","First sample ≥ 10 cm"),first?time(first.minute):"—"),
          metric(t("Max. échantillonné","Sample peak"),depthText(peak.depth)+" · "+time(peak.minute))));
    }
  }else if(loadSeries){
    const load=button("series",t("Charger l’historique","Load time series"),"chart",true);load.onclick=loadSeries;
    extra.append(load);
  }
  const coverage=p.place?.coverage==="partial"?h("small",{},t("Couverture partielle","Partial coverage")):null;
  panel.notes.replaceChildren(...[missing,coverage,extra].filter(node=>node!==null));
  if(panel!==previous){
    detailPanels.set(inspector,panel);
    inspector.className="box detail";inspector.replaceChildren(panel.body);
  }
}

export function searchMatches(meta:Catalog,query:string,v:View) {
  const clean=(s:string)=>s.normalize("NFD").replace(/\p{Diacritic}/gu,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
  const q=clean(query);
  const cats:Record<string,RegExp>={
    clinic:/\b(hospitals?|hopitaux|hopital|sante|cliniques?|clinics?)\b/,
    school:/\b(schools?|ecoles?)\b/,bridge:/\b(bridges?|ponts?)\b/,airport:/\b(airport|aeroport)\b/,
    market:/\b(marche|markets?)\b/,port:/\b(port|harbou?r)\b/,water:/\b(waterworks|eau potable)\b/
  };
  const category=Object.entries(cats).find(([,r])=>r.test(q))?.[0];
  const threshold=/(\d+(?:[.,]\d+)?)\s*(cm|m)\b/i.exec(query);
  const limit=threshold?Number(threshold[1].replace(",","."))/(threshold[2].toLowerCase()==="cm"?100:1):
    /\b(exposed|exposes|exposees|risk|risque|flooded|inondes|inondees)\b/.test(q)?0.1:-Infinity;
  const names=meta.places.filter(p=>clean(p.name+" "+p.id).includes(q));
  return (q&&names.length?names:meta.places.filter(p=>category?p.category===category:
    !q || limit!==-Infinity || q.split(" ").some(s=>s.length>=4&&clean(p.name).split(" ").includes(s))))
    .filter(p=>(placeValue(p,v)??-Infinity)>=limit)
    .sort((a,b)=>(placeValue(b,v)??-Infinity)-(placeValue(a,v)??-Infinity));
}
export function validProbe(p:Probe){return gridIndex(p.east,p.north)!==-1 && p.index>=0 && p.index<1400000;}

