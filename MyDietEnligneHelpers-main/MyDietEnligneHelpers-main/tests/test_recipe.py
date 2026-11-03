import json
import time
from collections.abc import Iterator
from pathlib import Path

import pytest
import respx
from pydantic import ValidationError

from mdel import MdelClient
from mdel.client import BASE_URL
from mdel.recipe import (
    Difficulty,
    Ingredient,
    Recipe,
    RecipeCreationError,
    Unit,
    create_recipe,
    to_payload,
)

RECIPE = Recipe(
    title="zz test mdel (à supprimer)",
    description="test auto",
    preparation_time=10,
    total_time=20,
    people=2,
    difficulty=Difficulty.MEDIUM,
    ingredients=[
        Ingredient(name="Carotte", quantity=150.5, unit=Unit.G),
        Ingredient(name="Huile d'olive", quantity=1, unit=Unit.TABLESPOON),
    ],
    steps=["Éplucher les carottes.", "Cuire 10 min."],
)

# Exact body the site accepted (id 7001) in the 2026-10-17 round trip.
ACCEPTED_PAYLOAD = {
    "id": None, "title": "zz test mdel (à supprimer)", "description": "test auto",
    "picture": None, "total_time": 20, "preparation_time": 10, "difficulty": "MEDIUM",
    "people": 2, "public": 0, "image_host": None,
    "ciqual": {
        "kcal": 0, "proteines": 0, "glucides": 0, "lipides": 0, "fibres": 0, "calcium": 0,
        "fer": 0, "magnesium": 0, "phosphore": 0, "potassium": 0, "sodium": 0,
        "vitamine_c": 0, "ag_satures": 0, "sucres": 0, "foods": [],
    },
    "ingredients": [
        {"ing_id": 1, "ing_title": "Carotte", "ing_unit": "g", "ing_quantity": 150.5},
        {"ing_id": 2, "ing_title": "Huile d'olive", "ing_unit": "cs", "ing_quantity": 1},
    ],
    "instructions": [
        {"int_id": 1, "int_order": 1, "int_description": "Éplucher les carottes.", "int_picture": None},
        {"int_id": 2, "int_order": 2, "int_description": "Cuire 10 min.", "int_picture": None},
    ],
}


def test_payload_matches_body_the_site_accepted() -> None:
    assert to_payload(RECIPE) == ACCEPTED_PAYLOAD


def test_payload_is_always_private_and_without_ciqual_data() -> None:
    payload = to_payload(RECIPE)
    assert payload["public"] == 0
    ciqual = payload["ciqual"]
    assert isinstance(ciqual, dict)
    assert ciqual.pop("foods") == [] and set(ciqual.values()) == {0}


def test_model_has_no_public_or_nutrition_fields() -> None:
    assert not {"public", "ciqual"} & Recipe.model_fields.keys()
    with pytest.raises(ValidationError):
        Recipe.model_validate({**RECIPE.model_dump(), "public": 1})


def test_strings_are_stripped() -> None:
    recipe = RECIPE.model_copy(update={"title": "  Soupe  "})
    assert Recipe.model_validate(recipe.model_dump()).title == "Soupe"


@pytest.mark.parametrize(
    "change",
    [
        {"title": "   "},
        {"title": "x" * 256},
        {"preparation_time": 0, "total_time": 0},
        {"preparation_time": -1},
        {"people": 0},
        {"ingredients": []},
        {"steps": []},
        {"steps": ["ok", "  "]},
        {"ingredients": [{"name": "Sel", "quantity": 0}]},
        {"ingredients": [{"name": "", "quantity": 1}]},
        {"ingredients": [{"name": "Sel", "quantity": 1, "unit": "pincée"}]},
        {"difficulty": "IMPOSSIBLE"},
    ],
)
def test_invalid_recipes_are_rejected(change: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        Recipe.model_validate({**RECIPE.model_dump(), **change})


def test_unit_defaults_to_no_unit() -> None:
    assert Ingredient(name="Oeuf", quantity=2).unit is Unit.NONE


def test_json_schema_is_available_for_llm_output() -> None:
    schema = Recipe.model_json_schema()
    assert set(schema["required"]) == {"title", "ingredients", "steps"}


@pytest.fixture
def client(tmp_path: Path) -> Iterator[MdelClient]:
    session = tmp_path / "session.json"
    session.write_text(json.dumps([{
        "name": "mdel_session_cookie", "value": "v", "domain": "www.madietenligne.fr",
        "path": "/", "expires": int(time.time()) + 3600,
    }]))
    with MdelClient(None, session) as c:
        yield c


def test_create_recipe_returns_int_id(client: MdelClient) -> None:
    with respx.mock(base_url=BASE_URL) as mock:
        route = mock.post("/mes-recettes").respond(200, json={"id": "7001"})
        assert create_recipe(client, RECIPE) == 7001
    assert json.loads(route.calls.last.request.content) == ACCEPTED_PAYLOAD


def test_create_recipe_raises_on_rejection(client: MdelClient) -> None:
    with respx.mock(base_url=BASE_URL) as mock:
        mock.post("/mes-recettes").respond(403, json={"status": "ko"})
        with pytest.raises(RecipeCreationError, match="403"):
            create_recipe(client, RECIPE)
