# Recipe text → `Recipe` conventions

How free recipe text (copied from a site, typed, or OCR'd from a photo) maps
onto `mdel.recipe.Recipe`. This file is also the LLM's system prompt: the LLM
fills the fields below (`mdel.extract.ExtractedRecipe`), then code applies
the defaults and computes the final `Recipe`. Test fixtures in
`tests/fixtures/recipes/` hold the final `Recipe` values.

## Source text

- The text may contain noise: OCR fragments from a neighbouring page,
  page numbers, ads, comments, navigation. Ignore everything that is not
  part of this recipe.
- Never summarise or drop content: every ingredient and every instruction of
  the recipe must be in the output.

## Language

Output is always **French** (the site is French): title, ingredient names and
steps are translated if the source is in another language.

## Fields

Only report what the text states. Use `null` for anything not stated —
never guess a time, a difficulty or a number of servings.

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
- `difficulty_quote`: the exact words of the text that state the difficulty
  ("Difficulté : moyenne"), copied character for character; `null` if not
  stated.
- `difficulty`: `EASY` / `MEDIUM` / `HARD` only if stated (facile / moyen /
  difficile); otherwise `null` (the code uses `EASY`).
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

Code then computes the final `Recipe`: `preparation_time` = stated value or
0; `total_time` = stated total, else the sum of the stated preparation,
cooking and resting times, else the estimate; `people` defaults to 2 and
`difficulty` to `EASY`; servings and difficulty whose quote is not found in
the text are replaced by these defaults.

No nutrition data, no "public" flag: those are not part of the model.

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
    fl oz → 30 ml (`ml`). Multiply exactly with these factors, then round
    only to the nearest whole number: 14 oz → 392 g, 2 cups → 480 ml
    (never round to "nice" values like 400 g).
  - dl → `cl` ×10.
  - Fractions and decimals: "1/2" → 0.5, "1 ½" → 1.5, "0,5" → 0.5.
  - Ranges "2-3" / "2 à 3" → the first number (2).
  - Any other measure word (pincée, gousse, tête, poignée, boîte, sachet,
    tranche, verre, botte, brin, feuille…; English: pinch, clove, head,
    handful, can, sachet, slice, bunch, sprig…) → unit `empty`, the word goes into the name:
    "1 pincée de sel" → `{name: "Pincée de sel", quantity: 1, unit: empty}`,
    "2 gousses d'ail" → `{name: "Gousses d'ail", quantity: 2, unit: empty}`.
    The measure word must stay at the start of the name — dropping it
    ("Sel" instead of "Pincée de sel", "Thym" instead of "Brin de thym")
    loses the quantity's meaning.
  - Keep the source's qualifiers in the name ("Tomates bien mûres",
    "Lardons fumés"); only drop preparation notes in parentheses or after a
    comma in English ("diced", "minced").
  - "a pinch of salt" → `{name: "Pincée de sel", quantity: 1, unit: empty}`,
    "1 head of garlic" → `{name: "Tête d'ail", quantity: 1, unit: empty}`.
  - Countable items with no unit: "3 oeufs" → `{name: "Oeufs", quantity: 3, unit: empty}`.
  - No quantity at all ("sel, poivre", "huile pour la poêle") → quantity 1,
    unit `empty`; items listed together on one line become separate
    ingredients ("Sel", "Poivre").

## Steps

- One step per numbered/bulleted step in the source, in order, text kept
  close to the source (translated if needed, fixed obvious OCR typos).
- If the method is a single paragraph, or steps are unnumbered paragraphs,
  split it into one step per distinct action sentence.
- A long "Step one" paragraph stays one step; never shorten it or drop
  sentences from it.
- Headings ("Préparation", "Étape 1") are not steps.
