"""The function's request handling (auth and quotas need Firebase, so only `handle` is tested here)."""

from unittest.mock import MagicMock

import pytest

pytest.importorskip("firebase_functions")


@pytest.fixture
def main(monkeypatch: pytest.MonkeyPatch):  # type: ignore[no-untyped-def]
    monkeypatch.setattr("firebase_admin.initialize_app", lambda *a, **k: None)
    import main as module

    return module


def test_requests_are_checked_before_calling_mistral(main) -> None:  # type: ignore[no-untyped-def]
    mistral = MagicMock()
    assert main.handle(None, mistral)[0] == 400
    assert main.handle({"step": "bake"}, mistral)[0] == 400
    assert main.handle({"step": "ocr", "pages": []}, mistral)[0] == 400
    assert main.handle({"step": "ocr", "pages": ["a"] * 5}, mistral)[0] == 413
    assert main.handle({"step": "structure", "text": "  "}, mistral)[0] == 400
    mistral.read_pages.assert_not_called()
    mistral.structure.assert_not_called()


def test_no_recipe_and_mistral_failures_have_their_own_status(main) -> None:  # type: ignore[no-untyped-def]
    from reader.mistral import NoRecipeError, ReaderError

    mistral = MagicMock()
    mistral.read_pages.side_effect = NoRecipeError("no text")
    assert main.handle({"step": "ocr", "pages": ["a"]}, mistral)[0] == 422
    mistral.read_pages.side_effect = ReaderError("Mistral 500")
    assert main.handle({"step": "ocr", "pages": ["a"]}, mistral)[0] == 502
    mistral.read_pages.side_effect = None
    mistral.read_pages.return_value = "texte"
    assert main.handle({"step": "ocr", "pages": ["a"]}, mistral) == (200, {"text": "texte"})
