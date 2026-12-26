#!/usr/bin/env python3
"""Write the public documentation, public/docs/ (French) and public/docs/en/ (English).

Run from web/: python3 scripts/docs.py. Edit the scripts, not the HTML. docs_shell.py holds the plan of the documentation
and the frame of every page; this file the landing page and the guide pages; docs_architecture.py the architecture page;
method_pages.py the pages "How Servunt built the flood twin" (their charts need node). public/docs/docs.css, nav.js and
search.js are written by hand. Figures come from docs/METHODS.md, docs/LIMITATIONS.md, docs/DATA_LICENSES.md and the
published lab.json of release v20261217.
"""
from html import escape
from types import SimpleNamespace

from docs_architecture import architecture
from docs_shell import MAP, OUT, TITLES, TREE, T, href, shell, write_index
from method_kit import glue
from method_pages import write as write_method

CONTACT = "support@servunt.com"
BRIDGE = "&scenario=s2&minute=240&place=bridge-ntahangwa-rn5"


def guide(lang):
    """{path: (one-line summary, body)} of the guide pages, and the landing page under ""."""
    def t(pair):
        return pair[lang]

    def e(pair):
        return escape(pair[lang], quote=False)

    def p(fr, en, cls=""):
        attr = f' class="{cls}"' if cls else ""
        return f"<p{attr}>{e(T(fr, en))}</p>"

    def ul(*items):
        return "<ul>" + "".join(f"<li>{e(i)}</li>" for i in items) + "</ul>"

    def table(head, rows):
        labels = [t(h) for h in head]
        body = "".join("<tr>" + "".join(f'<td data-l="{escape(labels[i])}">{e(c)}</td>' for i, c in enumerate(r)) + "</tr>" for r in rows)
        return "<table><thead><tr>" + "".join(f"<th scope=\"col\">{escape(x)}</th>" for x in labels) + f"</tr></thead><tbody>{body}</tbody></table>"

    def figure(name, width, height, alt, caption):
        return (f'<figure><img src="/docs/img/{name}" width="{width}" height="{height}" loading="lazy" alt="{escape(t(alt))}">'
                f"<figcaption>{e(caption)}</figcaption></figure>")

    def number(n):
        return f"{n:,}".replace(",", " " if lang == "fr" else ",")

    part = {}
    part["see"] = (
         p("Buja Flood Twin montre, en 3D et dans un navigateur, comment des pluies, les rivières et le lac Tanganyika "
           "pourraient inonder Bujumbura. Trois pluies modélisées se jouent par pas de 30 minutes.",
           "Buja Flood Twin shows, in 3D and in a web browser, how rain, the rivers and Lake Tanganyika could flood "
           "Bujumbura. Three modelled storms play in half-hour steps.")
         + figure("city.webp", 1280, 724, T("Vue 3D de Bujumbura avec les hauteurs d’eau modélisées", "3D view of Bujumbura with modelled water depths"),
                  T("Hauteur d’eau maximale modélisée pendant la pluie S2, vue depuis le lac. Jaune : 0,1 m ou plus ; orange : 0,5 m ; rouge : 1,5 m.",
                    "Highest modelled water depth during storm S2, seen from the lake. Yellow: 0.1 m or more; orange: 0.5 m; red: 1.5 m."))
    )
    part["storms"] = (
         table([T("Scénario", "Scenario"), T("Pluie", "Rain"), T("Lac (EGM2008)", "Lake (EGM2008)"), T("Rusizi", "Rusizi")], [
             [T("S1 · pluie fréquente, 1 chance sur 10 par an", "S1 · frequent storm, 1-in-10 chance a year"), T("64,6 mm en 6 h", "64.6 mm in 6 h"), T("772,50 m", "772.50 m"), T("294 m³/s", "294 m³/s")],
             [T("S2 · pluie forte, 1 chance sur 100 par an", "S2 · severe storm, 1-in-100 chance a year"), T("100,4 mm en 6 h", "100.4 mm in 6 h"), T("772,50 m", "772.50 m"), T("294 m³/s", "294 m³/s")],
             [T("S3 · lac haut, pluie longue", "S3 · high lake, long rain"), T("162,5 mm en 8 h", "162.5 mm in 8 h"), T("772,95 m", "772.95 m"), T("294 m³/s", "294 m³/s")],
         ])
         + p("S3 inonde la plus grande surface, mais n’est pas le pire partout : sa pluie est étalée, et certains lieux sont plus profonds en S2.",
             "S3 floods the largest area but is not the worst case everywhere: its rain is spread out, and some places are deeper in S2."))
    part["use"] = (
         "<ol>" + "".join(f"<li>{e(i)}</li>" for i in [
             T("Choisissez S1, S2 ou S3 en bas de l’écran, puis appuyez sur lecture. « Pic » montre la plus haute valeur de chaque point.",
               "Choose S1, S2 or S3 at the bottom of the screen, then press play. “Peak” shows the highest value at each point."),
             T("Touchez « Lieux », cherchez un pont, une école ou un centre de santé : on voit la hauteur d’eau au fil des heures.",
               "Open “Places” and look for a bridge, a school or a health centre to see the water depth hour by hour."),
             T("« Comparer » met les trois scénarios côte à côte.", "“Compare” puts the three scenarios side by side."),
             T("« Planification » présente les bâtiments touchés et les effets modélisés de changements de caniveaux.",
               "“Planning” shows the buildings reached and the modelled effect of changes to drains."),
             T("Le bouton de téléchargement exporte les chiffres (CSV) et un rapport (PDF).",
               "The download button exports the figures (CSV) and a report (PDF)."),
         ]) + "</ol>"
         + f'<p><a class="button" href="{MAP[lang]}">{e(T("Ouvrir la carte 3D", "Open the 3D map"))}</a> '
           f'<a href="{MAP[lang]}{BRIDGE.replace("&", "&amp;")}">{e(T("Exemple : le pont de la Ntahangwa sur la RN5", "Example: the Ntahangwa bridge on the RN5"))}</a></p>'
         + p("La vue 3D demande un navigateur récent. Elle fonctionne mieux sur un ordinateur que sur un téléphone.",
             "The 3D view needs a recent browser. It works better on a computer than on a phone.", "note"))
    part["model"] = (
         p("Chaque résultat est calculé à l’avance avec SFINCS, un solveur libre de Deltares. Le site ne fait que l’afficher.",
           "Every result is computed in advance with SFINCS, an open solver from Deltares. The site only displays it.")
         + table([T("Élément", "Part"), T("Ce qui est utilisé", "What is used"), T("Ce qui l’affinera", "What will sharpen it")], [
             [T("Grille", "Grid"), T("Cellules de 20 m sur 28 × 20 km ; une sous-grille de 5 m porte les canaux", "20 m cells over 28 × 20 km; a 5 m sub-grid holds channels"),
              T("Des zones à maille de 5 m pour les rues étroites", "5 m zones for narrow streets")],
             [T("Sol", "Ground"), T("Relief satellite Copernicus GLO-30, abaissé sous les bâtiments et les arbres", "Copernicus GLO-30 satellite terrain, lowered under buildings and trees"),
              T("Un levé lidar ou drone, pour les détails de moins de 60 à 100 m", "A lidar or drone survey, for detail under about 60 to 100 m")],
             [T("Pluie", "Rain"), T("Pluies de projet tirées d’ERA5", "Design storms from ERA5"), T("Les relevés des pluviomètres locaux", "Local rain gauge records")],
             [T("Rivières", "Rivers"), T("35 apports de pluie sur environ 1 146 km² de bassins ; la Rusizi à débit constant (GloFAS)", "35 rain-fed inflows from about 1,146 km² of catchment; the Rusizi as a constant flow (GloFAS)"),
              T("Des relevés de débit : le gain le plus important", "River flow records: the largest gain")],
             [T("Lac", "Lake"), T("Niveau du Tanganyika par altimétrie satellite", "Lake Tanganyika level from satellite altimetry"),
              T("Le rattachement des échelles locales à la même référence", "Tying local gauges to the same datum")],
             [T("Caniveaux", "Drains"), T("Canaux principaux, fossés de route et collecteurs de huit quartiers centraux", "Main channels, roadside drains and collectors in eight central quarters"),
              T("Des mesures de terrain, à la place des tailles types", "Field measurements, in place of typical sizes")],
             [T("Bâtiments et habitants", "Buildings and people"), T("Environ 211 000 emprises en données ouvertes ; WorldPop 2020", "About 211,000 open-data footprints; WorldPop 2020"),
              T("Une cartographie complétée dans les îlots denses", "Fuller mapping in dense blocks")],
         ])
         + f'<p><a class="button" href="{href("method", lang)}">{e(T("Comment Servunt a construit le jumeau", "How Servunt built the flood twin"))}</a></p>'
         + p("Huit pages pour les chercheurs et les curieux : données, équations, scénarios, comparaison, images et fichiers à télécharger.",
             "Eight pages for researchers and the curious: data, equations, scenarios, comparison, pictures and files to download.", "note"))
    part["measures"] = (
         p(f"Dans une expérience, des caniveaux ont été ajoutés le long des rues résidentielles de la plaine nord, pour la pluie "
           f"à 1 chance sur 100. Les bâtiments avec au moins 0,5 m d’eau passent de {number(3268)} à {number(3121)}. "
           "Mais 174 bâtiments sortent de cette zone et 27 y entrent : le gain n’est pas le même pour tous.",
           f"In one experiment, drains were added along residential streets on the northern plain, for the 1-in-100 storm. "
           f"Buildings with at least 0.5 m of water fell from {number(3268)} to {number(3121)}. "
           "But 174 buildings left that zone and 27 entered it: not everyone gained.")
         + p("Quand les caniveaux existants sont à moitié bouchés, 45 bâtiments entrent dans la zone et 6 en sortent.",
             "When the existing drains are half blocked, 45 buildings enter the zone and 6 leave it.")
         + p("Les caniveaux ont des tailles types, et ces calculs utilisent la Rusizi à son pic annuel habituel (551 m³/s) : ne comparez pas ces nombres avec S1 à S3.",
             "The drains have typical sizes, and these runs use the Rusizi at its usual yearly peak (551 m³/s): do not compare these counts with S1 to S3.", "note"))
    part["checked"] = (
         ul(
             T("La même pluie peut être rejouée en changeant une seule chose à la fois.", "The same storm can be repeated with one change at a time."),
             T("Les données et les hypothèses de chaque calcul sont notées.", "Inputs and assumptions are written down for every run."),
             T("Pour le lac haut et la pluie longue, comparé à la carte modélisée de Copernicus (EMSN191), le recouvrement des terres inondées (CSI) est de 0,57, le taux de détection de 0,77 et la proportion de fausses alarmes de 0,32. C’est une comparaison entre deux modèles séparés, qui partagent une partie de leurs données d’entrée.",
               "For the high lake and long rain, compared with the modelled Copernicus map (EMSN191), the overlap of flooded land (CSI) is 0.57, the hit rate 0.77 and the false-alarm ratio 0.32. This compares two separate models that share some inputs."))
    )
    part["before"] = (
         ul(
             T("Les résultats sont des scénarios modélisés, pas encore calibrés sur des crues mesurées.",
               "Results are modelled scenarios, not yet calibrated against measured floods."),
             T("Le moment d’arrivée des rivières compte. Pour S2, dans la zone centrale, la surface inondée plausible va de 50,8 à 83,4 km² ; la carte montre la valeur médiane, 61,5 km².",
               "River timing matters. For S2 in the central area, the plausible flooded area runs from 50.8 to 83.4 km²; the map shows the middle value, 61.5 km²."),
             T("La carte sert à comparer des quartiers et des mesures. Pour une rue précise ou un chantier, complétez par un relevé de terrain.", "The map is for comparing neighbourhoods and measures. For one street or for works, add a field survey.")))
    part["official"] = (
         p("Seuls l’IGEBU et la protection civile donnent des alertes officielles au Burundi. Ce site n’en donne aucune et ne doit pas servir à décider d’une évacuation.",
             "Only IGEBU and civil protection issue official warnings in Burundi. This site issues none and must not be used to decide on an evacuation.", "warning"))
    part["studio"] = (
         p("Un ingénieur dessine un mur, une route surélevée, un caniveau, un bassin, un bâtiment ou une buse dans une zone de 2 km, à 5 m de maille. "
           "Sa carte graphique calcule une esquisse, puis SFINCS vérifie le même dessin.",
           "An engineer draws a wall, raised road, drain, pond, building or culvert in a 2 km zone with 5 m cells. "
           "Their graphics card computes a draft, then SFINCS checks the same drawing.")
         + figure("studio.webp", 1120, 635, T("Écran de l’atelier sur la zone de Buterere", "The studio screen on the Buterere zone"),
                  T("L’atelier sur Buterere, situation présente. Il n’est pas encore en ligne : il sert en séances accompagnées.",
                    "The studio on Buterere, present situation. It is not online yet: it is used in guided sessions."))
         + p("Les cellules de 5 m n’ajoutent aucun détail de levé : le relief reste celui d’un produit satellite à 30 m.",
             "5 m cells add no survey detail: the terrain is still a 30 m satellite product.", "note"))
    part["partners"] = (
         p("Servunt Burundi, enregistrée au Burundi, crée des systèmes d’alerte, des tableaux de bord 3D et des outils de suivi des risques. Nous cherchons des partenaires parmi les institutions, les organisations humanitaires, les universités et les bailleurs. Pour commencer : un quartier, votre équipe et deux séances de travail, sans frais.",
           "Servunt Burundi, registered in Burundi, builds alerting systems, 3D dashboards and risk-monitoring tools. We are looking for partners among institutions, humanitarian organisations, universities and funders. To start: one neighbourhood, your team and two working sessions, at no cost.")
    )
    part["needs"] = (
         ul(T("des photos de traces de crue, avec la date et le lieu ;", "photos of flood marks, with date and place;"),
              T("la largeur et la profondeur mesurées de caniveaux ;", "measured widths and depths of drains;"),
              T("les endroits où l’eau reste, et les caniveaux souvent bouchés ;", "places where water stays, and drains that are often blocked;"),
              T("une relecture par un hydraulicien.", "a review by a hydraulic engineer."))
    )
    part["contact"] = (
         f'<p><a class="button" href="mailto:{CONTACT}">{CONTACT}</a></p>'
         + p("N’envoyez pas de photo où l’on reconnaît des personnes.", "Do not send photos in which people can be recognised.", "note"))
    part["licence"] = (
         p("Les couches d’inondation publiées sont sous licence CC BY 4.0 (« Bujumbura Flood Twin »).",
           "The published flood layers are under CC BY 4.0 (“Bujumbura Flood Twin”)."))
    part["sources"] = (
         ul(T("Bâtiments : Google Open Buildings (CC BY 4.0) et © les contributeurs d’OpenStreetMap (ODbL).", "Buildings: Google Open Buildings (CC BY 4.0) and © OpenStreetMap contributors (ODbL)."),
              T("Bâtiments ajoutés dans la plaine de Gatumba (vue 3D seulement) : Google Open Buildings v3 (CC BY 4.0) et Microsoft Building Footprints (CDLA-Permissive 2.0).",
                "Buildings added on the Gatumba plain (3D view only): Google Open Buildings v3 (CC BY 4.0) and Microsoft Building Footprints (CDLA-Permissive 2.0)."),
              T("Rivières, ponts, lieux et frontière : © les contributeurs d’OpenStreetMap (ODbL).", "Rivers, bridges, places and border: © OpenStreetMap contributors (ODbL)."),
              T("Arbres : Meta & WRI High Resolution Canopy Height (CC BY 4.0).", "Trees: Meta & WRI High Resolution Canopy Height (CC BY 4.0)."),
              T("Habitants : WorldPop, University of Southampton (CC BY 4.0).", "People: WorldPop, University of Southampton (CC BY 4.0)."),
              T("Calculs : ERA5 et EMSN191 (services Copernicus), ESA WorldCover 2021, ISRIC SoilGrids ; lac : G-REALM (USDA, NASA). Contient des informations modifiées du service d’urgence Copernicus 2026 (GloFAS).",
                "Model inputs: ERA5 and EMSN191 (Copernicus services), ESA WorldCover 2021, ISRIC SoilGrids; lake: G-REALM (USDA, NASA). Contains modified Copernicus Emergency Management Service information 2026 (GloFAS)."))
         + '<p class="note">Contains modified Copernicus DEM GLO-30 data, © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, '
           "provided under COPERNICUS by the European Union and ESA; all rights reserved.</p>")


    def section(i, title, html):
        return f'<section id="{i}"><h2>{e(title)}</h2>{html}</section>'

    # the calibration status is said once per page that shows results
    status = section("limits", T("Limites", "Limits"), f'<p>{e(T("Ces résultats sont des scénarios modélisés, pas encore calibrés sur des crues mesurées.", "These results are modelled scenarios, not yet calibrated against measured floods."))} '
                     f'<a href="{href("limits", lang)}">{e(T("Ce qu’il faut savoir avant d’utiliser un chiffre", "What to know before you use a number"))}</a></p>')
    helpers = SimpleNamespace(e=e, p=p, ul=ul, table=table, section=section)
    asks = [
        (T("Quelle hauteur d’eau est modélisée à un endroit ?", "How deep is the modelled water at a place?"), "map", "#use"),
        (T("À quel point peut-on se fier à un chiffre ?", "How far can a number be trusted?"), "limits", ""),
        (T("Que change un caniveau de plus ?", "What does one more drain change?"), "planning", ""),
        (T("Quelles équations sont résolues ?", "Which equations are solved?"), "method/hydraulics", ""),
        (T("Puis-je refaire un calcul moi-même ?", "Can I repeat a computation myself?"), "method/hydrology", "#example"),
        (T("De quoi le système est-il fait ?", "What is the system made of?"), "architecture", ""),
    ]
    former = {"map": "see", "model": "model", "planning": "measures", "limits": "limits", "partners": "partners", "data": "data"}  # anchors of the single page
    plan = "".join(
        f'<li><h3>{e(b)}</h3><ul{" class=\"wide\"" if len(leaves) > 6 else ""}>'
        + "".join(f'<li{f" id=\"{former[q]}\"" if q in former else ""}><a href="{href(q, lang)}">{e(title)}</a><span>{e(words)}</span></li>' for q, title, words in leaves) + "</ul></li>"
        for b, leaves in TREE)
    landing = (
        f'<div class="hero"><div><h1>{e(T("Comprendre les inondations modélisées de Bujumbura", "Understanding the modelled floods of Bujumbura"))}</h1>'
        f'<p class="lead">{e(T("Ce que montre la carte 3D, comment chaque chiffre est calculé, et ce qu’il permet de dire.", "What the 3D map shows, how each number is computed, and what it can tell you."))}</p>'
        f'<p class="actions"><a class="button" href="{href("map", lang)}">{e(T("Lire la carte", "Read the map"))}</a><a class="button plain" href="{href("method", lang)}">{e(T("Voir la méthode", "See the method"))}</a></p></div>'
        + figure("city.webp", 1280, 724, T("Vue 3D de Bujumbura avec les hauteurs d’eau modélisées", "3D view of Bujumbura with modelled water depths"),
                 T("Hauteur d’eau maximale modélisée pendant la pluie S2, vue depuis le lac.", "Highest modelled water depth during storm S2, seen from the lake.")).replace(' loading="lazy"', "")
        + "</div>"
        + section("ask", T("Partir d’une question", "Start from a question"), '<ul class="ask">' + "".join(
            f'<li><a href="{href(q, lang)}{a}">{e(words)}<span>{e(TITLES[q])}</span></a></li>' for words, q, a in asks) + "</ul>")
        + section("plan", T("Le plan de la documentation", "The plan of the documentation"), f'<div class="plan"><b>Documentation</b><ul>{plan}</ul></div>')
        + f'<section id="official"><p class="warning">{e(T("Cette documentation décrit des scénarios modélisés. Seuls l’IGEBU et la protection civile donnent des alertes officielles au Burundi.", "This documentation describes modelled scenarios. Only IGEBU and civil protection issue official warnings in Burundi."))}</p></section>')
    return {
        "": (T("Documentation de Buja Flood Twin, scénarios d’inondation modélisés pour Bujumbura.", "Documentation of Buja Flood Twin, modelled flood scenarios for Bujumbura.")[lang], landing),
        "map": (t(T("Ce que montrent les couleurs, les trois scénarios et les boutons.", "What the colours, the three scenarios and the buttons show.")),
                part["see"] + section("storms", T("Les trois scénarios", "The three scenarios"), part["storms"]) + section("use", T("Se servir de la vue 3D", "Using the 3D view"), part["use"]) + status),
        "planning": (t(T("Changer une seule chose, refaire le calcul, et regarder qui gagne et qui reçoit plus d’eau.", "Change one thing, run the computation again, and see who gains and who gets more water.")),
                     section("measures", T("Des caniveaux de plus, ou à moitié bouchés", "More drains, or half-blocked ones"), part["measures"]) + section("studio", T("En préparation : l’atelier d’aménagement", "In development: the design studio"), part["studio"]) + status),
        "limits": (t(T("Ce qui a été contrôlé, et ce qu’il faut savoir avant de citer un résultat.", "What has been checked, and what to know before quoting a result.")),
                   section("checked", T("Ce qui est vérifié", "What has been checked"), part["checked"]) + section("before", T("Avant d’utiliser un chiffre", "Before you use a number"), part["before"]) + section("official", T("Alertes officielles", "Official warnings"), part["official"])),
        "model": (t(T("Ce qui entre dans le calcul, et ce qui le rendra plus précis.", "What goes into the computation, and what will make it more precise.")),
                  section("parts", T("Ce qui entre dans le calcul", "What goes into the computation"), part["model"]) + status),
        "architecture": (t(T("Comment les données vont du calcul à votre écran, et où trouver chaque pièce du code.", "How data travel from the computation to your screen, and where to find each part of the code.")), architecture(lang, helpers)),
        "data": (t(T("D’où viennent les données, et ce qu’il faut citer si vous les réutilisez.", "Where the data come from, and what to credit if you reuse them.")),
                 section("licence", T("Réutiliser les couches d’inondation", "Reusing the flood layers"), part["licence"]) + section("sources", T("Sources et mentions", "Sources and notices"), part["sources"])),
        "partners": (t(T("Un quartier, votre équipe, deux séances de travail.", "One neighbourhood, your team, two working sessions.")),
                     section("start", T("Pour commencer", "How to start"), part["partners"]) + section("needs", T("Ce qui rend la carte encore plus précise", "What makes the map even more precise"), part["needs"]) + section("contact", T("Nous écrire", "Write to us"), part["contact"])),
    }


if __name__ == "__main__":
    pages = {"fr": {}, "en": {}}
    for lang in pages:
        for path, (summary, body) in guide(lang).items():
            title = TITLES[path][lang] if path else "Documentation · Buja Flood Twin"
            pages[lang][path] = (title, glue(shell(path, lang, title, escape(summary, quote=False), body, cls="" if path else "landing", lead=bool(path)), lang))
    for (lang, path), (title, html) in write_method().items():
        pages[lang][path] = (title, html)
    for lang, all_pages in pages.items():
        for path, (_, html) in all_pages.items():
            out = OUT.parent / href(path, lang).strip("/") / "index.html"
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(html, encoding="utf-8")
        rows = write_index(lang, [(q, all_pages[q][0], all_pages[q][1]) for _, leaves in TREE for q, _, _ in leaves])
        print(f"{lang}: {len(all_pages)} pages, {len(rows)} search entries")
