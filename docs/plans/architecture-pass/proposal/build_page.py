#!/usr/bin/env python3
"""Make the owner's page (index.html) from the roadmap's Markdown file.

    python3 docs/plans/architecture-pass/proposal/build_page.py

The Markdown is the source. Never edit index.html by hand. Only the
short opening in INTRO below is written here. The script handles the
Markdown that file uses: headings, paragraphs, lists, pipe tables,
**bold** and `code`.
"""
import html
import pathlib
import re

HERE = pathlib.Path(__file__).resolve().parent
SOURCE = HERE.parent / "design" / "2026-12-22-the-roadmap.md"
MARK = re.compile(r"^(-|\d+\.)\s+(.*)$")

INTRO = """<p class="lede">Fifteen pieces of work take ALN from today's engine to the new one. Each has a rough size and says what it needs from you.</p>
<p class="muted">This page replaces the long one from November. It is kept in the repository for later readers too, so it says "the owner" where it means you.</p>"""

CSS = """
/* One reading column. The bars at the top carry the one comparison the page is for: how the pieces differ in size. */
:root { --bg:#f4f5f8; --surface:#fff; --ink:#17202b; --muted:#556170; --line:#d5dae2; --soft:#e5e8ee; --accent:#1d5fa6;
  --small:#6fa3d8; --medium:#2f74bd; --large:#123f73; --none:#b9c1cc;
  --display:"Barlow Semi Condensed","Arial Narrow",Arial,sans-serif; --body:"IBM Plex Sans",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif; --mono:"IBM Plex Mono",ui-monospace,Menlo,Consolas,monospace; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg:#10151b; --surface:#171e27; --ink:#e5eaf0; --muted:#9ba7b5; --line:#2b3541; --soft:#222b36; --accent:#7fb4f1; --small:#3f6f9f; --medium:#5f9bd9; --large:#b3d4f7; --none:#4a5664; color-scheme:dark; } }
:root[data-theme="dark"] { --bg:#10151b; --surface:#171e27; --ink:#e5eaf0; --muted:#9ba7b5; --line:#2b3541; --soft:#222b36; --accent:#7fb4f1; --small:#3f6f9f; --medium:#5f9bd9; --large:#b3d4f7; --none:#4a5664; color-scheme:dark; }
* { box-sizing:border-box; }
body { background:var(--bg); color:var(--ink); font-family:var(--body); font-size:16px; line-height:1.55; margin:0; }
.wrap { max-width:50rem; margin:0 auto; padding-block:2.25rem 4rem; padding-left:max(16px,env(safe-area-inset-left,0px)); padding-right:max(16px,env(safe-area-inset-right,0px)); }
h1,h2,h3 { font-family:var(--display); font-weight:600; line-height:1.15; text-wrap:balance; }
h1 { font-weight:700; font-size:clamp(2rem,6vw,2.8rem); margin:0; }
h2 { font-size:1.65rem; margin:2.8rem 0 .5rem; }
h3 { font-size:1.22rem; margin:0; }
p { margin:.6rem 0; } a { color:var(--accent); text-underline-offset:2px; }
a:focus-visible, summary:focus-visible { outline:2px solid var(--accent); outline-offset:2px; border-radius:3px; }
.lede { font-size:1.12rem; } .muted { color:var(--muted); font-size:.95rem; }
ul,ol { margin:.5rem 0; padding-left:1.3rem; display:grid; gap:.35rem; }
code { font-family:var(--mono); font-size:.86em; overflow-wrap:anywhere; }
.glance { list-style:none; padding:0; margin:1.2rem 0 .4rem; gap:.15rem; }
.glance a { display:grid; grid-template-columns:1.7rem minmax(0,1.25fr) minmax(0,1fr) 4.6rem; gap:.6rem; align-items:center; padding:.32rem .4rem; border-radius:6px; color:var(--ink); text-decoration:none; }
.glance a:hover { background:var(--surface); }
.glance .n { color:var(--muted); font-variant-numeric:tabular-nums; text-align:right; }
.bar { height:.7rem; border-radius:2px; min-width:3px; display:block; }
.glance .s { font-size:.88rem; color:var(--muted); }
.b-small { background:var(--small); } .b-medium { background:var(--medium); } .b-large { background:var(--large); } .b-none { background:var(--none); }
.pieces { display:grid; gap:.8rem; margin-top:1rem; }
.piece { background:var(--surface); border:1px solid var(--line); border-radius:10px; padding:1rem 1.1rem; scroll-margin-top:1rem; }
.piece h3 .n { color:var(--accent); margin-right:.45rem; }
dl { margin:.6rem 0 0; display:grid; gap:.4rem; } dl div { display:grid; grid-template-columns:8.5rem minmax(0,1fr); gap:.6rem; }
dt { font-family:var(--display); font-weight:600; color:var(--muted); } dd { margin:0; min-width:0; }
.tbl { overflow-x:auto; margin:.8rem 0; }
table { border-collapse:collapse; width:100%; background:var(--surface); border:1px solid var(--line); font-size:.95rem; }
th,td { text-align:left; padding:.5rem .7rem; border-bottom:1px solid var(--soft); vertical-align:top; }
th { font-family:var(--display); font-weight:600; color:var(--muted); } tr:last-child td { border-bottom:0; }
details { border-top:1px solid var(--line); margin-top:2rem; padding-top:.7rem; } details + details { margin-top:.7rem; }
summary { cursor:pointer; } summary h2 { display:inline; font-size:1.3rem; margin:0; }
@media (max-width:640px) { dl div { grid-template-columns:1fr; gap:0; } .glance a { grid-template-columns:1.5rem minmax(0,1fr) 4.4rem; } .glance .barcell { grid-column:2 / 4; grid-row:2; } }
"""


