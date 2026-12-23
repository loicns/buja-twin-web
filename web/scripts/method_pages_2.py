"""Pages 5 to 8 of the method section, and the provenance record of every figure. See method_pages.py."""
from html import escape

from method_kit import CODE, T, load

S1, S2, S3 = "ow_2024_normal_r10", "ow_2024_normal_r100", "ow_s3_benchmark"
YELLOW, ORANGE, RED = "#f2cf43", "#f28b32", "#c9362c"
HIT, MISS, FALSE = "#0084b4", "#8a3f8f", "#c2571a"
LAB = "buja_flood_forecast/"
FIG = {"script": "pipelines/method/figures.py"}
PROVENANCE = {
    "area": {**FIG, "function": "domain_base, study", "runs": [], "sources": [LAB + "02_processed/terrain/dem_glo30_morph_10m_nosat_w744.tif", LAB + "02_processed/hydrology/inflow_points_glo30_w744.geojson"], "files": ["img/domain.webp", "data/map-domain.json"]},
    "pipeline": {"script": "web/scripts/method_pages.py", "function": "overview", "runs": [S2], "sources": [LAB + f"04_models/sfincs/runs/{S2}/run.json"], "files": ["data/runs.json"], "note": "diagram"},
    "ground": {**FIG, "function": "terrain", "runs": [], "sources": [LAB + "02_processed/terrain/glo30_dsm_10m_nosat_w744.tif", LAB + "02_processed/terrain/dem_glo30_morph_10m_nosat_w744.tif"], "files": ["img/terrain-before.webp", "img/terrain-after.webp", "data/terrain-cuts.json"]},
    "cell": {**FIG, "function": "subgrid", "runs": [S2], "sources": [LAB + f"04_models/sfincs/runs/{S2}/sfincs_subgrid.nc"], "files": ["data/subgrid-cell.json"], "note": "diagram with real values"},
    "basins": {**FIG, "function": "study, hydrology", "runs": [S1, S2], "sources": [LAB + "02_processed/hydrology/inflow_basins_glo30_w744.tif", LAB + "04_models/sfincs/runs/<run>/inputs/inflows_m3s.csv"], "files": ["img/region.webp", "data/map-region.json", "data/hydrology.json"]},
    "depths": {**FIG, "function": "depths", "runs": [S1, S2, S3], "sources": [LAB + "04_models/sfincs/runs/<run>/max_water_depth_10m.tif"], "files": ["img/depth-s1.webp", "img/depth-s2.webp", "img/depth-s3.webp", "data/depth-areas.json"]},
    "time": {**FIG, "function": "places", "runs": [S2], "sources": ["buja-twin-web release v20261217, city/s2.json"], "files": ["data/places-s2.json"]},
    "benchmark": {**FIG, "function": "agreement", "runs": [S3], "sources": [LAB + "06_validation_and_reports/cop_s4_reference", LAB + f"04_models/sfincs/runs/{S3}/max_water_depth_10m.tif"], "files": ["img/agreement.webp", "data/evaluation.json"]},
    "sequence": {"script": "pipelines/method/renders.py", "function": "block", "runs": [S2], "sources": [LAB + f"04_models/sfincs/runs/{S2}/inputs/elevation_5m_drainage.tif", LAB + f"04_models/sfincs/runs/{S2}/max_water_depth_10m.tif"], "files": ["img/block-1-ground.webp", "img/block-2-buildings.webp", "img/block-3-flood.webp"]},
    "overview3d": {"script": "pipelines/method/renders.py", "function": "dry", "runs": [], "sources": ["3D twin, still of 2026-11-30"], "files": ["img/blender-overview.webp"]},
    "lower": {"script": "pipelines/method/renders.py", "function": "dry", "runs": [], "sources": ["3D twin, still of 2026-11-30"], "files": ["img/blender-lower-city.webp"]},
    "lowerflood": {"script": "pipelines/method/renders.py", "function": "city", "runs": [S2], "sources": [LAB + f"04_models/sfincs/runs/{S2}/max_water_depth_10m.tif"], "files": ["img/blender-lower-city-s2.webp"]},
}
SCRIPT = ("Script", f"[figures.py]({CODE}pipelines/method/figures.py)")
RENDER = ("Script", f"[renders.py]({CODE}pipelines/method/renders.py)")


def files(*names):
    return ", ".join(f"[{n}](/docs/method/data/{n})" for n in names)


def sec(d, id, fr, en, html):
    return f'<section id="{id}"><h2>{d.m(T(fr, en))}</h2>{html}</section>'


def depth_legend(d):
    n = d.num
    return "".join(f'<span><i style="background:{c}"></i>{t}</span>' for c, t in ((YELLOW, f"{n(.1, 1)}–{n(.5, 1)} m"), (ORANGE, f"{n(.5, 1)}–{n(1.5, 1)} m"), (RED, d.t(T(f"{n(1.5, 1)} m ou plus", f"{n(1.5, 1)} m or more")))))


