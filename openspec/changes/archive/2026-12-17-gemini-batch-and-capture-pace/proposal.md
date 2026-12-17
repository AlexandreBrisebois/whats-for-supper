# Proposal

## Why

What's for Supper (WFS) is a self-hosted BYOK household application where every family pays Gemini directly through its own `GEMINI_API_KEY`. Currently, every AI workload—live single-recipe captures, hero image regenerations, 300-recipe corpus rebuilds, bulk pending imports, and full search reindexes—calls synchronous standard-tier Gemini endpoints one item at a time. With `models/gemini-3-pro-image` accounting for 51–67% of per-recipe cost (~\$0.165 live) and `gemini-3.8-flash` standard pricing doubling on January 1, 2027, weekend scanning of 100 recipe cards, corpus rebuilds, and hero refreshes incur avoidable full-price spend and 429 bursts, while `/capture` forces a `/home` round-trip after every single recipe.

## Outcome and Scope

Deliver an end-to-end, household-friendly **Capture Speed & Native Gemini Batch/Flex** capability that cuts operator BYOK Gemini spend by ~50% on non-urgent workloads without sacrificing tonight's supper responsiveness or Family Cookbook visual quality.

This change covers Decisions `D1`–`D6` grounded in the live `Slice 0` BYOK transport probe (`docs/design/plans/gemini-batch-and-capture-pace-plan.md`, `D2` verified 2026-12-16) and the approved `Slice 2A` SVG design and journey boards (`docs/design/visual-language/designs/`):

- **Resolved decisions (locked before Wave 3):**
  - **`D1` Hurry vs. No-Rush Policy & Always-Batched Hero Regeneration:** `Fast` capture runs 100% Live—including `GenerateHero`—so `is_ready = true` lands in ~2 min for tonight's supper. `No rush` (`economy`) captures, bulk rebuilds/imports, search reindexing, backfills, and **all explicit hero regenerations** (`POST /api/recipes/{id}/hero/regenerate` and `POST /api/recipes/{id}/originals`) run through 50%-discounted Batch/Flex execution. Hero regeneration keeps the existing `hero.webp` and `is_ready = true` visible until the replacement arrives.
  - **`D2` Verified Hybrid Economy Transport (`Slice 0` 2026-12-16):** `gemini-3.8-flash` `economy` workflows use `/v1beta/openai/` `service_tier="flex"` with isolated economy concurrency and extended `503 UNAVAILABLE` capacity backoff (observed 6/15 Flex `503`s while standard succeeded 9/9). `models/gemini-3-pro-image` uses native `Google.GenAI` `Files` + `Batches` (`:batchGenerateContent`, skipping `thought: true` image parts and normalizing output to WebP; deleting uploaded input blobs and completed batch jobs to clean output files). `gemini-embedding-2` bulk embeddings use `:asyncBatchEmbedContent` (`1536` dimensions).
  - **`D3` Zero-Batch Hygiene (already shipped in `Slice 1A`):** Compact ~1.8 KB prompt summaries, no duplicate `ClassifyRecipeVegetarian` LLM calls, and static system prompts are already in place and preserved.
  - **`D4` Three-Surface Era 3 UX (approved `Slice 2A` SVGs):** Auto-saving Settings `Capture speed` (`Fast` vs. `No rush`), `/capture` `CaptureSaveDock` (`Save` + `+ Add` rapid-scan loop + session-sticky `No rush` checkbox + single `×`/`Done` exit auto-flush), and Home calm non-spinning `queued_batch` bar & `QueuedBatchCapturesGroup` sheet (`original/0` thumbnail, `Process now (~2 min)` promotion, `Start overnight run (up to 24h)` flush).
  - **`D5` Mandatory AI Hero Gate (Hard Guardrail):** Every AI-ingested recipe MUST obtain an AI-generated `hero.webp` before `RecipeReady` sets `is_ready = true`. Raw `original/*` card scans are NEVER published as `hero.webp` and `GenerateHero` is never skipped in `economy` mode.
  - **`D6` Dual Coalescing Window + Flush:** Collect `economy` batch items up to `100` items (or `40 MB` raw media) or quiet window of `60s` for server bulk/hero-regen jobs and `600s` (10 min) for interactive `No rush` captures, with explicit flush via `POST /api/captures/batch/flush` and best-effort auto-flush on rapid-scan exit (`Done` / `×`).
