"""Write the Android app's copies of the extraction prompt and JSON schema.

`uv run scripts/export_app_assets.py` — Python stays the single source of
truth; tests/test_app_assets.py fails if the app's copies are stale.
"""

import json
from pathlib import Path

from mdel.extract import SYSTEM_PROMPT, ExtractedRecipe

ASSETS = Path(__file__).resolve().parent.parent / "android/app/src/main/assets"


def expected_assets() -> dict[str, str]:
    return {
        "system_prompt.txt": SYSTEM_PROMPT,
        "extracted_recipe.schema.json": json.dumps(
            ExtractedRecipe.model_json_schema(), ensure_ascii=False, indent=2
        ) + "\n",
    }


def main() -> None:
    ASSETS.mkdir(parents=True, exist_ok=True)
    for name, content in expected_assets().items():
        (ASSETS / name).write_text(content, encoding="utf8")
        print(ASSETS / name)


if __name__ == "__main__":
    main()