def scenarios(d):
    n = d.num
    areas, exposure, matrix, places = (load(f) for f in ("depth-areas.json", "exposure.json", "matrix.json", "places-s2.json"))
    border = load("map-domain.json")["border"]
    line = f'<svg class="over" viewBox="0 0 1400 1000" aria-hidden="true"><path d="{border}" fill="none" stroke="#0b1628" stroke-width="3" stroke-dasharray="14 7"/></svg>'
    storms = {"s1": (S1, T("64,6 mm en 6 h, 1 chance sur 10 par an", "64.6 mm in 6 h, 1-in-10 chance a year")), "s2": (S2, T("100,4 mm en 6 h, 1 chance sur 100 par an", "100.4 mm in 6 h, 1-in-100 chance a year")), "s3": (S3, T("162,5 mm en 8 h, lac à 772,95 m", "162.5 mm in 8 h, lake at 772.95 m"))}
    base = d.img("domain.webp", 1400, 1000, T("", ""), "base")

    def alt(s):
        a = areas["scenarios"][s]["km2_at_or_above_m"]
        return T(f"Hauteur d’eau maximale modélisée, {s.upper()} : {n(a['0.1'], 1)} km² à 0,1 m ou plus, surtout la plaine nord, le bord du lac et les abords des rivières.",
                 f"Highest modelled water depth, {s.upper()}: {n(a['0.1'], 1)} km² at 0.1 m or more, mostly the northern plain, the lake shore and the river banks.")
    thumbs = "".join(
        f'<button type="button" data-value="{s}" aria-pressed="{"true" if s == "s2" else "false"}"><span class="map" style="display:block;aspect-ratio:7/5">{base}{d.img(f"depth-{s}.webp", 1400, 1000, alt(s))}</span><b>{s.upper()}</b><small>{d.m(t)}</small></button>'
        for s, (_, t) in storms.items())
    big = ('<div class="map depth" style="aspect-ratio:7/5">' + base + d.img("depth-s2.webp", 1400, 1000, alt("s2"), "layer", attrs=' data-layer="s2"')
           + "".join(f'<img data-layer="{s}" data-src="/docs/method/img/depth-{s}.webp" width="1400" height="1000" class="layer" alt="{d.plain(alt(s))}" hidden>' for s in ("s1", "s3")) + line
           + "".join(f'<span class="t {c}" style="left:{x}%;top:{y}%">{d.t(t)}</span>' for t, x, y, c in ((T("Lac Tanganyika", "Lake Tanganyika"), 33, 74, "w"), ("Gatumba", 23.1, 42.4, "minor"), ("Buterere", 55, 39, "minor"), (T("Centre-ville", "City centre"), 71.5, 72, "minor")))
           + '<div class="scale" style="width:17.86%">5 km</div></div>')
    facts = "".join(
        f'<dl class="facts" data-for="{s}"{"" if s == "s2" else " hidden"}>' + "".join(f"<div><dt>{d.m(k)}</dt><dd>{v}</dd></div>" for k, v in (
            (T("Calcul", "Run"), f"<code>{run}</code>"), (T("0,1 m ou plus", "0.1 m or more"), n(areas["scenarios"][s]["km2_at_or_above_m"]["0.1"], 1) + " km²"), (T("0,5 m ou plus", "0.5 m or more"), n(areas["scenarios"][s]["km2_at_or_above_m"]["0.5"], 1) + " km²"), (T("1,5 m ou plus", "1.5 m or more"), n(areas["scenarios"][s]["km2_at_or_above_m"]["1.5"], 1) + " km²"))) + "</dl>"
        for s, (run, _) in storms.items())
    depth = (f'<div class="thumbs pick" role="group" aria-label="{d.plain(T("Choisir le scénario", "Choose the scenario"))}">{thumbs}</div>{big}<div class="bar low legend">{depth_legend(d)}'
             f'<label class="needs-js" hidden style="flex:1 1 180px">{d.m(T("Transparence de l’eau", "Opacity of the water"))}<input class="fade" type="range" min="10" max="100" value="100"></label></div>'
             f'<p class="note read needs-js" hidden style="margin:0;padding:0 14px 6px;font-variant-numeric:tabular-nums">{d.m(T("Passez sur la carte pour lire la position et la classe de hauteur.", "Move over the map to read the position and the depth class."))}</p>{facts}')
    colours = ("#0084b4", "#c2571a", "#8a3f8f")
    short = {"bridge-ntahangwa-rn5": T("Pont de la Ntahangwa, RN5 (accès)", "Ntahangwa bridge, RN5 (approach)"), "osm-area-784474638": T("Centre de santé Buterere II", "Buterere II health centre"), "osm-area-189031328": T("Lycée du Saint-Esprit", "Lycée du Saint-Esprit (school)")}
    rainx = [T("heures après le début de la pluie", "hours after rain starts"), 0, 24]
    time = (d.chart({"title": T("Pluie modélisée pendant S2", "Modelled rain during S2"), "x": rainx, "y": [T("Pluie, mm/h", "Rain, mm/h"), 0, 50], "h": 130, "dx": 1, "d": 1, "xu": "h", "yu": "mm/h", "s": [{"n": T("pluie", "rain"), "c": "#566176", "x0": 0, "dx": 0.5, "v": places["rain_mmh_every_30min"][:49], "step": True, "area": True}]})
            + d.chart({"title": T("Hauteur d’eau modélisée à trois lieux pendant S2", "Modelled water depth at three places during S2"), "x": rainx, "y": [T("Hauteur d’eau, m", "Water depth, m"), 0, 1], "h": 280, "dx": 1, "d": 2, "xu": "h", "yu": "m",
                       "s": [{"n": short[p["id"]], "c": c, "x0": 0, "dx": 0.5, "v": [round(v, 3) for v in p["depth_m"][:49]]} for p, c in zip(places["places"], colours)], "ref": [{"y": 0.5, "n": T("0,5 m : au genou", "0.5 m: knee height")}]})
            + '<div class="bar low legend">' + "".join(f'<span><i class="l" style="background:{c}"></i>{d.m(short[p["id"]])}, max. {n(p["peak_m"], 2)} m</span>' for p, c in zip(places["places"], colours)) + "</div>")
    values = d.table([T("Heure", "Hour"), *[short[p["id"]] for p in places["places"]]], [[str(h)] + [n(p["depth_m"][h * 2], 2) for p in places["places"]] for h in range(0, 25, 2)], caption=T("Hauteur d’eau modélisée, m", "Modelled water depth, m"))
    runs = {r["run_id"]: r for r in matrix["runs"]}
    names = {"mean": T("Lac moyen, 769,89 m", "Mean lake, 769.89 m"), "2024": T("Lac de 2024, 772,50 m", "2024 lake, 772.50 m"), "high": T("Lac haut, 772,95 m", "High lake, 772.95 m"),
             "normal": T("Rusizi normale, 294 m³/s", "Normal Rusizi, 294 m³/s"), "annual_max": T("Pic annuel, 551 m³/s", "Yearly peak, 551 m³/s"), "record": T("Record, 1 025 m³/s", "Record, 1,025 m³/s"),
             "r0": T("Sans pluie", "No rain"), "r10": T("64,6 mm (S1)", "64.6 mm (S1)"), "r100": T("100,4 mm (S2)", "100.4 mm (S2)")}

    def shade(v):
        return f"color-mix(in srgb,#0a5c8a {min(100, v)}%,#eef5f9)"
    rows = ""
    for lake in ("mean", "2024", "high"):
        for k, flow in enumerate(("normal", "annual_max", "record")):
            rows += "<tr>" + (f'<th scope="rowgroup" rowspan="3">{d.m(names[lake])}</th>' if not k else "") + f'<th scope="row">{d.m(names[flow])}</th>' + "".join(
                (lambda i, v: f'<td data-run="{i}" class="{"dark" if v > 58 else ""}{" on" if i == S2 else ""}" style="background:{shade(v)}">{n(v, 1)}</td>')(f"ow_{lake}_{flow}_{rain}", runs[f"ow_{lake}_{flow}_{rain}"]["wet_km2"]) for rain in ("r0", "r10", "r100")) + "</tr>"
    heat = (f'<div class="scroll"><table class="heat"><caption>{d.m(T("Surface inondée modélisée à 0,15 m ou plus, km², Burundi, lac exclu", "Modelled flooded area at 0.15 m or more, km², Burundi, lake excluded"))}</caption><thead><tr><th scope="col">{d.m(T("Lac", "Lake"))}</th><th scope="col">Rusizi</th>'
            + "".join(f'<th scope="col">{d.m(names[r])}</th>' for r in ("r0", "r10", "r100")) + f"</tr></thead><tbody>{rows}</tbody></table></div>")

    def select(name, label, keys, chosen):
        return f'<label>{d.m(label)}<select name="{name}">' + "".join(f'<option value="{k}"{" selected" if k == chosen else ""}>{escape(d.t(names[k]))}</option>' for k in keys) + "</select></label>"
    explorer = (f'<div data-tool="matrix" class="sheet">{heat}<div class="needs-js" hidden style="border-top:1px solid var(--line)"><form>' + select("lake", T("Lac", "Lake"), ("mean", "2024", "high"), "2024") + select("rusizi", "Rusizi", ("normal", "annual_max", "record"), "normal") + select("rain", T("Pluie", "Rain"), ("r0", "r10", "r100"), "r100") + '</form><dl class="facts">'
                + "".join(f"<div><dt>{d.m(k)}</dt><dd>{v}</dd></div>" for k, v in ((T("Calcul", "Run"), f'<code data-out="run">{S2}</code>'), (T("Surface inondée", "Flooded area"), d.out("km2", "km²")), (T("dont plaine de Gatumba", "of which Gatumba plain"), d.out("plain", "km²")), (T("Écart avec S2", "Difference from S2"), d.out("diff", "km²")),
                                                                              (T("Bâtiments à 0,5 m ou plus", "Buildings at 0.5 m or more"), d.out("b05")), (T("Évolution dans les 6 dernières heures", "Change in the last 6 hours"), d.out("late", "%")))) + "</dl></div></div>")
    x = exposure["runs"]
    counts = d.table([T("Modélisé", "Modelled"), "S1", "S2", "S3"], [
        [T("Bâtiments à 0,1 m ou plus", "Buildings at 0.1 m or more")] + [n(x[r]["buildings_ge_0p1m"]) for r in (S1, S2, S3)],
        [T("Bâtiments à 0,5 m ou plus", "Buildings at 0.5 m or more")] + [n(x[r]["buildings_ge_0p5m"]) for r in (S1, S2, S3)],
        [T("Bâtiments à 1,5 m ou plus", "Buildings at 1.5 m or more")] + [n(x[r]["buildings_ge_1p5m"]) for r in (S1, S2, S3)],
        [T("Habitants des bâtiments à 0,5 m ou plus, environ", "People in buildings at 0.5 m or more, about")] + [n(x[r]["people_ge_0p5m_rounded"]) for r in (S1, S2, S3)]])
    return (
        d.p("Un scénario répond à une question : « et si ? ». Et s’il tombait 100 mm en six heures alors que le lac est à son niveau de 2024 ? Trois pluies servent de repères ; 27 combinaisons montrent ce qui change quand le lac, la Rusizi ou la pluie change.",
            "A scenario answers one question: “what if?”. What if 100 mm fell in six hours with the lake at its 2024 level? Three storms serve as markers; 27 combinations show what changes when the lake, the Rusizi or the rain changes.")
        + d.figure("depths", depth, T("Hauteur d’eau maximale modélisée pour S1, S2 et S3, à la même échelle et avec la même légende. Chaque point montre son propre maximum, atteint à des moments différents. Le lac et la rive congolaise ne sont pas publiés. Fond : Copernicus GLO-30.",
                                      "Highest modelled water depth for S1, S2 and S3, at the same scale and with the same legend. Each point shows its own maximum, reached at different times. The lake and the Congolese bank are not published. Base: Copernicus GLO-30."),
                   [(T("Calculs", "Runs"), f"`{S1}`, `{S2}`, `{S3}`"), (T("Grille affichée", "Grid shown"), T("20 m, valeur la plus haute", "20 m, highest value")), SCRIPT, (T("Données", "Data"), files("depth-areas.json"))], tool="depth")
        + sec(d, "three", "Les trois pluies", "The three storms", d.table([T("Scénario", "Scenario"), T("Pluie", "Rain"), T("Lac (EGM2008)", "Lake (EGM2008)"), "Rusizi", T("Surface à 0,15 m ou plus", "Area at 0.15 m or more")], [
            [T("**S1**, pluie fréquente", "**S1**, frequent storm"), T("64,6 mm en 6 h", "64.6 mm in 6 h"), f"{n(772.5, 2)} m", f"{n(294.1, 1)} m³/s", f"{n(areas['scenarios']['s1']['km2_at_or_above_m']['0.15'], 1)} km²"],
            [T("**S2**, pluie forte", "**S2**, severe storm"), T("100,4 mm en 6 h", "100.4 mm in 6 h"), f"{n(772.5, 2)} m", f"{n(294.1, 1)} m³/s", f"{n(areas['scenarios']['s2']['km2_at_or_above_m']['0.15'], 1)} km²"],
            [T("**S3**, lac haut et pluie longue", "**S3**, high lake and long rain"), T("162,5 mm en 8 h", "162.5 mm in 8 h"), f"{n(772.95, 2)} m", f"{n(294.1, 1)} m³/s", f"{n(areas['scenarios']['s3']['km2_at_or_above_m']['0.15'], 1)} km²"]])
            + d.p("La chance par an décrit la pluie seule, pas l’inondation. S3 inonde la plus grande surface, mais sa pluie est étalée : certains lieux sont plus profonds en S2. Lisez les trois.", "The yearly chance describes the rain alone, not the flood. S3 floods the largest area, but its rain is spread out: some places are deeper in S2. Read all three."))
        + sec(d, "clock", "L’eau heure par heure", "The water hour by hour", d.figure("time", time, T("Hauteur d’eau modélisée à trois lieux nommés pendant S2, et la pluie qui tombe. La valeur est celle du point le plus profond du modèle à chaque lieu, toutes les 30 minutes. Lieux : OpenStreetMap.",
                "Modelled water depth at three named places during S2, and the rain falling. The value is that of the deepest model point at each place, every 30 minutes. Places: OpenStreetMap."),
                [(T("Calcul", "Run"), f"`{S2}` (S2)"), (T("Pas affiché", "Step shown"), "30 min"), SCRIPT, (T("Données", "Data"), files("places-s2.json"))])
            + d.more("Lire les hauteurs dans un tableau", "Read the depths in a table", values))
        + sec(d, "matrix", "Les 27 combinaisons", "The 27 combinations",
              d.p("Trois niveaux du lac, trois débits de la Rusizi et trois pluies donnent 27 calculs complets. Rien n’est interpolé : chaque case est un calcul SFINCS. S1 et S2 sont deux de ces cases.", "Three lake levels, three Rusizi flows and three rains give 27 full runs. Nothing is interpolated: each cell is one SFINCS run. S1 and S2 are two of these cells.")
              + explorer
              + d.p(f"La pluie commande : de S1 à S2, la surface passe de {n(runs[S1]['wet_km2'], 1)} à {n(runs[S2]['wet_km2'], 1)} km². Le lac et la Rusizi agissent surtout sur la plaine de Gatumba. Dans un cas, lac moyen et pic annuel de la Rusizi sans pluie, l’eau s’étendait encore à la fin du calcul (+11,5 % en 6 heures) : sa surface finale serait plus grande.",
                    f"Rain is in command: from S1 to S2, the area grows from {n(runs[S1]['wet_km2'], 1)} to {n(runs[S2]['wet_km2'], 1)} km². The lake and the Rusizi act mostly on the Gatumba plain. In one case, mean lake and yearly Rusizi peak without rain, water was still spreading when the run ended (+11.5 % in 6 hours): its final area would be larger."))
        + sec(d, "buildings", "De l’eau aux bâtiments", "From water to buildings",
              d.eq("depth", r"h_b = \max(\zeta_{\name{max}} - z_g)", T("La hauteur d’eau d’un bâtiment est la plus forte valeur modélisée sous son emprise.", "The depth of a building is the highest modelled value under its footprint."), [("h_b", T("hauteur d’eau du bâtiment $b$, m", "water depth of building $b$, m")), (r"\zeta_{\name{max}}", T("niveau maximal de la cellule de 20 m, m", "highest level of the 20 m cell, m")), ("z_g", T("sol du modèle à 10 m, m", "ground of the model at 10 m, m"))],
                   T("Maximum sur les pixels de 10 m touchés par l’emprise, lac exclu. Classes : moins de 0,1 m, 0,1 à 0,5 m, 0,5 à 1,5 m, 1,5 m et plus.", "Maximum over the 10 m pixels touched by the footprint, lake excluded. Classes: under 0.1 m, 0.1 to 0.5 m, 0.5 to 1.5 m, 1.5 m and above."))
              + d.p(f"Le jumeau compte {n(exposure['buildings_total'])} bâtiments au Burundi. Les données ouvertes en oublient dans les îlots denses : ces nombres sont des minimums.", f"The twin counts {n(exposure['buildings_total'])} buildings in Burundi. Open data misses some in dense blocks: these counts are lower bounds.") + counts)
        + sec(d, "people", "Des bâtiments aux habitants", "From buildings to people",
              d.p("WorldPop donne un nombre d’habitants par carré d’environ 93 m, pas par maison. On partage donc les habitants de chaque carré entre ses bâtiments, selon leur surface de plancher.", "WorldPop gives a number of people per square of about 93 m, not per house. So the people of each square are shared among its buildings, by floor area.")
              + d.eq("people", r"N_b = N_k \frac{B_b e_b}{\sum_{j \, \text{in~}k} B_j e_j}".replace(r"j \, \text{in~}k", "j") , T("Un bâtiment qui a le quart des planchers du carré reçoit le quart de ses habitants.", "A building with a quarter of the floor area in the square gets a quarter of its people."),
                     [("N_b", T("habitants attribués au bâtiment $b$", "people given to building $b$")), ("N_k", T("habitants du carré WorldPop $k$", "people in WorldPop square $k$")), ("B_b", T("surface au sol, m²", "footprint, m²")), ("e_b", T("étages : hauteur / 3 m, arrondi, de 1 à 10", "storeys: height / 3 m, rounded, 1 to 10")), ("j", T("tous les bâtiments du carré $k$", "all buildings in square $k$"))],
                     T("Une hauteur manquante compte pour un étage. 2,9 % des habitants vivent dans des carrés sans bâtiment connu et ne sont pas attribués. Total attribué : environ 1,29 million.", "A missing height counts as one storey. 2.9 % of people live in squares with no known building and are not allocated. Total allocated: about 1.29 million."))
              + d.p("Les habitants ne sont jamais publiés par bâtiment, seulement par hexagone ou par quartier, et arrondis.", "People are never published per building, only per hexagon or neighbourhood, and rounded."))
        + sec(d, "priority", "Où regarder d’abord", "Where to look first",
              d.eq("priority", r"R_c = N_c (0.5 + 0.5 f_c)", T("Un hexagone monte dans le classement s’il compte beaucoup d’habitants en eau profonde, et s’il est touché dans plusieurs scénarios.", "A hexagon rises in the ranking if many people there are in deep water, and if several scenarios reach it."),
                   [("R_c", T("score de l’hexagone $c$, converti en rang de 0 à 1", "score of hexagon $c$, turned into a rank from 0 to 1")), ("N_c", T("habitants des bâtiments à 0,5 m ou plus en S2", "people in buildings at 0.5 m or more in S2")), ("f_c", T("part de S1, S2 et S3 qui y touchent un bâtiment à 0,5 m, de 0 à 1", "share of S1, S2 and S3 that reach a building there at 0.5 m, 0 to 1"))],
                   T("Hexagones H3 de résolution 9, environ 0,1 km². Le rang dit où regarder, pas où agir.", "H3 hexagons at resolution 9, about 0.1 km². The rank says where to look, not where to act.")))
        + sec(d, "limits", "Limites", "Limits", d.p("Les surfaces inondées sont plutôt hautes et les comptes de bâtiments plutôt bas. Le débit de la Rusizi est une valeur haute, et sa crue coïncide toujours avec la pluie, ce qui n’arrive pas forcément. Le modèle n’est pas encore calibré : comparez les scénarios entre eux plutôt que de retenir un chiffre seul.",
                                                           "Flooded areas lean high and building counts lean low. The Rusizi flow is an upper value, and its flood always meets the storm, which need not happen. The model is not yet calibrated: compare scenarios with each other rather than quoting one number alone.")))


