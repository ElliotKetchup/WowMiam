"""Puts a recipe received from Saver in its owner's personal book. The app follows the book live."""

import time
import uuid
from typing import Any
from urllib.parse import quote, urlsplit

import httpx
from google.cloud.firestore import ArrayUnion, Client, Transaction, transactional
from google.cloud.firestore_v1.base_query import FieldFilter

from saver.message import Recipe, Save, recipe_id, to_cloud

FOLDER_ID = "saver"
FOLDER_NAME = "Vu en ligne"
FOLDER_COLOR = "teal"

# The secret is typed in by the person, so a signed message can still hold any address.
IMAGE_HOSTS = frozenset({"web.saverapp.net", "web-dev.saverapp.net"})
IMAGE_TIMEOUT_SECONDS = 2.0  # Saver waits 5 s for the whole answer
MAX_IMAGE_BYTES = 5_000_000


class NoBookError(Exception):
    """The person has never opened the app signed in."""


def connection_ref(db: Client, uid: str) -> Any:
    return db.collection("users").document(uid).collection("connections").document("saver")


def _personal_book(db: Client, uid: str) -> Any:
    shelf = db.collection("users").document(uid).collection("books")
    for entry in shelf.where(filter=FieldFilter("personal", "==", True)).limit(1).stream():
        return db.collection("books").document(entry.id)
    raise NoBookError


def _photo(bucket: Any, uid: str, rid: str, url: str | None) -> dict[str, str]:
    """Copies the image to where the app keeps photos. A recipe is better without one than not at all."""
    if url is None or urlsplit(url).scheme != "https" or urlsplit(url).hostname not in IMAGE_HOSTS:
        return {}
    try:
        response = httpx.get(url, timeout=IMAGE_TIMEOUT_SECONDS, follow_redirects=False)
        response.raise_for_status()
        if response.headers.get("content-type") != "image/jpeg" or len(response.content) > MAX_IMAGE_BYTES:
            return {}
        path, token = f"users/{uid}/photos/{rid}/saver.jpg", str(uuid.uuid4())
        blob = bucket.blob(path)
        # What `getDownloadURL` gives the app for its own uploads.
        blob.metadata = {"firebaseStorageDownloadTokens": token}
        blob.cache_control = "public, max-age=31536000"
        blob.upload_from_string(response.content, content_type="image/jpeg", timeout=IMAGE_TIMEOUT_SECONDS)
    except Exception as exc:  # noqa: BLE001 - Storage and httpx share no error class
        print(f"saver: no photo for {rid}: {type(exc).__name__}")
        return {}
    address = f"https://firebasestorage.googleapis.com/v0/b/{bucket.name}/o/{quote(path, safe='')}?alt=media&token={token}"
    return {"photoUrl": address, "photoKey": "saver"}


@transactional
def _write(transaction: Transaction, book: Any, received: Any, recipe: dict[str, Any]) -> bool:
    folder = book.collection("folders").document(FOLDER_ID)
    if received.get(transaction=transaction).exists:
        return False
    has_folder = folder.get(transaction=transaction).exists
    transaction.set(book.collection("recipes").document(recipe["id"]), recipe)
    if has_folder:
        # Its name and colour are the person's by now.
        transaction.update(folder, {"ids": ArrayUnion([recipe["id"]]), "updatedAt": recipe["updatedAt"]})
    else:
        transaction.set(
            folder,
            {"id": FOLDER_ID, "name": FOLDER_NAME, "color": FOLDER_COLOR, "ids": [recipe["id"]], "updatedAt": recipe["updatedAt"]},
        )
    transaction.set(received, {"at": recipe["addedAt"]})
    return True


def add_recipe(db: Client, bucket: Any, uid: str, save: Save, recipe: Recipe) -> bool:
    """False when it was received before. What was received is remembered apart from the recipe, so
    one that was edited, moved to another book or deleted is left alone."""
    rid = recipe_id(save)
    received = connection_ref(db, uid).collection("received").document(rid)
    if received.get().exists:
        return False
    book = _personal_book(db, uid)
    document = to_cloud(save, recipe, int(time.time() * 1000)) | _photo(bucket, uid, rid, save.image_url)
    return bool(_write(db.transaction(), book, received, document))
