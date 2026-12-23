"""Building blocks of the method pages: equations as MathML, figure sheets, charts, references and the page frame.

Text markup used in method_pages.py: **bold**, `code`, $maths$, [text](url), {eq:key}, {fig:key}, {ref:key}, {page:key}.
"""
import json
import re
import subprocess
from html import escape
from pathlib import Path

WEB = Path(__file__).resolve().parent.parent
METHOD = WEB / "public" / "docs" / "method"
DATA = METHOD / "data"
CODE = "https://github.com/loicns/buja-twin-web/blob/main/"
WIDTH = 440  # static charts are drawn at this width; the browser redraws them at the width of the screen


def T(fr, en):
    return {"fr": fr, "en": en}


def load(name):
    return json.loads((DATA / name).read_text())


# ---- equations -------------------------------------------------------------------------------------------------------
GREEK = {"alpha": "α", "beta": "β", "zeta": "ζ", "theta": "θ", "mu": "μ", "nu": "ν", "phi": "φ", "Delta": "Δ", "Sigma": "Σ"}
OPS = {"cdot": "·", "times": "×", "le": "≤", "ge": "≥", "approx": "≈", "partial": "∂", "nabla": "∇", "minus": "−"}
NAMES = ("min", "max", "ln", "exp", "round")
TOKEN = re.compile(r"\\[a-zA-Z]+|\\.|\d+(?:\.\d+)?|\s+|.")


class Tex:
    """The few LaTeX commands these pages need, turned into MathML. Unknown commands are an error, not a guess."""

    def __init__(self, tex, lang):
        self.t, self.i, self.lang = [x for x in TOKEN.findall(tex) if not x.isspace()], 0, lang
        self.src = tex

    def peek(self):
        return self.t[self.i] if self.i < len(self.t) else None

    def take(self):
        self.i += 1
        return self.t[self.i - 1]

    def row(self, end=None):
        out = []
        while self.peek() is not None and self.peek() != end:
            out.append(self.scripted())
        if end is not None:
            if self.peek() != end:
                raise ValueError(f"missing {end} in {self.src}")
            self.take()
        return "".join(out) if len(out) == 1 else f"<mrow>{''.join(out)}</mrow>"

    def scripted(self):
        base, sub, sup = self.atom(), None, None
        while self.peek() in ("_", "^"):
            kind = self.take()
            value = self.atom()
            sub, sup = (value, sup) if kind == "_" else (sub, value)
        if sub is None and sup is None:
            return base
        big = base == "<mo>∑</mo>"
        if sub and sup:
            tag = "munderover" if big else "msubsup"
            return f"<{tag}>{base}{sub}{sup}</{tag}>"
        tag = ("munder" if big else "msub") if sub else ("mover" if big else "msup")
        return f"<{tag}>{base}{sub or sup}</{tag}>"

    def raw(self):
        """The text of a {...} group."""
        assert self.take() == "{"
        depth, out = 1, []
        while True:
            x = self.take()
            depth += (x == "{") - (x == "}")
            if not depth:
                return out
            out.append(x)

    def atom(self):
        x = self.take()
        if x == "{":
            return self.row("}")
        if x in "([":
            close = ")" if x == "(" else "]"
            inner = self.row(close)
            return f"<mrow><mo>{x}</mo>{inner}<mo>{close}</mo></mrow>"
        if x[0].isdigit():
            return f"<mn>{x.replace('.', ',') if self.lang == 'fr' else x}</mn>"
        if x.isalpha() and len(x) == 1:
            return f"<mi>{x}</mi>"
        if x[0] == "\\":
            name = x[1:]
            if name in GREEK:
                return f"<mi>{GREEK[name]}</mi>"
            if name in OPS:
                return f"<mo>{OPS[name]}</mo>"
            if name in NAMES:
                return f'<mspace width="0.17em"/><mi>{name}</mi><mo>&#8289;</mo>'
            if name == "sum":
                return "<mo>∑</mo>"
            if name == ",":
                return '<mspace width="0.6em"/>'
            if name == "frac":
                return f"<mfrac>{self.atom()}{self.atom()}</mfrac>"
            if name == "sqrt":
                return f"<msqrt>{self.atom()}</msqrt>"
            if name == "abs":
                return f'<mrow><mo stretchy="false">|</mo>{self.atom()}<mo stretchy="false">|</mo></mrow>'
            if name in ("name", "text"):
                text = self.words()
                return f"<mi>{escape(text)}</mi>" if name == "name" else f"<mtext>{escape(text)}</mtext>"
            if name == "cases":
                rows = []
                line = Tex.sub(self, self.raw())
                for r in line:
                    rows.append("<mtr>" + "".join(f"<mtd>{c}</mtd>" for c in r) + "</mtr>")
                return f'<mrow><mo>{{</mo><mtable columnalign="left left" class="cases">{"".join(rows)}</mtable></mrow>'
            raise ValueError(f"unknown command {x} in {self.src}")
        if x == "," and self.lang == "fr":  # 0,5 is a number in French, so arguments are separated by ;
            x = ";"
        return f"<mo>{'−' if x == '-' else escape(x)}</mo>"

    @staticmethod
    def sub(parent, tokens):
        rows, cell, row, depth = [], [], [], 0
        for x in [*tokens, "\\;"]:
            depth += (x == "{") - (x == "}")
            if not depth and x in ("&", "\\;"):
                part = Tex("", parent.lang)
                part.t, part.src = cell, parent.src
                row.append(part.row())
                cell = []
                if x == "\\;":
                    rows.append(row)
                    row = []
            else:
                cell.append(x)
        return rows

    def words(self):
        # spaces were dropped by the tokeniser, so words inside \text{} are joined by ~
        return "".join(self.raw()).replace("~", "\u00a0")


