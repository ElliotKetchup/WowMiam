# madietenligne.fr recipe API

Reverse-engineered from `/js/bo/recipes.js` (v6.5.1, a Backbone app with
`urlRoot: '/mes-recettes'`), `/template/recipe.html` and one real
create → read → delete round trip (2026-10-17).

All calls need the session cookies (see `mdel.MdelClient`). Every non-GET call
also needs `Origin` / `Referer` headers, otherwise the site answers
`403 {"status":"ko"}`.

## Endpoints

| Method | Path | Body | Response |
|---|---|---|---|
| GET | `/mes-recettes/json` | – | list of the account's recipes |
| GET | `/mes-recettes/{id}` | – | one recipe (format below) |
| POST | `/mes-recettes` | recipe JSON, `"id": null` | `{"id": "7001"}` (id as a **string**) |
| PUT | `/mes-recettes/{id}` | recipe JSON with its id | Backbone update (not tested yet) |
| DELETE | `/mes-recettes/{id}` | – | `{"status": "ok"}` |
| GET | `/mes-recettes/tags` | – | all tags |
| POST | `/mes-recettes/{id}/tags` | `{"tags": [...select2 data]}` | – |
| GET | `/ciqual?q=<text>&limit=10` | – | Ciqual food search (nutrition per 100 g) |
| POST | `/mes-recettes/image` | upload | recipe/step picture upload (not tested yet) |

POST/PUT also send `Content-Type: application/json` and
`X-Requested-With: XMLHttpRequest`, like the site's own calls.

## Recipe JSON

```json
{
  "id": null,
  "title": "Soupe de carottes",
  "description": "",
  "picture": null,
  "total_time": 20,
  "preparation_time": 10,
  "difficulty": "MEDIUM",
  "people": 2,
  "public": 0,
  "image_host": null,
  "ciqual": {
    "kcal": 0, "proteines": 0, "glucides": 0, "lipides": 0, "fibres": 0,
    "calcium": 0, "fer": 0, "magnesium": 0, "phosphore": 0, "potassium": 0,
    "sodium": 0, "vitamine_c": 0, "ag_satures": 0, "sucres": 0,
    "foods": []
  },
  "ingredients": [
    {"ing_id": 1, "ing_title": "Carotte", "ing_unit": "g", "ing_quantity": 150.5}
  ],
  "instructions": [
    {"int_id": 1, "int_order": 1, "int_description": "Éplucher les carottes.", "int_picture": null}
  ]
}
```

The server returns the same shape plus `slug` and the real `image_host`.

### Field rules

Enforced by the page before saving (the server may be laxer; don't rely on it):

- `title`: required, max 255 chars.
- `total_time`, `preparation_time`: integer minutes, ≥ 0; **at least one > 0**.
- `difficulty`: `EASY` (Facile) | `MEDIUM` (Moyen) | `HARD` (Difficile).
- `people`: integer ≥ 0 (the page sends it as a string; ints are accepted).
- `public`: `1` = published on the dietitian's public page, `0` = private.
  The page defaults to `1`. **Rule: recipes created by our tools are always
  `0`** — not an option, hard-coded in the payload builder.
- `ingredients`: at least one; each needs a non-empty `ing_title` (≤ 255) and
  `ing_quantity` > 0 (step 0.1, floats kept as-is).
  `ing_id` is a 1-based local index.
- `ing_unit`: `g` | `kg` | `ml` | `cl` | `l` | `cc` (cuillère à café) |
  `cs` (cuillère à soupe) | `empty` (sans unité).
- `instructions`: at least one; each needs a non-empty `int_description`.
  `int_id` is a local index, `int_order` the 1-based step number.
- `picture`, `int_picture`: uploaded image paths or `null`.
- `ciqual`: nutrition totals, computed client-side as the sum of `foods`
  (Ciqual items scaled to their quantity). All zeros with `foods: []` is valid;
  dietitians can fill it later from the site. **Rule: our tools never include
  Ciqual data** — they always send this empty default and never call `/ciqual`.
