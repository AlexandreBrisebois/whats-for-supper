# recipe-discovery Spec Delta

## ADDED Requirements

### Requirement: Apply TTL-bounded agent show and hide overlays to Discovery eligibility

Discovery queue reads SHALL include ready, undeleted, supper-suitable recipes without `RotationHumanOff` that carry an active non-expired agent `boost` or `show` directive even while `CookedSuppressed` is true, and SHALL omit recipes carrying an active agent `hide` directive (unless overridden by a peer agent's active `boost` or `show`). Expiring a directive SHALL restore ordinary persisted Discovery eligibility.

#### Scenario: Active boost or show temporarily lifts cooked cooldown in Discovery

- **WHEN** a supper-suitable fish recipe has `CookedSuppressed = true`, `RotationHumanOff = false`, and an active non-expired agent `boost` or `show`
- **THEN** the recipe appears in the Discovery queue while the directive remains active, without mutating `recipes.is_discoverable` or `recipes.cooked_suppressed`

#### Scenario: Active hide snoozes excess dish from Discovery only

- **WHEN** a discoverable pasta recipe carries an active agent `hide` with no competing `boost` or `show`
- **THEN** the recipe is omitted from Discovery queue reads until `expiresAt` passes (or a human toggles Discovery ON), while remaining visible in Library and explicit Search

### Requirement: Exclude planned agent boosts from Discovery

In addition to current-week and voting-open exclusions, Discovery SHALL exclude any recipe carrying an active non-expired agent `boost` or `show` while that recipe is assigned on deployment-local today or later with status Planned or Locked (or Cooked in the current week). Once the planned assignment is removed or completed, normal Discovery eligibility and cooldown rules SHALL govern.

#### Scenario: Boosted recipe scheduled on an upcoming date

- **WHEN** an active agent-boosted recipe is assigned to a Planned or Locked supper on deployment-local today or a future date
- **THEN** that recipe is excluded from Discovery queue reads even if the target future week is not `VotingOpen`

#### Scenario: Planned assignment removed before cooking

- **WHEN** the upcoming Planned assignment for an active agent-boosted recipe is removed and the member has not voted on it
- **THEN** the recipe becomes eligible in Discovery again

## MODIFIED Requirements

### Requirement: Order discovery by likes and cooking recency

Queue reads SHALL order eligible candidates by descending like count first, then eligible active agent `boost` directives (by best active priority ascending, distinct boosting-agent count descending, and earliest directive creation ascending), then last-cooked date ascending (never-cooked first), H descending from weekly-household-interest, and stable recipe identity, preserving live consensus and response schema.

#### Scenario: Live human votes stay ahead for quick convergence while boosts lead unvoted cards

- **WHEN** Member 1 has already liked unvoted-by-Member-2 recipe B (`voteCount = 1`) while unvoted recipe A (`voteCount = 0`) carries a priority-`1` agent `boost`
- **THEN** Member 2 sees B ahead of A so voting converges quickly, whereas at round start (`voteCount = 0` on all cards) A leads the deck ahead of non-boosted recipes

#### Scenario: Boosted dish breaks equal-vote ties and follows priority order

- **WHEN** eligible recipes A (agent `boost` priority 2) and C (agent `boost` priority 1) share the same `voteCount` ahead of non-boosted recipe D with that same `voteCount`
- **THEN** C precedes A and A precedes D while reporting unchanged `voteCount` and `RecipeDto` fields

#### Scenario: Active show or expired boost uses normal recency order

- **WHEN** a recipe carries an active `show` (no boost) or an expired `boost` (`expiresAt <= now`)
- **THEN** it orders strictly by descending like count, cooking recency, H descending, and recipe identity

#### Scenario: Higher interest

- **WHEN** non-boosted recipes differ in like count
- **THEN** the higher-count recipe comes first regardless of cooking date

#### Scenario: Equal interest

- **WHEN** equal-count non-boosted recipes include never-cooked, older-cooked and newer-cooked recipes
- **THEN** they appear in that sequence
