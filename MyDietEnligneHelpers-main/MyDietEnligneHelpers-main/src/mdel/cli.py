"""`mdel-recipe INPUT`: photo / PDF / text / recipe JSON → preview → create on the site.

The structured recipe is always shown and saved as JSON before anything is
created, so mistakes can be fixed by editing the JSON and passing it back.
"""

import argparse
from collections.abc import Callable
from pathlib import Path

from mdel.client import MdelClient
from mdel.extract import DEFAULT_MODEL, RecipeExtractor
from mdel.ocr import MIME_TYPES, RecipeOcr
from mdel.recipe import Recipe, Unit, create_recipe

TEXT_SUFFIXES = {".txt", ".md"}
UNIT_LABELS = {Unit.TEASPOON: "c. à café", Unit.TABLESPOON: "c. à soupe", Unit.NONE: ""}


def load_recipe(path: Path, model: str) -> Recipe:
    suffix = path.suffix.lower()
    if suffix == ".json":
        return Recipe.model_validate_json(path.read_text(encoding="utf8"))
    if suffix in TEXT_SUFFIXES:
        text = path.read_text(encoding="utf8")
    elif suffix in MIME_TYPES:
        with RecipeOcr.from_env() as ocr:
            text = ocr.read_file(path)
    else:
        raise SystemExit(f"type de fichier non géré : {path.suffix} "
                         f"(texte {', '.join(TEXT_SUFFIXES)}, image/PDF {', '.join(MIME_TYPES)}, .json)")
    with RecipeExtractor.from_env(model=model) as extractor:
        return extractor.extract(text)


def format_recipe(recipe: Recipe) -> str:
    lines = [
        recipe.title,
        f"{recipe.people} pers. · préparation {recipe.preparation_time} min · "
        f"total {recipe.total_time} min · {recipe.difficulty.value}",
    ]
    if recipe.description:
        lines += ["", recipe.description]
    lines += ["", "Ingrédients :"]
    for ing in recipe.ingredients:
        parts = [f"{ing.quantity:g}", UNIT_LABELS.get(ing.unit, ing.unit.value), ing.name]
        lines.append("  - " + " ".join(p for p in parts if p))
    lines += ["", "Étapes :"]
    lines += [f"  {i}. {step}" for i, step in enumerate(recipe.steps, start=1)]
    return "\n".join(lines)


def default_save_path(source: Path) -> Path:
    return source if source.suffix.lower() == ".json" else source.with_suffix(".recipe.json")


def main(argv: list[str] | None = None, ask: Callable[[str], str] = input) -> None:
    parser = argparse.ArgumentParser(prog="mdel-recipe", description=__doc__.splitlines()[0])
    parser.add_argument("input", type=Path, help="photo, PDF, .txt/.md, or a saved .recipe.json")
    parser.add_argument("--save", type=Path, help="where to write the recipe JSON")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="Mistral model for structuring")
    parser.add_argument("--dry-run", action="store_true", help="preview only, never create")
    parser.add_argument("--yes", action="store_true", help="create without asking")
    args = parser.parse_args(argv)

    recipe = load_recipe(args.input, args.model)
    save = args.save or default_save_path(args.input)
    if save != args.input:
        save.write_text(recipe.model_dump_json(indent=2), encoding="utf8")
    print(format_recipe(recipe))
    print(f"\nRecette enregistrée dans {save} — modifiez-la puis relancez `mdel-recipe {save}` si besoin.")

    if args.dry_run:
        return
    if not args.yes:
        answer = ask("\nCréer cette recette (privée) sur madietenligne.fr ? [o/N] ")
        if answer.strip().lower() not in {"o", "oui", "y", "yes"}:
            print("Rien n'a été créé.")
            return
    with MdelClient.from_env() as client:
        recipe_id = create_recipe(client, recipe)
    print(f"Recette créée (id {recipe_id}) : https://www.madietenligne.fr/mes-recettes")


if __name__ == "__main__":
    main()
