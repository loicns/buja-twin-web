import assert from "node:assert/strict";
import test from "node:test";
import {AREAS, areaDistance} from "../src/city/areas.ts";
import {intentOf, searchAreas, searchPlaces} from "../src/city/search.ts";
import type {Place} from "../src/city/records.ts";

const place=(id:string,name:string,category:string,depth:number|null=0)=>({id,name,category,peakM:depth}) as unknown as Place;
const all=[
  place("osm-1","CDS Buterere I","clinic",.2),place("osm-2","Kira Hospital","clinic",.7),
  place("osm-3","École Primaire Buterere I","school",.4),place("osm-4","Marché de Buterere I","market",0),
  place("port-bujumbura","Port de Bujumbura","port",.1),place("airport-bujumbura","Aéroport international Melchior Ndadaye","airport",null),
  place("water-buterere","Château d’eau de Buterere","water",.3),
  place("bridge-ntahangwa-rn5","Pont Ntahangwa (Boulevard du 1 Novembre / RN5)","bridge",.9),
  place("bridge-muha-large","Pont Muha (RN3 / Avenue du Large)","bridge",.05),
];
const find=(q:string)=>searchPlaces(all,q,p=>p.peakM);
const ids=(q:string)=>find(q).places.map(p=>p.id);

test("a question the search cannot answer is named and never opens a place",()=>{
  for(const [q,intent] of [
    ["What happens if we extend the drains in Buterere?","change"],["Que se passe-t-il si on étend les drains à Buterere ?","change"],
    ["add a pond near Kira Hospital","change"],["Et si on construit un bassin à Buterere","change"],["build a wall at the port","change"],
    ["flood forecast Buterere","forecast"],["Buterere demain","forecast"],["prévisions pour le port","forecast"],
    ["Is the RN5 bridge safe?","safety"],["Le pont RN5 est-il sûr ?","safety"],["le port est sur","safety"],["can I cross the Muha bridge","safety"],
    ["cost of drains in Buterere","cost"],["combien coûte un drain à Buterere","cost"],["Why is Buterere flooded","question"],
  ])assert.deepEqual(find(q),{intent,places:[]},q);
});
test("a loose word match does not return a place",()=>{
  for(const q of ["Buterere stadium","hospital in Kigali","market Gatumba","xyz","international school of Gitega","Melchior stade"])
    assert.deepEqual(ids(q),[],q);
});
test("names, partial names and categories still find places in both languages",()=>{
  assert.deepEqual(ids("RN5"),["bridge-ntahangwa-rn5"]);
  assert.deepEqual(ids("pont sur Ntahangwa"),["bridge-ntahangwa-rn5"]);
  assert.deepEqual(ids("ecole buterere"),["osm-3"]);
  assert.deepEqual(ids("bute"),["osm-3","water-buterere","osm-1","osm-4"]);
  assert.deepEqual(ids("hospitals in Bujumbura"),["osm-2","osm-1"]);
  assert.deepEqual(ids("hôpitaux"),["osm-2","osm-1"]);
  assert.deepEqual(ids("which bridges are flooded?"),["bridge-ntahangwa-rn5"]);
  assert.deepEqual(ids("clinics over 50 cm"),["osm-2"]);
  assert.deepEqual(ids("airport"),["airport-bujumbura"]);
  assert.equal(ids("").length,all.length);
  assert.equal(intentOf("pont sur la Muha"),undefined);
});

const areas=(q:string)=>searchAreas(AREAS,q).map(a=>a.id);
test("the areas of the Gatumba plain are destinations in both languages",()=>{
  for(const q of ["Gatumba","gatumba","Gatu","la ville de Gatumba","Gatumba town","  GATUMBA "])assert.deepEqual(areas(q),["area-gatumba"],q);
  assert.deepEqual(areas("Vugizo"),["area-vugizo"]);
  assert.deepEqual(areas("village de Gasho"),["area-gasho"]);
  assert.equal(areas("").length,3);
  for(const a of AREAS){
    assert.ok(a.fr.startsWith(a.name)&&a.en.startsWith(a.name),a.id);
    assert.ok(a.e-a.widthM/2>=744000&&a.e+a.widthM/2<=772000&&a.n-a.heightM/2>=9620000&&a.n+a.heightM/2<=9640000,a.id);
  }
});
test("an area never answers a question, a depth, a kind of site or another name",()=>{
  for(const q of ["market Gatumba","marché de Gatumba","school Gatumba","Gatumba inondée","flooded Gatumba","Gatumba 50 cm","Gatumba demain",
    "Is Gatumba safe?","build a wall at Gatumba","Buterere","ville","xyz","Gatumba stadium"])assert.deepEqual(areas(q),[],q);
  assert.deepEqual(ids("market Gatumba"),[]);
  assert.deepEqual(ids("Gatumba"),[]);
  for(const a of AREAS)assert.ok(!("peakM" in a)&&!("depthM" in a),a.id);
});
test("the camera stands back far enough to show an area on a wide and on a narrow screen",()=>{
  const gatumba=AREAS[0], wide=areaDistance(gatumba,1.6,45,.85), narrow=areaDistance(gatumba,.5,45,.85);
  assert.ok(narrow>wide&&wide>1000);
  assert.ok(2*wide*Math.tan(Math.PI/8)*1.6>=gatumba.widthM&&2*narrow*Math.tan(Math.PI/8)*.5>=gatumba.widthM);
});
