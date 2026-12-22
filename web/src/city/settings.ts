import {h,$} from "../dom";
import {button, dialog, num, t} from "./interface";
import {time,type ScenarioId} from "./records";
import {editSettings, rainSchedule, type Settings} from "../simulation/model";

type Apply=(next:Settings, from:number, restore:boolean)=>void;
export function configure(initial:Settings, minute:number, selected:number|undefined, apply:Apply, id:ScenarioId, local:boolean) {
  const form=h("form",{class:"settings"});
  const number=(key:string,value:number,min:number,max:number,step:number|string)=>
    h("input",{id:key,type:"number",value,min,max,step,required:true});
  const label=(title:string, node:HTMLElement)=>h("label",{},h("span",{},title),node);
  const choose=(key:string,options:[string,string][],v:string)=>{
    const input=h("select",{id:key},...options.map(([value,text])=>h("option",{value},text)));
    input.value=v;
    return input;
  };
  const presets=(id:string,values:number[],value:number)=>choose(id,values.map(x=>[String(x),num(x)]),String(value));
  const rain=number("rain",Number(initial.rain.toFixed(4)),0,500,"any");
  const duration=number("duration",initial.duration,5,2160,5);
  const start=number("start",initial.start,0,2155,5);
  const lake=presets("lake",[769.89,772.5,772.95],initial.lake);
  const river=presets("river",[294.1,551.1,1024.7],initial.river);
  const soil=choose("soil",[["0",t("Moyenne","Average")],["1",t("Humide","Wet")]],initial.wet?"1":"0");
  const drainage=choose("drainage",[["0",t("Libre","Clear")],["1",t("Obstrué à 50 %","50% blocked")]],initial.blocked?"1":"0");
  const from=choose("timing",[["now",t("À partir de maintenant","From now")+" · "+time(Math.max(0,minute))],
    ["start",t("Depuis le début","From storm start")]],minute>0&&minute<2160?"now":"start");
  const refine=h("input",{type:"checkbox",id:"refine",disabled:selected===undefined||selected<0});
  const feedback=h("output",{id:"preview",role:"status"});
  const submit=button("run",t("Lancer la simulation","Run simulation"),"play",true);
  submit.type="submit";
  const restore=button("restore",t("Reprendre la sauvegarde","Restore checkpoint"),"reset",true);
  restore.onclick=()=>{apply(initial,0,true);$<HTMLDialogElement>("dialog").close();};
  const editor=h("div",{class:"intervals"});
  const graph=h("div",{class:"graph"});
  const intensity=number("intensity",0,0,6000,"any");
  const at=choose("interval",Array.from({length:432},(_,i)=>[String(i),time(i*5)]),String(Math.max(0,Math.min(431,Math.ceil(minute/5)))));
  const adjustments=new Map<number,number>();
  const multiplier=button("boost","+20 %");
  const original=rainSchedule(initial);
  let scale=1,replace=false;
  let draft:Settings|undefined, effective=0;
  function update(resetInput=true) {
    draft=undefined;
    submit.disabled=true;
    const current:Settings={rain:rain.valueAsNumber,duration:duration.valueAsNumber,start:start.valueAsNumber,lake:Number(lake.value),river:Number(river.value),
      wet:soil.value==="1",blocked:drainage.value==="1",refine:refine.checked?selected:initial.refine};
    const fresh=current.lake!==initial.lake||current.river!==initial.river||current.wet!==initial.wet||current.blocked!==initial.blocked||current.refine!==initial.refine;
    from.disabled=fresh||minute<=0||minute===2160;
    effective=!from.disabled&&from.value==="now"?minute:0;
    if(fresh)from.value="start";
    const locked=Math.ceil(effective/5);
    for(const option of Array.from(at.options))option.disabled=Number(option.value)<locked;
    if(Number(at.value)<locked)at.value=String(locked);
    if(locked>=432){intensity.disabled=true;at.disabled=true;}else{intensity.disabled=false;at.disabled=false;}
    try{
      const baseRates=replace?rainSchedule(current):original;
      // S3 uses constant design rainfall, whereas S1 and S2 use a convective burst.
      if(replace&&id==="s3"){
        baseRates.fill(0);
        baseRates.fill(current.rain*60/current.duration,current.start/5,(current.start+current.duration)/5);
      }
      const rates=baseRates.map((value,i)=>adjustments.get(i)??value*scale);
      const total=rates.reduce((n,v)=>n+v/12,0);
      const next=editSettings(initial,{...current,rates,rain:total},effective);
      const adjusted=rainSchedule(next);
      if(resetInput)intensity.value=String(Number(adjusted[Number(at.value)].toFixed(4)));
      const limit=Math.max(1,...adjusted);
      graph.replaceChildren(...Array.from({length:72},(_,j)=>{
        const bar=h("i");bar.style.height=(100*Math.max(...adjusted.slice(j*6,j*6+6))/limit)+"%";
        if(j*6<locked)bar.className="locked";return bar;
      }));
      const accumulated=original.slice(0,locked).reduce((n,v)=>n+v/12,0);
      feedback.textContent=(fresh?t("Réinitialisation · ","New initial state · "):"")+num(next.rain,1)+" mm "+t("au total","total")+
        (locked?" · "+num(accumulated,1)+" mm "+t("déjà tombés","already fallen"):"");
      if(locked&&!adjusted.slice(locked).some(x=>x>0)) feedback.textContent+=" · "+t("Aucune pluie restante","No remaining rain");
      draft=next;submit.disabled=false;
    }catch{
      feedback.textContent=t("Vérifiez les valeurs. Pas de 5 min, total ≤ 500 mm sur 36 h.","Check values. Use 5 min steps, up to 500 mm over 36 h.");
    }
  }
  for(const input of [rain,start,duration])input.oninput=()=>{
    replace=true;scale=1;adjustments.clear();multiplier.setAttribute("aria-pressed","false");update();
  };
  for(const input of [from,soil,lake,river,drainage,refine,at])input.onchange=()=>update();
  intensity.oninput=()=>{adjustments.set(Number(at.value),intensity.valueAsNumber);update(false);};
  multiplier.onclick=()=>{scale=scale===1?1.2:1;multiplier.setAttribute("aria-pressed",String(scale>1));update();};
  editor.append(label(t("Intervalle de 5 min","5 min interval"),at),label("mm/h",intensity));
  form.append(
    h("p",{class:"warning"},id.toUpperCase()+" · "+t(
      "Calcul local expérimental sur 36 h, distinct de SFINCS. Le scénario précalculé reste intact.",
      "Experimental 36 h browser model. Results can differ from SFINCS. The reference stays unchanged.")),
    id==="s3"?h("small",{},t("Pluie uniforme · comparaison S3 limitée aux 16 premières heures.",
      "Uniform rainfall · S3 comparison ends at 16 h.")):"",
    h("div",{class:"row"},h("b",{},t("Précipitations","Rainfall")),multiplier),
    h("div",{class:"fields triple"},label(t("Cumul · mm","Total · mm"),rain),label(t("Début · min","Start · min"),start),label(t("Durée · min","Duration · min"),duration)),
    graph,h("div",{class:"row"},h("small",{},"0 h"),h("small",{},"36 h")),
    h("details",{},h("summary",{},t("Modifier un intervalle","Edit a rainfall interval")),editor),
    label(t("Appliquer","Apply changes"),from),feedback,
    !local&&minute>0?h("small",{},t("« À partir de maintenant » conserve la pluie passée et relance le modèle local depuis le début.",
      "From now keeps earlier rain and recomputes the local run from the start.")):"",
    h("div",{class:"fields"},label(t("Lac · m EGM2008","Lake · m EGM2008"),lake),label("Rusizi · m³/s",river),
      label(t("Saturation du sol","Initial soil"),soil),label(t("Drainage","Drainage"),drainage)),
    h("label",{class:"check"},refine,t("Affiner autour du point sélectionné","Refine around selected point")),
    h("small",{},t("Lac, débit, sol, drainage ou maillage modifiés relancent le calcul initial. Les profondeurs résultent du calcul.","Changing lake, flow, soil, drains or mesh restarts initialization. Water depths are calculated.")),
    h("div",{class:"row buttons"},restore,submit));
  form.onsubmit=e=>{
    e.preventDefault();
    if(!draft||!form.reportValidity())return;
    apply(draft,effective,false);$<HTMLDialogElement>("dialog").close();
  };
  dialog(t("Simulation personnalisée","Custom simulation"),form);
  update();
}

