"""Score RecipeExtractor against fixtures: `uv run scripts/eval_extraction.py tests/fixtures/recipes/dev`.

With `--images DIR`, each fixture's text is first read by OCR from
DIR/<stem>.{jpg,jpeg,png,webp,pdf} (end-to-end photo → Recipe).
Outputs are cached in .eval/ so re-scoring doesn't call Mistral again
(pass --fresh to ignore the cache).
"""

import argparse
import json
import unicodedata
from dataclasses import dataclass
from difflib import SequenceMatcher
from pathlib import Path

from mdel.extract import DEFAULT_MODEL, RecipeExtractor
from mdel.ocr import MIME_TYPES, RecipeOcr
from mdel.recipe import Ingredient, Recipe


def norm(s: str) -> str:
    s = s.lower().replace("œ", "oe")
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return " ".join(s.split())


def similar(a: str, b: str) -> float:
    return SequenceMatcher(None, norm(a), norm(b)).ratio()


@dataclass
class Score:
    name: str
    fields_ok: int
    fields_total: int
    ingredients_ok: int
    ingredients_total: int
    steps: tuple[int, int]
    notes: list[str]

    @property
    def total(self) -> float:
        ok = self.fields_ok + self.ingredients_ok + (self.steps[0] == self.steps[1])
        return ok / (self.fields_total + self.ingredients_total + 1)


TO_BASE = {"g": ("g", 1), "kg": ("g", 1000), "ml": ("ml", 1), "cl": ("ml", 10), "l": ("ml", 1000)}


def same_amount(a: Ingredient, b: Ingredient) -> bool:
    """Equal quantity in the same unit, or equivalent metric amounts (0.5 l == 500 ml)."""
    if a.unit == b.unit:
        return abs(a.quantity - b.quantity) <= 0.02 * b.quantity
    if a.unit.value in TO_BASE and b.unit.value in TO_BASE:
        (base_a, fa), (base_b, fb) = TO_BASE[a.unit.value], TO_BASE[b.unit.value]
        return base_a == base_b and abs(a.quantity * fa - b.quantity * fb) <= 0.02 * b.quantity * fb
    return False


def name_match(a: str, b: str) -> float:
    """Similarity, with names containing each other ("Tomates" / "Tomates bien mûres") at 0.7."""
    ratio = similar(a, b)
    return max(ratio, 0.7) if norm(a) in norm(b) or norm(b) in norm(a) else ratio


def match_ingredients(expected: list[Ingredient], got: list[Ingredient]) -> tuple[int, list[str]]:
    """Pair ingredients globally, best pairs first; same amount breaks name ties."""
    pairs = sorted(
        ((name_match(g.name, e.name) + 0.5 * same_amount(g, e), i, j)
         for i, e in enumerate(expected) for j, g in enumerate(got)
         if name_match(g.name, e.name) >= 0.6),
        reverse=True,
    )
    matched: dict[int, int] = {}
    for _, i, j in pairs:
        if i not in matched and j not in matched.values():
            matched[i] = j
    notes: list[str] = []
    ok = 0
    for i, exp in enumerate(expected):
        if i not in matched:
            notes.append(f"missing ingredient {exp.name!r}")
            continue
        best = got[matched[i]]
        if same_amount(best, exp):
            ok += 1
            if norm(best.name) != norm(exp.name):
                notes.append(f"(ok) name {exp.name!r} vs {best.name!r}")
        else:
            notes.append(
                f"{exp.name!r}: expected {exp.quantity:g} {exp.unit.value}, "
                f"got {best.name!r} {best.quantity:g} {best.unit.value}"
            )
    notes += [f"extra ingredient {g.name!r} {g.quantity:g} {g.unit.value}"
              for j, g in enumerate(got) if j not in matched.values()]
    return ok, notes


def score(name: str, expected: Recipe, got: Recipe) -> Score:
    notes: list[str] = []
    fields = ["people", "preparation_time", "total_time", "difficulty"]
    fields_ok = 0
    for f in fields:
        e, g = getattr(expected, f), getattr(got, f)
        if e == g:
            fields_ok += 1
        else:
            notes.append(f"{f}: expected {e}, got {g}")
    if similar(expected.title, got.title) < 0.8:
        notes.append(f"title: expected {expected.title!r}, got {got.title!r}")
    else:
        fields_ok += 1
    ing_ok, ing_notes = match_ingredients(expected.ingredients, got.ingredients)
    steps = (len(expected.steps), len(got.steps))
    if steps[0] != steps[1]:
        notes.append(f"steps: expected {steps[0]}, got {steps[1]}")
    return Score(
        name, fields_ok, len(fields) + 1, ing_ok,
        max(len(expected.ingredients), len(got.ingredients)), steps, notes + ing_notes,
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("fixtures", type=Path)
    parser.add_argument("--model", default=DEFAULT_MODEL)
    parser.add_argument("--images", type=Path, help="OCR these images instead of reading the .txt")
    parser.add_argument("--fresh", action="store_true")
    args = parser.parse_args()

    source = f"ocr-{args.images.name}" if args.images else "text"
    cache = Path(".eval") / args.model / source / args.fixtures.name
    cache.mkdir(parents=True, exist_ok=True)
    scores: list[Score] = []
    with RecipeExtractor.from_env(model=args.model) as extractor, RecipeOcr.from_env() as ocr:
        for txt in sorted(args.fixtures.glob("*.txt")):
            text = txt.read_text()
            if args.images:
                image = next((args.images / f"{txt.stem}{ext}" for ext in MIME_TYPES
                              if (args.images / f"{txt.stem}{ext}").exists()), None)
                if image is None:
                    continue
                ocr_cache = cache / f"{txt.stem}.ocr.md"
                if args.fresh or not ocr_cache.exists():
                    ocr_cache.write_text(ocr.read_file(image))
                ocr_text = ocr_cache.read_text()
                print(f"OCR {txt.stem}: {similar(ocr_text, text):.1%} similar to source text")
                text = ocr_text
            cached = cache / f"{txt.stem}.json"
            if args.fresh or not cached.exists():
                cached.write_text(extractor.extract(text).model_dump_json(indent=2))
            got = Recipe.model_validate_json(cached.read_text())
            expected = Recipe.model_validate_json(txt.with_suffix(".expected.json").read_text())
            scores.append(score(txt.stem, expected, got))

    for s in scores:
        print(f"{s.total:6.1%}  {s.name}  fields {s.fields_ok}/{s.fields_total}  "
              f"ingredients {s.ingredients_ok}/{s.ingredients_total}  steps {s.steps[1]}/{s.steps[0]}")
        for n in s.notes:
            print(f"          - {n}")
    print(f"mean {sum(s.total for s in scores) / len(scores):.1%}  ({args.model})")


if __name__ == "__main__":
    main()
