# Demo household Spec Delta

## MODIFIED Requirements

### Requirement: Refuse unavailable AI actions before accepting private content

Demo AI capture, contextual reimport, bulk import, failed-capture retry, original-photo regeneration and hero generation SHALL return 403 with `DEMO_AI_UNAVAILABLE` before parsing a body or changing household state. UI entry SHALL explain the restriction before private upload and offer prepared recipes or return navigation. Inside the app shell, API demo status SHALL come from `GET /api/bootstrap` (`GET /api/health` only as fallback or retry).

#### Scenario: Direct capture or generation request

- **WHEN** a demo caller posts photo/PDF/URL/description capture, contextual import feedback that can launch reimport, bulk import, failed-capture retry, original-photo regeneration or hero regeneration
- **THEN** 403 explains the restriction without parsing uploaded private content, accepting model work, changing recipe/media state or implying success

#### Scenario: Prepared content and local work

- **WHEN** a visitor browses original PDF/images and prepared heroes, edits ordinary recipe facts, votes, saves a plan, checks groceries/extras or cooks
- **THEN** local behavior and existing prepared bytes remain available without a model request

#### Scenario: Restriction established via shell bootstrap

- **WHEN** the authenticated app shell resolves `GET /api/bootstrap` with `demoMode` enabled or disabled
- **THEN** the browser applies that API demo status without issuing a separate startup `GET /api/health` request

#### Scenario: Restriction unavailable to the browser

- **WHEN** the browser has not established API demo status
- **THEN** private AI upload entry waits with retry/return guidance rather than guessing that upload is permitted

#### Scenario: Resolve a prepared report locally

- **WHEN** a demo visitor reviews an existing issue while model availability is restricted or unknown
- **THEN** local Mark as resolved remains available under its existing active-import rules and uses the existing DELETE operation; AI report submission is withheld and private-note editing is disabled
- **AND** resolve failure remains visible and retryable without claiming success

#### Scenario: Import a prepared shared text bundle

- **WHEN** a visitor selects and reviews a valid shared .txt recipe bundle while model availability is restricted or unknown
- **THEN** the existing model-free bundle import remains usable, preserving supplied prepared facts/media without a model workflow
- **AND** AI photo/PDF/link/description controls remain unavailable; non-text file selection through this safe picker is rejected before parsing or staging AI capture

#### Scenario: Availability resolves during a local import

- **WHEN** a visitor opens the safe text picker or reviews a prepared bundle before availability resolves to ordinary non-demo mode
- **THEN** that picker and local draft remain attached and usable without a camera interruption or discarded preview; ordinary AI capture becomes available after confirmed non-demo status
