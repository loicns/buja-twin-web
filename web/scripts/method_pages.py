"""The eight pages "How Servunt built the flood twin", public/docs/method/ (French) and public/docs/en/method/ (English).

Called by scripts/docs.py. Numbers come from the JSON files in public/docs/method/data/, written by
pipelines/method/figures.py from the runs; those typed here are in docs/METHODS.md, docs/LIMITATIONS.md or the run logs.
"""
import json
import sys

from method_kit import CODE, CSS, DATA, METHOD, WEB, Doc, T, load, glue
from method_pages_2 import evaluation, reproducibility, scenarios, twin

sys.path.insert(0, str(WEB.parent / "pipelines" / "method"))
from worked_example import inflow  # noqa: E402

PAGES = {
    "overview": {"slug": "", "title": T("Vue d’ensemble", "Overview")},
    "terrain": {"slug": "terrain", "title": T("Données et relief", "Data and terrain")},
    "hydrology": {"slug": "hydrology", "title": T("Hydrologie", "Hydrology")},
    "hydraulics": {"slug": "hydraulics", "title": T("Hydraulique", "Hydraulics")},
    "scenarios": {"slug": "scenarios", "title": T("Scénarios et exposition", "Scenarios and exposure")},
    "evaluation": {"slug": "evaluation", "title": T("Évaluation et limites", "Evaluation and limits")},
    "twin": {"slug": "twin", "title": T("Jumeau 3D", "3D twin")},
    "reproducibility": {"slug": "reproducibility", "title": T("Reproductibilité", "Reproducibility")},
}
EQS = {k: (i + 1, page) for i, (k, page) in enumerate(
    [(k, "terrain") for k in ("ground", "rough")]
    + [(k, "hydrology") for k in ("gumbel", "hyet", "retention", "runoff", "kirpich", "nrcs", "tc", "delay", "uhpeak", "uh", "conv")]
    + [(k, "hydraulics") for k in ("volume", "level", "momentum", "force", "manning", "step", "lake", "link")]
    + [(k, "scenarios") for k in ("depth", "people", "priority")]
    + [(k, "evaluation") for k in ("csi", "hit", "far")])}
FIGS = {k: (i + 1, page) for i, (k, page) in enumerate([
    ("area", "overview"), ("pipeline", "overview"), ("ground", "terrain"), ("cell", "hydraulics"), ("basins", "hydrology"),
    ("depths", "scenarios"), ("time", "scenarios"), ("benchmark", "evaluation"), ("sequence", "twin"),
    ("overview3d", "twin"), ("lower", "twin"), ("lowerflood", "twin")])}
REFS = {
    "leijnse": dict(short=T("Leijnse et al. (2021)", "Leijnse et al. (2021)"), text="Leijnse, T., van Ormondt, M., Nederhoff, K., van Dongeren, A. (2021). Modeling compound flooding in coastal systems using a computationally efficient reduced-physics solver: including fluvial, pluvial, tidal, wind- and wave-driven processes. Coastal Engineering, 163, 103796.", doi="10.1016/j.coastaleng.2020.103796"),
    "vanormondt": dict(short=T("van Ormondt et al. (2025)", "van Ormondt et al. (2025)"), text="van Ormondt, M., Leijnse, T., de Goede, R., Nederhoff, K., van Dongeren, A. (2025). Subgrid corrections for the linear inertial equations of a compound flood model – a case study using SFINCS 2.1.1 Dollerup release. Geoscientific Model Development, 18, 843–861.", doi="10.5194/gmd-18-843-2025"),
    "bates": dict(short="Bates et al. (2010)", text="Bates, P. D., Horritt, M. S., Fewtrell, T. J. (2010). A simple inertial formulation of the shallow water equations for efficient two-dimensional flood inundation modelling. Journal of Hydrology, 387, 33–45.", doi="10.1016/j.jhydrol.2010.03.027"),
    "sfincs": dict(short=T("manuel SFINCS", "SFINCS manual"), text="Deltares. SFINCS, user manual and source code, v2.5.0 “Hautacam” (release 2026.02).", url="https://github.com/Deltares/SFINCS"),
    "hydromt": dict(short="Eilander et al. (2023a)", text="Eilander, D., et al. (2023a). HydroMT: Automated and reproducible model building and analysis. Journal of Open Source Software, 8(83), 4897.", doi="10.21105/joss.04897"),
    "compound": dict(short="Eilander et al. (2023b)", text="Eilander, D., et al. (2023b). A globally applicable framework for compound flood hazard modeling. Natural Hazards and Earth System Sciences, 23, 823–846.", doi="10.5194/nhess-23-823-2023"),
    "d8": dict(short="O’Callaghan & Mark (1984)", text="O’Callaghan, J. F., Mark, D. M. (1984). The extraction of drainage networks from digital elevation data. Computer Vision, Graphics, and Image Processing, 28, 323–344.", doi="10.1016/S0734-189X(84)80011-0"),
    "gumbel": dict(short="Gumbel (1941)", text="Gumbel, E. J. (1941). The return period of flood flows. The Annals of Mathematical Statistics, 12(2), 163–190.", doi="10.1214/aoms/1177731747"),
    "era5": dict(short="Hersbach et al. (2020)", text="Hersbach, H., et al. (2020). The ERA5 global reanalysis. Quarterly Journal of the Royal Meteorological Society, 146, 1999–2049.", doi="10.1002/qj.3803"),
    "glofas": dict(short="Harrigan et al. (2020)", text="Harrigan, S., et al. (2020). GloFAS-ERA5 operational global river discharge reanalysis 1979–present. Earth System Science Data, 12, 2043–2060.", doi="10.5194/essd-12-2043-2020"),
    "soilgrids": dict(short="Poggio et al. (2021)", text="Poggio, L., et al. (2021). SoilGrids 2.0: producing soil information for the globe with quantified spatial uncertainty. SOIL, 7, 217–240.", doi="10.5194/soil-7-217-2021"),
    "worldcover": dict(short="ESA WorldCover (2022)", text="ESA WorldCover 10 m 2021 v200 (2022). Zenodo.", doi="10.5281/zenodo.7254221"),
    "canopy": dict(short="Tolan et al. (2024)", text="Tolan, J., et al. (2024). Very high resolution canopy height maps from RGB imagery using self-supervised vision transformer and convolutional decoder trained on aerial lidar. Remote Sensing of Environment, 300, 113888.", doi="10.1016/j.rse.2023.113888"),
    "gcn": dict(short="Jaafar et al. (2019)", text="Jaafar, H. H., Ahmad, F. A., El Beyrouthy, N. (2019). GCN250, new global gridded curve numbers for hydrologic modeling and design. Scientific Data, 6, 145.", doi="10.1038/s41597-019-0155-x"),
    "worldpop": dict(short="WorldPop (2020)", text="WorldPop, University of Southampton (2020). Census/projection-disaggregated gridded population datasets for 189 countries in 2020 using Built-Settlement Growth Model (BSGM) outputs.", doi="10.5258/SOTON/WP00684"),
    "csi": dict(short="Schaefer (1990)", text="Schaefer, J. T. (1990). The critical success index as an indicator of warning skill. Weather and Forecasting, 5, 570–575.", doi="10.1175/1520-0434(1990)005<0570:TCSIAA>2.0.CO;2"),
    "kirpich": dict(short="Kirpich (1940)", text="Kirpich, Z. P. (1940). Time of concentration of small agricultural watersheds. Civil Engineering, 10(6), 362.", doi=None),
    "neh": dict(short="USDA NRCS, NEH 630", text="USDA Natural Resources Conservation Service. National Engineering Handbook, Part 630 Hydrology: chapter 7 (soil groups), chapter 10 (runoff), chapter 15 (time of concentration), chapter 16 (hydrographs).", doi=None),
    "tr55": dict(short="USDA TR-55 (1986)", text="USDA Soil Conservation Service (1986). Urban Hydrology for Small Watersheds, Technical Release 55.", doi=None),
    "emsn": dict(short="Copernicus EMSN191", text="Copernicus Emergency Management Service, Risk and Recovery Mapping, activation EMSN191, scenario 4 (modelled flood extent).", url="https://mapping.emergency.copernicus.eu/"),
}
BLUE, RUST, PLUM = "#0084b4", "#c2571a", "#8a3f8f"
BRIEF = {"figures": ("Script", f"[figures.py]({CODE}pipelines/method/figures.py)"), "renders": ("Script", f"[renders.py]({CODE}pipelines/method/renders.py)")}


def files(*names):
    return ", ".join(f"[{n}](/docs/method/data/{n})" for n in names)


def labels(d, items):
    return "".join(f'<span class="t {cls}" style="left:{x}%;top:{y}%">{d.t(name)}</span>' for name, x, y, cls in items)


