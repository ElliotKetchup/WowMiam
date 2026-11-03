"""`uv run python -m mdel.check`: one request to confirm the session works."""

from mdel.client import MdelClient


def main() -> None:
    with MdelClient.from_env() as client:
        print("stored session cookie:", client.has_session_cookie)
        response = client.get("/mes-recettes")
        print("GET /mes-recettes:", response.status_code)
        print("logins performed:", client.logins_performed)


if __name__ == "__main__":
    main()
