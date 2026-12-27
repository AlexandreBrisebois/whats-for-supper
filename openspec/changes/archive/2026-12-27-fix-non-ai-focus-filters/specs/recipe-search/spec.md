## MODIFIED Requirements

### Requirement: Fall back from unavailable semantic work without promising relevance

Disabled or unavailable semantic retrieval SHALL allow typed lexical serving. A semantic timeout or provider/vector exception SHALL fall back to lexical candidates. When built-in Focus concepts are supplied in non-AI or lexical-fallback mode, Search SHALL filter against indexed `search_metadata.focuses` using OR semantics across multiple built-in Focus selections and keep typed text separate from built-in Focus concepts. Caller cancellation SHALL propagate.

#### Scenario: Typed provider failure

- **WHEN** an attempted semantic provider throws while the caller remains active
- **THEN** the already retrieved typed lexical candidates are served

#### Scenario: Concept fallback

- **WHEN** semantic work is disabled, unavailable, times out or errors for a concept-only request using a configured custom concept outside the built-in Focus set
- **THEN** lexical retrieval uses the nonblank custom concepts with the active hard filters

#### Scenario: Non-AI Focus filter matches English and French recipes without false positives

- **WHEN** semantic work is disabled or unavailable and the user selects Focus `fish` (EN "Fish" or FR "Poisson") with blank text
- **THEN** Search returns ready recipes whose indexed `search_metadata.focuses` contains `"fish"` (including French and species-named fish recipes) and excludes poultry recipes that only mention `fish sauce`

#### Scenario: Multiple built-in Focus concepts use OR semantics

- **WHEN** semantic work is disabled or unavailable and the user selects both `fish` and `poultry` Focus chips
- **THEN** Search returns ready recipes whose indexed `search_metadata.focuses` contains `"fish"` OR `"poultry"`

#### Scenario: Built-in Focus combined with typed query text

- **WHEN** semantic work is disabled or unavailable and the user selects Focus `fish` alongside typed text `"citron"`
- **THEN** Search filters candidates by indexed `search_metadata.focuses` containing `"fish"` and matches `"citron"` lexically without requiring the literal token `"fish"` in `document_text`

#### Scenario: Caller cancels

- **WHEN** the caller cancellation token is canceled during semantic work
- **THEN** cancellation propagates instead of being handled as a fallback-only timeout
