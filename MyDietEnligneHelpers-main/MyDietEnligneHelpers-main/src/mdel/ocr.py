"""Recipe photo / PDF → text, using Mistral's OCR API."""

import base64
import re
from pathlib import Path
from typing import Self

from mdel.mistral import MistralApi, MistralError, load_api_key

DEFAULT_OCR_MODEL = "mistral-ocr-latest"
MIME_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".pdf": "application/pdf",
}
_IMAGE_REF = re.compile(r"!\[[^\]]*\]\([^)]*\)\n?")


class OcrError(MistralError):
    """The OCR call returned no usable text."""


class RecipeOcr(MistralApi):
    def __init__(self, api_key: str, model: str = DEFAULT_OCR_MODEL, timeout: float = 120.0) -> None:
        super().__init__(api_key, timeout)
        self._model = model

    @classmethod
    def from_env(cls, env_file: Path | str = ".env", model: str = DEFAULT_OCR_MODEL) -> Self:
        return cls(load_api_key(env_file), model)

    def read_file(self, path: Path) -> str:
        mime = MIME_TYPES.get(path.suffix.lower())
        if mime is None:
            raise OcrError(f"unsupported file type {path.suffix!r} (use {', '.join(MIME_TYPES)})")
        return self.read_bytes(path.read_bytes(), mime)

    def read_bytes(self, data: bytes, mime: str) -> str:
        """Text of every page, as markdown, with embedded-image references removed."""
        url = f"data:{mime};base64,{base64.b64encode(data).decode()}"
        document = (
            {"type": "document_url", "document_url": url}
            if mime == "application/pdf"
            else {"type": "image_url", "image_url": url}
        )
        response = self.post("/ocr", {"model": self._model, "document": document})
        try:
            pages = [str(page["markdown"]) for page in response["pages"]]
        except (KeyError, TypeError) as exc:
            raise OcrError(f"unexpected OCR response: {str(response)[:300]}") from exc
        text = "\n\n".join(_IMAGE_REF.sub("", page).strip() for page in pages).strip()
        if not text:
            raise OcrError("no text found in the document")
        return text