def overview(d):
    dom = load("map-domain.json")
    pins = "".join(f'<i class="pin{" big" if q["id"] == 1 else ""}" style="left:{q["at"][0]}%;top:{q["at"][1]}%"></i>' for q in dom["points"])
    area = ('<div class="map" style="aspect-ratio:7/5">' + d.img("domain.webp", 1400, 1000, T(
        "Carte du domaine du modèle : 28 km d’ouest en est sur 20 km du nord au sud. Le lac Tanganyika occupe le sud-ouest, la plaine de la Rusizi le nord-ouest, Bujumbura le centre et les collines l’est.",
        "Map of the model domain: 28 km west to east by 20 km north to south. Lake Tanganyika fills the south-west, the Rusizi plain the north-west, Bujumbura the centre and the hills the east."), "base", lazy=False)
        + f'<svg class="over" viewBox="0 0 1400 1000" aria-hidden="true"><path d="{dom["border"]}" fill="none" stroke="#0b1628" stroke-width="3" stroke-dasharray="14 7"/></svg>{pins}'
        + labels(d, [(T("Lac Tanganyika", "Lake Tanganyika"), 33, 74, "w"), (T("RD Congo", "DR Congo"), 5.4, 27, ""), ("Gatumba", 23.1, 42.4, ""), ("Rusizi", 18.5, 4.5, "w"),
                     ("Buterere", 59.3, 41.9, ""), ("Kinama", 72.3, 41.4, "minor"), (T("Centre-ville", "City centre"), 66.5, 69, ""), ("Musaga", 71.1, 87.2, "minor"), ("Gihosha", 79.6, 59.7, "minor")])
        + '<div class="scale" style="width:17.86%">5 km</div></div>'
        + f'<div class="bar low legend"><span><i style="background:{BLUE};border-radius:50%"></i>{d.m(T("35 apports de rivière calculés à partir de la pluie", "35 river inflows computed from rain"))}</span>'
          f'<span><i style="background:{RUST};rotate:45deg"></i>{d.m(T("Entrée de la Rusizi", "Where the Rusizi enters"))}</span><span><i class="l" style="background:#0b1628"></i>{d.m(T("Frontière Burundi – RD Congo", "Burundi – DR Congo border"))}</span></div>')
    steps = [
        (T("Données ouvertes", "Open data"), [
            ("dem", "", T("Relief", "Terrain"), T("Copernicus GLO-30 en ville, GLO-90 pour les bassins.", "Copernicus GLO-30 for the city, GLO-90 for the river basins.")),
            ("cover", "", T("Sol et couvert", "Land and soil"), T("ESA WorldCover, SoilGrids, hauteur des arbres Meta / WRI.", "ESA WorldCover, SoilGrids, Meta / WRI tree height.")),
            ("osm", "", T("Bâtiments, rivières, routes", "Buildings, rivers, roads"), T("OpenStreetMap et Google Open Buildings.", "OpenStreetMap and Google Open Buildings.")),
            ("water", "", T("Pluie, Rusizi, lac", "Rain, Rusizi, lake"), T("ERA5, GloFAS v4, altimétrie G-REALM.", "ERA5, GloFAS v4, G-REALM altimetry.")),
            ("pop", "", T("Habitants", "People"), T("WorldPop 2020.", "WorldPop 2020."))]),
        (T("Préparation", "Preparation"), [
            ("ground", "dem cover osm", T("Modèle de sol", "Ground model"), T("Toits et arbres retirés du relief radar.", "Roofs and trees taken out of the radar surface.")),
            ("rough", "cover osm", T("Rugosité", "Roughness"), T("Un coefficient de Manning tous les 10 m.", "One Manning value every 10 m.")),
            ("cn", "cover", T("Infiltration", "Infiltration"), T("Numéro de courbe selon le sol et le couvert.", "Curve number from soil and land cover.")),
            ("drains", "ground osm", T("Canaux et caniveaux", "Channels and drains"), T("399 km de lits creusés dans une copie du sol à 5 m, 320 liaisons souterraines.", "399 km of beds cut into a 5 m copy of the ground, 320 underground links."))]),
        (T("Eau qui entre", "Water coming in"), [
            ("storms", "water", T("Pluies de projet", "Design storms"), T("64,6 mm, 100,4 mm et 162,5 mm.", "64.6 mm, 100.4 mm and 162.5 mm.")),
            ("inflows", "storms cn dem", T("Crues des bassins", "Basin floods"), T("35 hydrogrammes, une valeur toutes les 5 minutes.", "35 hydrographs, one value every 5 minutes.")),
            ("edge", "water", T("Rusizi et lac", "Rusizi and lake"), T("Un débit constant et un niveau constant.", "One constant flow and one constant level."))]),
        (T("Calcul", "Computation"), [
            ("sfincs", "ground rough cn drains storms inflows edge", "SFINCS 2.5", T("915 822 cellules de 20 m, un pas de temps d’environ 1,3 s, 48 h simulées en 65 minutes.", "915,822 cells of 20 m, a time step of about 1.3 s, 48 h simulated in 65 minutes.")),
            ("check", "sfincs", T("Comparaison", "Comparison"), T("Avec la carte modélisée Copernicus EMSN191.", "With the modelled Copernicus map EMSN191."))]),
        (T("Résultats", "Results"), [
            ("depth", "sfincs ground", T("Hauteur d’eau", "Water depth"), T("Le maximum tous les 10 m, et une carte toutes les 30 minutes.", "The maximum every 10 m, and one map every 30 minutes.")),
            ("exposure", "depth osm pop", T("Exposition", "Exposure"), T("210 956 bâtiments ; les habitants par zone seulement.", "210,956 buildings; people per area only.")),
            ("city", "depth osm ground", T("Ville 3D et Blender", "3D city and Blender"), T("La même hauteur d’eau, dans deux moteurs de rendu.", "The same water depths in two renderers."))]),
    ]
    flow = '<div class="flow">' + "".join(
        f"<div><h4>{d.m(h)}</h4>" + "".join(f'<details data-step="{i}" data-from="{f}"{" class=\"core\"" if i == "sfincs" else ""}{" open" if i == "sfincs" else ""}><summary>{d.m(n)}</summary><p>{d.m(x)}</p></details>' for i, f, n, x in items)
        + "</div>" for h, items in steps) + "</div>"
    return (
        d.p("Si une pluie très forte tombe sur Bujumbura quand le lac est haut, où l’eau va-t-elle, quelle hauteur atteint-elle, et qui se trouve là ? Le jumeau répond à cette question en calculant le trajet de l’eau sur une copie numérique de la ville.",
            "If very heavy rain falls on Bujumbura while the lake is high, where does the water go, how deep does it get, and who is there? The twin answers by computing the path of the water over a digital copy of the city.")
        + d.figure("area", area, T(
            "La zone d’étude et le domaine du modèle, 28 × 20 km. Les points sont les endroits où l’eau des collines entre dans le modèle. La rive congolaise est calculée, parce que la Rusizi déborde des deux côtés, mais seul le Burundi est publié. Fond : relief Copernicus GLO-30 corrigé ; frontière : OpenStreetMap. Aucun scénario.",
            "The study area and the model domain, 28 × 20 km. Dots are the places where water from the hills enters the model. The Congolese bank is computed, because the Rusizi spills to both sides, but only Burundi is published. Base: corrected Copernicus GLO-30 terrain; border: OpenStreetMap. No scenario."),
            [(T("Grille", "Grid"), T("20 m, 1400 × 1000 cellules", "20 m, 1400 × 1000 cells")), (T("Repère", "Frame"), "EPSG:32735, EGM2008"), BRIEF["figures"], (T("Données", "Data"), files("map-domain.json"))])
        + f'<section id="pipeline"><h2>{d.m(T("De la donnée à la carte", "From data to map"))}</h2>'
        + d.p("Chaque case est une étape. Touchez-en une pour lire ce qu’elle fait ; ses sources directes s’allument en bleu.",
              "Each box is one step. Select one to read what it does; the steps that feed it directly turn blue.")
        + d.figure("pipeline", flow, T(
            "La chaîne de calcul, de gauche à droite. C’est un schéma, pas un résultat. Les nombres sont ceux du calcul S2.",
            "The chain of computation, from left to right. This is a diagram, not a result. Numbers are those of run S2."),
            [(T("Calcul", "Run"), "`ow_2024_normal_r100` (S2)"), ("Script", f"[method_pages.py]({CODE}web/scripts/method_pages.py)"), (T("Données", "Data"), files("runs.json"))], tool="pipeline")
        + "</section>"
        + f'<section id="says"><h2>{d.m(T("Ce que le jumeau peut dire", "What the twin can say"))}</h2>'
        + d.ul(T("Quels quartiers prennent l’eau en premier, et où elle est la plus profonde, pour une pluie et un niveau du lac donnés.", "Which neighbourhoods take water first, and where it is deepest, for a given rain and lake level."),
               T("Ce qui change quand on ne modifie qu’une chose : le lac, la Rusizi, la pluie ou un caniveau.", "What changes when one thing changes: the lake, the Rusizi, the rain or a drain."),
               T("Combien de bâtiments se trouvent dans chaque classe de hauteur d’eau modélisée.", "How many buildings stand in each class of modelled depth."))
        + "<h3>" + d.m(T("Ce qu’il ne dit pas", "What it does not say")) + "</h3>"
        + d.ul(T("Il ne prévoit aucune date et ne donne aucune alerte. C’est le rôle de l’IGEBU et de la protection civile.", "It forecasts no date and gives no warning. That is the role of IGEBU and civil protection."),
               T("Il ne remplace pas un levé de terrain pour une rue ou un chantier.", "It does not replace a field survey for one street or for works."),
               T("Ses hauteurs d’eau sont modélisées et n’ont pas encore été calibrées sur des crues mesurées. La page {page:evaluation} dit ce qu’il faut pour le faire.", "Its depths are modelled and have not yet been calibrated against measured floods. The page {page:evaluation} says what that takes."))
        + "</section>"
        + f'<section id="read"><h2>{d.m(T("Par où commencer", "Where to start"))}</h2>'
        + d.table([T("Vous êtes", "You are"), T("Commencez par", "Start with"), T("Vous pourrez", "You will be able to")], [
            [T("Hydrologue", "A hydrologist"), "{page:hydrology}", T("refaire un des 35 hydrogrammes et changer ses hypothèses", "recompute any of the 35 hydrographs and change its assumptions")],
            [T("Modélisateur", "A modeller"), "{page:hydraulics}", T("lire les équations du calcul et ses réglages exacts", "read the equations solved and the exact settings")],
            [T("Planificateur", "A planner"), "{page:scenarios}", T("comparer les pluies, le lac et la Rusizi", "compare the rain, the lake and the Rusizi")],
            [T("Curieux", "Curious"), "{page:twin}", T("voir comment des couches de données deviennent une ville en 3D", "see how data layers become a 3D city")]])
        + "</section>")


