import assert from "node:assert/strict";
import test from "node:test";
import {intentOf, searchPlaces} from "../src/city/search.ts";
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
