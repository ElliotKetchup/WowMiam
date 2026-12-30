"""Saver's webhook: who gets in, and what lands in the book.

The library tests need the Firestore emulator (see docs/firebase-setup.md) and are skipped without it."""

import base64
import hashlib
import hmac
import os
import uuid
from typing import Any
from unittest.mock import MagicMock

import httpx
import pytest
import respx

from saver.message import Message, is_signed, recipe_id, recipe_of, to_cloud

SECRET = f"whsec_{base64.b64encode(b'k' * 32).decode()}"
NOW = 1_800_000_000
IMAGE = "https://web-dev.saverapp.net/api/webhooks/images/t0ken"

RECIPE: dict[str, Any] = {
    "title": "Pintade braisée",
    "description": " Festive. ",
    "kind": "Plat",
    "tools": ["Four"],
    "people": None,
    "preparationTime": 20,
    "cookingTime": 45,
    "restingTime": None,
    "totalTime": 65,
    "ingredients": [
        {"name": "Lardons fumés", "quantity": 200, "unit": "g", "written": "200 g"},
        {"name": "Farine", "quantity": 1.5, "unit": "cs", "written": "1 c à s 1/2"},
        {"name": "Sel", "quantity": None, "unit": "empty", "written": None},
    ],
    "steps": [{"text": "Enfourner.", "timerMinutes": 45}, {"text": "Servir.", "timerMinutes": None}],
    "guessed": {"kind": True, "tools": True, "totalTime": False},
}


def message(**save: Any) -> Message:
    fields = {
        "id": 7,
        "name": None,
        "suggestedName": "Une recette festive",
        "url": "https://example.com/pintade",
        "structured": {"kind": "recipe", "data": RECIPE},
        "imageUrl": None,
        "createdAt": "2026-12-30T10:00:00.123456Z",
    }
    return Message.model_validate({"id": "msg_1", "type": "save.created", "save": fields | save})


def headers(body: bytes, *, secret: str = SECRET, at: int = NOW) -> dict[str, str]:
    key = base64.b64decode(secret.removeprefix("whsec_"))
    signature = base64.b64encode(hmac.new(key, f"msg_1.{at}.".encode() + body, hashlib.sha256).digest()).decode()
    return {"webhook-id": "msg_1", "webhook-timestamp": str(at), "webhook-signature": f"v1,{signature}"}


def test_only_a_recent_message_signed_with_the_secret_gets_in() -> None:
    signed = headers(b"{}")
    assert is_signed(signed, b"{}", SECRET, NOW)
    assert is_signed(signed | {"webhook-signature": "v1,b2xk " + signed["webhook-signature"]}, b"{}", SECRET, NOW)
    assert not is_signed(signed, b"{ }", SECRET, NOW)
    assert not is_signed(signed, b"{}", SECRET, NOW + 301)
    assert not is_signed(headers(b"{}", secret=f"whsec_{base64.b64encode(b'x' * 32).decode()}"), b"{}", SECRET, NOW)
    assert not is_signed({}, b"{}", SECRET, NOW)
    # An empty or broken secret must not become a key anyone can sign with.
    assert not is_signed(headers(b"{}", secret="whsec_"), b"{}", "whsec_", NOW)
    assert not is_signed(signed, b"{}", "not base64!", NOW)


def test_a_recipe_becomes_the_document_the_app_reads() -> None:
    save = message().save
    recipe = recipe_of(save)
    assert recipe is not None
    assert to_cloud(save, recipe, 5) == {
        "id": "saver-7-1798624800",
        "name": "Pintade braisée",
        "type": "Plat",
        "diets": [],
        "tools": ["Four"],
        "time": 65,
        "serves": 2,
        "addedAt": 5,
        "updatedAt": 5,
        "note": "Festive.",
        "sourceUrl": "https://example.com/pintade",
        "ingredients": [
            {"q": 200, "unit": "g", "label": "lardons fumés"},
            {"q": 1.5, "unit": "c. à s.", "label": "farine"},
            {"q": None, "unit": "", "label": "sel"},
        ],
        "steps": [{"text": "Enfourner.", "min": 45}, {"text": "Servir.", "min": 0}],
    }
    named = message(name="Pintade de Noël").save
    assert to_cloud(named, recipe, 5)["name"] == "Pintade de Noël"


