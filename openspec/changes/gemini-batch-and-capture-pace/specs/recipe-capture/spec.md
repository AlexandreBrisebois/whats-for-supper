# Spec Delta

## MODIFIED Requirements

### Requirement: Return directly to Home after accepted capture intake

When photo, link, PDF, or description capture returns a valid recipe ID (`202` or `201`) from primary Save, the client SHALL record pending tracking and navigate directly to `/home` without a countdown screen. From rapid-scan `+ Add`, the client SHALL stay on `/capture`, increment the saved count, and reset inputs. Family GOTO capture SHALL save the pending GOTO entry first.

#### Scenario: Accepted photo, link, or description intake navigates immediately to Home

- **WHEN** photo, link, or description submission succeeds via primary Save and returns a valid recipe ID
- **THEN** the client records the recipe ID in active-session pending tracking and navigates directly to `/home`
- **AND** no ten-second countdown or intermediate Done screen is displayed on `/capture`

#### Scenario: Accepted rapid-scan intake stays on Capture and resets draft

- **WHEN** photo, link, PDF, or description submission succeeds via `+ Add` and returns a valid recipe ID
- **THEN** the client records the recipe ID in active-session pending tracking, increments the header saved-count pill (`N saved` / `N enregistrées`), preserves the session pace checkbox state, and clears staged inputs on `/capture` without navigating to `/home`

#### Scenario: Family GOTO intake records pending GOTO item before returning Home

- **WHEN** photo, link, or description submission succeeds with Family GOTO intent and returns a valid recipe ID
- **THEN** the client saves the pending GOTO item referencing that recipe ID, records pending tracking, and navigates directly to `/home`

### Requirement: Present ambient in-flight capture status on Home

While captures are preparing, indexing, enriching, enrichment-paused, `queued_batch`, or failed, `/home` SHALL show a tappable Capture Activity Bar beneath `QuickCaptureTrigger` (`no + Add another`), prioritizing failed, active, enrichment-paused, enriching, then `queued_batch`. Queue-only bars SHALL show a calm static Garden summary with zero spinner and open the sheet on tap.

#### Scenario: Pending background capture displays ambient Home ribbon

- **WHEN** a person views `/home` while 1 or N parallel captures are preparing or indexing with no failures
- **THEN** Home renders the Capture Activity Bar directly beneath `QuickCaptureTrigger` with no `+ Add another` button, displaying the single item or parallel summary with a Hearth progress bar (`motion-reduce:animate-none` when `prefers-reduced-motion: reduce` is active)
- **AND** activating the bar opens the Capture Activity Sheet listing each parallel capture individually and making `Searchable` items tappable (`ChevronRight`) to open `/recipes?open=<recipeId>` (or `&reviewDuplicate=1` if suspected duplicate)

#### Scenario: Queued overnight batch renders calm static bar without spinner

- **WHEN** a person views `/home` while one or more captures are in `queued_batch` and no failed, active, or enriching items exist
- **THEN** Home renders a static Garden summary bar (`N recipes queued` / `Usually ready overnight · Tap to inspect`) with a non-animated clock icon, zero spinner or indeterminate progress animation, and opens the Capture Activity Sheet on tap

#### Scenario: Mixed live and overnight queue displays active bar with calm footer

- **WHEN** active live captures and `queued_batch` captures coexist with no failures
- **THEN** Home renders the active Hearth progress bar above a calm Garden footer summary (`N queued overnight · Usually ready by morning`)

#### Scenario: Failure prioritizes compact 2-line Hearth alert on Home

- **WHEN** at least one capture failure exists alongside or without parallel active or queued-batch imports
- **THEN** Home renders a compact 2-line Hearth recovery bar (`bg-white border-hearth-line`, `bg-terracotta-50` alert icon well, `text-hearth-ink` heading, no progress bar) that stays visually lighter than `QuickCaptureTrigger` above `TonightMenuCard`, and tapping it opens the Capture Activity Sheet

#### Scenario: Ribbon disappears once pending captures settle

- **WHEN** no capture workflows remain active, indexing, enriching, enrichment-paused, queued_batch, or failed
- **THEN** the Capture Activity Bar is removed from `/home`

### Requirement: Submit a single PDF with bounded multipart metadata

Save SHALL submit one PDF to POST `/api/recipes/capture-pdf` with the submitting member and optional `rating`, `notes`, and `processingPace`. The API SHALL accept exactly one file field named `file`, integer `rating` 0–3 (default zero), optional `notes` (blank becomes absent), and optional `processingPace` (`fast` or `economy`). Empty files, invalid multipart or metadata SHALL return 400, oversized files 413, and wrong extension, MIME or transport type 415 before creating an import.

#### Scenario: Accepted PDF intake

- **WHEN** an eligible request supplies one valid PDF transport file and allowed metadata (including optional `processingPace` of `fast` or `economy`)
- **THEN** the API responds 202 with `data.id` identifying the pending recipe

#### Scenario: Invalid multipart or metadata

- **WHEN** intake has missing, extra or wrongly named files, repeated or unknown metadata fields, an invalid `processingPace` value, or a noninteger or out-of-range rating
- **THEN** the API rejects it with 400 and does not create a pending recipe or workflow

#### Scenario: File size and type rejected by API

- **WHEN** intake exceeds the byte limit or supplies an incompatible file extension, MIME or transport type
- **THEN** the API returns 413 for the byte limit or 415 for the type mismatch without creating an import

## ADDED Requirements

### Requirement: Configure household default capture speed in Settings

