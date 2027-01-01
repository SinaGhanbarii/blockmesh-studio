#!/usr/bin/env python3
"""Inline the sources into one self-contained HTML file."""
from pathlib import Path
root = Path(__file__).resolve().parent
page = (root / "src/page.html").read_text(encoding="utf-8")
for tag, name in [("CORE", "core"), ("CHEM", "chem"), ("TOOLS", "tools"), ("EXAMPLES", "examples"), ("VIEW3D", "view3d"), ("APP", "app")]:
    page = page.replace(f"/*{tag}*/", (root / f"src/{name}.js").read_text(encoding="utf-8"))
(root / "dist").mkdir(exist_ok=True)
(root / "dist/blockmesh-studio.html").write_text(page, encoding="utf-8")
print("dist/blockmesh-studio.html", len(page), "bytes")
