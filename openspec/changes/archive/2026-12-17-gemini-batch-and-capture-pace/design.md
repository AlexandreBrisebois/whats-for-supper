# Design

## Context and Existing Ownership

Refer to `openspec/changes/gemini-batch-and-capture-pace/proposal.md` for motivation, `D1`–`D6` decisions, and bounded scope.

### Observed Current Seams and Single Authoritative Owners

- **Workflow engine (`api/src/RecipeApi/Services/Workflow/`):**
  - `WorkflowWorker.cs` polls up to 10 due `Pending` tasks via `FOR UPDATE SKIP LOCKED` and dispatches them through `WorkflowTaskExecutor.cs` and `WorkflowThrottle.cs` (`ExtractRecipe = 1`, `GenerateHero = 2`, default `5`).
  - `WorkflowZombieReaper.cs` reclaims any `Processing` task whose `updated_at < utcNow - 15 minutes` back to `Pending` and increments `retry_count`.
  - `WorkflowCompletionReconciler.cs` marks an instance `Completed` when no `Waiting`, `Pending`, or `Processing` tasks remain (and no task is `Failed`), unless `Paused`.
  - `TaskStatus` enum currently holds `Waiting = 0`, `Pending = 1`, `Processing = 2`, `Completed = 3`, `Failed = 4`.
- **AI clients (`api/src/RecipeApi/Services/Ai/`):**
  - `GeminiOptions.cs` uses `https://generativelanguage.googleapis.com/v1beta/openai/` with `gemini-3.8-flash`, `models/gemini-3-pro-image`, and `gemini-embedding-2`.
  - `RecipeHeroAgent.cs` instantiates `Google.GenAI` (`2.5.0`) synchronously for `GenerateHero`; `GeminiEmbeddingProvider.cs` calls `:embedContent` synchronously per recipe.
  - `Slice 0` (2026-12-16) verified on a real BYOK key: `/v1beta/openai/chat/completions` accepts `"service_tier": "flex"` on `gemini-3.8-flash` (9/15 `200` in 3–79s; 6/15 `503 UNAVAILABLE` without `Retry-After`, requiring extended backoff); `Google.GenAI` `Files.UploadAsync` + `Batches.CreateAsync` (`:batchGenerateContent`) works on `models/gemini-3-pro-image` (returns 1024×1024 JPEG with a leading `thought: true` image part that MUST be skipped; `Files.DeleteAsync` cleans input files while deleting the batch job cleans the output file); `:asyncBatchEmbedContent` works on `gemini-embedding-2` (inline `1536`-d unit vectors).
  - `Slice 1A` (2026-12-16) already landed `CompactRecipePromptSummaryBuilder.cs`, `ClassifyRecipeVegetarianProcessor` short-circuiting when `CategorizeRecipe` produced `isVegetarian` in the same workflow instance, and static system prompts.
- **Capture intake, activity & media (`api/src/RecipeApi/`):**
  - Photo (`RecipeController.cs`), PDF (`PdfCaptureController.cs` — strict multipart key whitelist), URL (`RecipeIngestionController.cs` -> `CaptureUrl`), and Describe (`RecipeIngestionController.cs` -> `Describe`) trigger `recipe-import`, `url-import`, and `goto-synthesis`.
  - `CaptureActivityReader.cs` (`488` LOC, `88` branches, zero direct unit tests — CRAP hotspot) projects `GET /api/captures/activity` across `failed | preparing | indexing | enriching | enrichment_paused`.
  - `RecipeMediaController.cs` serves `GET /api/recipes/{id}/hero` with `Cache-Control: public, max-age=31536000, immutable` and exposes `POST /api/recipes/{id}/hero/regenerate` and `POST /api/recipes/{id}/originals` (both calling `RecipeMediaService.TriggerHeroRegenerationAsync`).
