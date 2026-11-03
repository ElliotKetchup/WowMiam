"""Persist session cookies to a JSON file so we can skip logging in."""

import json
import os
import time
from dataclasses import asdict, dataclass
from http.cookiejar import Cookie
from pathlib import Path

import httpx


@dataclass(frozen=True)
class StoredCookie:
    name: str
    value: str
    domain: str
    path: str = "/"
    expires: int | None = None

    def is_expired(self, now: float) -> bool:
        return self.expires is not None and self.expires <= now


def load_cookies(path: Path, now: float | None = None) -> list[StoredCookie]:
    """Return the non-expired cookies stored at `path` (empty if no file)."""
    if not path.exists():
        return []
    now = time.time() if now is None else now
    raw: list[dict[str, object]] = json.loads(path.read_text(encoding="utf8"))
    cookies = [
        StoredCookie(
            name=str(c["name"]),
            value=str(c["value"]),
            domain=str(c["domain"]),
            path=str(c.get("path") or "/"),
            expires=int(str(c["expires"])) if c.get("expires") is not None else None,
        )
        for c in raw
    ]
    return [c for c in cookies if not c.is_expired(now)]


def save_cookies(path: Path, cookies: httpx.Cookies) -> None:
    """Write the jar to `path`, readable by the owner only."""
    stored = [
        StoredCookie(c.name, c.value or "", c.domain, c.path, c.expires)
        for c in cookies.jar
    ]
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf8") as f:
        json.dump([asdict(c) for c in stored], f, indent=2)
    tmp.replace(path)


def add_to_jar(cookies: httpx.Cookies, stored: list[StoredCookie]) -> None:
    """Insert stored cookies into an httpx jar, keeping their expiry."""
    for c in stored:
        cookies.jar.set_cookie(
            Cookie(
                version=0,
                name=c.name,
                value=c.value,
                port=None,
                port_specified=False,
                domain=c.domain,
                domain_specified=c.domain.startswith("."),
                domain_initial_dot=c.domain.startswith("."),
                path=c.path,
                path_specified=True,
                secure=True,
                expires=c.expires,
                discard=c.expires is None,
                comment=None,
                comment_url=None,
                rest={},
            )
        )