def terrain(d):
    cuts = load("terrain-cuts.json")
    c = cuts["cuts"][1]
    lo, hi = min(c["before_m"] + c["after_m"]), max(c["before_m"] + c["after_m"])
    drop = [a - b for a, b in zip(c["before_m"], c["after_m"])]
    plot = d.chart({"title": T("Coupe ouest-est : altitude avant et après correction", "West to east cut: elevation before and after correction"), "x": [T("m depuis A", "m from A"), 0, 3600], "y": [T("Altitude, m EGM2008", "Elevation, m EGM2008"), int(lo - 1), int(hi + 2)], "h": 240, "dx": 0, "d": 1, "xu": "m", "yu": "m",
                    "s": [{"n": T("avant (surface radar)", "before (radar surface)"), "c": RUST, "x0": 0, "dx": cuts["step_m"], "v": c["before_m"]}, {"n": T("après (sol)", "after (ground)"), "c": BLUE, "x0": 0, "dx": cuts["step_m"], "v": c["after_m"]}]}, "chart plot")
    picks = "".join(f'<button type="button" data-value="{i}" aria-pressed="{"true" if i == 1 else "false"}">N {d.num(x["northing_m"])}</button>' for i, x in enumerate(cuts["cuts"]))
    body = (
        f'<div class="bar needs-js" hidden><label style="flex:1 1 220px">{d.m(T("Glissez entre avant et après", "Slide between before and after"))}<input type="range" min="0" max="100" value="50"></label>'
        f'<div><span id="cut-label">{d.m(T("Ligne de coupe", "Cut line"))}</span> <span class="pick" role="group" aria-labelledby="cut-label" style="display:inline-flex">{picks}</span></div></div>'
        '<div class="swipe">' + d.img("terrain-before.webp", 1080, 720, T("Relief ombré avant correction : les blocs de maisons et les arbres forment des bosses.", "Shaded relief before correction: blocks of houses and trees stand out as bumps."))
        + d.img("terrain-after.webp", 1080, 720, T("Le même relief après correction : les bosses ont disparu, la pente naturelle reste.", "The same relief after correction: the bumps are gone and the natural slope remains."), "after")
        + f'<span class="tag">{d.m(T("Avant", "Before"))}</span><span class="tag b">{d.m(T("Après", "After"))}</span><i class="cut" style="top:{c["at_pct"]}%"></i></div>'
        + plot
        + f'<div class="bar low legend"><span><i class="l" style="background:{RUST}"></i>{d.m(T("avant (surface radar)", "before (radar surface)"))}</span><span><i class="l" style="background:{BLUE}"></i>{d.m(T("après (sol)", "after (ground)"))}</span>'
          f'<span>{d.m(T("Abaissement moyen sur la coupe :", "Mean lowering along the cut:"))} {d.out("mean", "m", d.num(sum(drop) / len(drop), 2))}</span><span>{d.m(T("maximum :", "maximum:"))} {d.out("max", "m", d.num(max(drop), 1))}</span></div>')
    data = [
        [T("Copernicus DEM GLO-30", "Copernicus DEM GLO-30"), T("environ 30 m ; radar de 2011 à 2015", "about 30 m; radar from 2011 to 2015"), T("Copernicus DEM, usage libre avec mention", "Copernicus DEM, free use with attribution"), T("sol du modèle et de la ville 3D", "ground of the model and the 3D city")],
        [T("Copernicus DEM GLO-90", "Copernicus DEM GLO-90"), T("environ 90 m ; même source", "about 90 m; same source"), T("comme GLO-30", "as GLO-30"), T("limites et pentes des 35 bassins", "outlines and slopes of the 35 basins")],
        ["{ref:worldcover}", T("10 m ; 2021", "10 m; 2021"), "CC BY 4.0", T("où retirer toits et arbres ; numéros de courbe", "where to remove roofs and trees; curve numbers")],
        [T("SoilGrids 2.0, {ref:soilgrids}", "SoilGrids 2.0, {ref:soilgrids}"), T("250 m ; 2020", "250 m; 2020"), "CC BY 4.0", T("groupe de sol, puis numéro de courbe", "soil group, then curve number")],
        [T("Hauteur des arbres Meta / WRI, {ref:canopy}", "Meta / WRI canopy height, {ref:canopy}"), T("1 m ; date de l’image : non disponible", "1 m; image date: not available"), "CC BY 4.0", T("rugosité des arbres", "roughness of trees")],
        [T("OpenStreetMap", "OpenStreetMap"), T("vecteur ; extrait du 28 octobre 2026", "vector; extract of 28 October 2026"), "ODbL 1.0", T("rivières, canaux, routes, bâtiments, frontière", "rivers, canals, roads, buildings, border")],
        [T("Google Open Buildings 2.5D", "Google Open Buildings 2.5D"), T("emprises et hauteurs ; date : non disponible", "footprints and heights; date: not available"), "CC BY 4.0", T("bâtiments, rugosité", "buildings, roughness")],
        ["ERA5, {ref:era5}", T("environ 31 km, horaire ; 1981–2024", "about 31 km, hourly; 1981–2024"), "Copernicus Climate Change Service", T("pluies de projet S1 et S2", "design storms S1 and S2")],
        [T("GloFAS v4, {ref:glofas}", "GloFAS v4, {ref:glofas}"), T("débit journalier ; 1997–2022", "daily flow; 1997–2022"), "CEMS-FLOODS", T("débit de la Rusizi", "flow of the Rusizi")],
        [T("G-REALM, lac 315", "G-REALM, lake 315"), T("altimétrie radar tous les 10 jours ; 1992–2026", "radar altimetry every 10 days; 1992–2026"), T("aucun texte de licence trouvé ; source citée", "no licence text found; source cited"), T("niveau du lac Tanganyika", "level of Lake Tanganyika")],
        ["{ref:worldpop}", T("environ 93 m ; 2020", "about 93 m; 2020"), "CC BY 4.0", T("habitants par zone", "people per area")],
        ["{ref:emsn}", T("étendue modélisée, scénario 4", "modelled extent, scenario 4"), T("conditions d’accès non précisées dans la notice", "access conditions not stated in the metadata"), T("comparaison seulement", "comparison only")],
    ]
    s = cuts["domain_statistics"]
    return (
        d.p("L’eau suit le sol. Or un satellite radar mesure le dessus des toits et des arbres, pas la rue. Avant tout calcul, il faut donc retrouver le sol sous la ville.",
            "Water follows the ground. A radar satellite, however, measures the tops of roofs and trees, not the street. So before any computation, the ground has to be found again under the city.")
        + d.figure("ground", body, T(
            "Le relief avant et après correction, sur 3,6 × 2,4 km au centre de Bujumbura, et une coupe d’ouest (A) en est (B). Source : Copernicus DEM GLO-30, ramené à 10 m. Sol utilisé dans tous les scénarios.",
            "The terrain before and after correction, over 3.6 × 2.4 km in central Bujumbura, and one cut from west (A) to east (B). Source: Copernicus DEM GLO-30, resampled to 10 m. This ground is used in every scenario."),
            [(T("Relief ombré", "Shading"), T("pente accentuée pour la lecture", "slopes exaggerated for legibility")), (T("Référence", "Datum"), "EGM2008"), BRIEF["figures"], (T("Données", "Data"), files("terrain-cuts.json"))], tool="terrain")
        + f'<section id="ground"><h2>{d.m(T("Retrouver le sol", "Finding the ground"))}</h2>'
        + d.p("La méthode est une ouverture morphologique. Imaginez un disque de 70 m de rayon que l’on pousse par en dessous contre le relief : il épouse les pentes, mais n’entre pas dans les bosses plus étroites que lui. Ce qui dépasse, un bloc de maisons ou un bosquet, est retiré.",
              "The method is a morphological opening. Picture a disk of 70 m radius pushed up against the terrain from below: it follows slopes but cannot enter bumps narrower than itself. Whatever sticks out, a block of houses or a clump of trees, is removed.")
        + d.eq("ground", r"z_1 = \min(z_s, \name{open}_{70}(z_s)) \, \, z_g = \max(770.05, \min(z_s, \name{fill}(z_1)))",
               T("Le sol est la plus basse des deux surfaces, l’original et l’original ouvert. On rebouche ensuite les cuvettes créées par l’opération, sans jamais dépasser la surface d’origine.",
                 "The ground is the lower of two surfaces, the original and the opened original. Pits made by the operation are then filled again, never above the original surface."),
               [("z_s", T("surface radar GLO-30, m", "GLO-30 radar surface, m")), ("z_1", T("surface après ouverture, m", "surface after the opening, m")), ("z_g", T("sol du modèle, m", "ground of the model, m")),
                (r"\name{open}_{70}", T("ouverture par un disque de rayon 70 m", "opening with a disk of radius 70 m")), (r"\name{fill}", T("remplissage des cuvettes fermées", "filling of closed pits"))],
               T("Appliquée aux cellules bâties ou boisées de WorldCover, élargies de 20 m. Ailleurs $z_1 = z_s$. Aucune correction au-dessus de 1 100 m. Le plancher de 770,05 m garde la terre distincte du lac, plat à 770,0 m.",
                 "Applied to WorldCover built-up and tree cells, widened by 20 m. Elsewhere $z_1 = z_s$. No correction above 1,100 m. The 770.05 m floor keeps land apart from the lake, which is flat at 770.0 m."))
        + d.table([T("Abaissement du relief", "Lowering of the terrain"), T("Valeur", "Value")], [
            [T("Moyenne, terres sous 1 000 m", "Mean, land below 1,000 m"), d.num(s["mean_lowering_below_1000m_m"], 2) + " m"], [T("Moyenne, zones bâties", "Mean, built-up areas"), d.num(s["mean_lowering_builtup_m"], 2) + " m"],
            [T("Moyenne, zones boisées", "Mean, tree cover"), d.num(s["mean_lowering_trees_m"], 2) + " m"], [T("Maximum", "Maximum"), d.num(s["max_lowering_m"], 1) + " m"]])
        + d.p("Deux effets restent. Un toit de plus de 140 m de large n’est retiré qu’en partie, et le sommet d’une petite butte naturelle peut être rogné. Le relief ne porte aucun détail plus étroit que 60 à 100 m environ.",
              "Two effects remain. A roof more than 140 m wide is only partly removed, and the top of a small natural knoll can be trimmed. The terrain holds no detail narrower than about 60 to 100 m.") + "</section>"
        + f'<section id="datum"><h2>{d.m(T("Une seule référence de hauteur", "One height reference"))}</h2>'
        + d.p("Le sol et le lac sont tous deux en mètres au-dessus du géoïde EGM2008. Le pic du lac en 2024 y vaut 772,50 m. La presse a cité environ 777 m pour la même période : c’est la lecture d’une échelle locale, qui a un autre zéro. Mélanger les deux noierait une partie de la ville par erreur.",
              "Ground and lake are both in metres above the EGM2008 geoid. The lake’s 2024 peak is 772.50 m there. The press quoted about 777 m for the same period: that is the reading of a local gauge with a different zero. Mixing the two would drown part of the city by mistake.")
        + d.p("Le relief radar voit le lac comme un plan à 770,0 m, sans profondeur. Le modèle lui donne un fond fictif à 768 m pour que le lac reste de l’eau libre. Il ne décrit pas la bathymétrie réelle.",
              "The radar terrain sees the lake as a flat plane at 770.0 m, with no depth. The model gives it an artificial bed at 768 m so that it stays open water. This does not describe the real lake bed.") + "</section>"
        + f'<section id="roughness"><h2>{d.m(T("Ce qui freine l’eau", "What slows the water"))}</h2>'
        + d.p("Une route laisse filer l’eau, un quartier dense la retient. Le coefficient de Manning $n$ porte cette différence, tous les 10 m.",
              "A road lets water run, a dense neighbourhood holds it back. The Manning coefficient $n$ carries this difference, every 10 m.")
        + d.table([T("Surface", "Surface"), "$n$, s·m⁻¹ᐟ³", T("Source", "Source")], [
            [T("Route", "Road"), d.num(0.020, 3), "OpenStreetMap"], [T("Terrain ouvert", "Open ground"), d.num(0.035, 3), T("valeur de base", "base value")],
            [T("Quatre rivières encaissées : Ntahangwa, Muha, Kanyosha, Kinyankonge", "Four incised rivers: Ntahangwa, Muha, Kanyosha, Kinyankonge"), d.num(0.045, 3), T("valeur choisie", "chosen value")],
            [T("Bâtiment", "Building"), d.num(0.180, 3), T("emprises OpenStreetMap et Google", "OpenStreetMap and Google footprints")]])
        + d.eq("rough", r"n = \sqrt{n_b^2 + 0.12^2 f}", T("Les arbres ajoutent leur frein à celui du sol, en proportion de la part de la cellule sous les couronnes.", "Trees add their drag to that of the ground, in proportion to the share of the cell under their crowns."),
               [("n", T("coefficient de Manning, s·m⁻¹ᐟ³", "Manning coefficient, s·m⁻¹ᐟ³")), ("n_b", T("coefficient sans arbres, s·m⁻¹ᐟ³", "coefficient without trees, s·m⁻¹ᐟ³")), ("f", T("part de la cellule sous des arbres de 2 m ou plus, de 0 à 1", "share of the cell under trees of 2 m or more, 0 to 1"))],
               T("Appliquée partout sauf sur les bâtiments. Les arbres au-dessus d’une route ou d’un canal augmentent aussi sa rugosité.", "Applied everywhere except on buildings. Trees that overhang a road or channel also raise its roughness.")) + "</section>"
        + f'<section id="sources"><h2>{d.m(T("Toutes les données", "All the data"))}</h2>'
        + d.table([T("Donnée", "Dataset"), T("Résolution et date", "Resolution and date"), T("Licence", "Licence"), T("Utilisation", "Use")], data)
        + d.p("Aucune donnée ne vient de FABDEM, et aucune emprise de bâtiment n’a été tracée sur des images satellites de Google.", "Nothing comes from FABDEM, and no building footprint was traced from Google satellite images.")
        + '<p class="note">Contains modified Copernicus DEM GLO-30 data, © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA; all rights reserved. Contains modified Copernicus Emergency Management Service information 2026. © OpenStreetMap contributors.</p></section>'
        + f'<section id="limits"><h2>{d.m(T("Limites", "Limits"))}</h2>'
        + d.p("Le sol est une approximation tirée d’un produit satellite. Un levé lidar ou drone serait le premier gain pour les rues et les caniveaux. Les sections des canaux sont supposées, pas mesurées. Le modèle n’est pas encore calibré.",
              "The ground is an approximation from a satellite product. A lidar or drone survey would be the first gain for streets and drains. Channel sections are assumed, not measured. The model is not yet calibrated.") + "</section>")


