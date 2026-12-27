# recipe-search Spec Delta

## ADDED Requirements

### Requirement: Cool down planned agent suggestions in Search browse

In POST `/api/recipes/search` Discovery and `order=explore` browse paths, the server calendar guard from browse rediscovery (`Planned`, `Locked`, or `AwaitingConsensus` dated deployment-local today or later, or `Cooked` in the selected deployment week) SHALL cool down an active agent suggestion's boost into ordinary rediscovery ordering without hiding the recipe from Search results.

#### Scenario: Planned suggestion cools down in smart Search browse

- **WHEN** recipe A has an active agent suggestion and is assigned to an upcoming Planned supper, while matching Search filters under `order=explore`
- **THEN** A remains in the matching Search results without receiving the leading agent-suggestion boost

#### Scenario: Expired suggestion receives no Search boost

- **WHEN** recipe A has an expired agent suggestion (`expiresAt <= now`)
- **THEN** A receives no agent-suggestion boost and ranks strictly by existing promotion and rediscovery rules

## MODIFIED Requirements

### Requirement: Order browse promotion before ordinary rediscovery

Within POST Discovery and `order=explore` browse paths, the API SHALL rank unblocked active agent suggestions first (priority ascending, suggestion creation ascending), then eligible promotion candidates (affinity descending, cooked-event date ascending), then other candidates (never-cooked first, last-cooked ascending, H descending, creation descending and identity). Without a review filter, initial POST Discovery SHALL select the first report-free boosted or promoted item as Top Pick.

#### Scenario: Unblocked active agent suggestion outranks affinity promotion

- **WHEN** unblocked recipe A has an active agent suggestion and unblocked recipe B has positive saved rediscovery affinity without an agent suggestion
- **THEN** A ranks ahead of B in `order=explore` and POST Discovery browse results with unchanged `RecipeSearchResultDto` fields

#### Scenario: Two eligible favorites

- **WHEN** non-suggested eligible promotion candidates differ in saved affinity
- **THEN** the larger affinity ranks first

#### Scenario: No promotable candidate in initial window

- **WHEN** the initial POST Discovery window has no unblocked report-free agent suggestion or eligible promotion candidate
- **THEN** Top Pick is absent and ordinary alternatives remain

#### Scenario: Equal ordinary cooking dates

- **WHEN** non-suggested ordinary candidates share a last-cooked date
- **THEN** H descending, then creation descending and identity break the remaining ties

#### Scenario: Unified Explore does not use Search promotion

- **WHEN** Recipes has no effective Search criteria, including Discovery/Go-To scope-only selection
- **THEN** it uses GET Explore ordering rather than this POST Discovery promotion path

### Requirement: Keep history stable across continuation

Agent-suggestion and historical ranking SHALL apply to Discovery and `order=explore` browse paths and remain stable throughout a valid continuation chain. Explicit and Find Similar SHALL exclude both from ordering and preserve their initial ordered snapshots. A changed required generation SHALL preserve the compatible snapshot or cause explicit restart (`409`) rather than silently append a reordered sequence.

#### Scenario: Suggestion changes between browse pages

- **WHEN** an agent adds or removes an active suggestion (or a suggested meal is scheduled) after browse page one
- **THEN** a browse continuation using the prior generation is Either served from its pinned snapshot (`PagedContinuation`) or rejected with `409` (`BrowseContinuation`) for clean restart without silent duplicates or omissions

#### Scenario: Window turns Monday

- **WHEN** the historical window changes between Discovery pages
- **THEN** the chain uses its original historical inputs or requests restart without silent duplicates or omissions

#### Scenario: Revote between pages

- **WHEN** a closed historical week is updated after page one
- **THEN** the old Discovery chain is pinned or rejected for restart and existing cards remain until recovery

#### Scenario: Typed continuation

- **WHEN** an Explicit continuation loads after new history or agent suggestions arrive
- **THEN** stored order is preserved and existing eligibility rechecks remain in force

#### Scenario: Similar continuation

- **WHEN** Find Similar continuation loads after household, planner, or agent-suggestion facts change
- **THEN** stored similarity order is preserved