- **Explicit exclusions:**
  - Multi-recipe third-party archive parsers (`.zip` / `.paprikarecipes` / `.melarecipes`, `H1`) remain deferred.
  - Inbound cloud webhooks (`H2`) are excluded for NAT/home-server topology; polling via `AiBatchPollerHostedService` is authoritative.
  - Existing Zero-AI paths (`wfs-share` `2.0` `.txt`, `recipes-import` `schemaVersion: 2`, `sync-from-disk`, and `recipe-corpus-rebuild` v3 fast path when `!force`) remain 100% Zero-AI.
  - Observed `Slice 0` limitation: Gemini responses do not expose billing price or key tier directly (hero batch returned `serviceTier: "SERVICE_TIER_STANDARD"` in metadata); discount verification remains an operator billing-console observation.

## What Changes

- **Durable Batch Engine & Economy Execution (`background-processing`):**
  - Add PostgreSQL tables `ai_batch_jobs` and `ai_batch_job_items` (`api/database/schema.d/140-ai-batch-jobs.sql`) with submit-and-park workflow task coordination that never holds a `Processing` lease past `WorkflowZombieReaper`'s 15-minute cutoff.
  - Add `GeminiBatchClient` (`Google.GenAI` `Files` + `Batches` + `:asyncBatchEmbedContent`, `DEMO_MODE` zero-AI guard, 48-hour Files API blob & batch job cleanup, `thought: true` image part filtering), `AiBatchCoordinatorService` (`D6` coalescing + live promotion), and `AiBatchPollerHostedService` (60s active poll with idle backoff and Postgres advisory lock).
  - Add isolated `economy` `IChatClient` (`service_tier="flex"`, 15-minute timeout, extended `503` backoff, separate throttle semaphore from live `ExtractRecipe`, heartbeat-safe lease handling).
- **Capture Pace Setting, Intake & Rapid-Scan Loop (`recipe-capture`):**
  - Add typed `GET /api/settings/capture-pace` and `PUT /api/settings/capture-pace` (`{ pace: "fast" | "economy" }`, default `"economy"`, reserving `capture_pace` against generic `POST /api/settings/{key}`).
  - Add optional `processingPace` (`fast | economy`) across `POST /api/recipes`, `POST /api/recipes/capture-pdf` (updating the strict multipart metadata whitelist), `POST /api/recipes/capture-url`, and `POST /api/recipes/describe`.
  - Add auto-saving `Capture speed` (`Vitesse d’ajout`) card to `/profile/settings` between `Usual portions` and `Search index`, with Demo Mode honesty note and inline `role="alert"` + `Retry`.
  - Add `/capture` `CaptureSaveDock` with side-by-side `Save` + `+ Add` rapid-scan loop, header session counter (`3 saved`), session-sticky `No rush (ready overnight)` checkbox (`Uncheck to prepare now (~2 min)` when preselected), and best-effort batch flush on `Done` / `×`.
  - Enforce `D5` readiness hold: `No rush` captures stay `is_ready = false` until both extraction and batched `GenerateHero` save `hero.webp`.
- **Home Calm `queued_batch` Queue & Escape Hatches (`capture-recovery`):**
  - Extend `CaptureActivityItemDto` with `stage: "queued_batch"`, `batchSubstate: "collecting" | "submitted" | null`, `canProcessNow: boolean`, and `imageCount: integer`.
  - Add `POST /api/captures/{id}/process-now` (`202`, marks queued batch items `promoted_live` and dispatches live extraction + hero immediately) and `POST /api/captures/batch/flush` (`202`, seals waiting collecting buckets).
  - Render calm non-spinning `queued_batch` Home summary bar (priority: `failed` > active `preparing`/`indexing` > `enrichment_paused` > `enriching` > `queued_batch`) and `QueuedBatchCapturesGroup` in `CaptureActivitySheet` with `48×48` `original/0` thumbnail, honest substate copy, `Process now (~2 min)`, and `Start overnight run (up to 24h)`.
  - Default `POST /api/recipes/imports/bulk` to `economy` execution.
