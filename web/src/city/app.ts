import { $, h } from "../dom";
import { normalizeQuery } from "../place-model";
import { SUPPORT_EMAIL } from "../contact";
import { shell, lang, button, icon, desktop, simulator, t, num, dialog, notify } from "./interface";
import { AHEAD, band, catalog, checkCompatibility, scenarioId, SCENARIOS, SCENARIO_IDS, type ScenarioId, type Catalog, Published, time, delta, site, publishedSeries, publishedValue, reading, siteReading, withSites, flowAt, type Probe, type Place } from "./records";
import { overview, details, placeValue, depthText, areaRow, locationRow, shortName, siteNote, validProbe, type View, type HistoryPoint } from "./inspect";
import { Experiment } from "./history";
import type { Engine, Frame, Settings } from "../simulation/engine";
import type { Report } from "./report";
import type { CityScene } from "./scene";
import { guidedTour, firstVisit } from "./tour";
import { reviewScenarios } from "./scenarioReview";
import { planningPreview } from "./planning";
import { measuresPane } from "./measures";
import { oldMeasureLink, type OldLink } from "./measureModel";
import { AREAS, type Area } from "./areas";
import { searchAreas, searchPlaces, type Intent } from "./search";
import "./style.css";
import "./scenarios.css";

const base=(import.meta.env.VITE_CITY_URL || "/city-data").replace(/\/$/,"");
const {query,menu,stage,slider,modal}=shell(base);
const params=new URLSearchParams(location.search);
const catalogs=new Map<ScenarioId,Promise<Catalog>>();
let siteFile:Promise<unknown>|undefined;
/** Older packages have no large-site summary: their places then keep the deepest sample. */
async function addSites(meta:Catalog):Promise<Catalog>{
  siteFile??=fetch(base+"/sites.json").then(res=>{if(!res.ok)throw Error("No site summary");return res.json();});
  try{return withSites(meta,await siteFile);}catch(e){console.warn("Large sites show their deepest point",e);return meta;}
}
function loadCatalog(id:ScenarioId){
  const hit=catalogs.get(id);
  if(hit)return hit;
  const pending=fetch(base+"/"+id+".json").then(async res=>{
    if(!res.ok)throw Error("Missing "+id+" archive");
    return addSites(catalog(await res.json(),id));
  }).catch(e=>{catalogs.delete(id);throw e;});
  catalogs.set(id,pending);
  return pending;
}
declare const __SIMULATOR__:boolean;
const play=$<HTMLButtonElement>("play"), upper=$("inspector"),live=$("live");
const unavailable=t("Échantillon indisponible","Sample unavailable");
const unsupported=t("Seule Bujumbura est couverte.","Only Bujumbura is covered.");
const unsupportedEmail=h("a",{href:"mailto:"+SUPPORT_EMAIL},SUPPORT_EMAIL);
const notice=t("Scénarios modélisés · Alertes officielles : IGEBU","Modelled scenarios · Official warnings: IGEBU");
function loading(message?:string) {
  $("loading").hidden=!message;
  if(message)$("loading").firstElementChild!.textContent=message;
}
function setLabel(el:HTMLElement,title:string){
  el.title=title;el.setAttribute("aria-label",title);
}
function issue(error:unknown){
  console.error(error);
  notify(t("Données indisponibles. Dernier résultat conservé.","Data unavailable. Last result retained."));
}
function bars(rates:number[]){
  const max=Math.max(1,...rates);
  $("rainbars").replaceChildren(...Array.from({length:Math.ceil(rates.length/3)},(_,i)=>{
    const bar=h("i");
    bar.style.height=100*Math.max(...rates.slice(i*3,i*3+3))/max+"%";return bar;
  }));
}