- **Settings, search, rebuild & recovery (`api/src/RecipeApi/`):**
  - `SettingsController.cs` / `Services/Family/SettingsService.cs` persist `family_settings` (`jsonb`) and reject reserved keys (`supper_servings_default`, `food_vocabulary_publication`) on generic `POST /api/settings/{key}`.
  - `RecoveryDemoBaselineCoordinator.cs` and `RecoveryRestoreCoordinator.cs` enforce strict whitelists on `family_settings` keys AND `DemoDispositions` for every `public` table (`ValidateDemoInventoryAsync` fails if any table or setting key is unclassified).
  - `SearchReconciliationWorkflow.cs` and `SearchIndexWorkflow.cs` own two-phase lexical-first + embedding search indexing with `source_fingerprint` superseding checks.
  - `RecipeCorpusRebuildService.cs` and `ManagementController.cs` own `POST /api/management/recipes/rebuild`, preserving `TryFastPathV3Async` Zero-AI rebuilds when `!force`.
  - `SseEventPublisher.cs` broadcasts capture events (`recipe_ready`, `recipe_searchable`, `recipe_enriched`, `recipe_enrichment_failed`, `capture_step_updated`, `recipe_failed`) isolated from voting-session recalculation.
- **PWA (`pwa/src/`):**
  - `MinimalCapture.tsx` + `useMinimalCaptureController.ts` (`351` LOC) own `/capture`.
  - `CaptureActivityBar.tsx` + `CaptureActivitySheet.tsx` (`409` LOC) + `captureStore.ts` own Home capture activity.
  - `SettingsPageContent.tsx` renders Settings sections in spec-ordered sequence (`Usual portions` -> `Search index` -> `Discovery` -> `Failed captures`).
  - `ActionGearMenu.tsx` / `RecipeDetailSheet` own detail hero regeneration triggers and recipe hero display.

## Decisions and Tradeoffs (Design-It-Twice)

### Boundary 1: Parking Workflow Tasks During Multi-Hour Gemini Batch Jobs

- **Option A — Dedicated `TaskStatus.WaitingForBatch` (value `5`) + explicit `ai_batch_jobs` / `ai_batch_job_items` tables (Chosen):**
  - When an `economy` processor (`GenerateHero` in batch mode) enqueues work into `AiBatchCoordinatorService`, it writes an `ai_batch_job_items` row referencing `(workflow_instance_id, workflow_task_id, recipe_id)` and returns a `BatchDeferredResult` sentinel recognized by `WorkflowTaskExecutor`, which transitions the `WorkflowTask` from `Processing` -> `WaitingForBatch` in the same commit boundary rather than `Completed`.
  - `WorkflowZombieReaper` ignores `WaitingForBatch` (only reclaims `Processing` > 15 min). `WorkflowCompletionReconciler` treats `WaitingForBatch` as an active non-terminal state (preventing premature `Completed` or downstream `SyncRecipe`/`RecipeReady` promotion).
  - When `AiBatchPollerHostedService` downloads terminal results, `HeroImageBatchResultHandler` saves `hero.webp`, transitions the parked `WorkflowTask` to `Completed`, and invokes `WorkflowCompletionReconciler` to promote `SyncRecipe` -> `RecipeReady`.
  - On `POST /api/captures/{id}/process-now`, `AiBatchCoordinatorService.PromoteRecipeToLiveAsync` marks open `ai_batch_job_items` as `promoted_live`, sets `executionTier = "fast"` in workflow parameters, and transitions any `WaitingForBatch` task back to `Pending` (`scheduled_at = null`) so `WorkflowWorker` dispatches it immediately on the live slot. Late batch results for `promoted_live` items are discarded cleanly.
- **Option B — Reschedule `Pending` tasks with `scheduled_at = now + 5m` polling inside the processor (Rejected):**
  - Re-acquires worker semaphore slots every 5 minutes for every queued recipe (100 cards = 1,200 useless worker wakeups/hour), inflates `workflow_processor_attempts` history, and tangles batch polling with task retry logic.
- **Why Option A wins:** Single authoritative owner (`AiBatchPollerHostedService`) for remote batch polling, zero `WorkflowZombieReaper` conflict, exact `D5` readiness hold (`SyncRecipe`/`RecipeReady` remain `Waiting` until `hero.webp` is written), and clean O(1) live promotion.

### Boundary 2: Economy `gemini-3.8-flash` Execution (`Flex` Tier vs. Multi-Wave Batch)

