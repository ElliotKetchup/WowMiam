import json
import time
from collections.abc import Iterator
from pathlib import Path

import httpx
import pytest
import respx

from mdel import (
    Credentials,
    LoginError,
    MdelClient,
    MissingCredentialsError,
    SessionExpiredError,
)
from mdel.client import BASE_URL

HOST = "www.madietenligne.fr"
CREDS = Credentials("me@example.com", "secret")
LOGIN_PAGE = '<form><input type="hidden" name="csrf_token" value="tok123"></form>'
TO_LOGIN = httpx.Response(302, headers={"Location": f"{BASE_URL}/connexion?redirect=%2Fmes-recettes"})


@pytest.fixture
def mock() -> Iterator[respx.MockRouter]:
    with respx.mock(base_url=BASE_URL, assert_all_called=False) as router:
        router.get("/connexion").respond(200, text=LOGIN_PAGE)
        router.post("/connexion").respond(
            302,
            headers={
                "Location": f"{BASE_URL}/tableau-de-bord",
                "Set-Cookie": "mdel_session_cookie=fresh; Path=/; Max-Age=3600; secure",
            },
        )
        yield router


def write_session(path: Path, value: str = "stored", expires: int | None = None) -> None:
    expires = int(time.time()) + 3600 if expires is None else expires
    path.write_text(json.dumps([
        {"name": "mdel_session_cookie", "value": value, "domain": HOST, "path": "/", "expires": expires}
    ]))


def test_valid_stored_cookie_skips_login(mock: respx.MockRouter, tmp_path: Path) -> None:
    session = tmp_path / "session.json"
    write_session(session)
    page = mock.get("/mes-recettes").respond(200, text="ok")

    with MdelClient(None, session) as client:
        assert client.get("/mes-recettes").status_code == 200
        assert client.logins_performed == 0

    assert "mdel_session_cookie=stored" in page.calls.last.request.headers["cookie"]
    assert mock.calls.call_count == 1  # no GET/POST /connexion


def test_no_cookie_logs_in_and_saves_session(mock: respx.MockRouter, tmp_path: Path) -> None:
    session = tmp_path / "session.json"
    mock.get("/mes-recettes").respond(200)

    with MdelClient(CREDS, session) as client:
        client.get("/mes-recettes")
        assert client.logins_performed == 1

    form = mock.post("/connexion").calls.last.request.content.decode()
    assert "csrf_token=tok123" in form and "tax_id=&" in form and "email=me%40example.com" in form
    saved = json.loads(session.read_text())
    assert [c["value"] for c in saved if c["name"] == "mdel_session_cookie"] == ["fresh"]
    assert session.stat().st_mode & 0o777 == 0o600


def test_server_rejected_cookie_triggers_single_relogin(mock: respx.MockRouter, tmp_path: Path) -> None:
    session = tmp_path / "session.json"
    write_session(session)
    mock.get("/mes-recettes").mock(side_effect=[TO_LOGIN, httpx.Response(200)])

    with MdelClient(CREDS, session) as client:
        assert client.get("/mes-recettes").status_code == 200
        assert client.logins_performed == 1


def test_still_redirected_after_relogin_raises(mock: respx.MockRouter, tmp_path: Path) -> None:
    session = tmp_path / "session.json"
    write_session(session)
    mock.get("/mes-recettes").mock(return_value=TO_LOGIN)

    with MdelClient(CREDS, session) as client, pytest.raises(SessionExpiredError):
        client.get("/mes-recettes")
    assert mock.post("/connexion").call_count == 1


def test_locally_expired_cookie_is_ignored(mock: respx.MockRouter, tmp_path: Path) -> None:
    session = tmp_path / "session.json"
    write_session(session, expires=int(time.time()) - 10)
    mock.get("/mes-recettes").respond(200)

    with MdelClient(CREDS, session) as client:
        client.get("/mes-recettes")
        assert client.logins_performed == 1


def test_bad_credentials_raise(mock: respx.MockRouter, tmp_path: Path) -> None:
    mock.post("/connexion").respond(200, text="Adresse email / mot de passe invalide.")

    with MdelClient(CREDS, tmp_path / "s.json") as client, pytest.raises(LoginError, match="invalid"):
        client.login()
    assert not (tmp_path / "s.json").exists()


def test_missing_csrf_raises(mock: respx.MockRouter, tmp_path: Path) -> None:
    mock.get("/connexion").respond(200, text="<html>maintenance</html>")

    with MdelClient(CREDS, tmp_path / "s.json") as client, pytest.raises(LoginError, match="csrf"):
        client.login()


def test_no_cookie_and_no_credentials_raises_without_http(mock: respx.MockRouter, tmp_path: Path) -> None:
    with MdelClient(None, tmp_path / "s.json") as client, pytest.raises(MissingCredentialsError):
        client.get("/mes-recettes")
    assert mock.calls.call_count == 0


def test_post_json_sends_xhr_headers(mock: respx.MockRouter, tmp_path: Path) -> None:
    session = tmp_path / "session.json"
    write_session(session)
    route = mock.post("/mes-recettes").respond(200, json={"ok": True})

    with MdelClient(None, session) as client:
        client.post_json("/mes-recettes", {"title": "test"})

    request = route.calls.last.request
    assert request.headers["x-requested-with"] == "XMLHttpRequest"
    assert request.headers["origin"] == BASE_URL
    assert json.loads(request.content) == {"title": "test"}


def test_delete_sends_same_origin_headers(mock: respx.MockRouter, tmp_path: Path) -> None:
    session = tmp_path / "session.json"
    write_session(session)
    route = mock.delete("/mes-recettes/7").respond(200, json={"status": "ok"})

    with MdelClient(None, session) as client:
        client.delete("/mes-recettes/7")

    request = route.calls.last.request
    assert request.headers["origin"] == BASE_URL
    assert request.headers["referer"] == f"{BASE_URL}/mes-recettes/7"


def test_get_has_no_origin_header(mock: respx.MockRouter, tmp_path: Path) -> None:
    session = tmp_path / "session.json"
    write_session(session)
    route = mock.get("/mes-recettes").respond(200)

    with MdelClient(None, session) as client:
        client.get("/mes-recettes")

    assert "origin" not in route.calls.last.request.headers


def test_credentials_from_env_file(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("USEREMAIL", raising=False)
    monkeypatch.delenv("USERPASSWORD", raising=False)
    env = tmp_path / ".env"
    env.write_text("USEREMAIL=a@b.c\nUSERPASSWORD=pw\n")
    creds = Credentials.from_env(env)
    assert creds == Credentials("a@b.c", "pw")
    assert "pw" not in repr(creds)
    with pytest.raises(MissingCredentialsError):
        Credentials.from_env(tmp_path / "missing.env")
