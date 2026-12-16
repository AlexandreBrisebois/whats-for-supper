## ADDED Requirements

### Requirement: Block corpus rebuild endpoints and processors in Demo Mode

The system SHALL reject corpus rebuild triggers and coordinator execution in Demo Mode before mutating state or calling outgoing AI clients, while preserving the existing five `DemoBypassProcessorNames` and `ManagementProcessorNames` sets.

#### Scenario: Reject management rebuild trigger in Demo Mode

- **WHEN** an operator sends `POST /api/management/recipes/rebuild` while `DEMO_MODE=true`
- **THEN** the endpoint returns `403 Forbidden` with the Demo Mode management/AI unavailability error without queueing workflows or calling Gemini

#### Scenario: Enforce Demo Mode in the corpus rebuild coordinator processor

- **WHEN** `CorpusRebuildCoordinator` executes while `DEMO_MODE=true`
- **THEN** it fails immediately via `DemoModeOptions.EnsureManagementAvailable()` without scanning, enqueueing per-recipe rebuilds, or calling Gemini
