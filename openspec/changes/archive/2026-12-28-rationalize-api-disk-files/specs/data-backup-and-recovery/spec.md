# Spec Delta

## ADDED Requirements

### Requirement: Publish operational sync bundle atomically and prune retired root artifacts

Operational `sync-to-disk` SHALL stage `sync/household-state.json`, `sync/weekly-plans.jsonl`, `sync/ingredient-categories.csv`, `sync/weekly-household-interest.jsonl`, and `sync/search-embeddings.jsonl` together and publish `sync/` atomically before removing retired loose root files, live per-recipe `search.index.json` sidecars, and default `workflows/*.yaml` copies. `sync-from-disk` SHALL read `sync/` exclusively without reading retired root files.

#### Scenario: Atomic sync bundle publication cleans up retired artifacts

- **WHEN** `sync-to-disk` completes in a `DATA_ROOT` containing legacy root JSON/CSV sync files, live `recipes/{id}/search.index.json` sidecars, or default `workflows/*.yaml` copies
- **THEN** `DATA_ROOT/sync/` contains the five current sync artifacts from one consistent snapshot and the retired root files, live recipe search sidecars, and default workflow copies are removed only after `sync/` is published

#### Scenario: Interrupted sync staging preserves prior published bundle

- **WHEN** `sync-to-disk` fails or cancels while staging files before atomic directory publication
- **THEN** any previously published `DATA_ROOT/sync/` bundle and legacy files remain intact without half-written replacements

## MODIFIED Requirements

### Requirement: Append missing member identities to the member export

Operational disk sync (`sync-to-disk`) SHALL replace the `members` collection in `sync/household-state.json` with current members and their current supported preferences, including an empty array when there are no members.

#### Scenario: New member identity

- **WHEN** the database contains a member ID absent from the previous sync bundle
- **THEN** `sync-to-disk` includes that current member in `sync/household-state.json`

#### Scenario: Repeated identity

- **WHEN** a current member changes name or preferences
- **THEN** `sync-to-disk` replaces the old values with the current values

#### Scenario: Removed member

- **WHEN** a previously exported member no longer exists
- **THEN** the next `sync-to-disk` omits that identity, including writing an empty array after the last member is removed

### Requirement: Refresh metadata while retaining existing recipe content

For an included recipe, export SHALL ensure `recipe.info` and strict `https://schema.org/Recipe` v3 JSON-LD `recipe.json` (`@context: "https://schema.org/"`, `@type: "Recipe"`) reflect current supported database content, omitting retired health, dietary, balance, and legacy fields while skipping disk rewrites when existing file bytes already match. Actual `original/*`, PDF/page, and `hero.webp` media SHALL remain untouched.

#### Scenario: Existing recipe content

- **WHEN** an included recipe already has `recipe.json` whose bytes differ from current database content
- **THEN** export atomically replaces stale content with a current strict `https://schema.org/Recipe` v3 document

#### Scenario: Unchanged recipe metadata and content

- **WHEN** an included recipe's existing `recipe.info` and `recipe.json` bytes already match the serialized current projection
- **THEN** `sync-to-disk` skips rewriting those files and preserves their existing filesystem modification timestamps

#### Scenario: New recipe content

- **WHEN** `recipe.json` is absent and ingredients are present
- **THEN** export creates a serialized strict `https://schema.org/Recipe` v3 document

#### Scenario: Metadata refresh

- **WHEN** an included recipe has changed notes or rating
- **THEN** export updates those fields in `recipe.info` without leaking personal notes into `recipe.json`

#### Scenario: Cleared content

- **WHEN** an included recipe has cleared ingredients or raw metadata since its previous export
- **THEN** the new `https://schema.org/Recipe` file represents the cleared values and cannot replay the old values

#### Scenario: Repeated current-content round trip

- **WHEN** a `https://schema.org/Recipe` v3 export is restored and exported repeatedly
- **THEN** supported recipe content remains unchanged as strict Schema.org v3 JSON-LD without wrapping, `canonical_*` tokens, or random GUID drift

### Requirement: Write nonempty plan and calendar exports

