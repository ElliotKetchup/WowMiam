"""Authenticated HTTP client for madietenligne.fr.

Saved session cookies are used first; the login form is only submitted when
there is no live session cookie or the site bounces us to the login page,
and then at most once per request.
"""

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass, field
from pathlib import Path
from types import TracebackType
from typing import Any, Self
from urllib.parse import urlparse

import httpx
from dotenv import dotenv_values

from mdel.cookie_store import add_to_jar, load_cookies, save_cookies
from mdel.errors import LoginError, MissingCredentialsError, SessionExpiredError

BASE_URL = "https://www.madietenligne.fr"
LOGIN_PATH = "/connexion"
SESSION_COOKIE = "mdel_session_cookie"
DEFAULT_SESSION_FILE = (
    Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache") / "mdel" / "session.json"
)
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36"
)
_CSRF_RE = re.compile(r'name="csrf_token" value="([^"]+)"')


@dataclass(frozen=True)
class Credentials:
    email: str
    password: str = field(repr=False)

    @classmethod
    def from_env(cls, env_file: Path | str = ".env") -> Self:
        """Read USEREMAIL / USERPASSWORD from the environment, then `env_file`."""
        file_values = dotenv_values(env_file)
        email = os.environ.get("USEREMAIL") or file_values.get("USEREMAIL")
        password = os.environ.get("USERPASSWORD") or file_values.get("USERPASSWORD")
        if not email or not password:
            raise MissingCredentialsError("USEREMAIL and USERPASSWORD must be set")
        return cls(email, password)


class MdelClient:
    def __init__(
        self,
        credentials: Credentials | None = None,
        session_file: Path | None = DEFAULT_SESSION_FILE,
        base_url: str = BASE_URL,
    ) -> None:
        self._credentials = credentials
        self._session_file = session_file
        self._base_url = base_url
        self._http = httpx.Client(
            base_url=base_url,
            headers={"User-Agent": USER_AGENT},
            follow_redirects=False,
            timeout=20.0,
        )
        self.logins_performed = 0
        if session_file is not None:
            add_to_jar(self._http.cookies, load_cookies(session_file))

    @classmethod
    def from_env(
        cls, env_file: Path | str = ".env", session_file: Path | None = DEFAULT_SESSION_FILE
    ) -> Self:
        """Client with credentials from the env if present; cookies alone otherwise."""
        try:
            credentials: Credentials | None = Credentials.from_env(env_file)
        except MissingCredentialsError:
            credentials = None
        return cls(credentials, session_file)

    @property
    def has_session_cookie(self) -> bool:
        return SESSION_COOKIE in self._http.cookies

    def login(self) -> None:
        """Submit the login form. Raises LoginError if the site refuses it."""
        if self._credentials is None:
            raise MissingCredentialsError("no session cookie and no credentials to log in")
        self.logins_performed += 1
        page = self._http.get(LOGIN_PATH)
        match = _CSRF_RE.search(page.text)
        if match is None:
            raise LoginError(f"no csrf_token on {LOGIN_PATH} (status {page.status_code})")
        response = self._http.post(
            LOGIN_PATH,
            headers={"Origin": self._base_url, "Referer": f"{self._base_url}{LOGIN_PATH}"},
            data={
                "csrf_token": match.group(1),
                "form_id": "login",
                "tax_id": "",  # honeypot: must stay empty
                "redirect": "",
                "email": self._credentials.email,
                "password": self._credentials.password,
                "submit": "Connexion",
            },
        )
        if not response.is_redirect or _is_login_redirect(response) or not self.has_session_cookie:
            reason = "invalid email/password" if "mot de passe invalide" in response.text else (
                f"unexpected response {response.status_code}"
            )
            raise LoginError(f"login failed: {reason}")
        self._save()

    def request(self, method: str, path: str, **kwargs: Any) -> httpx.Response:
        """Send an authenticated request, logging in only if the session is dead.

        Non-GET requests get same-origin headers: the site answers 403 without them.
        """
        if method.upper() != "GET":
            kwargs["headers"] = {
                "Origin": self._base_url,
                "Referer": f"{self._base_url}{path}",
                **kwargs.get("headers", {}),
            }
        if not self.has_session_cookie:
            self.login()
        response = self._http.request(method, path, **kwargs)
        if _is_login_redirect(response):
            self.login()
            response = self._http.request(method, path, **kwargs)
            if _is_login_redirect(response):
                raise SessionExpiredError(f"{method} {path} still redirects to login")
        if "set-cookie" in response.headers:
            self._save()
        return response

    def get(self, path: str, params: Mapping[str, str] | None = None) -> httpx.Response:
        return self.request("GET", path, params=params)

    def post_json(self, path: str, payload: Mapping[str, object]) -> httpx.Response:
        """POST JSON the way the site's own XHR calls do."""
        return self.request(
            "POST",
            path,
            json=payload,
            headers={
                "Accept": "application/json, text/javascript, */*; q=0.01",
                "X-Requested-With": "XMLHttpRequest",
            },
        )

    def delete(self, path: str) -> httpx.Response:
        return self.request("DELETE", path)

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

    def _save(self) -> None:
        if self._session_file is not None:
            save_cookies(self._session_file, self._http.cookies)


def _is_login_redirect(response: httpx.Response) -> bool:
    location = response.headers.get("location", "")
    return response.is_redirect and urlparse(location).path == LOGIN_PATH