def evaluation(d):
    n = d.num
    ev = load("evaluation.json")
    row = next(r for r in ev["scores"] if r["area"] == "hull" and r["tolerance_m"] == 0 and r["twin_threshold_m"] == 0.15)
    box = next(r for r in ev["scores"] if r["area"] == "box" and r["tolerance_m"] == 0 and r["twin_threshold_m"] == 0.15)
    tol = next(r for r in ev["scores"] if r["area"] == "hull" and r["tolerance_m"] == 20 and r["twin_threshold_m"] == 0.15)

    def csi(r):
        return r["hits"] / (r["hits"] + r["misses"] + r["false_alarms"])
    scores = {"csi": csi(row), "hit": row["hits"] / (row["hits"] + row["misses"]), "far": row["false_alarms"] / (row["hits"] + row["false_alarms"])}
    l, t, r, b = ev["base_crop_pct"]
    style = f"position:absolute;inset:auto;width:{1e4 / (r - l):.2f}%;height:{1e4 / (b - t):.2f}%;left:{-l / (r - l) * 100:.2f}%;top:{-t / (b - t) * 100:.2f}%;max-width:none"
    m = ('<div class="map" style="aspect-ratio:1620/1860;max-width:660px;margin:auto">' + d.img("domain.webp", 1400, 1000, T("", ""), attrs=f' style="{style}"')
         + d.img("agreement.webp", 1620, 1860, T("Carte d’accord entre le jumeau et EMSN191. Les deux modèles s’accordent sur la plaine nord et le bord du lac ; les zones en plus du jumeau suivent les rivières et la plaine, celles en moins sont dispersées.", "Agreement map between the twin and EMSN191. Both models agree on the northern plain and the lake shore; the twin’s extra areas follow rivers and the plain, its missing areas are scattered."), "layer")
         + f'<canvas hidden aria-hidden="true"></canvas><svg class="over" viewBox="0 0 {ev["map_size"][0]} {ev["map_size"][1]}" aria-hidden="true"><path d="{ev["hull"]}" fill="none" stroke="#0b1628" stroke-width="5" stroke-dasharray="18 12"/></svg><div class="scale" style="width:{2000 / 162:.2f}%">2 km</div></div>')
    kinds = ((HIT, "hits", T("accord : inondé dans les deux", "hit: flooded in both")), (MISS, "misses", T("manqué : EMSN191 seulement", "miss: EMSN191 only")), (FALSE, "false_alarms", T("en plus : jumeau seulement", "false alarm: twin only")))
    boxes = "".join(f'<label class="needs-js" hidden><input type="checkbox" data-class="{k}" checked> <i style="background:{c}"></i>{d.m(txt)}</label>' for c, k, txt in kinds)
    static = "".join(f'<span class="nojs"><i style="background:{c}"></i>{d.m(txt)}</span>' for c, _, txt in kinds)

    def bar(key, label):
        return f'<div data-bar="{key}" style="--v:{scores[key]:.3f}"><span>{d.m(label)}</span><i></i>{d.out(key, "", n(scores[key], 3))}</div>'
    body = (f'<div class="bar legend">{boxes}{static}</div>{m}'
            f'<form class="needs-js" hidden style="border-top:1px solid var(--line)"><label>{d.m(T("Seuil du jumeau :", "Twin threshold:"))} {d.out("thr", "m", n(.15, 2))}<input type="range" name="thr" min="0" max="9" step="1" value="2"></label>'
            f'<label>{d.m(T("Tolérance de position", "Position tolerance"))}<select name="tol"><option value="0">{d.t(T("aucune", "none"))}</option><option value="10">10 m</option><option value="20">20 m</option><option value="30">30 m</option></select></label>'
            f'<label>{d.m(T("Zone comptée", "Area counted"))}<select name="area"><option value="hull">{d.t(T("autour de la crue EMSN191", "around the EMSN191 flood"))}</option><option value="box">{d.t(T("tout le cadre commun", "the whole shared frame"))}</option></select></label></form>'
            f'<div class="pair" style="border-top:1px solid var(--line)"><div class="scores">{bar("csi", T("Recouvrement, CSI", "Overlap, CSI"))}{bar("hit", T("Détection, HR", "Hit rate, HR"))}{bar("far", T("Fausses alarmes, FAR", "False alarms, FAR"))}</div>'
            f'<div><table class="quad"><caption>{d.m(T("Cellules de 10 m", "10 m cells"))}</caption><thead><tr><th></th><th scope="col">{d.m(T("EMSN191 inondé", "EMSN191 flooded"))}</th><th scope="col">{d.m(T("EMSN191 sec", "EMSN191 dry"))}</th></tr></thead><tbody>'
            f'<tr><th scope="row">{d.m(T("Jumeau inondé", "Twin flooded"))}</th><td data-l="{d.plain(T("EMSN191 inondé", "EMSN191 flooded"))}">{d.out("hits", "", n(row["hits"]))}</td><td data-l="{d.plain(T("EMSN191 sec", "EMSN191 dry"))}">{d.out("fa", "", n(row["false_alarms"]))}</td></tr>'
            f'<tr><th scope="row">{d.m(T("Jumeau sec", "Twin dry"))}</th><td data-l="{d.plain(T("EMSN191 inondé", "EMSN191 flooded"))}">{d.out("misses", "", n(row["misses"]))}</td><td data-l="{d.plain(T("EMSN191 sec", "EMSN191 dry"))}">{d.out("dry", "", n(row["correct_dry"]))}</td></tr></tbody></table></div></div>'
            '<p class="check needs-js" role="status" hidden></p>')
    H, M, F = ("H", T("accords : cellules inondées dans les deux modèles", "hits: cells flooded in both models")), ("M", T("manqués : cellules inondées dans EMSN191 seulement", "misses: cells flooded in EMSN191 only")), ("F_a", T("en plus : cellules inondées dans le jumeau seulement", "false alarms: cells flooded in the twin only"))
    h, mi, fa = row["hits"], row["misses"], row["false_alarms"]
    return (
        d.p("Un modèle se juge en le comparant à autre chose que lui-même. L’idéal serait une vraie crue, mesurée. En attendant, on peut faire trois choses : comparer avec un autre modèle, changer les hypothèses pour voir ce qui bouge, et dire quelles mesures manquent.",
            "A model is judged by comparing it with something other than itself. Ideally that is a real, measured flood. Until then, three things can be done: compare it with another model, change the assumptions to see what moves, and say which measurements are missing.")
        + d.figure("benchmark", body, T("**Modèle contre modèle.** Accord entre le scénario S3 du jumeau et l’étendue modélisée du scénario 4 de Copernicus EMSN191, à 0,15 m. Aucune observation n’entre dans cette carte. Trait pointillé : zone comptée. Source : Copernicus Emergency Management Service, EMSN191 ; fond Copernicus GLO-30.",
                                                "**Model against model.** Agreement between the twin’s scenario S3 and the modelled extent of Copernicus EMSN191 scenario 4, at 0.15 m. No observation enters this map. Dashed line: area counted. Source: Copernicus Emergency Management Service, EMSN191; base Copernicus GLO-30."),
                   [(T("Calcul", "Run"), f"`{S3}` (S3)"), (T("Cellules", "Cells"), "10 m"), SCRIPT, (T("Données", "Data"), files("evaluation.json"))], tool="agreement")
        + sec(d, "scores", "Trois scores", "Three scores",
              d.p("Chaque cellule tombe dans une des quatre cases du tableau. Les trois scores en sont tirés, et aucun ne compte les cellules sèches dans les deux modèles : elles sont si nombreuses qu’elles rendraient n’importe quelle carte flatteuse.", "Each cell falls in one of the four boxes of the table. The three scores come from it, and none counts the cells that are dry in both models: there are so many that they would flatter any map.")
              + d.eq("csi", r"\name{CSI} = \frac{H}{H + M + F_a}", T(f"Parmi toutes les cellules inondées quelque part, la part où les deux modèles sont d’accord. Ici : {n(h)} / ({n(h)} + {n(mi)} + {n(fa)}) = **{n(scores['csi'], 3)}**.", f"Of all cells flooded in either model, the share where both agree. Here: {n(h)} / ({n(h)} + {n(mi)} + {n(fa)}) = **{n(scores['csi'], 3)}**."), [H, M, F, (r"\name{CSI}", T("indice de recouvrement, de 0 à 1 ; 1 est parfait", "critical success index, 0 to 1; 1 is perfect"))], T("{ref:csi}.", "{ref:csi}."))
              + d.eq("hit", r"\name{HR} = \frac{H}{H + M}", T(f"La part de la crue EMSN191 que le jumeau retrouve : **{n(scores['hit'], 3)}**.", f"The share of the EMSN191 flood that the twin finds: **{n(scores['hit'], 3)}**."), [(r"\name{HR}", T("taux de détection, de 0 à 1", "hit rate, 0 to 1"))])
              + d.eq("far", r"\name{FAR} = \frac{F_a}{H + F_a}", T(f"La part de la crue du jumeau qui n’est pas dans EMSN191 : **{n(scores['far'], 3)}**.", f"The share of the twin’s flood that is not in EMSN191: **{n(scores['far'], 3)}**."), [(r"\name{FAR}", T("proportion de fausses alarmes, de 0 à 1 ; 0 est parfait", "false-alarm ratio, 0 to 1; 0 is perfect"))])
              + d.p(f"Le jumeau inonde environ 13 % de surface en plus. Si l’on accepte un décalage de 20 m, soit une cellule, le recouvrement monte à {n(csi(tol), 3)} : une bonne partie des écarts est au bord des zones. Sur tout le cadre commun, il descend à {n(csi(box), 3)}.",
                    f"The twin floods about 13 % more area. If a shift of 20 m, one cell, is accepted, the overlap rises to {n(csi(tol), 3)}: much of the difference lies at the edges. Over the whole shared frame, it falls to {n(csi(box), 3)}."))
        + sec(d, "emsn", "Ce que vaut EMSN191 comme repère", "What EMSN191 is worth as a reference",
              d.table([T("", ""), T("Jumeau, S3", "Twin, S3"), "EMSN191, scénario 4" if d.lang == "fr" else "EMSN191, scenario 4"], [
                  [T("Solveur", "Solver"), "SFINCS 2.5.0", "HEC-RAS 6.4.1"], [T("Relief", "Terrain"), "Copernicus GLO-30", "WorldDEM Neo, 5 m"], [T("Pluie", "Rain"), T("162,5 mm en 8 h", "162.5 mm in 8 h"), T("la même", "the same")],
                  [T("Lac", "Lake"), T("772,95 m", "772.95 m"), T("le même", "the same")], [T("Rivières", "Rivers"), T("35 hydrogrammes du projet", "35 hydrographs of the project"), T("débits GloFAS à 500 ans", "500-year GloFAS flows")], [T("Calé sur une crue mesurée", "Fitted to a measured flood"), T("non", "no"), T("non, d’après sa notice", "no, according to its report")]])
              + d.p("Les deux modèles sont séparés, mais partagent des données d’entrée : la pluie et le niveau du lac. Leur accord dit qu’ils racontent une histoire proche. Il ne dit pas que cette histoire est arrivée.", "The two models are separate but share some inputs: the rain and the lake level. Their agreement says that they tell a similar story. It does not say that the story happened.")
              + d.p("Le satellite Sentinel-1 ne peut pas trancher : en 2024, il n’a vu que 0,04 km² d’eau de crue dans le domaine, surtout au bord du lac. Une averse en ville se retire avant son passage.", "The Sentinel-1 satellite cannot settle it: in 2024 it saw only 0.04 km² of flood water in the domain, mostly along the lake. Storm water in the city drains before it passes."))
        + sec(d, "sensitivity", "Ce que changent les débits des rivières", "What river flows change",
              d.p("Pour S2, sur le carré de 20 × 20 km des premières versions, la surface à 0,15 m ou plus dépend de la façon dont les rivières arrivent :", "For S2, over the 20 × 20 km square of the first releases, the area at 0.15 m or more depends on how the rivers arrive:")
              + d.table([T("Hypothèse", "Assumption"), T("Surface modélisée", "Modelled area"), T("Calcul", "Run")], [
                  [T("Bassins plus lents", "Slower basins"), f"{n(50.8, 1)} km²", "`r20_s2_low_full`"], [T("Valeur médiane, version publiée", "Middle value, published version"), f"**{n(61.5, 1)} km²**", f"`{S2}`"],
                  [T("Toutes les pointes en même temps, sans réseau de drainage", "All peaks at once, without the drainage network"), f"{n(83.4, 1)} km²", "`glo30morph_rain100_lake2024_clean`"]])
              + d.p("L’écart, de 50,8 à 83,4 km², est plus grand que celui entre S1 et S2 sur la même zone (38,5 et 61,5 km²). Mesurer le débit des rivières est donc le premier gain possible. La dernière ligne change deux choses à la fois ; elle borne le problème, elle n’isole pas une cause.", "The spread, from 50.8 to 83.4 km², is wider than the gap between S1 and S2 over the same area (38.5 and 61.5 km²). So measuring river flow is the first gain to be had. The last row changes two things at once; it bounds the problem, it does not isolate a cause."))
        + sec(d, "calibration", "Ce qu’il faut pour calibrer", "What calibration needs",
              d.p("Le modèle n’est pas encore calibré sur des crues mesurées, car ces mesures ne sont pas disponibles. Voici ce qui permettrait de le faire, dans l’ordre du gain attendu.", "The model is not yet calibrated against measured floods, because those measurements are not available. Here is what would allow it, in order of expected gain.")
              + d.table([T("Mesure", "Measurement"), T("Aujourd’hui", "Today"), T("Ce qu’elle permettrait", "What it would allow")], [
                  [T("Débit ou niveau d’une rivière pendant une crue", "Flow or level of a river during a flood"), T("non disponible", "not available"), T("régler le numéro de courbe et le temps de concentration, {eq:runoff} à {eq:tc}", "set the curve number and the time of concentration, {eq:runoff} to {eq:tc}")],
                  [T("Traces de crue datées, avec leur hauteur", "Dated flood marks, with their height"), T("non disponible", "not available"), T("vérifier la hauteur d’eau et la rugosité", "check water depth and roughness")],
                  [T("Pluie d’un pluviomètre pour la même averse", "Rain gauge record of the same storm"), T("non disponible dans le projet", "not available in the project"), T("remplacer ERA5 pour cette averse", "replace ERA5 for that storm")],
                  [T("Sections mesurées des canaux et caniveaux", "Measured sections of channels and drains"), T("non disponible", "not available"), T("remplacer les tailles supposées", "replace the assumed sizes")],
                  [T("Levé lidar ou drone", "Lidar or drone survey"), T("non disponible", "not available"), T("retrouver les rues et les berges", "resolve streets and banks")]])
              + d.p("La méthode serait simple : régler quelques paramètres sur une crue, puis vérifier le résultat sur une autre crue que le modèle n’a jamais vue. Une photo de trace de crue avec sa date et son lieu est déjà utile : [support@servunt.com](mailto:support@servunt.com).", "The method would be simple: set a few parameters on one flood, then check the result on another that the model has never seen. A photo of a flood mark with its date and place already helps: [support@servunt.com](mailto:support@servunt.com)."))
        + sec(d, "unet", "Le réseau de neurones U-Net", "The U-Net neural network", d.p("Un réseau U-Net avait été entraîné pour imiter une version antérieure du modèle, faite sur le relief FABDEM. Il est désactivé. Il doit être réentraîné sur les calculs actuels avant tout usage.", "A U-Net network had been trained to imitate an earlier version of the model, built on FABDEM terrain. It is switched off. It has to be retrained on the current runs before any use.")))


