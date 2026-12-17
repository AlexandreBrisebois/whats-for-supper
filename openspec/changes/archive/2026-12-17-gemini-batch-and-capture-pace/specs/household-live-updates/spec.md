# Spec Delta

## MODIFIED Requirements

### Requirement: Isolate capture lifecycle broadcasts from voting session recalculation

Emitting `recipe_ready`, `recipe_searchable`, `recipe_enriched`, `recipe_enrichment_failed`, `capture_step_updated`, `hero_updated`, or `recipe_failed` SHALL NOT recalculate the voting session, acquire voting-round table locks, or broadcast `voting_session_updated` or `smart_defaults_updated`. When the active voting round phase is `collecting`, receiving `recipe_ready` SHALL mark loaded household members as having pending discovery locally without a voting-session HTTP read.

#### Scenario: Parallel capture completions do not emit voting session updates

- **WHEN** multiple background captures or batched hero updates emit `recipe_ready`, `recipe_searchable`, `recipe_enriched`, `capture_step_updated`, `hero_updated`, or `recipe_failed`
- **THEN** no voting-session recalculation or voting-round table lock occurs and no `voting_session_updated` or `smart_defaults_updated` frame is broadcast

#### Scenario: Ready recipe during collecting round updates discovery cue locally

- **WHEN** the active voting session is in `collecting` phase and the browser receives `recipe_ready`
- **THEN** the browser adds loaded household member IDs to `pendingDiscoveryMemberIds` locally without issuing a voting-session HTTP read

## ADDED Requirements

### Requirement: Broadcast hero_updated SSE and refresh open recipe heroes automatically

When batched hero generation overwrites a recipe's `hero.webp`, the server SHALL broadcast a `hero_updated` SSE frame carrying `recipeId`, `etag` (or null), and `updatedAt`. Connected PWA clients SHALL update their local hero revision for that recipe so open recipe cards and `RecipeDetailSheet` fetch the updated hero without requiring a full page reload.

#### Scenario: Connected client refreshes displayed hero on hero_updated

- **WHEN** batched hero regeneration completes for a recipe currently visible in `RecipeDetailSheet` or `/recipes` and the server emits `hero_updated`
- **THEN** the browser bumps that recipe's hero image revision token, clears the queued-refresh banner, and loads the newly generated `hero.webp` without reloading the page
