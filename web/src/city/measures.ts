import {h} from "../dom";
import {parseLab,STORMS,type Lab,type Storm} from "../lab-model";
import {lang,num,scenarioName,t} from "./interface";
import {measureResult,MEASURES,type Measure,type OldLink} from "./measureModel";

export function labUrl(base:string){
  return /^https?:/.test(base)?new URL("../lab/lab.json",base+"/").href:base+"/lab.json";
}
let loaded:Promise<Lab>|undefined;
function load(base:string){
  loaded??=fetch(labUrl(base)).then(async res=>{
    const lab=res.ok?parseLab(await res.json()):null;
    if(!lab)throw Error("Measures unavailable");
    return lab;
  }).catch(e=>{loaded=undefined;throw e;});
  return loaded;
}
const whole=(n:number)=>num(n,0);

/** Two assumed drain changes, compared with the same storm without the change. */
export function measuresPane(base:string,link?:OldLink){
  const body=h("div",{},h("p",{role:"status"},t("Chargement…","Loading…")));
  const pane=h("div",{class:"measures"});
  if(link)pane.append(h("p",{class:"moved",role:"status"},
    t("Ce lien vient de l’ancienne carte. Les chiffres avant / après sont maintenant ici ; la carte des écarts n’est plus affichée.",
      "This link comes from the earlier map. Its before / after figures are now here; the change map is no longer shown.")+
    (link.missing?" "+t("L’expérience demandée n’est pas proposée dans cette vue.","The experiment it asked for is not available in this view."):"")));
  pane.append(body);
  load(base).then(lab=>{
    const area=link?.choice.area;
    const measure=h("select",{id:"measure"},...MEASURES.filter(id=>lab.variants[id]).map(id=>h("option",{value:id},lab.variants[id][lang])));
    const storm=h("select",{id:"measure-storm"},...[...STORMS].reverse().map(id=>
      h("option",{value:id},scenarioName(id==="r100"?"s2":"s1"))));
    measure.value=link?.choice.measure??MEASURES[0];
    storm.value=link?.choice.storm??"r100";
    const result=h("div",{"aria-live":"polite"});
    const update=()=>{
      const id=measure.value as Measure, r=measureResult(lab,id,storm.value as Storm), v=lab.variants[id];
      if(!r){result.replaceChildren(h("p",{},t("Résultat indisponible.","Result unavailable.")));return;}
      const cell=(count:number,people?:number)=>h("td",{},h("b",{},whole(count)),
        people===undefined?null:h("small",{},"≈ "+whole(people)+" "+t("pers.","people")));
      const S=r.scenario.toUpperCase();
      result.replaceChildren(h("p",{},v.change[lang]),
        h("table",{class:"measure-table"},
          h("caption",{},t("Bâtiments avec au moins 50 cm d’eau modélisée","Buildings with at least 50 cm of modelled water")),
          h("thead",{},h("tr",{},...[t("Secteur","Area"),t("Avant","Before"),t("Après","After"),t("Sortent","Leave"),t("Entrent","Enter")]
            .map(name=>h("th",{scope:"col"},name)))),
          h("tbody",{},...r.rows.map(row=>h("tr",{class:row.area===area?"asked":undefined},
            h("th",{scope:"row"},row.name??t("Toute la plaine nord","Whole northern plain")),
            cell(row.before,row.peopleBefore),cell(row.after,row.peopleAfter),cell(row.leaving),cell(row.entering))))),
        h("p",{},t("« Sortent » : bâtiments qui passent sous 50 cm. « Entrent » : bâtiments qui atteignent 50 cm à cause du changement. Personnes : estimations arrondies.",
          "“Leave” counts buildings that drop below 50 cm. “Enter” counts buildings the change pushes to 50 cm or more. People are rounded estimates.")),
        h("p",{class:"warning"},t("À lire comme une comparaison avant / après, avec des dimensions de drains types. Un relevé de terrain précise le résultat avant tout chantier.",
          "Read as a before-and-after comparison, using typical drain sizes. A field survey sharpens the result before any works.")),
        r.rusizi===null?h("p",{},t("Débit de la Rusizi non précisé.","Rusizi flow not stated.")):
          h("p",{},t(`La situation « avant » suppose ${whole(r.rusizi)} m³/s dans la Rusizi, contre ${whole(r.scenarioRusizi)} m³/s dans ${S}. Ses chiffres ne se comparent donc pas à ceux de ${S}.`,
            `The “before” case uses ${whole(r.rusizi)} m³/s in the Rusizi, against ${whole(r.scenarioRusizi)} m³/s in ${S}, so its figures cannot be compared with ${S}.`)));
    };
    measure.onchange=storm.onchange=update;
    body.replaceChildren(h("div",{class:"plan-fields measure-fields"},
      h("label",{},h("span",{},t("Changement simulé","Simulated change")),measure),
      h("label",{},h("span",{},t("Pluie","Storm")),storm)),result);
    update();
  }).catch(e=>{
    console.error(e);
    body.replaceChildren(h("p",{role:"alert"},t("Mesures indisponibles. Fermez puis rouvrez Planification pour réessayer.",
      "Measures unavailable. Close and reopen Planning to try again.")));
  });
  return pane;
}
