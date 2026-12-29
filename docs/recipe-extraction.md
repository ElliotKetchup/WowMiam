# Recipe extraction from text: handoff sheet

How Wow Miam turns free recipe text into a structured recipe, written for an agent that will
reproduce the same extraction in another app (there, the text comes from a URL instead of a photo).

Source of truth: `cloud/functions/reader/` in [ElliotKetchup/WowMiam](https://github.com/ElliotKetchup/WowMiam)
at commit `c7e6d3c`. Everything below (prompt, schema, code) is copied verbatim from those
files. If they disagree with this sheet, the files win.

## 1. In one paragraph

One LLM call does the work: **Mistral `mistral-large-2512`, temperature 0, with the JSON schema of
`ExtractedRecipe` passed as `response_format`**, and a long system prompt that says exactly how each
field is filled. The model only **copies what the text states** (`null` otherwise) plus three
classification fields it may infer. Then **plain code**, not the model, applies defaults, converts
imperial units, checks the servings against the source and computes the final recipe. If the JSON
fails validation, the model gets **one retry** with the validation error; a second failure means
"no recipe in this text".

## 2. Pipeline

```
Wow Miam (photo)                          Your app (URL)
────────────────                          ──────────────
photo pages                               URL
   │ Mistral OCR (mistral-ocr-latest)        │ your page fetch + text extraction
   ▼                                         ▼
markdown text  ───────────────┬──────────── plain text (≤ 40 000 chars)
                              ▼
          structure(text): chat completion, JSON schema, temperature 0
                              │  invalid JSON? → one retry with the error
                              ▼
                  ExtractedRecipe (validated by pydantic)
                              │  to_app(extracted, source_text): defaults, unit
                              │  conversion, servings check, timers, "guessed" flags
                              ▼
                  AppRecipe (what the editor shows, to be checked by the user)
```

Only the first box changes for you. From "text" down, reuse the pipeline as is.

**About your text.** The prompt is built to ignore noise: navigation, ads, ratings, comments, "you
may also like" blocks (see the example in section 9). What still matters:
- Send readable text, not HTML: strip tags, scripts and styles, keep line breaks between blocks.
  Ingredient lists and numbered steps should stay one item per line.
- Keep it under **40 000 characters** (Wow Miam rejects longer input). A recipe page's text is
  usually 3–10k.
- Not in Wow Miam, a suggestion for you: many recipe sites embed a schema.org `Recipe` object in
  `<script type="application/ld+json">`. When it exists, it is a clean source of title, ingredients
  and steps. You can turn it into text (title, servings line, times line, one ingredient per line,
  one step per line) and still send it through this same prompt, so you keep one output format,
  the same units and the same classification.

## 3. The model call

| Setting | Value | Why |
|---|---|---|
| Endpoint | `POST https://api.mistral.ai/v1/chat/completions` | Plain HTTPS, Bearer key; no SDK needed |
| Model | `mistral-large-2512`, **pinned** | `mistral-small` dropped content and mixed up quantities on real pages. `-latest` aliases move without notice: in late 2026 `mistral-large-latest` became `mistral-large-4`, a reasoning model whose answer is a list of `thinking`/`text` chunks, and every call broke. Re-test on real inputs before changing the model |
| `temperature` | `0` | Same input, same output; this is extraction, not writing |
| `response_format` | `{"type": "json_schema", "json_schema": {"name": "recipe", "schema": <section 4>}}` | The API constrains the answer to the schema's shape; pydantic still validates it (bounds, the time rule) |
| Messages | `system`: the prompt of section 5; `user`: the raw text, nothing else | Rules in one place; the text untouched |
| Timeout | 90 s on the HTTP client | Observed: 4–12 s per recipe |
| Answer parsing | `choices[0].message.content`: a string, or a list of chunks (keep `type: "text"`, drop `thinking`) | Survives a switch to a reasoning model |

Request body, exactly as sent:

```json
{
  "model": "mistral-large-2512",
  "temperature": 0,
  "messages": [
    {"role": "system", "content": "<SYSTEM_PROMPT, section 5>"},
    {"role": "user", "content": "<the recipe text>"}
  ],
  "response_format": {
    "type": "json_schema",
    "json_schema": {"name": "recipe", "schema": "<ExtractedRecipe JSON schema, section 4>"}
  }
}
```

Retry, when `ExtractedRecipe.model_validate_json(answer)` raises: append the model's answer as an
`assistant` message and a `user` message `"Ce JSON est invalide :\n{validation error}\nCorrige-le."`,
then call once more. A second failure → "no recipe".

## 4. The JSON schema (`ExtractedRecipe`)

Generated with `ExtractedRecipe.model_json_schema()` (pydantic v2): this is the exact object sent as
`response_format.json_schema.schema`.

```json
{
  "$defs": {
    "Ingredient": {
      "additionalProperties": false,
      "properties": {
        "name": {
          "maxLength": 255,
          "minLength": 1,
          "title": "Name",
          "type": "string"
        },
        "quantity": {
          "exclusiveMinimum": 0,
          "title": "Quantity",
          "type": "number"
        },
        "unit": {
          "$ref": "#/$defs/Unit",
          "default": "empty"
        },
        "stated": {
          "default": true,
          "title": "Stated",
          "type": "boolean"
        },
        "written": {
          "anyOf": [
            {
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Written"
        }
      },
      "required": [
        "name",
        "quantity"
      ],
      "title": "Ingredient",
      "type": "object"
    },
    "Unit": {
      "enum": [
        "g",
        "kg",
        "ml",
        "cl",
        "l",
        "cc",
        "cs",
        "empty"
      ],
      "title": "Unit",
      "type": "string"
    }
  },
  "additionalProperties": false,
  "description": "What the LLM fills: only stated facts, `None` for anything not in the text.",
  "properties": {
    "title": {
      "maxLength": 255,
      "minLength": 1,
      "title": "Title",
      "type": "string"
    },
    "description": {
      "title": "Description",
      "type": "string"
    },
    "people_quote": {
      "anyOf": [
        {
          "type": "string"
        },
        {
          "type": "null"
        }
      ],
      "title": "People Quote"
    },
    "people": {
      "anyOf": [
        {
          "minimum": 1,
          "type": "integer"
        },
        {
          "type": "null"
        }
      ],
      "title": "People"
    },
    "preparation_time": {
      "anyOf": [
        {
          "minimum": 0,
          "type": "integer"
        },
        {
          "type": "null"
        }
      ],
      "title": "Preparation Time"
    },
    "cooking_time": {
      "anyOf": [
        {
          "minimum": 0,
          "type": "integer"
        },
        {
          "type": "null"
        }
      ],
      "title": "Cooking Time"
    },
    "resting_time": {
      "anyOf": [
        {
          "minimum": 0,
          "type": "integer"
        },
        {
          "type": "null"
        }
      ],
      "title": "Resting Time"
    },
    "total_time": {
      "anyOf": [
        {
          "minimum": 0,
          "type": "integer"
        },
        {
          "type": "null"
        }
      ],
      "title": "Total Time"
    },
    "estimated_total_time": {
      "anyOf": [
        {
          "minimum": 1,
          "type": "integer"
        },
        {
          "type": "null"
        }
      ],
      "title": "Estimated Total Time"
    },
    "ingredients": {
      "items": {
        "$ref": "#/$defs/Ingredient"
      },
      "minItems": 1,
      "title": "Ingredients",
      "type": "array"
    },
    "steps": {
      "items": {
        "minLength": 1,
        "type": "string"
      },
      "minItems": 1,
      "title": "Steps",
      "type": "array"
    },
    "kind": {
      "enum": [
        "Entrée",
        "Plat",
        "Dessert"
      ],
      "title": "Kind",
      "type": "string"
    },
    "diets": {
      "items": {
        "enum": [
          "Végé",
          "Vegan",
          "Sans gluten",
          "Sans lactose"
        ],
        "type": "string"
      },
      "title": "Diets",
      "type": "array"
    },
    "tools": {
      "items": {
        "enum": [
          "Four",
          "Plaque",
          "Poêle",
          "Casserole",
          "Saladier"
        ],
        "type": "string"
      },
      "title": "Tools",
      "type": "array"
    }
  },
  "required": [
    "title",
    "description",
    "people_quote",
    "people",
    "preparation_time",
    "cooking_time",
    "resting_time",
    "total_time",
    "estimated_total_time",
    "ingredients",
    "steps",
    "kind",
    "diets",
    "tools"
  ],
  "title": "ExtractedRecipe",
  "type": "object"
}
```

Plus one rule a JSON schema can't express, checked by pydantic after the call: **at least one time**
(preparation, cooking, resting or total) **or `estimated_total_time`** must be set.

### Field by field

| Field | Type | Filled with | Never |
|---|---|---|---|
| `title` | string, 1–255 | The recipe's name as written, translated to French; a short descriptive title if there is none | Trailing punctuation |
| `description` | string | The source's intro sentence(s), else `""` | Invented text |
| `people_quote` | string or null | The exact words stating the servings ("Pour 6 personnes"), copied character for character | A paraphrase |
| `people` | int ≥ 1 or null | The stated number; a range "4 à 6" gives 4 | Inferred from quantities or the kind of dish |
| `preparation_time`, `cooking_time`, `resting_time`, `total_time` | int ≥ 0 (minutes) or null | Only times stated as recipe times in a header or summary line ("Préparation : 20 min"); "1h15" → 75 | Durations found inside the steps |
| `estimated_total_time` | int ≥ 1 or null | A plausible total **only when none of the four times is stated** | Set when a time is stated |
| `ingredients` | ≥ 1 item | One per ingredient, source order (see below) | Group headings ("pour la pâte"), equipment |
| `ingredients[].name` | string | French, capitalised, qualifiers kept ("Beurre doux"); a measure word stays at the start ("Pincée de sel", "Gousses d'ail") | The quantity, the unit or a spoon word |
| `ingredients[].quantity` | number > 0 | The stated amount; ranges → first number; fractions → decimals | A "typical" package size |
| `ingredients[].unit` | `g kg ml cl l cc cs empty` | Metric as written (never converted between metric units), `cc`/`cs` for spoons, `empty` for counts and measure words | Anything outside the enum |
| `ingredients[].stated` | bool | `false` when the text gives no quantity ("sel, poivre"), with quantity 1 | — |
| `ingredients[].written` | string or null | The quantity and unit exactly as written ("2 1/4 cups") | — |
| `steps` | ≥ 1 non-empty string | One per numbered step, text close to the source; a single paragraph is split per action | Shortened or merged steps; headings |
| `kind` | `Entrée Plat Dessert` | **Inferred** from the dish | — |
| `diets` | subset of `Végé Vegan Sans gluten Sans lactose` | **Inferred**: every diet the ingredient list as written satisfies | A diet one ingredient breaks |
| `tools` | subset of `Four Plaque Poêle Casserole Saladier` | **Inferred** from the steps | — |

## 5. Why this schema works

1. **Read facts and inferred fields are separate.** Everything except `kind`, `diets` and `tools`
   must be *read* in the text, and `null` is always allowed. The model is never forced to invent a
   time or a number of servings to fill a required field, which is where LLM extractions usually
   hallucinate. The three inferred fields are flagged as guesses in the app (`guessed`), so the
   user knows what to check.
2. **Evidence for the most hallucinated number.** Servings come with `people_quote`, the exact words
   from the text. Code checks the quote really appears in the source (case and whitespace
   normalised); if not, servings fall back to the default and are flagged as a guess. A model that
   "knows" a yoghurt cake serves 8 cannot sneak it in.
3. **Raw copy + deterministic conversion.** The model is bad at unit arithmetic (it turned
   "2¼ cups" into tablespoons, "3/4 cup" into 3 cups). So it also copies `written`, and code
   converts imperial measures from that string with fixed factors (cup 240 ml, oz 28 g, lb 450 g,
   fl oz 30 ml). The model's own conversion is only a fallback.
4. **Times split the way recipes write them.** Four stated times plus an estimate that is allowed
   only when nothing is stated. Code computes the total (stated total, else the sum of the parts,
   else the estimate) and knows whether the time was read or guessed.
5. **Closed vocabularies.** Units, kinds, diets and tools are enums, and every object has
   `additionalProperties: false`. The output maps straight onto app fields with no fuzzy matching,
   and the API's schema mode can't drift.
6. **Minimal units, measure words in the name.** Only 8 units. "1 pincée de sel" is
   `{quantity: 1, unit: empty, name: "Pincée de sel"}`, so no open-ended unit list to maintain, and
   the shopping-list reading ("1 pincée de sel") stays natural.
7. **`stated: false` instead of fake quantities.** "Sel, poivre" become two ingredients without a
   number, instead of "1 sel".
8. **Validation catches non-recipes.** `ingredients` and `steps` need at least one item and a time
   is required: text with no recipe cannot produce a valid object, so after the retry it ends as
   "no recipe" rather than an empty draft.
9. **Output language fixed.** Everything is in French whatever the source, so the app stays
   consistent. Change this rule if your app is in another language.

## 6. The system prompt

`SYSTEM_PROMPT` = this French intro line, then a blank line, then `prompt.md` verbatim:

```text
Tu convertis une recette en texte libre (le plus souvent issue d'un OCR de photo) en JSON structuré. Réponds uniquement avec le JSON demandé, en suivant strictement ces règles :
```

For URL text, you can replace "le plus souvent issue d'un OCR de photo" with "le plus souvent
extraite d'une page web". Leave the rest as is.

`prompt.md`:

````markdown
# Recipe text → Wow Miam recipe conventions

How free recipe text (OCR'd from a photo of a cookbook page, a card or a
screen) maps onto a Wow Miam recipe. This file is the LLM's system prompt: the
LLM fills the fields below (`reader.schema.ExtractedRecipe`), then code applies
the defaults and computes the final recipe. Adapted from
MyDietEnligneHelpers' `recipe_extraction.md`.

## Source text

- The text may contain noise: OCR fragments from a neighbouring page,
  page numbers, ads, comments, navigation. Ignore everything that is not
  part of this recipe.
- Never summarise or drop content: every ingredient and every instruction of
  the recipe must be in the output.

## Language

Output is always **French** (the app is French): title, ingredient names and
steps are translated if the source is in another language.

## Fields

Only report what the text states. Use `null` for anything not stated —
never guess a time or a number of servings.

- `title`: the recipe's name as written (translated if needed), no trailing
  punctuation. If the text has no title, a short descriptive French title.
- `description`: the source's intro/summary sentence(s) if there are any,
  otherwise `""`. Never invented.
- `people_quote`: the exact words of the text that state the number of
  servings ("Pour 6 personnes", "Serves 4–6"), copied character for
  character in the source language; `null` if the text doesn't state it.
- `people`: number of servings stated. Range "4 à 6" / "Serves 4–6" → first
  number (4). Not stated → `null` (the code uses 2). Never infer servings
  from ingredient quantities or from the kind of dish.
- Times, in minutes ("1h15" → 75), each `null` unless stated as a recipe
  time in a header or summary line ("Préparation : 20 min",
  "Cook Time: 1 hr"). Durations inside the steps are not recipe times.
  - `preparation_time`: stated preparation time.
  - `cooking_time`: stated cooking time.
  - `resting_time`: stated resting / chilling / cooling time.
  - `total_time`: stated total time.
  - `estimated_total_time`: only when none of the four times above is
    stated, a plausible estimate of the total time from the steps;
    otherwise `null`.

Code then computes the final recipe: its time = stated total, else the sum
of the stated preparation, cooking and resting times, else the estimate;
`people` defaults to 2, and servings whose quote is not found in the text are
replaced by that default.

## Ingredients

One entry per ingredient, in source order.

- Ingredient groups ("pour la pâte :", "for the sauce") are not
  ingredients; neither is a sub-recipe total such as "for 350g (12oz)
  shortcrust pastry" (its own ingredients follow it), nor an equipment list
  ("Matériel", "casserole de 2 litres").
- OCR of two-column pages can wrap one ingredient over several lines
  ("100g (4oz) chilled" / "butter, diced"): rejoin them, and keep each
  quantity with its own ingredient.
- The same ingredient used in two groups (e.g. butter for the pastry and
  for the sauce) gives two entries.

- `name`: the ingredient in French, starting with a capital, without the
  quantity or unit but keeping useful qualifiers ("Beurre doux",
  "Oignon émincé"). Preparation notes in parentheses can be dropped.
- `quantity` / `unit`:
  - Metric units map directly and are **kept as written**, never converted
    to another metric unit: "½ l" → 0.5 `l` (not 500 ml), "20 cl" → 20 `cl`.
    (`L` → `l`.)
  - cuillère à café / c. à c. / cc / tsp → `cc`;
    cuillère à soupe / c. à s. / cs / tbsp → `cs`. The unit never appears
    in the name: "2 tbsp chili powder" → `{name: "Piment en poudre", quantity: 2, unit: cs}`.
  - Quantities come from the text only: never replace a stated amount with
    a typical package size (15 oz → 420 g, not "1 can of 400 g").
  - When both metric and imperial are given ("250g (9oz)", "850ml
    (1½ pints)"), use the metric value and ignore the imperial one.
  - Imperial: cup → 240 ml (`ml`), oz → 28 g (`g`), lb → 450 g (`g`),
    fl oz → 30 ml (`ml`). A cup is never a spoon: "2¼ cups flour" →
    `{name: "Farine", quantity: 540, unit: ml}`, "1 cup sugar" → 240 `ml`.
    Only the English word "cup" is a cup: a French "tasse" is a measure word
    ("2 tasses de café" → `{name: "Tasses de café", quantity: 2, unit: empty}`). Multiply exactly with these factors, then round
    only to the nearest whole number: 14 oz → 392 g, 2 cups → 480 ml
    (never round to "nice" values like 400 g).
  - dl → `cl` ×10.
  - Fractions and decimals: "1/2" → 0.5, "1 ½" → 1.5, "0,5" → 0.5.
  - Ranges "2-3" / "2 à 3" → the first number (2).
  - Any other measure word (pincée, gousse, tête, poignée, boîte, sachet,
    tranche, verre, tasse, paquet, botte, brin, feuille…; English: pinch, clove, head,
    handful, can, sachet, slice, bunch, sprig…) → unit `empty`, the word goes into the name:
    "1 pincée de sel" → `{name: "Pincée de sel", quantity: 1, unit: empty}`,
    "2 gousses d'ail" → `{name: "Gousses d'ail", quantity: 2, unit: empty}`.
    The measure word must stay at the start of the name — dropping it
    ("Sel" instead of "Pincée de sel", "Rhum" instead of "Verre de rhum")
    loses the quantity's meaning. A weight given alongside goes in the
    quantity: "1 boîte (500 g égouttés) de haricots rouges" →
    `{name: "Haricots rouges égouttés", quantity: 500, unit: g}`.
  - Keep the source's qualifiers in the name ("Tomates bien mûres",
    "Lardons fumés"); only drop preparation notes in parentheses or after a
    comma in English ("diced", "minced").
  - "a pinch of salt" → `{name: "Pincée de sel", quantity: 1, unit: empty}`,
    "1 head of garlic" → `{name: "Tête d'ail", quantity: 1, unit: empty}`.
  - Countable items with no unit: "3 oeufs" → `{name: "Oeufs", quantity: 3, unit: empty}`.
  - No quantity at all ("sel, poivre", "huile pour la poêle") → quantity 1,
    unit `empty`, `stated: false`; items listed together on one line become
    separate ingredients ("Sel", "Poivre"). Every ingredient whose quantity
    is written in the text has `stated: true`.
  - Spoon words never stay in the name, even misspelled, abbreviated or without
    accents ("1 c. a cafe de cannelle" → `{name: "Cannelle", quantity: 1, unit: cc}`;
    cas / càs / c.a.s → `cs`, cac / càc / c.a.c → `cc`; "cuillère à ragoût" → `cs`).
  - `written`: the quantity and unit exactly as they appear in the text
    ("2 1/4 cups", "250g", "1 boîte (500 g égouttés)"), `null` when there is
    none. Copy it even when you convert the quantity yourself.
  - OCR and handwriting misread words: when the context makes the intended
    word certain, write the right one ("1 veine de rhum" → "Verre de rhum",
    "papier de biscuits" → "Paquet de biscuits").

## Steps

- One step per numbered/bulleted step in the source, in order, text kept
  close to the source (translated if needed, fixed obvious OCR typos).
- If the method is a single paragraph, or steps are unnumbered paragraphs,
  split it into one step per distinct action sentence.
- A long "Step one" paragraph stays one step; never shorten it or drop
  sentences from it.
- Headings ("Préparation", "Étape 1") are not steps.

## Classification for the app

These three fields are the only ones you may infer rather than read: decide
them from the dish itself. The app shows them as guesses to check.

- `kind`: `Entrée`, `Plat` or `Dessert` — the course this dish is served as.
  Sweet bakes, puddings and sweet drinks are `Dessert`; soups, salads and
  starters `Entrée`; everything else `Plat`.
- `diets`: every one of `Végé`, `Vegan`, `Sans gluten`, `Sans lactose` that the
  ingredient list as written satisfies; `[]` when none does. Check each
  ingredient against each diet before adding it:
  - `Végé`: no meat, poultry, fish, seafood, ham, bacon, lardons, stock made
    from them, or gelatine. Chicken, beef, pork, lamb, tuna, anchovies… → not
    `Végé`.
  - `Vegan`: `Végé`, and also no egg, milk, butter, cream, cheese, yoghurt or
    honey.
  - `Sans gluten`: no wheat, rye, barley or spelt in any form. Flour, pasta,
    bread, breadcrumbs, biscuits and most pastry contain gluten.
  - `Sans lactose`: no milk, butter, cream, cheese or yoghurt.
- `tools`: the kitchen tools the steps need, among `Four`, `Plaque`, `Poêle`,
  `Casserole`, `Saladier` only (`Plaque` = hob / stovetop); `[]` when none.
````

What to adapt for another app: the **Language** section (output language), the three
**Classification for the app** enums (`kind`, `diets`, `tools`, which must match your app's own
categories and the schema), and the default number of servings (2, in code).

## 7. Post-processing (`to_app`)

Run after validation, with the source text (needed for the servings check):

| Step | Rule |
|---|---|
| Total time | `total_time`, else the sum of preparation + cooking + resting, else `estimated_total_time`, else 20; at least 1 |
| Servings | `people` only if `people_quote` is found in the source text; else 2, flagged as guessed |
| Imperial units | Converted from `written` with fixed factors; fractions read first ("3/4" is 0.75, not 3) |
| Spoon names | A spoon word left in the name with unit `cc`/`cs` is stripped ("cuillère à soupe de lait" → "lait") |
| Quantities | Whole numbers as integers (250, not 250.0); `stated: false` → no quantity |
| Ingredient label | Lowercased first letter, acronyms kept ("AOP Comté") |
| Step timers | First "N min" in a step becomes that step's timer |
| Diets, tools | De-duplicated, order kept |
| `guessed` | `type`, `diets`, `tools` always; `time` when no time was stated; `serves` when servings were defaulted |

Wow Miam's output shape (`AppRecipe`) is specific to its editor. Ingredients are
`[quantity|null, unit label, name]`, with French unit labels `"c. à c."` / `"c. à s."`, and steps
are `[text, timer minutes]`. Keep the logic, and map to your own shape at the end.

## 8. The code

### `reader/schema.py`: models, schema and post-processing

```python
"""What the LLM fills, and the Wow Miam recipe it becomes.

`ExtractedRecipe` follows MyDietEnligneHelpers' `mdel.extract.ExtractedRecipe` (only stated facts,
`None` when the text doesn't say) plus the app's own classification (`kind`, `diets`, `tools`),
which the model may infer and the app shows as guesses.
"""

import re
from enum import StrEnum
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
Step = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
Minutes = int | None

Kind = Literal["Entrée", "Plat", "Dessert"]
Diet = Literal["Végé", "Vegan", "Sans gluten", "Sans lactose"]
Tool = Literal["Four", "Plaque", "Poêle", "Casserole", "Saladier"]

DEFAULT_PEOPLE = 2


class Unit(StrEnum):
    G = "g"
    KG = "kg"
    ML = "ml"
    CL = "cl"
    L = "l"
    TEASPOON = "cc"
    TABLESPOON = "cs"
    NONE = "empty"


# The app writes these the French way ("1 c. à s. huile").
APP_UNIT: dict[Unit, str] = {
    Unit.G: "g",
    Unit.KG: "kg",
    Unit.ML: "ml",
    Unit.CL: "cl",
    Unit.L: "l",
    Unit.TEASPOON: "c. à c.",
    Unit.TABLESPOON: "c. à s.",
    Unit.NONE: "",
}


class Ingredient(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    name: Text
    quantity: float = Field(gt=0)
    unit: Unit = Unit.NONE
    # False for "sel, poivre": the app then shows the name alone, not "1 sel".
    stated: bool = True
    # The quantity and unit exactly as written ("2 1/4 cups"): imperial measures are converted by code.
    written: str | None = None


class ExtractedRecipe(BaseModel):
    """What the LLM fills: only stated facts, `None` for anything not in the text."""

    model_config = ConfigDict(extra="forbid")

    title: Text
    description: str
    people_quote: str | None
    people: int | None = Field(ge=1)
    preparation_time: Minutes = Field(ge=0)
    cooking_time: Minutes = Field(ge=0)
    resting_time: Minutes = Field(ge=0)
    total_time: Minutes = Field(ge=0)
    estimated_total_time: Minutes = Field(ge=1)
    ingredients: list[Ingredient] = Field(min_length=1)
    steps: list[Step] = Field(min_length=1)
    kind: Kind
    diets: list[Diet]
    tools: list[Tool]

    @model_validator(mode="after")
    def _needs_a_time(self) -> Self:
        stated = (self.preparation_time, self.cooking_time, self.resting_time, self.total_time)
        if not any(stated) and not self.estimated_total_time:
            raise ValueError("no time stated: estimated_total_time is required")
        return self


class Guessed(BaseModel):
    """Which fields the app should flag as "deviné" (inferred, not read on the page)."""

    type: bool
    diets: bool
    tools: bool
    time: bool
    serves: bool


class AppRecipe(BaseModel):
    """The editor's draft, in the app's own shapes (ingredients and steps as tuples)."""

    title: str
    note: str
    type: Kind
    diets: list[Diet]
    tools: list[Tool]
    time: int
    serves: int
    ingredients: list[tuple[int | float | None, str, str]]
    steps: list[tuple[str, int]]
    guessed: Guessed


_TIMER = re.compile(r"(\d+)\s*min")


def _number(value: float) -> int | float:
    return int(value) if float(value).is_integer() else value


# The spoon is already the unit: "Cuillère à soupe de lait" with unit cs reads "1 c. à s. cuillère à soupe de lait".
_SPOON = re.compile(
    r"^((cuill?(è|e)res?|cuil\.?|c\.)\s*(à|a)\s*(soupe|caf(é|e)|s\.?|c\.?)|c\.?\s*(à|a)\.?\s*[sc]\.?|c(à|a)[sc])\s*(de\s+|d['’]\s*)?\b",
    re.IGNORECASE,
)

# Imperial measures, converted the way prompt.md says, but by code: the model mixes up cups and spoons.
_IMPERIAL: list[tuple[re.Pattern[str], float, Unit]] = [
    (re.compile(r"\bfl\.?\s*oz\b", re.I), 30, Unit.ML),
    (re.compile(r"\bcups?\b", re.I), 240, Unit.ML),
    (re.compile(r"\b(oz|ounces?)\b", re.I), 28, Unit.G),
    (re.compile(r"\b(lbs?|pounds?)\b", re.I), 450, Unit.G),
]
# "2 1/4", "3/4", "2.5", "1½": a fraction is tried first, or "3/4" would read as 3.
_FRACTION = re.compile(r"^\s*(?:(\d+)\s+)?(\d+)\s*/\s*(\d+)")
_DECIMAL = re.compile(r"^\s*(\d+(?:[.,]\d+)?)?\s*([½¼¾⅓⅔])?")
_VULGAR = {"½": 0.5, "¼": 0.25, "¾": 0.75, "⅓": 1 / 3, "⅔": 2 / 3}


def _amount(written: str) -> float:
    if fraction := _FRACTION.match(written):
        whole, num, den = fraction.groups()
        return (int(whole) if whole else 0) + (int(num) / int(den) if int(den) else 0)
    whole, vulgar = _DECIMAL.match(written).groups()  # type: ignore[union-attr]
    return (float(whole.replace(",", ".")) if whole else 0.0) + (_VULGAR[vulgar] if vulgar else 0.0)


def _imperial(written: str | None) -> tuple[float, Unit] | None:
    """"2 1/4 cups" → (540, ml); None when it isn't an imperial measure with a readable amount."""
    if not written:
        return None
    for pattern, factor, unit in _IMPERIAL:
        if not pattern.search(written):
            continue
        amount = _amount(written)
        return (round(amount * factor), unit) if amount else None
    return None


def _measure(i: Ingredient) -> tuple[float, Unit]:
    return _imperial(i.written) or (i.quantity, i.unit)


def _label(name: str, unit: Unit) -> str:
    """The app lists ingredients in lower case ("200 g farine"), acronyms aside, without a repeated spoon."""
    if unit in (Unit.TEASPOON, Unit.TABLESPOON):
        name = _SPOON.sub("", name).strip() or name
    if len(name) > 1 and name[1].isupper():
        return name
    return name[:1].lower() + name[1:]


def _ingredient(i: Ingredient) -> tuple[int | float | None, str, str]:
    quantity, unit = _measure(i)
    return (_number(quantity) if i.stated else None, APP_UNIT[unit], _label(i.name, unit))


def _quoted(quote: str | None, source: str) -> bool:
    def norm(s: str) -> str:
        return " ".join(s.lower().split())

    return bool(quote) and norm(quote or "") in norm(source)


def to_app(extracted: ExtractedRecipe, source: str) -> AppRecipe:
    """Apply the defaults (see prompt.md) and map onto the app's recipe fields."""
    parts = (extracted.preparation_time, extracted.cooking_time, extracted.resting_time)
    stated_total = extracted.total_time or sum(t or 0 for t in parts)
    total = stated_total or extracted.estimated_total_time or 20
    people = extracted.people if extracted.people and _quoted(extracted.people_quote, source) else None
    return AppRecipe(
        title=extracted.title,
        note=extracted.description.strip(),
        type=extracted.kind,
        diets=list(dict.fromkeys(extracted.diets)),
        tools=list(dict.fromkeys(extracted.tools)),
        time=max(1, total),
        serves=people or DEFAULT_PEOPLE,
        ingredients=[_ingredient(i) for i in extracted.ingredients],
        steps=[(step, int(m.group(1)) if (m := _TIMER.search(step)) else 0) for step in extracted.steps],
        guessed=Guessed(type=True, diets=True, tools=True, time=not stated_total, serves=people is None),
    )
```

### `reader/mistral.py`: the calls

```python
"""Mistral calls: photo pages → text (OCR), then text → `AppRecipe` (chat with a JSON schema).

Same two steps as MyDietEnligneHelpers (`mdel.ocr`, `mdel.extract`): OCR with
`mistral-ocr-latest`, structuring with `mistral-large-2512` (pinned) at temperature 0, one retry that
shows the model its validation error.
"""

import re
from importlib.resources import files
from types import TracebackType
from typing import Any, Self

import httpx
from pydantic import ValidationError

from reader.schema import AppRecipe, ExtractedRecipe, to_app

MISTRAL_API = "https://api.mistral.ai/v1"
OCR_MODEL = "mistral-ocr-latest"
# Small loses content and mixes up quantities on real cookbook pages.
# Pinned: "-latest" aliases move without notice (mistral-large-latest became the reasoning model
# mistral-large-4 in late 2026). Re-run tests/live_check.py on real photos before changing it.
CHAT_MODEL = "mistral-large-2512"
_IMAGE_REF = re.compile(r"!\[[^\]]*\]\([^)]*\)\n?")

_RULES = files("reader").joinpath("prompt.md").read_text(encoding="utf8")
SYSTEM_PROMPT = (
    "Tu convertis une recette en texte libre (le plus souvent issue d'un OCR de photo) "
    "en JSON structuré. Réponds uniquement avec le JSON demandé, en suivant strictement "
    "ces règles :\n\n" + _RULES
)


def _text_of(content: object) -> str:
    """The answer's text: a plain string, or (reasoning models) the "text" chunks without the "thinking" ones."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        texts = [c["text"] for c in content if isinstance(c, dict) and c.get("type") == "text" and isinstance(c.get("text"), str)]
        if texts:
            return "".join(texts)
    raise ReaderError(f"unexpected Mistral content: {content!r:.300}")


class ReaderError(Exception):
    """Mistral failed, or what came back is not a recipe."""


class NoRecipeError(ReaderError):
    """The photo has no readable text, or the text holds no recipe."""


class Mistral:
    def __init__(self, api_key: str, timeout: float = 90.0) -> None:
        self._http = httpx.Client(base_url=MISTRAL_API, headers={"Authorization": f"Bearer {api_key}"}, timeout=timeout)

    def read_pages(self, pages: list[str]) -> str:
        """Markdown text of every page (JPEG data URLs or bare base64), in order."""
        texts: list[str] = []
        for page in pages:
            url = page if page.startswith("data:") else f"data:image/jpeg;base64,{page}"
            response = self._post("/ocr", {"model": OCR_MODEL, "document": {"type": "image_url", "image_url": url}})
            try:
                texts += [_IMAGE_REF.sub("", str(p["markdown"])).strip() for p in response["pages"]]
            except (KeyError, TypeError) as exc:
                raise ReaderError(f"unexpected OCR response: {str(response)[:300]}") from exc
        text = "\n\n".join(t for t in texts if t).strip()
        if not text:
            raise NoRecipeError("no text found on the photo")
        return text

    def structure(self, text: str) -> AppRecipe:
        """The recipe in `text`; one retry with the validation error if the JSON is invalid."""
        messages: list[dict[str, str]] = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": text},
        ]
        answer = self._complete(messages)
        try:
            return to_app(ExtractedRecipe.model_validate_json(answer), text)
        except ValidationError as exc:
            messages += [
                {"role": "assistant", "content": answer},
                {"role": "user", "content": f"Ce JSON est invalide :\n{exc}\nCorrige-le."},
            ]
        answer = self._complete(messages)
        try:
            return to_app(ExtractedRecipe.model_validate_json(answer), text)
        except ValidationError as exc:
            raise NoRecipeError(f"no recipe in the text: {exc}") from exc

    def _complete(self, messages: list[dict[str, str]]) -> str:
        body: dict[str, Any] = {
            "model": CHAT_MODEL,
            "temperature": 0,
            "messages": messages,
            "response_format": {
                "type": "json_schema",
                "json_schema": {"name": "recipe", "schema": ExtractedRecipe.model_json_schema()},
            },
        }
        data = self._post("/chat/completions", body)
        try:
            content = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ReaderError(f"unexpected Mistral response: {str(data)[:300]}") from exc
        return _text_of(content)

    def _post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        try:
            response = self._http.post(path, json=body)
        except httpx.HTTPError as exc:
            raise ReaderError(f"Mistral request failed: {exc}") from exc
        if response.status_code != 200:
            raise ReaderError(f"Mistral {response.status_code}: {response.text[:300]}")
        data = response.json()
        if not isinstance(data, dict):
            raise ReaderError(f"unexpected Mistral response: {response.text[:300]}")
        return data

    def close(self) -> None:
        self._http.close()

    def __enter__(self) -> Self:
        return self

    def __exit__(self, exc_type: type[BaseException] | None, exc: BaseException | None, tb: TracebackType | None) -> None:
        self.close()
```

Python 3.12, `pydantic>=2.9`, `httpx>=0.27`. Wow Miam runs it in a Firebase Cloud Function
(`cloud/functions/main.py`), which adds auth, a daily limit per user and input size limits
(40 000 characters of text at most).

## 9. Example on web-page text

Input: a typical recipe page as text, with navigation, ads, ratings, related recipes and comments.

```text
Accueil > Recettes > Desserts > Gâteaux
Newsletter | Connexion | Mes favoris
PUBLICITÉ
Gâteau au yaourt moelleux de mamie
Le classique des goûters, prêt en un rien de temps. Les enfants adorent le faire avec vous !
★★★★★ 4,8 (2 314 avis)
Préparation : 10 min   Cuisson : 35 min   Pour 6 personnes   Facile
Ingrédients
1 pot de yaourt nature
2 pots de sucre
3 pots de farine
3 oeufs
1/2 pot d'huile de tournesol
1 sachet de levure chimique
1 pincée de sel
Préparation
Préchauffez le four à 180°C. Beurrez un moule à manqué.
Dans un saladier, mélangez le yaourt, le sucre et les oeufs. Ajoutez la farine, la levure et le sel, puis l'huile.
Versez la pâte dans le moule et enfournez pour 35 min. Vérifiez la cuisson avec la pointe d'un couteau.
Vous aimerez aussi : Gâteau au chocolat, Quatre-quarts
Commentaires (128)
Julie : j'ajoute un zeste de citron, top !
© 2026 MonSiteDeRecettes — Mentions légales
```

Model output (`ExtractedRecipe`, 12.2 s with `mistral-large-2512`):

```json
{
  "title": "Gâteau au yaourt moelleux de mamie",
  "description": "Le classique des goûters, prêt en un rien de temps. Les enfants adorent le faire avec vous !",
  "people_quote": "Pour 6 personnes",
  "people": 6,
  "preparation_time": 10,
  "cooking_time": 35,
  "resting_time": null,
  "total_time": null,
  "estimated_total_time": null,
  "ingredients": [
    {
      "name": "Yaourt nature",
      "quantity": 1,
      "unit": "empty",
      "stated": true,
      "written": "1 pot"
    },
    {
      "name": "Sucre",
      "quantity": 2,
      "unit": "empty",
      "stated": true,
      "written": "2 pots"
    },
    {
      "name": "Farine",
      "quantity": 3,
      "unit": "empty",
      "stated": true,
      "written": "3 pots"
    },
    {
      "name": "Oeufs",
      "quantity": 3,
      "unit": "empty",
      "stated": true,
      "written": "3"
    },
    {
      "name": "Huile de tournesol",
      "quantity": 0.5,
      "unit": "empty",
      "stated": true,
      "written": "1/2 pot"
    },
    {
      "name": "Levure chimique",
      "quantity": 1,
      "unit": "empty",
      "stated": true,
      "written": "1 sachet"
    },
    {
      "name": "Pincée de sel",
      "quantity": 1,
      "unit": "empty",
      "stated": true,
      "written": "1 pincée"
    }
  ],
  "steps": [
    "Préchauffez le four à 180°C. Beurrez un moule à manqué.",
    "Dans un saladier, mélangez le yaourt, le sucre et les oeufs. Ajoutez la farine, la levure et le sel, puis l'huile.",
    "Versez la pâte dans le moule et enfournez pour 35 min. Vérifiez la cuisson avec la pointe d'un couteau."
  ],
  "kind": "Dessert",
  "diets": [
    "Végé"
  ],
  "tools": [
    "Four",
    "Saladier"
  ]
}
```

After `to_app`:

```json
{
  "title": "Gâteau au yaourt moelleux de mamie",
  "note": "Le classique des goûters, prêt en un rien de temps. Les enfants adorent le faire avec vous !",
  "type": "Dessert",
  "diets": ["Végé"],
  "tools": ["Four", "Saladier"],
  "time": 45,
  "serves": 6,
  "ingredients": [
    [1, "", "yaourt nature"],
    [2, "", "sucre"],
    [3, "", "farine"],
    [3, "", "oeufs"],
    [0.5, "", "huile de tournesol"],
    [1, "", "levure chimique"],
    [1, "", "pincée de sel"]
  ],
  "steps": [
    ["Préchauffez le four à 180°C. Beurrez un moule à manqué.", 0],
    ["Dans un saladier, mélangez le yaourt, le sucre et les oeufs. Ajoutez la farine, la levure et le sel, puis l'huile.", 0],
    ["Versez la pâte dans le moule et enfournez pour 35 min. Vérifiez la cuisson avec la pointe d'un couteau.", 35]
  ],
  "guessed": {"type": true, "diets": true, "tools": true, "time": false, "serves": false}
}
```

What it shows:
- The noise is ignored, and the intro sentence becomes `description`.
- Servings and both times are read, with the quote as evidence, so nothing is flagged as a guess
  except the three inferred fields.
- The "35 min" in the last step becomes that step's timer, without becoming a recipe time.
- **Known weakness:** measure words missing from the prompt's list can be dropped. Here, "1 pot de
  yaourt" came back as `{name: "Yaourt nature", unit: empty}` instead of "Pot de yaourt nature", and
  "sachet" was dropped too although it is listed. `written` still holds "1 pot". A code fix would
  put the measure word from `written` back at the start of the name when the unit is `empty` and
  the name doesn't contain it. Wow Miam doesn't do this yet.

## 10. How it was tested, and what broke

- **Unit tests** (`tests/test_reader.py`, pytest + respx mocking the Mistral API): the field
  mapping, guesses, the retry, chunked answers from reasoning models, integer quantities, spoon
  names, imperial conversion. **mypy --strict** on everything.
- **Live check** (`tests/live_check.py`): renders recipe texts as photos and runs the real calls.
  Also run on 5 real photos of increasing difficulty: a printed cookbook page, a pancake card, a
  handwritten notebook, a handwritten tiramisu, and an English recipe in cups.

Failures found on real inputs, each fixed in the prompt or in code. Keep them as test cases:

| Input | Wrong output | Fix |
|---|---|---|
| Chicken curry | Tagged `Végé` | Explicit per-diet checklist in the prompt |
| "sel, poivre" | "1 sel" | `stated: false` |
| "250 g" | `250.0` | Integers kept as integers in code |
| "1 c. à c. café de cannelle" | Spoon repeated in the name | Spoon-word rules in the prompt, regex in code |
| "2¼ cups flour" | Converted to tablespoons | `written` + conversion by code |
| "3/4 cup sugar" | 720 ml (read as 3 cups) | Fraction parsed before the plain number |
| "2 tasses de café" (French) | 480 ml, as if English cups | Only the English "cup" is a cup |
| "1 boîte (500 g égouttés)" | 1 box | A weight given alongside becomes the quantity |
| "1 veine de rhum" (OCR misread) | Kept as is | Fix a misread word when the context makes it certain |
| `mistral-large-latest` moved to a reasoning model | Every call failed | Model pinned, chunked answers parsed |
| Servings drawn as pictograms | Not readable | Default 2, flagged as a guess (accepted limit) |

## 11. Checklist for your app

1. Fetch the page and turn it into clean text (section 2); stop if it is empty.
2. Optional: use schema.org `Recipe` JSON-LD as the source text when the page has it.
3. Call Mistral exactly as in section 3, with the schema (section 4) and the prompt (section 6),
   both adapted to your language and categories.
4. Validate with the pydantic model; one retry with the error; a second failure means "not a recipe".
5. Apply the post-processing (section 7) with the source text, then map to your own shape.
6. Show the result as a draft to check, with inferred fields marked.
7. Before going live, run the cases of section 10 and a few real pages from the sites your users
   save, including some that are not recipes.