async function boot(){
  const requested=scenarioId(params.get("scenario"));
  let id:ScenarioId=requested??"s2";
  let meta=await loadCatalog(id);
  let published=new Published(base,meta);
  let switching:ScenarioId|undefined;
  const label=()=>id.toUpperCase();
  const end=()=>SCENARIOS[id].end;
  const initial=():Settings=>{
    const spec=SCENARIOS[id];
    return {rain:spec.rain,duration:spec.hours*60,start:0,lake:spec.lake,river:spec.river,
      blocked:false,wet:false,rates:meta.rainMmh};
  };
  function baselineFrame(minute:number){
    return minute>end()?undefined:published.frame(minute);
  }
  let scene:CityScene|undefined;
  let engine:Engine|undefined, exp:Experiment|undefined, original:Experiment|undefined;
  let probe:Probe|undefined, running=false, playing=false, pending=false, followLive=false;
  let collapsed=matchMedia("(max-width:700px)").matches, texture=true, flows=true;
  let request=0, inspectRequest=0, timer=0;
  let records:HistoryPoint[]=[];
  const hasTime=params.has("minute");
  let initialMinute=hasTime?Number(params.get("minute")):-1;
  const oldLink=oldMeasureLink(params);
  const invalidLink=!oldLink&&((hasTime&&(!/^\d{1,4}$/.test(params.get("minute")!)||initialMinute%30!==0||initialMinute>end()))
    || (params.has("release")&&params.get("release")!==meta.version)
    || (params.has("scenario")&&!requested) || params.has("run"));
  if(invalidLink||oldLink)initialMinute=-1;
  const welcome=!invalidLink&&!oldLink&&!hasTime&&!["place","scenario","release","run"].some(key=>params.has(key));
  if(welcome)initialMinute=180;
  const groundLoad=published.grid(id+"-ground.gz","ground");
  const sceneLoad=Promise.all([import("./scene"),groundLoad]).then(([mod,bed])=>mod.createScene(stage,base,bed,select)).catch(error=>{
    console.error(error);
    stage.classList.add("fallback");
    for(const key of ["home","plus","minus","texture","flow"])$<HTMLButtonElement>(key).disabled=true;
    return undefined;
  });
  const [first,ground,created]=await Promise.all([published.frame(initialMinute),groundLoad,sceneLoad]);
  scene=created;
  let view:View={frame:first,mode:"published"};
  const consoleButton=button("consoleButton",t("Calculs","Calculations"),"chart",true);
  const consoleBox=h("div",{id:"console",class:"box",hidden:true});
  const compare=h("div",{id:"compare",class:"box",hidden:true});
  $("view").append(consoleBox,compare);
  const status=h("button",{role:"button",class:"evidence",type:"button"},h("i"),notice);
  const tour=guidedTour(()=>published,scene,frame=>commit({mode:"published",frame}),transport,p=>{
    if(p){scene?.focus(p.e,p.n);resetProbe(site(p));}
    inspect();
  },issue);
  const progress=h("div",{id:"runProgress",class:"box",hidden:true,role:"status"});
  const progressTitle=h("strong"), progressValue=h("span"), retry=button("retryRun",t("Réessayer","Retry"),"reset",true);
  const meter=h("progress",{max:2160});
  progress.append(progressTitle,progressValue,meter,retry);
  $("view").append(progress);
  let failed=false;
  function updateProgress(){
    progress.hidden=!(pending||running||failed);
    if(progress.hidden)return;
    retry.hidden=!failed;
    meter.hidden=failed;
    const source=view.mode==="published"?label()+" · "+(view.frame.minute<0?t("Pic","Peak"):time(view.frame.minute)):t("dernier résultat","last result");
    progressTitle.textContent=failed?t("Échec du calcul","Run failed"):pending?t("Préparation du calcul","Preparing run"):t("Calcul en cours","Calculating");
    if(pending||failed){
      meter.removeAttribute("value");
      progressValue.textContent=t("Vue · ","Showing ")+source;
    }else{
      const m=exp?.last?.minute??0;
      meter.value=m;
      progressValue.textContent=time(m)+" / 36:00 · "+Math.floor(m/21.6)+"%";
    }
  }
  status.onclick=()=>{
    stop();
    reviewScenarios(meta,view,probe,loadCatalog,choice=>{modal.close();void switchScenario(choice);});
  };
  function planning(first:"sites"|"measures"="sites",link?:OldLink){
    stop();closeSearch();
    planningPreview(meta,view,probe,p=>{modal.close();focus(p);},()=>measuresPane(base,link),first);
  }
  $("planning").onclick=()=>planning();
  $("view").append(status);
  if(!created)status.textContent=t("Référence fixe · 3D indisponible","Static reference · 3D unavailable");
  function isCustom(){return view.mode!=="published";}
  function active(){return view.mode==="original"?original:exp;}
  function currentHistory():HistoryPoint[]{
    if(!probe)return [];
    if(view.mode==="published"||(view.mode==="original"&&!original))return probe.place?
      publishedSeries(probe.place).map((depth,i)=>({minute:i*30,depth})):records;
    return active()?.at(probe)??[];
  }
  function resetProbe(p?:Probe){
    probe=p;inspectRequest++;records=[];
    if(exp)exp.tracked=[];
    if(original)original.tracked=[];
  }
  function select(p:Probe){
    if(!validProbe(p)){notify(unsupported);return;}
    resetProbe(p);
    inspect();
  }
  function focus(p:Place){
    if(p.coverage==="none"){notify(unavailable);return;}
    closeSearch();
    scene?.focus(p.e,p.n);
    select(site(p));
  }
  function showArea(a:Area){
    closeSearch();
    scene?.frame(a);
    resetProbe();
    inspect();
  }
  function inspect(){
    upper.hidden=tour.active;
    if(tour.active)return;
    if(probe)details(probe,view,id,ground,currentHistory(),()=>{resetProbe();inspect();},
      at=>void seek(at),!probe.place?()=>void series():undefined);
    else overview(meta,view,focus,()=>{collapsed=!collapsed;inspect();},collapsed);
  }
  async function series(){
    const p=probe;if(!p)return;
    stop();
    const token=++inspectRequest, values:HistoryPoint[]=[];
    const custom=isCustom()?active():undefined;
    const lastMinute=custom?.last?.minute??end();
    const load=$<HTMLButtonElement>("series");load.disabled=true;
    try{
      for(let m=0;m<=lastMinute;m+=30){
        if(token!==inspectRequest)return;
        load.textContent=time(m)+" / "+time(lastMinute);
        const sample=custom?await custom.frame(m):await published.frame(m);
        if(!sample)continue;
        const {index,depth}=reading(sample.depth,p);
        const flow=flowAt(sample,index);
        values.push({minute:m,depth,u:flow?.u,v:flow?.v});
      }
      if(token!==inspectRequest)return;
      if(custom)custom.tracked=values;else records=values;
      if(values.length<2)notify(unavailable);
    }catch(e){issue(e);}finally{if(token===inspectRequest)inspect();}
  }

  function legend(){
    const diff=view.mode==="difference";
    const range=diff?
      [["decrease",t("Plus sec","Drier")],["increase",t("Plus haut","Deeper")]]:
      [["yellow",num(0.1,1)],["orange",num(0.5,1)],["red",num(1.5,1)]];
    $("legend").replaceChildren(h("b",{},diff?"Δ m":texture&&view.frame.minute>=0?t("Toits","Roofs"):t("Profondeur","Depth")),
      ...range.map(([color,value])=>h("span",{},h("i",{class:color}),diff?value:"≥ "+value+" m")));
  }
  function transport(){
    const active=playing||running||tour.playing;
    updateProgress();
    play.replaceChildren(icon(active?"pause":"play"));
    setLabel(play,active?t("Pause","Pause"):t("Lecture","Play"));
    const busy=pending||!!switching;
    play.disabled=slider.disabled=busy;
    $<HTMLButtonElement>("peak").disabled=busy||isCustom();
    $("scenarios").setAttribute("aria-busy",String(!!switching));
    for(const key of SCENARIO_IDS){
      const btn=$<HTMLButtonElement>("select-"+key);
      btn.disabled=pending;
      btn.classList.toggle("loading",key===switching);
      btn.setAttribute("aria-pressed",String(!isCustom()&&id===key));
    }
    scene?.playing(active || (pending && view.frame.minute>=0 && view.mode!=="difference"));
    $("tour").hidden=!scene||tour.active||busy||isCustom();
    if(tour.active)upper.hidden=true;
    $("peak").setAttribute("aria-pressed",String(view.frame.minute<0));
    $("mode").textContent=tour.active?t("Guide ","Guide ")+label():view.mode==="published"?(view.frame.minute<0?t("Pic de l’événement","Event peak"):label()+" · "+t("Lecture","Playback")):
      running?t("En calcul","Calculating"):exp?.last?.done?t("Terminé","Completed"):t("En pause","Paused");
    $("time").textContent=view.frame.minute<0?label():time(view.frame.minute);
    const limit=isCustom()&&!(view.mode==="original"&&!original)?2160:end();
    if(Number(slider.max)!==limit){
      slider.max=String(limit);
      const step=limit===960?4:6;
      $("ticks").replaceChildren(...Array.from({length:limit/60/step+1},(_,i)=>h("span",{},i*step+" h")));
    }
    slider.step=isCustom()?"5":"30";
    slider.value=String(Math.max(0,view.frame.minute));
    slider.setAttribute("aria-valuetext",view.frame.minute<0?t("Pic","Peak"):time(view.frame.minute));
    slider.style.setProperty("--progress",(Number(slider.value)*100/limit)+"%");
    $("flow").hidden=!view.frame.u||view.mode==="difference"||!texture;
    if(simulator)$<HTMLButtonElement>("configure").disabled=busy;
    if(desktop)$<HTMLButtonElement>("export").disabled=busy;
  }
  function stop(){
    switching=undefined;loading();tour.exit();playing=false;followLive=false;clearTimeout(timer);request++;
    if(running){running=false;engine?.pause();}
    transport();
  }
  function controls(){
    live.hidden=!isCustom();
    compare.hidden=!isCustom();
    consoleBox.hidden=live.hidden||consoleBox.hidden;
    $("share").hidden=isCustom();
    if(!__SIMULATOR__||!isCustom())return;
    const frame=view.frame as Frame;
    const current=active();
    const rain=current?.settings.rates?.[frame.minute/5]??0;
    const cfg=current?.settings??initial();
    const home=button("published",t("Retour à ","Back to ")+label(),"reset",true);
    home.onclick=()=>void switchScenario(id);
    const state=running?t("Calcul local","Local run"):t("Calcul arrêté","Calculation paused");
    live.replaceChildren(h("span",{},icon("rain"),num(rain,1)+" mm/h"),consoleButton,home);
    const rows=[
      [t("Pluie cumulée","Accumulated rain"),num(frame.rainMm,2)+" mm"],
      [t("Pas de calcul","Time step"),num(frame.step,3)+" s"],
      [t("Stockage","Storage"),num(frame.storage,0)+" m³"],
      [t("Apports des rivières","River inputs"),num(frame.inflow,0)+" m³"],
      [t("Flux net du lac","Net lake exchange"),num(frame.lakeFlux,0)+" m³"],
      [t("Infiltration","Infiltration"),num(frame.infiltration,0)+" m³"],
      [t("Résidu du bilan","Balance residual"),num(frame.balance,5)+" m³"],
      [t("Sauvegarde","Checkpoint"),frame.checkpointMinute==null?"—":time(frame.checkpointMinute)]];
    consoleBox.replaceChildren(h("b",{},state+" · "+time(frame.minute)),
      h("small",{},num(cfg.lake)+" m · "+num(cfg.river,1)+" m³/s · "+(cfg.wet?t("Humide","Wet"):t("Moyen","Average"))+" · "+(cfg.blocked?"50%":"0%")),
      ...rows.map(([k,val])=>h("div",{class:"row"},h("span",{},k),h("b",{},val))),
      h("small",{},t("Bilan des volumes · 36 apports et 320 drains. Écarts avec SFINCS. Usage interne.","Volume balance · 36 inflows, 320 drains. Differs from SFINCS. Internal use.")));
    if(frame.warmApprox)consoleBox.append(h("small",{},t("Initialisation approchée","Approximate initial state")));
    if(frame.checkpointUnavailable||current?.incomplete)consoleBox.append(h("small",{},t("Historique partiel","Partial history")));
    const orig=button("base",original?t("Original","Original"):label());
    const mod=button("modified",t("Modifié","Modified"));
    const diff=button("diff",t("Écart","Difference"));
    orig.onclick=()=>void comparison("original");mod.onclick=()=>void comparison("local");diff.onclick=()=>void comparison("difference");
    for(const [el,which] of [[orig,"original"],[mod,"local"],[diff,"difference"]] as const)el.setAttribute("aria-pressed",String(which===view.mode));
    const noReference=!original&&frame.minute>end();
    orig.disabled=diff.disabled=noReference;
    if(noReference)orig.title=diff.title=t("La référence se termine à ","Reference ends at ")+time(end());
    compare.replaceChildren(orig,mod,diff);
    if(view.mode==="difference"&&scene){
      const changes=button("changes",t("Bâtiments","Buildings"));changes.onclick=buildingChanges;compare.append(changes);
    }
  }
  function buildingChanges(){
    if(!scene||!view.other)return;
    const results=scene.buildingChanges(view.other.depth,view.frame.depth,0.50);
    const list=h("div",{class:"choices"});
    for(const b of results.slice(0,50)){
      const row=button("bid"+b.id,"#"+b.id+"     "+num(b.original)+" → "+num(b.modified)+" m");
      row.onclick=()=>{modal.close();scene?.focusBuilding(b.id);};list.append(row);
    }
    const save=button("buildingCSV","CSV","download",true);
    save.onclick=()=>{
      const url=URL.createObjectURL(new Blob([["building_id,minute,original_m,modified_m,threshold_m,usage",
        ...results.map(b=>[b.id,view.frame.minute,b.original,b.modified,0.5,"experimental_internal"].join(","))].join("\r\n")],{type:"text/csv"}));
      const a=h("a",{href:url,download:"buja-building-changes.csv"});a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
    };
    const entered=results.filter(b=>b.modified>=0.50).length;
    dialog(t("Seuil des 50 cm","50 cm threshold"),h("p",{},"+"+entered+" / −"+(results.length-entered)+" · "+time(view.frame.minute)),save,list);
  }
  function commit(next:View){
    if(next.mode!==view.mode&&next.mode!=="published"){
      const run=next.mode==="original"?next.original:next.exp;
      bars(run?.settings.rates??meta.rainMmh);
    }
    view=next;
    const f=next.frame;
    if(next.mode==="difference"&&next.other)scene?.setFrame(delta(f.depth,next.other.depth),undefined,undefined,true);
    else scene?.setFrame(f.depth,f.u,f.v,false,f.minute<0);
    transport();legend();controls();inspect();
    // A committed frame can arrive between pointerdown and click. Retain
    // the identity, scroll order and focus of the results being browsed.
    if(!menu.hidden)for(const row of menu.querySelectorAll<HTMLElement>(".site")){
      const p=meta.places.find(place=>place.id===row.dataset.place);
      if(!p)continue;
      const d=placeValue(p,view), diff=view.mode==="difference";
      row.querySelector("b")!.textContent=depthText(d,diff);
      row.querySelector("i")!.className=diff?"change":band(d);
    }
  }
  function schedule(){
    clearTimeout(timer);
    if(!playing)return;
    const next=view.frame.minute+30;
    // Phones keep fewer decoded frames in memory.
    published.preload(Array.from({length:AHEAD},(_,i)=>next+30*i),desktop?AHEAD:2);
    timer=window.setTimeout(()=>void goPublished(next,true),560);
  }
  // Commit the catalog, frame and place together. A superseded download must
  // never put the previous storm's depths under the newly selected label.
  async function switchScenario(choice:ScenarioId){
    if(pending)return;
    const guiding=tour.choosing;
    stop();closeSearch();inspectRequest++;
    if(choice===id&&!isCustom()){inspect();if(guiding)tour.start(true);return;}
    const token=++request;
    const current=view.frame.minute;
    const at=current<0?-1:Math.min(Math.floor(current/30)*30,SCENARIOS[choice].end);
    switching=choice;
    loading(t("Chargement de ","Loading ")+choice.toUpperCase());
    transport();
    try{
      const next=await loadCatalog(choice);
      if(token!==request)return;
      checkCompatibility(meta,next);
      const archive=choice===id?published:new Published(base,next);
      const frame=await archive.frame(at);
      if(token!==request)return;
      const placeId=probe?.place?.id;
      const selection=placeId?site(next.places.find(p=>p.id===placeId)!):probe;
      engine?.dispose();engine=undefined;exp=original=undefined;accept=()=>{};
      id=choice;meta=next;published=archive;
      failed=false;switching=undefined;loading();
      resetProbe(selection);bars(meta.rainMmh);
      commit({mode:"published",frame});
      if(guiding)tour.start(true);
      const url=new URL(location.href);
      url.searchParams.set("scenario",id);
      if(at<0)url.searchParams.delete("minute");else url.searchParams.set("minute",String(at));
      if(placeId)url.searchParams.set("place",placeId);else url.searchParams.delete("place");
      url.searchParams.delete("run");url.searchParams.set("release",meta.version);
      history.replaceState(null,"",url);
      if(at!==current)notify(t("Relevé disponible le plus proche · ","Nearest available sample · ")+time(at));
    }catch(e){if(token===request){switching=undefined;loading();transport();inspect();issue(e);}}
  }
  for(const key of SCENARIO_IDS)$("select-"+key).onclick=()=>void switchScenario(key);
  async function goPublished(minute:number,playOn=false){
    if(pending)return;
    if(!playOn)stop();
    const token=++request;
    try{
      const next=await published.frame(minute);
      if(token!==request)return;
      failed=false;
      if(isCustom()){bars(meta.rainMmh);inspectRequest++;records=[];}
      playing=playOn&&minute<end();
      commit({mode:"published",frame:next});
      schedule();
    }catch(error){if(token===request){stop();issue(error);}}
  }
  async function seek(at:number){
    if(!isCustom())return goPublished(at);
    if(!exp?.last||pending)return;
    stop();
    const token=++request;
    const mode=view.mode;
    const last=exp.last.minute;
    const m=mode==="local"&&at>=last?last:Math.floor(Math.min(at,last)/30)*30;
    try{
      const changed=mode==="original"?undefined:await exp.frame(m);
      const baseline=mode==="local"?undefined:original?await original.frame(m):await baselineFrame(m);
      if(request!==token)return;
      const frame=mode==="original"?baseline:changed;
      if(!frame||(mode==="difference"&&!baseline)){notify(unavailable);transport();return;}
      commit({frame,mode,exp,original,other:mode==="difference"?baseline:undefined});
    }catch(e){issue(e);}
  }
  async function comparison(mode:"original"|"local"|"difference"){
    if(!exp?.last||pending)return;
    stop();
    const token=++request;
    const minute=view.frame.minute;
    const at=mode==="local"?(minute===exp.last.minute?minute:Math.floor(minute/30)*30):
      minute===original?.last?.minute&&minute===exp.last.minute?minute:Math.floor(minute/30)*30;
    try{
      const changed=mode==="original"?undefined:await exp.frame(at);
      const old=mode==="local"?undefined:original?await original.frame(at):await baselineFrame(at);
      if(request!==token)return;
      const frame=mode==="original"?old:changed;
      if(!frame||(!old&&mode==="difference")){notify(t("Pas de relevé commun à cet instant.","No paired reading at this time."));return;}
      if(at!==minute)notify(t("Comparaison au pas commun ","Comparing at common sample ")+time(at));
      commit({frame,mode,exp,original,other:mode==="difference"?old:undefined});
    }catch(e){issue(e);}
  }
  async function start(settings:Settings,from:number,restore:boolean){
    if(!__SIMULATOR__)return;
    stop();pending=true;failed=false;transport();
    // Ignore the previous run's pause acknowledgement while loading the worker.
    accept=()=>{};
    const prior=exp;
    const branch=isCustom()&&view.mode!=="original"&&!!prior&&from>0;
    const source=isCustom()?active():undefined;
    const next=new Experiment(settings,meta);
    if(branch&&prior)for(const [m,item] of prior.records)if(m<from)next.records.set(m,item);
    retry.onclick=()=>void start(settings,from,restore);
    const error=(message:string)=>{
      pending=running=followLive=false;failed=true;loading();transport();notify(message);
    };
    try{
      const {createEngine}=await import("../simulation/engine");
      if(!engine)engine=createEngine(base,frame=>accept(frame),error,id);
      followLive=true;
      accept=frame=>{
        if(pending){
          original=restore?undefined:source;
          exp=next;pending=false;loading();
          bars(frame.settings?.rates??settings.rates??meta.rainMmh);
        }
        next.add(frame,followLive?probe:undefined);
        // Pause acknowledgement and already queued worker messages may arrive
        // after the user has selected a historical, comparison or precomputed frame.
        if(!followLive)return;
        running=!frame.done&&!frame.paused;
        commit({mode:"local",frame,exp:next,original});
      };
      if(restore)engine.restore();
      else if(branch)engine.edit(settings,from);
      else engine.start(settings);
    }catch(e){error(String(e));}
  }
  let accept:(frame:Frame)=>void=()=>{};
  async function edit(){
    if(!__SIMULATOR__)return;
    stop();
    const {configure}=await import("./settings");
    configure(isCustom()?active()?.settings??initial():initial(),view.frame.minute,probe?.index,(s,from,restore)=>void start(s,from,restore),id,isCustom());
  }

  async function exportResults(){
    stop();
    const {downloadCsv,printReport}=await import("./report");
    const snapshot=view;
    const now=snapshot.frame.minute;
    const chosen=probe;
    const history=currentHistory().slice();
    const custom=snapshot.mode!=="published";
    const changedRun=custom?exp:undefined;
    const baseline=custom?original:undefined;
    const modified=custom?await changedRun?.frame(now):snapshot.frame;
    const ref=!custom?snapshot.frame:baseline?await baseline.frame(now):now%30===0?await baselineFrame(now):undefined;
    const cfg=changedRun?.settings??initial();
    const method=custom?t("Calcul local expérimental","Experimental local solver")+" · "+(baseline?.id??label()):"SFINCS "+label()+" · "+(end()/60)+" h";
    const source=custom?(cfg.wet?"AMC III":"AMC II")+" · "+t("Obstruction ","Blockage ")+(cfg.blocked?"50%":"0%"):
      id==="s3"?t("Pluie et lac selon Copernicus EMSN191 S4, débits du projet","Copernicus EMSN191 S4 rain and lake, project river inputs"):
      t("Pluie théorique ERA5","ERA5 design rainfall");
    const note=now<0?t("Maxima locaux sur toute la simulation, initialisation comprise.","Local maxima across the event, including warm-up."):
      t("Temps depuis le début de la pluie.","Time since rain started.");
    const report:Report={lang,precomputed:!custom,run:changedRun?.id??meta.runId,time:now<0?t("Pic","Peak"):time(now),
      notes:[meta.version+" · "+method+" · "+note,
        num(cfg.rain,1)+" mm / "+cfg.duration+" min · +"+cfg.start+" min · "+num(cfg.lake)+" m EGM2008 · "+num(cfg.river,1)+" m³/s",
        source+" · "+t("Méthode et limites : buja.servunt.com/docs","Method and limits: buja.servunt.com/docs/en"),
        ...(meta.places.some(p=>p.broad)?[siteNote()]:[])],
      places:meta.places.map(p=>({id:p.id,name:p.name,category:p.category,
        original:ref?(baseline?siteReading(ref.depth,p):publishedValue(p,now)):null,
        modified:custom&&modified?siteReading(modified.depth,p):null})),
      selected:chosen?.place?.name??(chosen?Math.round(chosen.east)+" E "+Math.round(chosen.north)+" N":"Bujumbura"),
      history};
    const pdf=button("pdf","PDF","download",true), csv=button("csv","CSV","download",true);
    pdf.onclick=()=>{try{printReport(report);}catch(err){notify(String(err));}};
    csv.onclick=()=>downloadCsv(report);
    dialog(t("Exporter les données","Export results"),h("p",{},report.selected+" · "+report.time),
      h("p",{class:"warning"},t("Scénario modélisé · Alertes officielles : IGEBU et protection civile","Modelled scenario · Official warnings: IGEBU and civil protection")),
      h("div",{class:"row buttons"},csv,pdf));
  }

  function closeSearch(){menu.hidden=true;$("search").classList.remove("open");query.blur();}
  const answers:Record<Intent,string>={
    change:t("La recherche trouve des lieux. Elle ne teste pas de changement.","Search finds places. It cannot test a change."),
    forecast:t("Ni prévision ni donnée en direct : seulement des scénarios modélisés.","No forecast or live data here, only modelled scenarios."),
    safety:t("Cette carte ne peut pas dire si un lieu est sûr. Suivez l’IGEBU et la protection civile.","This map cannot tell you whether a place is safe. Follow IGEBU and civil protection."),
    cost:t("Aucun coût n’est calculé ici.","No costs are calculated here."),
    question:t("La recherche trouve des lieux. Elle ne répond pas aux questions.","Search finds places. It does not answer questions."),
  };
  function search(){
    tour.exit();menu.hidden=false;$("search").classList.add("open");
    const {intent,places:items}=searchPlaces(meta.places,query.value,p=>placeValue(p,view),shortName);
    const areas=intent?[]:searchAreas(AREAS,query.value);
    const noCity=/\b(kigali|gitega|kinshasa|nairobi|dar es salaam|kampala|london|paris)\b/.test(normalizeQuery(query.value));
    const close=button("stop-search",t("Fermer","Close"),"close");close.onclick=closeSearch;
    menu.replaceChildren(h("div",{class:"row"},h("b",{},t("Lieux","Places")),close));
    if(intent){
      menu.append(h("p",{role:"status"},answers[intent]));
      if(intent==="change"){
        const go=button("search-measures",t("Voir les mesures déjà simulées","See the measures already simulated"));
        go.className="search-link";go.onclick=()=>planning("measures");menu.append(go);
      }
    }else if((!items.length&&!areas.length)||noCity)menu.append(h("p",{role:"status"},t("Aucun lieu trouvé. ","No place found. ")+(noCity?unsupported+" ":""),unsupportedEmail));
    else menu.append(...areas.map(a=>{
      const row=areaRow(a,showArea);
      row.dataset.area=a.id;
      return row;
    }),...items.map(p=>{
      const row=locationRow(p,view,focus);
      row.dataset.place=p.id;
      return row;
    }));
  }
  query.onfocus=search;query.oninput=search;
  // Enter opens a place only when it is the single match; otherwise the visitor chooses from the list.
  query.onkeydown=e=>{
    if(e.key!=="Enter"&&e.key!=="ArrowDown")return;
    const rows=menu.querySelectorAll<HTMLButtonElement>(".site");
    if(!rows.length)return;
    e.preventDefault();
    if(e.key==="Enter"&&rows.length===1)rows[0].click();else rows[0].focus();
  };
  $("find").onclick=()=>{search();query.focus();};
  $("places").onclick=()=>{query.value="";search();query.focus();};
  $("tour").onclick=()=>{
    stop();resetProbe();closeSearch();
    if(!texture){texture=true;scene?.texture(true);$("texture").setAttribute("aria-pressed","true");}
    if(!flows){flows=true;scene?.flow(true);$("flow").setAttribute("aria-pressed","true");}
    tour.start();
  };
  const takeControl=()=>tour.exit();
  stage.addEventListener("pointerdown",takeControl,{capture:true});
  stage.addEventListener("wheel",takeControl,{capture:true,passive:true});
  stage.addEventListener("keydown",e=>{if(e.key.startsWith("Arrow")||["Home","-","+","="].includes(e.key))takeControl();},true);
  $("tools").addEventListener("click",takeControl,true);
  $("photo").addEventListener("click",()=>{if(tour.playing)tour.toggle();},true);
  document.addEventListener("pointerdown",e=>{if(!$("search").contains(e.target as Node))closeSearch();});
  document.addEventListener("keydown",e=>{
    if(modal.open)return;
    if(e.key==="Escape"&&tour.active){tour.exit();return;}
    if(e.key==="Escape"){if(!menu.hidden)closeSearch();else if(!consoleBox.hidden)consoleBox.hidden=true;else{resetProbe();inspect();}}
    if(e.target instanceof HTMLInputElement)return;
    if(e.key==="/"){e.preventDefault();search();query.focus();}
    if(e.key===" "&&!(e.target instanceof HTMLButtonElement)){e.preventDefault();play.click();}
  });
  play.onclick=()=>{
    if(tour.active){tour.toggle();return;}
    if(running||playing){stop();return;}
    if(isCustom()&&exp?.last){
      if(exp.last.done){void edit();return;}
      running=followLive=true;
      commit({mode:"local",frame:exp.last,exp,original});
      engine?.resume();
    }else void goPublished(view.frame.minute<0||view.frame.minute===end()?0:view.frame.minute+30,true);
  };
  slider.oninput=()=>void seek(Number(slider.value));
  $("peak").onclick=()=>void goPublished(-1);
  $("about").onclick=status.onclick;
  $("share").onclick=async()=>{
    if(tour.playing)tour.toggle();
    const target=new URL(location.pathname,location.origin);
    target.searchParams.set("release",meta.version);target.searchParams.set("scenario",id);target.searchParams.set("lang",lang);
    if(probe?.place)target.searchParams.set("place",probe.place.id);
    if(view.frame.minute>=0)target.searchParams.set("minute",String(view.frame.minute));
    try{await navigator.clipboard.writeText(target.href);notify(t("Lien copié","Link copied"));}
    catch{dialog(t("Lien du scénario","Scenario link"),h("input",{readonly:true,value:target.href}));}
  };
  if(simulator)$("configure").onclick=()=>void edit();
  if(desktop)$("export").onclick=()=>void exportResults().catch(issue);
  consoleButton.onclick=()=>{consoleBox.hidden=!consoleBox.hidden;};
  $("home").onclick=()=>{scene?.home();resetProbe();inspect();};
  $("plus").onclick=()=>scene?.zoom(1.5);$("minus").onclick=()=>scene?.zoom(1/1.5);
  $("texture").onclick=()=>{texture=!texture;scene?.texture(texture);transport();legend();$("texture").setAttribute("aria-pressed",String(texture));};
  $("flow").onclick=()=>{flows=!flows;scene?.flow(flows);$("flow").setAttribute("aria-pressed",String(flows));};
  for(const id of ["texture","flow"])$(id).setAttribute("aria-pressed","true");
  bars(meta.rainMmh);
  loading();commit(view);
  const place=meta.places.find(p=>p.id===params.get("place"));
  if(oldLink)planning("measures",oldLink);
  else if(invalidLink||(!place&&params.has("place")))dialog(t("Lien indisponible","Unavailable link"),
    h("p",{},t("Scénario affiché · ","Showing scenario · ")+label()+". "+unsupported),unsupportedEmail.cloneNode(true));
  else if(place)focus(place);
  else if(welcome&&scene){
    scene.camera({east:760690,north:9626580,distance:1060,yaw:-.83,tilt:1.08});
    if(firstVisit())tour.start();
  }
  window.addEventListener("pagehide",e=>{if(!e.persisted){engine?.dispose();scene?.dispose();}});
}
boot().catch(error=>{
  console.error(error);
  const retry=button("retry",t("Réessayer","Retry"),"reset",true);retry.onclick=()=>location.reload();
  $("loading").replaceChildren(h("b",{},t("Scénario indisponible","Scenario unavailable")),retry);
});