def twin(d):
    stages = ((1, "block-1-ground.webp", T("Le sol", "The ground"), T("Le relief lu par le modèle à 5 m, avec les lits creusés. Une courbe de niveau par mètre, de 773 à 783 m.", "The 5 m terrain the model reads, with the channels cut in. One contour line per metre, from 773 to 783 m."), T("Bloc de terrain en trois dimensions, sans bâtiment, traversé par le lit de la Ntahangwa.", "Three-dimensional block of terrain without buildings, crossed by the bed of the Ntahangwa.")),
              (2, "block-2-buildings.webp", T("Les bâtiments", "The buildings"), T("480 emprises OpenStreetMap et Google Open Buildings, élevées à leur hauteur estimée.", "480 footprints from OpenStreetMap and Google Open Buildings, raised to their estimated height."), T("Le même bloc avec 480 bâtiments gris posés sur le sol.", "The same block with 480 grey buildings standing on the ground.")),
              (3, "block-3-flood.webp", T("L’eau", "The water"), T("L’eau maximale modélisée de S2. 254 des 480 bâtiments sont à 0,1 m ou plus ; 75 à 0,5 m ou plus.", "The highest modelled water of S2. 254 of the 480 buildings are at 0.1 m or more; 75 at 0.5 m or more."), T("Le même bloc inondé : l’eau suit la rivière et s’étale ; les bâtiments touchés sont jaunes, orange ou rouges.", "The same block flooded: water follows the river and spreads; the buildings it reaches are yellow, orange or red.")))
    picks = "".join(f'<button type="button" data-value="{i}" aria-pressed="{"true" if i == 3 else "false"}">{i} · {d.m(t)}</button>' for i, _, t, _, _ in stages)
    body = (f'<div class="bar pick needs-js" role="group" aria-label="{d.plain(T("Étape", "Step"))}" hidden>{picks}</div><div class="stages">' + "".join(f'<div data-stage="{i}">{d.img(f, 1200, 720, a)}<p><b>{i}. {d.m(t)}.</b> {d.m(c)}</p></div>' for i, f, t, c, a in stages)
            + f'</div><div class="bar low legend">{depth_legend(d)}<span><i style="background:#dfe1e5;border:1px solid #9aa6b8"></i>{d.m(T("bâtiment à moins de 0,1 m", "building under 0.1 m"))}</span></div>')
    layers = d.table([T("Couche SIG", "GIS layer"), T("Dans la ville web", "In the web city"), "Blender"], [
        [T("Relief", "Terrain"), T("maillage du domaine, sol publié", "mesh of the domain, published ground"), T("maillage du domaine, prolongé par les collines", "mesh of the domain, extended by the hills")],
        [T("Bâtiments", "Buildings"), T("emprises élevées à leur hauteur", "footprints raised to their height"), T("les mêmes emprises", "the same footprints")],
        [T("Hauteur d’eau", "Water depth"), T("une grille de 1400 × 1000 toutes les 30 minutes, plus le maximum", "a 1400 × 1000 grid every 30 minutes, plus the maximum"), T("le maximum seulement", "the maximum only")],
        [T("Routes, rivières, arbres", "Roads, rivers, trees"), "OpenStreetMap, Meta / WRI", "OpenStreetMap, Meta / WRI"]])
    return (
        d.p("Une carte de chiffres dit combien. Une ville en trois dimensions dit où : chacun reconnaît son pont, son école, sa rue. Le jumeau 3D n’ajoute aucun calcul ; il montre les résultats de SFINCS sur la forme de la ville.",
            "A map of numbers says how much. A city in three dimensions says where: people recognise their bridge, their school, their street. The 3D twin adds no computation; it shows the SFINCS results on the shape of the city.")
        + d.figure("sequence", body, T("Un même bloc de 1,1 × 0,8 km au pont de la Ntahangwa sur la RN5 (épingle) : le sol, puis les bâtiments, puis l’eau maximale modélisée de S2. Hauteurs non exagérées. Relief : Copernicus GLO-30 corrigé ; bâtiments : OpenStreetMap, Google Open Buildings.",
                                             "The same 1.1 × 0.8 km block at the Ntahangwa bridge on the RN5 (pin): the ground, then the buildings, then the highest modelled water of S2. Heights are not exaggerated. Terrain: corrected Copernicus GLO-30; buildings: OpenStreetMap, Google Open Buildings."),
                   [(T("Calcul", "Run"), f"`{S2}` (S2)"), (T("Centre", "Centre"), "761060 E, 9627180 N"), RENDER, (T("Rendu", "Renderer"), "Blender 5.2.3")], tool="steps")
        + sec(d, "layers", "Des couches à la ville", "From layers to a city",
              d.p("Toutes les couches partagent le même repère, UTM 35 Sud (EPSG:32735), et la même référence de hauteur, EGM2008. C’est ce qui permet de poser l’eau exactement sur le sol. La ville web retire 760 000 m à l’est, 9 630 000 m au nord et 770 m en hauteur, pour que les cartes graphiques gardent leur précision au centimètre.", "All layers share one frame, UTM 35 South (EPSG:32735), and one height reference, EGM2008. That is what lets the water sit exactly on the ground. The web city takes 760,000 m off the easting, 9,630,000 m off the northing and 770 m off the height, so that graphics cards keep centimetre precision.")
              + layers
              + d.p("Dans le navigateur, l’eau est une grille de hauteurs lue par la carte graphique. Entre deux cartes de 30 minutes, l’image passe de l’une à l’autre en douceur ; les valeurs affichées, elles, viennent des cartes calculées.", "In the browser, the water is a grid of depths read by the graphics card. Between two half-hour maps the picture blends smoothly from one to the next; the values shown come from the computed maps.")
              + f'<p><a class="button" href="/?lang={d.lang}&amp;scenario=s2&amp;minute=240&amp;place=bridge-ntahangwa-rn5">{d.m(T("Voir ce pont dans la ville 3D", "See this bridge in the 3D city"))}</a></p>')
        + sec(d, "blender", "Les vues Blender", "The Blender views",
              d.p("Pour les films et les images fixes, la même ville est construite dans Blender. Ces vues utilisent un sol voisin de celui du calcul : le relief GLO-30 abaissé de la hauteur des bâtiments et des arbres, et non par ouverture morphologique. La hauteur d’eau de S2 y est ajoutée au sol.", "For films and stills, the same city is built in Blender. These views use a ground close to that of the runs: GLO-30 lowered by the height of buildings and trees, not by morphological opening. The S2 water depth is added to that ground.")
              + d.figure("overview3d", d.img("blender-overview.webp", 1080, 608, T("Vue aérienne de synthèse de Bujumbura, entre le lac Tanganyika et les collines, sans inondation.", "Computer-made aerial view of Bujumbura, between Lake Tanganyika and the hills, without flooding.")),
                         T("Bujumbura vue du ciel. Aucune inondation n’est montrée ; aucun scénario. Relief : Copernicus GLO-30 ; bâtiments : OpenStreetMap, Google Open Buildings.", "Bujumbura from the air. No flooding is shown; no scenario. Terrain: Copernicus GLO-30; buildings: OpenStreetMap, Google Open Buildings."),
                         [(T("Calcul", "Run"), T("aucun", "none")), (T("Image du", "Still of"), T("30 novembre 2026", "30 November 2026")), RENDER])
              + d.figure("lower", d.img("blender-lower-city.webp", 1080, 608, T("Vue de synthèse du bas de la ville près de l’embouchure de la Ntahangwa, sans inondation.", "Computer-made view of the lower city near the mouth of the Ntahangwa, without flooding.")),
                         T("La basse ville près de l’embouchure de la Ntahangwa. Aucune inondation n’est montrée ; aucun scénario. Mêmes sources.", "The lower city near the mouth of the Ntahangwa. No flooding is shown; no scenario. Same sources."),
                         [(T("Calcul", "Run"), T("aucun", "none")), (T("Image du", "Still of"), T("30 novembre 2026", "30 November 2026")), RENDER])
              + d.figure("lowerflood", d.img("blender-lower-city-s2.webp", 1080, 608, T("La même vue avec l’eau maximale modélisée de S2 : l’eau couvre les abords de la rivière et une partie des rues basses.", "The same view with the highest modelled water of S2: water covers the river banks and part of the low streets.")),
                         T("Le même point de vue avec l’eau maximale modélisée de S2. Chaque point montre son propre maximum : toute cette eau n’est pas présente au même instant. Ce n’est pas une photographie.", "The same viewpoint with the highest modelled water of S2. Each point shows its own maximum: all this water is not there at one moment. This is not a photograph."),
                         [(T("Calcul", "Run"), f"`{S2}` (S2)"), (T("Rendu", "Renderer"), "Blender 5.2.3"), RENDER]))
        + sec(d, "limits", "Limites", "Limits", d.p("La hauteur des bâtiments est estimée par satellite. Les façades et les toits sont simplifiés. Une image réaliste n’est pas une preuve : la seule information nouvelle est la hauteur d’eau, modélisée et pas encore calibrée.", "Building heights are satellite estimates. Façades and roofs are simplified. A realistic picture is not evidence: the only new information is the water depth, which is modelled and not yet calibrated.")))


