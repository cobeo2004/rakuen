#!/usr/bin/env python3
"""Assemble a self-contained mockup from src/screens/<name>.html.

The pass-5 build script was not committed with the design pack. This is a
partial replacement, written for B-50. It supports the macros the screens use:

  {{SIDEBAR:<key>}}        full 232px sidebar with <key> active
                           (overview, trees, needs-you, evidence, memory, graph, settings)
  {{TOPBAR:a|b|c}}         topbar; the last crumb is bold
  {{ICON:<name>[:class]}}  24-grid stroke icon (class defaults to "icon")
  {{H:<h>}} {{HC:<h>}} {{HL:<h>}}  harness badge (full name), short badge, logo tile
  {{U:<tokens>|<usd>|api|sub}}     UsageCell

The harness logo sprite, the brand lockup and the prototype script (theme,
?step=, ?frozen=) are taken from the committed build of tree.html, so every
screen shares them byte for byte. CSS comes from src/tokens.css and
src/components.css.

Usage: python3 docs/design/src/build.py trees evidence
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

SRC = Path(__file__).resolve().parent
OUT = SRC.parent

HARNESS = {
    "claude": ("Claude Code", "Claude"),
    "codex": ("Codex", "Codex"),
    "cursor": ("Cursor CLI", "Cursor"),
    "gemini": ("Gemini CLI", "Gemini"),
    "opencode": ("OpenCode", "OpenCode"),
}

NAV = [
    ("overview", "Overview", "home", "overview.html", ""),
    ("trees", "Task trees", "tree", "trees.html", '<span class="count">7</span>'),
    ("needs-you", "Needs you", "message", "overview.html", '<span class="count attn">2</span>'),
    ("evidence", "Evidence", "image", "evidence.html", ""),
    (
        "memory",
        "Memory",
        "notes",
        "memory.html",
        '<span class="count review" title="4 memory notes waiting for review (owners and admins)">4</span>',
    ),
    ("graph", "Code graph", "graph", "memory.html", ""),
]

ICON_RE = re.compile(r"\{\{ICON:([a-z0-9-]+)(?::([^}]*))?\}\}")


def icon(name: str, cls: str | None = None) -> str:
    from icons import ICONS  # noqa: PLC0415  (kept next to this file)

    return f'<svg class="{cls or "icon"}" viewBox="0 0 24 24" aria-hidden="true">{ICONS[name]}</svg>'


def chassis() -> dict[str, str]:
    built = (OUT / "tree.html").read_text()
    body = built.index("<body>") + len("<body>")
    sprite = built[body : built.index("</svg>", body) + len("</svg>")]
    aside = built[built.index('<aside class="sidebar">') : built.index("</aside>") + len("</aside>")]
    top_tail = built[built.index('<span class="example">') : built.index("</header>")]
    script = built[built.index("\n<script>\n// Prototype-only") :]
    return {"sprite": sprite, "aside": aside, "top_tail": top_tail, "script": script}


def sidebar(aside: str, active: str) -> str:
    head = aside[: aside.index('<a class="nav-item"')]
    rest = aside[aside.index('  <div class="nav-label micro">Projects</div>') :]
    items = "".join(
        f'<a class="nav-item{" active" if key == active else ""}" href="{href}">{icon(ic)}{label}{count}</a>'
        for key, label, ic, href, count in NAV
    )
    rest = rest.replace(
        '<a class="nav-item" href="settings.html">',
        '<a class="nav-item active" href="settings.html">' if active == "settings" else '<a class="nav-item" href="settings.html">',
    )
    return f"{head}{items}\n{rest}"


def topbar(crumbs: list[str], tail: str) -> str:
    parts = [f"<span>{c}</span>" for c in crumbs[:-1]] + [f"<b>{crumbs[-1]}</b>"]
    nav = '<span class="sep">/</span>'.join(parts)
    return f'<header class="topbar"><nav class="crumbs">{nav}</nav>{tail}</header>'


def usage(tok: str, usd: str, kind: str) -> str:
    if kind == "api":
        cell = f'<span class="usd" title="API spend">${usd}</span>'
    else:
        cell = (
            '<span class="usd notional" title="Notional: subscription login, not billed per token">'
            f"≈${usd}</span>"
        )
    return f'<span class="usage"><span class="tok">{tok}</span>{cell}</span>'


def build(name: str) -> Path:
    sys.path.insert(0, str(SRC))
    src = (SRC / "screens" / f"{name}.html").read_text()
    title = re.match(r"<!--title:(.*?)-->", src).group(1)
    ch = chassis()
    css = (SRC / "tokens.css").read_text() + "\n" + (SRC / "components.css").read_text()
    head = (
        '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">\n'
        f"<title>{title} · Rakuen (design pass 5)</title>\n<style>\n{css}\n</style></head>\n"
    )
    out = src.replace("<body>", "<body>" + ch["sprite"], 1)
    out = re.sub(r"\{\{SIDEBAR:([a-z-]+)\}\}", lambda m: sidebar(ch["aside"], m.group(1)), out)
    out = re.sub(
        r"\{\{TOPBAR:([^}]*)\}\}", lambda m: topbar(m.group(1).split("|"), ch["top_tail"]), out
    )
    out = ICON_RE.sub(lambda m: icon(m.group(1), m.group(2)), out)
    out = re.sub(
        r"\{\{H:([a-z]+)\}\}",
        lambda m: f'<span class="harness h-{m.group(1)}"><svg class="hl" aria-hidden="true">'
        f'<use href="#lg-{m.group(1)}"/></svg>{HARNESS[m.group(1)][0]}</span>',
        out,
    )
    out = re.sub(
        r"\{\{HC:([a-z]+)\}\}",
        lambda m: f'<span class="harness h-{m.group(1)}" title="{HARNESS[m.group(1)][0]}">'
        f'<svg class="hl" aria-hidden="true"><use href="#lg-{m.group(1)}"/></svg>'
        f"{HARNESS[m.group(1)][1]}</span>",
        out,
    )
    out = re.sub(
        r"\{\{HL:([a-z]+)\}\}",
        lambda m: f'<span class="harness-logo h-{m.group(1)}" title="{HARNESS[m.group(1)][0]}">'
        f'<svg class="hl" aria-hidden="true"><use href="#lg-{m.group(1)}"/></svg></span>',
        out,
    )
    out = re.sub(r"\{\{U:([^|]+)\|([^|]+)\|(api|sub)\}\}", lambda m: usage(*m.groups()), out)
    left = re.findall(r"\{\{[^}]*\}\}", out)
    if left:
        raise SystemExit(f"{name}: unknown macros {sorted(set(left))}")
    path = OUT / f"{name}.html"
    path.write_text(head + out + ch["script"])
    return path


if __name__ == "__main__":
    for n in sys.argv[1:] or ["trees", "evidence"]:
        print(build(n).relative_to(OUT.parent.parent))
