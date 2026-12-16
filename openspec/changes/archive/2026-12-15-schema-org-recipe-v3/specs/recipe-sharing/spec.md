# Spec Delta: recipe-sharing

## MODIFIED Requirements

### Requirement: Generate privacy-scrubbed portable export bundle

Authorized GET `/api/recipes/{id}/share` with household access and member context SHALL return a `version: "2.0"` Zero-PII / Zero-AI portable bundle with source `wfs-share`. The bundle SHALL encapsulate compliant Boundary 1 `recipe.json` (with `HowToDirection` bindings), food-vocabulary links, descriptions, classifications, `search.index.json` embeddings, `hero.webp`, and `original/*` (up to five), while scrubbing `addedBy`, `notes`, `rating`, `lastCookedDate`, and `rotation_*`.

#### Scenario: Scrub personal notes and rating

- **WHEN** an authorized export request succeeds for a recipe containing `addedBy`, household `notes`, `rating`, `lastCookedDate`, and `rotationHumanOff: true`
- **THEN** the returned `version: "2.0"` bundle sets `notes`, `rating`, `addedBy`, and `lastCookedDate` to `null` and resets `rotation_*` overrides while omitting internal entity identifiers

#### Scenario: Preserve saved servings basis on export

- **WHEN** an authorized export request succeeds for a recipe with saved `servings` of 4
- **THEN** the returned `version: "2.0"` bundle sets `recipe.servings` to 4 so receiving households retain its portion basis

#### Scenario: Preserve structured instructions and original images up to five

- **WHEN** an authorized export request succeeds for a ready v3 recipe
- **THEN** the `version: "2.0"` bundle encapsulates strict Schema.org v3 `recipe.json` (with `HowToSupply` separation, `HowToSection -> HowToStep -> HowToDirection` bindings), food-vocabulary links, `search.index.json` embeddings, `hero.webp`, and up to five `original/*` assets
- **AND** client file delivery retains the `.txt` (`text/plain`) extension and MIME type for Android native SMS/Messenger share targets

#### Scenario: Wrap flat instruction strings in a default section

- **WHEN** an authorized export request succeeds for a recipe with single-section instructions
- **THEN** the `version: "2.0"` bundle preserves `HowToSection` structure (with default section `"Instructions"` / `"Préparation"` if unnamed)

#### Scenario: Reject export when recipe lacks hero image

- **WHEN** an authorized export request is made for a recipe without a hero image in storage
- **THEN** the API returns 400 Bad Request indicating the recipe must have a hero image before it can be shared

#### Scenario: Reject export when member context header is missing

- **WHEN** a request is made to GET `/api/recipes/{id}/share` without member context
- **THEN** the API returns 400 Bad Request requiring member context

#### Scenario: Reject export when recipe is not found

- **WHEN** an authorized export request is made for a recipe identifier that does not exist
- **THEN** the API returns 404 Not Found

### Requirement: Accept and persist imported recipe bundle into library

Activating "Import recipe" (`accept-bundle-btn`) SHALL submit the `version: "2.0"` bundle with optional importer rating and trimmed notes to POST `/api/recipes/import-bundle`. The API SHALL validate `version: "2.0"`, source `wfs-share`, Boundary 1 `recipe.json`, positive `servings`, max 5 originals, and base64 payloads, reassign colliding IDs, hydrate DB projections with deterministic UUIDv5 IDs and zero AI calls, and return `201 Created`.

#### Scenario: Accept valid bundle and persist ready recipe with importing member attribution

- **WHEN** an authorized import request with a valid `version: "2.0"` bundle payload and optional importer rating and notes succeeds
- **THEN** the API executes zero Gemini chat or embedding calls, persists a new ready recipe attributed to the requesting family member with strict Schema.org v3 `recipe.json`, deterministic UUIDv5 step bindings, food-vocabulary links, `search.index.json` embeddings, `hero.webp`, and `original/*`, records a `duplicate` import report if an active match exists, and returns `201 Created`

#### Scenario: Derive scalable portion facts when importing a bundle with servings and quantified ingredients

- **WHEN** an authorized import request supplies a `version: "2.0"` bundle with `servings: 4` and validated `HowToDirection` bindings
- **THEN** the persisted recipe scales ingredients and step cues immediately in recipe previews, Cook's Mode, and weekly groceries without waiting for background AI workflows

#### Scenario: Reassign recipe identifier when bundle identifier collides with existing entity

- **WHEN** the bundle's recipe identifier already exists in the database
- **THEN** the API generates a new unique identifier for the imported recipe, persists it without overwriting the existing entity, and flags the new recipe with a `duplicate` import report when the existing entity is ready and non-deleted

#### Scenario: Restore optional notes and rating into newly persisted entity

- **WHEN** a valid bundle request supplies notes and a rating entered by the importer
- **THEN** the newly created recipe entity persists those notes and rating values in the database and `recipe.info`

#### Scenario: Reject bundle with unsupported version

- **WHEN** an import request supplies a version string other than `2.0`
- **THEN** the API returns `400 Bad Request` indicating the bundle version is unsupported

#### Scenario: Reject bundle with malformed payload or invalid image base64

- **WHEN** an import request supplies invalid Schema.org v3 content, non-positive servings, more than five original images, or non-base64 image strings
- **THEN** the API returns `400 Bad Request` with an error message describing the violation
