"""What the LLM fills, and the Wow Miam recipe it becomes.

`ExtractedRecipe` follows MyDietEnligneHelpers' `mdel.extract.ExtractedRecipe` (only stated facts,
`None` when the text doesn't say) plus the app's own classification (`kind`, `diets`, `tools`),
which the model may infer and the app shows as guesses.
"""

import re
from enum import StrEnum
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
Step = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
Minutes = int | None

Kind = Literal["Entrée", "Plat", "Dessert"]
Diet = Literal["Végé", "Vegan", "Sans gluten", "Sans lactose"]
Tool = Literal["Four", "Plaque", "Poêle", "Casserole", "Saladier"]

DEFAULT_PEOPLE = 2


class Unit(StrEnum):
    G = "g"
    KG = "kg"
    ML = "ml"
    CL = "cl"
    L = "l"
    TEASPOON = "cc"
    TABLESPOON = "cs"
    NONE = "empty"


# The app writes these the French way ("1 c. à s. huile").
APP_UNIT: dict[Unit, str] = {
    Unit.G: "g",
    Unit.KG: "kg",
    Unit.ML: "ml",
    Unit.CL: "cl",
    Unit.L: "l",
    Unit.TEASPOON: "c. à c.",
    Unit.TABLESPOON: "c. à s.",
    Unit.NONE: "",
}


class Ingredient(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    name: Text
    quantity: float = Field(gt=0)
    unit: Unit = Unit.NONE
    # False for "sel, poivre": the app then shows the name alone, not "1 sel".
    stated: bool = True
    # The quantity and unit exactly as written ("2 1/4 cups"): imperial measures are converted by code.
    written: str | None = None


class ExtractedRecipe(BaseModel):
    """What the LLM fills: only stated facts, `None` for anything not in the text."""

    model_config = ConfigDict(extra="forbid")

    title: Text
    description: str
    people_quote: str | None
    people: int | None = Field(ge=1)
    preparation_time: Minutes = Field(ge=0)
    cooking_time: Minutes = Field(ge=0)
    resting_time: Minutes = Field(ge=0)
    total_time: Minutes = Field(ge=0)
    estimated_total_time: Minutes = Field(ge=1)
    ingredients: list[Ingredient] = Field(min_length=1)
    steps: list[Step] = Field(min_length=1)
    kind: Kind
    diets: list[Diet]
    tools: list[Tool]

    @model_validator(mode="after")
    def _needs_a_time(self) -> Self:
        stated = (self.preparation_time, self.cooking_time, self.resting_time, self.total_time)
        if not any(stated) and not self.estimated_total_time:
            raise ValueError("no time stated: estimated_total_time is required")
        return self


class Guessed(BaseModel):
    """Which fields the app should flag as "deviné" (inferred, not read on the page)."""

    type: bool
    diets: bool
    tools: bool
    time: bool
    serves: bool


class AppRecipe(BaseModel):
    """The editor's draft, in the app's own shapes (ingredients and steps as tuples)."""

    title: str
    note: str
    type: Kind
    diets: list[Diet]
    tools: list[Tool]
    time: int
    serves: int
    ingredients: list[tuple[int | float | None, str, str]]
    steps: list[tuple[str, int]]
    guessed: Guessed


_TIMER = re.compile(r"(\d+)\s*min")


def _number(value: float) -> int | float:
    return int(value) if float(value).is_integer() else value


# The spoon is already the unit: "Cuillère à soupe de lait" with unit cs reads "1 c. à s. cuillère à soupe de lait".
_SPOON = re.compile(
    r"^((cuill?(è|e)res?|cuil\.?|c\.)\s*(à|a)\s*(soupe|caf(é|e)|s\.?|c\.?)|c\.?\s*(à|a)\.?\s*[sc]\.?|c(à|a)[sc])\s*(de\s+|d['’]\s*)?\b",
    re.IGNORECASE,
)

# Imperial measures, converted the way prompt.md says, but by code: the model mixes up cups and spoons.
_IMPERIAL: list[tuple[re.Pattern[str], float, Unit]] = [
    (re.compile(r"\bfl\.?\s*oz\b", re.I), 30, Unit.ML),
    (re.compile(r"\bcups?\b", re.I), 240, Unit.ML),
    (re.compile(r"\b(oz|ounces?)\b", re.I), 28, Unit.G),
    (re.compile(r"\b(lbs?|pounds?)\b", re.I), 450, Unit.G),
]
# "2 1/4", "3/4", "2.5", "1½": a fraction is tried first, or "3/4" would read as 3.
_FRACTION = re.compile(r"^\s*(?:(\d+)\s+)?(\d+)\s*/\s*(\d+)")
_DECIMAL = re.compile(r"^\s*(\d+(?:[.,]\d+)?)?\s*([½¼¾⅓⅔])?")
_VULGAR = {"½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3}


def _amount(written: str) -> float:
    if fraction := _FRACTION.match(written):
        whole, num, den = fraction.groups()
        return (int(whole) if whole else 0) + (int(num) / int(den) if int(den) else 0)
    whole, vulgar = _DECIMAL.match(written).groups()  # type: ignore[union-attr]
    return (float(whole.replace(",", ".")) if whole else 0.0) + (_VULGAR[vulgar] if vulgar else 0.0)


def _imperial(written: str | None) -> tuple[float, Unit] | None:
    """"2 1/4 cups" → (540, ml); None when it isn't an imperial measure with a readable amount."""
    if not written:
        return None
    for pattern, factor, unit in _IMPERIAL:
        if not pattern.search(written):
            continue
        amount = _amount(written)
        return (round(amount * factor), unit) if amount else None
    return None


def _measure(i: Ingredient) -> tuple[float, Unit]:
    return _imperial(i.written) or (i.quantity, i.unit)


def ingredient_label(name: str, unit: Unit) -> str:
    """The app lists ingredients in lower case ("200 g farine"), acronyms aside, without a repeated spoon."""
    if unit in (Unit.TEASPOON, Unit.TABLESPOON):
        name = _SPOON.sub("", name).strip() or name
    if len(name) > 1 and name[1].isupper():
        return name
    return name[:1].lower() + name[1:]


def _ingredient(i: Ingredient) -> tuple[int | float | None, str, str]:
    quantity, unit = _measure(i)
    return (_number(quantity) if i.stated else None, APP_UNIT[unit], ingredient_label(i.name, unit))


def _quoted(quote: str | None, source: str) -> bool:
    def norm(s: str) -> str:
        return " ".join(s.lower().split())

    return bool(quote) and norm(quote or "") in norm(source)


def to_app(extracted: ExtractedRecipe, source: str) -> AppRecipe:
    """Apply the defaults (see prompt.md) and map onto the app's recipe fields."""
    parts = (extracted.preparation_time, extracted.cooking_time, extracted.resting_time)
    stated_total = extracted.total_time or sum(t or 0 for t in parts)
    total = stated_total or extracted.estimated_total_time or 20
    people = extracted.people if extracted.people and _quoted(extracted.people_quote, source) else None
    return AppRecipe(
        title=extracted.title,
        note=extracted.description.strip(),
        type=extracted.kind,
        diets=list(dict.fromkeys(extracted.diets)),
        tools=list(dict.fromkeys(extracted.tools)),
        time=max(1, total),
        serves=people or DEFAULT_PEOPLE,
        ingredients=[_ingredient(i) for i in extracted.ingredients],
        steps=[(step, int(m.group(1)) if (m := _TIMER.search(step)) else 0) for step in extracted.steps],
        guessed=Guessed(type=True, diets=True, tools=True, time=not stated_total, serves=people is None),
    )
