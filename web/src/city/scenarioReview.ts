import { h } from "../dom";
import { desktop, dialog, forcing, num, scenarioName, t } from "./interface";
import { depthText, shortName, type View } from "./inspect";
import { archiveId, checkCompatibility, pairedMinute, publishedValue, SCENARIOS, SCENARIO_IDS,
  time, type Catalog, type Probe, type ScenarioId } from "./records";

const note=(text:string)=>h("p",{},text);
const disclosure=(heading:string,...content:Node[])=>h("details",{},h("summary",{},heading),...content);
const source=(name:string,href:string)=>h("a",{href,target:"_blank",rel:"noopener noreferrer"},name);

/** Comparison uses only matching instants. Area comes from the 10 m land mask,
 * not the visual area of animated water or a count of coloured roofs. */
export function reviewScenarios(meta:Catalog,view:View,probe:Probe|undefined,
    load:(key:ScenarioId)=>Promise<Catalog>,choose:(key:ScenarioId)=>void){
  const current=archiveId(meta);
  const local=view.mode!=="published";
  const minute=view.frame.minute<0?-1:Math.floor(view.frame.minute/30)*30;
  const when=minute<0?t("Pic de chaque scénario","Each scenario’s peak"):time(minute);
  const site=probe?.place;
  const group=h("div",{class:"comparison-list"});
  const title=site?shortName(site):t("Superficie inondée","Inundated land");
  const intro=h("div",{class:"compare-intro"},h("b",{},title),h("span",{},when));
  const headings=h("div",{class:"compare-row compare-head"},h("span",{},t("Pluie et lac","Rain and lake")),
    h("span",{},"≥ 10 cm"),h("span",{},site?t("Site","Site"):"≥ 50 cm"));
  group.append(intro,headings);
  for(const key of SCENARIO_IDS){
    const wet=h("span",{},"…"),secondary=h("span",{},"…");
    const button=h("button",{type:"button",class:"compare-row",id:"compare-"+key,"aria-pressed":String(!local&&current===key)},
      h("span",{},h("b",{},key.toUpperCase()+" · "+scenarioName(key)),h("small",{},forcing(key))),wet,secondary);
    button.disabled=true;
    button.onclick=()=>choose(key);
    group.append(button);
    void load(key).then(other=>{
      checkCompatibility(meta,other);
      const at=pairedMinute(minute,key);
      const area=at===null?undefined:at===-1?other.peak:other.frames[at/30];
      wet.textContent=area?num(area.wetKm2,1)+" km²":"—";
      const location=site&&other.places.find(p=>p.id===site.id);
      secondary.textContent=area&&at!==null?(location?depthText(publishedValue(location,at)):num(area.exposedKm2,1)+" km²"):"—";
      button.disabled=false;
    }).catch(()=>{
      wet.textContent=secondary.textContent="—";
      button.querySelector("small")!.textContent=t("Données indisponibles","Data unavailable");
    });
  }
  const currentSpec=SCENARIOS[current];
  const body=h("section",{class:"review-body"},
    h("div",{class:"eyebrow"},t("PRÉCALCULÉ · BUJA FLOOD TWIN · SFINCS","PRECOMPUTED · BUJA FLOOD TWIN · SFINCS")),
    group,
    local?note(t("Références au dernier pas de 30 min. Choisir une ligne quitte le calcul local.",
      "References at the last 30-minute sample. Select a row to leave the local run.")):null,
    note(t("S1 et S2 utilisent les pluies ERA5 de période de retour 10 et 100 ans. Leur probabilité annuelle de dépassement est d’environ 10 % et 1 % pour la pluie seule.",
      "S1 and S2 use 10- and 100-year rainfall estimates from ERA5. The annual chances of exceeding those rainfall amounts are about 10% and 1%. These percentages apply to rain alone.")),
    note(t("S3 reprend la pluie uniforme et le niveau du lac de Copernicus EMSN191, scénario 4. Les débits sont ceux du projet. S3 s’arrête à 16 h, S1 et S2 à 36 h.",
      "S3 uses the uniform rain and lake level from Copernicus EMSN191 scenario 4, with this project’s river inputs. S3 ends at 16 h. S1 and S2 end at 36 h.")),
    h("p",{class:"warning"},t("Simulations du projet sans calibration de terrain. Les organismes cités fournissent des données. Aucune prévision ni alerte officielle.",
      "Project simulations without field calibration. Named organizations supply reference data. No official forecast or warning.")),
    disclosure(t("Comment lire les résultats","How to read the results"),
      note(t("Le curseur indique le temps depuis le début de la pluie. Les barres montrent l’intensité relative maximale par tranche de 15 min. Les scènes sont espacées de 30 min après 12 h d’initialisation.",
        "Time starts with rainfall. Bars show relative peak intensity in each 15-minute interval. Scenes are sampled every 30 minutes after 12 hours of warm-up.")),
      note(t("Le pic inclut l’initialisation et réunit des maxima atteints à des heures différentes. Jaune dès 10 cm, orange dès 50 cm, rouge dès 1,50 m. Ce sont des profondeurs, pas des seuils de rupture.",
        "Peak includes warm-up and combines local maxima reached at different times. Yellow starts at 10 cm, orange at 50 cm and red at 1.50 m. The colours describe depth. Structural failure requires separate evidence.")),
      note(t("Aux ponts, on évalue les accès. Un toit coloré indique de l’eau modélisée sur l’emprise au sol. Les tirets signalent une donnée absente.",
        "Bridge readings cover approach roads. A coloured roof indicates modelled water on the building footprint. Indoor damage is unknown. A dash means unavailable."))),
    disclosure(t("Calculs et hypothèses","Calculations and assumptions"),
      note(current.toUpperCase()+" · "+forcing(current)+" EGM2008 · Rusizi "+num(currentSpec.river,1)+" m³/s"),
      note(t("SFINCS route la pluie, les apports de 35 bassins et le débit constant de la Rusizi sur une grille de 20 m. Le drainage et le temps d’arrivée des apports sont estimés.",
        "SFINCS routes rainfall, runoff from 35 catchments and a constant Rusizi inflow on a 20 m grid. Drain sizes and inflow timing are estimated.")),
      note(t("Profondeur = max(0, niveau d’eau − altitude du sol). On retient la plus grande valeur couverte par maille ou par site. Superficie = nombre de pixels terrestres burundais de 10 m au seuil × 100 m². Le lac permanent est exclu.",
        "Depth = max(0, water level − ground elevation). Each cell or site shows its deepest covered sample. Area counts eligible 10 m land pixels in Burundi at or above the threshold × 100 m². Open lake is excluded.")),
      note(t("Les vecteurs S2 proviennent d’un nouveau calcul SFINCS aux points humides concordant à 1 mm près. Vitesse = √(est² + nord²). Direction en degrés depuis le nord. S1 et S3 ne fournissent que les hauteurs.",
        "S2 uses replay velocities where wet-cell levels match within 1 mm. Speed = √(east² + north²). Bearing is clockwise from north. S1 and S3 provide depths only."))),
    disclosure(t("Validation et sources","Validation and sources"),
      meta.version==="v20261217"?note(t("S3 et Copernicus concordent sur 56,6 % de l’union des surfaces inondées à 15 cm dans l’enveloppe de comparaison. Ce test compare deux modèles. Les niveaux, débits et traces de crue locaux restent à vérifier.",
        "S3 and Copernicus overlap on 56.6% of their combined inundation footprint at 15 cm inside the comparison hull. This compares two models. Local gauges, flows and flood marks still need verification.")):note(t("Validation de cette version en attente.","Release validation pending.")),
      h("p",{},source("Copernicus EMSN191","https://mapping.emergency.copernicus.eu/about/risk-and-recovery-mapping-portfolio/cems-rrm-for-flood-preparedness-and-risk-analysis/"),
        " · ",source("SFINCS","https://github.com/Deltares/SFINCS/blob/main/docs/input.rst")," · ",
        source(t("Périodes de retour","Return periods"),"https://www.usgs.gov/water-science-school/science/water-qa-floods")),
      h("small",{},meta.version+" · "+meta.runId+" · "+meta.credit+" Google Open Buildings · ESA WorldCover · Meta/WRI canopy.")),
    disclosure(t("Simulation personnalisée · ordinateur","Custom simulation · desktop"),
      note(desktop?t("Ouvrez Avancé pour tester pluie, lac, débit, saturation du sol ou obstruction des drains.",
        "Use Advanced to test rain, lake level, discharge, soil saturation or drainage blockage."):
        t("Les essais personnalisés se font sur ordinateur. Sur mobile, consultez les trois scénarios précalculés.",
          "Use a desktop for custom runs. Mobile supports all three precomputed scenarios.")),
      note(t("Le navigateur utilise un modèle inertiel local simplifié sur des mailles de 20, 40 et 80 m. L’écart est la profondeur modifiée moins la référence au même instant. Un écart avec SFINCS inclut aussi les différences entre modèles.",
        "The browser uses a simplified local-inertial model with 20, 40 and 80 m cells. Difference is modified depth minus reference depth at a shared time. Against SFINCS, it includes differences between the models.")),
      meta.version==="v20261217"?note(t("À 6 h, le recouvrement du test S2 à 10 cm est de 55,7 % entre le navigateur et SFINCS. Usage exploratoire uniquement.",
        "At 6 h, the S2 browser test and SFINCS shared 55.7% of their combined wet area at 10 cm. Use for exploration only.")):note(t("Modèle exploratoire.","Exploratory model."))));
  dialog(t("Comparer les scénarios","Compare scenarios"),body);
}
