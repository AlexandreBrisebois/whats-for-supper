# meal-assignment Spec Delta

## MODIFIED Requirements

### Requirement: Order Quick Find pools by live then historical interest

Quick Find and Quick Replace SHALL fill at most five unique recipes from eligible active agent suggestions first, current live-liked candidates second, qualifying four-week historical unselected candidates third, then Discovery fallback candidates. Each pool SHALL exclude IDs already selected. Hard constraints, target-week assignment exclusion and effective persisted cooked cooldown SHALL apply. Live eligibility SHALL include early votes without a VotingOpen gate.

#### Scenario: Active agent suggestions lead all pools

- **WHEN** two eligible non-expired agent suggestions, two additional live-liked recipes and historical or fallback recipes exist
- **THEN** results contain the two agent suggestions first, the two live-liked recipes next, and one remaining candidate last with the unchanged response shape

#### Scenario: Planned or expired agent suggestion excluded

- **WHEN** an agent-suggested recipe is already assigned in the target week, in effective cooked cooldown, or past its `expiresAt` TTL
- **THEN** it is excluded from the agent-suggestion pool (and if assigned or suppressed, excluded from Quick Find altogether)

#### Scenario: All three pools contribute

- **WHEN** no active agent suggestions qualify and two eligible live-liked recipes, two additional historical recipes and fallback recipes exist
- **THEN** results contain the two live recipes first, the two historical recipes next, and one fallback last

#### Scenario: Live likes outrank history

- **WHEN** neither candidate has an active agent suggestion and eligible A has current live likes while eligible B has only qualifying historical interest
- **THEN** A precedes B regardless of B's historical count

#### Scenario: Full live deck

- **WHEN** no active agent suggestions qualify and six eligible live-liked recipes and historical candidates exist
- **THEN** the first five live-liked recipes fill the deck; history and fallback receive no reserved slots

#### Scenario: History leads without live likes

- **WHEN** neither active agent suggestions nor live-liked candidates qualify and six historical candidates qualify
- **THEN** the first five historical candidates fill the deck

#### Scenario: Historical and current liked

- **WHEN** A belongs to agent-suggested, live-liked, historical and Discovery pools
- **THEN** A appears once in the highest-precedence qualifying pool and consumes one of five slots

#### Scenario: No history

- **WHEN** no active agent suggestion or historical candidate qualifies
- **THEN** existing live-liked then Discovery fallback ordering fills the available slots subject to accepted constraints

#### Scenario: Neither interest signal

- **WHEN** no agent, live or historical candidates qualify
- **THEN** existing eligible fallback candidates fill up to five slots

#### Scenario: Early votes before opening

- **WHEN** valid live likes arrive after the previous close but before the next week explicitly opens
- **THEN** eligible liked recipes participate in the live-liked pool without a VotingOpen status gate

#### Scenario: Votes cleared

- **WHEN** close clears current votes, no active agent suggestion qualifies, and A has qualifying historical unselected interest
- **THEN** A can enter the historical pool without a new vote; with no eligible live recipes that pool leads

#### Scenario: Hard exclusion

- **WHEN** an agent-suggested, live-liked or historically liked recipe is assigned in the target week, unavailable or in effective persisted cooked cooldown
- **THEN** it is excluded even if fewer than five alternatives remain

#### Scenario: Manual Discovery off

- **WHEN** a ready unassigned agent-suggested, live-liked or historical recipe is manually outside Discovery but not under effective cooked suppression
- **THEN** that fact alone does not newly exclude it from those pools; the Discovery fallback retains its own eligibility

### Requirement: Preserve meaningful ordering inside Quick Find pools

Active agent suggestions SHALL order by best active priority ascending, earliest suggestion creation ascending and stable identity. Live-liked candidates SHALL retain never-cooked first, oldest cooked date, current like count descending and identity. Historical-only candidates SHALL use never-cooked first, oldest cooked date and identity, and fallback SHALL retain its existing order. Suggestion priority and historical counts SHALL not alter live likes or arbitrary score weights.

#### Scenario: Agent suggestion priority order

- **WHEN** active agent suggestions A (priority 2) and B (priority 1) are both eligible for the target week
- **THEN** B precedes A ahead of non-suggested pools

#### Scenario: Preserve live recency priority

- **WHEN** non-suggested live-liked A was cooked longer ago than non-suggested live-liked B but B has more current likes
- **THEN** A retains priority under existing cooked-date-first ordering

#### Scenario: Equal live recency

- **WHEN** two non-suggested live-liked candidates share cooked-date position but differ in current likes
- **THEN** the higher current-like candidate comes first

#### Scenario: Historical-only intensity

- **WHEN** historical-only A had five historical likes and B one, with equal cooked-date position
- **THEN** identity resolves the tie without adding historical counts to current likes

#### Scenario: Deterministic repeat

- **WHEN** all eligible candidate facts remain unchanged
- **THEN** repeated reads return the same ordered set of at most five unique IDs
