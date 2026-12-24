## ADDED Requirements

### Requirement: Short-circuit semantic vector retrieval when AI is not active

When `aiStatus` is not `active`, `RecipeSearchRetrievalService` SHALL skip embedding generation and vector queries immediately, returning `lexical-only` results without waiting for a 2-second semantic timeout.

#### Scenario: Keyword search runs in 0ms without AI

- **WHEN** a member searches `/recipes` while `aiStatus` is `unconfigured` or `paused`
- **THEN** `POST /api/recipes/search` returns `resultPath: "lexical-only"` with zero external embedding HTTP calls
