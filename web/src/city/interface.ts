import { $, h, svgEl } from "../dom";
import { SCENARIOS, SCENARIO_IDS, type ScenarioId } from "./records";

const paths={
  logo:"M3 5h18v15H3z M6 14q2-2 4 0t4 0t4 0 M6 10q2-2 4 0t4 0t4 0",
  search:"M16 16l5 5 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0",
  info:"M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 11v5m0-9v.5",
  play:"M6 4l13 8-13 8z", pause:"M8 5v14 M16 5v14",
  close:"M5 5l14 14 M19 5L5 19", plus:"M5 12h14M12 5v14", minus:"M5 12h14",
  layers:"M2 7l10-5 10 5-10 5z M2 12l10 5 10-5M2 17l10 5 10-5",
  target:"M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6 M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  settings:"M3 6h4m4 0h10M3 12h10m4 0h4M3 18h3m4 0h11 M7 4h4v4H7z M13 10h4v4h-4z M6 16h4v4H6z",
  flow:"M2 7q3-3 6 0t6 0t7 0M2 12q3-3 6 0t6 0t7 0M2 17q3-3 6 0t6 0t7 0",
  tour:"M3 5h18v14H3z M10 9l5 3-5 3z",
  places:"M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0 M15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
  rain:"M5 13a4 4 0 0 1 1-8 6 6 0 0 1 11 2 3 3 0 1 1 1 6zM8 16l-2 4m7-4-2 4m7-4-2 4",
  download:"M12 3v12m-5-5 5 5 5-5 M4 15v5h16v-5",right:"M9 5l7 7-7 7",back:"M15 5l-7 7 7 7",
  peak:"M2 18l7-8 3 4 5-10 5 14z",reset:"M4 11a8 8 0 1 1 2 7 M4 5v6h6",
  share:"M13 4h7v7m0-7L9 15 M10 5H4v15h15v-6",
  photo:"M3 5h18v14H3z M3 16l6-6 5 5 3-3 4 4 M16 8h1",
  plan:"M3 20h18M4 20V9l6-3v14m0-9 5-2v11m0-14 5-3v17M7 12v1m0 3v1m10-8h1m-1 4h1",
  chart:"M3 4v16h18M7 16v-4m5 4V7m5 9v-6",
  book:"M12 6c-2-2-5-2-9-1v13c4-1 7-1 9 1 2-2 5-2 9-1V5c-4-1-7-1-9 1zm0 0v13"
};
export const icon=(id:keyof typeof paths)=>svgEl(`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[id]}"/></svg>`);
export function button(id:string,title:string,key?:keyof typeof paths,visible=false){
  const el=h("button",{type:"button",id,title,"aria-label":title},key?icon(key):null,(!key||visible)?h("span",{},title):null);
  return el;
}
let en=false;
try{en=localStorage.getItem("lang")==="en";}catch{/* Private browsing. */}
const urlLang=new URLSearchParams(location.search).get("lang");
if(urlLang==="en"||urlLang==="fr")en=urlLang==="en";
export const lang=en?"en":"fr";
export const t=(fr:string,eng:string)=>en?eng:fr;
export const num=(n:number|null|undefined,digits=2)=>n==null||!Number.isFinite(n)?"—":n.toLocaleString(lang,{minimumFractionDigits:digits,maximumFractionDigits:digits});
export const desktop=!(navigator.maxTouchPoints>0 && (/iPhone|Android|iPad|Mobile/.test(navigator.userAgent)||matchMedia("(pointer:coarse)").matches || /Mac/.test(navigator.platform))) && innerWidth>=860;

/** Local builds only (VITE_SIMULATOR=1). The public build leaves the solver out. */
declare const __SIMULATOR__:boolean;
export const simulator=__SIMULATOR__&&desktop;
/** The design studio is a separate local page (VITE_STUDIO=1). */
declare const __STUDIO__:boolean;

