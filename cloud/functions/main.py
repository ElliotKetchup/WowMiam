"""Cloud Function `recipe`: reads a photo of a recipe for the app, keeping the Mistral key server-side.

Two steps, so the app's animation can follow the real progress:
  POST {"step": "ocr", "pages": [<JPEG base64>, ...]}  → {"text": "..."}
  POST {"step": "structure", "text": "..."}             → {"recipe": {...AppRecipe}}
Every call needs `Authorization: Bearer <Firebase ID token>` (signed-in app users only) and
counts towards a daily per-person limit, so the key can't be used as a free Mistral proxy.
"""

import json
import os
from datetime import UTC, datetime
from typing import Any

from firebase_admin import auth, credentials, firestore, initialize_app
from firebase_functions import https_fn, options
from flask import Request, Response
from google.cloud.firestore import Transaction

from reader.mistral import Mistral, NoRecipeError, ReaderError



class _EmulatorCredential(credentials.Base):  # type: ignore[misc]
    """The emulators accept anything; deployed, the function's own service account is used."""

    def get_credential(self) -> Any:
        from google.auth.credentials import AnonymousCredentials

        return AnonymousCredentials()  # type: ignore[no-untyped-call]


if os.environ.get("FUNCTIONS_EMULATOR") == "true":
    initialize_app(_EmulatorCredential(), {"projectId": os.environ.get("GCLOUD_PROJECT")})
else:
    initialize_app()

DAILY_LIMIT = 60
MAX_PAGES = 4
MAX_PAGE_CHARS = 6_000_000  # base64 of a ~4.5 MB JPEG; the app sends ~1600 px pages of ~300 KB
MAX_TEXT_CHARS = 40_000


def _reply(status: int, payload: dict[str, Any]) -> Response:
    return Response(json.dumps(payload, ensure_ascii=False), status=status, mimetype="application/json")


def _caller(req: Request) -> str | None:
    """The signed-in user's uid, from the Firebase ID token in the Authorization header."""
    header = req.headers.get("Authorization", "")
    if not header.startswith("Bearer "):
        return None
    try:
        return str(auth.verify_id_token(header.removeprefix("Bearer "))["uid"])
    except (ValueError, auth.InvalidIdTokenError, auth.ExpiredIdTokenError, auth.RevokedIdTokenError, auth.CertificateFetchError):
        return None


@firestore.transactional  # type: ignore[untyped-decorator]
def _count(transaction: Transaction, ref: Any, today: str) -> int:
    snap = ref.get(transaction=transaction)
    data = (snap.to_dict() or {}) if snap.exists else {}
    count = (data.get("count", 0) if data.get("day") == today else 0) + 1
    transaction.set(ref, {"day": today, "count": count})
    return count


def _within_limit(uid: str) -> bool:
    """One more call for `uid` today; False past DAILY_LIMIT. Stored in usage/{uid} (no client access)."""
    db = firestore.client()
    today = datetime.now(UTC).strftime("%Y-%m-%d")
    return bool(_count(db.transaction(), db.collection("usage").document(uid), today) <= DAILY_LIMIT)


def handle(body: Any, mistral: Mistral) -> tuple[int, dict[str, Any]]:
    """The request's work, once the caller is authenticated and within the limit."""
    if not isinstance(body, dict):
        return 400, {"error": "bad-request", "message": "JSON body expected"}
    try:
        if body.get("step") == "ocr":
            pages = body.get("pages")
            if not isinstance(pages, list) or not pages or not all(isinstance(p, str) and p for p in pages):
                return 400, {"error": "bad-request", "message": "pages: non-empty list of images expected"}
            if len(pages) > MAX_PAGES or any(len(p) > MAX_PAGE_CHARS for p in pages):
                return 413, {"error": "too-large", "message": f"at most {MAX_PAGES} pages, each under 4 MB"}
            return 200, {"text": mistral.read_pages(pages)}
        if body.get("step") == "structure":
            text = body.get("text")
            if not isinstance(text, str) or not text.strip() or len(text) > MAX_TEXT_CHARS:
                return 400, {"error": "bad-request", "message": "text expected"}
            return 200, {"recipe": mistral.structure(text).model_dump()}
        return 400, {"error": "bad-request", "message": "step must be 'ocr' or 'structure'"}
    except NoRecipeError as exc:
        return 422, {"error": "no-recipe", "message": str(exc)}
    except ReaderError as exc:
        return 502, {"error": "mistral", "message": str(exc)}


@https_fn.on_request(
    region="us-central1",
    secrets=["MISTRAL_API_KEY"],
    memory=options.MemoryOption.MB_512,
    timeout_sec=120,
    max_instances=3,
)
def recipe(req: Request) -> Response:
    if req.method != "POST":
        return _reply(405, {"error": "method", "message": "POST only"})
    uid = _caller(req)
    if uid is None:
        return _reply(401, {"error": "auth", "message": "sign in first"})
    if not _within_limit(uid):
        return _reply(429, {"error": "limit", "message": f"{DAILY_LIMIT} reads a day at most"})
    with Mistral(os.environ["MISTRAL_API_KEY"]) as mistral:
        status, payload = handle(req.get_json(silent=True), mistral)
    return _reply(status, payload)
