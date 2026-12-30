"""What Saver sends for a save (its `webhooks/message.py`), checked and turned into a Wow Miam recipe."""

import base64
import binascii
import hashlib
import hmac
from collections.abc import Mapping
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel

from reader.schema import APP_UNIT, DEFAULT_PEOPLE, Unit, ingredient_label

MAX_AGE_SECONDS = 300
SECRET_PREFIX = "whsec_"


class _Message(BaseModel):
    """Saver may add fields, so unknown ones are ignored."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class Ingredient(_Message):
    name: str
    quantity: int | float | None
    unit: Unit


class Step(_Message):
    text: str
    timer_minutes: int | None


class Recipe(_Message):
    title: str
    description: str
    kind: Literal["Entrée", "Plat", "Dessert"]
    tools: list[str]
    people: int | None
    total_time: int
    ingredients: list[Ingredient]
    steps: list[Step]


class Structured(_Message):
    kind: str
    # Only read when `kind` is "recipe": other kinds have fields of their own.
    data: dict[str, Any]


class Save(_Message):
    id: int
    name: str | None
    url: str
    structured: Structured | None
    image_url: str | None = None
    created_at: datetime


class Message(_Message):
    type: str
    save: Save


def recipe_id(save: Save) -> str:
    """The same for every message about a save. Its date is there because the dev and live Savers
    number their saves separately."""
    return f"saver-{save.id}-{int(save.created_at.timestamp())}"


def recipe_of(save: Save) -> Recipe | None:
    if save.structured is None or save.structured.kind != "recipe":
        return None
    return Recipe.model_validate(save.structured.data)


def to_cloud(save: Save, recipe: Recipe, now_ms: int) -> dict[str, Any]:
    """The document the app reads (`CloudRecipe` in app/src/lib/cloud.ts)."""
    return {
        "id": recipe_id(save),
        # A name given in Saver wins over the page's title.
        "name": save.name or recipe.title,
        "type": recipe.kind,
        "diets": [],
        "tools": recipe.tools,
        "time": max(1, recipe.total_time),
        "serves": recipe.people or DEFAULT_PEOPLE,
        "addedAt": now_ms,
        "updatedAt": now_ms,
        "note": recipe.description.strip(),
        "sourceUrl": save.url,
        "ingredients": [
            {"q": i.quantity, "unit": APP_UNIT[i.unit], "label": ingredient_label(i.name, i.unit)} for i in recipe.ingredients
        ],
        "steps": [{"text": s.text, "min": s.timer_minutes or 0} for s in recipe.steps],
    }


def is_signed(headers: Mapping[str, str], body: bytes, secret: str, now: float) -> bool:
    """Checks a Standard Webhooks signature (standardwebhooks.com), refusing an old message replayed.
    Header names are expected in lower case."""
    message_id, timestamp = headers.get("webhook-id", ""), headers.get("webhook-timestamp", "")
    try:
        key = base64.b64decode(secret.removeprefix(SECRET_PREFIX), validate=True)
        age = abs(now - int(timestamp))
    except (binascii.Error, ValueError):
        return False
    if not key or age > MAX_AGE_SECONDS:
        return False
    signed = f"{message_id}.{timestamp}.".encode() + body
    expected = b"v1," + base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest())
    return any(hmac.compare_digest(expected, given.encode()) for given in headers.get("webhook-signature", "").split())
