# Spec Delta: data-backup-and-recovery

## MODIFIED Requirements

### Requirement: Refresh metadata while retaining existing recipe content

For an included recipe, export SHALL refresh `recipe.info` and write `recipe.json` as strict `https://schema.org/Recipe` v3 JSON-LD (`@context: "https://schema.org/"`, `@type: "Recipe"`) from current supported database content, omitting retired health, dietary, balance, and legacy fields. Actual `original/*`, PDF/page, and hero media SHALL remain untouched.

#### Scenario: Existing recipe content

- **WHEN** an included recipe already has `recipe.json`
- **THEN** export replaces stale content with a current strict `https://schema.org/Recipe` v3 document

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

### Requirement: Reconstruct recipes from retained metadata and content

Restore (`task seed` / `POST /api/management/sync/from-disk`) SHALL scan retained recipe IDs, skip IDs with neither `recipe.info` nor `recipe.json`, derive deterministic UUIDv5 `(recipeId, identifier)` keys from `recipe.json` with zero AI calls, and apply `recipe.info` as the primary household metadata.

#### Scenario: Metadata and content

- **WHEN** valid `recipe.info` and strict Schema.org v3 `recipe.json` exist for a recipe ID
- **THEN** restore uses `recipe.info` metadata, reads structured supplies/tools/steps/bindings from `recipe.json`, and projects deterministic UUIDv5 keys into PostgreSQL in `0 ms` with zero AI calls

#### Scenario: No metadata files

- **WHEN** a recipe directory has neither metadata file
- **THEN** restore skips that recipe ID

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

## REMOVED Requirements

### Requirement: Read supported legacy recipe content

**Reason**: All 282 household recipes are upgraded in-place to strict Schema.org Recipe v3 (`Slice 4A`), and legacy raw `ingredients` array / serialized-string / retired-field compatibility readers are purged in `Slice 4B` in reconciliation with `docs/design/plans/retired-format-removal-plan.md`.
**Migration**: Upgrade existing disk/backup recipes to Schema.org Recipe v3 before restoring into v3 deployments; no legacy `ingredients` array or `canonical_*` fallback remains after `Slice 4B`.
