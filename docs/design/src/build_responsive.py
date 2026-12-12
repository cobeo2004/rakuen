#!/usr/bin/env python3
"""Build the B-51 phone and tablet mockups into docs/design/responsive/.

Same approach as build.py (and it reuses build.py's chassis and macros): each
source in src/responsive/<name>.html is inlined with src/tokens.css,
src/components.css and src/responsive/responsive.css, the harness logo
sprite, the brand icon and the prototype script from the committed tree.html.
Each page is one responsive layout: below 768px it shows the phone shell,
from 768px the tablet shell. index.html is a board that frames every page at
390x844 and 768x1024, dark and light.

Macros, on top of build.py's {{ICON}}, {{H}}, {{HC}}, {{HL}} and {{U}}:

  {{PTOP:title}}               phone top bar (brand, title, search, notifications)
  {{PBACK:back|title}}         phone top bar with a back button
  {{TB:a|b|c}}                 tablet topbar; the last crumb is bold
  {{RAIL:<key>}}               tablet rail at touch size, <key> active
  {{BNAV:<key>}}               phone bottom navigation, <key> active
  {{MORE}}                     the More sheet (phone) / sidebar drawer (tablet), open with ?sheet=more

Usage: python3 docs/design/src/build_responsive.py [overview tree task review review-detail]
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

SRC = Path(__file__).resolve().parent
sys.path.insert(0, str(SRC))

import build  # noqa: E402  (build.py, next to this file)
from icons import ICONS  # noqa: E402

OUT = SRC.parent / "responsive"
PAGES = ["overview", "tree", "task", "review", "review-detail", "workspace", "workspace-control", "approve"]

# Icons the phone shell needs that the pass-5 set does not have.
EXTRA_ICONS = {
    "menu": '<path d="M4 7h16M4 12h16M4 17h16"/>',
    "more": '<circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/>',
    "bell": '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
    "chev-left": '<path d="m15 6-6 6 6 6"/>',
    "log-out": '<path d="M9 20H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h4"/><path d="m16 16 4-4-4-4M20 12H9"/>',
    "keyboard": '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h1M10 10h1M13.5 10h1M17 10h.5M7 14h10"/>',
    "mouse-r": '<rect x="6.5" y="3" width="11" height="18" rx="5.5"/><path d="M12 3v7.5h5.5"/><path d="M12.5 3.5h3.5v6.5h-3.5z" fill="currentColor" stroke="none"/>',
    "sun": '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>',
}
ALL_ICONS = {**ICONS, **EXTRA_ICONS}
ICON_RE = re.compile(r"\{\{ICON:([a-z0-9-]+)(?::([^}]*))?\}\}")

# key, label (bottom nav), icon, href, badge
BNAV = [
    ("overview", "Overview", "home", "overview.html", ""),
    ("trees", "Trees", "tree", "tree.html", ""),
    ("needs-you", "Needs you", "message", "overview.html#needs-you", '<span class="cpill" aria-label="2 items need you">2</span>'),
    ("memory", "Memory", "notes", "review.html", '<span class="cpill" aria-label="4 notes waiting for review">4</span>'),
    ("more", "More", "menu", "?sheet=more", ""),
]
RAIL = [
    ("overview", "Overview", "home", "overview.html", ""),
    ("trees", "Task trees", "tree", "tree.html", ""),
    ("needs-you", "Needs you", "message", "overview.html#needs-you", '<span class="cpill">2</span>'),
    ("evidence", "Evidence", "image", "#", ""),
    ("memory", "Memory", "notes", "review.html", '<span class="cpill">4</span>'),
    ("graph", "Code graph", "graph", "#", ""),
    ("settings", "Settings", "settings", "#", ""),
]


def icon(name: str, cls: str | None = None) -> str:
    return f'<svg class="{cls or "icon"}" viewBox="0 0 24 24" aria-hidden="true">{ALL_ICONS[name]}</svg>'


def brand_icon(aside: str) -> str:
    i = aside.index('<img class="brand-icon"')
    return aside[i : aside.index(">", i) + 1]


def ptop(brand: str, title: str) -> str:
    return (
        f'<header class="r-top">{brand.replace("<img", "<img width=24 height=24", 1)}'
        f'<span class="ttl">{title}</span><span class="live" aria-label="Live">Live</span>'
        f'<button class="ibtn" aria-label="Search">{icon("search")}</button>'
        f'<button class="ibtn" aria-label="Notifications">{icon("bell")}<span class="pip"></span></button></header>'
    )


def pback(back: str, title: str) -> str:
    return (
        f'<header class="r-top has-back"><a class="ibtn" href="#" aria-label="Back to {back}">{icon("chev-left")}</a>'
        f'<span class="ttl">{title}</span>'
        f'<button class="ibtn" aria-label="Search">{icon("search")}</button>'
        f'<button class="ibtn" aria-label="More actions">{icon("more")}</button></header>'
    )


def tb(crumbs: list[str]) -> str:
    parts = [f"<span>{c}</span>" for c in crumbs[:-1]] + [f"<b>{crumbs[-1]}</b>"]
    nav = '<span class="sep">/</span>'.join(parts)
    return (
        f'<header class="topbar r-tb"><nav class="crumbs">{nav}</nav><span class="example">Example data</span>'
        f'<button class="ibtn" aria-label="Search">{icon("search")}</button>'
        f'<span class="live">Live</span>'
        f'<button class="ibtn" aria-label="Notifications">{icon("bell")}</button></header>'
    )


def rail(brand: str, active: str) -> str:
    items = "".join(
        f'<a class="rail-item{" active" if key == active else ""}" href="{href}" aria-label="{label}" title="{label}">'
        f"{icon(ic)}{badge}</a>"
        for key, label, ic, href, badge in RAIL
    )
    return (
        f'<nav class="rail r-rail" aria-label="Main">'
        f'<a class="rail-item" href="?sheet=more" aria-label="Open navigation" title="Open navigation">{icon("menu")}</a>'
        f'<span class="rail-org" title="Acme Labs">AL</span>{items}'
        f'<div class="rail-foot"><button class="ibtn" aria-label="Switch theme">{icon("sun")}</button>'
        f'<span class="avatar lg">SN</span></div></nav>'
    )


def bnav(active: str) -> str:
    items = "".join(
        f'<a href="{href}"{" class=\"active\" aria-current=\"page\"" if key == active else ""}>'
        f"{icon(ic)}{label}{badge}</a>"
        for key, label, ic, href, badge in BNAV
    )
    return f'<nav class="bnav" aria-label="Main">{items}</nav>'


def more(brand: str) -> str:
    def row(ic: str, label: str, extra: str = "") -> str:
        return f'<a class="nav-item" href="#">{icon(ic)}{label}{extra}</a>'

    def proj(name: str, status: str) -> str:
        return f'<a class="nav-item" href="#"><span class="dot" style="--c:var(--status-{status})"></span>{name}</a>'

    return (
        '<div data-sheet="more" hidden><div class="scrim"></div>'
        '<div class="sheet" role="dialog" aria-label="More">'
        '<span class="grab"></span>'
        '<div class="org-switch"><span class="rail-org" style="margin:0">AL</span>'
        '<div class="grow"><div class="sm" style="font-weight:500">Acme Labs</div>'
        '<div class="caption faint">Example org · Owner</div></div>'
        f'{icon("chev-down")}</div>'
        + row("tree", "Task trees", '<span class="count">7</span>')
        + row("image", "Evidence")
        + row("graph", "Code graph")
        + '<div class="nav-label micro">Projects</div>'
        + proj("rakuen", "running")
        + proj("yard-runner", "running")
        + proj("docs-site", "waiting")
        + proj("mobile-companion", "succeeded")
        + '<div class="nav-label micro">Org</div>'
        + row("layout", "Integrations")
        + row("settings", "Settings")
        + '<div class="sidebar-foot"><span class="avatar lg">SN</span><div class="grow">'
        '<div class="sm" style="font-weight:500">Simon N.</div><div class="caption faint">2FA on</div></div>'
        f'<button class="ibtn" aria-label="Switch theme">{icon("sun")}</button></div>'
        + row("log-out", "Sign out")
        + '<div class="sheet-foot"><span class="example">Example data</span>'
        '<span class="caption faint">Fixture content, not your org</span></div>'
        "</div></div>"
    )


SHEET_JS = """
<script>
// B-51 mockups: ?sheet=more opens the More sheet (phone) or the sidebar drawer (tablet).
(function () {
  const q = new URLSearchParams(location.search);
  const s = q.get("sheet");
  if (s) document.querySelectorAll("[data-sheet]").forEach(el => { el.hidden = el.dataset.sheet !== s; });
  // Handoff §2.4: the active tab or chip in a sideways-scrolling row is scrolled into view on load.
  document.querySelectorAll(".hscroll").forEach(r => {
    const a = r.querySelector(".active, .on");
    if (!a) return;
    const right = a.offsetLeft - r.offsetLeft + a.offsetWidth + 32;
    if (right <= r.clientWidth) return;
    // Snap to the start of an item, so the left edge never shows half a label.
    const need = right - r.clientWidth;
    const kids = [...r.children].map(k => k.offsetLeft - r.offsetLeft);
    const start = kids.find(x => x >= need);
    r.scrollLeft = Math.max(0, (start ?? need) - 8);
  });
  document.querySelectorAll(".hscroll").forEach(r => {
    const mark = () => r.classList.toggle("scrolled", r.scrollLeft > 0);
    mark(); r.addEventListener("scroll", mark, { passive: true });
  });
  document.querySelectorAll(".scrim").forEach(el => el.addEventListener("click", () => { el.parentElement.hidden = true; }));
})();
</script>
"""


def build_page(name: str, ch: dict[str, str], css: str) -> Path:
    src = (SRC / "responsive" / f"{name}.html").read_text()
    title = re.match(r"<!--title:(.*?)-->", src).group(1)
    brand = brand_icon(ch["aside"])
    head = (
        '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n'
        f"<title>{title} · Rakuen (B-51 responsive)</title>\n<style>\n{css}\n</style></head>\n"
    )
    out = src.replace("<body>", "<body>" + ch["sprite"], 1)
    out = re.sub(r"\{\{PTOP:([^}]*)\}\}", lambda m: ptop(brand, m.group(1)), out)
    out = re.sub(r"\{\{PBACK:([^|}]*)\|([^}]*)\}\}", lambda m: pback(m.group(1), m.group(2)), out)
    out = re.sub(r"\{\{TB:([^}]*)\}\}", lambda m: tb(m.group(1).split("|")), out)
    out = re.sub(r"\{\{RAIL:([a-z-]+)\}\}", lambda m: rail(brand, m.group(1)), out)
    out = re.sub(r"\{\{BNAV:([a-z-]+)\}\}", lambda m: bnav(m.group(1)), out)
    out = out.replace("{{MORE}}", more(brand))
    out = ICON_RE.sub(lambda m: icon(m.group(1), m.group(2)), out)
    out = re.sub(
        r"\{\{H:([a-z]+)\}\}",
        lambda m: f'<span class="harness h-{m.group(1)}"><svg class="hl" aria-hidden="true">'
        f'<use href="#lg-{m.group(1)}"/></svg>{build.HARNESS[m.group(1)][0]}</span>',
        out,
    )
    out = re.sub(
        r"\{\{HC:([a-z]+)\}\}",
        lambda m: f'<span class="harness h-{m.group(1)}" title="{build.HARNESS[m.group(1)][0]}">'
        f'<svg class="hl" aria-hidden="true"><use href="#lg-{m.group(1)}"/></svg>'
        f"{build.HARNESS[m.group(1)][1]}</span>",
        out,
    )
    out = re.sub(
        r"\{\{HL:([a-z]+)\}\}",
        lambda m: f'<span class="harness-logo h-{m.group(1)}" title="{build.HARNESS[m.group(1)][0]}">'
        f'<svg class="hl" aria-hidden="true"><use href="#lg-{m.group(1)}"/></svg></span>',
        out,
    )
    out = re.sub(r"\{\{U:([^|]+)\|([^|]+)\|(api|sub)\}\}", lambda m: build.usage(*m.groups()), out)
    left = re.findall(r"\{\{[^}]*\}\}", out)
    if left:
        raise SystemExit(f"{name}: unknown macros {sorted(set(left))}")
    path = OUT / f"{name}.html"
    script = ch["script"]
    script = script.replace("</html>", SHEET_JS + "</html>", 1) if "</html>" in script else script + SHEET_JS
    path.write_text(head + out + script)
    return path


def build_board(css: str) -> Path:
    labels = {
        "overview": "b · Overview",
        "tree": "c · Live task tree",
        "task": "d · Task detail",
        "review": "f · Memory review (queue)",
        "review-detail": "f · Memory review (one note, phone)",
        "workspace": "Task workspace · Terminal pane with the extra-keys row",
        "workspace-control": "Task workspace · Desktop pane in control (touch input)",
        "approve": "Approve merge · 2FA step-up",
    }
    rows = []
    for name in PAGES:
        frames = []
        for theme in ("dark", "light"):
            qs = "?frozen=1" + ("&theme=light" if theme == "light" else "")
            frames.append(
                f'<figure><iframe src="{name}.html{qs}" width="390" height="844" loading="lazy" '
                f'title="{labels[name]}, phone, {theme}"></iframe><figcaption>Phone 390 × 844 · {theme}</figcaption></figure>'
            )
        if name != "review-detail":
            for theme in ("dark", "light"):
                qs = "?frozen=1" + ("&theme=light" if theme == "light" else "")
                frames.append(
                    f'<figure><div class="tab-frame"><iframe src="{name}.html{qs}" loading="lazy" '
                    f'title="{labels[name]}, tablet, {theme}"></iframe></div>'
                    f"<figcaption>Tablet 768 × 1024 · {theme} (shown at 60%)</figcaption></figure>"
                )
        rows.append(
            f'<section><h2>{labels[name]}</h2><p class="sm muted">Open <a class="sm" style="color:var(--accent-text)" '
            f'href="{name}.html">{name}.html</a> at any width under 1024. Add <span class="mono">?theme=light</span> '
            f'or <span class="mono">?sheet=more</span>.</p><div class="frames">{"".join(frames)}</div></section>'
        )
    more_row = (
        '<section><h2>More sheet (phone) and navigation drawer (tablet)</h2><div class="frames">'
        '<figure><iframe src="overview.html?frozen=1&sheet=more" width="390" height="844" loading="lazy" '
        'title="More sheet, phone"></iframe><figcaption>Phone · More</figcaption></figure>'
        '<figure><div class="tab-frame"><iframe src="overview.html?frozen=1&sheet=more&theme=light" loading="lazy" '
        'title="Navigation drawer, tablet"></iframe></div><figcaption>Tablet · drawer from the rail menu (light)</figcaption></figure>'
        "</div></section>"
    )
    html = (
        '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">\n'
        f"<title>Phone and tablet layouts · Rakuen (B-51)</title>\n<style>\n{css}\n</style></head>\n"
        '<body><main class="board"><header class="r-head"><div class="t"><h1 class="h1">Phone and tablet layouts (B-51)</h1>'
        '<p class="sub">Every frame is the live mockup page at that size. The spec is '
        '<a style="color:var(--accent-text)" href="../B-51-responsive-handoff.md">B-51-responsive-handoff.md</a>.</p></div></header>'
        + "".join(rows)
        + more_row
        + "</main></body></html>\n"
    )
    path = OUT / "index.html"
    path.write_text(html)
    return path


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    ch = build.chassis()
    css = "\n".join(
        (SRC / f).read_text() for f in ("tokens.css", "components.css", "responsive/responsive.css")
    )
    names = sys.argv[1:] or PAGES
    for n in names:
        print(build_page(n, ch, css).relative_to(SRC.parent.parent.parent))
    if not sys.argv[1:]:
        print(build_board(css).relative_to(SRC.parent.parent.parent))