export function scenarioName(id:ScenarioId){
  return id==="s1"?t("Pluie décennale","10-year rain"):
    id==="s2"?t("Pluie centennale","100-year rain"):t("Lac haut, pluie longue","High lake, long rain");
}
export function forcing(id:ScenarioId){
  const spec=SCENARIOS[id];
  return num(spec.rain,1)+" mm / "+spec.hours+" h · "+t("Lac ","Lake ")+num(spec.lake)+" m";
}
export function shell(base:string){
  document.documentElement.lang=lang;
  const find=t("Trouver un lieu","Find a place");
  const query=h("input",{id:"query",type:"search",placeholder:find,"aria-label":find,maxlength:120,autocomplete:"off"});
  const menu=h("div",{id:"results",class:"box",hidden:true});
  const search=h("div",{id:"search"},button("find",find,"search"),query,h("kbd",{},"/"),menu);
  const title=h("div",{id:"brand"},icon("logo"),h("b",{},"Buja Flood Twin"));
  const nav=h("header",{},title,search,h("div",{id:"actions"},
    button("tour",t("Guide","Guide"),"tour",true),
    button("planning",t("Planification","Planning"),"plan",true),
    __STUDIO__&&desktop?button("studio",t("Atelier","Studio"),"settings",true):null,
    button("photo",t("Vue Blender","Blender view"),"photo"),
    button("share",t("Copier le lien","Copy link"),"share"),
    button("docs",t("Documentation","Documentation"),"book"),
    button("language",en?"FR":"EN")));
  const stage=h("div",{id:"stage",tabindex:0,"aria-label":t("Maquette 3D de Bujumbura","Bujumbura 3D model")});
  const view=h("section",{id:"view"},stage,
    h("aside",{id:"inspector",class:"box",hidden:true}),
    h("nav",{id:"tools",class:"box","aria-label":t("Caméra et calques","Camera and layers")},
      button("home",t("Vue d’ensemble","City overview"),"target"),
      button("plus",t("Zoom avant","Zoom in"),"plus"),button("minus",t("Zoom arrière","Zoom out"),"minus"),
      button("texture",t("Textures et eau 3D","Textures and 3D water"),"layers"),button("flow",t("Direction du courant","Flow direction"),"flow")),
    h("div",{id:"legend",class:"box"}),h("div",{id:"live",class:"box",hidden:true}),
    h("div",{id:"message",role:"status",hidden:true}),
    h("div",{id:"loading"},h("span",{},t("Chargement de Bujumbura","Loading Bujumbura")),h("progress",{})));
  // Same viewpoint as the opening camera, so the city does not jump when the 3D view is ready.
  stage.style.backgroundImage="url(/city-opening.jpg)";
  const slider=h("input",{id:"timeline",type:"range",min:0,max:2160,step:30,value:0,"aria-label":t("Temps simulé","Storm time")});
  const timeline=h("div",{id:"track"},h("div",{id:"rainbars","aria-hidden":true}),slider,
    h("div",{id:"ticks"},...[0,6,12,18,24,30,36].map(n=>h("span",{},n+" h"))));
  const scenarios=h("div",{id:"scenarios",role:"group","aria-label":t("Scénarios précalculés","Precomputed scenarios")},
    ...SCENARIO_IDS.map(id=>{
      const label=id.toUpperCase()+" · "+scenarioName(id)+" · "+forcing(id);
      return h("button",{id:"select-"+id,type:"button",title:label,"aria-label":label,"aria-pressed":"false"},
        h("b",{},id.toUpperCase()),h("small",{},num(SCENARIOS[id].rain,1)+" mm"));
    }),button("about",t("Comparer et comprendre les scénarios","Compare scenarios and methods"),"info"));
  scenarios.querySelector("#about")!.append(h("span",{},t("Comparer","Compare")));
  const advanced=simulator?button("configure",t("Avancé","Advanced"),"settings",true):null;
  if(advanced){
    const label=t("Avancé · Expérimental","Advanced · Experimental");
    advanced.title=label;
    advanced.setAttribute("aria-label",label);
    advanced.querySelector("span")!.append(h("small",{},t("Expérimental","Experimental")));
  }
  const foot=h("footer",{},scenarios,h("div",{id:"controls"},
    button("play",t("Lecture","Play"),"play"),h("div",{id:"clock"},h("strong",{id:"time"}),h("small",{id:"mode"}))),
    timeline,h("div",{id:"footActions"},
    button("places",t("Lieux","Places"),"places",true),
    button("peak",t("Pic","Peak"),"peak",true),
    desktop?button("export",t("Exporter","Export"),"download"):null,
    advanced));
  const modal=h("dialog",{id:"dialog","aria-labelledby":"dialog-title"});
  $("city").replaceChildren(nav,view,foot,modal);
  $("language").onclick=()=>{
    try{localStorage.setItem("lang",en?"fr":"en");}catch{/* URL carries the preference. */}
    const url=new URL(location.href);url.searchParams.set("lang",en?"fr":"en"); location.assign(url);
  };
  if(__STUDIO__&&desktop)$("studio").onclick=()=>location.assign("/studio.html?lang="+lang);
  $("docs").onclick=()=>{window.open(en?"/docs/en/":"/docs/","_blank","noopener");};
  $("photo").onclick=()=>dialog(t("Référence Blender","Blender reference"),
    h("img",{src:base+"/orbit-reference.jpg",alt:"Bujumbura · Blender",class:"photo"}),
    h("p",{},t("Première image du survol Blender historique. Les hauteurs d’eau se lisent dans la maquette interactive.","First frame of the historical Blender orbit. Read scenario depths in the interactive model.")));
  return {query,menu,stage,slider,modal};
}

let noticeTimer=0;
export function notify(message:string){
  const box=$("message");box.textContent=message;box.hidden=false;
  clearTimeout(noticeTimer);noticeTimer=window.setTimeout(()=>box.hidden=true,5200);
}
export function dialog(title:string,...body:Node[]){
  const d=$<HTMLDialogElement>("dialog");
  const close=button("closeDialog",t("Fermer","Close"),"close");
  d.replaceChildren(h("div",{class:"dialog-top"},h("h2",{id:"dialog-title"},title),close),...body);
  close.onclick=()=>d.close();
  if(!d.open)d.showModal();
}
