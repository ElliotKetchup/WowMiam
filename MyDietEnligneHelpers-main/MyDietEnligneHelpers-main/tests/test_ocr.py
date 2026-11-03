import base64
import json
from pathlib import Path

import pytest
import respx

from mdel.mistral import MISTRAL_API
from mdel.ocr import OcrError, RecipeOcr

OCR_URL = f"{MISTRAL_API}/ocr"


@respx.mock
def test_image_is_sent_as_data_url_and_pages_joined(tmp_path: Path) -> None:
    image = tmp_path / "recette.JPG"
    image.write_bytes(b"fake-jpeg")
    route = respx.post(OCR_URL).respond(200, json={"pages": [
        {"index": 0, "markdown": "# Quiche\n\n![img-0.jpeg](img-0.jpeg)\n- 3 oeufs"},
        {"index": 1, "markdown": "1. Cuire 40 min."},
    ]})

    with RecipeOcr("key") as ocr:
        text = ocr.read_file(image)

    assert text == "# Quiche\n\n- 3 oeufs\n\n1. Cuire 40 min."
    body = json.loads(route.calls.last.request.content)
    assert body["model"] == "mistral-ocr-latest"
    assert body["document"] == {
        "type": "image_url",
        "image_url": "data:image/jpeg;base64," + base64.b64encode(b"fake-jpeg").decode(),
    }


@respx.mock
def test_pdf_is_sent_as_document_url() -> None:
    route = respx.post(OCR_URL).respond(200, json={"pages": [{"markdown": "texte"}]})

    with RecipeOcr("key") as ocr:
        ocr.read_bytes(b"%PDF", "application/pdf")

    assert json.loads(route.calls.last.request.content)["document"]["type"] == "document_url"


def test_unsupported_file_type_raises_without_calling_api(tmp_path: Path) -> None:
    with RecipeOcr("key") as ocr, pytest.raises(OcrError, match="unsupported"):
        ocr.read_file(tmp_path / "photo.heic")


@respx.mock
def test_empty_result_raises() -> None:
    respx.post(OCR_URL).respond(200, json={"pages": [{"markdown": "![img](img)"}]})

    with RecipeOcr("key") as ocr, pytest.raises(OcrError, match="no text"):
        ocr.read_bytes(b"x", "image/png")
