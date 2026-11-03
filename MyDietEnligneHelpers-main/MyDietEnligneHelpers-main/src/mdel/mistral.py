"""Minimal Mistral API client shared by the extraction and OCR layers."""

import os
from pathlib import Path
from types import TracebackType
from typing import Any, Self

import httpx
from dotenv import dotenv_values

from mdel.errors import MdelError

MISTRAL_API = "https://api.mistral.ai/v1"


class MistralError(MdelError):
    """The Mistral API call failed or returned something unexpected."""


def load_api_key(env_file: Path | str = ".env") -> str:
    key = os.environ.get("MISTRAL_API_KEY") or dotenv_values(env_file).get("MISTRAL_API_KEY")
    if not key:
        raise MdelError("MISTRAL_API_KEY must be set")
    return key


class MistralApi:
    def __init__(self, api_key: str, timeout: float = 60.0) -> None:
        self._http = httpx.Client(
            base_url=MISTRAL_API,
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=timeout,
        )

    def post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        try:
            response = self._http.post(path, json=body)
        except httpx.HTTPError as exc:
            raise MistralError(f"Mistral request failed: {exc}") from exc
        if response.status_code != 200:
            raise MistralError(f"Mistral {response.status_code}: {response.text[:300]}")
        try:
            data = response.json()
        except ValueError as exc:
            raise MistralError(f"unexpected Mistral response: {response.text[:300]}") from exc
        if not isinstance(data, dict):
            raise MistralError(f"unexpected Mistral response: {response.text[:300]}")
        return data

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc: BaseException | None,
        tb: TracebackType | None,
    ) -> None:
        self.close()
