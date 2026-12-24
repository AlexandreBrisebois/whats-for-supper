## ADDED Requirements

### Requirement: Expose runtime AI capability status in bootstrap and live stream

GET `/api/bootstrap` SHALL return `aiStatus` (`unconfigured | paused | active`) and `aiPausedReason` (`limit_reached | service_unavailable | null`) independently of `demoMode`. The app shell SHALL hydrate `AiCapabilityProvider` from bootstrap and update it live on `ai_status_changed` SSE events without treating `unconfigured` or `paused` as Demo Mode.

#### Scenario: Household starts with blank GEMINI_API_KEY

- **WHEN** `GEMINI_API_KEY` is blank or unset at startup
- **THEN** `GET /api/bootstrap` returns `aiStatus: "unconfigured"` and `demoMode: false`
- **AND** family setup and ordinary cookbook mutations remain enabled

#### Scenario: Runtime transitions to paused on Google limit exhaustion

- **WHEN** an AI call fails with a hard quota, billing, or invalid-key rejection
- **THEN** the server broadcasts `ai_status_changed` with `aiStatus: "paused"` and `aiPausedReason: "limit_reached"`
- **AND** connected clients update `useAiCapability()` without showing any global banner