def hydrology(d):
    hyd, reg, drv = load("hydrology.json"), load("map-region.json"), load("drivers.json")
    names = {b["id"]: b for b in hyd["basins"]}
    b6, s1, s2 = names[6], hyd["runs"]["s1"], hyd["runs"]["s2"]
    out, _ = inflow(b6, s2, hyd["storm_centre_epsg32735"], hyd["storm_speed_kmh"])
    n = d.num
    x0, y0, x1, y1 = reg["domain"]
    shapes = "".join(f'<path d="{b["d"]}" fill="{"#c2571a" if b["id"] == 6 else "#0084b4"}" fill-opacity="{".34" if b["id"] == 6 else ".13"}" stroke="#0b1628" stroke-width="1.6"/>' for b in reg["basins"])
    pins = "".join(
        f'<i class="pin big" style="left:{q["at"][0]}%;top:{q["at"][1]}%"></i>' if q["id"] == 1 else
        f'<button type="button" class="pin" tabindex="-1" data-basin="{q["id"]}" style="left:{q["at"][0]}%;top:{q["at"][1]}%" aria-label="{d.plain(T("Apport", "Inflow"))} {q["id"]}"></button>' for q in reg["points"])
    basins = ('<div class="map" style="aspect-ratio:1000/1140">' + d.img("region.webp", 1000, 1140, T(
        "Carte des 35 bassins qui alimentent Bujumbura, des collines à l’est et au nord jusqu’à la plaine. Le bassin de la Ntahangwa est mis en évidence à l’est de la ville.",
        "Map of the 35 basins that feed Bujumbura, from the hills in the east and north down to the plain. The Ntahangwa basin is highlighted east of the city."), "base")
        + f'<svg class="over" viewBox="0 0 1000 1140" aria-hidden="true">{shapes}<path d="{reg["border"]}" fill="none" stroke="#0b1628" stroke-width="3" stroke-dasharray="12 7"/>'
          f'<rect x="{x0 * 10}" y="{y0 * 11.4}" width="{(x1 - x0) * 10}" height="{(y1 - y0) * 11.4}" fill="none" stroke="#0b1628" stroke-width="5"/></svg>{pins}'
        + labels(d, [(T("Domaine du modèle", "Model domain"), 29, 84, ""), ("Ntahangwa", 72, 76.8, ""), ("Mpanda", 63, 31, "minor"), (T("Lac Tanganyika", "Lake Tanganyika"), 16, 93, "w")])
        + '<div class="scale" style="width:20%">10 km</div></div>')

    def series(run, ids):
        """Flow every 5 minutes, recomputed with the worked example's code, which reproduces the runs."""
        return [sum(v) for v in zip(*(inflow(names[i], run, hyd["storm_centre_epsg32735"], hyd["storm_speed_kmh"])[1] for i in ids))]

    def flows(title, ids, top, want):
        lines = [(name, c, series(run, ids), peak) for name, c, run, peak in (("S1", BLUE, s1, want[0]), ("S2", RUST, s2, want[1]))]
        for name, _, v, peak in lines:
            assert abs(max(v) - peak) < 0.06, (title, name, max(v), peak)
        return f'<div><h4>{d.m(title)}</h4>' + d.chart({"title": title, "x": [T("heures après le début de la pluie", "hours after rain starts"), 0, 24], "y": ["m³/s", 0, top], "h": 230, "dx": 2, "d": 0, "xu": "h", "yu": "m³/s",
            "s": [{"n": name, "c": c, "x0": 0, "dx": 0.25, "v": [round(x, 1) for x in v[:289:3]]} for name, c, v, _ in lines],
            "mark": [{"x": round(v.index(max(v)) / 12, 3), "y": round(max(v), 1), "n": f"{name} {n(peak)}", "c": c} for name, c, v, peak in lines]}) + "</div>"
    charts = '<div class="pair" style="border-top:1px solid var(--line)">' + flows(T("Les 35 apports additionnés", "All 35 inflows added together"), list(names), 2600, [s1["peak_of_sum_m3s"], s2["peak_of_sum_m3s"]]) + flows(T("Ntahangwa seule", "Ntahangwa alone"), [6], 450, [s1["peaks_m3s"]["6"], s2["peaks_m3s"]["6"]]) + "</div>"
    legend = f'<div class="bar low legend"><span><i class="l" style="background:{BLUE}"></i>S1, {n(64.6, 1)} mm</span><span><i class="l" style="background:{RUST}"></i>S2, {n(100.4, 1)} mm</span><span><i style="background:{RUST};rotate:45deg"></i>{d.m(T("entrée de la Rusizi", "where the Rusizi enters"))}</span></div>'
    hours = range(0, 25, 2)
    values = d.table([T("Heure", "Hour"), T("S1, total", "S1, total"), T("S2, total", "S2, total"), "S1, Ntahangwa", "S2, Ntahangwa"],
                     [[str(h)] + [n(r[k][h * 2]) for k in ("total_m3s_every_30min", "ntahangwa_m3s_every_30min") for r in (s1, s2)] for h in hours], caption=T("Débits modélisés, m³/s", "Modelled flows, m³/s"))
    g = drv["era5_6h"]
    freq = d.table([T("Chance par an", "Chance a year"), T("Gumbel, mm en 6 h", "Gumbel, mm in 6 h"), T("Intervalle à 90 %", "90 % interval"), T("GEV, mm en 6 h", "GEV, mm in 6 h")],
                   [[T(f"1 sur {k}", f"1 in {k}"), n(g["gumbel_mm"][k]["best"], 1), f'{n(g["gumbel_mm"][k]["p05"], 1)} – {n(g["gumbel_mm"][k]["p95"], 1)}', n(g["gev_mm"][k]["best"], 1)] for k in ("2", "10", "50", "100")])
    basin_rows = [[str(b["id"]), T("sans nom", "unnamed") if b["name"] == "unnamed" else b["name"], n(b["area_km2"], 1), n(b["flowpath_m"] / 1000, 1), n(b["slope"] * 100, 1), n(b["cn"], 1)] + [n(hyd["runs"][s]["peaks_m3s"][str(b["id"])], 1) for s in ("s1", "s2", "s3")]
                  for b in sorted(hyd["basins"], key=lambda b: -b["area_km2"])]
    worked = d.table([T("Étape", "Step"), T("Calcul", "Computation"), T("Résultat", "Result")], [
        [T("Ce que le sol peut retenir, {eq:retention}", "What the soil can hold, {eq:retention}"), f"$S = 25400 / {b6['cn']} - 254$", f"{n(out['S_mm'], 1)} mm"],
        [T("Pluie perdue avant tout ruissellement", "Rain lost before any runoff"), "$0.2 S$", f"{n(out['Ia_mm'], 1)} mm"],
        [T("Pluie qui ruisselle, {eq:runoff}", "Rain that runs off, {eq:runoff}"), f"$P = {s2['rain_mm']}$ mm", f"**{n(out['runoff_mm'], 1)} mm**"],
        [T("Temps de concentration, Kirpich, {eq:kirpich}", "Time of concentration, Kirpich, {eq:kirpich}"), T("18,0 km de trajet, 8,28 % de pente", "18.0 km path, 8.28 % slope"), f"{n(out['Tc_kirpich_h'], 2)} h"],
        [T("Temps de concentration, NRCS, {eq:nrcs}", "Time of concentration, NRCS, {eq:nrcs}"), T("mêmes données, avec le numéro de courbe", "same data, with the curve number"), f"{n(out['Tc_nrcs_h'], 2)} h"],
        [T("Valeur retenue, {eq:tc}", "Value used, {eq:tc}"), T("moyenne géométrique", "geometric mean"), f"{n(out['Tc_h'], 2)} h"],
        [T("Arrivée de l’averse, {eq:delay}", "Arrival of the storm, {eq:delay}"), T("7,1 km à 20 km/h", "7.1 km at 20 km/h"), f"{n(out['wait_h'] * 60)} min"],
        [T("Pointe pour 1 mm de ruissellement, {eq:uhpeak}", "Peak for 1 mm of runoff, {eq:uhpeak}"), f"$A = {b6['area_km2']}$ km²", f"{n(out['qp_m3s_per_mm'], 2)} m³/s"],
        [T("Débit de pointe, {eq:conv}", "Peak flow, {eq:conv}"), T("tous les pas de 5 minutes additionnés", "all 5-minute steps added up"), f"**{n(out['peak_m3s'], 1)} m³/s**, " + d.t(T(f"{n(out['peak_at_h'], 2)} h après le début de la pluie", f"{n(out['peak_at_h'], 2)} h after rain starts"))],
        [T("Volume de la crue", "Volume of the flood"), "", f"{n(out['volume_million_m3'], 2)} " + d.t(T("millions de m³", "million m³"))]])

    def item(label, key, unit, note):
        return f"<li>{d.m(label)} : {d.out(key, unit)}<small>{d.m(note)}</small></li>".replace(" : ", " : " if d.lang == "fr" else ": ")
    form = (
        f'<form><label>{d.m(T("Bassin", "Basin"))}<select name="basin"></select></label>'
        f'<label>{d.m(T("Pluie du scénario", "Scenario storm"))}<select name="storm"><option value="s1">S1 · {n(64.6, 1)} mm, 6 h</option><option value="s2" selected>S2 · {n(100.4, 1)} mm, 6 h</option><option value="s3">S3 · {n(162.5, 1)} mm, 8 h</option><option value="own">{d.t(T("Ma propre pluie, 6 h", "My own rain, 6 h"))}</option></select></label>'
        f'<label>{d.m(T("Pluie totale, mm", "Total rain, mm"))}<input type="number" name="rain" min="1" max="400" step="0.1" value="100.4"></label>'
        f'<label>{d.m(T("Temps de concentration", "Time of concentration"))}<select name="method"><option value="mid">{d.t(T("moyenne géométrique (publié)", "geometric mean (published)"))}</option><option value="kirpich">Kirpich</option><option value="nrcs">NRCS</option></select></label>'
        f'<label>{d.m(T("Vitesse de l’averse :", "Storm speed:"))} {d.out("speedv")}<input type="range" name="speed" min="0" max="60" step="5" value="20"></label>'
        f'<label>{d.m(T("Numéro de courbe, écart :", "Curve number, change:"))} {d.out("cnv")}<input type="range" name="cn" min="-15" max="15" step="1" value="0"></label></form>'
        '<div class="panel">' + d.chart({"title": T("Pluie sur le bassin", "Rain on the basin"), "x": [T("heures après le début de la pluie", "hours after rain starts"), 0, 24], "y": [T("Pluie, mm/h", "Rain, mm/h"), 0, 50], "h": 130, "dx": 2, "d": 1, "xu": "h", "yu": "mm/h", "s": [{"n": T("pluie", "rain"), "c": "#566176", "x0": 0, "dx": 0.25, "v": [0], "step": True, "area": True}]}, "chart sky")
        + d.chart({"title": T("Débit à l’entrée du modèle", "Flow where the river enters the model"), "x": [T("heures après le début de la pluie", "hours after rain starts"), 0, 24], "y": [T("Débit, m³/s", "Flow, m³/s"), 0, 500], "h": 240, "dx": 2, "d": 1, "xu": "h", "yu": "m³/s", "s": [{"n": T("débit", "flow"), "c": BLUE, "x0": 0, "dx": 0.25, "v": [0], "area": True}]}, "chart flow") + "</div>"
        + '<p class="check" role="status"></p><ol class="steps5">'
        + item(T("Rétention $S$", "Retention $S$"), "s", "mm", T("numéro de courbe et {eq:retention}", "from the curve number, {eq:retention}"))
        + item(T("Pluie qui ruisselle $Q$", "Runoff $Q$"), "q", "mm", T("sur la pluie totale, {eq:runoff}", "of the total rain, {eq:runoff}"))
        + item("Kirpich", "k", "h", T("trajet et pente, {eq:kirpich}", "path and slope, {eq:kirpich}")) + item("NRCS", "n", "h", "{eq:nrcs}")
        + item(T("Temps retenu $T_c$", "Time used $T_c$"), "tc", "h", "{eq:tc}") + item(T("Arrivée de l’averse", "Storm arrival"), "wait", "h", "{eq:delay}")
        + item(T("Temps de montée $t_p$", "Time to peak $t_p$"), "tp", "h", "{eq:uhpeak}") + item(T("Débit de pointe", "Peak flow"), "peak", "m³/s", "{eq:conv}")
        + item(T("Heure de la pointe", "Hour of the peak"), "at", "h", T("après le début de la pluie", "after rain starts")) + item(T("Volume", "Volume"), "vol", d.t(T("millions de m³", "million m³")), T("sur la durée du calcul", "over the length of the run"))
        + f'</ol><div class="foot"><button type="button" class="save">{d.m(T("Télécharger l’hydrogramme (CSV)", "Download the hydrograph (CSV)"))}</button></div>').replace('class="chart flow"', 'class="chart flow" style="background:none;display:block"')
    r = drv["rusizi_glofas_v4"]["flows_m3s"]
    return (
        d.p("La plus grande partie de l’eau qui inonde Bujumbura ne tombe pas sur la ville. Elle tombe sur les collines, ruisselle, et arrive par les rivières quelques heures plus tard. Cette page suit une averse, de la pluie jusqu’au débit de la rivière.",
            "Most of the water that floods Bujumbura does not fall on the city. It falls on the hills, runs off, and arrives through the rivers a few hours later. This page follows one storm, from the rain to the flow of the river.")
        + d.figure("basins", basins + charts + legend, T(
            f"Les 35 bassins ({n(1146)} km² au total), les points où leur eau entre dans le modèle, et les débits modélisés pour S1 et S2. Le bassin de la Ntahangwa est en orange. Bassins : routage D8 sur Copernicus GLO-90. Débits : calcul de cette page.",
            f"The 35 basins ({n(1146)} km² in all), the points where their water enters the model, and the modelled flows for S1 and S2. The Ntahangwa basin is in orange. Basins: D8 routing on Copernicus GLO-90. Flows: the computation on this page."),
            [(T("Calculs", "Runs"), "`ow_2024_normal_r10` (S1), `ow_2024_normal_r100` (S2)"), (T("Pas de temps", "Time step"), "5 min"), BRIEF["figures"], (T("Données", "Data"), files("hydrology.json", "map-region.json"))])
        + d.more("Lire les débits dans un tableau", "Read the flows in a table", values)
        + f'<section id="storms"><h2>{d.m(T("Quelle pluie ?", "How much rain?"))}</h2>'
        + d.p("Pour S1 et S2, on prend la plus forte pluie de 6 heures de chaque année dans ERA5, de 1981 à 2024, et on ajuste une loi de Gumbel à ces 44 valeurs ({ref:gumbel}).",
              "For S1 and S2, we take the largest 6-hour rain of each year in ERA5, from 1981 to 2024, and fit a Gumbel distribution to those 44 values ({ref:gumbel}).")
        + d.eq("gumbel", r"P_T = \mu - \beta \ln(-\ln(1 - \frac{1}{T}))", T("La pluie atteinte ou dépassée, en moyenne, une année sur $T$.", "The rain reached or exceeded, on average, in one year out of $T$."),
               [("P_T", T("pluie en 6 h, mm", "rain in 6 h, mm")), ("T", T("période de retour, années", "return period, years")), (r"\mu", T("position, environ 30,4 mm", "location, about 30.4 mm")), (r"\beta", T("échelle, environ 15,2 mm", "scale, about 15.2 mm"))],
               T("$\\mu$ et $\\beta$ sont déduits des pluies ajustées du tableau.", "$\\mu$ and $\\beta$ are recovered from the fitted rains in the table."))
        + freq
        + d.p(f"Il faut lire ce tableau avec prudence. Avec 44 ans de données, la valeur à 1 sur 100 est une extrapolation. Le plus fort maximum annuel de la série est de {n(g['largest_annual_max_mm'], 1)} mm, bien au-dessus des {n(100.4, 1)} mm de S2, et une loi GEV, plus souple, donne {n(167.9, 1)} mm. S2 n’est donc pas un pire cas.",
              f"This table needs care. With 44 years of data, the 1-in-100 value is an extrapolation. The largest yearly maximum in the series is {n(g['largest_annual_max_mm'], 1)} mm, well above the {n(100.4, 1)} mm of S2, and the more flexible GEV distribution gives {n(167.9, 1)} mm. So S2 is not a worst case.")
        + d.p(f"S3 reprend la pluie du scénario 4 de {{ref:emsn}} : {n(162.5, 1)} mm répartis également sur 8 heures.", f"S3 takes the rain of {{ref:emsn}} scenario 4: {n(162.5, 1)} mm spread evenly over 8 hours.")
        + d.eq("hyet", r"F(t) = \frac{s(t/D) - s(0)}{s(1) - s(0)} \, \, s(u) = \frac{1}{1 + \exp(-10(u - 0.35))}", T("La pluie commence doucement, atteint son maximum vers le tiers de l’averse, puis faiblit.", "Rain starts gently, is heaviest about a third of the way through the storm, then fades."),
               [("F", T("part de la pluie déjà tombée, de 0 à 1", "share of the rain already fallen, 0 to 1")), ("t", T("temps depuis le début de la pluie, h", "time since rain starts, h")), ("D", T("durée de l’averse, 6 h", "length of the storm, 6 h")), ("s, u", T("courbe en S et temps relatif, sans unité", "S-curve and relative time, no unit"))],
               T("Pour S3, $F = t/D$ avec $D = 8$ h. Aucune réduction pour l’étendue du bassin : une maille ERA5 est déjà une moyenne sur environ 780 km².", "For S3, $F = t/D$ with $D = 8$ h. No reduction for basin size: an ERA5 cell is already an average over about 780 km²."))
        + "</section>"
        + f'<section id="runoff"><h2>{d.m(T("Quelle part ruisselle ?", "How much runs off?"))}</h2>'
        + d.p("La méthode du numéro de courbe résume le sol et ce qui le couvre par un nombre, de 30 (forêt sur sable) à 98 (eau, béton). Les valeurs viennent de WorldCover et SoilGrids, avec les tables {ref:tr55}, comme dans la carte mondiale GCN250 ({ref:gcn}).",
              "The curve number method sums up the soil and what covers it in one number, from 30 (forest on sand) to 98 (water, concrete). Values come from WorldCover and SoilGrids with the tables of {ref:tr55}, as in the global GCN250 map ({ref:gcn}).")
        + d.eq("retention", r"S = \frac{25400}{\name{CN}} - 254", T("Plus le numéro de courbe est élevé, moins le sol retient d’eau.", "The higher the curve number, the less water the soil holds."),
               [("S", T("rétention potentielle, mm", "potential retention, mm")), (r"\name{CN}", T("numéro de courbe, sans unité", "curve number, no unit"))])
        + d.eq("runoff", T(r"Q = \cases{\frac{(P - 0.2 S)^2}{P + 0.8 S} & \text{si~} P > 0.2 S \; 0 & \text{sinon}}", r"Q = \cases{\frac{(P - 0.2 S)^2}{P + 0.8 S} & \text{if~} P > 0.2 S \; 0 & \text{otherwise}}"),
               T("Rien ne ruisselle tant que la pluie n’a pas mouillé le sol. Ensuite, chaque millimètre ruisselle davantage que le précédent.", "Nothing runs off until the rain has wetted the ground. After that, each millimetre runs off more than the one before."),
               [("Q", T("ruissellement cumulé, mm", "runoff so far, mm")), ("P", T("pluie cumulée, mm", "rain so far, mm"))],
               T("Calculée sur la pluie cumulée toutes les 5 minutes ; le ruissellement du pas est la différence. Humidité initiale moyenne (AMC II). Source : {ref:neh}, chapitre 10.", "Computed on the rain so far every 5 minutes; the runoff of a step is the difference. Average initial wetness (AMC II). Source: {ref:neh}, chapter 10."))
        + "</section>"
        + f'<section id="time"><h2>{d.m(T("En combien de temps ?", "How long does it take?"))}</h2>'
        + d.p("Le temps de concentration est le temps que met une goutte pour aller du point le plus éloigné du bassin jusqu’à sa sortie. Deux formules courantes donnent des valeurs très différentes ; le modèle prend leur moyenne géométrique.",
              "The time of concentration is how long a drop takes from the farthest point of the basin to its outlet. Two common formulas give very different values; the model takes their geometric mean.")
        + d.eq("kirpich", r"T_K = \frac{0.0195 L^{0.77} J^{-0.385}}{60}", T("Un trajet long ralentit l’eau, une forte pente l’accélère.", "A long path slows the water, a steep slope speeds it up."),
               [("T_K", T("temps de Kirpich, h", "Kirpich time, h")), ("L", T("plus long trajet de l’eau, m", "longest flow path, m")), ("J", T("pente moyenne du trajet, m/m", "mean slope of the path, m/m"))], T("Source : {ref:kirpich}, forme métrique.", "Source: {ref:kirpich}, metric form."))
        + d.eq("nrcs", r"T_N = \frac{1}{0.6} \cdot \frac{L_f^{0.8} (S_i + 1)^{0.7}}{1900 \sqrt{Y}}", T("La même idée, mais un sol qui retient l’eau la ralentit aussi.", "The same idea, but ground that holds water also slows it down."),
               [("T_N", T("temps NRCS, h", "NRCS time, h")), ("L_f", T("trajet, pieds : $3.28084 L$", "path, feet: $3.28084 L$")), ("S_i", T("rétention, pouces : $1000/\\name{CN} - 10$", "retention, inches: $1000/\\name{CN} - 10$")), ("Y", T("pente, %, au moins 0,5 : $100 J$", "slope, %, at least 0.5: $100 J$"))], T("Source : {ref:neh}, chapitre 15 ; le délai du bassin est divisé par 0,6.", "Source: {ref:neh}, chapter 15; the basin lag is divided by 0.6."))
        + d.eq("tc", r"T_c = \sqrt{T_K T_N}", T("La valeur retenue se place entre les deux.", "The value used sits between the two."), [("T_c", T("temps de concentration, h", "time of concentration, h"))])
        + d.eq("delay", r"t_0 = \frac{d}{v}", T("L’averse traverse la région : les bassins éloignés reçoivent la pluie plus tard, et les pointes n’arrivent pas toutes ensemble.", "The storm crosses the region: distant basins get the rain later, and the peaks do not all arrive together."),
               [("t_0", T("retard de la pluie, h", "delay of the rain, h")), ("d", T("distance du point d’entrée au centre de la ville, km", "distance from the inflow point to the city centre, km")), ("v", T("vitesse de l’averse, 20 km/h (hypothèse)", "speed of the storm, 20 km/h (assumed)"))]) + "</section>"
        + f'<section id="hydrograph"><h2>{d.m(T("Du ruissellement au débit", "From runoff to flow"))}</h2>'
        + d.p("L’hydrogramme unitaire est la réponse du bassin à 1 mm de ruissellement : le débit monte, passe par une pointe, puis redescend lentement.",
              "The unit hydrograph is how the basin answers 1 mm of runoff: the flow rises, peaks, then falls slowly.")
        + d.eq("uhpeak", r"t_p = 0.6 T_c + \frac{\Delta t}{2} \, \, q_p = \frac{0.208 A}{t_p}", T("Un grand bassin donne une pointe plus forte, un bassin lent une pointe plus faible.", "A large basin gives a higher peak, a slow basin a lower one."),
               [("t_p", T("temps de montée, h", "time to peak, h")), (r"\Delta t", T("pas de temps, 1/12 h", "time step, 1/12 h")), ("q_p", T("pointe pour 1 mm, m³/s", "peak for 1 mm, m³/s")), ("A", T("surface du bassin, km²", "basin area, km²"))])
        + d.eq("uh", r"q(t) = q_p (\frac{t}{t_p} \exp(1 - \frac{t}{t_p}))^{3.3}", T("La forme de la montée et de la descente, de 0 à $5 t_p$.", "The shape of the rise and fall, from 0 to $5 t_p$."), [("q", T("débit pour 1 mm de ruissellement, m³/s", "flow for 1 mm of runoff, m³/s"))],
               T("La courbe est ensuite mise à l’échelle pour que 1 mm entré donne exactement 1 mm sorti. Source : {ref:neh}, chapitre 16, forme gamma.", "The curve is then scaled so that 1 mm in gives exactly 1 mm out. Source: {ref:neh}, chapter 16, gamma form."))
        + d.eq("conv", r"q_i = \sum_{j=1}^{i} \Delta Q_j \cdot q(t_{i-j})", T("Chaque tranche de pluie lance sa propre petite crue. Le débit de la rivière est leur somme.", "Each slice of rain launches its own small flood. The flow of the river is their sum."),
               [("q_i", T("débit au pas $i$, m³/s", "flow at step $i$, m³/s")), (r"\Delta Q_j", T("ruissellement du pas $j$, mm", "runoff of step $j$, mm")), ("t_{i-j}", T("temps écoulé depuis le pas $j$, h", "time since step $j$, h"))]) + "</section>"
        + f'<section id="example"><h2>{d.m(T("Exemple complet : la Ntahangwa pendant S2", "Worked example: the Ntahangwa during S2"))}</h2>'
        + d.p(f"Le bassin fait {n(b6['area_km2'], 1)} km². Son numéro de courbe est {n(b6['cn'], 1)}. Il reçoit {n(100.4, 1)} mm en 6 heures.", f"The basin covers {n(b6['area_km2'], 1)} km². Its curve number is {n(b6['cn'], 1)}. It receives {n(100.4, 1)} mm in 6 hours.")
        + worked
        + d.p(f"Un script d’une centaine de lignes refait ce calcul sans aucune bibliothèque : [worked_example.py]({CODE}pipelines/method/worked_example.py). Comparé aux débits donnés au calcul `ow_2024_normal_r100`, l’écart est inférieur à 10⁻¹² m³/s à chaque pas de 5 minutes.",
              f"A script of about a hundred lines repeats it with no library: [worked_example.py]({CODE}pipelines/method/worked_example.py). Against the flows given to run `ow_2024_normal_r100`, the difference is under 10⁻¹² m³/s at every 5-minute step.")
        + "<pre>python3 pipelines/method/worked_example.py --basin 6 --scenario s2</pre></section>"
        + d.tool("runoff", T("Calculateur : de la pluie au débit de pointe", "Calculator: from rain to peak flow"), form,
                 T("Le même calcul que celui des scénarios, exécuté dans votre navigateur. Un point de la carte ci-dessus choisit aussi le bassin. Un test vérifie que les 35 bassins redonnent les valeurs de S1, S2 et S3. Le résultat est un débit entrant modélisé, pas une hauteur d’eau.",
                   "The same computation as in the scenarios, run in your browser. A dot on the map above also selects the basin. A test checks that all 35 basins give back the values of S1, S2 and S3. The result is a modelled inflow, not a water depth."))
        + d.more("Les 35 bassins et leurs débits de pointe", "All 35 basins and their peak flows", '<div class="scroll">' + d.table(["Id", T("Rivière", "River"), T("Surface, km²", "Area, km²"), T("Trajet, km", "Path, km"), T("Pente, %", "Slope, %"), "CN", "S1, m³/s", "S2, m³/s", "S3, m³/s"], basin_rows) + "</div>")
        + f'<section id="edges"><h2>{d.m(T("La Rusizi et le lac", "The Rusizi and the lake"))}</h2>'
        + d.p(f"Le bassin de la Rusizi remonte jusqu’au lac Kivu. Elle entre donc dans le modèle comme un débit constant, tiré de la réanalyse GloFAS v4 : {n(r['normal'], 1)} m³/s (médiane des débits journaliers), {n(r['annual_max'], 1)} m³/s (médiane des maxima annuels) ou {n(r['record'], 1)} m³/s (2016, le plus fort de 1997 à 2022).",
              f"The Rusizi basin reaches up to Lake Kivu. So the river enters the model as a constant flow, from the GloFAS v4 reanalysis: {n(r['normal'], 1)} m³/s (median daily flow), {n(r['annual_max'], 1)} m³/s (median yearly maximum) or {n(r['record'], 1)} m³/s (2016, the largest of 1997 to 2022).")
        + d.p("GloFAS surestime probablement la Rusizi, d’un facteur 1,5 à 3 : le 13 novembre 2020, il donnait 256 m³/s près de Gatumba quand une mesure en amont, à Kamanyola, donnait 156 m³/s. Lisez ces débits comme des valeurs hautes.",
              "GloFAS probably overstates the Rusizi, by a factor of 1.5 to 3: on 13 November 2020 it gave 256 m³/s near Gatumba, while a measurement upstream at Kamanyola gave 156 m³/s. Read these flows as upper values.")
        + d.table([T("Niveau du lac (EGM2008)", "Lake level (EGM2008)"), T("D’où il vient", "Where it comes from"), T("Utilisé dans", "Used in")], [
            [f"{n(769.89, 2)} m", T("moyenne 1992–2026, G-REALM", "mean 1992–2026, G-REALM"), T("matrice des 27 cas", "the 27 combinations")],
            [f"{n(772.50, 2)} m", T("pic du 18 mai 2024, G-REALM", "peak of 18 May 2024, G-REALM"), T("S1, S2 et la matrice", "S1, S2 and the matrix")],
            [f"{n(772.95, 2)} m", T("EMSN191, scénario 4", "EMSN191, scenario 4"), T("S3 et la matrice", "S3 and the matrix")]])
        + '<p class="note">Contains modified Copernicus Emergency Management Service information 2026.</p></section>'
        + f'<section id="limits"><h2>{d.m(T("Limites", "Limits"))}</h2>'
        + d.p("Les débits des rivières sont la plus grande incertitude du modèle. Aucun relevé de débit n’est disponible pour ces 35 bassins, si bien que ces hydrogrammes ne sont pas encore calibrés. La vitesse de l’averse et le temps de concentration sont des hypothèses ; la page {page:evaluation} montre ce qu’elles changent.",
              "River flows are the largest uncertainty in the model. No flow record is available for these 35 basins, so these hydrographs are not yet calibrated. The storm speed and the time of concentration are assumptions; the page {page:evaluation} shows what they change.") + "</section>")


