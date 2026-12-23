"""The architecture page of the documentation. Facts: docs/HANDOFF.md, web/README.md, web/src/city/ and the headers of the
published package v20261217/city-20261223. tests/docs.test.ts checks that every path of the repository tree exists."""
from html import escape

from docs_shell import T, href

CODE = "https://github.com/loicns/buja-twin-web/tree/main/"
ZONES = [
    (T("1. Calcul, hors ligne", "1. Computing, offline"), T("sur un ordinateur de Servunt", "on a Servunt computer"), [
        (T("Données ouvertes", "Open data"), T("Relief, pluie, lac, rivières, bâtiments, habitants.", "Terrain, rain, lake, rivers, buildings, people.")),
        (T("SFINCS", "SFINCS"), T("Un calcul complet par scénario, environ une heure chacun.", "One full run per scenario, about an hour each.")),
        (T("Mise en paquet", "Packaging"), T("Python réduit les résultats, masque le lac et la RD Congo, puis les teste.", "Python reduces the results, masks the lake and the DR Congo, then tests them.")),
    ]),
    (T("2. Stockage public", "2. Public storage"), T("Cloudflare R2", "Cloudflare R2"), [
        (T("Version de données", "Data release"), T("v20261217. Un dossier publié ne change plus.", "v20261217. A published folder no longer changes.")),
        (T("Paquet de la ville", "City package"), T("160 Mo : sol, bâtiments, arbres, et l’eau toutes les 30 minutes.", "160 MB: ground, buildings, trees, and the water every 30 minutes.")),
    ]),
    (T("3. Affichage", "3. Display"), T("dans votre navigateur", "in your browser"), [
        (T("Site statique", "Static site"), T("Vercel envoie le programme et cette documentation.", "Vercel sends the program and this documentation.")),
        (T("Contrôle", "Check"), T("L’empreinte SHA-256 de chaque fichier d’eau est vérifiée.", "The SHA-256 fingerprint of each water file is checked.")),
        (T("Dessin en 3D", "3D drawing"), T("Three.js dessine la ville avec votre carte graphique.", "Three.js draws the city with your graphics card.")),
    ]),
]
# (path in the repository, or a plain label when it holds others, what it is, [children])
REPO = ("buja-twin-web", T("Le dépôt public, sur GitHub.", "The public repository, on GitHub."), [
    ("web", T("Tout ce qui part en ligne.", "Everything that goes online."), [
        ("web/src/city", T("La ville en 3D : scène, eau, recherche, exports.", "The 3D city: scene, water, search, exports."), []),
        ("web/src/zone", T("L’atelier d’aménagement, en usage local.", "The design studio, used locally."), []),
        ("web/src/map.ts", T("L’ancienne carte 2D, avec MapLibre.", "The earlier 2D map, with MapLibre."), []),
        ("web/api/chat.ts", T("L’assistant de l’ancienne carte. La ville en 3D ne l’appelle pas.", "The assistant of the earlier map. The 3D city does not call it."), []),
        ("web/scripts", T("Les programmes qui écrivent cette documentation.", "The programs that write this documentation."), []),
        ("web/public/docs", T("Les pages, figures et données de cette documentation.", "The pages, figures and data of this documentation."), []),
        ("web/tests", T("Les tests lancés à chaque modification.", "The tests run on every change."), []),
        ("web/vercel.json", T("L’hébergement et les règles de sécurité.", "Hosting and security rules."), []),
    ]),
    ("pipelines", T("Des résultats SFINCS aux fichiers publiés.", "From SFINCS results to published files."), [
        ("pipelines/city_results.py", T("L’eau de chaque scénario, toutes les 30 minutes.", "The water of each scenario, every 30 minutes."), []),
        ("pipelines/city_scene.py", T("Le sol, les bâtiments et les arbres.", "The ground, buildings and trees."), []),
        ("pipelines/exposure.py", T("La hauteur d’eau par bâtiment.", "The water depth per building."), []),
        ("pipelines/method", T("Les figures de la méthode et l’exemple à refaire.", "The method figures and the worked example."), []),
        ("pipelines/tests", T("Les contrôles d’une version avant publication.", "The checks on a release before publication."), []),
    ]),
    ("tools", T("Démonstration locale et calculs de l’atelier.", "Local demonstration and studio runs."), []),
    ("docs", T("Méthode, limites, licences et notes de reprise.", "Methods, limits, licences and handover notes."), []),
    ("infra", T("Les sites autorisés à lire le stockage.", "The sites allowed to read the storage."), []),
])


def branch(node, lang, top=False, parent=""):
    path, words, kids = node
    name = path if top else path.removeprefix(parent) + ("" if "." in path.rsplit("/", 1)[-1] else "/")
    link = CODE.rsplit("/tree/", 1)[0] if top else CODE + path
    inner = "".join(branch(k, lang, parent="" if top else path + "/") for k in kids)
    return f'<li><div><a href="{link}"><code>{name}</code></a><span>{escape(words[lang], quote=False)}</span></div>' + (f"<ul>{inner}</ul>" if inner else "") + "</li>"


