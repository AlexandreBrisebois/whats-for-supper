# Spec Delta

## ADDED Requirements

### Requirement: Publish hosting_updated after every hosting commit

Every committed hosting change (occasion, participants, votes, dietary restrictions, portions, date or status) SHALL emit `hosting_updated` post-commit without acquiring voting-round table locks. Changes that alter schedule-visible state (the hosting day's badge, title, vote counts, headcount, portions or assigned dish) SHALL also advance persisted household schedule `revision` before commit and emit `week_updated`.

#### Scenario: Guest vote updates the Overview and the Planner card

- **WHEN** a guest's vote commits
- **THEN** `hosting_updated` is emitted, schedule `revision` advances, and `week_updated` is emitted for the hosting day's week

#### Scenario: Dietary-restrictions change refreshes the Overview only

- **WHEN** a guest saves dietary restrictions
- **THEN** `hosting_updated` is emitted and schedule `revision` is unchanged

### Requirement: Refresh active hosting surfaces through the mounted shell stream

The mounted app shell SHALL handle `hosting_updated` events on its existing single `/api/stream` connection to refresh open hosting views without opening a second SSE connection or disrupting `revision`-ordered schedule state.

#### Scenario: Active overview refreshes on hosting_updated

- **WHEN** a browser inside the app shell has an occasion Overview open and receives `hosting_updated` for that occasion on its existing `/api/stream` connection
- **THEN** the Overview refreshes that occasion's state without creating a second SSE connection or regressing unified schedule state