def hydraulics(d):
    n = d.num
    cell = load("subgrid-cell.json")
    z = [v for row in cell["ground_m"] for v in row]
    lo, hi = min(z), max(z)
    top, level = hi + 0.8, cell["peak_level_m"]

    def volume(at):
        return sum(max(0, at - v) * 25 for v in z)
    steps = [lo + (top - lo) * i / 40 for i in range(41)]
    mean = sum(z) / 16
    plot = d.chart({"title": T("Volume stocké dans la cellule selon le niveau de l’eau", "Water stored in the cell against water level"), "x": [T("niveau de l’eau, m", "water level, m"), round(lo - .04, 1), round(top, 1)], "y": [T("Volume, m³", "Volume, m³"), 0, 800], "h": 260, "dx": 2, "d": 0, "xu": "m", "yu": "m³",
                    "s": [{"n": T("16 pixels", "16 pixels"), "c": BLUE, "x0": lo, "dx": (top - lo) / 40, "v": [round(volume(v), 1) for v in steps]}, {"n": T("fond plat", "flat bed"), "c": RUST, "x0": lo, "dx": (top - lo) / 40, "v": [round(max(0, v - mean) * 400, 1) for v in steps], "dash": True}],
                    "mark": [{"x": level, "y": round(volume(level), 1), "n": f"{n(volume(level))} m³"}]}, "chart plot")
    pixels = "".join(f'<div class="px{" wet" if v < level else ""}{" deep" if level - v > 1 else ""}" style="--g:{(v - lo) / (hi - lo):.2f};--d:{min(1, max(0, level - v) / 2.2):.2f}"><span>{n(level - v, 2) if v < level else ""}</span>{n(v, 2)}</div>' for v in z)

    def fact(label, key, unit, start):
        return f"<div><dt>{d.m(label)}</dt><dd>{d.out(key, unit, start)}</dd></div>"
    wet = [v for v in z if v < level]
    body = (f'<div class="bar needs-js" hidden><label style="flex:1">{d.m(T("Montez ou baissez l’eau", "Raise or lower the water"))}<input type="range" min="0" max="100" step="0.1" value="{(level - lo) / (top - lo) * 100:.1f}"></label></div>'
            f'<div class="cellplan"><div class="pixels" role="img" aria-label="{d.plain(T("Schéma d’une cellule de 20 m vue de dessus, divisée en 16 pixels de 5 m. Les pixels du canal, plus bas, sont les plus profonds.", "Diagram of one 20 m cell seen from above, split into 16 pixels of 5 m. The lower channel pixels are the deepest."))}">{pixels}</div>{plot}</div>'
            '<dl class="facts">' + fact(T("Niveau de l’eau", "Water level"), "level", "m", n(level, 2)) + fact(T("Volume stocké", "Water stored"), "volume", "m³", n(volume(level))) + fact(T("Avec un fond plat", "With a flat bed"), "flat", "m³", n(max(0, level - mean) * 400))
            + fact(T("Surface mouillée", "Wet area"), "wet", "%", n(len(wet) / 16 * 100)) + fact(T("Hauteur moyenne", "Mean depth"), "mean", "m", n(volume(level) / 400, 2)) + fact(T("Point le plus profond", "Deepest point"), "deep", "m", n(level - lo, 2)) + "</dl>")
    face = (f'<form><label>{d.m(T("Hauteur d’eau :", "Water depth:"))} {d.out("h", "m")}<input type="range" name="h" min="0.05" max="3" step="0.05" value="1"></label>'
            f'<label>{d.m(T("Pente de l’eau :", "Water slope:"))} {d.out("slopev", "m/km")}<input type="range" name="slope" min="0.1" max="20" step="0.1" value="2"></label>'
            f'<label>{d.m(T("Surface :", "Surface:"))} <select name="n"><option value="0.02">{d.t(T("route", "road"))} · n {n(0.02, 3)}</option><option value="0.035" selected>{d.t(T("terrain ouvert", "open ground"))} · n {n(0.035, 3)}</option><option value="0.045">{d.t(T("rivière encaissée", "incised river"))} · n {n(0.045, 3)}</option><option value="0.18">{d.t(T("bâti", "buildings"))} · n {n(0.18, 3)}</option></select></label></form>'
            + d.chart({"title": T("Débit par mètre de largeur au fil du temps", "Flow per metre of width over time"), "x": [T("secondes", "seconds"), 0, 600], "y": [T("Débit unitaire, m²/s", "Unit flow, m²/s"), 0, 2], "h": 230, "dx": 0, "d": 2, "xu": "s", "yu": "m²/s", "s": [{"n": T("face de cellule", "cell face"), "c": BLUE, "x0": 0, "dx": 5, "v": [0]}]}, "chart plot")
            + '<dl class="facts">' + fact(T("Pas de temps, {eq:step}", "Time step, {eq:step}"), "dt", "s", "–") + fact(T("Débit après 10 minutes", "Flow after 10 minutes"), "q", "m²/s", "–") + fact(T("Régime permanent, {eq:manning}", "Steady flow, {eq:manning}"), "manning", "m²/s", "–") + fact(T("Vitesse", "Velocity"), "u", "m/s", "–") + "</dl>")
    link = (f'<form style="grid-template-columns:1fr"><label>{d.m(T("Différence de niveau entre les deux bouts :", "Level difference between the two ends:"))} {d.out("dh", "m")}<input type="range" min="0" max="400" value="100"></label></form><dl class="facts">'
            + fact(T("Débit de la liaison", "Flow in the link"), "q", "m³/s", "–") + fact(T("Pluie évacuée sur 200 × 200 m", "Rain carried off 200 × 200 m"), "mm", "mm/h", "–") + "</dl>")
    settings = d.table([T("Réglage", "Setting"), T("Valeur", "Value"), T("Rôle", "Role")], [
        ["`dx`, `dy`", "20 m", T("taille des cellules", "cell size")], [T("pixels de sous-grille", "sub-grid pixels"), T("5 m, 10 niveaux", "5 m, 10 levels"), T("tables de volume et de profil", "volume and conveyance tables")],
        ["`alpha`", n(0.5, 1), T("sécurité du pas de temps, {eq:step}", "time-step safety, {eq:step}")], ["`huthresh`", f"{n(0.01, 2)} m", T("sous cette hauteur, une face est sèche", "below this depth, a face is dry")],
        ["`advection`", T("oui, premier ordre amont", "yes, first-order upwind"), T("l’eau garde son élan", "water keeps its momentum")], ["`viscosity`", f"{n(0.2, 1)} m²/s", T("lisse les tourbillons mal résolus", "smooths eddies the grid cannot resolve")],
        ["`theta`", n(1.0, 1), T("aucun lissage numérique du débit", "no numerical smoothing of the flow")], [T("Coriolis, vent, pression", "Coriolis, wind, pressure"), T("non", "no"), T("journal du calcul", "run log")],
        [T("infiltration", "infiltration"), T("numéro de courbe, sur la grille", "curve number, on the grid"), T("{eq:runoff}, appliquée à la pluie en ville", "{eq:runoff}, applied to rain on the city")],
        [T("durée", "length"), T("S1, S2 : 48 h ; S3 : 28 h", "S1, S2: 48 h; S3: 28 h"), T("dont 12 h de mise en eau avant la pluie", "including 12 h of filling before the rain")],
        [T("pas de temps moyen", "mean time step"), f"{n(1.35, 2)} / {n(1.32, 2)} / {n(1.20, 2)} s", "S1 / S2 / S3"]])
    return (
        d.p("Le modèle découpe la région en 915 822 cases de 20 m. Environ une fois par seconde, il se demande pour chaque case : combien d’eau entre, combien sort, et à quelle vitesse passe-t-elle à la voisine ? Répétée pendant 48 heures simulées, cette question donne la crue.",
            "The model cuts the region into 915,822 squares of 20 m. About once a second it asks, for each square: how much water comes in, how much leaves, and how fast does it move to the next one? Repeated over 48 simulated hours, that question gives the flood.")
        + d.figure("cell", body, T(
            f"**Schéma** d’une cellule de sous-grille, avec de vraies valeurs : cellule m = {cell['cell']['m']}, n = {cell['cell']['n']} du calcul S2, au bord de la Ntahangwa. En petit, l’altitude de chaque pixel ; en gras, la hauteur d’eau, en mètres. La position de départ est le niveau maximal modélisé.",
            f"**Diagram** of one sub-grid cell, with real values: cell m = {cell['cell']['m']}, n = {cell['cell']['n']} of run S2, beside the Ntahangwa. Small figures are the elevation of each pixel; bold figures are the water depth, in metres. The starting position is the highest modelled level."),
            [(T("Calcul", "Run"), "`ow_2024_normal_r100` (S2)"), (T("Cellule", "Cell"), T("20 m, 16 pixels de 5 m", "20 m, 16 pixels of 5 m")), BRIEF["figures"], (T("Données", "Data"), files("subgrid-cell.json"))], tool="subgrid")
        + d.p("Le solveur est SFINCS 2.5.0, développé par Deltares. Il résout une forme simplifiée des équations de Saint-Venant, décrite par {ref:leijnse}, à la suite de {ref:bates}. Les équations ci-dessous sont celles de la configuration calculée, vérifiées dans l’article et dans le code source de la version 2.5.0.",
              "The solver is SFINCS 2.5.0, developed by Deltares. It solves a simplified form of the shallow water equations, described by {ref:leijnse}, building on {ref:bates}. The equations below are those of the configuration we ran, checked against the paper and the version 2.5.0 source code.")
        + f'<section id="continuity"><h2>{d.m(T("Rien ne se perd : la continuité", "Nothing is lost: continuity"))}</h2>'
        + d.eq("volume", r"V^{t+\Delta t} = V^t + [(q_{x,1} - q_{x,2}) \Delta y + (q_{y,1} - q_{y,2}) \Delta x + R A] \Delta t", T("L’eau dans une cellule est celle d’avant, plus ce qui entre par ses quatre côtés, moins ce qui en sort, plus la pluie qui ne s’infiltre pas et les apports.", "The water in a cell is what was there, plus what enters through its four sides, minus what leaves, plus rain that does not soak in and any inflow."),
               [("V", T("volume dans la cellule, m³", "water in the cell, m³")), ("q_x, q_y", T("débit par mètre de largeur, m²/s ; 1 : face d’entrée, 2 : face de sortie", "flow per metre of width, m²/s; 1: upstream face, 2: downstream face")), (r"\Delta x, \Delta y", T("taille de la cellule, 20 m", "cell size, 20 m")), (r"\Delta t", T("pas de temps, s", "time step, s")), ("R", T("pluie nette et apports, m/s", "net rain and inflows, m/s")), ("A", T("surface de la cellule, 400 m²", "cell area, 400 m²"))],
               T("{ref:leijnse}, éq. 4, écrite en volume comme dans la version à sous-grille.", "{ref:leijnse}, Eq. 4, written in volume as in the sub-grid version."))
        + d.eq("level", r"\zeta^{t+\Delta t} = \name{Z}_{m,n}(V^{t+\Delta t})", T("Une table propre à chaque cellule dit quel niveau d’eau correspond à ce volume.", "A table made for each cell says which water level goes with that volume."),
               [(r"\zeta", T("niveau de l’eau, m", "water level, m")), (r"\name{Z}_{m,n}", T("table de la cellule (m, n), 10 niveaux", "table of cell (m, n), 10 levels"))])
        + "<h3>" + d.m(T("Pourquoi une sous-grille", "Why a sub-grid")) + "</h3>"
        + d.p("Un canal de 5 m disparaîtrait dans une cellule de 20 m dont on prendrait l’altitude moyenne. La sous-grille garde les 16 pixels de 5 m : l’eau remplit d’abord le canal, puis déborde ({fig:cell}). La même idée sert aux faces, où des tables donnent la hauteur, la rugosité et la part mouillée ({ref:vanormondt}).",
              "A 5 m channel would vanish in a 20 m cell reduced to its mean elevation. The sub-grid keeps the 16 pixels of 5 m: water fills the channel first, then spills over ({fig:cell}). The same idea is used at the faces, where tables give the depth, the roughness and the wet share ({ref:vanormondt}).") + "</section>"
        + f'<section id="momentum"><h2>{d.m(T("Ce qui pousse et ce qui freine", "What pushes and what holds back"))}</h2>'
        + d.eq("momentum", r"q^{t+\Delta t} = \frac{q^t + F \Delta t}{1 + g n^2 \Delta t \abs{q} h^{-7/3}}", T("Le nouveau débit est l’ancien, plus la poussée, le tout divisé par le frottement. Le frottement au dénominateur garde le calcul stable quand l’eau est mince.", "The new flow is the old one plus the push, all divided by friction. Friction in the denominator keeps the computation stable when water is thin."),
               [("q", T("débit par mètre de largeur à la face, m²/s", "flow per metre of width at the face, m²/s")), ("F", T("somme des forces, m²/s²", "sum of forces, m²/s²")), ("g", T("pesanteur, 9,81 m/s²", "gravity, 9.81 m/s²")), ("n", T("coefficient de Manning, s·m⁻¹ᐟ³", "Manning coefficient, s·m⁻¹ᐟ³")), ("h", T("hauteur d’eau à la face, m", "water depth at the face, m")), (r"\abs{q}", T("débit total, les deux directions réunies, m²/s", "total flow, both directions combined, m²/s"))],
               T("{ref:leijnse}, éq. 1 et 2 ; frottement en deux dimensions, réglage par défaut de la version 2.5.0. $h$ et $n$ viennent des tables de sous-grille.", "{ref:leijnse}, Eqs. 1 and 2; two-dimensional friction, the default of version 2.5.0. $h$ and $n$ come from the sub-grid tables."))
        + d.eq("force", r"F = -g h \frac{\partial \zeta}{\partial x} - \phi (\frac{\partial (q_x u)}{\partial x} + \frac{\partial (q_y u)}{\partial y}) + \nu h \nabla^2 u", T("Trois forces : la pente de la surface de l’eau, l’élan que l’eau transporte avec elle, et un léger lissage des tourbillons.", "Three forces: the slope of the water surface, the momentum the water carries with it, and a slight smoothing of eddies."),
               [("u", T("vitesse dans la direction x, m/s", "velocity in direction x, m/s")), (r"\phi", T("part mouillée de la face, de 0 à 1", "wet share of the face, 0 to 1")), (r"\nu", T("viscosité, 0,2 m²/s", "viscosity, 0.2 m²/s"))],
               T("Écrite pour x ; la direction y est symétrique. L’élan (advection) est discrétisé au premier ordre amont et limité à $h$ fois 1 m/s². Vent et force de Coriolis sont absents. C’est la forme appelée SFINCS-SSWE dans l’article, plus complète que la forme inertielle locale (SFINCS-LIE).", "Written for x; direction y is symmetrical. The momentum term (advection) uses a first-order upwind scheme and is limited to $h$ times 1 m/s². Wind and Coriolis are absent. The paper calls this form SFINCS-SSWE; it is more complete than the local inertial form (SFINCS-LIE)."))
        + d.eq("manning", r"q_e = \frac{h^{5/3}}{n} \sqrt{J}", T("Quand la poussée et le frottement s’équilibrent, l’équation redonne la formule de Manning.", "When push and friction balance, the equation gives back Manning’s formula."), [("q_e", T("débit unitaire à l’équilibre, m²/s", "unit flow at balance, m²/s")), ("J", T("pente de l’eau, m/m", "water slope, m/m"))],
               T("Obtenue en posant $q^{t+\\Delta t} = q^t$ et $F = g h J$ dans {eq:momentum}.", "Obtained by setting $q^{t+\\Delta t} = q^t$ and $F = g h J$ in {eq:momentum}.")) + "</section>"
        + d.tool("face", T("Une face de cellule, pas à pas", "One cell face, step by step"), face,
                 T("Un calcul simple des équations {eq:momentum} et {eq:step} pour une face isolée, sans advection ni viscosité, avec les réglages du modèle. Ce n’est pas un résultat de SFINCS.", "A small computation of {eq:momentum} and {eq:step} for one isolated face, without advection or viscosity, with the settings of the model. It is not a SFINCS result."))
        + f'<section id="step"><h2>{d.m(T("Un pas de temps assez court", "A short enough time step"))}</h2>'
        + d.eq("step", r"\Delta t = \alpha \min(\frac{\Delta x}{\max(\sqrt{g h}, \abs{u})})", T("Entre deux calculs, l’onde la plus rapide ne doit pas traverser plus de la moitié d’une cellule. La cellule la plus exigeante fixe le pas de toutes les autres.", "Between two computations the fastest wave must not cross more than half a cell. The most demanding cell sets the step for all the others."), [(r"\alpha", T("coefficient de sécurité, 0,5", "safety factor, 0.5"))],
               T("{ref:leijnse}, section 2.1, condition de Courant ; la version 2.5.0 tient aussi compte de la vitesse. L’article utilise 0,75 par défaut ; ces calculs utilisent 0,5.", "{ref:leijnse}, section 2.1, Courant condition; version 2.5.0 also takes velocity into account. The paper’s default is 0.75; these runs use 0.5."))
        + settings + "</section>"
        + f'<section id="edges"><h2>{d.m(T("Au départ et aux bords", "At the start and at the edges"))}</h2>'
        + d.ul(T("**Au départ**, le lac est à son niveau et la terre est sèche. Pendant 12 heures, seuls le lac et la Rusizi agissent. La pluie vient ensuite.", "**At the start**, the lake is at its level and the land is dry. For 12 hours only the lake and the Rusizi act. Then the rain begins."),
               T("**Les rivières** entrent en 36 points : 35 hydrogrammes et la Rusizi à débit constant.", "**Rivers** enter at 36 points: 35 hydrographs and the Rusizi at a constant flow."),
               T("**Le lac** forme 1 250 cellules de bord ouvert, à niveau constant, qui laissent sortir l’eau et les ondes.", "**The lake** forms 1,250 open edge cells, at a constant level, which let water and waves out."),
               T("**Ailleurs**, le bord est fermé, sur les collines.", "**Elsewhere** the edge is closed, on the hills."))
        + d.eq("lake", r"q_b = h [2 \sqrt{\frac{g}{h}} (\zeta_b - \zeta_0) - \sqrt{\frac{g}{h}} (\zeta_i - \zeta_0)] + q_m", T("Le bord impose le niveau du lac, tout en laissant sortir les ondes venues de l’intérieur au lieu de les renvoyer.", "The edge imposes the lake level while letting waves from inside leave instead of bouncing them back."),
               [("q_b", T("débit au bord, positif vers l’intérieur, m²/s", "flow at the edge, positive inwards, m²/s")), (r"\zeta_b", T("niveau imposé du lac, m", "imposed lake level, m")), (r"\zeta_0", T("niveau moyen au bord, m", "mean level at the edge, m")), (r"\zeta_i", T("niveau dans la première cellule, m", "level in the first cell, m")), ("q_m", T("débit moyen au bord, filtré sur 60 s, m²/s", "mean flow at the edge, filtered over 60 s, m²/s"))],
               T("Bord faiblement réfléchissant, {ref:leijnse}, éq. 9.", "Weakly reflective boundary, {ref:leijnse}, Eq. 9.")) + "</section>"
        + f'<section id="drainage"><h2>{d.m(T("Canaux, caniveaux et collecteurs", "Channels, drains and collectors"))}</h2>'
        + d.p("398,9 km de lits, dont 236,2 km de caniveaux le long des grandes routes, sont creusés dans la sous-grille à 5 m. Dans huit quartiers centraux, 320 liaisons représentent des collecteurs enterrés : 253 mènent à une rivière, 67 au lac.",
              "398.9 km of beds, including 236.2 km of drains along main roads, are cut into the 5 m sub-grid. In eight central quarters, 320 links stand for buried collectors: 253 lead to a river, 67 to the lake.")
        + d.eq("link", r"Q_l = c \sqrt{\zeta_1 - \zeta_2}", T("La liaison coule d’autant plus que l’eau est haute à l’entrée. Elle ne coule que vers l’aval.", "The link carries more when water stands higher at its inlet. It only flows downstream."),
               [("Q_l", T("débit de la liaison, m³/s", "flow in the link, m³/s")), ("c", T("coefficient, 0,333 m²·⁵/s", "coefficient, 0.333 m²·⁵/s")), (r"\zeta_1, \zeta_2", T("niveaux à l’entrée et à la sortie, m", "levels at the inlet and outlet, m"))],
               T("{ref:sfincs}, liaison à clapet, relaxation sur 10 s.", "{ref:sfincs}, check valve link, 10 s relaxation."))
        + d.p("La valeur 0,333 correspond à une pluie de 30 mm/h sur un carré de 200 m, mais seulement quand la différence de niveau est de 1 m. Dans S2, 99 des 320 liaisons dépassent 0,333 m³/s à leur maximum, et la plus chargée atteint 2,49 m³/s, soit une différence de niveau d’environ 56 m selon {eq:link}. Ce n’est donc pas une capacité plafond.",
              "The value 0.333 stands for 30 mm/h of rain over a 200 m square, but only when the level difference is 1 m. In S2, 99 of the 320 links exceed 0.333 m³/s at their peak, and the busiest reaches 2.49 m³/s, a level difference of about 56 m by {eq:link}. So it is not a ceiling on capacity.")
        + "</section>"
        + d.tool("link", T("Débit d’une liaison", "Flow in one link"), link, T("Application directe de l’équation {eq:link}.", "Direct use of {eq:link}."))
        + f'<section id="balance"><h2>{d.m(T("Le bilan de l’eau", "The water balance"))}</h2>'
        + d.table([T("Pendant S2, 48 h", "During S2, 48 h"), T("Millions de m³", "Million m³")], [
            [T("Pluie sur le domaine", "Rain on the domain"), n(36.8, 1)], [T("Infiltration", "Infiltration"), "−" + n(15.2, 1)], [T("Rivières, Rusizi comprise", "Rivers, Rusizi included"), n(107.4, 1)],
            [T("Eau restée sur place", "Water still there at the end"), "−" + n(16.6, 1)], [T("Sortie vers le lac (déduite)", "Left through the lake (deduced)"), n(112.4, 1)]])
        + d.p("La sortie vers le lac est la différence des autres lignes. Elle n’est pas mesurée séparément, donc ce bilan ne prouve pas à lui seul que le calcul est juste.", "The outflow to the lake is the difference of the other rows. It is not measured on its own, so this balance alone does not prove the computation right.") + "</section>"
        + f'<section id="limits"><h2>{d.m(T("Limites", "Limits"))}</h2>'
        + d.p("Les largeurs, les profondeurs et les collecteurs sont supposés. Aucune buse n’est modélisée. L’eau ne transporte ni boue ni débris, et les berges ne s’érodent pas. Le modèle n’est pas encore calibré.", "Widths, depths and collectors are assumed. No culvert is modelled. The water carries no mud or debris, and banks do not erode. The model is not yet calibrated.") + "</section>")


