# Recipe library Delta Specification

## ADDED Requirements

### Requirement: Support alphabetical ordering on library listings

Successful authorized `GET /api/recipes` with `order=alphabetical` SHALL order eligible records case-insensitively by recipe name ascending, with a stable recipe identity tie-breaker, and SHALL return the requested offset page in `recipes` with `updatedAt` and `pagination` (`page`, `limit`, and eligible filtered `total`) without requiring a `historyGeneration` token. An unrecognized non-empty `order` value other than `alphabetical` or `explore` SHALL be rejected with `400 Bad Request`.

#### Scenario: Alphabetical ordering

- **WHEN** an authorized `GET /api/recipes` request succeeds with `order=alphabetical` across eligible ready non-deleted recipes
- **THEN** returned `recipes` are ordered by case-insensitive recipe name ascending with stable ID tie-breaking
- **AND** pagination across pages preserves deterministic alphabetical order without `historyGeneration`

#### Scenario: Invalid order parameter rejected

- **WHEN** an authorized `GET /api/recipes` request supplies an unsupported `order` value
- **THEN** the API responds with `400 Bad Request` indicating allowed values (`alphabetical`, `explore`)

### Requirement: Provide + Add capture trigger and Sort toggle in Recipes header

The `/recipes` top header SHALL replace the `GOTO` toggle with a `+ Add` control (`recipes-add-capture`) styled as the single Hearth primary creation action (`>= 48 × 48 CSS px`) that navigates to `/capture?returnTo=/recipes`, and SHALL place a `Sort` toggle (`recipes-sort-toggle`, `>= 48 × 48 CSS px`, `aria-pressed`) directly left of `Filters`. `GOTO` SHALL remain in `RecipeFiltersSheet` (`mobile-filter-goto`), reflected in the `Filters` badge.

#### Scenario: Default Alphabetical sort and Smart Sort toggle

- **WHEN** `/recipes` opens with no Smart Sort preference (`browseSortMode` is `'alphabetical'` or unset)
- **THEN** the `Sort` toggle renders in its inactive A–Z state (`aria-pressed="false"`, `ArrowDownAZ` icon) and the whole recipes list is requested in alphabetical order (`order=alphabetical`)
- **WHEN** the user activates the `Sort` toggle
- **THEN** `aria-pressed` becomes `"true"` with the `Sparkles` icon and Garden tonal styling, the whole recipes list re-fetches with `order=explore`, and the selected member's `browseSortMode` preference is saved as `'smart'`

#### Scenario: + Add opens Capture with Recipes return target

- **WHEN** the user activates `+ Add` in the `/recipes` header
- **THEN** the application navigates to `/capture?returnTo=/recipes`

#### Scenario: 320px narrow French reflow and High Contrast AAA

- **WHEN** `/recipes` is rendered at `320px` width in French or under `data-contrast="high"`
- **THEN** the header wraps cleanly into two grouped clusters (Row 1: `Search`, `Sort`, `Filters`; Row 2: `+ Add`, `Stack/List`, `Recycle Bin`) with zero horizontal overflow, `>= 48 × 48 CSS px` targets, and WCAG 2.2 AA/AAA contrast

## MODIFIED Requirements

### Requirement: Request list pages for the selected library filter

In the Explore/Recipes collection, in list presentation the library SHALL request `GET /api/recipes` with `order=explore` when the member's resolved `browseSortMode` is `'smart'` and `order=alphabetical` otherwise (default), limit `12`, and the current All/Discovery filter (`discoverableOnly=false` or `true`). After successful summary retrieval, entry into list presentation, changing All/Discovery, or changing sort mode SHALL request page 1.

#### Scenario: Load the All list

- **WHEN** list presentation loads with the initial All filter and its preceding summary request succeeds
- **THEN** it requests page 1 with the active sort ordering (`alphabetical` by default), limit 12 and `discoverableOnly=false`

#### Scenario: Change to Discovery

- **WHEN** a person changes All to Discovery in list presentation and the preceding summary request succeeds
- **THEN** it requests page 1 with the active sort ordering (`alphabetical` by default), limit 12 and `discoverableOnly=true`

#### Scenario: Load list with default Alphabetical sort

- **WHEN** `/recipes` loads in list presentation for a member whose `browseSortMode` is `'alphabetical'` (or unset)
- **THEN** it requests page 1 with `order=alphabetical`, limit `12`, and `discoverableOnly=false`

#### Scenario: Load list with saved Smart Sort

- **WHEN** `/recipes` loads for a member whose saved `browseSortMode` is `'smart'`
- **THEN** it requests page 1 with `order=explore` and renders the `Sort` toggle active (`aria-pressed="true"`)