Operational `sync-to-disk` SHALL write `sync/weekly-plans.jsonl` (one weekly plan record per line, preserving represented grocery state, items, checked baselines, and demand evidence) and replace `calendarEvents` (with nested `dishes`) and `hostingOccasions` (with nested `guestTokens`) in `sync/household-state.json`, writing explicit empty collections when tables are empty.

#### Scenario: Nonempty planning state

- **WHEN** weekly plans, multi-dish or non-cooking calendar events, and hosting occasions with guest tokens exist
- **THEN** export writes `sync/weekly-plans.jsonl` and nested `calendarEvents` and `hostingOccasions` in `sync/household-state.json` preserving grocery, dish, non-cooking, and guest-token fields

#### Scenario: Cleared planning state

- **WHEN** a planning or hosting table is empty after a previous nonempty export
- **THEN** `sync/weekly-plans.jsonl` becomes zero lines (when no plans exist) and the corresponding array in `sync/household-state.json` becomes empty

### Requirement: Replace the ingredient category export

Operational `sync-to-disk` SHALL write `sync/ingredient-categories.csv` with the header `normalized_key,grocery_section,confidence,source,created_at` and one row per category. Fields containing commas, quotes or line breaks SHALL be quoted with doubled internal quotes, and numeric values SHALL use invariant culture.

#### Scenario: Empty categories

- **WHEN** there are no ingredient categories
- **THEN** export writes `sync/ingredient-categories.csv` as a header-only file

#### Scenario: Comma in category key

- **WHEN** a category key contains a comma
- **THEN** its CSV field is quoted

#### Scenario: Repeated export

- **WHEN** a previous category export exists
- **THEN** the next export replaces its rows rather than appending

#### Scenario: Decimal-comma culture

- **WHEN** export runs under a culture using decimal commas
- **THEN** confidence is still serialized using a decimal point

### Requirement: Merge members by exported identity

Restore SHALL add member IDs absent from the database and update existing members' name, browse view mode, browse sort mode, and preferred language from the `members` collection in `sync/household-state.json`. It SHALL create placeholder members for missing `AddedBy` identities referenced by successfully loaded recipes.

#### Scenario: Existing member

- **WHEN** a readable `sync/household-state.json` contains an existing database member ID
- **THEN** restore updates its represented preferences and name

#### Scenario: Missing attribution member

- **WHEN** a successfully loaded recipe refers to an absent member ID
- **THEN** restore creates that ID with a Recovered Member name prefix

### Requirement: Merge planning files and initialize missing event weeks

Restore SHALL stream `sync/weekly-plans.jsonl` and upsert readable weekly plans, calendar events (with nested `dishes`), and hosting occasions (with nested `guestTokens`) from `sync/household-state.json` by ID, retain recipe-free events, and skip meal events whose dish recipes are all unavailable. For calendar weeks lacking a weekly plan, it SHALL create a Locked plan for that week's Monday.

#### Scenario: Grocery plan state

- **WHEN** a readable weekly plan record in `sync/weekly-plans.jsonl` contains `groceryState`, `groceryItems`, `groceryCheckedDemandBaselines`, and `groceryDemandEvidence`
- **THEN** restore preserves those represented values

#### Scenario: Recipe-free legacy event

- **WHEN** a readable calendar event has empty `dishes` and non-cooking fields (or null legacy non-cooking fields) and is not marked prepared
- **THEN** restore retains its status and non-cooking fields

#### Scenario: Missing linked recipe

- **WHEN** all nested `dishes` on a calendar event refer to unavailable recipes
- **THEN** restore skips the event

#### Scenario: Missing event week

- **WHEN** a restored event belongs to a week with no plan
- **THEN** restore initializes a Locked weekly plan for that Monday

### Requirement: Merge category rows and skip invalid rows

Restore SHALL skip an absent `sync/ingredient-categories.csv`. For present files it SHALL stream logical CSV records including quoted multiline fields and upsert rows by normalized key when at least five fields, nonblank key/section, parseable confidence and timestamp are present; malformed rows SHALL be logged and skipped.

#### Scenario: Valid category update

- **WHEN** a valid CSV row names an existing key
- **THEN** restore updates section, confidence and source without duplicating the key

#### Scenario: Malformed row among valid rows

- **WHEN** a CSV contains a row with missing fields and a valid category row
- **THEN** restore skips the malformed row and upserts the valid row