BUILD = {"overview": overview, "terrain": terrain, "hydrology": hydrology, "hydraulics": hydraulics, "scenarios": scenarios, "evaluation": evaluation, "twin": twin, "reproducibility": reproducibility}
LEAD = {
    "overview": T("Comment des données ouvertes et un solveur hydraulique deviennent une carte des inondations possibles à Bujumbura.", "How open data and a hydraulic solver become a map of possible floods in Bujumbura."),
    "terrain": T("Les mesures de départ, et comment retrouver le sol sous les toits et les arbres.", "The measurements we start from, and how to find the ground beneath roofs and trees."),
    "hydrology": T("De l’averse sur les collines au débit des rivières, avec un exemple que vous pouvez refaire.", "From rain on the hills to flow in the rivers, with an example you can repeat."),
    "hydraulics": T("Les équations qui déplacent l’eau d’une case à l’autre, et les réglages exacts du calcul.", "The equations that move water from one square to the next, and the exact settings of the runs."),
    "scenarios": T("Trois pluies, 27 combinaisons, et ce que l’eau atteint.", "Three storms, 27 combinations, and what the water reaches."),
    "evaluation": T("Ce que l’on peut vérifier aujourd’hui, et ce qu’il faut pour aller plus loin.", "What can be checked today, and what it takes to go further."),
    "twin": T("Des couches de données à une ville que l’on peut survoler.", "From data layers to a city you can fly over."),
    "reproducibility": T("Versions, réglages, fichiers et références pour refaire ou citer ce travail.", "Versions, settings, files and references to repeat or cite this work."),
}


def write(maps):
    from method_pages_2 import PROVENANCE
    (METHOD / "method.css").write_text(CSS, encoding="utf-8")
    (DATA / "figures.json").write_text(json.dumps([{"figure": FIGS[k][0], "page": FIGS[k][1], **v} for k, v in PROVENANCE.items()], indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    for lang in ("fr", "en"):
        for key, build in BUILD.items():
            d = Doc(lang, EQS, FIGS, REFS, PAGES)
            html = d.frame(key, LEAD[key], build(d), maps[lang])
            out = WEB / "public" / d.href(key).strip("/") / "index.html"
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(glue(html, lang), encoding="utf-8")
