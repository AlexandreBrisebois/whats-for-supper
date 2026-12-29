# recipe-search Spec Delta

## ADDED Requirements

### Requirement: Cool down planned agent boosts in Search browse

In POST `/api/recipes/search` Discovery and `order=explore` browse paths, the server calendar guard (`Planned`, `Locked`, or `AwaitingConsensus` dated deployment-local today or later, or `Cooked` in the selected deployment week) SHALL cool down an active eligible agent `boost` into ordinary rediscovery ordering without hiding the recipe, and active `hide` directives SHALL NOT omit matching recipes from Search results.

#### Scenario: Planned boost cools down and hidden recipe remains searchable

- **WHEN** recipe A has an active agent `boost` and is assigned to an upcoming Planned supper while recipe C has an active agent `hide`, and both match Search criteria
- **THEN** both A and C remain in matching Search results and A receives no leading agent-boost promotion

#### Scenario: Expired boost receives no Search promotion

- **WHEN** recipe A has an expired agent `boost` (`expiresAt <= now`)
- **THEN** A ranks strictly by existing promotion and rediscovery rules

## MODIFIED Requirements

### Requirement: Order browse promotion before ordinary rediscovery

Within POST Discovery and `order=explore` browse paths, the API SHALL rank unblocked active eligible agent `boost` recipes first (priority ascending, boosting-agent count descending, creation ascending), then eligible promotion candidates (affinity descending, cooked date ascending), then other candidates (never-cooked first, last-cooked ascending, H descending, creation descending and identity). Initial POST Discovery SHALL select the first report-free boosted or promoted item as Top Pick.

#### Scenario: Unblocked active agent boost outranks affinity promotion

- **WHEN** unblocked supper-suitable recipe A (without `RotationHumanOff`) has an active agent `boost` and unblocked recipe B has positive saved rediscovery affinity without an agent boost
- **THEN** A ranks ahead of B in `order=explore` and POST Discovery browse results with unchanged `RecipeSearchResultDto` fields

#### Scenario: Two eligible favorites

- **WHEN** non-boosted eligible promotion candidates differ in saved affinity
- **THEN** the larger affinity ranks first

#### Scenario: No promotable candidate in initial window

- **WHEN** the initial POST Discovery window has no unblocked report-free agent `boost` or eligible promotion candidate
- **THEN** Top Pick is absent and ordinary alternatives remain

#### Scenario: Equal ordinary cooking dates

- **WHEN** non-boosted ordinary candidates share a last-cooked date
- **THEN** H descending, then creation descending and identity break the remaining ties

#### Scenario: Unified Explore does not use Search promotion

- **WHEN** Recipes has no effective Search criteria, including Discovery/Go-To scope-only selection
- **THEN** it uses GET Explore ordering rather than this POST Discovery promotion path

### Requirement: Keep history stable across continuation

Agent-boost and historical ranking SHALL apply to Discovery and `order=explore` browse paths and remain stable throughout a valid continuation chain. Explicit and Find Similar SHALL exclude both from ordering and preserve their initial ordered snapshots. A changed required generation SHALL preserve the compatible snapshot or cause explicit restart (`409`) rather than silently append a reordered sequence.

#### Scenario: Agent directive or planned state changes between browse pages

- **WHEN** an agent adds or removes an active `boost` (or a boosted meal is scheduled) after browse page one
- **THEN** a browse continuation using the prior generation is either served from its pinned snapshot (`PagedContinuation`) or rejected with `409` (`BrowseContinuation`) for clean restart without silent duplicates or omissions

#### Scenario: Window turns Monday

- **WHEN** the historical window changes between Discovery pages
- **THEN** the chain uses its original historical inputs or requests restart without silent duplicates or omissions

#### Scenario: Revote between pages

- **WHEN** a closed historical week is updated after page one
- **THEN** the old Discovery chain is pinned or rejected for restart and existing cards remain until recovery

#### Scenario: Typed continuation

- **WHEN** an Explicit continuation loads after new history or agent directives arrive
- **THEN** stored order is preserved and existing eligibility rechecks remain in force

#### Scenario: Similar continuation

- **WHEN** Find Similar continuation loads after household, planner, or agent-directive facts change
- **THEN** stored similarity order is preserved