The system SHALL expose typed `GET/PUT /api/settings/capture-pace` (`fast | economy`, default `economy`) and reject `POST /api/settings/capture_pace` with HTTP 400. `/profile/settings` SHALL render an auto-saving `Capture speed` card below `Usual portions` and above `Search index` with `aria-pressed` choices (`Fast`, `No rush`, `>= 48 CSS px`), Demo Mode note, and inline `Retry` alert on error.

#### Scenario: Fresh household defaults to No rush capture speed

- **WHEN** `GET /api/settings/capture-pace` is called before any pace preference has been saved
- **THEN** the API returns HTTP 200 with `{ data: { pace: "economy" } }`

#### Scenario: Tapping a Capture speed option auto-saves immediately

- **WHEN** a household member selects `No rush` (`Sans presse`) in Settings
- **THEN** the client sends `PUT /api/settings/capture-pace` with `{ pace: "economy" }` without requiring a separate Save button and marks the selected choice active with `aria-pressed="true"`

#### Scenario: Demo Mode saves Capture speed honestly without faking AI

- **WHEN** Demo Mode is active on `/profile/settings`
- **THEN** `Capture speed` remains configurable with `X-Demo-Generation` coordination and displays an inline note stating AI preparation is off in Demo Mode while the preference is saved for live mode

#### Scenario: Capture speed save error reverts selection with Retry

- **WHEN** `PUT /api/settings/capture-pace` fails
- **THEN** Settings reverts the optimistic selection to the prior pace and displays an inline `role="alert"` message (`Couldn’t save capture speed. Try again.`) with a `>= 48 CSS px` `Retry` control

#### Scenario: Generic settings endpoint rejects capture_pace

- **WHEN** a caller sends `POST /api/settings/capture_pace`
- **THEN** the API returns HTTP 400 without saving and directs callers to the typed capture-pace endpoint

### Requirement: Resolve capture processing pace across intake endpoints

Photo (`POST /api/recipes`), PDF (`POST /api/recipes/capture-pdf`), URL (`POST /api/recipes/capture-url`), and description (`POST /api/recipes/describe`) intake endpoints SHALL accept optional `processingPace` (`fast` or `economy`). When omitted or null, the API SHALL resolve the household `capture_pace` setting (default `economy`) and persist the resolved execution tier on the workflow. Unrecognized values SHALL return HTTP 400 before creating a recipe.

#### Scenario: Explicit per-capture pace overrides household default

- **WHEN** household `capture_pace` is `economy` and a capture submits `processingPace: "fast"`
- **THEN** the workflow runs with `fast` live execution across extraction and hero generation

#### Scenario: Omitted pace inherits household setting

- **WHEN** household `capture_pace` is `economy` and a capture omits `processingPace`
- **THEN** the workflow resolves `economy` execution automatically

### Requirement: Support rapid-scan dock, session-sticky pace, and exit auto-flush on Capture

`/capture` SHALL render `CaptureSaveDock` with side-by-side `>= 48 CSS px` primary `Save` and secondary `+ Add` actions plus a session-sticky `No rush (ready overnight)` checkbox (`>= 48 CSS px` row) initialized from household `capture_pace`, with zero billing jargon. When preselected, the row SHALL explain `Uncheck to prepare now (~2 min)`. Exiting via `Done` or top-right `×` after queuing economy items SHALL trigger a best-effort batch flush before leaving `/capture`.

#### Scenario: Rapid-scan session saves multiple cards in No rush and flushes on exit

- **WHEN** a member checks `No rush (ready overnight)`, saves three cards via `+ Add`, and activates `×` or `Done`
- **THEN** each card submits with `processingPace: "economy"`, the header displays `3 saved` (`3 enregistrées`), and exit issues a best-effort `POST /api/captures/batch/flush` before returning Home

#### Scenario: Unchecking No rush overrides one capture to Fast

- **WHEN** household default is `economy` (`No rush` preselected) and a member unchecks `No rush (ready overnight)` before saving
- **THEN** that submission sends `processingPace: "fast"` for ~2-minute live preparation

#### Scenario: Narrow 320px French and High Contrast AAA ergonomics

- **WHEN** `/capture` is viewed in French at `320 CSS px` / `200%` zoom or in High Contrast AAA mode
- **THEN** `Enregistrer`, `+ Ajouter`, `Sans presse (prête demain)`, `3 enregistrées`, and `Terminer` / `×` keep `>= 48 CSS px` tap heights, `>= 12 CSS px` text, AAA contrast (`>= 7.0:1`), and zero horizontal overflow

### Requirement: Require AI hero generation before finalizing capture readiness

Every AI-ingested capture SHALL complete AI hero generation (`hero.webp`) before finalization marks the recipe ready (`is_ready = true`). In `fast` mode, hero generation SHALL execute live; in `economy` mode, hero generation SHALL execute via the AI batch queue while holding `is_ready = false` until `hero.webp` is saved. Raw uploaded `original/*` photos SHALL NEVER be copied or published as `hero.webp`.

#### Scenario: Economy capture remains unready until batched hero completes

- **WHEN** an `economy` photo capture finishes text extraction and queues batched hero generation
- **THEN** the recipe stays `is_ready = false` (absent from `/recipes` browse/discovery) and its raw `original/0` card scan is not published as `hero.webp` until batched hero generation saves `hero.webp`

#### Scenario: Fast capture generates hero live before readiness

- **WHEN** a `fast` capture runs
- **THEN** `GenerateHero` executes synchronously on the live model so `hero.webp` and `is_ready = true` complete without entering the overnight batch queue
