"""Writes vector (SVG) masters of the Sumon VA brand mark and renders PNG / JPG / PDF masters with headless Chrome.

Unified brand identity (deep forest green #073B2E + lime green #C8F169 + crisp white chat bubble + lime AI sparkle),
matching Splash.tsx and the approved Demo UI/UX. Run:
  python tools/make-logo.py
  python tools/make-icons.py
"""
from __future__ import annotations

import pathlib
import subprocess
import tempfile

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "assets" / "logo"
CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe"

DEFS = (
    "<defs>"
    '<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">'
    '<stop offset="0" stop-color="#07503C"/>'
    '<stop offset="0.55" stop-color="#073B2E"/>'
    '<stop offset="1" stop-color="#04271E"/>'
    "</linearGradient>"
    '<linearGradient id="lg" x1="112" y1="112" x2="912" y2="912" gradientUnits="userSpaceOnUse">'
    '<stop offset="0" stop-color="#D4F77E"/>'
    '<stop offset="1" stop-color="#8FD14F"/>'
    "</linearGradient>"
    '<radialGradient id="glow" cx="0.3" cy="0.25" r="0.65">'
    '<stop offset="0" stop-color="#C8F169" stop-opacity="0.18"/>'
    '<stop offset="1" stop-color="#C8F169" stop-opacity="0"/>'
    "</radialGradient>"
    "</defs>"
)

# Unified speech bubble + 4-point AI sparkle (1024x1024 master canvas)
BUBBLE_PATH = (
    "M 340 462 C 340 390 396 334 468 334 H 556 "
    "C 628 334 684 390 684 462 C 684 534 628 590 556 590 "
    "H 416 L 304 684 V 538"
)
SPARKLE_PATH = "M 738 196 L 764 262 L 830 288 L 764 314 L 738 380 L 712 314 L 646 288 L 712 262 Z"


def tf(scale: float) -> str:
    return f'transform="translate(512 512) scale({scale}) translate(-512 -512)"'


def emblem(scale: float = 1.0) -> str:
    body = (
        '<rect x="112" y="112" width="800" height="800" rx="224" '
        'fill="url(#lg)" fill-opacity="0.20" stroke="url(#lg)" stroke-width="32"/>'
        f'<path d="{BUBBLE_PATH}" fill="none" stroke="#FFFFFF" stroke-width="48" '
        'stroke-linecap="round" stroke-linejoin="round"/>'
        f'<path d="{SPARKLE_PATH}" fill="#C8F169"/>'
    )
    return body if scale == 1.0 else f"<g {tf(scale)}>{body}</g>"


def mono(scale: float = 1.0) -> str:
    body = (
        f'<path d="{BUBBLE_PATH}" fill="none" stroke="#FFFFFF" stroke-width="64" '
        'stroke-linecap="round" stroke-linejoin="round"/>'
        f'<path d="{SPARKLE_PATH}" fill="#FFFFFF"/>'
    )
    return body if scale == 1.0 else f"<g {tf(scale)}>{body}</g>"


def svg(body: str, bg: bool, h: int = 1024) -> str:
    base = (
        f'<rect width="1024" height="{h}" fill="url(#bg)"/>'
        f'<rect width="1024" height="{h}" fill="url(#glow)"/>'
        if bg
        else ""
    )
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 {h}" '
        f'width="1024" height="{h}">{DEFS}{base}{body}</svg>\n'
    )


VARIANTS = {
    "logo-icon": svg(emblem(1.0), True),
    "logo-mark": svg(emblem(0.92), False),
    "logo-adaptive": svg(emblem(0.72), False),
    "logo-mono": svg(mono(0.88), False),
    "logo-notification": svg(mono(1.18), False),
    "logo-lockup": svg(emblem(1.0), True),
}


def render(svg_path: pathlib.Path, png: pathlib.Path, size: int = 1024, transparent: bool = True, height: int = 0) -> None:
    height = height or size
    with tempfile.TemporaryDirectory() as td:
        html = pathlib.Path(td) / "p.html"
        html.write_text(
            f'<html><body style="margin:0;background:transparent">'
            f'<img src="file:///{svg_path.as_posix()}" width="{size}" height="{height}" style="display:block">'
            f"</body></html>",
            encoding="utf-8",
        )
        args = [
            CHROME,
            "--headless=new",
            "--disable-gpu",
            "--hide-scrollbars",
            f"--window-size={size},{height}",
            f"--screenshot={png}",
            f"--default-background-color={'00000000' if transparent else '073B2EFF'}",
            f"--user-data-dir={td}/prof",
            html.as_uri(),
        ]
        subprocess.run(args, check=True, capture_output=True, timeout=120)


def sheet_pdf(pdf: pathlib.Path) -> None:
    icon = (OUT / "logo-icon.svg").as_posix()
    mk = (OUT / "logo-mark.svg").as_posix()
    html = f'''<html><head><meta charset="utf-8"><style>@page{{size:A4;margin:0}}body{{margin:0;font-family:"Noto Sans Bengali","Nirmala UI",sans-serif;color:#073B2E;background:#F7FAF8}}
.pg{{width:210mm;height:297mm;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14mm}}
.row{{display:flex;align-items:center;gap:10mm}}.dark{{background:#073B2E;padding:10mm;border-radius:8mm}}h1{{font-size:26pt;margin:0}}p{{margin:0;font-size:11pt;color:#476359}}</style></head>
<body><div class="pg"><img src="file:///{(OUT / "logo-lockup.svg").as_posix()}" width="300" style="border-radius:64px"><h1>সুমনের ভার্চুয়াল সহকারী</h1><p>Sumon&apos;s Virtual Assistant &middot; ABO ENTERPRISE</p>
<div class="row"><div class="dark"><img src="file:///{mk}" width="120"></div><img src="file:///{icon}" width="120" style="border-radius:28px"><img src="file:///{icon}" width="48" style="border-radius:12px"></div></div></body></html>'''
    with tempfile.TemporaryDirectory() as td:
        h = pathlib.Path(td) / "s.html"
        h.write_text(html, encoding="utf-8")
        subprocess.run(
            [CHROME, "--headless=new", "--disable-gpu", "--no-pdf-header-footer", f"--print-to-pdf={pdf}", f"--user-data-dir={td}/prof", h.as_uri()],
            check=True,
            capture_output=True,
            timeout=120,
        )


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, text in VARIANTS.items():
        (OUT / f"{name}.svg").write_text(text, encoding="utf-8")
        render(OUT / f"{name}.svg", OUT / f"{name}.png", 1024, transparent=name not in ("logo-icon", "logo-lockup"), height=1024)
    Image.open(OUT / "logo-icon.png").convert("RGB").save(OUT / "logo-icon.jpg", quality=95)
    # Deep-green splash backdrop image (never flash black on cold start)
    Image.new("RGB", (512, 512), (0x07, 0x3B, 0x2E)).save(ROOT / "assets" / "splash-blank.png")
    sheet_pdf(OUT / "logo-sheet.pdf")
    print("logo files written to", OUT)


if __name__ == "__main__":
    main()