def mathml(tex, lang, block=False):
    tex = tex[lang] if isinstance(tex, dict) else tex
    return f'<math{" display=\"block\"" if block else ""}>{Tex(tex, lang).row()}</math>'


# ---- one page in one language ----------------------------------------------------------------------------------------
def glue(html, lang):
    """Keep a number whole and next to its unit at the end of a line, in the visible text only."""
    out, skip = [], 0
    for part in re.split(r"(<[^>]*>)", html):
        if part.startswith("<"):
            if re.match(r"<(code|pre|script|style)\b", part):
                skip += 1
            elif re.match(r"</(code|pre|script|style)>", part):
                skip -= 1
        elif not skip:
            if lang == "fr":
                part = re.sub(r"(?<=\d) (?=\d{3}(?!\d))", "\u202f", part)
                part = re.sub(r" (?=[:;?!»])", "\u00a0", part)
            part = re.sub(r"(?<=\d) (?=(?:km|m|mm|cm|h|s|min|kB|%)(?![A-Za-zÀ-ÿ]))", "\u00a0", part)
        out.append(part)
    return "".join(out)


class Doc:
    def __init__(self, lang, eqs, figs, refs, pages):
        self.lang, self.eqs, self.figs, self.refs, self.pages, self.charts, self.used = lang, eqs, figs, refs, pages, [], []

    def t(self, pair):
        return pair[self.lang] if isinstance(pair, dict) else pair

    def num(self, v, d=0):
        s = f"{v:,.{d}f}".replace("-", "−")
        return s.replace(",", "\u202f").replace(".", ",") if self.lang == "fr" else s

    def href(self, key):
        slug = self.pages[key]["slug"]
        return f"/docs/{'en/' if self.lang == 'en' else ''}method/{slug + '/' if slug else ''}"

    def link(self, kind, key):
        if kind == "page":
            return f'<a href="{self.href(key)}">{escape(self.t(self.pages[key]["title"]), quote=False)}</a>'
        if kind == "ref":
            self.used.append(key)
            return f'<a href="{self.href("reproducibility")}#ref-{key}">{escape(self.t(self.refs[key]["short"]), quote=False)}</a>'
        table = self.eqs if kind == "eq" else self.figs
        n, page = table[key]
        word = ("éq." if kind == "eq" else "fig.") if self.lang == "fr" else ("Eq." if kind == "eq" else "Fig.")
        label = f"{word} {n}"
        return f'<a href="{self.href(page)}#{"eq" if kind == "eq" else "fig"}-{n}">{label}</a>'

    def m(self, text):
        """Inline markup to HTML."""
        text = self.t(text)
        kept = []

        def keep(html):
            kept.append(html)
            return f"\x00{len(kept) - 1}\x00"

        text = re.sub(r"\$(.+?)\$", lambda x: keep(mathml(x[1], self.lang)), text)
        text = re.sub(r"`(.+?)`", lambda x: keep(f"<code>{escape(x[1], quote=False)}</code>"), text)
        text = re.sub(r"\{(eq|fig|ref|page):([\w-]+)\}", lambda x: keep(self.link(x[1], x[2])), text)
        text = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", lambda x: keep(f'<a href="{escape(x[2])}">{escape(x[1], quote=False)}</a>'), text)
        text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", escape(text, quote=False))
        return re.sub("\x00(\\d+)\x00", lambda x: kept[int(x[1])], text)

    def plain(self, text):
        return escape(re.sub(r"<[^>]+>", "", self.m(text)))

    # blocks
    def p(self, fr, en, cls=""):
        attr = f' class="{cls}"' if cls else ""
        return f"<p{attr}>{self.m(T(fr, en))}</p>"

    def h(self, fr, en, id=None):
        return f'<h3{f" id={chr(34)}{id}{chr(34)}" if id else ""}>{self.m(T(fr, en))}</h3>'

    def ul(self, *items, tag="ul"):
        return f"<{tag}>" + "".join(f"<li>{self.m(i)}</li>" for i in items) + f"</{tag}>"

    def table(self, head, rows, cls="", caption=None):
        labels = [self.plain(h) for h in head]
        body = "".join("<tr>" + "".join(f'<td data-l="{labels[i]}">{self.m(c)}</td>' for i, c in enumerate(r)) + "</tr>" for r in rows)
        cap = f"<caption>{self.m(caption)}</caption>" if caption else ""
        return (f'<table{f" class={chr(34)}{cls}{chr(34)}" if cls else ""}>{cap}<thead><tr>' + "".join(f'<th scope="col">{self.m(h)}</th>' for h in head)
                + f"</tr></thead><tbody>{body}</tbody></table>")

    def eq(self, key, tex, words, where=(), source=None):
        n = self.eqs[key][0]
        items = "".join(f"<div><dt>{mathml(s, self.lang)}</dt><dd>{self.m(d)}</dd></div>" for s, d in where)
        src = f'<p class="source">{self.m(source)}</p>' if source else ""
        label = f"{'Équation' if self.lang == 'fr' else 'Equation'} {n}"
        parts = [mathml(part, self.lang, True) for part in self.t(tex).split(r"\, \,")]  # two results under one number: side by side, or stacked on a phone
        return (f'<div class="eq" id="eq-{n}"><div class="line{" parts" if len(parts) > 1 else ""}" tabindex="0" role="group" aria-label="{label}">{"".join(parts)}</div>'
                f'<a class="n" href="#eq-{n}" aria-label="{label}">({n})</a></div><p class="words">{self.m(words)}</p>'
                + (f'<dl class="where">{items}</dl>' if items else "") + src)

    def chart(self, spec, cls="chart"):
        """A chart: static SVG now, redrawn with a crosshair by method.js."""
        spec = {k: self.localise(v) for k, v in spec.items()}
        self.charts.append(spec)
        return f'<div class="{cls}" data-chart="{escape(json.dumps(spec, ensure_ascii=False, separators=(",", ":")))}">\x01{len(self.charts) - 1}\x01</div>'

    def localise(self, v):
        if isinstance(v, dict) and set(v) == {"fr", "en"}:
            return v[self.lang]
        if isinstance(v, dict):
            return {k: self.localise(x) for k, x in v.items()}
        return [self.localise(x) for x in v] if isinstance(v, list) else v

    def draw(self, html):
        """Put the static SVG of every chart in place, drawn by the same JavaScript the browser uses."""
        if not self.charts:
            return html
        specs = json.dumps([[s, WIDTH, self.lang] for s in self.charts])
        svgs = json.loads(subprocess.run(["node", str(WEB / "scripts/docs-charts.mjs")], input=specs, capture_output=True, text=True, check=True).stdout)
        return re.sub("\x01(\\d+)\x01", lambda x: svgs[int(x[1])], html)

    def img(self, name, w, h, alt, cls="", lazy=True, attrs=""):
        return (f'<img src="/docs/method/img/{name}" width="{w}" height="{h}"{" loading=\"lazy\"" if lazy else ""}'
                f'{f" class={chr(34)}{cls}{chr(34)}" if cls else ""} alt="{self.plain(alt)}"{attrs}>')

    def figure(self, key, body, caption, sheet, tool=None, cls=""):
        """A drawing sheet: the picture, its caption, then a title block with run, script and data."""
        n = self.figs[key][0]
        cells = "".join(f"<div><dt>{self.m(k)}</dt><dd>{self.m(v)}</dd></div>" for k, v in sheet)
        word = "Figure"
        return (f'<figure class="sheet {cls}" id="fig-{n}"{f" data-tool={chr(34)}{tool}{chr(34)}" if tool else ""}>{body}'
                f'<figcaption><b>{word} {n}.</b> {self.m(caption)}</figcaption><dl class="block">{cells}</dl></figure>')

    def tool(self, name, title, body, note):
        return (f'<section class="tool needs-js" data-tool="{name}" hidden aria-label="{self.plain(title)}"><h3>{self.m(title)}</h3>{body}'
                f'<p class="note">{self.m(note)}</p></section>')

    def out(self, key, unit="", start="–"):
        return f'<output data-out="{key}">{start}</output>{" " + unit if unit else ""}'

    def more(self, fr, en, body):
        return f"<details class=\"more\"><summary>{self.m(T(fr, en))}</summary>{body}</details>"

    def frame(self, key, summary, body, contact_map):
        """The whole HTML document of one page."""
        page, order = self.pages[key], list(self.pages)
        i, fr = order.index(key), self.lang == "fr"
        other = "en" if fr else "fr"
        other_path = Doc(other, self.eqs, self.figs, self.refs, self.pages).href(key)
        title = escape(self.t(page["title"]), quote=False)
        nav = "".join(f'<li><a href="{self.href(k)}"{" aria-current=\"page\"" if k == key else ""}><span>{j + 1}</span>{escape(self.t(p["title"]), quote=False)}</a></li>'
                      for j, (k, p) in enumerate(self.pages.items()))
        around = ""
        if i:
            around += f'<a rel="prev" href="{self.href(order[i - 1])}"><small>{"Page précédente" if fr else "Previous page"}</small>{escape(self.t(self.pages[order[i - 1]]["title"]), quote=False)}</a>'
        if i + 1 < len(order):
            around += f'<a rel="next" href="{self.href(order[i + 1])}"><small>{"Page suivante" if fr else "Next page"}</small>{escape(self.t(self.pages[order[i + 1]]["title"]), quote=False)}</a>'
        body = self.draw(body)
        docs = "/docs/" if fr else "/docs/en/"
        return f"""<!doctype html>
<html lang="{self.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · {"Comment Servunt a construit le jumeau" if fr else "How Servunt built the flood twin"}</title>
<meta name="description" content="{self.plain(summary)}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/docs/docs.css">
<link rel="stylesheet" href="/docs/method/method.css">
<link rel="alternate" hreflang="{other}" href="{other_path}">
<script type="module" src="/docs/method/method.js"></script>
</head>
<body>
<header><div><a class="brand" href="{contact_map}">Buja Flood Twin</a><span><a href="{docs}">Documentation</a><a href="{contact_map}">{"Carte 3D" if fr else "3D map"}</a><a href="{other_path}" lang="{other}">{"English" if fr else "Français"}</a></span></div></header>
<main class="method">
<nav class="pages" aria-label="{"Pages de la méthode" if fr else "Method pages"}"><p>{"Comment Servunt a construit le jumeau" if fr else "How Servunt built the flood twin"}</p><ol>{nav}</ol></nav>
<article>
<h1>{title}</h1>
<p class="lead">{self.m(summary)}</p>
{body}
<nav class="around" aria-label="{"Suite de la lecture" if fr else "Continue reading"}">{around}</nav>
<footer><p>{"Réalisé par Servunt Burundi, enregistrée au Burundi." if fr else "Built by Servunt Burundi, registered in Burundi."}</p><p>{"Résultats modélisés. Les alertes officielles viennent de l’IGEBU et de la protection civile." if fr else "Modelled results. Official warnings come from IGEBU and civil protection."}</p></footer>
</article>
</main>
</body>
</html>
"""


