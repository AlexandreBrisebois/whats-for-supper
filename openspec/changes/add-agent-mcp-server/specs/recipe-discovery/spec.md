# recipe-discovery Spec Delta

## ADDED Requirements

### Requirement: Exclude planned agent suggestions from Discovery

In addition to current-week and voting-open exclusions, Discovery SHALL exclude any recipe carrying an active non-expired agent suggestion while that recipe is assigned on deployment-local today or later with status Planned or Locked (or Cooked in the current week). Once the planned assignment is removed or completed, normal Discovery eligibility and cooked cooldown rules SHALL govern.

#### Scenario: Suggested recipe scheduled on an upcoming date

- **WHEN** an active agent-suggested recipe is assigned to a Planned or Locked supper on deployment-local today or a future date
- **THEN** that recipe is excluded from Discovery queue reads even if the target future week is not `VotingOpen`

#### Scenario: Planned assignment removed before cooking

- **WHEN** the upcoming Planned assignment for an active agent-suggested recipe is removed and the member has not voted on it
- **THEN** the recipe becomes eligible in Discovery again

## MODIFIED Requirements

### Requirement: Order discovery by likes and cooking recency

Queue reads SHALL order eligible active agent suggestions first by best active priority ascending and earliest suggestion creation ascending, then order remaining candidates by descending like count, last-cooked date ascending (never-cooked first), H descending from weekly-household-interest, and stable recipe identity. Agent suggestions and historical signals SHALL not change live like counts, consensus, or the response schema.

#### Scenario: Active agent suggestion precedes higher-liked non-suggested recipe

- **WHEN** unvoted recipe A has an active non-expired agent suggestion with zero likes and unvoted non-suggested recipe B has two likes
- **THEN** A precedes B in the Discovery queue while A still reports `voteCount` zero and unchanged `RecipeDto` fields

#### Scenario: Multiple active agent suggestions follow priority order

- **WHEN** eligible unvoted recipes A (priority 2) and B (priority 1) both carry active agent suggestions
- **THEN** B precedes A ahead of non-suggested Discovery candidates

#### Scenario: Expired agent suggestion reverts to normal order

- **WHEN** an agent suggestion's `expiresAt` has passed
- **THEN** the recipe orders strictly by descending like count, cooking recency, H descending, and recipe identity

#### Scenario: Higher interest

- **WHEN** non-suggested recipes differ in like count
- **THEN** the higher-count recipe comes first regardless of cooking date

#### Scenario: Equal interest

- **WHEN** equal-count non-suggested recipes include never-cooked, older-cooked and newer-cooked recipes
- **THEN** they appear in that sequence
