## ADDED Requirements

### Requirement: Short-circuit embedding generation when AI is unconfigured or paused

When `aiStatus` is not `active`, `SearchIndexWorkflow` and `SearchReconciliationWorkflow` SHALL complete lexical indexing immediately without calling `IEmbeddingProvider` or `GeminiBatchClient`, and `CaptureActivityReader` SHALL NOT emit `enrichment_paused` activity items.

#### Scenario: Editing a recipe in a No-AI or Paused household

- **WHEN** a member edits a recipe while `aiStatus` is `unconfigured` or `paused`
- **THEN** the lexical search document updates immediately with zero `enrichment_paused` warnings on Home

### Requirement: Hide Settings search refresh CTA when no actionable indexing work remains

In `SearchIndexSection`, the actionable missing count SHALL be `totalReadyRecipes - enrichedRecipes` when `aiStatus` is `active`, and `totalReadyRecipes - searchableRecipes` (`notIndexed`) when `aiStatus` is `unconfigured` or `paused`. The refresh CTA SHALL be hidden whenever that actionable count is `0`.

#### Scenario: All recipes are keyword-searchable while AI is unconfigured or paused

- **WHEN** `aiStatus` is `unconfigured` or `paused` and `searchableRecipes` equals `totalReadyRecipes`
- **THEN** `SearchIndexSection` renders the counts and breakdown without the refresh CTA button

#### Scenario: All recipes are smart-search enriched while AI is active

- **WHEN** `aiStatus` is `active` and `enrichedRecipes` equals `totalReadyRecipes`
- **THEN** `SearchIndexSection` hides the refresh CTA button