CSS = """/* Written by scripts/docs.py from scripts/method_kit.py */
@font-face{font-family:"STIX Two Math docs";src:url(fonts/stix-two-math.woff2) format("woff2");font-display:swap}
:root{--low:#f2cf43;--mid:#f28b32;--high:#c9362c;--water:#0084b4;--rust:#c2571a;--plum:#8a3f8f;--sheet:#f4f6f9}
math{font-family:"STIX Two Math docs","STIX Two Math","Cambria Math",math;font-size:1.06em}
body:has(main.method) header>div{max-width:1180px}
main.method{max-width:1180px;display:grid;grid-template-columns:210px minmax(0,1fr);gap:48px;padding-top:28px}
.method article{max-width:860px;min-width:0}
.pages{display:block;border:0;margin:0;padding:0;font-size:14.5px;line-height:1.35;position:sticky;top:20px;align-self:start}
.pages p{margin:0 0 10px;font-weight:600}
.pages ol,.around{list-style:none;margin:0;padding:0}
.pages a{display:flex;gap:10px;padding:7px 0;text-decoration:none;color:var(--dim);border-top:1px solid var(--line)}
.pages a span{font-variant-numeric:tabular-nums;width:1em}
.pages a:hover{color:var(--ink)}
.pages [aria-current]{color:var(--ink);font-weight:650}
.method section{padding-top:40px}
.method h3{font-size:18px;margin:28px 0 6px}
.method p,.method li{max-width:44em}
code{font:.88em ui-monospace,SFMono-Regular,Menlo,monospace;overflow-wrap:anywhere}
.around{display:flex;justify-content:space-between;gap:20px;border-top:1px solid var(--line);border-bottom:0;margin-top:56px;padding-top:16px}
.around a{text-decoration:none;font-weight:600}
.around small{display:block;font-weight:400;color:var(--dim)}
.around [rel=next]{margin-left:auto;text-align:right}

.eq{display:flex;align-items:center;gap:12px;background:var(--sheet);border-radius:4px;padding:10px 14px;margin:22px 0 0}
.eq .line{flex:1;min-width:0;overflow-x:auto;padding:6px 2px}
.eq .parts{display:flex;flex-wrap:wrap;gap:12px 36px;justify-content:safe center;align-items:center}
.eq math{text-align:left;font-size:1.16em}
.eq .n{color:var(--dim);text-decoration:none;font-variant-numeric:tabular-nums}
.eq:target,.sheet:target{outline:2px solid var(--accent);outline-offset:3px}
.cases mtd{padding:.15em .9em .15em 0}
.words{margin:10px 0 6px}
.where{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:2px 24px;margin:8px 0;font-size:15px}
.where div{display:flex;gap:10px;align-items:baseline}
.where dt{min-width:3.4em}
.where dd{margin:0;color:var(--dim)}
.source{font-size:14px;color:var(--dim);margin:4px 0 0}

.sheet{border:1.5px solid var(--navy);border-radius:3px;margin:28px 0;background:#fff;scroll-margin-top:12px}
.sheet img,.method .map img{border:0;border-radius:0}
.sheet figcaption{font-size:15px;color:var(--ink);margin:0;padding:12px 14px;max-width:none}
.block{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin:0;border-top:1.5px solid var(--navy);font-size:12.5px;line-height:1.4}
.block div{padding:7px 12px;border-right:1px solid var(--line);min-width:0}
.block div:last-child{border:0}
.block dt{color:var(--dim)}
.block dd{margin:0;overflow-wrap:anywhere}
.bar{display:flex;flex-wrap:wrap;gap:10px 20px;align-items:center;padding:10px 14px;border-bottom:1px solid var(--line);font-size:14.5px}
.bar.low{border:0;border-top:1px solid var(--line)}
[hidden],.js .nojs{display:none!important}
.pick{display:flex;flex-wrap:wrap;gap:6px}
.method button{font:inherit;font-size:14.5px;border:1px solid #9aa6b8;background:#fff;color:var(--ink);border-radius:4px;padding:7px 12px;cursor:pointer}
.method button:hover{border-color:var(--navy)}
.method button[aria-pressed=true]{background:var(--navy);border-color:var(--navy);color:#fff}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
input[type=range]{accent-color:var(--accent);width:100%;min-height:28px}
.method select,.method input[type=number]{font:inherit;font-size:15px;border:1px solid #9aa6b8;border-radius:4px;background:#fff;color:var(--ink);padding:7px 8px;width:100%}
.legend{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:14px}
.legend i,.tip i{display:inline-block;width:13px;height:13px;margin-right:6px;vertical-align:-2px;border-radius:2px}
.legend i.l{height:3px;vertical-align:4px;width:20px}

.map{position:relative;overflow:hidden;background:#dfe7ee}
.map img,.map svg.over,.map canvas{position:absolute;inset:0;width:100%;height:100%}
.map img.base{position:relative;height:auto}
.map svg.over{overflow:visible}
.map .t{position:absolute;transform:translate(-50%,-50%);font-size:13px;line-height:1.15;font-weight:600;color:#0b1628;text-align:center;text-shadow:0 0 3px #fff,0 0 3px #fff,0 0 5px #fff;pointer-events:none;white-space:nowrap}
.map .t.w{color:#0a4a63;font-weight:500;font-style:italic}
.map .t.r{transform:translate(8px,-50%)}
.pin{position:absolute;width:12px;height:12px;margin:-6px;border-radius:50%;background:var(--water);border:2px solid #fff;box-shadow:0 0 0 1px #0b1628}
.method button.pin{padding:0;border:2px solid #fff;border-radius:50%;background:var(--water)}
button.pin::after{content:"";position:absolute;inset:-8px}
.pin.big{width:15px;height:15px;margin:-7.5px;background:var(--rust);border-radius:2px;rotate:45deg}
.pin.on{background:var(--navy)!important;scale:1.6}
.pin.b1{background:var(--water)}.pin.b2{background:var(--rust)}.pin.b3{background:var(--plum)}
.layer{image-rendering:auto;opacity:var(--ink-layer,1)}

.depth .layer{opacity:var(--fade,1)}
.scale{position:absolute;left:12px;bottom:10px;font-size:12px;font-weight:600;border:2px solid var(--navy);border-top:0;padding:0 6px 1px;text-align:center;background:#ffffffb8}

.thumbs{display:grid;grid-template-columns:repeat(3,1fr);gap:0;border-bottom:1px solid var(--line)}
.method .thumbs button{border:0;border-right:1px solid var(--line);border-radius:0;padding:0 0 8px;text-align:left;line-height:1.35}
.thumbs button:last-child{border:0!important}
.thumbs .map{pointer-events:none;margin-bottom:7px}
.thumbs b,.thumbs small{display:block;padding:0 10px}

.swipe{position:relative;--at:50%}
.swipe img{width:100%;display:block}
.swipe .after{position:absolute;inset:0;height:100%;clip-path:inset(0 0 0 var(--at))}
.swipe::after{content:"";position:absolute;inset:0 auto 0 var(--at);width:2px;background:#fff;box-shadow:0 0 0 1px var(--navy)}
.swipe .tag{position:absolute;top:10px;background:#fff;border:1px solid var(--navy);border-radius:3px;padding:2px 8px;font-size:13px}
.swipe .tag:first-of-type{left:10px}.swipe .tag.b{right:10px}
.cut{position:absolute;left:0;right:0;border-top:2px dashed #c2571a;z-index:1}
.cut::before,.cut::after{content:"A";position:absolute;top:-24px;left:6px;font-size:13px;font-weight:700;background:#fff;padding:0 5px;border-radius:2px;color:#9a3f0c}
.cut::after{content:"B";left:auto;right:6px}

.chart{position:relative;padding:6px 10px 2px}
.chart svg{display:block;max-width:100%;height:auto;margin:auto}
.js .chart svg{max-width:none;margin:0 -0px}
.chart text{font:12px system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;fill:var(--dim)}
.chart .mark{fill:var(--ink);font-weight:650;paint-order:stroke;stroke:#fff;stroke-width:4px;stroke-linejoin:round}
.chart .grid{stroke:#e6eaf0}.chart .axis{stroke:#8f9bad;fill:none}
.chart .ref{stroke:#566176;stroke-dasharray:5 4;fill:none}.chart .cross{stroke:#182234}
.tip{position:absolute;top:26px;z-index:2;background:#fff;border:1px solid #9aa6b8;border-radius:4px;padding:6px 10px;font-size:13px;line-height:1.5;pointer-events:none;box-shadow:0 2px 8px #0b162822;max-width:240px}
.tip span{display:block}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.pair>*+*{border-left:1px solid var(--line)}
.pair h4,.panel h4{margin:10px 14px 0;font-size:14.5px}

.flow{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:0;background:var(--sheet)}
.flow>div{padding:12px 10px;border-right:1px solid var(--line)}
.flow>div:last-child{border:0}
.flow h4{margin:0 0 8px;font-size:14px}
.flow details{background:#fff;border:1px solid #9aa6b8;border-radius:3px;margin-bottom:7px;font-size:13px;line-height:1.35}
.flow summary{padding:7px 9px;cursor:pointer;font-weight:600;list-style:none}
.flow summary::-webkit-details-marker{display:none}
.flow details p{margin:0;padding:0 9px 9px;color:var(--dim)}
.flow .core{border:2px solid var(--navy)}
.tracing details{opacity:.38}
.tracing .is-here{opacity:1;border-color:var(--navy);box-shadow:0 0 0 1px var(--navy)}
.tracing .is-feed{opacity:1;border-color:var(--water);box-shadow:0 0 0 1px var(--water)}

.cellplan{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);align-items:start}
.pixels{display:grid;grid-template-columns:repeat(4,1fr);margin:14px;border:2px solid var(--navy);aspect-ratio:1}
.px{border:1px solid #b9b3a2;background:color-mix(in srgb,#7a6a4d calc(var(--g)*70%),#f3eedf);display:flex;flex-direction:column;align-items:center;justify-content:center;font-size:11px;line-height:1.25;color:#2a2417;position:relative}
.px.wet{background:color-mix(in srgb,#0a5c8a calc(var(--d)*100%),#a9d4ea)}
.px span{font-weight:700;font-size:13px}
.px.wet.deep,.px.wet.deep span{color:#fff}
.facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:12px 18px;margin:0;padding:12px 14px}
.facts div{min-width:0}
.facts dt{font-size:13px;color:var(--dim);line-height:1.3}
.facts dd{margin:2px 0 0;font-weight:650;font-variant-numeric:tabular-nums}

.tool{border:1.5px solid var(--navy);border-radius:3px;margin:32px 0;padding:0 0 4px!important}
.tool h3{margin:0;padding:11px 14px;background:var(--navy);color:#fff;border-radius:1px 1px 0 0;font-size:16.5px}
.tool .note{padding:0 14px;margin:8px 0 10px;max-width:none}
.tool form,.sheet form{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px 20px;padding:14px;border-bottom:1px solid var(--line);font-size:14.5px}
.tool label,.sheet form label{display:block}
.steps5{list-style:none;counter-reset:s;margin:0;padding:6px 14px 10px;display:grid;grid-template-columns:repeat(auto-fit,minmax(235px,1fr));gap:4px 26px;font-size:14.5px}
.steps5 li{border-bottom:1px solid var(--line);padding:7px 0}
.steps5 small{display:block;color:var(--dim);font-size:13px}
.steps5 output{font-weight:650;font-variant-numeric:tabular-nums}
.check{margin:0 14px 10px;padding:8px 12px;border-left:3px solid #9aa6b8;background:var(--sheet);font-size:14.5px;max-width:none!important}
.check.same{border-color:#1c7c54}
.foot{padding:4px 14px 10px;display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;font-size:14px}

.stages{display:grid;gap:2px}
.stages figure{margin:0}
.stages img{width:100%}
.stages p{margin:0;padding:8px 14px 12px;font-size:14.5px;max-width:none}
.heat{border-collapse:separate;border-spacing:2px;margin:0;font-size:14px}
.heat th,.heat td{padding:8px;border:0;text-align:center}
.heat th[scope=row]{text-align:left}
.heat td{font-variant-numeric:tabular-nums;border-radius:2px;color:#0b1628;cursor:pointer}
.heat td.dark{color:#fff}
.heat td.on{outline:3px solid var(--rust);outline-offset:-1px}
.scroll{overflow-x:auto}
.scores{display:grid;gap:10px;padding:14px}
.scores div{display:grid;grid-template-columns:150px 1fr 3.6em;gap:12px;align-items:center;font-size:14.5px}
.scores i{height:12px;background:#e3e8ef;border-radius:2px;overflow:hidden}
.scores i::before{content:"";display:block;height:100%;width:calc(var(--v)*100%);background:var(--accent)}
.scores output{font-weight:650;font-variant-numeric:tabular-nums}
.quad{width:auto;margin:14px;font-size:14.5px}
.quad td{font-variant-numeric:tabular-nums}
.more{border-block:1px solid var(--line);margin:18px 0;padding:0}
.more+.more{margin-top:-19px}
.more summary{cursor:pointer;padding:10px 0;font-weight:600}
.refs{padding-left:1.4em;font-size:15.5px}
.refs li{margin-bottom:9px;overflow-wrap:anywhere}
pre{background:var(--sheet);border-radius:4px;padding:12px 14px;overflow-x:auto;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
td.num,th.num{text-align:right;font-variant-numeric:tabular-nums}
.copy{float:right}
@media (max-width:980px){
main.method{display:block}
.pages{position:static;border-bottom:1px solid var(--line);padding-bottom:14px;margin-bottom:22px}
.pages ol{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:0 20px}
}
@media (max-width:620px){
.pages ol{grid-template-columns:1fr 1fr;gap:0 14px}
.pages a{padding:8px 0;gap:6px}
.pair,.cellplan{grid-template-columns:minmax(0,1fr)}
.pair>*+*{border-left:0;border-top:1px solid var(--line)}
.flow{grid-template-columns:1fr}
.flow>div{border-right:0;border-bottom:1px solid var(--line)}
.flow h4{margin-bottom:6px}
.map .minor{display:none}
.map .t{font-size:11.5px}
.eq{padding:8px 10px;gap:6px}
.eq math{font-size:1.02em}
.where{grid-template-columns:1fr}
.thumbs small{font-size:12px}
.thumbs b{font-size:13px}
.pin{width:10px;height:10px;margin:-5px}
.scores div{grid-template-columns:108px 1fr 3.4em}
.block{grid-template-columns:1fr 1fr}
.heat,.heat tbody{display:table}.heat tr{display:table-row;border:0}.heat td,.heat th{display:table-cell}.heat thead{display:table-header-group}.heat td::before{content:none!important}
.heat tbody{display:table-row-group}
.heat{width:100%}.heat td:first-child{font-weight:400}
}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
@media print{.needs-js,.pages,.around{display:none!important}main.method{display:block}.sheet{break-inside:avoid}}
"""