- **Always-Batched Hero Regeneration & ETag Revalidation (`recipe-media`):**
  - Route `recipe-hero-regeneration` (`POST /api/recipes/{id}/hero/regenerate` and `POST /api/recipes/{id}/originals`) through batched `hero_image` execution (`60s` coalescing) by default while keeping `is_ready = true` and the current `hero.webp` visible.
  - **BREAKING (cache header behavior):** Replace `Cache-Control: public, max-age=31536000, immutable` on `GET /api/recipes/{id}/hero` with strong/weak `ETag`, `If-None-Match` → `304 Not Modified`, and `Cache-Control: public, max-age=60, must-revalidate`.
  - Show calm non-blocking `Hero refresh queued · Updates within 24h` (`Nouvelle image en file`) feedback in `RecipeDetailSheet` with `aria-disabled` / `Queued` trigger state, inline error handling, and `DemoAiActionGate` protection.
- **Bulk Search Batch Embeddings & Settings Ordering (`search-indexing`):**
  - Keep Phase-1 lexical search publication immediate, single-recipe `/reindex` live, `Fast` capture indexing live, and live query embeddings live; batch Phase-2 `gemini-embedding-2` vectors via `:asyncBatchEmbedContent` during `SearchReconciliationWorkflow` / `POST /api/management/backfill-search` and `economy` captures with `source_fingerprint` superseding safety.
  - Update `/profile/settings` card ordering so `Search index` sits strictly below `Usual portions` and `Capture speed`.
- **Bulk Corpus Rebuild Economy Default & Recovery Inventory (`data-backup-and-recovery`):**
  - Add optional `executionTier` (`economy | live`, default `economy`) to `CorpusRebuildRequest` (`POST /api/management/recipes/rebuild`) while preserving Zero-AI `TryFastPathV3Async` when `!force`.
  - Declare `capture_pace` in exact-recovery/Demo `family_settings` whitelists and `ai_batch_jobs` / `ai_batch_job_items` as ephemeral/cleared dispositions in `RecoveryDemoBaselineCoordinator`.
- **Live Hero Refresh & Stream Isolation (`household-live-updates`):**
  - Emit `hero_updated` SSE (`recipeId`, `etag`, `updatedAt`) on batched hero replacement so mounted recipe cards/detail views refresh automatically without page reload, isolated from voting-session recalculation and locks.

## Capabilities

### New Capabilities

_(None — all behaviors extend existing authoritative WFS domain capabilities.)_

### Modified Capabilities

- `background-processing`: Durable Gemini Batch job persistence, dual coalescing windows (`D6`), Files API blob lifecycle cleanup, non-`Processing` parked workflow tasks safe from `WorkflowZombieReaper`, isolated `economy` Flex tier execution with `503` backoff (`D2`), and crash-safe poller resumption.
- `recipe-capture`: Household `Capture speed` setting (`GET`/`PUT /api/settings/capture-pace`), per-intake `processingPace` parameter across photo/PDF/URL/describe, `/capture` `CaptureSaveDock` rapid-scan loop & session-sticky `No rush` toggle with auto-flush, mandatory AI hero readiness gate (`D1`/`D5`), and calm non-spinning `queued_batch` Home bar state.
- `capture-recovery`: `queued_batch` capture activity projection (`batchSubstate`, `canProcessNow`, `imageCount`), `QueuedBatchCapturesGroup` UI with `original/0` thumbnail, `POST /api/captures/{id}/process-now` live promotion, `POST /api/captures/batch/flush` manual flush, and `economy` default for bulk pending imports.
- `recipe-media`: Always-batched default `recipe-hero-regeneration`, revalidatable `ETag` + `If-None-Match` (`304`) + `Cache-Control: public, max-age=60, must-revalidate` on `GET /api/recipes/{id}/hero`, and non-blocking queued regeneration feedback in `RecipeDetailSheet`.
- `search-indexing`: Batched Phase-2 `gemini-embedding-2` vectors in `SearchReconciliationWorkflow` / `backfill-search` with preserved Phase-1 lexical readiness and `source_fingerprint` guard, plus Settings ordering below `Usual portions` and `Capture speed`.
- `data-backup-and-recovery`: `executionTier` (`economy | live`, default `economy`) on corpus rebuilds, and Demo/exact-recovery inventory classification for `capture_pace`, `ai_batch_jobs`, and `ai_batch_job_items`.
- `household-live-updates`: `hero_updated` SSE event publication and client hero revision refresh, isolated from voting-session recalculation alongside capture lifecycle events.