- **Option A — Hybrid `EconomyChatClientFactory` using `service_tier="flex"` on `/v1beta/openai/` + isolated economy semaphore + `Processing` heartbeat (Chosen, locked by `Slice 0` `D2`):**
  - `Fast` tasks continue using the standard low-latency `IChatClient` and existing `WorkflowThrottle` slots (`ExtractRecipe = 1`).
  - `Economy` tasks resolve a Flex-configured `IChatClient` (`service_tier = "flex"`, 15-minute HTTP timeout) gated by a dedicated `ExtractRecipe:economy` throttle semaphore so a 300-recipe rebuild never starves a live dinner capture.
  - Because `Slice 0` observed 6/15 Flex calls returning `503 UNAVAILABLE` ("high demand") with no `Retry-After`, `WorkflowTaskExecutor` treats Flex `503` as a recognized transient failure with extended exponential backoff (e.g., 30s -> 2m -> 5m -> 15m, higher retry budget for `economy` capacity `503`s) and active Flex executions touch `workflow_tasks.updated_at` via a lightweight heartbeat every 5 minutes so `WorkflowZombieReaper` never falsely reclaims a live 10-minute Flex call.
- **Option B — Multi-wave JSONL Batch API for Pass 1, Refiner, Pass 2, Description, Categorize (Rejected):**
  - Stretches a single capture across 4 sequential 24h waves (2–4 days), risks 48h Files API expiration mid-DAG, and duplicates `TwoPassRecipeExtractionCoordinator` validation/jitter-retry logic.

### Boundary 3: Household Capture Speed Setting Endpoint

- **Option A — Typed `GET /api/settings/capture-pace` and `PUT /api/settings/capture-pace` (`{ pace: "fast" | "economy" }`) reserving `capture_pace` (Chosen):**
  - Mirrors `PUT /api/schedule/servings` and `SettingsController` reserved-key enforcement (`supper_servings_default`, `food_vocabulary_publication`).
  - Guarantees typed Kiota request/response models (`CapturePaceDto`, `UpdateCapturePaceRequest`), schema-enforced enum validation (`400` on invalid pace), `X-Demo-Generation` (`412`) coordination so Demo Mode saves work honestly without faking AI, and automatic default `"economy"` when no `family_settings` row exists yet (never a confusing `404` on fresh installs).
- **Option B — Generic `GET/POST /api/settings/capture_pace` with untyped `SettingsDto.value` (Rejected):**
  - Forces callers to handle `404` as `"fast"`, leaks untyped `Record<string, unknown>` payloads into PWA and mocks, and lacks server-side enum validation.

### Boundary 4: Home `queued_batch` Activity Projection & Escape Hatches

- **Option A — Extend `CaptureActivityItemDto` (`stage: ... | queued_batch`, `batchSubstate: collecting | submitted | null`, `canProcessNow: boolean`, `imageCount: integer`) + `POST /api/captures/{id}/process-now` + `POST /api/captures/batch/flush` (Chosen):**
  - Keeps `GET /api/captures/activity` as the single authoritative feed for Home's `CaptureActivityBar` and `CaptureActivitySheet` (zero extra polling endpoints on `/home`).
  - `CaptureBatchActivityProjector.cs` is extracted as a dedicated collaborator (after pinning `CaptureActivityReader.cs` with `CaptureActivityReaderTests.cs`) so CRAP complexity drops rather than grows.
  - Including `imageCount` avoids guessing whether `/api/recipes/{recipeId}/original/0` exists (preventing 404 image errors on URL/description queued items).
- **Option B — Separate `GET /api/captures/batch-queue` endpoint and second Home store (Rejected):**
  - Doubles `/home` hydration requests, creates race conditions between active and queued lists during `"Process now"` promotion, and breaks single-bar priority coordination (`failed > active > paused > enriching > queued_batch`).

### Boundary 5: PWA Rapid-Scan Session & Settings/Detail Decomposition

