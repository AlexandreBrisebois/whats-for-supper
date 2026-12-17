# Spec Delta

## MODIFIED Requirements

### Requirement: Serve an existing hero asset independently of recipe DTO reads

GET `/api/recipes/{id}/hero` SHALL return the asset stream and media type with an `ETag` header and `Cache-Control: public, max-age=60, must-revalidate` instead of immutable caching. Matching `If-None-Match` SHALL return HTTP 304 without body bytes, and missing heroes SHALL return HTTP 404 based on asset-store presence.

#### Scenario: Retrieve an existing hero stream

- **WHEN** the requested hero exists in the configured asset store and no matching `If-None-Match` is sent
- **THEN** GET returns HTTP 200 with raw binary, the store-provided media type, an `ETag` header, and `Cache-Control: public, max-age=60, must-revalidate`

#### Scenario: Revalidate unchanged hero image with If-None-Match

- **WHEN** a caller sends `GET /api/recipes/{id}/hero` with `If-None-Match` matching the current `hero.webp` `ETag`
- **THEN** GET returns HTTP 304 Not Modified with matching `ETag` and `Cache-Control` headers and zero response body bytes

#### Scenario: Request an absent hero asset

- **WHEN** the requested hero is absent from the configured asset store
- **THEN** GET returns HTTP 404 instead of a hero stream

### Requirement: Dispatch original-photo append from detail Edit

Loaded detail Edit SHALL offer a camera/file input action. Selecting its first file SHALL immediately send the original-photo upload without showing an intermediate upload-start toast, then show queued hero-refresh feedback on success while keeping the current hero visible, or upload-failure feedback on rejection. The input SHALL reset after completion. This dispatched action SHALL be separate from unsubmitted detail drafts.

#### Scenario: Upload a selected detail photo

- **WHEN** a person in loaded detail Edit activates the camera action and selects a file
- **THEN** the client posts that file to the loaded ID without showing `Uploading photo...` and shows calm queued hero-refresh feedback (`Hero refresh queued · Updates within 24h`) while keeping the current hero visible

#### Scenario: Finish a failed detail photo upload

- **WHEN** the detail photo upload rejects
- **THEN** the client shows `Failed to upload photo` and clears the input value for another selection

### Requirement: Accept an explicit hero-regeneration request after dispatch

POST `/api/recipes/{id}/hero/regenerate` (and `POST /api/recipes/{id}/originals`) SHALL dispatch `recipe-hero-regeneration` on batched `economy` execution by default and return HTTP 202. While queued or if regeneration fails, the recipe SHALL stay `is_ready = true` and keep its existing `hero.webp` intact until replacement bytes are saved and announced via `hero_updated`.

#### Scenario: Accept hero regeneration dispatch

- **WHEN** the explicit request dispatch resolves successfully for an already-ready recipe ID
- **THEN** the API returns HTTP 202, enqueues batched `recipe-hero-regeneration` (60-second bulk coalescing window), and leaves `is_ready = true` and the existing `hero.webp` intact until replacement bytes arrive

#### Scenario: Replacement hero updates disk asset and broadcasts hero_updated

- **WHEN** batched hero regeneration returns valid non-thought image bytes
- **THEN** the system normalizes and overwrites `hero.webp`, bumps the recipe timestamp, queues disk synchronization, and broadcasts `hero_updated` so clients refresh automatically

#### Scenario: Failed batched regeneration preserves current hero

- **WHEN** batched hero regeneration fails or produces no usable image
- **THEN** the existing `hero.webp` is not deleted and the recipe remains `is_ready = true`

### Requirement: Show immediate regeneration-request feedback in detail Edit

Loaded detail views SHALL offer hero regeneration (gated by `DemoAiActionGate`). Activation SHALL post regeneration, keep the current hero visible, disable repeat triggers (`Queued`), and show calm Garden feedback (`Hero refresh queued · Updates within 24h`) or an inline error on failure. Receiving `hero_updated` SHALL refresh the displayed hero automatically.

#### Scenario: Request regeneration from Edit

- **WHEN** a person activates hero regeneration for a loaded recipe and the request succeeds
- **THEN** the current plated hero stays visible, the regenerate trigger enters a disabled `Queued` state, and the calm Garden banner (`Hero refresh queued · Updates within 24h`) appears without blocking `Cook` or `Plan`

#### Scenario: Report regeneration request rejection

- **WHEN** the regeneration request rejects
- **THEN** detail retains the existing hero and shows `Couldn’t queue hero refresh. Try again.`

#### Scenario: Narrow 320px French and High Contrast AAA queued hero banner

- **WHEN** the queued hero refresh state is viewed in French at `320 CSS px` / `200%` zoom or in High Contrast AAA mode
- **THEN** `Nouvelle image en file` / `Mise à jour automatique d’ici 24 h` wraps without clipping alongside `Voir l’original` and `Cuisiner` (`>= 48 CSS px`) and maintains AAA contrast (`>= 7.0:1`)
