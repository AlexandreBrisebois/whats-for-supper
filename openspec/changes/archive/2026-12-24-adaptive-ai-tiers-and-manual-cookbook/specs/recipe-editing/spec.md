## ADDED Requirements

### Requirement: Support vegetarian toggle and deterministic human ingredient linking

`UpdateRecipeDto` and the Recipe Detail editor SHALL expose an `isVegetarian` toggle. Saving human-entered ingredients SHALL run deterministic `FoodVocabularyDefinitions.Resolve` on `shopping.name` to populate `foodId` when matched while preserving custom unmatched names.

#### Scenario: Manual vegetarian recipe appears under Vegetarian filter

- **WHEN** a member toggles `Vegetarian` on in Recipe Detail Edit Mode and saves
- **THEN** `PATCH /api/recipes/{id}` persists `isVegetarian = true` and the recipe matches the `Vegetarian` filter

#### Scenario: Human-entered garlic links to canonical food vocabulary

- **WHEN** a member saves a manual ingredient with `shopping.name = "garlic"`
- **THEN** `FoodMappingQualification` resolves the canonical `foodId` so it merges with shared/AI recipes in groceries

### Requirement: Offer non-destructive on-demand AI gap-fill

When `aiStatus` is `active`, Recipe Detail SHALL offer `Fill in missing details` (`POST /api/recipes/{id}/ai-fill` mode `fill_missing`) and `Re-read from original` with confirmation unless the recipe is already ready, has its core details populated, and has both `indexStatus = 'ready'` and `embeddingStatus = 'ready'`. Gap-fill SHALL populate only empty fields, ingredients, or steps without overwriting manual edits, notes, ratings, or `heroSource = 'user'`.

#### Scenario: Fill in missing details preserves manual notes and user hero

- **WHEN** a member triggers `Fill in missing details` on a manual recipe with notes and a user dish photo
- **THEN** empty ingredients/steps are populated while existing notes, rating, and `heroSource = 'user'` are preserved

#### Scenario: Fully processed and vector-indexed recipe hides AI upgrade actions

- **WHEN** `aiStatus` is `active` and a ready recipe has populated details, `indexStatus = 'ready'`, and `embeddingStatus = 'ready'`
- **THEN** Recipe Detail hides `Fill in missing details` and `Re-read from original`
