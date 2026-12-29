# recipe-library Spec Delta

## ADDED Requirements

### Requirement: Cool down planned agent boosts in library Explore

In `GET /api/recipes?order=explore`, active non-expired agent `boost` directives on eligible supper recipes SHALL lead (by best `priority` ascending, boosting-agent count descending, earliest `createdAt` ascending, and ID) only while unblocked by the calendar guard. Calendar-blocked boosts SHALL cool down into ordinary Explore order, and `hide` directives SHALL NOT omit recipes from the library.

#### Scenario: Planned agent boost cools down in Explore while hide stays visible

- **WHEN** recipe A has an active agent `boost` and is assigned to an upcoming Planned supper, while recipe C carries an active agent `hide`
- **THEN** both A and C remain in the library collection and total count, and A loses its leading boost and orders by its ordinary cooked-date and historical keys

#### Scenario: Unplanned active boosts rank by priority and multi-agent consensus

- **WHEN** eligible unblocked recipes A (priority 2, 1 agent), B (priority 1, 1 agent), and D (priority 2, 2 agents) carry active `boost` directives
- **THEN** B appears first, D second, and A third ahead of non-boosted never-cooked recipes

## MODIFIED Requirements

### Requirement: Return an explore-ordered library page

Successful authorized GET `/api/recipes` with `order=explore` SHALL order unblocked active eligible agent `boost` recipes first, then order remaining eligible records with never-cooked first, oldest cooked date, H descending from weekly-household-interest, newest creation time and stable identity. It SHALL return the requested offset page in `recipes`, with `updatedAt` and `pagination` (page at least 1, limit clamped to 1–100 and filtered total) outside a `data` envelope.

#### Scenario: Active unblocked agent boost leads Explore

- **WHEN** an authorized `order=explore` request succeeds and previously cooked eligible recipe A carries an unblocked active agent `boost` while recipe B was never cooked
- **THEN** A precedes B on page 1 with the unchanged `RecipeDto` shape

#### Scenario: Explore ordering

- **WHEN** an authorized lowercase-explore request succeeds for non-boosted eligible recipes with differing cooked dates or creation times
- **THEN** never-cooked records precede cooked records, older cooked dates precede newer ones, and H descending, then creation time descending and identity order records with the same cooked-date position

#### Scenario: Page response and count

- **WHEN** an authorized explore request with page 2 and limit 12 succeeds
- **THEN** `recipes` contains up to 12 eligible records after the first 12 in explore order
- **AND** the unwrapped response includes `updatedAt` and pagination page 2, limit 12 and the eligible filtered total

#### Scenario: Page bounds are normalized

- **WHEN** an authorized explore request supplies page below 1 or limit outside 1–100 and succeeds
- **THEN** the response uses page at least 1 and limit clamped to 1–100

### Requirement: Keep Explore history ordering coherent across pages

Explore list and stack pagination SHALL apply one ordering generation (incorporating historical interest and active agent-directive state) for a navigation sequence or require restart when it changes. Count, page identity and stack position SHALL remain coherent; ordering SHALL not be reranked independently inside each loaded page.

#### Scenario: Agent boost added or scheduled mid-pagination

- **WHEN** active agent directives or their planned-cooldown state change after page 1 was loaded with a `historyGeneration` token
- **THEN** requesting page 2 with the stale `historyGeneration` returns `409` so the client restarts cleanly without duplicating or skipping cards

#### Scenario: Forward then backward

- **WHEN** history changes while a user navigates Explore pages
- **THEN** the client uses a pinned historical generation or restarts visibly; it does not silently mix historical orders

#### Scenario: Failed page recovery

- **WHEN** an Explore page load fails
- **THEN** existing retained-card and retry behavior from PR243 remains intact
