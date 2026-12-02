# Spec Delta

## ADDED Requirements

### Requirement: Advance schedule revision and publish hosting_updated after hosting commits

Hosting mutations that alter schedule-visible fields (`hostingOccasion` badge, title, vote counts, headcount, portions, or slot assignment) SHALL advance persisted household schedule `revision` atomically before commit and emit `hosting_updated` (plus `week_updated` when schedule or portions change) post-commit without acquiring voting-round table locks.

#### Scenario: Hosting mutation advances revision and emits post-commit event

- **WHEN** a household member creates, updates, votes on, chooses a winner for, moves, or cancels an occasion and the transaction commits
- **THEN** persisted schedule `revision` increases monotonically and post-commit SSE broadcasts emit `hosting_updated` (and `week_updated` when schedule or portions changed)

### Requirement: Refresh active hosting surfaces through the mounted shell stream

The mounted app shell SHALL handle `hosting_updated` events on its existing single `/api/stream` connection to refresh open hosting views without opening a second SSE connection or disrupting `revision`-ordered schedule state.

#### Scenario: Active overview refreshes on hosting_updated

- **WHEN** a browser inside the app shell has an occasion Overview open and receives `hosting_updated` for that occasion on its existing `/api/stream` connection
- **THEN** the Overview refreshes that occasion's state cleanly without creating a second SSE connection or regressing unified schedule state
