from pathlib import Path
from typing import Any

import pytest

from mdel import cli
from mdel.client import MdelClient
from mdel.recipe import Difficulty, Ingredient, Recipe, Unit

RECIPE = Recipe(
    title="Oeufs durs",
    total_time=10,
    difficulty=Difficulty.EASY,
    ingredients=[
        Ingredient(name="Oeufs", quantity=2),
        Ingredient(name="Sel", quantity=0.5, unit=Unit.TEASPOON),
    ],
    steps=["Cuire 10 min."],
)


class FakeClient:
    def __enter__(self) -> "FakeClient":
        return self

    def __exit__(self, *args: object) -> None:
        pass


@pytest.fixture
def created(monkeypatch: pytest.MonkeyPatch) -> list[Recipe]:
    calls: list[Recipe] = []

    def fake_create(client: Any, recipe: Recipe) -> int:
        calls.append(recipe)
        return 42

    monkeypatch.setattr(cli, "create_recipe", fake_create)
    monkeypatch.setattr(MdelClient, "from_env", classmethod(lambda cls: FakeClient()))
    return calls


@pytest.fixture
def recipe_json(tmp_path: Path) -> Path:
    path = tmp_path / "oeufs.recipe.json"
    path.write_text(RECIPE.model_dump_json())
    return path


def test_format_recipe() -> None:
    assert cli.format_recipe(RECIPE) == "\n".join([
        "Oeufs durs",
        "2 pers. · préparation 0 min · total 10 min · EASY",
        "",
        "Ingrédients :",
        "  - 2 Oeufs",
        "  - 0.5 c. à café Sel",
        "",
        "Étapes :",
        "  1. Cuire 10 min.",
    ])


def test_declining_creates_nothing(recipe_json: Path, created: list[Recipe],
                                   capsys: pytest.CaptureFixture[str]) -> None:
    cli.main([str(recipe_json)], ask=lambda _: "n")
    assert created == []
    assert "Rien n'a été créé" in capsys.readouterr().out


def test_confirming_creates_the_previewed_recipe(recipe_json: Path, created: list[Recipe],
                                                 capsys: pytest.CaptureFixture[str]) -> None:
    cli.main([str(recipe_json)], ask=lambda _: "o")
    assert created == [RECIPE]
    assert "id 42" in capsys.readouterr().out


def test_dry_run_never_asks(recipe_json: Path, created: list[Recipe]) -> None:
    def no_ask(_: str) -> str:
        raise AssertionError("should not ask")

    cli.main([str(recipe_json), "--dry-run"], ask=no_ask)
    assert created == []


def test_text_input_is_extracted_and_saved(tmp_path: Path, created: list[Recipe],
                                           monkeypatch: pytest.MonkeyPatch) -> None:
    source = tmp_path / "oeufs.txt"
    source.write_text("2 oeufs, 10 min")
    monkeypatch.setattr(cli, "load_recipe", lambda path, model: RECIPE)

    cli.main([str(source), "--yes"])

    saved = tmp_path / "oeufs.recipe.json"
    assert Recipe.model_validate_json(saved.read_text()) == RECIPE
    assert created == [RECIPE]


def test_unsupported_input_exits(tmp_path: Path) -> None:
    with pytest.raises(SystemExit, match="non géré"):
        cli.load_recipe(tmp_path / "photo.heic", "m")
