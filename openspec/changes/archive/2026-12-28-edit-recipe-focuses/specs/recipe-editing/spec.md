## MODIFIED Requirements

### Requirement: Open initialized recipe-detail field drafts

For successfully loaded library detail, the Settings menu SHALL offer Edit. Edit SHALL open drafts for name, description, ingredient strings, cuisine, meal types, vegetarian status and focuses, initialized from the currently loaded detail. Absent description, ingredients, cuisine and focuses SHALL initialize as empty text, an empty list, empty text and an empty list respectively.

#### Scenario: Edit loaded detail

- **WHEN** a person opens Settings and activates Edit on successfully loaded library detail
- **THEN** the sheet offers initialized name, description, ingredient, cuisine, meal-type, vegetarian and focus fields, Save changes and Cancel

#### Scenario: Initialize meal-type choices

- **WHEN** the person opens Edit
- **THEN** nonempty loaded meal types supply the draft choices
- **AND** if none are loaded, Supper supplies the draft default
- **AND** the offered choices are Breakfast, Brunch, Snack, Lunch, Supper, Sides, Dessert, Appetizer, Beverage, Celebration, Holiday, Tradition and Party

#### Scenario: Initialize focus choices

- **WHEN** the person opens Edit on a recipe with `focuses: ["fish"]` (or `focuses: null` / `[]`)
- **THEN** the Focus chip group pre-selects `fish` (or selects none when `null` / `[]`)
- **AND** the offered choices are Beef (`Bœuf`), Poultry (`Volaille`), Pork (`Porc`), Fish (`Poisson`) and Pasta (`Pâtes`)

### Requirement: Submit normalized detail fields for the loaded recipe

Activating enabled Save changes SHALL request PATCH `/api/recipes/{id}` for the loaded recipe's ID with the draft fields. Name, description and ingredient strings SHALL be trimmed; empty ingredient strings SHALL be removed in order. Cuisine SHALL be trimmed and submitted only when it differs from the loaded cuisine; clearing a previously set cuisine SHALL submit an empty string. Selected meal types and focuses SHALL be submitted as arrays when edited.

#### Scenario: Submit edited fields

- **WHEN** enabled Save changes is activated for loaded recipe R
- **THEN** PATCH targets R with normalized name, description, ingredients, cuisineType, mealTypes and (when modified or initialized from loaded focuses) focuses rather than a different recipe

#### Scenario: Submit blank optional drafts

- **WHEN** Save changes is activated with blank description, blank cuisine and only blank ingredient rows, with a valid name and meal selection
- **THEN** the submission contains description as an empty string, no cuisineType when none was previously set, and ingredients as an empty array

#### Scenario: Clear a previously set cuisine

- **WHEN** Save changes is activated after blanking a cuisine that was previously set
- **THEN** the submission contains cuisineType as an empty string and the saved detail shows no cuisine

#### Scenario: Explicitly clear all focus tags

- **WHEN** Save changes is activated after deselecting all previously saved focus chips
- **THEN** the submission contains `focuses: []` so the recipe is persisted as having no built-in focuses rather than falling back to keyword heuristics

### Requirement: Apply supplied non-null recipe-detail update fields

For an authorized PATCH of an existing recipe, when persistence and response completion succeed, the API SHALL store supplied non-null name, description, ingredient strings, cuisine, meal types and focuses and update the recipe timestamp, retaining its ID. Omitted or null values for these fields SHALL leave their stored values unchanged. Supplied empty strings or arrays SHALL replace those values.

#### Scenario: Store supplied detail fields

- **WHEN** an authorized PATCH supplies non-null detail fields for an existing recipe and the update succeeds
- **THEN** those values are stored for that ID and its update timestamp is assigned

#### Scenario: Preserve omitted or null values

- **WHEN** an authorized PATCH omits a detail field or supplies null and the update succeeds
- **THEN** that stored field is unchanged, including an existing cuisine or focuses array receiving null

#### Scenario: Replace with empty values

- **WHEN** an authorized PATCH supplies an empty description, an empty cuisine string, empty ingredients, empty meal types or empty focuses and succeeds
- **THEN** each supplied empty value replaces its stored value, with an empty or whitespace cuisine clearing it to no cuisine, storing empty meal types without assigning any retired category field, and storing `[]` for focuses

## ADDED Requirements

### Requirement: Validate and edit recipe focus tags with vegetarian guard

Recipe detail responses SHALL return persisted `focuses` (`string[] | null`). `PATCH /api/recipes/{id}` SHALL reject unknown focus IDs with HTTP 400 and normalize valid IDs (`beef`, `poultry`, `pork`, `fish`, `pasta`). When vegetarian is active, meat and fish focuses SHALL be excluded while `pasta` remains allowed.

#### Scenario: Reject unknown focus identifier

- **WHEN** `PATCH /api/recipes/{id}` supplies an unknown focus value such as `"seafood"` or `"chicken"`
- **THEN** the API returns HTTP 400 without modifying stored recipe data

#### Scenario: Vegetarian toggle disables and clears meat and fish focuses

- **WHEN** the user toggles Vegetarian on in edit mode while `fish` and `pasta` are selected
- **THEN** `fish` is cleared and all meat/fish focus chips (`beef`, `poultry`, `pork`, `fish`) are disabled while `pasta` stays selected and operable

#### Scenario: Server enforces vegetarian guard on save

- **WHEN** `PATCH /api/recipes/{id}` sets `isVegetarian: true` alongside `focuses: ["fish", "pasta"]` (or on an already vegetarian recipe)
- **THEN** the API persists `focuses: ["pasta"]`

#### Scenario: Focus chips follow localization and accessibility standards

- **WHEN** edit mode renders the Focus chip group in English or French
- **THEN** each chip is a toggle button with `aria-pressed`, `>= 48px` touch target, and localized EN/FR labels (`Beef`/`Bœuf`, `Poultry`/`Volaille`, `Pork`/`Porc`, `Fish`/`Poisson`, `Pasta`/`Pâtes`)

### Requirement: Refresh focus search metadata in place without invalidating embeddings

When `PATCH /api/recipes/{id}` updates only `focuses` (with no other search-relevant field changed), the API SHALL sync `recipe.info` and update `recipe_search_documents.search_metadata.focuses` immediately in place while keeping `index_status = "ready"`, `source_fingerprint` unchanged, and any existing `embedding_status = "ready"` intact.

#### Scenario: Focus-only edit preserves ready vector embedding

- **WHEN** a ready recipe with `embedding_status = "ready"` receives `PATCH /api/recipes/{id}` containing only `focuses: ["pork"]`
- **THEN** `recipes.focuses`, `recipe.info`, and `recipe_search_documents.search_metadata.focuses` become `["pork"]`, `embedding_status` remains `"ready"`, and non-AI Focus search reflects the change immediately

#### Scenario: Focus-only edit does not enqueue search re-embedding

- **WHEN** `PATCH /api/recipes/{id}` modifies only `focuses`
- **THEN** no `index-recipe-search` or embedding batch job is enqueued