#### Scenario: Absent CSV

- **WHEN** `sync/ingredient-categories.csv` is absent
- **THEN** restore continues without category import

#### Scenario: Multiline field

- **WHEN** an exported category has embedded newlines, commas and quotes
- **THEN** merge restore reconstructs the field without splitting it into separate records

### Requirement: Replace the active report export even when empty

Operational `sync-to-disk` SHALL replace `recipeImportReports` in `sync/household-state.json` with current report projections, including reasons, note, status, attribution, timestamps and attempt diagnostics, and SHALL write an empty array when no reports remain.

#### Scenario: Reported content

- **WHEN** active reports include duplicate and content reasons
- **THEN** export retains their reasons and note in `sync/household-state.json`

#### Scenario: Resolved reports

- **WHEN** reports were removed before a later export
- **THEN** the later `recipeImportReports` array in `sync/household-state.json` is empty

### Requirement: Tolerate absent or unreadable report artifacts

Restore SHALL skip an omitted `recipeImportReports` collection in `sync/household-state.json` and SHALL log and count `sync/household-state.json` parse or I/O read failures without throwing unhandled exceptions.

#### Scenario: Legacy export

- **WHEN** `sync/household-state.json` omits `recipeImportReports`
- **THEN** restore continues without report import

#### Scenario: Invalid report JSON

- **WHEN** `sync/household-state.json` cannot be parsed as valid JSON
- **THEN** restore logs and counts the failure without importing malformed report records

### Requirement: Export ready search documents as sidecars

Operational `sync-to-disk` SHALL stream ready search documents joined to non-deleted recipes into `sync/search-embeddings.jsonl` (one JSON record per recipe without writing live `recipes/{id}/search.index.json` files), rebuilding source fingerprints from current recipe facts. Reusable embedding status SHALL require ready embedding status and matching stored source and embedding fingerprints.

#### Scenario: Ready search document

- **WHEN** a visible recipe has an index-ready search document
- **THEN** `sync-to-disk` writes schema version, recipe identity, model, version, embedding status, fingerprints, and vector in `sync/search-embeddings.jsonl`

#### Scenario: Non-ready document

- **WHEN** a recipe has only a pending or failed search document
- **THEN** `sync-to-disk` omits that recipe from `sync/search-embeddings.jsonl`

#### Scenario: Changed source

- **WHEN** the stored embedding fingerprint differs from current recipe facts
- **THEN** the exported record in `sync/search-embeddings.jsonl` is marked pending

### Requirement: Rebuild lexical search content during compatible restore

For a `sync/search-embeddings.jsonl` record with the current schema version, restore SHALL rebuild lexical text, metadata and source fingerprint from restored recipe facts and upsert the search document with ready lexical index status. It SHALL not rehydrate stored lexical text or metadata from the sync record.

#### Scenario: Compatible sidecar

- **WHEN** a readable record in `sync/search-embeddings.jsonl` has the current schema
- **THEN** restore writes ready lexical content built from the restored recipe

#### Scenario: Legacy terms

- **WHEN** a restored recipe's current facts differ from obsolete search metadata conventions
- **THEN** restore builds lexical text and metadata strictly from the current recipe-derived projection

### Requirement: Qualify embedding reuse separately from lexical readiness

Restore SHALL mark a compatible `sync/search-embeddings.jsonl` record's embedding ready only when its model equals the configured `EMBEDDING_MODEL_ID`, its embedding fingerprint matches restored source facts and its embedding status is ready. The default model SHALL be `gemini-embedding-2` when the environment variable is absent.

#### Scenario: Incompatible model

- **WHEN** a current-schema record in `sync/search-embeddings.jsonl` names another embedding model
- **THEN** restore retains ready lexical content while marking embedding pending

#### Scenario: Matching embedding

- **WHEN** a current-schema record has the configured model, matching fingerprint and ready embedding status
- **THEN** restore marks the embedding ready under those compatibility checks

### Requirement: Mark missing or obsolete sidecars pending

When a restored recipe has no entry in `sync/search-embeddings.jsonl` (or `sync/search-embeddings.jsonl` is absent) or its record schema differs from the current schema, restore SHALL upsert pending lexical and embedding status for that recipe.