def test_other_saves_are_not_recipes() -> None:
    assert recipe_of(message(structured=None).save) is None
    assert recipe_of(message(structured={"kind": "climb", "data": {"grade": "6b"}}).save) is None


def test_two_savers_can_number_their_saves_alike() -> None:
    assert recipe_id(message().save) != recipe_id(message(createdAt="2026-12-31T10:00:00Z").save)


@respx.mock
def test_the_photo_goes_where_the_app_keeps_its_own() -> None:
    from saver.library import _photo

    respx.get(IMAGE).mock(return_value=httpx.Response(200, content=b"jpeg", headers={"content-type": "image/jpeg"}))
    bucket = MagicMock()
    bucket.name = "bucket"
    photo = _photo(bucket, "alice", "saver-7-1", IMAGE)
    bucket.blob.assert_called_once_with("users/alice/photos/saver-7-1/saver.jpg")
    token = bucket.blob.return_value.metadata["firebaseStorageDownloadTokens"]
    assert photo["photoUrl"].endswith(f"/b/bucket/o/users%2Falice%2Fphotos%2Fsaver-7-1%2Fsaver.jpg?alt=media&token={token}")


@respx.mock
def test_a_photo_that_cannot_be_had_is_left_out() -> None:
    from saver.library import _photo

    respx.get(IMAGE).mock(return_value=httpx.Response(404))
    bucket = MagicMock()
    # Only Saver's own hosts are ever called: the last two would fail the test if they were.
    for url in (None, IMAGE, "https://metadata.google.internal/x", "http://web.saverapp.net/x"):
        assert _photo(bucket, "alice", "r", url) == {}
    bucket.blob.assert_not_called()


@pytest.fixture
def alice() -> tuple[Any, str, Any]:
    if not os.environ.get("FIRESTORE_EMULATOR_HOST"):
        pytest.skip("needs the Firestore emulator")
    from google.auth.credentials import AnonymousCredentials
    from google.cloud.firestore import Client

    db = Client(project="wowmiam-test", credentials=AnonymousCredentials())  # type: ignore[no-untyped-call]
    uid = f"alice{uuid.uuid4().hex}"
    shelf = db.collection("users").document(uid).collection("books")
    shelf.document(f"shared-{uid}").set({"personal": False})
    shelf.document(f"mine-{uid}").set({"personal": True})
    return db, uid, db.collection("books").document(f"mine-{uid}")


def _receive(db: Any, uid: str, **save: Any) -> bool:
    from saver.library import add_recipe

    received = message(**save).save
    recipe = recipe_of(received)
    assert recipe is not None
    return add_recipe(db, MagicMock(), uid, received, recipe)


def _folder(book: Any) -> dict[str, Any]:
    return book.collection("folders").document("saver").get().to_dict()  # type: ignore[no-any-return]


def test_recipes_gather_in_one_folder_whatever_it_was_renamed(alice: tuple[Any, str, Any]) -> None:
    db, uid, book = alice
    assert _receive(db, uid)
    assert _folder(book)["name"] == "Vu en ligne"
    book.collection("folders").document("saver").update({"name": "Internet"})
    assert _receive(db, uid, id=8)
    folder = _folder(book)
    assert folder["name"] == "Internet"
    assert folder["ids"] == ["saver-7-1798624800", "saver-8-1798624800"]


def test_a_recipe_is_received_once_even_after_it_was_edited_or_deleted(alice: tuple[Any, str, Any]) -> None:
    db, uid, book = alice
    recipe = book.collection("recipes").document("saver-7-1798624800")
    assert _receive(db, uid)
    recipe.update({"name": "La mienne"})
    assert not _receive(db, uid)
    assert recipe.get().to_dict()["name"] == "La mienne"
    recipe.delete()
    assert not _receive(db, uid)
    assert not recipe.get().exists


def test_someone_who_never_opened_the_app_has_no_book(alice: tuple[Any, str, Any]) -> None:
    from saver.library import NoBookError

    with pytest.raises(NoBookError):
        _receive(alice[0], "nobody")
