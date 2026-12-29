"""Mistral calls: photo pages → text (OCR), then text → `AppRecipe` (chat with a JSON schema).

Same two steps as MyDietEnligneHelpers (`mdel.ocr`, `mdel.extract`): OCR with
`mistral-ocr-latest`, structuring with `mistral-large-2512` (pinned) at temperature 0, one retry that
shows the model its validation error.
"""

import re
from importlib.resources import files
from types import TracebackType
from typing import Any, Self

import httpx
from pydantic import ValidationError

from reader.schema import AppRecipe, ExtractedRecipe, to_app

MISTRAL_API = "https://api.mistral.ai/v1"
OCR_MODEL = "mistral-ocr-latest"
# Small loses content and mixes up quantities on real cookbook pages.
# Pinned: "-latest" aliases move without notice (mistral-large-latest became the reasoning model
# mistral-large-4 in late 2026). Re-run tests/live_check.py on real photos before changing it.
CHAT_MODEL = "mistral-large-2512"
_IMAGE_REF = re.compile(r"!\[[^\]]*\]\([^)]*\)\n?")

_RULES = files("reader").joinpath("prompt.md").read_text(encoding="utf8")
SYSTEM_PROMPT = (
    "Tu convertis une recette en texte libre (le plus souvent issue d'un OCR de photo) "
    "en JSON structuré. Réponds uniquement avec le JSON demandé, en suivant strictement "
    "ces règles :\n\n" + _RULES
)


def _text_of(content: object) -> str:
    """The answer's text: a plain string, or (reasoning models) the "text" chunks without the "thinking" ones."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        texts = [c["text"] for c in content if isinstance(c, dict) and c.get("type") == "text" and isinstance(c.get("text"), str)]
        if texts:
            return "".join(texts)
    raise ReaderError(f"unexpected Mistral content: {content!r:.300}")


class ReaderError(Exception):
    """Mistral failed, or what came back is not a recipe."""


class NoRecipeError(ReaderError):
    """The photo has no readable text, or the text holds no recipe."""


class Mistral:
    def __init__(self, api_key: str, timeout: float = 90.0) -> None:
        self._http = httpx.Client(base_url=MISTRAL_API, headers={"Authorization": f"Bearer {api_key}"}, timeout=timeout)

    def read_pages(self, pages: list[str]) -> str:
        """Markdown text of every page (JPEG data URLs or bare base64), in order."""
        texts: list[str] = []
        for page in pages:
            url = page if page.startswith("data:") else f"data:image/jpeg;base64,{page}"
            response = self._post("/ocr", {"model": OCR_MODEL, "document": {"type": "image_url", "image_url": url}})
            try:
                texts += [_IMAGE_REF.sub("", str(p["markdown"])).strip() for p in response["pages"]]
            except (KeyError, TypeError) as exc:
                raise ReaderError(f"unexpected OCR response: {str(response)[:300]}") from exc
        text = "\n\n".join(t for t in texts if t).strip()
        if not text:
            raise NoRecipeError("no text found on the photo")
        return text

    def structure(self, text: str) -> AppRecipe:
        """The recipe in `text`; one retry with the validation error if the JSON is invalid."""
        messages: list[dict[str, str]] = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": text},
        ]
        answer = self._complete(messages)
        try:
            return to_app(ExtractedRecipe.model_validate_json(answer), text)
        except ValidationError as exc:
            messages += [
                {"role": "assistant", "content": answer},
                {"role": "user", "content": f"Ce JSON est invalide :\n{exc}\nCorrige-le."},
            ]
        answer = self._complete(messages)
        try:
            return to_app(ExtractedRecipe.model_validate_json(answer), text)
        except ValidationError as exc:
            raise NoRecipeError(f"no recipe in the text: {exc}") from exc

    def _complete(self, messages: list[dict[str, str]]) -> str:
        body: dict[str, Any] = {
            "model": CHAT_MODEL,
            "temperature": 0,
            "messages": messages,
            "response_format": {
                "type": "json_schema",
                "json_schema": {"name": "recipe", "schema": ExtractedRecipe.model_json_schema()},
            },
        }
        data = self._post("/chat/completions", body)
        try:
            content = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ReaderError(f"unexpected Mistral response: {str(data)[:300]}") from exc
        return _text_of(content)

    def _post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        try:
            response = self._http.post(path, json=body)
        except httpx.HTTPError as exc:
            raise ReaderError(f"Mistral request failed: {exc}") from exc
        if response.status_code != 200:
            raise ReaderError(f"Mistral {response.status_code}: {response.text[:300]}")
        data = response.json()
        if not isinstance(data, dict):
            raise ReaderError(f"unexpected Mistral response: {response.text[:300]}")
        return data

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> Self:
        return self

    def __exit__(self, exc_type: type[BaseException] | None, exc: BaseException | None, tb: TracebackType | None) -> None:
        self.close()