def inline(t):
    out = []
    for i, part in enumerate(re.split(r"(`[^`]*`)", t)):
        if i % 2:
            out.append("<code>" + html.escape(part[1:-1], quote=False) + "</code>")
        else:
            out.append(re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", html.escape(part, quote=False)))
    return "".join(out)


def parse(text):
    blocks, lines, i = [], text.split("\n"), 0
    while i < len(lines):
        ln = lines[i]
        if not ln.strip():
            i += 1
        elif ln.startswith("#"):
            level = len(ln) - len(ln.lstrip("#"))
            blocks.append(("h", level, ln[level:].strip()))
            i += 1
        elif ln.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")])
                i += 1
            del rows[1]
            blocks.append(("table", rows))
        elif MARK.match(ln):
            ordered, items = not ln.startswith("-"), []
            while i < len(lines) and lines[i].strip():
                m = MARK.match(lines[i])
                if m:
                    items.append(m.group(2).strip())
                else:
                    items[-1] += " " + lines[i].strip()
                i += 1
            blocks.append(("list", ordered, items))
        else:
            para = []
            while i < len(lines) and lines[i].strip() and not lines[i].startswith(("|", "#")) and not MARK.match(lines[i]):
                para.append(lines[i].strip())
                i += 1
            blocks.append(("p", " ".join(para)))
    return blocks


def render(b):
    if b[0] == "p":
        return f"<p>{inline(b[1])}</p>"
    if b[0] == "list":
        tag = "ol" if b[1] else "ul"
        return f"<{tag}>" + "".join(f"<li>{inline(x)}</li>" for x in b[2]) + f"</{tag}>"
    head, body = b[1][0], b[1][1:]
    return ('<div class="tbl"><table><thead><tr>' + "".join(f"<th>{inline(c)}</th>" for c in head) + "</tr></thead><tbody>"
            + "".join("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in r) + "</tr>" for r in body) + "</tbody></table></div>")


def piece(title, blocks):
    n, name = title.split(". ", 1)
    rows = []
    for item in blocks[0][2]:
        label, rest = re.match(r"\*\*(.+?)\.\*\*\s*(.*)$", item).groups()
        rows.append((label, rest))
    size = dict(rows)["Size"]
    kind = next((k for k in ("Small", "Medium", "Large") if size.startswith(k)), "None")
    dl = "".join(f"<div><dt>{inline(a)}</dt><dd>{inline(b)}</dd></div>" for a, b in rows)
    return int(n), name, kind, f'<article class="piece" id="piece-{n}"><h3><span class="n">{n}</span>{inline(name)}</h3><dl>{dl}</dl></article>'


def main():
    sections = []
    for b in parse(SOURCE.read_text())[1:]:
        if b[0] == "h" and b[1] == 2:
            sections.append((b[2], []))
        elif sections:
            sections[-1][1].append(b)
    guesses, pieces, body = {}, [], []
    for title, blocks in sections:
        if title == "How the sizes were reached":
            for r in blocks[-1][1][1:]:
                guesses[int(r[0])] = int(r[2].replace(",", ""))
    for title, blocks in sections:
        if title == "The pieces":
            cur = None
            for b in blocks:
                if b[0] == "h":
                    cur = (b[2], [])
                    pieces.append(cur)
                else:
                    cur[1].append(b)
            pieces = [piece(t, bl) for t, bl in pieces]
            body.append(f"<section><h2>{title}</h2><div class='pieces'>" + "".join(p[3] for p in pieces) + "</div></section>")
        else:
            inner = "".join(render(b) for b in blocks)
            fold = title in ("How the sizes were reached", "Where the detail is")
            body.append(f"<details><summary><h2>{title}</h2></summary>{inner}</details>" if fold else f"<section><h2>{title}</h2>{inner}</section>")
    top = max(guesses.values())
    glance = "".join(
        f'<li><a href="#piece-{n}"><span class="n">{n}</span><span>{inline(name)}</span>'
        f'<span class="barcell"><span class="bar b-{kind.lower()}" style="width:{max(1, 100 * guesses.get(n, 0) / top):.0f}%"></span></span>'
        f'<span class="s">{"design" if kind == "None" else kind.lower()}</span></a></li>' for n, name, kind, _ in pieces)
    page = f"""<title>Engine Architecture Plan</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow+Semi+Condensed:wght@600;700&family=IBM+Plex+Mono&family=IBM+Plex+Sans:wght@400;600&display=swap">
<style>{CSS}</style>
<div class="wrap">
<h1>The road to the new engine</h1>
{INTRO}
<ol class="glance">{glance}</ol>
<p class="muted">Each bar is a first guess at how much code changes. Piece 2 is design work, so it has no bar to speak of, and it needs the most of your time before the cutover.</p>
{"".join(body)}
</div>
"""
    (HERE / "index.html").write_text(page)
    print("pieces", len(pieces), "words", len(re.sub(r"<style.*?</style>|<[^>]+>", " ", page, flags=re.S).split()))


if __name__ == "__main__":
    main()
