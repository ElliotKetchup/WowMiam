"""Reader logic with Mistral mocked: mapping onto the app's recipe, retries, OCR, request checks."""

import json
from typing import Any

import httpx
import pytest
import respx

from reader.mistral import MISTRAL_API, Mistral, NoRecipeError

CHAT = f"{MISTRAL_API}/chat/completions"
OCR = f"{MISTRAL_API}/ocr"
SOURCE = "Tarte aux pommes\nPour 8 parts\nPréparation : 30 minutes\n- 250 g de farine\n..."
TARTE: dict[str, Any] = {
    "title": "Tarte aux pommes",
    "description": "Le dessert du dimanche.",
    "people_quote": "Pour 8 parts",
    "people": 8,
    "preparation_time": 30,
    "cooking_time": 35,
    "resting_time": 10,
    "total_time": None,
    "estimated_total_time": None,
    "ingredients": [
        {"name": "Farine", "quantity": 250, "unit": "g"},
        {"name": "Pincée de sel", "quantity": 1, "unit": "empty"},
        {"name": "Cannelle", "quantity": 1, "unit": "cc"},
        {"name": "Huile", "quantity": 1.5, "unit": "cs"},
        {"name": "AOP Comté râpé", "quantity": 50, "unit": "g"},
        {"name": "Poivre", "quantity": 1, "unit": "empty", "stated": False},
    ],
    "steps": ["Mélangez la farine et le sel.", "Enfournez 35 min à 200 °C."],
    "kind": "Dessert",
    "diets": ["Végé", "Végé"],
    "tools": ["Four", "Saladier"],
}


def chat(content: object) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(content)}}]})


@respx.mock
def test_structure_maps_onto_the_app_recipe() -> None:
    route = respx.post(CHAT).mock(return_value=chat(TARTE))
    with Mistral("key") as mistral:
        recipe = mistral.structure(SOURCE)
    assert (recipe.title, recipe.note, recipe.type, recipe.time, recipe.serves) == ("Tarte aux pommes", "Le dessert du dimanche.", "Dessert", 75, 8)
    assert recipe.diets == ["Végé"] and recipe.tools == ["Four", "Saladier"]
    assert recipe.ingredients == [
        (250, "g", "farine"),
        (1, "", "pincée de sel"),
        (1, "c. à c.", "cannelle"),
        (1.5, "c. à s.", "huile"),
        (50, "g", "AOP Comté râpé"),
        (None, "", "poivre"),
    ]
    assert recipe.steps == [("Mélangez la farine et le sel.", 0), ("Enfournez 35 min à 200 °C.", 35)]
    assert recipe.guessed.model_dump() == {"type": True, "diets": True, "tools": True, "time": False, "serves": False}
    body = json.loads(route.calls.last.request.content)
    assert body["model"] == "mistral-large-2512" and body["temperature"] == 0
    assert body["response_format"]["json_schema"]["schema"]["title"] == "ExtractedRecipe"
    assert "Pincée de sel" in body["messages"][0]["content"] and "Classification for the app" in body["messages"][0]["content"]
    assert route.calls.last.request.headers["authorization"] == "Bearer key"


@respx.mock
def test_unquoted_servings_and_estimated_time_are_guesses() -> None:
    estimated = {**TARTE, "people_quote": "Pour 6", "people": 6, "preparation_time": None, "cooking_time": None,
                 "resting_time": None, "estimated_total_time": 40}
    respx.post(CHAT).mock(return_value=chat(estimated))
    with Mistral("key") as mistral:
        recipe = mistral.structure(SOURCE)
    assert (recipe.serves, recipe.time) == (2, 40)
    assert recipe.guessed.serves and recipe.guessed.time


@respx.mock
def test_a_reasoning_answer_keeps_the_text_and_drops_the_thinking() -> None:
    chunks = [
        {"type": "thinking", "thinking": [{"type": "text", "text": "Let me analyse the recipe…"}]},
        {"type": "text", "text": json.dumps(TARTE)},
    ]
    respx.post(CHAT).mock(return_value=httpx.Response(200, json={"choices": [{"message": {"content": chunks}}]}))
    with Mistral("key") as mistral:
        assert mistral.structure(SOURCE).title == "Tarte aux pommes"


