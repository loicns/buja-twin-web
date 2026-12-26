/** Place search. It matches words; it does not answer questions. A question it
 * cannot answer is named as such and never opens a loosely matching place. */
import type {Area} from "./areas";
import type {Place} from "./records";

export type Intent="change"|"forecast"|"safety"|"cost"|"question";
export interface Result {intent?:Intent; places:Place[]}

const clean=(s:string)=>s.normalize("NFD").replace(/\p{Diacritic}/gu,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim();

// Tested on text without accents, in this order.
const INTENTS:[Intent,RegExp][]=[
  ["safety",/\b(safe|safer|safest|safely|safety|danger|dangers|dangerous|dangereu(?:x|se|ses)|evacu\w*|securite|securise\w*|can (?:i|we) cross|(?:puis je|peut on|pouvons nous) (?:passer|traverser))\b|\b(?:est|sont)(?: ce| elle| il| elles| ils)? sure?s?$/],
  ["cost",/\b(costs?|prices?|priced|budgets?|coute?s?|couter\w*|prix)\b/],
  ["forecast",/\b(forecast\w*|predict\w*|previsions?|prevoi\w*|predi(?:re|t|ction|ctions)|will|tomorrow|today|tonight|yesterday|now|live|currently|next (?:week|month|year)|demain|aujourd hui|hier|maintenant|actuel\w*|prochaine?s?)\b/],
  ["change",/\b(what if|what happens?|what would|extend\w*|expand\w*|add|adding|build|building|widen\w*|dredg\w*|block\w*|unblock\w*|drains?|drainage|et si|si on|si nous|que se passe\w*|qu arrive\w*|eten(?:d|dre|dons|dait)|ajout\w*|constru\w*|elargi\w*|cur(?:er|age)|bouch\w*|debouch\w*|caniveaux?)\b/],
  ["question",/\b(why|when|how|should|could|would|can|pourquoi|quand|comment|combien|devrait|devons|faut il|peut on|puis je)\b/],
];
export function intentOf(query:string):Intent|undefined{
  // « sûr » (safe) and « sur » (on) are the same word once accents are removed.
  if(/(^|[^\p{L}])sûre?s?(?!\p{L})/iu.test(query.normalize("NFC")))return "safety";
  const q=clean(query);
  return INTENTS.find(([,words])=>words.test(q))?.[0];
}

const CATEGORIES:Record<string,RegExp>={
  clinic:/^(hospitals?|hopita(?:l|ux)|sante|health|cliniques?|clinics?|soins?)$/,
  school:/^(schools?|ecoles?|lycees?)$/, bridge:/^(bridges?|ponts?)$/, airport:/^(airports?|aeroports?)$/,
  market:/^(markets?|marches?)$/, port:/^(ports?|harbou?rs?)$/, water:/^(waterworks|water|eau|potable)$/,
};
const EXPOSED=/^(exposed|exposee?s?|risk|risque|flooded|inondee?s?)$/;
const FILLER=new Set(("a an and are at above centre centres center d dans de des du en est et find in is l la le les list liste "+
  "lieu lieux me moi montre near of on ou over place places plus pres quel quelle quelles quels show site sites sont sur "+
  "than that the to trouver un une what where which with affiche au aux").split(" "));

const SETTLEMENT=/^(area|zone|town|ville|village|hameau|hamlet|quartier|secteur|burundi)$/;
/** Areas by name. They have no sampled depth, so a query about depth, flooding or a kind of site finds none. */
export function searchAreas(all:Area[],query:string):Area[]{
  const words=clean(query).split(" ").filter(Boolean);
  if(!words.length)return all;
  if(intentOf(query)||/\d/.test(query))return [];
  const wanted=words.filter(w=>!FILLER.has(w)&&!SETTLEMENT.test(w));
  return wanted.length?all.filter(a=>wanted.every(w=>clean(a.name).startsWith(w))):[];
}

/** Every meaningful word must match. `value` gives the depth shown for a place now. */
export function searchPlaces(all:Place[],query:string,value:(p:Place)=>number|null,label:(p:Place)=>string=p=>p.name):Result{
  const intent=intentOf(query);
  if(intent)return {intent,places:[]};
  const depth=/(\d+(?:[.,]\d+)?)\s*(cm|m)\b/i.exec(query);
  const words=clean(depth?query.replace(depth[0]," "):query).split(" ").filter(Boolean);
  const exposed=words.some(w=>EXPOSED.test(w));
  const limit=depth?Number(depth[1].replace(",","."))/(depth[2].toLowerCase()==="cm"?100:1):exposed?.1:-Infinity;
  const wanted=words.filter(w=>!EXPOSED.test(w)&&!FILLER.has(w));
  const names=(p:Place)=>clean([p.name,label(p),p.id.startsWith("osm-")?"":p.id].join(" ")).split(" ");
  const matches=(p:Place,terms:string[])=>{const own=names(p);return terms.every(w=>own.some(n=>n.startsWith(w)));};
  const category=Object.keys(CATEGORIES).find(key=>wanted.some(w=>CATEGORIES[key].test(w)));
  const rest=wanted.filter(w=>!category||!CATEGORIES[category].test(w));
  const place=category?rest.filter(w=>w!=="bujumbura"):rest;
  const everything=!wanted.length&&(!words.length||limit!==-Infinity);
  const places=all.filter(p=>everything||(wanted.length>0&&
    (matches(p,wanted)||(!!category&&p.category===category&&matches(p,place)))));
  const at=(p:Place)=>value(p)??-Infinity;
  return {places:places.filter(p=>at(p)>=limit).sort((a,b)=>at(b)-at(a))};
}
