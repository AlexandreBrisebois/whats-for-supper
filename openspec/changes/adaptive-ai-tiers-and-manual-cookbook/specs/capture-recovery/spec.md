## ADDED Requirements

### Requirement: Classify Google quota and billing exhaustion separately from brief rate spikes

The backend SHALL classify hard quota/billing/key rejections (`429` with `RESOURCE_EXHAUSTED`, `quota`, `billing`, or `limit: 0`; `403`; `400`/`401` invalid key; including `Google.GenAI.ApiException`) separately from brief transient `429` spikes, transitioning `AiCapabilityService` to `paused` immediately without multi-day retries.

#### Scenario: Hard quota exhaustion pauses AI immediately

- **WHEN** a workflow task or batch submission receives a `429` `RESOURCE_EXHAUSTED` or `limit: 0` rejection
- **THEN** `AiCapabilityService` transitions to `paused` and preserves uploaded photos, PDF, or URL without retrying 10 times

### Requirement: Surface contextual paused notices and manual-only resume

When `aiStatus` is `paused`, calm contextual notices SHALL appear only on `/capture`, Settings (`/profile/settings`), and interrupted Home activity rows with a `Finish recipe yourself` action. Resuming to `active` SHALL occur only via Settings `Check again` (`POST /api/settings/ai-status/check`) or server restart.

#### Scenario: Member finishes an interrupted capture manually

- **WHEN** an AI capture is paused or failed with a preserved `recipeId`
- **THEN** Home `CaptureActivitySheet` offers `Finish recipe yourself` routing to that recipe's editor

#### Scenario: Member checks AI availability again in Settings

- **WHEN** a member activates `Check again` in Settings while `aiStatus` is `paused`
- **THEN** `POST /api/settings/ai-status/check` probes Gemini once and restores `active` only if the probe succeeds
