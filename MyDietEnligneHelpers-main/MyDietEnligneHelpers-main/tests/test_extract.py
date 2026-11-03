import json

import httpx
import pytest
import respx

from mdel.extract import ExtractedRecipe, ExtractionError, RecipeExtractor
from mdel.mistral import MISTRAL_API, MistralError
from mdel.recipe import Difficulty, Unit

MISTRAL_URL = f"{MISTRAL_API}/chat/completions"
VALID: dict[str, object] = {
    "title": "Oeufs durs",
    "description": "",
    "people_quote": None,
    "people": None,
    "difficulty_quote": None,
    "difficulty": None,
    "preparation_time": None,
    "cooking_time": 10,
    "resting_time": None,
    "total_time": None,
    "estimated_total_time": None,
    "ingredients": [{"name": "Oeufs", "quantity": 2, "unit": "empty"}],
    "steps": ["Cuire 10 min dans l'eau bouillante."],
}
INVALID = {**VALID, "steps": []}


def chat(content: object) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(content)}}]})


@respx.mock
def test_extract_returns_validated_recipe() -> None:
    route = respx.post(MISTRAL_URL).mock(return_value=chat(VALID))

    with RecipeExtractor("key", model="mistral-small-latest") as extractor:
        recipe = extractor.extract("2 oeufs, 10 min")

    assert recipe.ingredients[0].unit is Unit.NONE
    assert (recipe.people, recipe.difficulty, recipe.preparation_time, recipe.total_time) == (
        2, Difficulty.EASY, 0, 10)
    request = route.calls.last.request
    assert request.headers["authorization"] == "Bearer key"
    body = json.loads(request.content)
    assert body["model"] == "mistral-small-latest" and body["temperature"] == 0
    assert body["response_format"]["json_schema"]["schema"]["title"] == "ExtractedRecipe"
    system, user = body["messages"]
    assert "Pincée de sel" in system["content"]  # conventions are in the prompt
    assert user == {"role": "user", "content": "2 oeufs, 10 min"}


@respx.mock
def test_invalid_json_is_retried_once_with_the_error() -> None:
    route = respx.post(MISTRAL_URL).mock(side_effect=[chat(INVALID), chat(VALID)])

    with RecipeExtractor("key") as extractor:
        assert extractor.extract("x").title == "Oeufs durs"

    retry_messages = json.loads(route.calls.last.request.content)["messages"]
    assert [m["role"] for m in retry_messages] == ["system", "user", "assistant", "user"]
    assert "steps" in retry_messages[-1]["content"]


@respx.mock
def test_still_invalid_after_retry_raises() -> None:
    route = respx.post(MISTRAL_URL).mock(return_value=chat(INVALID))

    with RecipeExtractor("key") as extractor, pytest.raises(ExtractionError, match="after retry"):
        extractor.extract("x")
    assert route.call_count == 2


@respx.mock
def test_api_error_raises() -> None:
    respx.post(MISTRAL_URL).respond(401, json={"message": "Unauthorized"})

    with RecipeExtractor("bad") as extractor, pytest.raises(MistralError, match="401"):
        extractor.extract("x")


@respx.mock
def test_malformed_response_raises() -> None:
    respx.post(MISTRAL_URL).respond(200, json={"choices": []})

    with RecipeExtractor("key") as extractor, pytest.raises(ExtractionError, match="unexpected"):
        extractor.extract("x")


def extracted(**times: int | None) -> ExtractedRecipe:
    base = {k: None for k in ("preparation_time", "cooking_time", "resting_time",
                              "total_time", "estimated_total_time")}
    return ExtractedRecipe.model_validate({**VALID, **base, **times})


@pytest.mark.parametrize(
    ("times", "prep", "total"),
    [
        ({"preparation_time": 20, "cooking_time": 40}, 20, 60),
        ({"preparation_time": 20, "resting_time": 180}, 20, 200),
        ({"preparation_time": 15, "cooking_time": 60, "total_time": 90}, 15, 90),
        ({"cooking_time": 25}, 0, 25),
        ({"estimated_total_time": 20}, 0, 20),
    ],
)
def test_times_are_computed_in_code(times: dict[str, int], prep: int, total: int) -> None:
    recipe = extracted(**times).to_recipe("")
    assert (recipe.preparation_time, recipe.total_time) == (prep, total)


def test_no_time_and_no_estimate_is_invalid() -> None:
    with pytest.raises(ValueError, match="estimated_total_time"):
        extracted()


QUOTED = {**VALID, "people_quote": "Pour 6  personnes", "people": 6,
          "difficulty_quote": "Difficulté : difficile", "difficulty": "HARD"}


def test_quoted_values_override_defaults() -> None:
    source = "Oeufs\npour 6 personnes\nDifficulté : difficile\n"
    recipe = ExtractedRecipe.model_validate(QUOTED).to_recipe(source)
    assert (recipe.people, recipe.difficulty) == (6, Difficulty.HARD)


def test_values_with_quotes_missing_from_source_fall_back_to_defaults() -> None:
    recipe = ExtractedRecipe.model_validate(QUOTED).to_recipe("2 oeufs, 10 min")
    assert (recipe.people, recipe.difficulty) == (2, Difficulty.EASY)


def test_values_without_quote_fall_back_to_defaults() -> None:
    data = {**QUOTED, "people_quote": None, "difficulty_quote": None}
    recipe = ExtractedRecipe.model_validate(data).to_recipe("pour 6 personnes, difficile")
    assert (recipe.people, recipe.difficulty) == (2, Difficulty.EASY)


def test_schema_forces_every_key_but_allows_null() -> None:
    schema = ExtractedRecipe.model_json_schema()
    assert set(schema["required"]) == set(VALID)
    assert {"type": "null"} in schema["properties"]["difficulty"]["anyOf"]
