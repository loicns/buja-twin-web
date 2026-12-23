"""The frame shared by every documentation page: header, tree, breadcrumb, previous and next, footer, search index.

TREE is the plan of the documentation. Add a page there and it appears in the side tree, the landing page, the
breadcrumb, the reading order and the search. Everything works without JavaScript except search (public/docs/nav.js).
"""
import json
import re
from html import escape, unescape
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "public" / "docs"


def T(fr, en):
    return {"fr": fr, "en": en}


METHOD = T("Comment Servunt a construit le jumeau", "How Servunt built the flood twin")
# (branch title, [(path under /docs/, title, one line)]). A path is a public address: do not change one.
TREE = [
    (T("Utiliser la carte", "Using the map"), [
        ("map", T("Lire la carte", "Reading the map"), T("Les trois scénarios et les boutons de la vue 3D.", "The three scenarios and the controls of the 3D view.")),
        ("planning", T("Comparer des mesures", "Comparing measures"), T("Ce que change un caniveau, et l’atelier d’aménagement.", "What a drain changes, and the design studio.")),
        ("limits", T("Vérifications et limites", "Checks and limits"), T("Ce qu’un chiffre permet de dire, et ce qu’il ne permet pas.", "What a number can tell you, and what it cannot.")),
    ]),
    (METHOD, [
        ("model", T("Le modèle en bref", "The model in brief"), T("Les ingrédients du calcul, sur une page.", "The ingredients of the computation, on one page.")),
        ("method", T("Vue d’ensemble", "Overview"), T("La question, la zone étudiée et la chaîne de calcul.", "The question, the study area and the chain of computation.")),
        ("method/terrain", T("Données et relief", "Data and terrain"), T("Retrouver le sol sous les toits et les arbres.", "Finding the ground under roofs and trees.")),
        ("method/hydrology", T("Hydrologie", "Hydrology"), T("De l’averse au débit des rivières, avec un calculateur.", "From rain to river flow, with a calculator.")),
        ("method/hydraulics", T("Hydraulique", "Hydraulics"), T("Les équations de SFINCS et les réglages du calcul.", "The SFINCS equations and the run settings.")),
        ("method/scenarios", T("Scénarios et exposition", "Scenarios and exposure"), T("Trois pluies, 27 combinaisons, bâtiments et habitants.", "Three storms, 27 combinations, buildings and people.")),
        ("method/evaluation", T("Évaluation et limites", "Evaluation and limits"), T("La comparaison avec Copernicus EMSN191, case par case.", "The comparison with Copernicus EMSN191, cell by cell.")),
        ("method/twin", T("Jumeau 3D", "3D twin"), T("Des couches de données à la ville en trois dimensions.", "From data layers to the city in three dimensions.")),
        ("method/reproducibility", T("Reproductibilité", "Reproducibility"), T("Versions, fichiers, références, et comment citer.", "Versions, files, references, and how to cite.")),
    ]),
    (T("Système et projet", "System and project"), [
        ("architecture", T("Architecture", "Architecture"), T("Où tourne chaque pièce, et l’arbre du dépôt de code.", "Where each part runs, and the tree of the code repository.")),
        ("data", T("Données et crédits", "Data and credits"), T("Sources, licences et mentions obligatoires.", "Sources, licences and required notices.")),
        ("partners", T("Travailler avec nous", "Work with us"), T("Ce que nous cherchons, et comment commencer.", "What we are looking for, and how to start.")),
    ]),
]
ORDER = [path for _, leaves in TREE for path, _, _ in leaves]
TITLES = {path: title for _, leaves in TREE for path, title, _ in leaves}
MAP = {"fr": "/?lang=fr", "en": "/?lang=en"}
LOGO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18v15H3z M6 14q2-2 4 0t4 0t4 0 M6 10q2-2 4 0t4 0t4 0"/></svg>'
LENS = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 16l5 5 M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0"/></svg>'


def href(path, lang):
    return f"/docs/{'en/' if lang == 'en' else ''}{path + '/' if path else ''}"


def text(html):
    """Visible words of a piece of page: formulas, drawings and form controls left out."""
    html = re.sub(r"<(math|svg|select|script|pre|button|form)\b.*?</\1>", " ", html, flags=re.S)
    return re.sub(r"\s+", " ", unescape(re.sub(r"<[^>]+>", " ", html))).strip()


def sections(body):
    """(id, title) of the numbered parts of a page, in order."""
    return [(i, text(h)) for i, h in re.findall(r'<section id="([\w-]+)">\s*<h2>(.*?)</h2>', body, flags=re.S)]


def tree(path, lang, body):
    out = ""
    for branch, leaves in TREE:
        out += f"<li><p>{escape(branch[lang], quote=False)}</p><ul>"
        for p, title, _ in leaves:
            here = p == path
            inner = "".join(f'<li><a href="#{i}">{escape(h, quote=False)}</a></li>' for i, h in sections(body)) if here else ""
            out += f'<li><a href="{href(p, lang)}"{" aria-current=\"page\"" if here else ""}>{escape(title[lang], quote=False)}</a>' + (f"<ul>{inner}</ul>" if inner else "") + "</li>"
        out += "</ul></li>"
    return f"<ul>{out}</ul>"