- **Option A — Dedicated vertical collaborators matching `Slice 4A`/`4B`/`4C` ownership (Chosen):**
  - `CapturePaceSection.tsx` (auto-saving 2-up `aria-pressed` choices, zero Save button), `useRapidCaptureSession.ts` + `CaptureSaveDock.tsx` (keeps `MinimalCapture.tsx` & `useMinimalCaptureController.ts` slim; preserves `data-testid="capture-save-btn"`), and `QueuedBatchCapturesGroup.tsx` (keeps `CaptureActivitySheet.tsx` slim).
- **Option B — Inline rapid-scan and batch queue state into existing 350–409 LOC components (Rejected):**
  - Worsens existing hotspots and causes merge collisions across parallel Wave 4 workers.

## First Observable Slice

The first vertical slice after Phase 0 (`Slice 2B`) lands in `Slice 3A` + `Slice 3C`:

1. **Entry point:** Authenticated `POST /api/recipes` with `processingPace=economy` (or omitted after `PUT /api/settings/capture-pace` `{ "pace": "economy" }`), exercised via `TestWebApplicationFactory` + real PostgreSQL + fake `IGeminiBatchClient` at the external Google boundary.
2. **Affected seams:** `RecipeController` -> `RecipeImportAndStatusService` -> `WorkflowOrchestrator` (`executionTier = "economy"`) -> `RecipeHeroAgent` -> `AiBatchCoordinatorService` (`ai_batch_jobs` / `ai_batch_job_items`) -> `WorkflowTaskExecutor` (`WaitingForBatch`) -> `CaptureActivityReader` (`stage = "queued_batch"`, `batchSubstate = "collecting"`) -> `POST /api/captures/batch/flush` (`submitted`) -> `AiBatchPollerHostedService` -> `HeroImageBatchResultHandler` (`hero.webp` saved, `SyncRecipe`/`RecipeReady` promoted, `is_ready = true`, `recipe_ready` SSE emitted) — plus the escape-hatch branch `POST /api/captures/{id}/process-now` (`promoted_live` -> live `GenerateHero` -> `is_ready = true`).
3. **Real integration boundaries exercised:** PostgreSQL `psqldef` schema parity (`SchemaParityTests`), EF Core entity configurations, workflow DAG task promotion, `WorkflowZombieReaper` non-reclamation of `WaitingForBatch`, and `RecoveryDemoBaselineCoordinator` inventory validation. Only the outbound Google HTTP/SDK boundary (`IGeminiBatchClient` and `IChatClient`) is substituted in tests.

## State, Concurrency and Recovery

### Batch Job & Item State Machine

