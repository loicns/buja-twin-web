import { h } from "../dom";
import { button, dialog, num, t } from "./interface";
import { depthText, shortName, siteNote, type View } from "./inspect";
import { SUPPORT_EMAIL } from "../contact";
import { archiveId, band, publishedSeries, site, time, type Catalog, type Place, type Probe } from "./records";

/** A locally assembled request using existing samples. No assessment of
 * structural capacity or mitigation effectiveness is inferred from depth. */
export function planningPreview(meta:Catalog,view:View,probe:Probe|undefined,focus:(place:Place)=>void,
    measures:()=>HTMLElement,first:"sites"|"measures"="sites"){
  const sites=sitesPane(meta,view,probe,focus);
  let changes:HTMLElement|undefined;
  const body=h("section",{class:"planning-body"});
  const tabs=[button("plan-sites",t("Sites à étudier","Sites to review")),button("plan-measures",t("Mesures avant / après","Measures before / after"))];
  const show=(which:"sites"|"measures")=>{
    if(which==="measures")changes??=measures();
    tabs.forEach((tab,i)=>tab.setAttribute("aria-pressed",String((i===1)===(which==="measures"))));
    body.replaceChildren(h("div",{class:"choice-tabs",role:"group","aria-label":t("Planification","Planning")},...tabs),
      which==="measures"?changes!:sites);
  };
  tabs[0].onclick=()=>{show("sites");tabs[0].focus();};
  tabs[1].onclick=()=>{show("measures");tabs[1].focus();};
  show(first);
  dialog(t("Planification urbaine","Urban planning"),body);
}
function sitesPane(meta:Catalog,view:View,probe:Probe|undefined,focus:(place:Place)=>void):HTMLElement{
  const local=view.mode==="original"?view.original:view.mode==="published"?undefined:view.exp;
  const label=local?t("Essai local","Local run")+" · "+local.id:archiveId(meta).toUpperCase()+" · SFINCS";
  const rows=meta.places.map(place=>{
    const points=local?local.at(site(place)):publishedSeries(place).map((depth,i)=>({minute:i*30,depth}));
    const samples=points.flatMap(p=>p.depth===null?[]:[{minute:p.minute,depth:p.depth}]);
    const max=samples.reduce<(typeof samples)[number]|undefined>((best,p)=>!best||p.depth>best.depth?p:best,undefined);
    return {place,samples,max};
  }).filter(row=>!!row.max).sort((a,b)=>b.max!.depth-a.max!.depth);
  if(!rows.length)return h("p",{},t("Aucun site avec données disponibles.","No site samples available."));
  const select=h("select",{id:"plan-site"},...rows.map(({place,max})=>
    h("option",{value:place.id},shortName(place)+" · "+depthText(max!.depth))));
  select.value=rows.find(r=>r.place.id===probe?.place?.id)?.place.id??rows[0].place.id;
  const threshold=h("select",{id:"plan-threshold"},...[.1,.5,1.5].map(n=>h("option",{value:n},"≥ "+num(n)+" m")));
  threshold.value="0.5";
  const metrics=h("div",{class:"plan-metrics","aria-live":"polite"});
  const question=h("textarea",{id:"plan-question",rows:3,maxlength:500});
  const show=button("plan-locate",t("Voir le site","View site"),"places",true);
  const draft=h("a",{id:"plan-draft"},t("Préparer un e-mail","Draft email"));
  const detail=h("details",{},h("summary",{},t("Étude de résilience sur demande","Resilience study on request")),
    h("ol",{},h("li",{},t("Vérifier sur site les seuils de service, les cotes, les débits et les accès.",
      "Verify service thresholds, elevations, flows and access on site.")),
      h("li",{},t("Modéliser les aménagements proposés et comparer l’emprise, la durée et le risque en aval.",
        "Model proposed works and compare flood extent, duration and downstream effects.")),
      h("li",{},t("Faire valider les variantes par un ingénieur. Chiffrer travaux, entretien et aléas à partir de devis locaux. Vérifier les entreprises selon les règles de marché.",
        "Have an engineer review alternatives. Price construction, upkeep and contingency using local quotes. Screen contractors under applicable procurement rules."))));
  function update(resetQuestion=false){
    const row=rows.find(r=>r.place.id===select.value)!;
    const place=shortName(row.place),cutoff=Number(threshold.value);
    const first=row.samples.find(p=>p.depth>=cutoff);
    const peak=row.max!;
    const crossing=first?time(first.minute):t("Non atteint","Not reached");
    const peakText=depthText(peak.depth)+" · "+time(peak.minute);
    const firstLabel=t("Premier relevé au seuil","First sample at threshold");
    const peakLabel=t("Max. échantillonné","Sample peak");
    metrics.replaceChildren(
      h("div",{},h("small",{},firstLabel),h("strong",{},crossing)),
      h("div",{},h("small",{},peakLabel),h("strong",{},h("i",{class:band(peak.depth)}),peakText)));
    if(resetQuestion)question.value=t(
      "Quels aménagements tester pour maintenir l’accès à "+place+" ? Comparer drainage et rétention, puis estimer les coûts.",
      "Which changes could preserve access to "+place+"? Test drainage and retention options, then estimate costs.");
    show.onclick=()=>focus(row.place);
    const body=["Buja Flood Twin · "+meta.version+" · "+label,place,
      firstLabel+" ≥ "+num(cutoff)+" m · "+crossing,peakLabel+" · "+peakText,
      t("Scénario modélisé · à compléter par une visite de terrain.","Modelled scenario · to be completed with a site visit."),"",question.value].join("\n");
    draft.href="mailto:"+SUPPORT_EMAIL+"?subject="+encodeURIComponent(t("Étude de résilience","Resilience study")+" · "+place)+"&body="+encodeURIComponent(body);
  }
  select.onchange=()=>update(true);
  threshold.onchange=()=>update();
  question.oninput=()=>update();
  update(true);
  return h("div",{},
    h("div",{class:"eyebrow"},label+" · "+(local?t("JUSQU’À ","THROUGH ")+time(local.last?.minute??0):t("TOUS LES RELEVÉS","ALL SAMPLES"))),
    h("div",{class:"plan-fields"},
      h("label",{},h("span",{},t("Sites par profondeur","Sites by depth")),select),
      h("label",{},h("span",{},t("Seuil d’étude","Review threshold")),threshold)),
    metrics,
    h("small",{},siteNote()),
    h("p",{},t("Un dépassement indique un site à étudier. La résistance réelle et les dommages restent à vérifier.",
      "A crossing flags a site for review. Structural capacity and actual damage require field checks.")),
    h("div",{class:"future-label"},t("À VENIR SUR DEMANDE · PLANIFICATION PAR IA","FUTURE OPTION · AI PLANNING BY REQUEST")),
    h("p",{},t("Proposition future : décrire un aménagement, le simuler en 3D et comparer les impacts. Cet aperçu prépare uniquement la demande.",
      "The proposed tool would turn a text brief into a 3D design for testing. This preview prepares a request only.")),
    h("label",{},h("span",{},t("Question pour l’équipe d’ingénierie","Question for the engineering team")),question),
    detail,h("div",{class:"row buttons"},show,draft),
    h("small",{},t("Le brouillon s’ouvre dans votre messagerie. Aucun envoi automatique.",
      "Opens your email app. You decide whether to send.")));
}
