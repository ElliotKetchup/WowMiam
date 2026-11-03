import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))

from export_app_assets import ASSETS, expected_assets  # noqa: E402


def test_android_assets_match_python_sources() -> None:
    for name, content in expected_assets().items():
        assert (ASSETS / name).read_text(encoding="utf8") == content, (
            f"{name} is stale: run `uv run scripts/export_app_assets.py`"
        )