## Impact

- **Contracts & Generated Clients (Phase 0 / `Slice 2B`):**
  - `specs/openapi/paths/{captures,imports,management,recipes,settings}.yaml`
  - `specs/openapi/schemas/{common,grocery,management,schedule,settings,sse-stream-events}.yaml`
  - Bundled `specs/openapi.yaml` and Kiota output `pwa/src/lib/api/generated/**`
- **Database & Recovery (`Slice 3A`):**
  - `api/database/schema.d/140-ai-batch-jobs.sql` + `api/database/schema.sql`
  - `api/src/RecipeApi/Data/RecipeDbContext.cs`, `api/src/RecipeApi/Data/Configurations/AiBatchConfigurations.cs`
  - `api/src/RecipeApi/Services/Recovery/RecoveryDemoBaselineCoordinator.cs`, `RecoveryRestoreCoordinator.cs`
- **Backend Services & Controllers (`Slices 3A–3D`):**
  - `api/src/RecipeApi/Services/Ai/Batch/*`, `api/src/RecipeApi/Services/Ai/EconomyChatClientFactory.cs`, `api/src/RecipeApi/Infrastructure/DependencyInjection/AiBatchServiceCollectionExtensions.cs`
  - `api/src/RecipeApi/Services/Captures/{CaptureActivityReader,CaptureBatchActivityProjector}.cs`, `api/src/RecipeApi/Controllers/{CapturesController,SettingsController,RecipeController,PdfCaptureController,RecipeIngestionController,RecipeMediaController,ManagementController}.cs`
  - `api/src/RecipeApi/Services/Search/{EmbeddingBatchResultHandler,SearchReconciliationWorkflow,SearchIndexWorkflow}.cs`
  - `api/src/RecipeApi/Services/Agents/{HeroImageBatchResultHandler,RecipeHeroAgent}.cs`, `api/src/RecipeApi/Services/Recipes/{RecipeMediaService,RecipeImportBulkService}.cs`
  - `api/src/RecipeApi/Services/Management/RecipeCorpusRebuildService.cs`, `api/src/RecipeApi/Services/Workflow/WorkflowZombieReaper.cs`
  - `api/src/RecipeApi/Infrastructure/SseEventPublisher.cs`
- **Frontend PWA & Locales (`Slices 4A–4D`):**
  - `pwa/src/components/profile/CapturePaceSection.tsx`, `pwa/src/app/(app)/profile/settings/SettingsPageContent.tsx`
  - `pwa/src/components/capture/minimal/{useRapidCaptureSession.ts,CaptureSaveDock.tsx}`, `pwa/src/components/capture/MinimalCapture.tsx`, `CaptureHeader.tsx`, `PdfCaptureConfirmation.tsx`
  - `pwa/src/components/home/{QueuedBatchCapturesGroup.tsx,CaptureActivityBar.tsx,CaptureActivitySheet.tsx}`, `pwa/src/store/captureStore.ts`
  - `pwa/src/components/recipes/ActionGearMenu.tsx` / `RecipeDetailSheet` hero refresh + `hero_updated` revision bump
  - `pwa/src/locales/{en,fr}/{capture,home,recipes}.json`
  - Stateful Playwright mocks in `pwa/e2e/mock-api/routes/*`, `pwa/e2e/capture-pace-and-batch.spec.ts`, and post-implementation sync of `docs/design/visual-language/02-surfaces-controls-and-recovery.svg`
- **Approved Visual & Transport Anchors:**
  - `docs/design/plans/gemini-batch-and-capture-pace-plan.md` (`Slice 0` D2 telemetry & `D1`–`D6`)
  - `docs/design/visual-language/designs/{capture-visual-design-suite,capture-journeys,capture-activity-recovery-suite,capture-activity-recovery-journeys,settings-portions-and-reindex-suite,settings-portions-and-reindex-journeys,recipe-detail-sheet-suite}.svg`