def architecture(lang, k):
    """k: the helpers of docs.py (e, p, ul, table, section)."""
    zones = "".join(f"<div><h3>{k.e(a)}<small>{k.e(b)}</small></h3><ol>" + "".join(f"<li><b>{k.e(c)}</b>{k.e(d)}</li>" for c, d in parts) + "</ol></div>" for a, b, parts in ZONES)
    steps = [
        T("Le navigateur reçoit le programme : environ 0,25 Mo, polices comprises.", "The browser receives the program: about 0.25 MB, fonts included."),
        T("Il lit la fiche du scénario S2 : pluie, liste des fichiers et leurs empreintes.", "It reads the record of scenario S2: rain, list of files and their fingerprints."),
        T("Il télécharge la ville (sol, 5,7 Mo de bâtiments, arbres, texture) et l’eau de l’heure affichée. Avec la fiche, cela fait environ 16,5 Mo sur un ordinateur.",
          "It downloads the city (ground, 5.7 MB of buildings, trees, texture) and the water of the hour shown. With the record, that is about 16.5 MB on a computer."),
        T("Il charge les demi-heures voisines à l’avance, pour que la lecture ne s’arrête pas.", "It loads the neighbouring half-hours ahead, so that playback does not stop."),
        T("Ces fichiers restent en mémoire du navigateur jusqu’à un an : la visite suivante est plus rapide.", "The browser may keep these files for up to a year: the next visit is faster."),
    ]
    method = href("method/reproducibility", lang)
    return (
        k.section("whole", T("L’ensemble en une figure", "The whole in one figure"),
                  k.p("Aucun calcul d’inondation n’a lieu quand vous ouvrez la carte. Tout est calculé avant, vérifié, puis publié comme des fichiers.",
                      "No flood computation takes place when you open the map. Everything is computed beforehand, checked, then published as files.")
                  + f'<figure><div class="zones">{zones}</div><figcaption>{k.e(T("Schéma. Les flèches suivent les données, du calcul à l’écran.", "Diagram. The arrows follow the data, from computation to screen."))}</figcaption></figure>'
                  + k.p("Ce découpage a deux effets. Le site reste rapide et peu coûteux, car il n’envoie que des fichiers. Et chaque visiteur voit exactement les mêmes nombres.",
                        "This split has two effects. The site stays fast and cheap, because it only sends files. And every visitor sees exactly the same numbers."))
        + k.section("opening", T("Ce qui se passe à l’ouverture de la carte", "What happens when the map opens"),
                    '<ol class="steps">' + "".join(f"<li>{k.e(s)}</li>" for s in steps) + "</ol>"
                    + k.p("Tailles mesurées en décembre 2026 sur le paquet v20261217/city-20261223.", "Sizes measured in December 2026 on package v20261217/city-20261223.", "note"))
        + k.section("repository", T("L’arbre du dépôt de code", "The tree of the code repository"),
                    k.p("Le code est public. Chaque nom mène au dossier ou au fichier.", "The code is public. Each name leads to the folder or file.")
                    + f'<div class="repo"><ul>{branch(REPO, lang, True)}</ul></div>'
                    + k.p("Le laboratoire SFINCS et le jumeau géographique, qui produisent les données de départ, ne sont pas publics. Ils peuvent être partagés sur demande : support@servunt.com.",
                          "The SFINCS laboratory and the geographic twin, which produce the starting data, are not public. They can be shared on request: support@servunt.com.", "note"))
        + k.section("rules", T("Les règles qui le rendent fiable", "The rules that keep it dependable"), k.table([T("Règle", "Rule"), T("Pourquoi", "Why")], [
            [T("Un dossier publié ne change plus ; une correction crée un nouveau dossier", "A published folder no longer changes; a correction creates a new folder"),
             T("Un chiffre cité aujourd’hui peut être retrouvé demain", "A number quoted today can be found again tomorrow")],
            [T("Chaque fichier d’eau porte son empreinte SHA-256", "Every water file carries its SHA-256 fingerprint"),
             T("Le navigateur refuse un fichier abîmé ou périmé", "The browser refuses a damaged or outdated file")],
            [T("Des tests lancés à chaque modification du site, d’autres avant chaque version de données", "Tests run on every change to the site, others before every data release"),
             T("Une erreur est arrêtée avant d’être en ligne", "An error is stopped before it goes online")],
            [T("Le navigateur n’exécute que les programmes de sources déclarées", "The browser runs programs from declared sources only"),
             T("Une page modifiée par un tiers ne peut pas en charger d’autres", "A page altered by someone else cannot load others")],
            [T("Pas de compte, pas de formulaire de contact ; aucun nombre d’habitants par bâtiment", "No account, no contact form; no number of people per building"),
             T("Le site n’a pas besoin de données personnelles", "The site has no need for personal data")],
        ]))
        + k.section("limits", T("Limites", "Limits"), k.ul(
            T("La ville en 3D demande WebGL et un navigateur récent.", "The 3D city needs WebGL and a recent browser."),
            T("Tout le stockage est chez un seul hébergeur : s’il s’arrête, la carte s’arrête aussi. Cette documentation reste lisible.", "All storage is with one provider: if it stops, the map stops too. This documentation stays readable."),
            T("Une nouvelle pluie demande un nouveau calcul SFINCS : le site ne peut pas l’inventer.", "A new storm needs a new SFINCS run: the site cannot make one up."))
            + f'<p><a href="{method}">{k.e(T("Versions des logiciels et fichiers à télécharger", "Software versions and files to download"))}</a></p>'))
