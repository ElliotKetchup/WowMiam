"""Render fixture texts as photo-like JPEGs for OCR testing.

`uv run scripts/make_ocr_samples.py tests/fixtures/recipes/dev .eval/images/dev`
Synthetic stand-in until real photos exist: serif font, slight rotation,
uneven lighting, noise and JPEG compression.
"""

import argparse
import random
import textwrap
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf"


def render(text: str, seed: int) -> Image.Image:
    rng = random.Random(seed)
    font = ImageFont.truetype(FONT, 26)
    lines = [w for line in text.splitlines() for w in (textwrap.wrap(line, 60) or [""])]
    page = Image.new("L", (1240, 60 + 36 * len(lines)), 245)
    draw = ImageDraw.Draw(page)
    for i, line in enumerate(lines):
        draw.text((60, 30 + 36 * i), line, font=font, fill=rng.randint(20, 60))
    # Uneven lighting: darker towards one corner.
    shade = Image.linear_gradient("L").resize(page.size).point(lambda v: 255 - v // 5)
    page = Image.composite(page, Image.new("L", page.size, 0), shade)
    page = page.rotate(rng.uniform(-2.5, 2.5), expand=True, fillcolor=200)
    noise = Image.effect_noise(page.size, 18).point(lambda v: v - 128)
    page = Image.eval(Image.blend(page, noise.convert("L"), 0.08), lambda v: v)
    return page.filter(ImageFilter.GaussianBlur(0.6)).convert("RGB")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("fixtures", type=Path)
    parser.add_argument("out", type=Path)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    for i, txt in enumerate(sorted(args.fixtures.glob("*.txt"))):
        path = args.out / f"{txt.stem}.jpg"
        render(txt.read_text(), seed=i).save(path, quality=70)
        print(path)


if __name__ == "__main__":
    main()
