# Spec Delta

## MODIFIED Requirements

### Requirement: Avoid redundant voting session reads while live stream is connected

When GET `/api/stream` is connected and voting session state is already hydrated, entering Discovery or recording a successful vote SHALL rely on `voting_session_updated` stream events rather than issuing an additional GET `/api/discovery/session` read. Direct Supper queue loading via GET `/api/discovery?category=Supper` SHALL remain active, and GET `/api/discovery/session` SHALL remain the fallback when disconnected or when a vote fails.

#### Scenario: Connected member swipes cards in Discovery

- **WHEN** GET `/api/stream` is connected with hydrated voting session state, a member opens `/discovery`, and submits votes
- **THEN** Discovery requests the Supper queue directly without firing redundant GET `/api/discovery/session` reads on mount or after each successful vote

#### Scenario: Disconnected stream or failed vote falls back to session read

- **WHEN** GET `/api/stream` is disconnected on `/discovery` entry or a vote submission fails
- **THEN** Discovery falls back to GET `/api/discovery/session` to recover authoritative round state
