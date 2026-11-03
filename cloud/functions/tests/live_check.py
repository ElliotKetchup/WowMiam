"""Live run against Mistral (needs MISTRAL_API_KEY or this session's network secret): photos → app recipes.

`./venv/bin/python tests/live_check.py <recipe.txt>...` renders each text as a slightly tilted
photo of a printed page, sends it through both steps like the app does, and prints timings and
what came back next to the fixture's expected JSON when there is one.
"""

import base64
import io
import json
import os
import sys
import time
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from main import handle  # noqa: E402
from reader.mistral import Mistral  # noqa: E402

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf"


def photo_of(text: str) -> str:
    """JPEG base64 of the text printed on a page, photographed a little askew."""
    font = ImageFont.truetype(FONT, 22)
    lines = text.splitlines()
    page = Image.new("RGB", (1100, 34 * len(lines) + 80), "#fffdf7")
    draw = ImageDraw.Draw(page)
    for i, line in enumerate(lines):
        draw.text((40, 40 + 34 * i), line, fill="#222222", font=font)
    shot = page.rotate(-2.5, expand=True, fillcolor="#5c4a3a")
    shot.thumbnail((1600, 1600))
    buffer = io.BytesIO()
    shot.save(buffer, "JPEG", quality=75)
    return base64.b64encode(buffer.getvalue()).decode()


def check(path: Path, mistral: Mistral) -> None:
    t0 = time.monotonic()
    status, ocr = handle({"step": "ocr", "pages": [photo_of(path.read_text(encoding="utf8"))]}, mistral)
    t1 = time.monotonic()
    assert status == 200, ocr
    status, out = handle({"step": "structure", "text": ocr["text"]}, mistral)
    t2 = time.monotonic()
    assert status == 200, out
    r = out["recipe"]
    print(f"\n{path.name}: OCR {t1 - t0:.1f} s + structure {t2 - t1:.1f} s = {t2 - t0:.1f} s")
    print(f"  {r['title']} · {r['type']} · {r['serves']} pers. · {r['time']} min · régimes {r['diets']} · ustensiles {r['tools']}")
    print(f"  devinés: {[k for k, v in r['guessed'].items() if v]}")
    print("  ingrédients:", "; ".join(f"{q} {u} {l}".replace("  ", " ") for q, u, l in r["ingredients"]))
    print("  étapes:", len(r["steps"]), "· minuteurs", [m for _, m in r["steps"] if m])
    expected = path.with_suffix(".expected.json")
    if expected.exists():
        e = json.loads(expected.read_text(encoding="utf8"))
        print(f"  attendu: {len(e['ingredients'])} ingrédients, {len(e['steps'])} étapes, {e['people']} pers., total {e['total_time']} min")


if __name__ == "__main__":
    with Mistral(os.environ.get("MISTRAL_API_KEY", "injected-by-the-proxy")) as client:
        for arg in sys.argv[1:]:
            check(Path(arg), client)
