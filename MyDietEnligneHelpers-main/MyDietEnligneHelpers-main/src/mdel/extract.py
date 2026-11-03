"""Free recipe text → `Recipe`, using Mistral's chat API with a JSON schema."""

from importlib.resources import files
from pathlib import Path
from typing import Any, Self

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from mdel.mistral import MistralApi, MistralError, load_api_key
from mdel.recipe import Difficulty, Ingredient, Recipe, Step, Text

# Small loses content and mixes up quantities on real cookbook pages.
DEFAULT_MODEL = "mistral-large-latest"
DEFAULT_PEOPLE = 2

Minutes = int | None


class ExtractedRecipe(BaseModel):
    """What the LLM fills: only stated facts, `None` for anything not in the text."""

    model_config = ConfigDict(extra="forbid")

    title: Text
    description: str
    people_quote: str | None
    people: int | None = Field(ge=1)
    difficulty_quote: str | None
    difficulty: Difficulty | None
    preparation_time: Minutes = Field(ge=0)
    cooking_time: Minutes = Field(ge=0)
    resting_time: Minutes = Field(ge=0)
    total_time: Minutes = Field(ge=0)
    estimated_total_time: Minutes = Field(ge=1)
    ingredients: list[Ingredient] = Field(min_length=1)
    steps: list[Step] = Field(min_length=1)

    @model_validator(mode="after")
    def _needs_a_time(self) -> Self:
        stated = (self.preparation_time, self.cooking_time, self.resting_time, self.total_time)
        if not any(stated) and not self.estimated_total_time:
            raise ValueError("no time stated: estimated_total_time is required")
        return self

    def to_recipe(self, source: str) -> Recipe:
        """Apply the defaults and compute the times (see recipe_extraction.md).

        Servings and difficulty are only kept if their quote is really in `source`.
        """
        parts = (self.preparation_time, self.cooking_time, self.resting_time)
        total = self.total_time or sum(t or 0 for t in parts) or self.estimated_total_time or 0
        return Recipe(
            title=self.title,
            description=self.description,
            preparation_time=self.preparation_time or 0,
            total_time=total,
            people=_if_quoted(self.people, self.people_quote, source) or DEFAULT_PEOPLE,
            difficulty=_if_quoted(self.difficulty, self.difficulty_quote, source) or Difficulty.EASY,
            ingredients=self.ingredients,
            steps=self.steps,
        )


def _if_quoted[T](value: T | None, quote: str | None, source: str) -> T | None:
    def norm(s: str) -> str:
        return " ".join(s.lower().split())

    return value if quote and norm(quote) in norm(source) else None


_RULES = files("mdel").joinpath("prompts/recipe_extraction.md").read_text(encoding="utf8")
SYSTEM_PROMPT = (
    "Tu convertis une recette en texte libre (copiée d'un site, tapée ou issue d'un OCR) "
    "en JSON structuré. Réponds uniquement avec le JSON demandé, en suivant strictement "
    "ces règles :\n\n" + _RULES
)


class ExtractionError(MistralError):
    """Mistral failed or kept returning JSON that is not a valid Recipe."""


class RecipeExtractor(MistralApi):
    def __init__(self, api_key: str, model: str = DEFAULT_MODEL, timeout: float = 60.0) -> None:
        super().__init__(api_key, timeout)
        self._model = model

    @classmethod
    def from_env(cls, env_file: Path | str = ".env", model: str = DEFAULT_MODEL) -> Self:
        return cls(load_api_key(env_file), model)

    def extract(self, text: str) -> Recipe:
        """Structure `text`; one retry with the validation error if the JSON is invalid."""
        messages: list[dict[str, str]] = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": text},
        ]
        answer = self._complete(messages)
        try:
            return _parse(answer, text)
        except ValidationError as exc:
            messages += [
                {"role": "assistant", "content": answer},
                {"role": "user", "content": f"Ce JSON est invalide :\n{exc}\nCorrige-le."},
            ]
        answer = self._complete(messages)
        try:
            return _parse(answer, text)
        except ValidationError as exc:
            raise ExtractionError(f"invalid recipe JSON after retry: {exc}") from exc

    def _complete(self, messages: list[dict[str, str]]) -> str:
        body: dict[str, Any] = {
            "model": self._model,
            "temperature": 0,
            "messages": messages,
            "response_format": {
                "type": "json_schema",
                "json_schema": {"name": "recipe", "schema": ExtractedRecipe.model_json_schema()},
            },
        }
        data = self.post("/chat/completions", body)
        try:
            content = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ExtractionError(f"unexpected Mistral response: {str(data)[:300]}") from exc
        if not isinstance(content, str):
            raise ExtractionError(f"unexpected Mistral content: {content!r:.300}")
        return content


def _parse(answer: str, source: str) -> Recipe:
    return ExtractedRecipe.model_validate_json(answer).to_recipe(source)
