# Recipe text → `Recipe` conventions

The rules live in [`src/mdel/prompts/recipe_extraction.md`](../src/mdel/prompts/recipe_extraction.md):
that file is both the spec and the system prompt sent to Mistral, so they
cannot drift apart. Test fixtures in `tests/fixtures/recipes/` follow it.