#### Scenario: Missing sidecar

- **WHEN** a recipe was reconstructed without a matching record in `sync/search-embeddings.jsonl`
- **THEN** restore marks its search document pending

#### Scenario: Obsolete schema

- **WHEN** a readable record in `sync/search-embeddings.jsonl` has an incompatible schema version
- **THEN** restore marks its search document pending

### Requirement: Export complete aggregate history without voter data

Operational `sync-to-disk` SHALL write `sync/weekly-household-interest.jsonl` as a versioned, complete aggregate-history stream (header line with version and history generation followed by one JSON row per record, or header-only when empty), preserving recipe/week keys, counts and selection snapshots without historical voter fields.

#### Scenario: Export after touched zero

- **WHEN** a row was removed by a zero-like revote before export
- **THEN** `sync/weekly-household-interest.jsonl` omits it and cannot leave an older nonempty artifact masquerading as current

#### Scenario: Concurrent export and close

- **WHEN** history changes while export runs
- **THEN** `sync/weekly-household-interest.jsonl` represents one committed generation, never a partially applied close

### Requirement: Export complete grocery-extra history

Operational `sync-to-disk` SHALL replace `groceryExtras` in `sync/household-state.json` with every retained extra occurrence and its stable identity, lineage, absolute week, snapshotted name, creation name, section, checked state, removal state, version, and timestamps. An empty source SHALL write an explicit empty occurrences array.

#### Scenario: Extra history exists

- **WHEN** extras span several weekly snapshots with different names, categories, and checked states
- **THEN** export writes each retained occurrence and its lineage in `sync/household-state.json` without collapsing rows by name

#### Scenario: Extras were cleared

- **WHEN** no retained extra occurrences remain after a previous nonempty export
- **THEN** the next export writes an empty `groceryExtras.occurrences` collection

### Requirement: Merge grocery-extra history by stable occurrence identity

Ordinary restore SHALL accept a supported `groceryExtras` section in `sync/household-state.json` and upsert occurrences by stable identity while preserving represented lineage and weekly snapshot state. It SHALL reject invalid lineage, week, section, or version records without creating partial phantom history.

#### Scenario: Restore existing and missing occurrences

- **WHEN** a valid `groceryExtras` section contains one existing occurrence and one absent occurrence
- **THEN** restore updates the represented fields of the existing identity and adds the absent identity without name-based merging

#### Scenario: Invalid lineage reference

- **WHEN** an occurrence references an invalid or inconsistent lineage predecessor
- **THEN** that invalid history is reported and is not partially applied as a new outstanding extra

#### Scenario: Repeat restore

- **WHEN** the same valid sync bundle is restored twice
- **THEN** occurrence membership and lineage remain identical rather than duplicating weekly snapshots

### Requirement: Tolerate absent legacy grocery-extra artifacts

Ordinary merge restore SHALL treat an omitted `groceryExtras` section in `sync/household-state.json` as absent and preserve existing destination extras. An invalid or unsupported present `groceryExtras` section SHALL be reported and skipped without treating it as an explicit empty collection.

#### Scenario: Legacy export omits extras

- **WHEN** an ordinary restore has no `groceryExtras` section in `sync/household-state.json`
- **THEN** existing destination extra history remains unchanged

#### Scenario: Explicit empty artifact

- **WHEN** a supported `groceryExtras` section contains an explicit empty occurrences array
- **THEN** ordinary merge adds or updates no occurrences and does not infer deletion of destination-only history

#### Scenario: Unreadable artifact

- **WHEN** the `groceryExtras` section has an unsupported version or invalid fields
- **THEN** restore reports the artifact failure without replacing destination extras

### Requirement: Export serving intent independently of recipe quantities

Operational `sync-to-disk` SHALL replace `supperServings` in `sync/household-state.json` with a versioned section containing the explicitly configured household default or null and all retained date overrides, inherited snapshots, concurrency versions and timestamps. An empty days collection SHALL replace older exported dates, and recipe exports SHALL retain their original basis and ingredient quantities.

#### Scenario: Export six on an empty date

- **WHEN** a future empty Saturday has override six and the household default is four
- **THEN** `sync/household-state.json` retains both facts independently of calendar recipe entries and recipe amounts