def reproducibility(d):
    from method_pages import REFS
    n = d.num
    runs = load("runs.json")["runs"]
    keys = ("dx", "dy", "mmax", "nmax", "x0", "y0", "epsg", "alpha", "huthresh", "advection", "viscosity", "coriolis", "tstart", "tstop", "dtmapout", "dthisout")
    inp = "\n".join(f"{k:<10} = {runs[1]['sfincs_inp'][k]}" for k in keys)
    wall = [r["model"]["solver_runtime_s"] / 60 for r in runs]
    run_table = d.table(["", "S1", "S2", "S3"], [
        [T("Identifiant", "Run ID")] + [f"`{r['run_id']}`" for r in runs], [T("Date du calcul", "Date of the run")] + [r["created"] for r in runs],
        [T("Pluie, mm", "Rain, mm")] + [n(r["forcing"]["rain_mm"], 1) for r in runs], [T("Durée de la pluie, h", "Length of the rain, h")] + [n(r["forcing"]["storm_hours"]) for r in runs],
        [T("Lac, m EGM2008", "Lake, m EGM2008")] + [n(r["forcing"]["lake_stage_m_egm2008"], 2) for r in runs], [T("Rusizi, m³/s", "Rusizi, m³/s")] + [n(r["forcing"]["rusizi_m3s"], 1) for r in runs],
        [T("Durée simulée, h", "Simulated time, h")] + [n(r["model"]["sim_hours"]) for r in runs], [T("Pas de temps moyen, s", "Mean time step, s")] + [n(r["model"]["average_dt_s"], 2) for r in runs],
        [T("Temps de calcul, min", "Computing time, min")] + [n(w) for w in wall]])
    command = f"python scripts/flood/run_sfincs_scenario.py {S2} --domain w744 --dem glo30_morph_nosat \\\n  --manning-file 02_processed/vegetation/mannings_n_10m_canopy_measured_nosat_w744.tif \\\n  --res 20 --subgrid-px 4 --inflows central --channels rivers_roads --collectors assumed"
    bib = """@misc{servunt_buja_flood_twin_2026,
  author = {{Servunt Burundi}},
  title  = {Buja Flood Twin: modelled flood scenarios for Bujumbura},
  year   = {2026},
  note   = {Data release v20261217. Modelled with SFINCS 2.5.0},
  url    = {https://buja.servunt.com/docs/en/method/}
}"""
    refs = "".join(f'<li id="ref-{k}">{escape(v["text"], quote=False)} ' + (f'<a href="https://doi.org/{escape(v["doi"].replace("<", "%3C").replace(">", "%3E"))}">doi:{escape(v["doi"], quote=False)}</a>' if v.get("doi") else f'<a href="{v["url"]}">{escape(v["url"])}</a>' if v.get("url") else d.t(T("DOI non disponible.", "DOI not available."))) + "</li>" for k, v in sorted(REFS.items(), key=lambda kv: kv[1]["text"].lower()))
    copy = lambda target: f'<button type="button" class="copy needs-js" data-copy="{target}" hidden>{d.m(T("Copier", "Copy"))}</button>'  # noqa: E731
    down = [("hydrology.json", T("35 bassins, pointes, volumes et hydrogrammes de S1 à S3", "35 basins, peaks, volumes and hydrographs of S1 to S3")), ("drivers.json", T("pluies ERA5, débits de la Rusizi, niveaux du lac", "ERA5 rain, Rusizi flows, lake levels")), ("runs.json", T("réglages complets des trois calculs", "full settings of the three runs")), ("matrix.json", T("surfaces des 27 combinaisons et de S3", "areas of the 27 combinations and S3")),
            ("exposure.json", T("bâtiments touchés dans les 28 calculs, habitants arrondis", "buildings reached in the 28 runs, people rounded")), ("depth-areas.json", T("surfaces par seuil, S1 à S3", "areas by threshold, S1 to S3")), ("places-s2.json", T("hauteur d’eau à trois lieux", "water depth at three places")), ("evaluation.json", T("comparaison EMSN191, 80 réglages", "EMSN191 comparison, 80 settings")), ("terrain-cuts.json", T("trois coupes du relief", "three terrain cuts")), ("subgrid-cell.json", T("une cellule de sous-grille", "one sub-grid cell")), ("figures.json", T("script, calcul et sources de chaque figure", "script, run and sources of each figure"))]
    return (
        d.p("Une recette n’est utile que si quelqu’un d’autre peut la suivre. Cette page donne les ingrédients exacts : les versions, les réglages, les fichiers, les scripts et les références.", "A recipe is only useful if someone else can follow it. This page gives the exact ingredients: versions, settings, files, scripts and references.")
        + sec(d, "runs", "Les trois calculs publiés", "The three published runs", '<div class="scroll">' + run_table + "</div>" + d.p("Les pages publiques lisent la version de données `v20261217`. Les 24 autres combinaisons portent un identifiant de la forme `ow_<lac>_<rusizi>_<pluie>`, visible sur la page {page:scenarios}.", "The public pages read data release `v20261217`. The other 24 combinations have an identifier of the form `ow_<lake>_<rusizi>_<rain>`, shown on the page {page:scenarios}."))
        + sec(d, "versions", "Versions des logiciels", "Software versions", d.table([T("Logiciel", "Software"), "Version", T("Rôle", "Role")], [
            ["SFINCS", "2.5.0 “Hautacam”, 2026.02", T("solveur hydraulique", "hydraulic solver")], ["HydroMT-SFINCS / HydroMT", "2.0.0 / 1.4.1", T("construction du modèle, {ref:hydromt}, {ref:compound}", "model building, {ref:hydromt}, {ref:compound}")], ["Python", "3.11.14", ""], ["NumPy, SciPy, xarray", "2.4.6, 1.17.1, 2026.9.0", T("calcul", "computation")], ["Rasterio, GeoPandas, pyflwdir", "1.4.4, 1.1.4, 0.6.0", T("cartes et routage D8, {ref:d8}", "maps and D8 routing, {ref:d8}")], ["Blender", "5.2.3 LTS", T("rendus 3D", "3D renders")]])
            + d.p("Le solveur vient de l’image Docker `deltares/sfincs-cpu:latest`. Les calculs ont enregistré ce nom et la version 2.5.0 du journal, mais pas l’empreinte de l’image.", "The solver comes from the Docker image `deltares/sfincs-cpu:latest`. The runs recorded that name and version 2.5.0 in the log, but not the digest of the image."))
        + sec(d, "settings", "Réglages de S2", "Settings of S2", copy("#inp") + f'<pre id="inp">{escape(inp)}</pre>' + d.p("`coriolis = 1` figure dans le fichier, mais le journal indique que Coriolis est inactif : sur une grille projetée sans latitude, le terme n’est pas calculé.".replace(" : sur une grille projetée sans latitude, le terme n’est pas calculé", ""), "`coriolis = 1` is in the file, but the log reports Coriolis as off.") + d.p("La construction du modèle tient en une commande du laboratoire :", "The model is built with one command of the lab:") + copy("#cmd") + f'<pre id="cmd">{escape(command)}</pre>'
              + d.p("Les options de pluie, de lac et de Rusizi complètent cette commande ; elles sont dans `runs.json`. Le code du laboratoire n’est pas public. Il peut être partagé sur demande : [support@servunt.com](mailto:support@servunt.com).", "The rain, lake and Rusizi options complete this command; they are in `runs.json`. The lab code is not public. It can be shared on request: [support@servunt.com](mailto:support@servunt.com)."))
        + sec(d, "downloads", "Données à télécharger", "Data to download", d.table([T("Fichier", "File"), T("Contenu", "Content")], [[files(f), t] for f, t in down])
              + d.p(f"Les scripts des figures sont dans le [dépôt public]({CODE}pipelines/method). Les couches d’inondation sont sous licence CC BY 4.0.".replace("/blob/", "/tree/"), f"The scripts of the figures are in the [public repository]({CODE}pipelines/method). The flood layers are under CC BY 4.0.".replace("/blob/", "/tree/")))
        + sec(d, "repeat", "Refaire une partie en cinq minutes", "Repeat part of it in five minutes", d.ul(
            T(f"Téléchargez [worked_example.py]({CODE}pipelines/method/worked_example.py) et le dépôt.", f"Get [worked_example.py]({CODE}pipelines/method/worked_example.py) and the repository."), T("Lancez `python3 pipelines/method/worked_example.py --basin 6 --scenario s2`. Rien d’autre à installer.", "Run `python3 pipelines/method/worked_example.py --basin 6 --scenario s2`. Nothing else to install."),
            T("Comparez la pointe affichée à celle de la page {page:hydrology} : 396,6 m³/s.", "Compare the printed peak with the page {page:hydrology}: 396.6 m³/s."), T("Changez le bassin (2 à 36) ou le scénario, et comparez avec le tableau des 35 bassins.", "Change the basin (2 to 36) or the scenario, and compare with the table of 35 basins."), tag="ol"))
        + sec(d, "missing", "Ce qui n’est pas disponible", "What is not available", d.ul(
            T("Un relevé de débit pour les 35 bassins.", "A flow record for the 35 basins."), T("Des traces de crue datées à Bujumbura.", "Dated flood marks in Bujumbura."), T("Les sections mesurées des canaux, caniveaux et collecteurs.", "Measured sections of channels, drains and collectors."), T("Un DOI pour le jumeau.", "A DOI for the twin."), T("L’empreinte de l’image Docker au moment des calculs.", "The digest of the Docker image at the time of the runs.")))
        + sec(d, "cite", "Citer ce travail", "Cite this work", copy("#bib") + f'<pre id="bib">{escape(bib)}</pre>' + d.p("Citez aussi SFINCS ({ref:leijnse}) et les données dont vous vous servez.", "Please also cite SFINCS ({ref:leijnse}) and the datasets you use."))
        + sec(d, "references", "Références", "References", f'<ol class="refs">{refs}</ol>' + d.p("Les équations de {ref:leijnse} ont été vérifiées sur les épreuves de l’article fournies par l’équipe ; la numérotation de la version finale peut différer.", "The equations of {ref:leijnse} were checked against a proof copy of the article; numbering in the final version may differ.")))
