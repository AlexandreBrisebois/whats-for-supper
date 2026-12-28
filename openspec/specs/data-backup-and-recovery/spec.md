# Data backup and recovery Specification

## Purpose

Export and reconstruct retained application data, including report and compatible search sidecars, while preserving current merge, legacy-data and partial-failure boundaries independently of scheduled maintenance.

## Evidence and qualifications (non-normative)

Promoted under DBR-P01 (2026-10-16) from the six reviewed backup/recovery deltas.
The [capability evidence record](https://github.com/AlexandreBrisebois/whats-for-supper/blob/46234524072c1df2ca7f67b40d592559770bd440/docs/openspec-baseline/data-backup-and-recovery.md)
maps every requirement/scenario to BSL-data-backup-and-recovery-001–020. DBR-U01–U08,
U12 and A34 remain intact: source-supported extraction is not runtime qualification,
a complete infrastructure backup or an atomic file/database recovery guarantee.
The changes remain active and unarchived.

## Relocation provenance (non-normative)

The original preamble and qualification records above describe earlier combined-capability checkpoints. Their historical counts, exclusions and lifecycle status remain evidence, not current ownership. All applicable limitations continue to apply after relocation.

- [data-backup-and-recovery evidence record](https://github.com/AlexandreBrisebois/whats-for-supper/blob/46234524072c1df2ca7f67b40d592559770bd440/docs/openspec-baseline/data-backup-and-recovery.md) and [preserved qualification text](../data-backup-and-recovery/spec.md#evidence-and-qualifications-non-normative)

## Capability dependencies (non-normative)

Preserved references to the former combined owners resolve through these current capability links. Each requirement retains its original normative text.

| Capability                                                      | Requirements / scenarios |
| --------------------------------------------------------------- | -----------------------: |
| [recipe-search](../recipe-search/spec.md)                       |                  39 / 90 |
| [search-indexing](../search-indexing/spec.md)                   |                  10 / 19 |
| [data-backup-and-recovery](../data-backup-and-recovery/spec.md) |                  24 / 58 |
| [scheduled-maintenance](../scheduled-maintenance/spec.md)       |                   5 / 14 |

- [Repair derived search state in bounded batches](../search-indexing/spec.md#requirement-repair-derived-search-state-in-bounded-batches)
- [Acknowledge background backfill dispatch separately](../search-indexing/spec.md#requirement-acknowledge-background-backfill-dispatch-separately)
- [Compose maintenance without waiting for launched child completion](../scheduled-maintenance/spec.md#requirement-compose-maintenance-without-waiting-for-launched-child-completion)
- [Represent persisted recipe attribution and readiness](../recipe-library/spec.md#requirement-represent-persisted-recipe-attribution-and-readiness)
- [Authenticate protected API requests independently](../household-identity/spec.md#requirement-authenticate-protected-api-requests-independently)

Shared management-status selection and result projection are owned by [Project the latest selected management result](#requirement-project-the-latest-selected-management-result). Demo-specific snapshot, cron, reset and recurrence diagnostics remain owned by [demo-household](../demo-household/spec.md#requirement-report-snapshot-file-and-cron-diagnostics-with-management-status).

## Requirements

### Requirement: Accept operational disk-sync requests through household access

Operational disk-sync management endpoints SHALL apply the household-identity requirement “Authenticate protected API requests independently”. Successful workflow acceptance SHALL return HTTP 202 with a flat `message` and `taskId` identifying the accepted workflow instance. The retired `POST /api/management/disaster-recovery` route SHALL not be exposed.

#### Scenario: Operational sync-to-disk acceptance

- **WHEN** an authenticated `POST /api/management/sync/to-disk` successfully accepts `sync-to-disk`
- **THEN** the response contains message `"Sync to disk task enqueued."` and the accepted instance identity as `taskId`

#### Scenario: Operational sync-from-disk acceptance

- **WHEN** an authenticated `POST /api/management/sync/from-disk` successfully accepts `sync-from-disk`
- **THEN** the response contains message `"Sync from disk task enqueued."` and the accepted instance identity as `taskId`

#### Scenario: Retired disaster-recovery route rejected

- **WHEN** a caller sends `POST /api/management/disaster-recovery`
- **THEN** the API does not expose the retired route and returns HTTP 404

### Requirement: Keep management acceptance separate from recovery completion

Management acceptance SHALL use the background-processing persisted lifecycle and automatic retry rules. A successful HTTP acceptance SHALL identify accepted work without asserting that export or recovery side effects have completed.

#### Scenario: Accepted work

- **WHEN** a management request returns its accepted instance identity
- **THEN** later workflow/task state remains independently observable through the shared background-processing lifecycle

### Requirement: Project the latest selected management result

`GET /api/management/status` SHALL select the newest created instance among `sync-to-disk`, `sync-from-disk`, `recipes-export`, `recipes-import`, `demo-capture`, and `demo-restore`. When found, it SHALL return its instance identity as `workflowId`, `workflowType`, persisted `status`, `createdAt`, and `updatedAt`, with the most recently updated completed task result that is non-null, or a null result.

#### Scenario: Completed result

- **WHEN** the selected ordinary instance has multiple completed tasks with non-null results
- **THEN** the response result comes from the most recently updated such task

#### Scenario: No completed result

- **WHEN** the selected ordinary instance has no completed task with a non-null result
- **THEN** the response result is null

#### Scenario: Latest management selection

- **WHEN** several selected management workflows exist (including `sync-to-disk`, `sync-from-disk`, `recipes-export`, `recipes-import`, `demo-capture`, or `demo-restore`) and status is read successfully
- **THEN** the newest by `createdAt` is returned even if it differs from the caller's earlier `taskId`

#### Scenario: Completed task result

- **WHEN** the selected instance has completed tasks with stored results
- **THEN** result is taken from the newest updated such task, which can be reschedule rather than restore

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

### Requirement: Select recipes with persisted export payload

For non-deleted recipes, export SHALL write metadata when a retained source PDF exists, or a nonempty name has images or synthesis, or raw metadata, notes or a known rating provides payload. Otherwise it SHALL skip the recipe.

#### Scenario: Ready-shaped recipe

- **WHEN** a non-deleted recipe has a name and positive image count but no metadata, notes or known rating
- **THEN** export writes recipe.info

#### Scenario: Empty placeholder

- **WHEN** a recipe has no source PDF, name, images, synthesis, raw metadata, notes or known rating
- **THEN** export skips its metadata file

#### Scenario: Retained PDF

- **WHEN** a non-deleted unfinished recipe retains source.pdf
- **THEN** export includes its metadata regardless of the ordinary payload test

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

### Requirement: Reconstruct recipes from retained metadata and content

Restore (`task seed` / `POST /api/management/sync/from-disk`) SHALL scan retained recipe IDs, skip IDs with neither `recipe.info` nor `recipe.json`, derive deterministic UUIDv5 `(recipeId, identifier)` keys from `recipe.json` with zero AI calls, and apply `recipe.info` as the primary household metadata.

#### Scenario: Metadata and content

- **WHEN** valid `recipe.info` and strict Schema.org v3 `recipe.json` exist for a recipe ID
- **THEN** restore uses `recipe.info` metadata, reads structured supplies/tools/steps/bindings from `recipe.json`, and projects deterministic UUIDv5 keys into PostgreSQL in `0 ms` with zero AI calls

#### Scenario: No metadata files

- **WHEN** a recipe directory has neither metadata file
- **THEN** restore skips that recipe ID

### Requirement: Merge recipes without replacing unrelated stored state

Restore SHALL add absent recipes or update supported metadata, content, and portion facts for existing IDs (including soft-deleted rows) from `https://schema.org/Recipe` content while keeping deletion markers, attribution, and creation time. Legacy metadata with retired `category` and absent `mealTypes` SHALL populate `mealTypes`; `rotationVersion` 0 `recipe.info` with all-null classification SHALL keep existing classification and rotation state.

#### Scenario: Existing recipe

- **WHEN** a loaded recipe ID already exists in the database (including with structured portion content) with different notes, name, or recipe content
- **THEN** restore updates notes, name, metadata, and derived structured portion content without adding another recipe or rejecting the update as a conflict

#### Scenario: Soft-deleted existing recipe

- **WHEN** a loaded recipe ID is soft-deleted in the database
- **THEN** restore updates its supported fields and derived structured content while retaining its deletion marker

#### Scenario: Database-only recipe

- **WHEN** a database recipe has no loaded disk record
- **THEN** restore leaves that row in place

#### Scenario: Legacy backup with retired category populates meal types

- **WHEN** a restored recipe has empty or absent `mealTypes` on disk and a valid legacy `category` in `recipe.info` or `recipe.json` (such as `"Dinner"`)
- **THEN** restore populates `mealTypes` with the mapped meal-type value (`["Supper"]`) without storing a retired category field

#### Scenario: Unbacked-up metadata without classification facts

- **WHEN** an existing database recipe already has persisted classification or rotation state and its loaded `recipe.info` has `rotationVersion` 0 with all-null `cuisineType`, `mealTypes`, and `isVegetarian` (and no legacy `category` fallback)
- **THEN** restore preserves the existing database classification, vegetarian flag, and rotation state rather than overwriting them with null or default `Unknown` values

### Requirement: Retain unfinished PDF readiness on reconstruction

When source.pdf is retained and recipe.info is read, restore SHALL treat the recipe as pending unless its info explicitly records isReady true. Retained source and page files SHALL remain in the recipe store during metadata reconstruction.

#### Scenario: Named unfinished PDF

- **WHEN** retained source.pdf accompanies valid named info with isReady false
- **THEN** restore keeps database readiness false

#### Scenario: Unnamed pending PDF

- **WHEN** retained source.pdf accompanies matching info without a name and without isReady true
- **THEN** restore permits pending metadata reconstruction

#### Scenario: Ready PDF

- **WHEN** retained source.pdf accompanies valid info with isReady true
- **THEN** restore reconstructs ready metadata without replacing the retained PDF bytes

### Requirement: Count malformed recipe loads without stopping later loads

A recipe-load exception SHALL increment the restore Errors count and skip that record while scanning can continue. A recipe.info ID mismatch or missing name without pending PDF eligibility SHALL be treated as a recipe-load error.

#### Scenario: Invalid current metadata

- **WHEN** recipe.info has no required name and no pending source PDF
- **THEN** restore records a load error and does not queue that record

#### Scenario: Later valid recipe

- **WHEN** an invalid recipe is followed by a valid readable recipe
- **THEN** the later recipe remains eligible for reconstruction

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

### Requirement: Backfill retained finished-dish references

After category recovery, restore SHALL update finished-dish indices from readable recipe.info entries with a nonnegative finishedDishImageIndex and return a backfill count. A backfill exception SHALL be logged and return zero for that phase.

#### Scenario: Nonnegative index

- **WHEN** readable info contains a nonnegative finished-dish index
- **THEN** restore applies that index to the matching stored recipe

#### Scenario: Backfill read failure

- **WHEN** a metadata read throws during finished-dish backfill
- **THEN** the phase returns zero after logging the failure

### Requirement: Replace the active report export even when empty

Operational `sync-to-disk` SHALL replace `recipeImportReports` in `sync/household-state.json` with current report projections, including reasons, note, status, attribution, timestamps and attempt diagnostics, and SHALL write an empty array when no reports remain.

#### Scenario: Reported content

- **WHEN** active reports include duplicate and content reasons
- **THEN** export retains their reasons and note in `sync/household-state.json`

#### Scenario: Resolved reports

- **WHEN** reports were removed before a later export
- **THEN** the later `recipeImportReports` array in `sync/household-state.json` is empty

### Requirement: Restore report dependencies and normalize interrupted work

Restore SHALL skip reports for missing recipes and upsert other reports by recipe ID. Missing member attribution SHALL become null. Reimporting reports SHALL return to Reported with workflow identity, last attempt, reimported time and error cleared.

#### Scenario: Interrupted re-import

- **WHEN** a saved report is Reimporting and its recipe exists
- **THEN** restore yields Reported with prior attempt linkage and diagnostics cleared

#### Scenario: Missing reporter

- **WHEN** a saved report refers to an unavailable reporting member
- **THEN** restore keeps the report with null reportedBy

#### Scenario: Missing recipe

- **WHEN** a report references a recipe absent even when deleted recipes are considered
- **THEN** restore skips that report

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

### Requirement: Restore authoritative history snapshots idempotently

A valid complete history artifact SHALL replace history within its declared household scope after dependencies are resolved. Repeating restore SHALL not accumulate counts. An absent legacy artifact SHALL preserve existing destination history or leave an empty destination empty; an explicit empty artifact SHALL clear the declared scope.

#### Scenario: Repeat restore

- **WHEN** the same snapshot is restored twice
- **THEN** the resulting aggregates and snapshot fields are identical, not doubled

#### Scenario: Absent versus empty

- **WHEN** one restore omits history and another supplies an explicitly empty versioned history artifact
- **THEN** absence preserves destination history; explicit empty replaces it with empty

#### Scenario: Bad artifact

- **WHEN** history version, week key or positive-count validation fails
- **THEN** history replacement is not committed; the management result reports failure rather than treating it as empty

#### Scenario: Missing dependency

- **WHEN** a history artifact references a recipe unavailable after dependency restore
- **THEN** history restore does not create a phantom recipe or partially replace its scope; the failure is reported

#### Scenario: Removed row

- **WHEN** the destination has a stale positive row absent from a valid complete snapshot
- **THEN** successful scoped replacement removes it instead of resurrecting it through merge

#### Scenario: Restore invalidates stale requests

- **WHEN** a complete history snapshot is successfully restored
- **THEN** operational close receipts from the prior restored world cannot mutate a new round, and affected historical continuation generations are invalidated for restart

### Requirement: Distinguish current recipe envelopes from legacy content

Current recipe exports, merge restore, and disk synchronization SHALL accept top-level `https://schema.org/Recipe` JSON documents directly without custom wrapper envelopes, and SHALL reject retired `backupContentVersion` 1 envelopes, retired `wfs-recipe` version 2 envelopes, and unknown wrapper envelopes as recipe-load errors instead of decoding or unwrapping them as recipe content.

#### Scenario: Current recipe envelope

- **WHEN** `recipe.json` is a current top-level `https://schema.org/Recipe` JSON object
- **THEN** restore reads its `recipeIngredient`, `recipeInstructions`, `recipeYield`, and metadata directly without expecting a wrapper envelope

#### Scenario: Disk sync after export

- **WHEN** the disk-sync workflow reads a freshly exported top-level `https://schema.org/Recipe` file
- **THEN** it preserves `recipeInstructions`, `recipeIngredient`, and `recipeYield` and derives structured portion facts directly

#### Scenario: Unsupported content version

- **WHEN** `recipe.json` contains a retired `backupContentVersion` 1 envelope, a retired `wfs-recipe` version 2 envelope, or any other wrapper version envelope
- **THEN** merge restore and disk sync count that recipe as a load error instead of decoding the wrapper or interpreting its envelope as raw content

### Requirement: Online independent exact recovery

The system SHALL provide explicit exact snapshot and restore operations distinct from merge/import, with operator-configured independent storage outside live roots. Snapshots SHALL use `structured_*` and v3 schema dispositions without `canonical_*` keys, containing authoritative row membership, explicit empty collections, complete history, and verified media bytes. Soft-deleted recipes SHALL retain history dependencies; permanently purged recipes and history SHALL be absent.

#### Scenario: Concurrent online snapshot

- **WHEN** an authenticated operator captures a snapshot while requests and workers operate
- **THEN** cooperating writes drain and coordinate for a bounded interval, reads remain available, and the published independent set contains mutually consistent v3 database facts and media
- **AND** timeout or missing media fails capture without replacing a prior complete snapshot

#### Scenario: Online exact restore with preflight

- **WHEN** an operator selects a complete snapshot
- **THEN** all format, v3 schema, membership, relationships, and media integrity are validated in staging before any live change
- **AND** exact publication replaces supported destination facts, invalidates stale rounds/continuations/work, and rebuilds derived state
- **AND** health and recovery status remain available while final publication briefly coordinates household requests

#### Scenario: Interrupted cross-store publication

- **WHEN** interruption occurs around file-generation activation or database commit
- **THEN** recovery selects the complete committed state or restores the complete prior state before household operations resume
- **AND** retry neither duplicates facts/history nor reports an incomplete restore as successful

#### Scenario: Legacy omission is not exact emptiness

- **WHEN** exact restore receives an unsupported version or missing required artifact including history
- **THEN** preflight rejects it without changing live state
- **AND** ordinary merge missing-history preservation remains unchanged; demo baseline compatibility and missing-history behavior follow the demo-household capability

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

### Requirement: Include grocery extras in independent exact recovery

Independent exact snapshot and restore SHALL treat grocery-extra occurrence membership and relationships as authoritative supported database facts. Exact preflight SHALL require and validate that table for the snapshot version before live publication.

#### Scenario: Exact snapshot contains extras

- **WHEN** an online exact snapshot is captured with extra history present
- **THEN** its manifest and table artifacts include every committed grocery-extra occurrence under the same consistent database boundary

#### Scenario: Exact restore replaces extras

- **WHEN** a complete exact snapshot passes preflight and publication succeeds
- **THEN** destination extra membership and weekly history exactly match the snapshot

#### Scenario: Exact snapshot omits required extra membership

- **WHEN** an exact snapshot version requiring grocery extras lacks that table artifact or has invalid lineage
- **THEN** preflight rejects it without changing live state

### Requirement: Preserve recipe servings without extending recipe info

Recipe exports SHALL preserve database servings in `https://schema.org/Recipe` `recipeYield` (retaining matching phrasing when unedited, or null when unset) without adding serving fields to `recipe.info`. Disk sync and merge restore SHALL derive `servings` exclusively from `recipeYield` on top-level `https://schema.org/Recipe` files and SHALL reject retired wrapper envelopes through existing recipe-load failure handling.

#### Scenario: Current export and restore

- **WHEN** a recipe with database `servings` 4 and `recipeYield` `"4 portions"` is exported and restored from `{id}/recipe.json`
- **THEN** `{id}/recipe.json` is top-level `https://schema.org/Recipe`, the database has `servings` 4, ingredients remain retained, and `recipe.info` has no added yield/count field

#### Scenario: Manually corrected count

- **WHEN** a recipe whose original yield was `"4 portions"` is edited to `servings` 3 and exported or saved to `{id}/recipe.json`
- **THEN** `{id}/recipe.json` updates `recipeYield` to `"3 portions"` while keeping original ingredient quantities unchanged, and restoring that file yields `servings` 3 with no added field in `recipe.info`

#### Scenario: Explicit unknown count

- **WHEN** a recipe has `servings` null and is exported to `{id}/recipe.json`
- **THEN** `{id}/recipe.json` writes `recipeYield` as null and restore retains `servings` null

#### Scenario: Legacy exported envelope

- **WHEN** `recipe.json` supplies a retired `backupContentVersion` 1 or `wfs-recipe` version 2 wrapper envelope instead of a top-level `https://schema.org/Recipe` document
- **THEN** restore and disk sync report that record as invalid through existing recipe-load failure handling rather than unwrapping or deriving a serving count

#### Scenario: Legacy direct recipe content

- **WHEN** `recipe.json` directly contains `https://schema.org/Recipe` JSON with `recipeYield` `"4 portions"` without an export envelope
- **THEN** restore and disk sync derive database `servings` 4 without changing printed ingredient quantities

#### Scenario: Invalid exported count

- **WHEN** `recipe.json` supplies a retired wrapper `servings` field or malformed JSON rather than a valid `https://schema.org/Recipe` document
- **THEN** that record is reported as invalid through existing recipe-load failure handling rather than silently inferring a replacement count

### Requirement: Preserve servings in compatible exact recovery

Compatible exact snapshots SHALL include the serving column as an authoritative recipe-table fact and restore it with the rest of that row. Existing exact schema compatibility checks SHALL remain applicable; an incompatible pre-column snapshot SHALL be rejected before live publication rather than implicitly migrated during exact restore.

#### Scenario: Compatible exact round trip

- **WHEN** an exact snapshot containing recipes with servings 4 and null is restored into a compatible schema
- **THEN** the restored counts are exactly 4 and null, independent of yield parsing

#### Scenario: Exact recovery of a manual correction

- **WHEN** a compatible exact snapshot contains manually corrected servings 3 and raw recipeYield “4 portions”
- **THEN** exact restore retains servings 3 independently of the raw yield

#### Scenario: Schema mismatch

- **WHEN** a pre-column exact snapshot is selected against the changed schema
- **THEN** existing preflight rejects the mismatch without changing live state

### Requirement: Export serving intent independently of recipe quantities

Operational `sync-to-disk` SHALL replace `supperServings` in `sync/household-state.json` with a versioned section containing the explicitly configured household default or null and all retained date overrides, inherited snapshots, concurrency versions and timestamps. An empty days collection SHALL replace older exported dates, and recipe exports SHALL retain their original basis and ingredient quantities.

#### Scenario: Export six on an empty date

- **WHEN** a future empty Saturday has override six and the household default is four
- **THEN** `sync/household-state.json` retains both facts independently of calendar recipe entries and recipe amounts

### Requirement: Merge serving exports without inventing portions

Supported ordinary merge restore SHALL upsert dated serving state by absolute date, validate counts and preserve represented overrides/snapshots. A present valid default, including explicit null, SHALL be restored. Missing legacy serving artifacts SHALL preserve destination serving state. Malformed/unsupported artifacts SHALL be reported and not partially applied. Repeating the same valid restore SHALL NOT duplicate dates.

#### Scenario: Legacy or invalid artifact

- **WHEN** the serving artifact is missing, malformed or unsupported
- **THEN** legacy absence leaves destination counts unchanged and invalid present content is reported without replacing them

#### Scenario: Repeated valid merge

- **WHEN** the same supported artifact is restored twice
- **THEN** one serving record exists per date with the represented default, exceptions and snapshots

### Requirement: Include serving state in independent exact recovery and demo lifecycle

Exact recovery SHALL include serving dates and the household default under its consistent snapshot boundary. Its version/schema preflight SHALL reject missing required state before publication. Successful exact restore SHALL reproduce portions membership, not merge destination-only overrides. Demo reset SHALL clear visitor date edits and restore the prepared baseline's declared usual size, with no invented profile-derived count.

#### Scenario: Exact snapshot is incomplete

- **WHEN** a format requiring supper serving state lacks its dated artifact/table
- **THEN** preflight fails before live publication without changing destination counts or plans

#### Scenario: Reset a demo edited for six

- **WHEN** a visitor changes a demo date to six and reset completes
- **THEN** visitor overrides are removed, the prepared usual-size setting is restored and the baseline plan/groceries remain coherent

### Requirement: Preserve actual preparation and frozen portions through recovery

Calendar exports and supported restore modes SHALL retain occurrence identity, actual preparation date and frozen prepared portion context. Exact recovery SHALL reproduce them; ordinary merge SHALL preserve their represented association. Legacy absence SHALL not fabricate actual preparation. Demo reset SHALL restore the prepared baseline and clear visitor preparation changes under its declared policy.

#### Scenario: Restore Friday prepared Tuesday

- **WHEN** Friday lasagna was prepared Tuesday for six portions and its backup is restored
- **THEN** Friday still shows Already prepared and Prepared Tuesday with six prepared portions; neither a second occurrence nor a Friday cooking-history date is invented

#### Scenario: Legacy Cooked entry

- **WHEN** an older export has Cooked status without actual preparation metadata
- **THEN** restore preserves that status without claiming an observed preparation date

### Requirement: Accept corpus rebuild requests and project live status

The system SHALL accept authenticated disaster-recovery corpus rebuild requests (`mode: "rebuild"`) with optional `executionTier` (`"economy"` or `"live"`, defaulting to `"economy"`) and expose live progress separately from acceptance. Economy rebuilds SHALL use economy text execution and batched hero generation while preserving Zero-AI `TryFastPathV3Async` when `force` is `false`.

#### Scenario: Enqueue corpus rebuild with default upgrade options

- **WHEN** an authenticated operator sends `POST /api/management/recipes/rebuild` with `{ "mode": "rebuild" }` (or omits `mode`) and omits `executionTier`
- **THEN** the system persists a `recipe-corpus-rebuild` workflow instance with `mode = "rebuild"` and `executionTier = "economy"` and returns `202 Accepted` with the `taskId` without blocking on per-recipe processing

#### Scenario: Operator overrides corpus rebuild to live execution tier

- **WHEN** an authenticated operator sends `POST /api/management/recipes/rebuild` with `{ "mode": "rebuild", "executionTier": "live" }`
- **THEN** the system dispatches per-recipe rebuild workflows using live synchronous AI execution while still honoring the Zero-AI v3 fast path when `force` is `false`

#### Scenario: Inspect corpus rebuild progress

- **WHEN** an authenticated operator sends `GET /api/management/recipes/rebuild/status`
- **THEN** the system returns `200 OK` with `total`, `v3Count`, `inProgress`, `failed`, and `failedRecipeIds` (without `v2Remaining`)

### Requirement: Rebuild database state from raw disk artifacts for disaster recovery

When `mode` is `"rebuild"`, the system SHALL discover recipe directories by GUID under the recipe root, ignore non-GUID directories, reconstruct missing database rows from `recipe.info` or `original/*`, and bring all discovered recipes to v3 state.

#### Scenario: Zero-AI fast path for valid v3 disk recipes

- **WHEN** `mode` is `"rebuild"` with `force: false` and a GUID directory contains `recipe.info` and a valid Schema.org v3 `recipe.json`
- **THEN** the system hydrates the database row deterministically without invoking AI extraction or hero regeneration

#### Scenario: Reconstruct stub when recipe.info is missing

- **WHEN** `mode` is `"rebuild"` and a GUID directory contains `original/*` source files (`source.pdf`, `*.jpg`, or `content.html`) without `recipe.info`
- **THEN** the system creates a recipe record using the directory's GUID with `is_synthesized = false`, `is_discoverable = true`, and `image_count` inferred from `original/*.jpg`, then runs full v3 extraction and regenerates missing `hero.webp`

#### Scenario: Upgrade synthesized and empty-source fallback recipes from existing recipe text

- **WHEN** a recipe is marked `is_synthesized = true` or has no usable `original/*` content (such as an empty `content.html`) and has existing `recipe.json` text
- **THEN** the system upgrades the recipe in-place to v3 from its existing `recipe.json` text rather than inventing a new dish from a short description

#### Scenario: Ignore non-GUID directories

- **WHEN** `mode` is `"rebuild"` and the recipe root contains system directories such as `.recovery-generations`
- **THEN** non-GUID directories are skipped without error or database insertion

### Requirement: Optionally synchronize disk artifacts after corpus rebuild completion

When `syncToDisk` is `true`, the system SHALL enqueue `sync-to-disk` after the final coordinator batch finishes so on-disk `recipe.json`, `recipe.info`, and household exports reflect the rebuilt v3 state.

#### Scenario: Trigger post-rebuild disk synchronization

- **WHEN** the final batch of `recipe-corpus-rebuild` completes with `syncToDisk: true`
- **THEN** the coordinator enqueues a `sync-to-disk` workflow instance while leaving `original/*` files untouched

### Requirement: Classify capture pace setting and batch tables in recovery and demo inventories

Exact online recovery and Demo Mode inventory checks SHALL recognize `capture_pace` as an authorized household `family_settings` key (preserving household preference across snapshots) and SHALL classify `ai_batch_jobs` and `ai_batch_job_items` as ephemeral provider-handle state cleared during Demo Mode capture, Demo reset, and exact restore so restored environments never poll stale external batch jobs.

#### Scenario: Demo inventory validation accepts capture_pace and batch tables

- **WHEN** Demo Mode baseline capture, Demo reset, or exact restore validates household schema and `family_settings` classifications
- **THEN** `capture_pace`, `ai_batch_jobs`, and `ai_batch_job_items` pass classification without unclassified-state errors

#### Scenario: Restore and Demo reset clear ephemeral AI batch handles

- **WHEN** an exact restore or automatic Demo Mode reset completes
- **THEN** `ai_batch_jobs` and `ai_batch_job_items` are cleared so the poller does not resume external provider handles from a prior state

### Requirement: Publish operational sync bundle atomically and prune retired root artifacts

Operational `sync-to-disk` SHALL stage `sync/household-state.json`, `sync/weekly-plans.jsonl`, `sync/ingredient-categories.csv`, `sync/weekly-household-interest.jsonl`, and `sync/search-embeddings.jsonl` together and publish `sync/` atomically before removing retired loose root files, live per-recipe `search.index.json` sidecars, and default `workflows/*.yaml` copies. `sync-from-disk` SHALL read `sync/` exclusively without reading retired root files.

#### Scenario: Atomic sync bundle publication cleans up retired artifacts

- **WHEN** `sync-to-disk` completes in a `DATA_ROOT` containing legacy root JSON/CSV sync files, live `recipes/{id}/search.index.json` sidecars, or default `workflows/*.yaml` copies
- **THEN** `DATA_ROOT/sync/` contains the five current sync artifacts from one consistent snapshot and the retired root files, live recipe search sidecars, and default workflow copies are removed only after `sync/` is published

#### Scenario: Interrupted sync staging preserves prior published bundle

- **WHEN** `sync-to-disk` fails or cancels while staging files before atomic directory publication
- **THEN** any previously published `DATA_ROOT/sync/` bundle and legacy files remain intact without half-written replacements