@respx.mock
def test_invalid_json_is_retried_once_then_reported_as_no_recipe() -> None:
    route = respx.post(CHAT).mock(side_effect=[chat({**TARTE, "steps": []}), chat(TARTE)])
    with Mistral("key") as mistral:
        assert mistral.structure(SOURCE).title == "Tarte aux pommes"
    assert "invalide" in json.loads(route.calls.last.request.content)["messages"][-1]["content"]

    respx.post(CHAT).mock(side_effect=[chat({"title": "x"}), chat({"title": "x"})])
    with Mistral("key") as mistral, pytest.raises(NoRecipeError):
        mistral.structure("pas une recette")


@respx.mock
def test_ocr_joins_pages_and_drops_image_references() -> None:
    route = respx.post(OCR).mock(side_effect=[
        httpx.Response(200, json={"pages": [{"markdown": "# Tarte\n![img-0.jpeg](img-0.jpeg)\n- 250 g farine"}]}),
        httpx.Response(200, json={"pages": [{"markdown": "1. Enfournez."}]}),
    ])
    with Mistral("key") as mistral:
        assert mistral.read_pages(["AAAA", "data:image/jpeg;base64,BBBB"]) == "# Tarte\n- 250 g farine\n\n1. Enfournez."
    first = json.loads(route.calls[0].request.content)
    assert first["model"] == "mistral-ocr-latest"
    assert first["document"] == {"type": "image_url", "image_url": "data:image/jpeg;base64,AAAA"}


@respx.mock
def test_a_photo_without_text_is_no_recipe() -> None:
    respx.post(OCR).mock(return_value=httpx.Response(200, json={"pages": [{"markdown": "![img](img)"}]}))
    with Mistral("key") as mistral, pytest.raises(NoRecipeError):
        mistral.read_pages(["AAAA"])


def test_quantities_keep_integers() -> None:
    from reader.schema import ExtractedRecipe, to_app

    recipe = to_app(ExtractedRecipe.model_validate(TARTE), SOURCE)
    assert type(recipe.ingredients[0][0]) is int and recipe.ingredients[3][0] == 1.5


def test_a_spoon_written_in_the_name_is_not_repeated() -> None:
    from reader.schema import ExtractedRecipe, to_app

    milk = {**TARTE, "ingredients": [{"name": "Cuillère à soupe de lait", "quantity": 1, "unit": "cs"},
                                     {"name": "c. à café de cannelle", "quantity": 1, "unit": "cc"},
                                     {"name": "Café moulu", "quantity": 2, "unit": "cs"}]}
    assert [label for _, _, label in to_app(ExtractedRecipe.model_validate(milk), SOURCE).ingredients] == [
        "lait", "cannelle", "café moulu"]


def test_imperial_measures_are_converted_from_what_is_written() -> None:
    from reader.schema import ExtractedRecipe, to_app

    bread = {**TARTE, "ingredients": [
        {"name": "Farine", "quantity": 2.25, "unit": "cs", "written": "2 1/4 cups"},
        {"name": "Sucre", "quantity": 1, "unit": "ml", "written": "1 cup"},
        {"name": "Beurre", "quantity": 4, "unit": "g", "written": "4 oz"},
        {"name": "Lait", "quantity": 1, "unit": "ml", "written": "½ cup"},
        {"name": "Sel", "quantity": 1, "unit": "cc", "written": "1 teaspoon"},
        {"name": "Lait", "quantity": 1, "unit": "cs", "written": "1 cas"},
        {"name": "Sucre roux", "quantity": 3, "unit": "ml", "written": "3/4 cup"},
        {"name": "Crème", "quantity": 1.5, "unit": "ml", "written": "1.5 cups"},
    ]}
    assert [(q, u) for q, u, _ in to_app(ExtractedRecipe.model_validate(bread), SOURCE).ingredients] == [
        (540, "ml"), (240, "ml"), (112, "g"), (120, "ml"), (1, "c. à c."), (1, "c. à s."), (180, "ml"), (360, "ml")]