def shell(path, lang, title, summary, body, head="", cls="", lead=True):
    """The whole HTML document of one page. `path` is "" for the landing page."""
    fr, other = lang == "fr", "en" if lang == "fr" else "fr"

    def say(a, b):
        return a if fr else b

    h1, landing = escape(title, quote=False), not path
    crumb = around = ""
    if not landing:
        branch = next(b for b, leaves in TREE if any(p == path for p, _, _ in leaves))
        crumb = (f'<nav class="crumb" aria-label="{say("Fil d’Ariane", "Breadcrumb")}"><ol><li><a href="{href("", lang)}">Documentation</a></li>'
                 f"<li>{escape(branch[lang], quote=False)}</li><li aria-current=\"page\">{h1}</li></ol></nav>")
        i = ORDER.index(path)
        for rel, j, words in (("prev", i - 1, say("Page précédente", "Previous page")), ("next", i + 1, say("Page suivante", "Next page"))):
            if 0 <= j < len(ORDER):
                around += f'<a rel="{rel}" href="{href(ORDER[j], lang)}"><small>{words}</small>{escape(TITLES[ORDER[j]][lang], quote=False)}</a>'
        around = f'<nav class="around" aria-label="{say("Suite de la lecture", "Continue reading")}">{around}</nav>'
    menu = say("Plan", "Contents")
    return f"""<!doctype html>
<html lang="{lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{h1 if landing else h1 + " · " + (METHOD[lang] if path.startswith("method") else "Buja Flood Twin")}</title>
<meta name="description" content="{escape(text(summary))}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/docs/docs.css">
{head}<link rel="alternate" hreflang="{other}" href="{href(path, other)}">
<script type="module" src="/docs/nav.js"></script>
</head>
<body{' class="landing"' if landing else ""}>
<a class="skip" href="#content">{say("Aller au contenu", "Skip to content")}</a>
<header class="top"><div>
<button type="button" class="menu" popovertarget="tree">{menu}</button>
<a class="brand" href="{href("", lang)}">{LOGO}<b>Buja Flood Twin</b><span>Documentation</span></a>
<button type="button" class="find" aria-label="{say("Rechercher", "Search")}" aria-keyshortcuts="/" hidden>{LENS}<span>{say("Rechercher", "Search")}</span><kbd>/</kbd></button>
<nav aria-label="{say("Liens du site", "Site links")}"><a class="to-map" href="{MAP[lang]}">{say("Carte 3D", "3D map")}</a><a href="{href(path, other)}" lang="{other}" hreflang="{other}">{say("English", "Français")}</a></nav>
</div></header>
<div class="page">
<nav id="tree" class="tree" popover aria-label="{say("Plan de la documentation", "Documentation contents")}">{tree(path, lang, body)}<a class="to-map" href="{MAP[lang]}">{say("Ouvrir la carte 3D", "Open the 3D map")}</a></nav>
<main id="content" tabindex="-1"{f' class="{cls}"' if cls and not landing else ""}>
{crumb}
{f'<h1>{h1}</h1><p class="lead">{summary}</p>' if lead else ""}
{body}
{around}
</main>
</div>
<footer><div><p>{say("Réalisé par Servunt Burundi, enregistrée au Burundi. Mis à jour en décembre 2026 · données v20261217.", "Built by Servunt Burundi, registered in Burundi. Updated December 2026 · data v20261217.")}</p><p>{say("Résultats modélisés. Les alertes officielles viennent de l’IGEBU et de la protection civile.", "Modelled results. Official warnings come from IGEBU and civil protection.")}</p></div></footer>
</body>
</html>
"""


def entries(path, lang, title, html):
    """Search entries of one finished page: its opening, each part, and each numbered equation and figure."""
    main, url, out = html[html.index("<main"):html.index("</main>")], href(path, lang), []
    parts = re.split(r'<section id="([\w-]+)">\s*<h2>(.*?)</h2>', main, flags=re.S)
    opening = re.sub(r'<nav class="crumb".*?</nav>|<h1>.*?</h1>', " ", parts[0], flags=re.S)
    out.append({"u": url, "p": title, "h": "", "t": text(opening)})
    for i in range(1, len(parts), 3):
        out.append({"u": f"{url}#{parts[i]}", "p": title, "h": text(parts[i + 1]), "t": text(re.sub(r'<nav class="around".*', " ", parts[i + 2], flags=re.S))})
    word = "Équation" if lang == "fr" else "Equation"
    for n, words in re.findall(r'<div class="eq" id="eq-(\d+)">.*?<p class="words">(.*?)</p>', main, flags=re.S):
        out.append({"u": f"{url}#eq-{n}", "p": title, "h": f"{word} {n}", "t": text(words)})
    for n, words in re.findall(r'<figure[^>]* id="fig-(\d+)".*?<figcaption>(.*?)</figcaption>', main, flags=re.S):
        out.append({"u": f"{url}#fig-{n}", "p": title, "h": f"Figure {n}", "t": text(words)})
    return out


def write_index(lang, pages):
    rows = [e for path, title, html in pages for e in entries(path, lang, title, html)]
    (OUT / f"search-{lang}.json").write_text(json.dumps(rows, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return rows
