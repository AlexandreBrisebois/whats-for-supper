# meal-assignment Spec Delta

## MODIFIED Requirements

### Requirement: Order Quick Find pools by live then historical interest

Suggestions (Quick Find and Quick Replace) SHALL fill at most five unique recipes from eligible live-liked consensus candidates first, unmatched eligible active agent `boost` candidates second, qualifying four-week historical unselected candidates third, then Discovery fallback candidates. Target-week assignment exclusion and cooked cooldown (lifted only by active `boost`/`show` when supper-suitable and not Human-off, and respecting active `hide` on pools 3–4) SHALL apply.

#### Scenario: Live family matches lead Pool 1 ahead of unmatched agent boosts in Pool 2

- **WHEN** two eligible live-liked matches, two additional unmatched active agent `boost` recipes, and historical or fallback recipes exist
- **THEN** results contain the two live-liked matches first, the two unmatched agent boosts next, and one remaining candidate last with the unchanged `ScheduleRecipeDto` shape

#### Scenario: Active boost lifts cooked cooldown for eligible supper recipe

- **WHEN** a supper-suitable recipe without `RotationHumanOff` has `CookedSuppressed = true` and an active non-expired agent `boost` while unassigned in the target week
- **THEN** it is eligible in Pool 1 (if live-matched) or Pool 2 (if unmatched) until scheduled or expired

#### Scenario: Active hide snoozes non-match pools without hiding live matches

- **WHEN** recipe A carries an active agent `hide` (with no competing `boost`/`show`)
- **THEN** A is excluded from historical (Pool 3) and Discovery fallback (Pool 4) slots, but remains eligible in Pool 1 if the household actively live-matched it

#### Scenario: Planned, Human-off, unsuitable, or expired agent boost excluded

- **WHEN** an agent-boosted recipe is assigned in the target week, marked `RotationHumanOff`, unsuitable for supper, or past `expiresAt`
- **THEN** it receives no Pool 2 agent-boost eligibility (and if assigned or suppressed without active lift, is excluded altogether)

#### Scenario: All three pools contribute

- **WHEN** no active agent directives exist and two eligible live-liked recipes, two additional historical recipes and fallback recipes exist
- **THEN** results contain the two live recipes first, the two historical recipes next, and one fallback last

#### Scenario: Live likes outrank history

- **WHEN** eligible A has current live likes while eligible B has only qualifying historical interest (or an unmatched agent boost)
- **THEN** A precedes B regardless of B's historical count or unmatched boost priority

#### Scenario: Full live deck

- **WHEN** six eligible live-liked consensus recipes and unmatched active agent `boost` or historical candidates exist
- **THEN** the first five live-liked recipes fill the deck; unmatched boosts, history and fallback receive no reserved slots

#### Scenario: History leads without live likes

- **WHEN** neither live-liked candidates nor unmatched active agent `boost` candidates qualify and six historical candidates qualify
- **THEN** the first five historical candidates fill the deck

#### Scenario: Historical and current liked

- **WHEN** A belongs to live-liked, agent-boosted, historical and Discovery pools
- **THEN** A appears once in the live-liked pool and consumes one of five slots

#### Scenario: No history

- **WHEN** no unmatched active agent `boost` or historical candidate qualifies
- **THEN** existing live-liked then Discovery fallback ordering fills the available slots subject to accepted constraints

#### Scenario: Neither interest signal

- **WHEN** no live, agent-boosted or historical candidates qualify
- **THEN** existing eligible fallback candidates (respecting active `show` and `hide`) fill up to five slots

#### Scenario: Early votes before opening

- **WHEN** valid live likes arrive after the previous close but before the next week explicitly opens
- **THEN** eligible liked recipes participate in the live-liked pool without a `VotingOpen` status gate

#### Scenario: Votes cleared

- **WHEN** close clears current votes, no unmatched active agent `boost` qualifies, and A has qualifying historical unselected interest
- **THEN** A can enter the historical pool without a new vote; with no eligible live or agent-boosted recipes that pool leads

#### Scenario: Hard exclusion

- **WHEN** a live-liked, agent-boosted or historically liked recipe is assigned in the target week or unavailable (or in cooked cooldown without an eligible `boost`/`show` lift)
- **THEN** it is excluded even if fewer than five alternatives remain

#### Scenario: Manual Discovery off

- **WHEN** a ready unassigned live-liked or historical recipe is manually outside Discovery (`RotationHumanOff`) without cooked suppression
- **THEN** that fact alone does not newly exclude it from live-liked or historical pools, whereas agent `boost` and `show` directives never override `RotationHumanOff`

### Requirement: Preserve meaningful ordering inside Quick Find pools

Pool 1 live-liked candidates SHALL order by never-cooked first, oldest cooked date, current like count descending, active agent `boost` rank, and identity. Pool 2 active agent `boost` candidates SHALL order by best priority ascending, distinct boosting-agent count descending, earliest directive creation ascending, and identity, while Pools 3 and 4 retain existing recency and vote ordering without adding boosts or history to live likes.

#### Scenario: Agent boost breaks ties inside live-liked Pool 1 and orders Pool 2

- **WHEN** unmatched active agent boosts A (priority 2) and B (priority 1) qualify in Pool 2
- **THEN** B precedes A ahead of Pool 3 historical candidates, and inside Pool 1 an active boost breaks ties only when cooked recency and live like count are equal

#### Scenario: Preserve live recency priority

- **WHEN** non-boosted live-liked A was cooked longer ago than boosted live-liked B, or has fewer likes than newer-cooked B
- **THEN** A retains priority under existing cooked-date-first ordering

#### Scenario: Equal live recency

- **WHEN** two live-liked candidates share cooked-date position but differ in current likes
- **THEN** the higher current-like candidate comes first

#### Scenario: Historical-only intensity

- **WHEN** historical-only A had five historical likes and B one, with equal cooked-date position
- **THEN** identity resolves the tie without adding historical counts to current likes

#### Scenario: Deterministic repeat

- **WHEN** all eligible candidate facts remain unchanged
- **THEN** repeated reads return the same ordered set of at most five unique IDs
