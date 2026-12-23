import {$,h} from "../dom";
import {depthScale} from "./depthScale";
import {button,num,scenarioName,t} from "./interface";
import {band,publishedValue,time,type Place,type Published,type Sample} from "./records";
import type {CityScene} from "./scene";
import {rn5Pose,rn5Samples} from "./tourPath";
import "./tourGuide.css";

const savedKey="buja.simulator.guide.v1";
const bridgeId="bridge-ntahangwa-rn5";

export function firstVisit(){
  try{return sessionStorage.getItem(savedKey)!=="seen";}catch{return true;}
}

export function guidedTour(getPublished:()=>Published,scene:CityScene|undefined,show:(f:Sample)=>void,
                           sync:()=>void,finish:(p:Place|undefined)=>void,issue:(e:unknown)=>void){
  const view=$("view"), launch=$("tour");
  const motion=matchMedia("(prefers-reduced-motion: reduce)");
  const advanced=!!document.getElementById("configure");
  const steps=[
    {heading:t("Choisir un scénario","Choose a scenario"),
      body:t("Choisissez S1 ou S2 pour comparer deux pluies de 6 h. S3 combine 8 h de pluie et un lac plus haut.",
        "Choose S1 or S2 to compare two 6-hour storms. S3 combines 8 hours of rain with a higher lake."),
      targets:["scenarios"]},
    {heading:t("Suivre la montée des eaux","Watch the water change"),
      body:t("Lancez un aperçu au pont RN5. Placez le curseur sur la frise pour choisir un instant.",
        "Press Play for a preview at the RN5 bridge. Drag the timeline to choose a time."),
      targets:["play","track"]},
    {heading:t("Lire la profondeur ici","Read the depth here"),
      body:t("Touchez ou cliquez sur une zone, ou choisissez un site dans Lieux. L’échelle illustre la profondeur aux abords du pont RN5.",
        "Select an area in the scene or pick a site in Places. The scale shows depth at the RN5 bridge approaches."),
      targets:["places"]},
    {heading:advanced?t("Tester une hypothèse","Try a what-if"):t("Voir le pic de l’événement","See the event peak"),
      body:advanced?t("Ouvrez Avancé pour modifier la pluie ou le niveau du lac. L’icône d’information explique les méthodes et les mesures.",
        "Open Advanced to change rainfall or lake level. Use the info button to read the methods and interpret the metrics."):
        t("Touchez Pic pour voir la profondeur maximale à chaque endroit. L’icône d’information explique les méthodes et les mesures.",
          "Tap Peak for the maximum depth at each point. Use the info button to read the methods and interpret the metrics."),
      targets:[advanced?"configure":"peak","about"]},
  ];
  const label=h("div",{class:"guide-label"},t("Guide du simulateur","Simulator guide"));
  const count=h("span",{class:"guide-count"});
  const heading=h("h2",{id:"guide-title",tabindex:-1});
  const copy=h("p",{id:"guide-copy",class:"guide-copy"});
  const scenario=h("p",{class:"guide-scenario"});
  const result=h("div",{class:"guide-result",hidden:true});
  const scale=depthScale(true);
  const buffer=h("span",{class:"guide-buffer",role:"status",hidden:true},t("Chargement de l’eau…","Loading water…"));
  const skip=button("guide-skip",t("Passer","Skip"));
  const prev=button("guide-back",t("Retour","Back"),"back",true);
  const next=button("guide-next",t("Suivant","Next"));
  const nextLabel=next.querySelector("span")!;
  const panel=h("section",{id:"cinema",class:"sim-guide",hidden:true,"aria-labelledby":heading.id,"aria-describedby":copy.id},
    h("div",{class:"guide-card"},
      h("div",{class:"guide-header"},label,count,skip),
      h("div",{class:"guide-main"},heading,copy,scenario,result,scale.element,buffer),
      h("div",{class:"guide-nav"},prev,next)));
  view.append(panel);

  let run:Published|undefined, bridge:Place|undefined, displayed:Sample|undefined;
  let step=0, sampleIndex=0, timer=0, revision=0, playing=false, loading=false;
  let depthMinute:number|undefined, preview:number[]=[];
  const highlighted=new Set<HTMLElement>();
  launch.hidden=!scene;

  function clearTargets(){
    for(const el of highlighted)el.classList.remove("guide-target");
    highlighted.clear();
  }

  function clearTimer(){
    window.clearTimeout(timer);
    timer=0;
  }

  function abortPreview(){
    revision++;
    clearTimer();
    loading=playing=false;
    buffer.hidden=true;
  }

  function pause(){
    abortPreview();
    sync();
  }

  function schedule(){
    if(!run||step!==1||!playing||loading||document.hidden||timer)return;
    if(sampleIndex+1>=preview.length){pause();return;}
    run.preload(preview.slice(sampleIndex+1));
    timer=window.setTimeout(()=>{
      timer=0;
      sampleIndex++;
      void load(preview[sampleIndex]);
    },900);
  }

  function showDepth(sample:Sample){
    if(!bridge)return;
    const value=publishedValue(bridge,sample.minute);
    result.replaceChildren(h("i",{class:band(value),"aria-hidden":"true"}),
      h("strong",{},value===null?t("Donnée indisponible","No reading"):num(value)+" m"),
      h("span",{},t("Abords RN5","RN5 approaches")+" · "+time(sample.minute)));
    result.hidden=false;
    scale.update(value);
  }

  async function load(minute:number){
    if(!run)return;
    if(displayed?.minute===minute){
      if(step===2)showDepth(displayed);
      schedule();
      return;
    }
    const token=++revision;
    loading=true;
    const delay=window.setTimeout(()=>{if(token===revision)buffer.hidden=false;},350);
    try{
      const sample=await run.frame(minute);
      if(token!==revision)return;
      displayed=sample;
      show(sample);
      if(step===2)showDepth(sample);
    }catch(error){
      if(token===revision){exit();issue(error);}
    }finally{
      window.clearTimeout(delay);
      if(token===revision){
        loading=false;
        buffer.hidden=true;
        schedule();
      }
    }
  }

  function render(){
    clearTargets();
    const current=steps[step];
    panel.dataset.step=String(step+1);
    count.textContent=(step+1)+" / "+steps.length;
    heading.textContent=current.heading;
    copy.textContent=current.body;
    scenario.hidden=step!==0;
    prev.disabled=step===0;
    const action=step===steps.length-1?t("Terminer","Done"):t("Suivant","Next");
    nextLabel.textContent=action;
    next.title=action;
    next.setAttribute("aria-label",action);
    for(const id of current.targets){
      const element=document.getElementById(id);
      if(element){
        highlighted.add(element);
        element.classList.add("guide-target");
      }
    }
  }

  function go(index:number,focus=true){
    if(!run||index<0||index>=steps.length||index===step)return;
    abortPreview();
    step=index;
    result.hidden=true;
    scale.update(null);
    render();
    sync();
    if(focus)heading.focus({preventScroll:true});
    if((step===1||step===2)&&bridge)scene?.camera(rn5Pose);
    if(step===2&&depthMinute!==undefined)void load(depthMinute);
  }

  function exit(completed=false){
    if(!run)return;
    const chosen=completed&&displayed?bridge:undefined;
    const returnFocus=panel.contains(document.activeElement);
    abortPreview();
    clearTargets();
    scale.update(null);
    run=bridge=displayed=undefined;
    panel.hidden=true;
    view.classList.remove("touring");
    finish(chosen);
    sync();
    if(returnFocus)launch.focus({preventScroll:true});
  }

  function toggle(){
    if(!run)return;
    if(playing){pause();return;}
    if(step!==1)go(1,false);
    if(!preview.length)return;
    if(sampleIndex===preview.length-1)sampleIndex=0;
    playing=true;
    sync();
    void load(preview[sampleIndex]);
  }

  function start(continueAfterChoice=false){
    if(!scene||run)return;
    run=getPublished();
    bridge=run.meta.places.find(p=>p.id===bridgeId&&p.coverage!=="none");
    ({preview,depthMinute}=rn5Samples(run.id,run.meta.frames,bridge));
    scenario.textContent=t("Scénario affiché","Showing")+" · "+run.id.toUpperCase()+" · "+scenarioName(run.id);
    step=sampleIndex=0;
    result.hidden=true;
    try{sessionStorage.setItem(savedKey,"seen");}catch{/* Session storage is optional. */}
    view.classList.add("touring");
    panel.hidden=false;
    render();
    sync();
    // The first steps are text: use that time to load the frames they lead to.
    run.preload(preview);
    if(continueAfterChoice)go(1);else heading.focus({preventScroll:true});
  }

  prev.onclick=()=>go(step-1);
  next.onclick=()=>{if(step===steps.length-1)exit(true);else go(step+1);};
  skip.onclick=()=>exit();
  panel.addEventListener("keydown",event=>{
    if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
    if(event.key==="ArrowLeft"||event.key==="ArrowRight"){
      event.preventDefault();
      go(step+(event.key==="ArrowLeft"?-1:1));
    }
  });
  motion.addEventListener("change",()=>{if(playing&&motion.matches)pause();});
  document.addEventListener("visibilitychange",()=>{clearTimer();schedule();});
  return {start,exit,toggle,get choosing(){return !!run&&step===0;},get active(){return !!run;},get playing(){return playing;}};
}