- **`ai_batch_jobs.status`:** `collecting` -> `submitting` -> `submitted` -> `running` -> (`succeeded` | `partially_succeeded` | `failed` | `cancelled` | `expired`).
  - Coalescing (`D6`): At most one `collecting` bucket per `(job_kind, model_id, coalescing_profile)`.
    - `bulk` profile (`embeddings`, `hero_regen`, `corpus_rebuild`): `flush_after_utc = created_at + 60s`.
    - `deferred_capture` profile (interactive `No rush` captures): `flush_after_utc = last_item_added_at + 600s` (sliding quiet window capped at `created_at + 1800s` so a continuous 30-minute scan still flushes cleanly).
    - Immediate seal trigger: `item_count >= 100`, estimated raw payload `>= 40 MB`, or explicit `POST /api/captures/batch/flush`.
  - Submission idempotency: `AiBatchPollerHostedService` acquires a Postgres transaction/session advisory lock before sealing `collecting` buckets (`collecting` -> `submitting`), uploads JSONL via `Files.UploadAsync` (streaming; required whenever inline payload exceeds 15 MB safety margin under Gemini's 20 MB ceiling, and always used for `hero_image` jobs), calls `Batches.CreateAsync` (`:batchGenerateContent` or `:asyncBatchEmbedContent`), persists `external_job_name` and `input_file_name`, and transitions to `submitted`.
  - Crash recovery during `submitting`: If the NAS restarts mid-upload before `external_job_name` is stored, startup/poller reconciliation resets stale `submitting` rows older than 5 minutes back to `collecting` (cleaning any orphaned `input_file_name` if recorded) so zero queued recipes are lost.
- **`ai_batch_job_items.status`:** `queued` -> `submitted` -> (`succeeded` | `failed` | `promoted_live` | `superseded`).
  - **`"Process now"` race (`promoted_live`):** `PromoteRecipeToLiveAsync` executes inside a DB transaction: updates matching `queued`/`submitted` `ai_batch_job_items` for the recipe to `promoted_live`, updates workflow instance parameters `executionTier = "fast"`, transitions any `WaitingForBatch` task to `Pending` (`scheduled_at = null`), and commits. If the remote batch job later returns a result for that `item_key`, `IBatchResultHandler` checks item status (`!= promoted_live`) and skips writing over the already-live hero.
  - **Search embedding superseding (`superseded`):** `EmbeddingBatchResultHandler` reloads `recipe_search_documents` and compares `source_fingerprint` before persisting vectors; stale batch vectors mark the item `superseded` without overwriting newer content.
  - **Hero image result validation (`Slice 0` finding):** `HeroImageBatchResultHandler` MUST skip candidate parts where `thought == true`, extract the final non-thought image bytes, convert/resize via `ImageService` to `400×400` WebP (`hero.webp`), and bump `recipe.UpdatedAt`. If Gemini returns text/refusal or zero non-thought images for a recipe, retry once on live `GenerateHero` or transition the parked task to failure handling **without** deleting an existing `hero.webp` (on regeneration) and **without** setting `is_ready = true` (on new captures, `D5`).
  - **Remote 48-hour Files API cleanup (`Slice 0` finding):** After ingesting results (or on `failed`/`cancelled`/`expired`), delete `input_file_name` via `Files.DeleteAsync` and delete the completed remote batch job via `Batches.DeleteAsync` (which cleans the `batch-{id}` output file that `Files.DeleteAsync` rejects with `400` due to ID length). Record cleanup completion timestamp so failed cleanup retries safely without leaking the 20 GB Files API cap.

### Poller Cadence & `DEMO_MODE` Guard

- `AiBatchPollerHostedService` runs every `60s` while any non-terminal `ai_batch_jobs` exist, backing off up to `300s` when idle and waking immediately via a `Channel`/signal on `EnqueueAsync` or `FlushCollectingBucketsAsync`.
- `DemoModeOptions.EnsureAiAvailable()` guards every outbound `GeminiBatchClient` call; in `DEMO_MODE`, zero remote Gemini calls are ever attempted, while `PUT /api/settings/capture-pace` remains allowed under `X-Demo-Generation` coordination.

## Persistence and Side Effects

### New Schema Fragment (`api/database/schema.d/140-ai-batch-jobs.sql`)

- **`ai_batch_jobs`**:
  - `id uuid primary key`
  - `job_kind text not null` (`hero_image`, `embeddings`)
  - `coalescing_profile text not null` (`bulk`, `deferred_capture`)
  - `model_id text not null`
  - `external_job_name text null`
  - `input_file_name text null`
  - `output_file_name text null`
  - `status text not null` (`collecting`, `submitting`, `submitted`, `running`, `succeeded`, `partially_succeeded`, `failed`, `cancelled`, `expired`)
  - `item_count integer not null default 0`
  - `succeeded_count integer not null default 0`
  - `failed_count integer not null default 0`
  - `flush_after_utc timestamptz not null`
  - `submitted_at timestamptz null`
  - `completed_at timestamptz null`
  - `remote_cleaned_at timestamptz null`
  - `error_message text null`
  - `created_at timestamptz not null`
  - `updated_at timestamptz not null`
  - Index: `idx_ai_batch_jobs_status_flush (status, flush_after_utc)`
- **`ai_batch_job_items`**:
  - `id uuid primary key`
  - `batch_job_id uuid not null references ai_batch_jobs(id) on delete cascade`
  - `recipe_id uuid not null references recipes(id) on delete cascade`
  - `workflow_instance_id uuid null references workflow_instances(id) on delete set null`
  - `workflow_task_id uuid null references workflow_tasks(id) on delete set null`
  - `item_key text not null` (unique per `batch_job_id`)
  - `source_fingerprint text null` (for embedding superseding checks)
  - `request_payload jsonb not null` (metadata/parameters only — NEVER store raw base64 photo blobs in Postgres; read `original/*` from disk at JSONL stream-upload time!)
  - `status text not null` (`queued`, `submitted`, `succeeded`, `failed`, `promoted_live`, `superseded`)
  - `error_message text null`
  - `created_at timestamptz not null`
  - `updated_at timestamptz not null`
  - Indexes: `uq_ai_batch_job_items_job_key (batch_job_id, item_key)`, `idx_ai_batch_job_items_recipe_status (recipe_id, status)`, `idx_ai_batch_job_items_workflow (workflow_instance_id)`

### Durability, Ordering & Side-Effect Boundaries

1. **No image blobs in PostgreSQL:** `ai_batch_job_items.request_payload` stores only recipe metadata, prompt mode, and `finishedDishImageIndex`. When sealing a `hero_image` batch job, `GeminiBatchClient` streams each recipe's `original/*` file directly from disk into the temporary JSONL upload stream, keeping Postgres lean and exact recovery snapshots fast.
2. **Hero regeneration side effects (`D1`):** `HeroImageBatchResultHandler` writes `hero.webp` to disk -> updates `recipes.updated_at` in Postgres -> completes parked task / queues `SyncRecipe` -> broadcasts `hero_updated` SSE (`{ recipeId, etag, updatedAt }`) post-commit. If SSE broadcast fails, `GET /api/recipes/{id}/hero` still converges on next revalidation via `ETag` + `Cache-Control: public, max-age=60, must-revalidate`.
3. **Recovery & Demo inventory:**
   - `family_settings` key `capture_pace` is added to the explicit household setting whitelists in `RecoveryDemoBaselineCoordinator.cs` and `RecoveryRestoreCoordinator.cs`.
   - `ai_batch_jobs` and `ai_batch_job_items` are registered in `RecoveryDemoBaselineCoordinator.DemoDispositions` as ephemeral/cleared on demo baseline capture, demo reset, and exact restore (so restored snapshots never resume stale external Google batch handles).

## Compatibility, Rollout and Reversal

- **Additive wire contract:** `processingPace` on capture intake endpoints, `executionTier` on `CorpusRebuildRequest`, and `batchSubstate`/`canProcessNow`/`imageCount` on `CaptureActivityItemDto` are additive and backward-compatible. Omitting `processingPace` inherits household `capture_pace` (default `"economy"`), preserving existing single-capture behavior for older clients.
- **Hero caching header change (`GET /api/recipes/{id}/hero`):** Replaces `Cache-Control: public, max-age=31536000, immutable` with `ETag` + `If-None-Match` (`304`) + `Cache-Control: public, max-age=60, must-revalidate`. Existing browser caches with stale `immutable` entries are also bypassed by PWA `?v=<etag-or-timestamp>` revision cache-busting when `hero_updated` SSE arrives.
- **Reversibility:** Setting household `capture_pace` back to `"fast"` immediately returns interactive captures to 100% live execution. Passing `executionTier: "live"` on `POST /api/management/recipes/rebuild` bypasses `economy` Flex/Batch on demand. Any recipe queued in `queued_batch` can be rescued individually via `POST /api/captures/{id}/process-now`.

## Operational Diagnosis

- **Structured logs (zero secret leakage):** Log `batchJobId`, `jobKind`, `externalJobName`, `status`, `itemCount`, `succeededCount`, `failedCount`, `durationMs`, and HTTP status codes (including Flex `503` retry count and backoff delay). NEVER log `GEMINI_API_KEY`, raw request headers, or image base64 bytes.
- **Distinguishing failure modes:**
  - `400` invalid tier/schema -> application bug (do not retry blindly).
  - `503 UNAVAILABLE` on Flex -> transient provider capacity (observed 40% rate in `Slice 0`; back off cleanly without marking recipe failed until extended retry budget exhausts).
  - `JOB_STATE_EXPIRED` / `JOB_STATE_FAILED` / missing non-thought image part -> surface item failure via standard capture recovery (`CaptureFailureDetailsDto` on demand; friendly household copy on Home/Settings).

## User Experience

Grounded directly in the approved `Slice 2A` SVG design and journey boards (`docs/design/visual-language/designs/`):

- **Settings (`/profile/settings` — `CapturePaceSection`):** Placed between `Usual portions` and `Search index`. Title `Capture speed` (`Vitesse d’ajout`), 2-up `aria-pressed` `min-h-12` choices `Fast` (`Rapide`) vs. `No rush` (`Sans presse`) with leading Check on active blush fill, silent auto-save via `PUT /api/settings/capture-pace` (no Save button), overnight hero-regeneration note, Demo Mode honesty card (`AI preparation is off in Demo mode. Your choice is saved for when live mode is active.`), and inline `role="alert"` + `Retry` (reverting optimistic toggle on failure).
- **Capture (`/capture` — `CaptureSaveDock` + `useRapidCaptureSession`):** Keeps primary `Save` (`Enregistrer`, `data-testid="capture-save-btn"`) dominant alongside `min-h-12` secondary `+ Add` (`+ Ajouter`) for multi-card rapid scan without `/home` bounce; header shows calm `N saved` (`N enregistrées`) pill and single locked `48×48` `×` (or `Done` / `Terminer` on hub) that best-effort flushes collecting batch items on exit. Session-sticky `No rush (ready overnight)` (`Sans presse (prête demain)`) checkbox inherits household default (preselected when `economy`, showing `Uncheck to prepare now (~2 min)` / `Décocher pour préparer (~2 min)`). Zero billing/API jargon on `/capture`.
- **Home (`CaptureActivityBar` & `CaptureActivitySheet` — `QueuedBatchCapturesGroup`):** Priority order: `failed` > active (`preparing`/`indexing`) > `enrichment_paused` > `enriching` > `queued_batch`. Queue-only bar shows calm static Garden clock icon (`14 recipes queued` / `Usually ready overnight · Tap to inspect`, zero spinner); mixed state shows active Hearth bar + Garden footer (`12 queued overnight · Usually ready by morning`). Sheet group `Queued overnight (N)` shows `Start overnight run (up to 24h)` (`Lancer le traitement (24 h)`) when any item is `collecting`, `48×48` `original/0` thumbnail per photo capture (proving work is safe while `is_ready = false`), honest substate (`Waiting for next batch` vs. `Sent for background processing · Up to 24h`), and full-width `min-h-12` `Process now (~2 min)` (`Traiter maintenant`).
- **Recipe Detail (`RecipeDetailSheet`):** Regenerating a hero keeps the current plated hero and `is_ready = true` intact, disables repeat taps (`aria-disabled` / `Queued`), shows calm Garden banner `Hero refresh queued · Updates within 24h` (`Nouvelle image en file` / `Mise à jour automatique d’ici 24 h`), inline error alert on rejection, and `DemoAiActionGate` in Demo Mode. On `hero_updated` SSE, refreshes the image seamlessly.
- **Accessibility invariants:** Standard AA and High Contrast AAA (`:root[data-contrast="high"]`, `>= 7.0:1` text/icon contrast, `2px` `#191512` focus ring with `4px` offset), `>= 48×48 CSS px` (`min-h-12`) interactive targets, `>= 12 CSS px` sentence-case EN/FR copy, `320px` / `200%` zoom reflow with `min-w-0` and zero horizontal overflow, and `motion-reduce:animate-none` (zero spinner on `queued_batch`).

## Risks and Deferrable Questions

- **Risk — Flex `503 UNAVAILABLE` spikes during bulk rebuilds:** Observed at 40% (6/15) in `Slice 0`. Mitigated by extended `economy` retry backoff, isolated `ExtractRecipe:economy` semaphore, and operator `executionTier: "live"` override on `POST /api/management/recipes/rebuild`.
- **Risk — Gemini Files API 20 GB project quota under large photo batches:** Mitigated by 40 MB/100-item batch sealing cap and explicit post-ingestion `Files.DeleteAsync` (input) + `Batches.DeleteAsync` (output) cleanup with retry tracking.
- **Deferrable observation (cannot change scope or contract):** Confirming the 50% Batch/Flex dollar discount on the operator's Google Cloud / AI Studio billing console after Wave 3 runs real jobs (no Gemini API response exposes unit price).
