"""Typed recipe model and its conversion to the site's recipe JSON.

See docs/recipe-api.md. Two rules are hard-coded, not options: recipes are
always private (`public: 0`) and never carry Ciqual nutrition data.
"""

from enum import StrEnum
from typing import Annotated, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from mdel.client import MdelClient
from mdel.errors import MdelError

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
Step = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]

_CIQUAL_TOTALS = (
    "kcal", "proteines", "glucides", "lipides", "fibres", "calcium", "fer", "magnesium",
    "phosphore", "potassium", "sodium", "vitamine_c", "ag_satures", "sucres",
)


class Difficulty(StrEnum):
    EASY = "EASY"
    MEDIUM = "MEDIUM"
    HARD = "HARD"


class Unit(StrEnum):
    G = "g"
    KG = "kg"
    ML = "ml"
    CL = "cl"
    L = "l"
    TEASPOON = "cc"  # cuillère à café
    TABLESPOON = "cs"  # cuillère à soupe
    NONE = "empty"  # sans unité: "2 oeufs"


class Ingredient(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    name: Text
    quantity: float = Field(gt=0)
    unit: Unit = Unit.NONE


class Recipe(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    title: Text
    description: str = ""
    preparation_time: int = Field(default=0, ge=0, description="minutes")
    total_time: int = Field(default=0, ge=0, description="minutes")
    people: int = Field(default=2, ge=1)
    difficulty: Difficulty = Difficulty.EASY
    ingredients: list[Ingredient] = Field(min_length=1)
    steps: list[Step] = Field(min_length=1)

    @model_validator(mode="after")
    def _needs_a_time(self) -> Self:
        if self.preparation_time <= 0 and self.total_time <= 0:
            raise ValueError("preparation_time or total_time must be > 0")
        return self


class RecipeCreationError(MdelError):
    """The site did not accept the recipe."""


def to_payload(recipe: Recipe) -> dict[str, object]:
    """Recipe JSON as the site's editor sends it on save."""
    return {
        "id": None,
        "title": recipe.title,
        "description": recipe.description,
        "picture": None,
        "total_time": recipe.total_time,
        "preparation_time": recipe.preparation_time,
        "difficulty": recipe.difficulty.value,
        "people": recipe.people,
        "public": 0,  # rule: always private
        "image_host": None,
        "ciqual": {**{k: 0 for k in _CIQUAL_TOTALS}, "foods": []},  # rule: no Ciqual data
        "ingredients": [
            {
                "ing_id": i,
                "ing_title": ing.name,
                "ing_unit": ing.unit.value,
                "ing_quantity": _number(ing.quantity),
            }
            for i, ing in enumerate(recipe.ingredients, start=1)
        ],
        "instructions": [
            {"int_id": i, "int_order": i, "int_description": step, "int_picture": None}
            for i, step in enumerate(recipe.steps, start=1)
        ],
    }


def create_recipe(client: MdelClient, recipe: Recipe) -> int:
    """Create `recipe` on the site and return its id."""
    response = client.post_json("/mes-recettes", to_payload(recipe))
    try:
        return int(response.json()["id"])
    except (ValueError, KeyError, TypeError) as exc:
        raise RecipeCreationError(
            f"create failed: {response.status_code} {response.text[:200]!r}"
        ) from exc


def delete_recipe(client: MdelClient, recipe_id: int) -> None:
    response = client.delete(f"/mes-recettes/{recipe_id}")
    if response.status_code != 200:
        raise MdelError(f"delete {recipe_id} failed: {response.status_code} {response.text[:200]!r}")


def _number(value: float) -> int | float:
    return int(value) if value.is_integer() else value
