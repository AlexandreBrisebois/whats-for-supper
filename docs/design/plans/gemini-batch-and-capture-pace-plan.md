# Gemini Batch API, Bulk Migrations & Household Capture Pace Plan

> **Grounded in:** [North Star](../creative-direction-north-star.md), [Visual Language Reference](../visual-language-reference.md), [Designer Skill](../../../.agents/skills/designer/SKILL.md), [Everyday Household lens](../../../.agents/prompts/busy-review.md), and [Review Panelists](../../../.agents/prompts/review-panelists.md).

What's for Supper (WFS) is a single-household, self-hosted BYOK application where each household funds Gemini directly through its own `GEMINI_API_KEY`. Today, every AI workload—live single-recipe captures, hero image regenerations, 300-recipe corpus rebuilds, bulk pending imports, and library-wide search reindexing—calls synchronous standard-tier Gemini endpoints one item at a time.

This Dual-Audience Work Plan turns the empirical 283-recipe corpus & v3 cold-run cost audit into an actionable, modularity-verified roadmap: **read-only BYOK tier verification (`Wave 0`) → immediate zero-batch token savings (`Wave 1`) → mandatory `/designer` SVG-first UX & `/openspec-propose` contract anchor (`Wave 2`) → native Gemini Batch + Flex backend (`Wave 3`) → calm rapid-scan & background queue UX (`Wave 4`)**.

---

## Executive Decision Guide (How to Read & Action This Plan)

- **`P0 Must-Have`:** Fixes blocked tasks, dishonest state, premature unready recipe visibility, broken raw-card heroes, or dead ends during real household moments.
- **`P1 Should-Have`:** Cuts operator BYOK Gemini spend by ~50% on bulk migrations, hero regenerations, and 100-card scan sessions while removing single-capture round-trip friction.
- **`P2 Nice-to-Have`:** Internal token compaction, implicit prompt-cache hygiene, and SVG sentence-case ratchet cleanup.
- **`Hold / Defer`:** Intentionally deferred or explicitly rejected options recorded in Section 6 so future sessions do not relitigate them.

### Non-Negotiable Architecture & Product Invariants

```mermaid
flowchart LR
  W0["Wave 0 (Slice 0): Read-Only BYOK Batch + Flex Spike"] --> W1["Wave 1 (Slice 1A): Zero-Batch Token Cleanups"]
  W1 --> W2A["Wave 2 (Slice 2A): /designer SVG Suites + Journeys"]
  W2A --> W2B["Wave 2 (Slice 2B): /openspec-propose + OpenAPI Phase 0"]
  W2B --> W3A["Wave 3 (Slice 3A): DB + GeminiBatchClient + Poller"]
  W3A --> W3B["Slice 3B: Search Batch Embeddings"]
  W3A --> W3C["Slice 3C: Hero Batch + Regen + ETag"]
  W3A --> W3D["Slice 3D: Bulk Rebuild + Flex/Batch DAG"]
  W3B --> W4["Wave 4 (Slices 4A-4C -> 4D): Parallel PWA UX + AA/AAA Verify"]
  W3C --> W4
  W3D --> W4
```

1. **Hurry vs. No-Rush Readiness & Mandatory AI Hero Rule (`D1`, `D5`):**
   - **Never skip AI hero generation (`models/gemini-3-pro-image`) and never publish raw `original/*` photos as `hero.webp`:** Photo `0` is tagged as the finished dish by default and is almost always the full printed meal-kit/recipe card (text, borders, step insets), which looks broken in Family Cookbook recipe cards. Every AI-ingested recipe MUST obtain an AI-generated `hero.webp` before `RecipeReady` sets `is_ready = true`.
   - **In a hurry (`Fast` / Live capture — default for cooking tonight):** Runs 100% Live across all steps—**including `GenerateHero`**—so `hero.webp` and `is_ready = true` complete in ~1.5–2.5 minutes and the recipe appears in `/recipes` ready to cook tonight.
   - **Not in a hurry (`No rush` capture, bulk rebuilds/imports, backfills,search reindex):** Routes through 50%-discounted Batch / Economy execution, holding `is_ready = false` on new captures until both extraction and batched `GenerateHero` complete (with a 1-tap **"Process now"** escape hatch on Home that promotes all unfinished steps—including live `GenerateHero`—to `Fast`).
   - **Hero regeneration on already-ready recipes (`POST /api/recipes/{id}/hero/regenerate` and `POST /api/recipes/{id}/originals`):** Always batched by default (`D1`). The recipe stays `is_ready = true` with its current `hero.webp` while the replacement hero runs in the background Batch API; on completion, `GET /api/recipes/{id}/hero` cache validation (`ETag` / `must-revalidate`, replacing blind 1-year `immutable`) + SSE refreshes clients cleanly.
2. **Submit-and-Park Durability (`WorkflowZombieReaper` Safety):** `WorkflowWorker` reclaims `Processing` tasks older than 15 minutes ([WorkflowWorker.cs](../../../api/src/RecipeApi/Services/Workflow/WorkflowWorker.cs#L82-L86)). Batch jobs (minutes to 24h SLO) MUST persist in `ai_batch_jobs` / `ai_batch_job_items` and complete via `AiBatchPollerHostedService` polling (home servers have no public webhook ingress), never blocking `ExecuteAsync`.
3. **20 MB Inline Ceiling & 48-Hour Files API Hygiene:** Multimodal batch payloads exceeding Gemini's 20 MB inline limit MUST upload via `Google.GenAI` `client.Files` (2 GB/file, 20 GB project cap, 48h TTL) and explicitly delete ephemeral remote blobs once terminal results are ingested.
4. **Preserved Zero-AI & Two-Phase Search Guarantees:** Boundary 3 `wfs-share` `2.0` `.txt` bundles, `recipes-import` (`schemaVersion: 2`), `sync-from-disk`, and `recipe-corpus-rebuild`'s v3 fast path remain 100% Zero-AI. Bulk search reconciliation continues publishing Phase-1 lexical search immediately before batching Phase-2 embeddings, enforcing `source_fingerprint` superseding checks when batch vectors return.

### Empirical Cost Baseline (283-Recipe Corpus + 24-Recipe Cold-Run Telemetry)

- **Observed corpus & telemetry:** Cold-run average on `gemini-3.8-flash` is **23,575 tokens/recipe** for Pass 1 (`11,911`) + Pass 2 (`11,664`) ([schema-org-recipe-v3-experiment-results.md](../../archive/schema-org-recipe-v3-experiment-results.md#L18)); median photo count = **2** (`431 KB` median WebP); median v3 `recipe.json` = **54.6 KB** (~14K tokens); median search `documentText` = **877 chars** (~250 tokens).
- **Rate schedule:** `gemini-3.8-flash` intro pricing (\$0.75 in / \$3.75 out per 1M) doubles on **January 1, 2027** (\$1.50 in / \$7.50 out per 1M). `models/gemini-3-pro-image` bills \$2 in / \$12 text-thinking / \$120 image-out per 1M (`1,120` tokens @ 1K/2K = \$0.134/img + thinking ≈ **\$0.165/hero**). `gemini-embedding-2` bills \$0.20 / 1M text tokens (**\$0.00005/recipe**). Batch API & Flex Tier apply a **50% discount**.

| Scenario                                                 | Live Cost (Dec '26 → Jan '27) | Batch / Economy (-50%) |   Household Savings   | Primary Cost Driver                                  |
| :------------------------------------------------------- | :---------------------------: | :--------------------: | :-------------------: | :--------------------------------------------------- |
| **1 fresh photo capture** _(cook tonight)_               |        \$0.25 → \$0.33        |    \$0.12 → \$0.16     |  **\$0.12 – \$0.16**  | `GenerateHero` (67% Dec '26 / 51% Jan '27)           |
| **1 single hero regeneration**                           |            \$0.17             |         \$0.08         |      **~\$0.08**      | 100% `gemini-3-pro-image`                            |
| **100 scanned photo cards** _(weekend batch)_            |       \$24.60 → \$32.60       |   \$12.30 → \$16.30    | **\$12.30 – \$16.30** | Hero (~\$16.50 live) + 2-Pass Flash (~\$8–\$16 live) |
| **300-recipe v3 rebuild** _(`regenerateHero=false`)_     |       \$20.40 → \$40.80       |   \$10.20 → \$20.40    | **\$10.20 – \$20.40** | 2-Pass Flash extraction + categorization             |
| **300-recipe full DR rebuild** _(`regenerateHero=true`)_ |       \$69.90 → \$90.30       |   \$34.95 → \$45.15    | **\$34.95 – \$45.15** | Hero (~\$49.50 live) + 2-Pass Flash                  |
| **300–1,000 recipe search reindex** _(embeddings)_       |       \$0.015 – \$0.050       |   \$0.0075 – \$0.025   | **\$0.01 – \$0.025**  | Low-risk Batch API beachhead & zero-429 throughput   |

### Reconciliation With Sibling Active Plans

| Sibling Plan                                                  | Overlap Surface                                                                                                                                   | Reconciliation Rule                                                                                                                                                                                                                                                                                                                             |
| :------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Retired Format Removal Plan](retired-format-removal-plan.md) | `RecipeCorpusRebuildService.cs`, `ExtractRecipeProcessor.cs`, `SynthesizeRecipeProcessor.cs`, `recipe-corpus-rebuild.yaml`, `recipe-rebuild.yaml` | **Zero collision:** `Slice 1A` drops only `classify_vegetarian` in `recipe-rebuild.yaml`. When `retired-format-removal-plan.md` removes `mode: "upgrade"` (`upgrade-v3`), `Slice 3D` targets the surviving bare-metal `mode: "rebuild"` (`force-rebuild`) path (or wires both if `Slice 3D` runs first) without touching v2 schema constraints. |

### Mode A Modularity & Parallel Placement Audit (`task agent:modularity` + `task verify:plan`)

Pre-edit placement checks identified high-branching hotspots (`ExtractRecipeProcessor.cs` `469` LOC / `90` branches; `CaptureActivityReader.cs` `488` LOC / `88` branches with `CRAP risk`; `CaptureActivitySheet.tsx` `409` LOC; `PhotoCaptureSection.tsx` `374` LOC; `useMinimalCaptureController.ts` `351` LOC). New behavior is diverted into dedicated vertical collaborators, and parallel worker waves (`Slices 3B/3C/3D` and `Slices 4A/4B/4C`) are verified via `task verify:plan -- --workers` with **`0` direct collisions and `0` choke-point collisions**:

| Wave / Worker             | New Vertical Collaborator(s)                                                                                                                                     | Hotspot Protected                                                                                                                                                                        | `verify:plan` Collision Check                |
| :------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------- |
| **`Slice 1A`**            | `Services/Ai/CompactRecipePromptSummaryBuilder.cs`                                                                                                               | Keeps `RecipeAgentSupport.cs` (`336` LOC) & `RecipeHeroAgent.cs` (`197` LOC) slim                                                                                                        | Single-writer bounded slice                  |
| **`Slice 3A`**            | `Services/Ai/Batch/*`, `AiBatchServiceCollectionExtensions.cs`, `AiBatchConfigurations.cs`, `CaptureBatchActivityProjector.cs` + `CaptureActivityReaderTests.cs` | Pins `CaptureActivityReader.cs` CRAP risk before adding `queued_batch` projection; zero `Program.cs` churn                                                                               | Phase 0 foundation for Wave 3                |
| **`Slices 3B / 3C / 3D`** | `EmbeddingBatchResultHandler.cs` (`3B`) · `HeroImageBatchResultHandler.cs` (`3C`) · `EconomyChatClientFactory.cs` (`3D`)                                         | Disjoint backend seams (`search-batch` vs. `hero-batch` vs. `bulk-flex`)                                                                                                                 | **`ok: true` (`0` direct, `0` choke-point)** |
| **`Slices 4A / 4B / 4C`** | `CapturePaceSection.tsx` (`4A`) · `useRapidCaptureSession.ts` + `CaptureSaveDock.tsx` (`4B`) · `QueuedBatchCapturesGroup.tsx` (`4C`)                             | Prevents bloating `PhotoCaptureSection.tsx`, `useMinimalCaptureController.ts`, and `CaptureActivitySheet.tsx`; disjoint locale files (`recipes.json` vs. `capture.json` vs. `home.json`) | **`ok: true` (`0` direct, `0` choke-point)** |

### How to Kick Off Any Slice

- **Read-only spike (`Slice 0`):** Paste `Slice 0`'s Kickoff Prompt; writes evidence only to `scratch/` and updates `D2` in this plan (`0` repo code/spec mutations).
- **Bounded fix (`Slice 1A`):** Paste `Slice 1A`'s Kickoff Prompt directly (keeps `specs/` and `openspec/` untouched).
- **Mandatory `/designer` UX reshape (`Slice 2A`) → Contract anchor (`Slice 2B`):** Invoke `/designer` on `Slice 2A` first to author/update SVG suite + journey boards (`task design:check -- --strict-caps` + `task design:render` + PNG visual inspection), then promote to `openspec/changes/gemini-batch-and-capture-pace/` via `/openspec-propose` and regenerate Kiota clients in `Slice 2B` before any Wave 3/4 code edits.
- **Parallel implementation (`Slices 3B–3D` & `Slices 4A–4C`):** Dispatch sequentially or via `swarm-modularity` parallel workers after their foundation slice (`3A` / `2B`) commits, closing with a single `task verify` in `Slice 4D`.

---

## Open Decisions (Options + Panel & North Star Recommendations)

### Decision 1 · `D1` Hurry vs. No-Rush Readiness, Hero Timing & Hero Regeneration Policy _(Decided)_

- **The Decision:** Which recipe journeys must finish immediately with a live hero image so the household can see and cook the meal tonight, and which journeys should run through 50%-discounted batch processing?
- **Propositions:**
  - **Option A — Intent-split full-pipeline pacing + always-batched hero regeneration:** `Fast` (default interactive capture) runs 100% Live—including `GenerateHero`—so `is_ready = true` lands in ~1.5–2.5 minutes ready to cook tonight. `No rush` captures, bulk migrations/rebuilds, bulk imports, search reindexing, and **all explicit hero regenerations** (`POST /api/recipes/{id}/hero/regenerate` and `POST /api/recipes/{id}/originals`) run batched; new `No rush` captures remain `is_ready = false` until their batched hero + extraction finish (with a **"Process now"** live promotion escape hatch on Home).
  - **Option B — Publish `No rush` recipes early without a hero image while hero batch runs:** Mark `is_ready = true` after text extraction and backfill `hero.webp` hours later.
  - **Option C — Always batch `GenerateHero` even on `Fast` captures:** Save ~\$0.08 on every capture by deferring all hero images up to 24 hours.
- **Decided — Option A:**
  - **Panel & North Star validation:** Confirmed by product owner. Until `GenerateHero` and `RecipeReady` complete, a newly added recipe cannot appear cleanly in `/recipes` for tonight's supper (pruning Option C), and publishing early without a plated hero breaks card browsing clarity (pruning Option B). Conversely, regenerating an existing hero operates on an already-ready recipe that keeps displaying its current `hero.webp` until the batch replacement arrives.

### Decision 2 · `D2` Sequential Flash Extraction Transport in Economy Mode (`Flex Tier` vs. Multi-Wave `Batch API`) _(Verified — Option A (Hybrid))_

- **The Decision:** How should WFS obtain the 50% Gemini discount on sequential multi-pass `gemini-3.8-flash` workflows (`ExtractRecipe` P1 → Refiner → P2 w/ jitter retries → `GenerateDescription` → `Categorize*`) alongside native Batch API for `models/gemini-3-pro-image` and `gemini-embedding-2`?
- **Propositions:**
  - **Option A — Hybrid: `service_tier="flex"` for `gemini-3.8-flash` DAGs + Native `Google.GenAI` Batch API for Hero Images & Bulk Embeddings:** Pass `service_tier = "flex"` (-50%, synchronous 1–15m SLO) on the existing `/v1beta/openai/` client for `economy` Flash tasks (preserving `ExtractRecipeProcessor`, `TwoPassRecipeExtractionCoordinator`, and `WorkflowTaskExecutor` 429/503 retry staggering intact), while using native `Google.GenAI` `Files` + `Batches` (`batchGenerateContent` & `asyncBatchEmbedContent`) for Hero Images and Bulk Embeddings (where Flex is unsupported).
  - **Option B — Pure Multi-Wave JSONL Batch API for every step:** Decompose Pass 1, Refiner, Pass 2, Description, Categorization, Hero, and Embeddings into barrier-synchronized JSONL waves via `Google.GenAI` `Batches`.
  - **Option C — Batch Hero Images & Embeddings only; leave Flash on Standard Live tier:** Capture 51–67% of fresh-capture dollar savings with zero Flash changes, forfeiting 50% savings on v3 text rebuilds.
- **Verified — Option A (Hybrid)** _(`Slice 0` live BYOK probe, 2026-12-16; the key is not restricted from Flex):_
  - **Panel & North Star validation:** _Developer_ and _Tester_ strongly favor Option A because decomposing 2-pass extraction + temperature-jitter retries into 4 sequential 24h JSONL waves (`Option B`) stretches turnaround to 2–4 days, risks 48h Files API expiry mid-wave, and duplicates validation pipelines. `Slice 0` verifies `service_tier="flex"` on a real operator BYOK key in <1 hour before locking `Slice 3D`.
  - **Flex on `gemini-3.8-flash` (`POST /v1beta/openai/chat/completions`, Bearer key):**
    - Request: `{"model":"gemini-3.8-flash","messages":[…],"max_tokens":300,"service_tier":"flex"}`. Response: the usual `chat.completion` with `choices[]` and `usage{prompt_tokens,completion_tokens,total_tokens}`. An unknown tier returns `400 Invalid service tier … Valid values are: [default, auto, flex, priority]`.
    - Availability: 9 of 15 tiny Flex calls returned `200` in 3–79 s; the other 6 returned `503 UNAVAILABLE` ("high demand") within about 2 s, with no `Retry-After`. All 9 standard calls in the same window returned `200` in about 2 s. `Slice 3D` must treat Flex `503` as routine and back off for longer than the client's 3 quick retries.
    - Tier proof: the OpenAI-compatible response does not report the tier used. Native `:generateContent` with `"serviceTier":"flex"` does (`X-Gemini-Service-Tier: flex` and `usageMetadata.serviceTier: "flex"`); it succeeded on 1 of 4 calls.
  - **Hero batch on `models/gemini-3-pro-image` (`Google.GenAI` `2.5.0`, 1 text-prompt item):**
    - `Files.UploadAsync` (`application/jsonl`) returned `files/{id}`, `state: ACTIVE`, `expirationTime` 48 h later. JSONL line: `{"key":"hero-1","request":{"contents":[…],"generationConfig":{"thinkingConfig":{…},"maxOutputTokens":2048}}}`.
    - `Batches.CreateAsync` sent `POST /v1/models/gemini-3-pro-image:batchGenerateContent` with `{"batch":{"inputConfig":{"fileName":"files/{id}"},"displayName":…}}` and returned `{"name":"batches/{id}","metadata":{"state":"BATCH_STATE_PENDING","batchStats":{…}}}`.
    - Finished in 1 min 55 s. The result is at `response.responsesFile` (SDK `Dest.FileName`), one line per item: `{"key","response":{"candidates":[…],"usageMetadata":{…}}}`. Output was a 1024×1024 JPEG, not the 400×400 WebP the prompt asks for. The model reviews its own image while thinking: an image part with `thought: true` came before the final one. Here both had identical pixels, but they would differ if the model revised its image, so result handling must skip thought parts.
    - Cleanup: `Files.DeleteAsync` works on the input file. It returns `400` on the output file (`batch-{id}` exceeds the 40-character ID limit); deleting the batch job removes that file.
  - **Embedding batch on `gemini-embedding-2` (`POST /v1beta/models/gemini-embedding-2:asyncBatchEmbedContent`, 2 strings):**
    - Request: `{"batch":{"displayName":…,"inputConfig":{"requests":{"requests":[{"request":{"model","content","outputDimensionality":1536},"metadata":{"key":"e1"}},…]}}}}`.
    - Finished in 2 min 5 s. Results are inline at `response.inlinedResponses.inlinedResponses[]` as `{"response":{"embedding":{"values":[…]}},"metadata":{"key":"e1"}}`, each with 1536 values at unit length.
  - **Job states:** observed `BATCH_STATE_PENDING` → `BATCH_STATE_RUNNING` → `BATCH_STATE_SUCCEEDED` in raw JSON and `JOB_STATE_PENDING` → `JOB_STATE_RUNNING` → `JOB_STATE_SUCCEEDED` through the SDK. The SDK also defines `JOB_STATE_FAILED`, `JOB_STATE_CANCELLED`, `JOB_STATE_EXPIRED` and `JOB_STATE_PARTIALLY_SUCCEEDED`; none of these were observed.
  - **Not established:** the key's billing tier (no response exposes it), the 50% discount (no response includes a price, and the hero batch reported `serviceTier: "SERVICE_TIER_STANDARD"`; check the billing console), and behavior with full-size extraction prompts, image inputs or large batches.

### Decision 3 · `D3` Immediate Zero-Batch Token & Prompt Hygiene (`Slice 1A`) _(Decided)_

- **The Decision:** Should WFS fix the three observed token-waste bugs across Live and Economy runs before adding Batch infrastructure?
- **Propositions:**
  - **Option A — Ship all three cleanups upfront as bounded `Slice 1A`:** Project compact ~1.5 KB recipe text instead of raw ~54.6 KB v3 `recipe.json` into `GenerateDescription` and fallback `GenerateHero` (-95% input tokens), remove redundant `classify_vegetarian` after `categorize_recipe` in `recipe-rebuild.yaml`, and move dynamic `IMPORT_TARGET_LANGUAGE` text out of system instructions so ~2K-token static prefixes qualify for automatic 90% Gemini Implicit Context Caching.
  - **Option B — Defer prompt/DAG cleanups until after Batch API ships:** Leave current prompts untouched.
- **Decided — Option A:**
  - **Panel & North Star validation:** Confirmed by product owner. Cuts waste on **every** live dinner capture immediately with zero contract or UX risk.

### Decision 4 · `D4` Capture Pace, 100-Recipe Rapid Scan Loop & Mandatory `/designer` Gate _(Decided)_

- **The Decision:** How should a household member scanning 100 recipe cards opt into background batch savings without cluttering everyday single-recipe capture or forcing 100 `/home` redirects?
- **Propositions:**
  - **Option A — Cohesive 3-surface Era 3 design gated by `/designer` SVG-first boards:** (1) Operator Settings `CapturePaceSection` (`Fast` default vs. `No rush · Lower AI cost`); (2) `/capture` clean primary `Save Recipe` dock plus **"Save & add another"** rapid-scan loop (stays on `/capture` with calm `"3 saved"` pill and `Done` / `×` exit) and a session-sticky **"No rush — save in background"** disclosure (or **"Need this tonight?"** 1-tap Live override when default is `No rush`); (3) Home `CaptureActivityBar` / `CaptureActivitySheet` calm non-spinning **`queued_batch`** group with original card thumbnail, **"Process now"** single-recipe live promotion, and **"Send batch now"** queue flush. **Mandatory `/designer` SVG boards first.**
  - **Option B — Per-capture toggle on `/capture` only (redirecting to `/home` after each save):** Simple checkbox on `/capture` with no rapid-scan loop or Settings default.
  - **Option C — CLI / Management API batching only:** Keep `/capture` 100% live with no UI option.
- **Decided — Option A (with mandatory `/designer` execution in `Slice 2A` before OpenSpec/code):**
  - **Panel & North Star validation:** Confirmed by product owner. _Mom_ and _Busy Review_ prune Option B (100 redirects to `/home` and 100 toggle taps turn weekend digitizing into data-entry misery while adding 5:15 PM clutter). _Grandparents_ and _Brand-New User_ require human-time framing (_"Usually ready overnight"_, never _"Gemini Batch API"_) and the **"Process now"** escape hatch (_There are no dead ends in the app_).

### Decision 5 · `D5` Mandatory AI Hero Illustration — Never Skip or Use Raw Card Scans _(Decided — Hard Guardrail)_

- **The Decision:** Should Economy / Batch mode ever skip AI hero generation when a user has uploaded a photo tagged as `selectedDishPhotoIndex`?
- **Propositions:**
  - **Option A — Always run AI hero generation (`models/gemini-3-pro-image`), batching it when not in a hurry:** Never skip `GenerateHero` and never copy `original/0` into `hero.webp`.
  - **Option B — Allow skipping `GenerateHero` and displaying the tagged `original/*` photo directly on recipe cards:** Save ~\$0.083/recipe in Economy mode by reusing the uploaded photo.
- **Decided — Option A (Option B permanently rejected):**
  - **Panel & North Star validation:** Confirmed by product owner: photo `0` is tagged as the finished dish by default and is almost always a full printed recipe card; rendering raw card scans across Home, Discovery, and Browse ruins the Family Cookbook aesthetic (_Character to preserve_). Batching `GenerateHero` already cuts its cost by 50% without degrading visual quality.

### Decision 6 · `D6` Coalescing Window Before Submitting a Gemini Batch Job

- **The Decision:** How long should `AiBatchCoordinatorService` collect incoming `economy` items before sealing and uploading a `.jsonl` job to Gemini?
- **Propositions:**
  - **Option A — Context-aware dual window + manual `"Send batch now"` flush:** Seal immediately on `maxItems = 100` (or `40 MB` raw media) OR after **`60 seconds` quiet** for explicit server bulk/hero-regen jobs (`backfill-search`, `recipes/rebuild`, `imports/bulk`, `hero/regenerate`), and after **`10 minutes` quiet** during interactive `No rush` `/capture` sessions so a 100-card phone scan packs cleanly into 1–2 batch jobs (with an instant `"Send batch now"` button in `CaptureActivitySheet` and auto-flush when tapping `"Done"` on a rapid-scan session).
  - **Option B — Fixed 1-hour timer for all batch kinds:** Always wait 60 minutes before submitting to Gemini.
  - **Option C — Zero coalescing (1 Gemini Batch job per recipe):** Submit a 1-line JSONL batch job immediately on every save.
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** _Developer_ prunes Option C (submitting 100 separate Files API + Batch jobs during a 100-card scan risks Gemini concurrent batch job quota limits). _UX Researcher_ prunes Option B (an extra dead hour before a single hero regen or search reindex even reaches Google feels sluggish). Auto-flushing when exiting a rapid-scan session (`Done`) gives both clean packing and fast submission.

---

## Prioritized Roadmap Summary

- [x] **Slice 0 · P0 Live BYOK Gemini Batch & Flex Tier Verification Spike (`W0.1`)** — Read-only `scratch/` probe against a real operator `GEMINI_API_KEY` confirming `Google.GenAI` `2.5.0` `Files` + `Batches` (`gemini-3-pro-image`, `gemini-embedding-2` `asyncBatchEmbedContent`, `gemini-3.8-flash`) and `/v1beta/openai/` `service_tier="flex"` behavior to lock `D2`. _(Done 2026-12-16: `D2` verified as Option A (Hybrid). Flex is available on the operator key, but 6 of 15 calls returned a capacity `503` while all 9 standard calls succeeded. The 1-item hero batch and 2-item embedding batch each finished in about 2 minutes. File upload and input-file delete work; the output file is removed by deleting the batch job. The 50% discount was not visible in any response. Details under `D2`.)_
- [x] **Slice 1A · P2 Zero-Batch Token & Prompt Hygiene (`W1.1`, `W1.2`, `W1.3`)** — Bounded backend cleanup: compact ~54.6 KB `recipe.json` to ~1.5 KB for `GenerateDescription` & fallback `GenerateHero` (-95% input tokens), drop duplicate `classify_vegetarian` in `recipe-rebuild.yaml`, and keep system prompts static for automatic 90% Implicit Context Caching. _(Done 2026-12-16: median prompt projection 54.6 KB → 1.8 KB across 282 local recipes, also applied to the `SynthesizeRecipe` description fallback; `classify_vegetarian` stays in the YAML per spec and reuses the fact only when `CategorizeRecipe` produced it in the same workflow instance; the extraction refinement turn also carries the translation request. `task test:api` 2314 passed, `task lint:api` clean. Cache-hit rates not measured live.)_
- [x] **Slice 2A · P0 Mandatory `/designer` SVG Suites & Journey Boards (`W2.1`)** — Execute `/designer` workflow on capture, activity/recovery, settings, and detail SVG boards (`Standard AA`, `High Contrast AAA`, `320px` / `200%` EN+FR reflow, `task design:check -- --strict-caps` + `task design:render` PNG inspection). _(Done 2026-12-16: Rendered baseline PNGs, updated all 7 SVG boards for D1/D4/D5/D6, ran `task design:check -- --strict-caps` (`0 error(s)`, warnings reduced `59` → `20`, `34` ratcheted legacy errors), `task design:stale` (`0` stale), and visually inspected rendered PNG slices under `/tmp/wfs-design-renders-slice2a/`.)_
- [x] **Slice 2B · P0 OpenSpec Proposal & Phase 0 OpenAPI / Kiota Contract Anchor (`W2.2`, `W2.3`)** — Translate approved `Slice 2A` SVGs into `openspec/changes/gemini-batch-and-capture-pace/` via `/openspec-propose`, update `specs/openapi/`, and regenerate `pwa/src/lib/api/generated/**`. _(Done 2026-12-16: Created `openspec/changes/gemini-batch-and-capture-pace/` with `proposal.md`, Design-It-Twice `design.md`, 7 capability delta specs, and vertical-slice `tasks.md`; updated 10 OpenAPI 3.1 partials, bundled `specs/openapi.yaml` (`221 schemas, 110 paths`), and regenerated `pwa/src/lib/api/generated/**`. Verified: `task spec:check -- gemini-batch-and-capture-pace --type change` passed (`0` errors/warnings), `task gen:client:check` passed, `task typecheck` passed, `task agent:drift:mocks` passed; `task check:contracts` reported only the expected Phase-0 unimplemented Wave 3/4 deltas — 4 new routes in `agent:drift:routes`/`agent:reconcile` and 5 new properties across 3 existing DTOs in `agent:drift:schemas`, zero unrelated drift.)_
- [x] **Slice 3A · P1 Core Postgres `ai_batch_jobs` Schema, `GeminiBatchClient`, Coordinator, Poller & Activity Pinning (`W3.1`, `W3.2`)** — Declarative `psqldef` tables, `Google.GenAI` Files/Batches client (with `DEMO_MODE` zero-call guard and 48h blob cleanup), 60s poller, live-promotion command seam, and `CaptureActivityReaderTests` + `CaptureBatchActivityProjector`. _(Done 2026-12-16: `ai_batch_jobs` / `ai_batch_job_items`, `GeminiBatchClient`, coordinator, submitter/ingestor and 60s poller (5 min when idle, Postgres advisory lock), `WaitingForBatch` parking, typed `capture-pace` setting, `processingPace` intake, `queued_batch` activity, `process-now` and `batch/flush`. Verified: `task test:api` 2470 passed / 0 skipped, `task test:database` 452 passed / 0 skipped, `lint:api`, `agent:drift:schemas`, `agent:drift:routes`, `gen:client:check`, `agent:boundaries` clean. `check:contracts` still fails on exactly 4 missing Playwright mocks, owned by Slice 4D. Evidence rung 4; `IGeminiBatchClient` was doubled and no live Gemini batch ran. Only `executionTier` is persisted: no `IBatchResultHandler` is registered and nothing enqueues until Slices 3B–3C. Bulk window follows the delta spec (60s of quiet, 30 min ceiling), not the fixed `created_at + 60s` in `design.md`. `WaitingForBatch` is reported as `Waiting` because the locked workflow enum has no batch value.)_
- [x] **Slice 3B · P1 Worker `search-batch`: Bulk Search Embeddings via `asyncBatchEmbedContent` (`W3.3`)** — Keep Phase-1 lexical search instant while batching Phase-2 `gemini-embedding-2` vectors in `SearchReconciliationWorkflow` with `source_fingerprint` superseding safety. _(Done 2026-12-16: reconciliation saves the keyword document, then enqueues the `embeddings` / `bulk` item; `economy` captures do the same through `index-recipe-search`; `EmbeddingBatchResultHandler` writes under a row lock and discards results for older text, a retired model or a deleted recipe. `/reindex`, `fast` captures and search queries stay live. Verified: `task test:api` 2515 passed / 0 skipped, `task test:database` 452 passed / 0 skipped, `lint:api`, `agent:boundaries`, `agent:drift:schemas`, `agent:drift:routes`, `gen:client:check` clean. `check:contracts` still fails on exactly the 4 Playwright mocks owned by Slice 4D. Evidence rung 4; `IGeminiBatchClient` was doubled and no live Gemini batch ran.)_
- [x] **Slice 3C · P0 Worker `hero-batch`: Batched Hero Generation, Batched Hero Regeneration & Hero ETag Revalidation (`W3.4`, `W3.5`)** — `HeroImageBatchResultHandler` (`models/gemini-3-pro-image`), default-batched `recipe-hero-regeneration`, readiness gate for `No rush` captures, and `ETag` / `must-revalidate` on `GET /api/recipes/{id}/hero`. _(Done 2026-12-16: `economy` captures and forced hero rebuilds enqueue a `hero_image` item and park `GenerateHero`; `HeroImageBatchResultHandler` saves the final non-thought image as 400×400 WebP before the database commit and sends `hero_updated` after it; a failed regeneration keeps the current hero and pauses the workflow. `fast` captures stay live, but a live answer without an image now fails the step instead of letting the recipe become ready. `recipe-hero-regeneration.yaml` is unchanged: its `force: true` already selects the batch path, and it runs no `SyncRecipe` because a hero change must not recalculate voting. Verified: `task test:api` 2549 passed / 0 skipped, `task test:database` 452 passed / 0 skipped, `lint:api`, `agent:boundaries`, `agent:drift:schemas`, `agent:drift:routes`, `gen:client:check` clean. `check:contracts` still fails on exactly the 4 Playwright mocks owned by Slice 4D. The PWA has no `hero_updated` listener until Slice 4C. Evidence rung 4; `IGeminiBatchClient` was doubled and no live Gemini batch ran.)_
- [x] **Slice 3D · P1 Worker `bulk-flex`: Economy Flash Execution & Bulk Rebuild / Import / Backfill Wiring (`W3.6`)** — Wire `recipe-corpus-rebuild`, `imports/bulk`, and categorization/vegetarian backfills to `economy` tier (`Flex` or 2-wave `Batch` per `Slice 0`) with tier-safe `WorkflowZombieReaper` lease handling. _(Done 2026-12-16: `EconomyChatClientFactory` sends `economy` Flash calls with `service_tier: "flex"` and a 15 min timeout, and every other call to the standard client. `WorkflowWorker` runs a live lane and an economy lane with separate slots, so a full rebuild never holds a live capture's `ExtractRecipe` slot. Corpus rebuilds, `imports/bulk` and both backfills default to `economy`; `executionTier: "live"` on a rebuild is stored as `fast`, which also keeps a forced hero live. A Flex `503` waits 30 s, 2 min and 5 min inside the call, then the task uses the existing retry schedule and at last pauses its workflow; it never moves to the standard tier. A 5 min `updated_at` heartbeat keeps an active call from `WorkflowZombieReaper`, which is unchanged and reclaims a crashed call 15 min after its last heartbeat. Demo Mode queues nothing. A rate limit (`429`) in either tier spaces out only pending tasks of the same processor and tier (`WorkflowTaskExecutor`, delta spec updated). Verified: `task test:api` 2592 passed / 0 skipped, `task test:database` 452 passed / 0 skipped, `lint:api`, `agent:boundaries`, `agent:drift:schemas`, `agent:drift:routes`, `gen:client:check` clean. `check:contracts` still fails on exactly the 4 Playwright mocks owned by Slice 4D. Evidence rung 4; outbound chat HTTP was doubled and no live Gemini call ran.)_
- [x] **Slice 4A · P1 Worker `pwa-settings-detail`: Settings Capture Pace & Detail Queued Hero Regen Feedback (`W4.1`)** — Auto-saving `CapturePaceSection` in `/profile/settings` and calm queued feedback on hero regeneration in `RecipeDetailSheet` (`recipes.json` EN/FR). _(Done 2026-12-16: added `lib/api/settings.ts` (`readCapturePace`/`saveCapturePace` with `noReplay` and `X-Demo-Generation`), `CapturePaceSection.tsx` placed between `UsualPortionsSection` and `QuickVotesSettingsSection` (and above `SearchIndexSection`) with rapid-tap sequence guard, revert + `role="alert"` + `Retry` on save failure, and Demo Mode honesty note; added `store/heroMediaStore.ts` (`getVersionedHeroUrl` preserving `demoGeneration` and `v`), `hero_updated` SSE listener in `useScheduleStream.ts` / `activityAndHostingStreamHandlers.ts` (with `demoSession.resetRequired` guard and zero week/voting/discovery/capture refresh), calm Garden queued banner + disabled `Queued` trigger on regenerate and photo upload in `RecipeDetailHeroAndHeader.tsx` / `useRecipeDetailActions.ts`, live revision updates in `RecipesListView.tsx` / `RecipesStackView.tsx`, EN/FR copy in `recipes.json`, and removed `EventsAwaitingAPwaListener` in `SseEventContractTests.cs`. Verified: `task test:unit` 250 files / 3057 passed / 0 skipped, `task typecheck`, `task lint:pwa` (0 errors, knip clean), `task test:api -- --filter SseEventContract` (2 passed / 0 skipped), `task lint:api`, `task agent:boundaries`, `WFS_PWA_PORT=3111 WFS_ISOLATED_RUNNER=1 task test:e2e -- e2e/recipes.spec.ts e2e/settings.spec.ts e2e/settings-portions-and-reindex.spec.ts` (20 passed / 0 skipped), and Chromium `320px` Standard & High Contrast check (`scrollWidth = 320`, `48px` targets); `task check:contracts` still fails only on the 4 missing Playwright mocks owned by Slice 4D.)_
- [x] **Slice 4B · P1 Worker `pwa-capture-rapid`: `/capture` "Save & Add Another" Rapid Scan & Session-Sticky Pace (`W4.2`)** — `useRapidCaptureSession` + `CaptureSaveDock` (`No rush` session toggle, `"Need this tonight?"` override, `"N saved"` counter, auto-flush on `Done`; `capture.json` EN/FR). _(Done 2026-12-16: added `useRapidCaptureSession.ts` with `RapidCaptureSessionProvider` across Photo/Link/Describe/PDF and `CaptureSaveDock.tsx` with `Save` + `+ Add` (`min-h-12`) and session-sticky `No rush (ready overnight)` checkbox + `Uncheck to prepare now (~2 min)` hint when default is `economy`; added `flushCaptureBatch()` to `lib/api/captures.ts` (best-effort `noReplay` flush on `×` only after economy saves, never from `Save`); plumbed `processingPace` through `useCapture.ts`, `lib/api/recipes/crud.ts`, `lib/pdfCapture.ts`, `usePhotoCaptureFlow.ts`, `useUrlCaptureFlow.ts`, `useDescribeCaptureFlow.ts`, and `PdfCapturePanel.tsx`; added `"N saved"` / `"N enregistrées"` Garden pill in `CaptureHeader.tsx` and EN/FR strings in `capture.json`. Verified: `task test:unit` 253 files / 3079 passed / 0 skipped, `task typecheck`, `task lint:pwa` (0 errors, knip clean), `task agent:boundaries`, `task agent:modularity` (`MinimalCapture.tsx` 224 LOC <= 228, `useMinimalCaptureController.ts` 296 LOC <= 351), `WFS_PWA_PORT=3111 WFS_ISOLATED_RUNNER=1 task test:e2e -- e2e/capture-flow.spec.ts e2e/pdf-capture.spec.ts e2e/capture-activity-recovery.spec.ts` (30 passed / 0 skipped, 0 `batch/flush` calls), Chromium `320px` EN/FR Standard & High Contrast (`scrollWidth = 320`, `>= 48px` targets, `flushCalled = 1` on `×` after economy save, `demoDockCount = 0`); `task check:contracts` still fails only on the 4 missing Playwright mocks owned by Slice 4D.)_
- [x] **Slice 4C · P0 Worker `pwa-home-queue`: Home Calm `queued_batch` Stage, `"Process Now"` & `"Send Batch Now"` (`W4.3`)** — Non-spinning `QueuedBatchCapturesGroup` in `CaptureActivityBar` / `CaptureActivitySheet` with original card thumbnail and 1-tap live promotion (`home.json` EN/FR). _(Done 2026-12-17: extended `CaptureActivityStage` with `'queued_batch'`, added `batchSubstate`/`canProcessNow`/`imageCount` normalization shared by `getCaptureActivity()` and `AppShellBootstrap.tsx`, added `processQueuedCaptureNow(id)` (`noReplay`), `hydrateSeq` arrival-order guard + `processQueuedCapture`/`flushQueuedBatch` in `captureStore.ts`, priority order (`failed > active > paused > enriching > queued_batch`) + static Garden queue-only bar + mixed Hearth/Garden footer in `CaptureActivityBar.tsx`, `QueuedBatchCapturesGroup.tsx` with `48×48` `original/0` thumbnail when `imageCount > 0`, `Start overnight run (up to 24h)` when `collecting`, `Process now (~2 min)` when `canProcessNow`, double-tap locks, and inline `role="alert"` errors, plus EN/FR copy in `home.json`. Verified: `task agent:modularity` (`CaptureActivitySheet.tsx` `409` → `393` LOC), `task test:unit` 254 files / 3101 passed / 0 skipped, `task typecheck`, `task lint:pwa` (0 errors, knip clean), `task agent:boundaries`, `WFS_PWA_PORT=3111 WFS_ISOLATED_RUNNER=1 task test:e2e -- e2e/capture-activity-recovery.spec.ts e2e/capture-flow.spec.ts` (21 passed / 0 skipped, 0 `process-now` or `batch/flush` calls), real-browser `320px` EN/FR Standard & High Contrast check (`scrollWidth = 320`, `48px` targets, focus restoration); `task check:contracts` still fails only on the 4 missing Playwright mocks owned by Slice 4D.)_
- [x] **Slice 4D · P0 End-to-End Mock Parity, AA/AAA Visual Accessibility & Full `task verify` (`W4.4`)** — Stateful Playwright mock routes, `320px` / `200%` EN/FR reflow + `assertCookbookVisualA11y` (`aa` & `aaa`), generated maps, and single repository `task verify`. _(Done 2026-12-17: cleared 4C carry-over items — proved synchronous `promotingRef`/`flushingRef` double-tap locks in `QueuedBatchCapturesGroup.test.tsx`, replaced plain `Error('DemoAiUnavailable')` with Kiota 403 shape, formatted 4C files and extracted `PreparingCapturesGroup.tsx` bringing `CaptureActivitySheet.tsx` from `413` → `350` LOC; added stateful Playwright mocks in `mock-api/captures/state.ts`, `routes/system-capture.ts`, `routes/recipes/{crud,media}.ts`, `routes/bootstrap.ts`, `MOCK_IDS`, and `builders.captureActivityItem`; added `pwa/e2e/capture-pace-and-batch.spec.ts` (registered in `e2e-suites.cjs`) passing `9/9` (`45/45` on `--repeat-each=5`) and `59/59` across the 7-spec E2E regression run; synced `02-surfaces-controls-and-recovery.svg` to the 8-section Settings stack (`task design:check -- --strict-caps` 0 errors/0 warnings); regenerated `docs/generated/route-map.md`; `task check:contracts`, `task gen:client:check`, `task agent:drift:mocks`, and `task test:agent` (379 Python + 35 Node tests) all passed.)_

---

## Wave-by-Wave Evaluation Matrix

### Wave 0 & Wave 1 — Pre-Contract Evidence & Immediate Token Savings

| ID         | Proposal                                                                                                                                                                | Household Litmus (`busy-review`)                                                        | Panelists Signal (`review-panelists`)                                                    | North Star Fit & Priority                                   |
| :--------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------- | :---------------------------------------------------------- |
| **`W0.1`** | Read-only BYOK probe for `Google.GenAI` `Batches`/`Files` (`gemini-3-pro-image`, `gemini-embedding-2`) and `/v1beta/openai/` `service_tier="flex"` (`gemini-3.8-flash`) | Pass — zero user-visible risk; prevents building an unsupported transport               | _Developer & Tester:_ Eliminates SDK/tier guesswork before freezing OpenSpec `design.md` | **`P0 Must-Have`** _(`Trust and accessibility throughout`)_ |
| **`W1.1`** | Compact ~54.6 KB v3 `recipe.json` to ~1.5 KB summary in `GenerateDescription` & fallback `GenerateHero`                                                                 | Pass — faster live descriptions & lower cost with identical output quality              | _Developer:_ Cuts ~95% input bloat (~13.5K tokens/call saved) on both Live and Batch     | **`P2 Nice-to-Have`** _(`Carry the work, preserve choice`)_ |
| **`W1.2`** | Remove duplicate `classify_vegetarian` task after `categorize_recipe` in `recipe-rebuild.yaml`                                                                          | Pass — faster rebuilds, zero behavioral change (`CategorizeRecipe` owns `isVegetarian`) | _Developer:_ Single authoritative owner for vegetarian classification                    | **`P2 Nice-to-Have`** _(`Carry the work, preserve choice`)_ |
| **`W1.3`** | Keep `ExtractRecipe` / `SynthesizeRecipe` system instructions static (move `IMPORT_TARGET_LANGUAGE` to user message)                                                    | Pass — preserves translation behavior while unlocking automatic 90% prefix cache hits   | _Developer:_ Enables Gemini Implicit Context Caching across back-to-back captures        | **`P2 Nice-to-Have`** _(`Carry the work, preserve choice`)_ |

### Wave 2 — Mandatory `/designer` Visual Design & Contract Anchor

| ID         | Proposal                                                                                                               | Household Litmus (`busy-review`)                                                           | Panelists Signal (`review-panelists`)                                                                                                 | North Star Fit & Priority                                   |
| :--------- | :--------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------- |
| **`W2.1`** | `/designer` SVG suite + journey updates across `/capture`, Home `CaptureActivity*`, Settings, and Detail hero regen    | Pass — protects 5:15 PM single-capture clarity while eliminating 100-redirect scan fatigue | _UX Researcher, Mom & Grandparents:_ Enforces human-time EN/FR copy, `>= 48px` targets, `320px`/200% reflow, and zero spinner anxiety | **`P0 Must-Have`** _(`Carry the work` · `No dead ends`)_    |
| **`W2.2`** | `/openspec-propose gemini-batch-and-capture-pace` derived back from approved `Slice 2A` SVGs                           | Pass — locks honest readiness, recovery, and escape-hatch semantics before code            | _UX Researcher & Tester:_ Guarantees SVG ↔ OpenSpec ↔ E2E parity                                                                      | **`P0 Must-Have`** _(`Trust and accessibility throughout`)_ |
| **`W2.3`** | Phase 0 OpenAPI (`processingPace`, `queued_batch`, `process-now`, `batch/flush`, `capture_pace` setting) + Kiota regen | Pass — single contract source of truth                                                     | _Developer:_ Unblocks parallel backend (`3B–3D`) and frontend (`4A–4C`) workers cleanly                                               | **`P0 Must-Have`** _(`Trust and accessibility throughout`)_ |

### Wave 3 — Native Gemini Batch Engine, Hero Batching & Bulk Workflows

| ID         | Proposal                                                                                                                                                      | Household Litmus (`busy-review`)                                                  | Panelists Signal (`review-panelists`)                                                                                         | North Star Fit & Priority                                   |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------- |
| **`W3.1`** | `psqldef` `ai_batch_jobs` / `ai_batch_job_items` + `GeminiBatchClient` (`Files` + `Batches` + 48h cleanup + `DEMO_MODE` guard) + `AiBatchPollerHostedService` | Pass — survives NAS container restarts without losing queued family recipes       | _Developer & Tester:_ Avoids `WorkflowZombieReaper` 15m cutoff; deterministic `SchemaParityTests`                             | **`P1 Should-Have`** _(`Carry the work, preserve choice`)_  |
| **`W3.2`** | Pin `CaptureActivityReader` with direct tests + extract `CaptureBatchActivityProjector` & `PromoteToLiveAsync`                                                | Pass — accurate Home queue counts and instant `"Process now"` promotion           | _Developer:_ Clears `488`-LOC CRAP risk before extending capture activity                                                     | **`P0 Must-Have`** _(`There are no dead ends in the app`)_  |
| **`W3.3`** | Batch Phase-2 search embeddings (`asyncBatchEmbedContent`) in `SearchReconciliationWorkflow` while keeping Phase-1 lexical search instant                     | Pass — keyword search works immediately; no 429 storms during full reindex        | _Brand-New User & Developer:_ Preserves two-phase `search-indexing` contract & fingerprint guard                              | **`P1 Should-Have`** _(`Make it feel like their home`)_     |
| **`W3.4`** | Batched `GenerateHero` for `No rush` & bulk rebuilds + always-batched `recipe-hero-regeneration` (`D1`, `D5`)                                                 | Pass — saves 50% on the #1 cost driver while never showing ugly raw card scans    | _Mom & Designer:_ Keeps `is_ready = false` until plated hero exists on new captures; keeps existing hero visible during regen | **`P0 Must-Have`** _(`Character to preserve`)_              |
| **`W3.5`** | Replace `Cache-Control: immutable` on `GET /api/recipes/{id}/hero` with `ETag` + `must-revalidate` & SSE refresh                                              | Pass — regenerated hero actually appears on phones without clearing browser cache | _Developer & Tester:_ Fixes 1-year stale image bug on async hero updates                                                      | **`P0 Must-Have`** _(`Trust and accessibility throughout`)_ |
| **`W3.6`** | Economy Flash execution (`Flex` or 2-wave `Batch` per `Slice 0`) wired into `recipe-corpus-rebuild`, `imports/bulk`, and backfills                            | Pass — cuts 300-recipe rebuild & migration Flash spend in half automatically      | _Developer:_ Preserves v3 zero-AI fast path and allows explicit `executionTier: "live"` override                              | **`P1 Should-Have`** _(`Make it feel like their home`)_     |

### Wave 4 — Calm Household UX & End-to-End Accessibility Verification

| ID         | Proposal                                                                                                                                                   | Household Litmus (`busy-review`)                                                      | Panelists Signal (`review-panelists`)                                                                          | North Star Fit & Priority                                                   |
| :--------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------- |
| **`W4.1`** | Settings `CapturePaceSection` (`Fast` vs. `No rush`) + Recipe Detail calm queued hero-regen notice                                                         | Pass — operator sets household budget preference once; family doesn't face API jargon | _Grandparents & Brand-New User:_ Auto-saves like `Usual portions` (no extra `Save` gate); clear Demo Mode note | **`P1 Should-Have`** _(`Make it feel like their home`)_                     |
| **`W4.2`** | `/capture` `CaptureSaveDock` + `useRapidCaptureSession` (`"Save & add another"`, session-sticky `"No rush"`, `"Need this tonight?"`, auto-flush on `Done`) | Pass — 100 scanned cards added in one calm flow without 100 `/home` round-trips       | _Mom & Son:_ Everyday 1-recipe capture stays 1 tap; rapid session shows `"3 saved"` + crisp `Done` / `×` exit  | **`P1 Should-Have`** _(`Carry the work` · `Make participation worthwhile`)_ |
| **`W4.3`** | Home `CaptureActivityBar` & `QueuedBatchCapturesGroup` (`queued_batch` stage, original thumbnail, `"Process now"`, `"Send batch now"`)                     | Pass — zero 12-hour "stuck spinner" anxiety; changing supper plans takes 1 tap        | _Busy Review & Mom:_ Original card thumbnail proves photos are safe; `"Process now"` rescues tonight's supper  | **`P0 Must-Have`** _(`There are no dead ends in the app`)_                  |
| **`W4.4`** | Playwright stateful batch mocks + `assertCookbookVisualA11y` (`aa` & `aaa`) + `320px`/200% EN/FR reflow + full `task verify`                               | Pass — verified rendered contrast and touch ergonomics on narrow French phones        | _Tester:_ Proves zero regressions across all existing capture, recovery, and settings suites                   | **`P0 Must-Have`** _(`Trust and accessibility throughout`)_                 |

---

## Ready-to-Execute Brief: Slice 0 — Live BYOK Gemini Batch & Flex Tier Verification Spike

> **Why this matters (Human context):** Confirms in <1 hour against a real self-hosted BYOK `GEMINI_API_KEY` how `Google.GenAI` `2.5.0` handles Batch jobs for `models/gemini-3-pro-image` and `gemini-embedding-2`, and whether `service_tier="flex"` is active on `gemini-3.8-flash` (`/v1beta/openai/`), locking `D2` with observed facts before writing OpenSpec or production code.

### Scope

1. **`W0.1` · Read-only `scratch/` probe across all three WFS models**
   - **Owner:** Conversation `scratch/` script only (**0 repository source/spec edits**; update `D2` status note in `docs/design/plans/gemini-batch-and-capture-pace-plan.md` only)
   - **Current:** `D2` Hybrid (`Flex` + `Batch`) vs. Pure `Batch` rests on Gemini documentation; Tier-1/2 BYOK behavior for `gemini-3.8-flash` `service_tier="flex"` via `/v1beta/openai/` and `Google.GenAI` `2.5.0` `Batches.CreateAsync` on `models/gemini-3-pro-image` + `:asyncBatchEmbedContent` on `gemini-embedding-2` has not yet been observed against a WFS key.
   - **Target:** Run a minimal disposable probe (~1 tiny text prompt, ~1 400×400 hero batch line, ~2 embedding lines; total cost <\$0.15) using the local environment's `GEMINI_API_KEY` (never printing or logging the key), verify Files API upload + delete, record exact request/response JSON shapes and terminal `BatchJob` state names, and mark `D2` in this plan as `Verified — Option A (Hybrid)` or `Verified — Option B (2-Wave JSONL Batch for Flash)`.

### Verification Commands for Slice 0

```bash
git status --short
```

### Kickoff Prompt

```text
Execute Slice 0 (W0.1) from docs/design/plans/gemini-batch-and-capture-pace-plan.md. Read docs/design/plans/gemini-batch-and-capture-pace-plan.md and api/src/RecipeApi/Services/Ai/GeminiOptions.cs first. Never print, log, or echo GEMINI_API_KEY. Write a disposable probe in the conversation scratch/ directory (do NOT modify api/, pwa/, specs/, openspec/, or data/) that tests against the configured GEMINI_API_KEY: (1) /v1beta/openai/ chat completion on gemini-3.8-flash with service_tier="flex", (2) Google.GenAI 2.5.0 Files.UploadAsync + Batches.CreateAsync + Files.DeleteAsync on models/gemini-3-pro-image (1 item), and (3) asyncBatchEmbedContent on gemini-embedding-2 (2 short strings, 1536d). Record the observed shapes, turnaround, and whether D2 resolves to Option A (Hybrid Flex + Batch) or Option B (Pure Batch), mark Slice 0 [x] in docs/design/plans/gemini-batch-and-capture-pace-plan.md with the observed summary, and verify git diff touches only this plan file.
```

---

## Ready-to-Execute Brief: Slice 1A — Zero-Batch Token & Prompt Hygiene

> **Why this matters (Human context):** Immediately cuts ~95% of input token bloat on recipe description and fallback hero calls, removes a duplicate LLM call on every rebuilt recipe, and enables automatic 90% Gemini Implicit Context Caching across both Live and Batch runs (`D3`)—with zero UX, OpenAPI, or OpenSpec changes.

### Scope

1. **`W1.1` · Compact recipe prompt projection for `GenerateDescription` & fallback `GenerateHero`**
   - **Owner:** `api/src/RecipeApi/Services/Ai/CompactRecipePromptSummaryBuilder.cs` (**new**), `api/src/RecipeApi/Services/Agents/RecipeAgentSupport.cs`, `api/src/RecipeApi/Services/Agents/RecipeHeroAgent.cs`, `api/src/RecipeApi.Tests/Services/Ai/CompactRecipePromptSummaryBuilderTests.cs` (**new**)
   - **Current:** `RecipeAgentSupport.GenerateCandidateDescriptionAsync` (`line 233`) and `RecipeHeroAgent.CreateHeroImageAsync` fallback (`line 155`) embed the entire raw v3 `recipe.json` (median `54.6 KB` ≈ ~14,000 tokens of Schema.org `HowToDirection` bindings and IDs).
   - **Target:** Extract `CompactRecipePromptSummaryBuilder.Build(string recipeJson)` returning a concise JSON/text projection (`name`, `recipeCuisine`, `recipeYield`, `recipeIngredient[]`, and plain `HowToStep.text` lines without `HowToDirection` bindings/identifiers, ~1–2 KB ≈ ~400 tokens), falling back gracefully to truncated raw text only if JSON parsing fails. Wire into `GenerateCandidateDescriptionAsync` and `RecipeHeroAgent` fallback.
2. **`W1.2` · Remove redundant `classify_vegetarian` task from `recipe-rebuild.yaml`**
   - **Owner:** `api/src/RecipeApi/Workflows/recipe-rebuild.yaml`, affected workflow DAG tests in `api/src/RecipeApi.Tests/`
   - **Current:** `recipe-rebuild.yaml` (`lines 44–60`) runs `categorize_recipe` (`CategorizeRecipeProcessor`, which already computes and persists `IsVegetarian` using `VegetarianClassificationPolicy`) and then runs `classify_vegetarian` (`ClassifyRecipeVegetarianProcessor`), making a redundant LLM call per recipe. _(Check `openspec/specs/background-processing/spec.md` line 697 first: if removing `classify_vegetarian` from YAML conflicts with the spec scenario `"CategorizeRecipe, ClassifyRecipeVegetarian, RecipeReady"`, either short-circuit `ClassifyRecipeVegetarianProcessor` when `CategorizeRecipe` just stamped `IsVegetarian` in the same workflow instance—saving the LLM call with zero spec drift—or defer the YAML line removal to `Slice 2B`'s OpenSpec delta!)_
   - **Target:** Eliminate the duplicate vegetarian LLM call during `recipe-rebuild` without violating `openspec/specs/background-processing/spec.md` (zero edits to `openspec/` in `Slice 1A`).
3. **`W1.3` · Static system instructions for Implicit Context Caching**
   - **Owner:** `api/src/RecipeApi/Services/Agents/ExtractRecipeProcessor.cs`, `api/src/RecipeApi/Services/Agents/SynthesizeRecipeProcessor.cs`, unit tests in `api/src/RecipeApi.Tests/Services/Agents/`
   - **Current:** `ExtractRecipeProcessor` (`lines 121–126`) appends dynamic `IMPORT_TARGET_LANGUAGE` translation text onto the `instructions` system prompt string, mutating the ~2.2K-token prefix when language settings vary.
   - **Target:** Keep `instructions` strictly equal to the embedded markdown prompt (`extract-recipe.md`, `extract-web-recipe.md`, `synthesize-recipe.md`) and append `GetTranslationInstruction(configuration)` to the user message alongside `BuildUserReportedFocus`, preserving identical translation behavior and byte-identical system prompt prefixes.

### Verification Commands for Slice 1A

```bash
task test:api:unit
task test:api
task lint:api
```

### Kickoff Prompt

```text
Execute Slice 1A (W1.1, W1.2, W1.3) from docs/design/plans/gemini-batch-and-capture-pace-plan.md using TDD. Do NOT modify specs/ or openspec/. (1) Add CompactRecipePromptSummaryBuilder.cs + unit tests and wire it into RecipeAgentSupport.GenerateCandidateDescriptionAsync and RecipeHeroAgent fallback hero generation so verbose HowToDirection bindings are stripped (~95% fewer input tokens). (2) Eliminate the duplicate ClassifyRecipeVegetarian LLM call during recipe-rebuild while keeping openspec/specs/background-processing/spec.md compliant (short-circuiting ClassifyRecipeVegetarianProcessor when IsVegetarian is already populated in the rebuild pass if the YAML task name is asserted by existing spec tests). (3) Keep system prompt instructions static in ExtractRecipeProcessor and SynthesizeRecipeProcessor by placing dynamic IMPORT_TARGET_LANGUAGE instructions in the user message. Verify with task test:api:unit, task test:api, and task lint:api, then mark Slice 1A [x] in docs/design/plans/gemini-batch-and-capture-pace-plan.md with the verification summary.
```

---

## Ready-to-Execute Brief: Slice 2A — Mandatory `/designer` SVG Design Suites & Journey Boards

> **Why this matters (Human context):** Visually designs and stress-tests the 100-recipe rapid-scan loop, household `Capture pace` setting, calm `queued_batch` Home progress, `"Process now"` live escape hatch, and queued hero regeneration in EN & FR (`320px` / `200%` zoom, Standard AA & High Contrast AAA) using the `/designer` skill **before** locking OpenSpec or writing UI code (`D1`, `D4`, `D5`).

### Scope

1. **`W2.1` · Load `/designer` and update paired SVG visual & journey boards**
   - **Owner:**
     - `docs/design/visual-language/designs/capture-visual-design-suite.svg`
     - `docs/design/visual-language/designs/capture-journeys.svg`
     - `docs/design/visual-language/designs/capture-activity-recovery-suite.svg`
     - `docs/design/visual-language/designs/capture-activity-recovery-journeys.svg`
     - `docs/design/visual-language/designs/settings-portions-and-reindex-suite.svg`
     - `docs/design/visual-language/designs/settings-portions-and-reindex-journeys.svg`
     - `docs/design/visual-language/designs/recipe-detail-sheet-suite.svg`
   - **Current:**
     - `capture-visual-design-suite.svg` & `capture-journeys.svg` model single-recipe `Save & Return Home` only, with no rapid-scan `"Save & add another"` session state or `"No rush"` / `"Need this tonight?"` pace control.
     - `capture-activity-recovery-suite.svg` & `capture-activity-recovery-journeys.svg` model `failed`, `preparing`, `indexing`, `enriching`, and `enrichment_paused`, with no calm non-spinning `queued_batch` stage, `"Process now"` promotion, or `"Send batch now"` flush.
     - `settings-portions-and-reindex-suite.svg` has no household `Capture pace` (`Fast` vs. `No rush`) section, and `recipe-detail-sheet-suite.svg` has no queued background hero-regeneration state.
   - **Target (strictly following `.agents/skills/designer/SKILL.md`):**
     - Render baseline PNGs first (`task design:render`) before editing.
     - **Capture (`/capture`):** Keep primary `bg-hearth-fill` `Save Recipe` CTA dominant and untouched for everyday 1-recipe capture. Design `CaptureSaveDock` rapid-scan & pace states: `>= 48×48px` (`min-h-12`) `"Save & add another"` / `"Enregistrer et ajouter une autre"`, collapsed/sticky `"No rush — save in background"` / `"Sans presse — traiter en différé"` disclosure (when default is `Fast`), calm 1-line `"Saved for background processing · Usually ready overnight"` + `"Need this tonight?"` / `"Besoin ce soir ?"` live override (when default is `No rush`), header `"3 saved"` pill + crisp `Done` / top-right `×` exit (auto-flushes waiting batch), and zero AI-billing jargon on `/capture`.
     - **Home (`CaptureActivityBar` & `CaptureActivitySheet`):** Design calm non-animated `queued_batch` bar & sheet group (`"14 recipes queued · Usually ready overnight"` / `"14 recettes en file · Prêtes d’ici demain"`), original card photo thumbnail (proving work is saved while `is_ready = false` awaits batched hero + extraction per `D5`), `"Waiting for next batch"` vs. `"Sent for background processing · Up to 24h"` subline, per-item `"Process now"` / `"Traiter maintenant"` (`min-h-12`, promotes extraction + hero to Live), and group-level `"Send batch now"` / `"Envoyer le lot maintenant"`.
     - **Settings & Detail:** Design auto-saving `Capture pace` (`Fast` / `Rapide` vs. `No rush (lower AI cost)` / `Sans presse (coût IA réduit)`) in Settings (role-locked `aria-pressed` choices matching `Language`/`Contrast`, plus Demo Mode honesty note), and calm non-blocking `"Hero refresh queued · Updates automatically within 24h"` feedback when triggering hero regeneration on an already-ready recipe (`D1`).
     - Include `320px` / `200%` EN & FR reflow panels and Standard AA + High Contrast AAA token verification; clean touched ALL-CAPS labels to sentence case so `task design:check -- --strict-caps` adds `0` errors and reduces warnings.

### Verification Commands for Slice 2A

```bash
task design:check -- --strict-caps docs/design/visual-language/designs/capture-visual-design-suite.svg docs/design/visual-language/designs/capture-journeys.svg docs/design/visual-language/designs/capture-activity-recovery-suite.svg docs/design/visual-language/designs/capture-activity-recovery-journeys.svg docs/design/visual-language/designs/settings-portions-and-reindex-suite.svg docs/design/visual-language/designs/settings-portions-and-reindex-journeys.svg docs/design/visual-language/designs/recipe-detail-sheet-suite.svg
task design:render -- docs/design/visual-language/designs/capture-visual-design-suite.svg docs/design/visual-language/designs/capture-journeys.svg docs/design/visual-language/designs/capture-activity-recovery-suite.svg docs/design/visual-language/designs/capture-activity-recovery-journeys.svg docs/design/visual-language/designs/settings-portions-and-reindex-suite.svg docs/design/visual-language/designs/settings-portions-and-reindex-journeys.svg docs/design/visual-language/designs/recipe-detail-sheet-suite.svg
task design:stale
```

### Kickoff Prompt

```text
Execute Slice 2A (W2.1) from docs/design/plans/gemini-batch-and-capture-pace-plan.md. MANDATORY FIRST STEP: Load and follow .agents/skills/designer/SKILL.md, .agents/skills/designer/visual-identity.md, .agents/skills/designer/cookbook-surfaces-and-motion.md, docs/design/creative-direction-north-star.md, and docs/design/visual-language-reference.md. Do NOT edit api/, pwa/, specs/, or openspec/ in this slice. Render baseline PNGs first, then update the 7 SVG suite and journey boards listed in Slice 2A for D1, D4, D5, and D6 (Settings auto-saving Capture pace, /capture rapid "Save & add another" + session-sticky "No rush" / "Need this tonight?" override, Home calm non-spinning queued_batch stage with original thumbnail + "Process now" live promotion + "Send batch now" flush, and Detail queued hero regeneration feedback) covering Standard AA, High Contrast AAA, and 320px/200% EN+FR reflow with >= 48x48px targets and >= 12px sentence-case copy. Validate with task design:check -- --strict-caps and task design:render, visually inspect the rendered PNG slices via read_file, mark Slice 2A [x] in docs/design/plans/gemini-batch-and-capture-pace-plan.md, and stop for my visual review before Slice 2B.
```

---

## Ready-to-Execute Brief: Slice 2B (Phase 0) — OpenSpec Proposal & OpenAPI Contract Anchor

> **Why this matters (Human context):** Translates the reviewed `Slice 2A` SVG panels and `Slice 0` transport proof directly into authoritative OpenSpec delta specs and OpenAPI/Kiota types once upfront so all Wave 3 backend and Wave 4 frontend workers build against one locked contract (`D1`–`D6`). **Gate:** Requires explicit user approval to edit `openspec/` and `specs/`.

### Scope

1. **`W2.2` · Author `openspec/changes/gemini-batch-and-capture-pace/` (`/openspec-propose`)**
   - **Owner:** `openspec/changes/gemini-batch-and-capture-pace/{proposal.md,design.md,tasks.md}` and capability delta specs (`background-processing`, `recipe-capture`, `capture-recovery`, `search-indexing`, `data-backup-and-recovery`, `household-settings` / `recipe-library` hero media caching)
   - **Current:** OpenSpec specifies only synchronous live per-recipe workflow execution, 5 capture activity stages (`failed | preparing | indexing | enriching | enrichment_paused`), immediate live hero regeneration, and per-item `:embedContent` reconciliation.
   - **Target:** Work back from the approved `Slice 2A` SVGs and `Slice 0` results against current code to specify:
     - Durable `ai_batch_jobs` / `ai_batch_job_items` lifecycle, coalescing windows (`D6`), 48h Files API cleanup, `DEMO_MODE` zero-call bypass, and crash-safe poller resumption.
     - `Fast` (100% live incl. `GenerateHero`) vs. `No rush` / `economy` readiness invariant (`is_ready = false` until batched `GenerateHero` + extraction complete; `D1`, `D5`), always-batched hero regeneration + `ETag` hero cache revalidation, bulk `economy` defaults for corpus rebuild / bulk import / search reconciliation / backfills, and `"Process now"` single-recipe promotion to Live.
     - Rapid-scan `/capture` session loop, auto-saving household `capture_pace` setting, and Home `queued_batch` stage + `"Send batch now"` flush.
2. **`W2.3` · Phase 0 OpenAPI contract & Kiota client regeneration**
   - **Owner:** `specs/openapi/paths/{recipes,imports,captures,management,settings}.yaml`, `specs/openapi/schemas/{common,schedule,grocery,management,settings,sse-stream-events}.yaml`, bundled `specs/openapi.yaml`, `pwa/src/lib/api/generated/**`
   - **Current:** Capture intake endpoints have no `processingPace` parameter; `CaptureActivityItemDto.stage` omits `queued_batch`; no `process-now` or `batch/flush` capture endpoints exist; `CorpusRebuildRequest` has no `executionTier` override; `sse-stream-events.yaml` omits `hero_updated` / `capture_step_updated`.
   - **Target:**
     - Add optional `processingPace: fast | economy` (omitted = use household `capture_pace` setting, defaulting to `fast`) to `POST /api/recipes` (form field), `POST /api/recipes/capture-pdf` (query/header or form), `POST /api/recipes/capture-url`, and `POST /api/recipes/describe`.
     - Extend `CaptureActivityItemDto` (`specs/openapi/schemas/grocery.yaml`) with `stage: ... | queued_batch`, nullable `batchSubstate: collecting | submitted`, and `canProcessNow: boolean`.
     - Add `POST /api/captures/{id}/process-now` (`202`) and `POST /api/captures/batch/flush` (`202`) in `specs/openapi/paths/captures.yaml`.
     - Add typed `GET / PUT /api/settings/capture-pace` (or typed key on `SettingsController`) for `{ pace: 'fast' | 'economy' }`, optional `executionTier: economy | live` (default `economy`) on `CorpusRebuildRequest`, and SSE event schema updates (`hero_updated` with `recipeId` + `etag`/`updatedAt`).
     - Regenerate `specs/openapi.yaml` and `pwa/src/lib/api/generated/**` via `task gen:client`.

### Verification Commands for Slice 2B

```bash
task spec:check -- gemini-batch-and-capture-pace --type change
task gen:client
task gen:client:check
task check:contracts
```

### Kickoff Prompt

```text
Execute Slice 2B (W2.2, W2.3 — Phase 0) from docs/design/plans/gemini-batch-and-capture-pace-plan.md. Prerequisite: Slice 0 and Slice 2A SVG boards are reviewed and modifying openspec/ and specs/ is explicitly approved by me. Load openspec-propose and openapi-expert skills. Work back from the approved Slice 2A SVG boards and Slice 0 D2 transport result to create openspec/changes/gemini-batch-and-capture-pace/ (proposal.md, Design-It-Twice design.md, delta specs, and tasks.md) enforcing D1–D6 (especially mandatory AI hero generation before RecipeReady and always-batched hero regeneration). Update specs/openapi/ modules, bundle specs/openapi.yaml, and regenerate pwa/src/lib/api/generated/ via task gen:client. Verify with task spec:check -- gemini-batch-and-capture-pace --type change, task gen:client:check, and task check:contracts, mark Slice 2B [x] in docs/design/plans/gemini-batch-and-capture-pace-plan.md, and stop for my approval before Wave 3.
```

---

## Ready-to-Execute Brief: Slice 3A — Core Postgres Batch Tables, `GeminiBatchClient`, Poller & Activity Seam

> **Why this matters (Human context):** Builds the crash-safe home-server foundation that collects background items into Gemini Batch jobs, survives NAS restarts, cleans up 48-hour temporary cloud files, and powers Home's `queued_batch` status and `"Process now"` live promotion without hitting `WorkflowZombieReaper`'s 15-minute timeout.

### Scope

1. **`W3.1` · Declarative `psqldef` schema, `GeminiBatchClient`, Coordinator & Poller**
   - **Owner:**
     - `api/database/schema.d/140-ai-batch-jobs.sql` (**new**) + bundled `api/database/schema.sql`
     - `api/src/RecipeApi/Models/AiBatchJob.cs` (**new**), `AiBatchJobItem.cs` (**new**)
     - `api/src/RecipeApi/Data/Configurations/AiBatchConfigurations.cs` (**new**), `api/src/RecipeApi/Data/RecipeDbContext.cs`
     - `api/src/RecipeApi/Services/Ai/Batch/{IGeminiBatchClient.cs,GeminiBatchClient.cs,IBatchResultHandler.cs,AiBatchCoordinatorService.cs,AiBatchPollerHostedService.cs}` (**new**)
     - `api/src/RecipeApi/Infrastructure/DependencyInjection/AiBatchServiceCollectionExtensions.cs` (**new**) + registration wire-up
     - `api/src/RecipeApi/Controllers/SettingsController.cs` / `Services/SettingsService.cs` (`capture_pace` setting, default `"fast"`)
   - **Current:** No batch job persistence, Files API uploader, or async batch poller exists; `Google.GenAI` `2.5.0` is instantiated ad hoc inside `RecipeHeroAgent`.
   - **Target:**
     - Add `ai_batch_jobs` (`id`, `job_kind`, `model_id`, `external_job_name`, `input_file_name`, `output_file_name`, `status`, `item_count`, `succeeded_count`, `failed_count`, `flush_after_utc`, timestamps, `error_message`) and `ai_batch_job_items` (`id`, `batch_job_id`, `recipe_id`, `workflow_instance_id`, `workflow_task_id`, `item_key`, `request_payload` `jsonb`, `status`, `error_message`, timestamps) with indexes on `(status, flush_after_utc)` and `(recipe_id, status)`.
     - Implement `GeminiBatchClient` wrapping `Google.GenAI` `Files` + `Batches` and `:asyncBatchEmbedContent`, enforcing `DemoModeOptions.EnsureAiAvailable()`, streaming JSONL uploads, and deleting uploaded `files/*` blobs after terminal download/expiry.
     - Implement `AiBatchCoordinatorService` (`EnqueueAsync`, `FlushCollectingBucketsAsync`, `PromoteRecipeToLiveAsync`) with `D6` dual coalescing (`60s` bulk/regen, `600s` deferred capture, `100`-item cap) and `AiBatchPollerHostedService` (60s active poll, exponential idle backoff when empty, Postgres advisory lock so ticks never overlap).
2. **`W3.2` · Pin `CaptureActivityReader` CRAP hotspot + wire `queued_batch`, `process-now` & `batch/flush`**
   - **Owner:**
     - `api/src/RecipeApi.Tests/Services/Captures/CaptureActivityReaderTests.cs` (**new** — write first!)
     - `api/src/RecipeApi/Services/Captures/CaptureBatchActivityProjector.cs` (**new**)
     - `api/src/RecipeApi/Services/Captures/CaptureActivityReader.cs`, `CaptureFailureService.cs`, `api/src/RecipeApi/Controllers/CapturesController.cs`
     - Capture intake `processingPace` parameter plumbing in `RecipeController.cs`, `PdfCaptureController.cs`, `RecipeIngestionController.cs`, `RecipeImportAndStatusService.cs`, `PdfCaptureService.cs`
   - **Current:** `CaptureActivityReader.cs` (`488` LOC, `88` branches) has zero direct unit tests; `CapturesController` has no `process-now` or `batch/flush` actions; capture endpoints always enqueue standard live workflows.
   - **Target:** Pin existing `CaptureActivityReader` behavior with unit tests first, extract `CaptureBatchActivityProjector` to project `stage = "queued_batch"` + `batchSubstate` (`collecting | submitted`) + `canProcessNow`, persist `executionTier` (`fast` | `economy`, resolved from explicit `processingPace` ?? household `capture_pace`) in workflow parameters, and implement `POST /api/captures/{id}/process-now` (marks queued batch items `promoted_live` and dispatches the recipe's workflow tasks on the `fast` live path immediately) and `POST /api/captures/batch/flush`.

### Verification Commands for Slice 3A

```bash
task db:bundle
task test:api -- --filter "SchemaParityTests|CaptureActivityReaderTests|AiBatch"
task test:api
task lint:api
```

### Kickoff Prompt

```text
Execute Slice 3A (W3.1, W3.2) from docs/design/plans/gemini-batch-and-capture-pace-plan.md using TDD. Prerequisite: Slice 2B (Phase 0) is approved and committed. Load database and dotnet-dev skills. First pin CaptureActivityReader.cs with direct unit tests (CaptureActivityReaderTests.cs) before editing it. Add api/database/schema.d/140-ai-batch-jobs.sql (task db:bundle) + EF Core entities/configurations verifying SchemaParityTests. Implement IGeminiBatchClient/GeminiBatchClient (Google.GenAI 2.5.0 Files + Batches + asyncBatchEmbedContent, strict DEMO_MODE bypass, 48h remote file cleanup), AiBatchCoordinatorService (D6 60s/600s coalescing + PromoteRecipeToLiveAsync), AiBatchPollerHostedService, household capture_pace setting, capture intake processingPace resolution, CaptureBatchActivityProjector, and POST /api/captures/{id}/process-now + POST /api/captures/batch/flush. Do NOT edit SearchReconciliationWorkflow.cs, RecipeHeroAgent.cs, RecipeMediaController.cs, RecipeCorpusRebuildService.cs, or pwa/ (owned by Slices 3B–3D and Wave 4). Verify with task db:bundle, task test:api, and task lint:api, then mark Slice 3A [x] in docs/design/plans/gemini-batch-and-capture-pace-plan.md.
```

---

## Ready-to-Execute Brief: Slice 3B (Wave 3 Worker `search-batch`) — Bulk Search Embeddings via `asyncBatchEmbedContent`

> **Why this matters (Human context):** Eliminates hundreds of concurrent `:embedContent` HTTP calls and 429 rate-limit bursts during Settings full search reindexes, post-import reconciliation, and nightly `dreaming`, while keeping keyword search working immediately (`W3.3`). **Parallel-safe with Slices 3C and 3D.**

### Scope

1. **`W3.3` · `EmbeddingBatchResultHandler` & two-phase `SearchReconciliationWorkflow` integration**
   - **Owner:** `api/src/RecipeApi/Services/Search/EmbeddingBatchResultHandler.cs` (**new**), `api/src/RecipeApi/Services/Search/SearchReconciliationWorkflow.cs`, `api/src/RecipeApi/Services/Search/SearchIndexWorkflow.cs`, `api/src/RecipeApi/Services/Ai/GeminiEmbeddingProvider.cs`, `api/src/RecipeApi.Tests/Services/Search/EmbeddingBatchResultHandlerTests.cs` (**new**)
   - **Current:** `SearchReconciliationWorkflow` (`lines 55–61`) and `SearchIndexWorkflow.BackfillAsync` fan out 1 `index-recipe-search` workflow per recipe, making N individual synchronous `:embedContent` requests (up to 5 concurrently).
   - **Target:**
     - Keep single-recipe `POST /api/recipes/{id}/reindex`, live `Fast` capture `QueueRecipeSearchIndex`, and live user search query embedding (`RecipeSearchRetrievalService`, 2000ms budget) 100% synchronous Live.
     - During bulk `SearchReconciliationWorkflow` / `POST /api/management/backfill-search` (and `economy` capture indexing): immediately persist Phase-1 lexical `document_text` + `index_status = 'ready'` + `embedding_status = 'pending'` (so recipes stay keyword-searchable right away!), then enqueue `(recipeId, sourceFingerprint, documentText)` into `AiBatchCoordinatorService` (`job_kind = "embeddings"`, `60s` coalescing window).
     - Implement `EmbeddingBatchResultHandler` to write returned `1536d` vectors to `recipe_search_documents` **only** when `source_fingerprint` still matches the current row (dropping stale vectors cleanly), update `search.index.json` sidecar metadata, and publish `recipe_enriched` (or `recipe_enrichment_failed` on terminal item error) over SSE.

### Verification Commands for Slice 3B

```bash
task test:api -- --filter "SearchReconciliation|EmbeddingBatch|SearchIndex"
task lint:api
```

### Kickoff Prompt

```text
Execute Slice 3B (W3.3 — Worker search-batch) from docs/design/plans/gemini-batch-and-capture-pace-plan.md using TDD. Prerequisite: Slice 3A is complete. Own ONLY EmbeddingBatchResultHandler.cs, SearchReconciliationWorkflow.cs, SearchIndexWorkflow.cs, GeminiEmbeddingProvider.cs, and their dedicated search unit/integration tests (do NOT touch RecipeHeroAgent.cs, RecipeMediaController.cs, RecipeCorpusRebuildService.cs, or pwa/). Keep single-recipe reindex, Fast capture indexing, and live search queries synchronous; route bulk SearchReconciliationWorkflow / backfill-search Phase-2 embeddings through AiBatchCoordinatorService (job_kind="embeddings") after immediately committing Phase-1 lexical search, enforcing source_fingerprint superseding guards and DEMO_MODE lexical-only behavior. Verify with task test:api -- --filter "SearchReconciliation|EmbeddingBatch|SearchIndex" and task lint:api, then mark Slice 3B [x] in docs/design/plans/gemini-batch-and-capture-pace-plan.md.
```

---

## Ready-to-Execute Brief: Slice 3C (Wave 3 Worker `hero-batch`) — Batched Hero Generation, Always-Batched Hero Regen & Hero ETag Caching

> **Why this matters (Human context):** Cuts the single largest Gemini expense in WFS (`models/gemini-3-pro-image`, 51–67% of total recipe cost) in half on `No rush` captures, corpus rebuilds, and every hero regeneration—while strictly protecting the Family Cookbook rule that no recipe ever appears without a real AI plated hero (`D1`, `D5`) and ensuring browsers immediately show refreshed heroes (`W3.5`). **Parallel-safe with Slices 3B and 3D.**

### Scope

1. **`W3.4` · `HeroImageBatchResultHandler`, `No rush` readiness hold & always-batched `recipe-hero-regeneration`**
   - **Owner:** `api/src/RecipeApi/Services/Agents/HeroImageBatchResultHandler.cs` (**new**), `api/src/RecipeApi/Services/Agents/RecipeHeroAgent.cs`, `api/src/RecipeApi/Services/Recipes/RecipeMediaService.cs`, `api/src/RecipeApi/Workflows/recipe-hero-regeneration.yaml`, `api/src/RecipeApi.Tests/Services/Agents/HeroImageBatchTests.cs` (**new**)
   - **Current:** `RecipeHeroAgent` always calls `client.Models.GenerateContentAsync` synchronously (`~$0.165`/call), including when `TriggerHeroRegenerationAsync` runs on `POST /api/recipes/{id}/hero/regenerate` or `POST /api/recipes/{id}/originals`.
   - **Target:**
     - **`Fast` live captures (`executionTier == "fast"`):** Keep synchronous live `GenerateContentAsync` unchanged so `hero.webp` and `RecipeReady` finish in ~1.5–2.5 minutes for cooking tonight (`D1`).
     - **`No rush` captures & bulk rebuilds (`executionTier == "economy"` when hero is missing or `force == true`):** Build the exact same multimodal dish-photo (or compact summary fallback from `Slice 1A`) `GenerateContent` payload (`ThinkingBudget = 4000`, `MaxOutputTokens = 2048`), upload dish bytes via Gemini Files API when batch payload >15 MB, enqueue to `AiBatchCoordinatorService` (`job_kind = "hero_image"`), and **park downstream `SyncRecipe` / `RecipeReady` advancement** (via workflow task `Waiting`/resumed-by-batch-handler state, never holding a `Processing` lease) until `HeroImageBatchResultHandler` saves `hero.webp`! Never mark `is_ready = true` without `hero.webp` (`D5`). If `"Process now"` is triggered before completion, run live `CreateHeroImageAsync` immediately and ignore the late batch item.
     - **Explicit hero regeneration (`recipe-hero-regeneration` from `POST /api/recipes/{id}/hero/regenerate` and `AddOriginalImageAsync`):** Default to `executionTier = "economy"` (`60s` coalescing window). Because the recipe is already `is_ready = true` with an existing `hero.webp`, keep `is_ready = true` untouched while queued; when `HeroImageBatchResultHandler` receives the new image bytes, overwrite `hero.webp`, bump `recipe.UpdatedAt`, queue disk publication (`SyncRecipe`), and broadcast `hero_updated` SSE. If Gemini returns text/refusal instead of image bytes, retry once live or record diagnostics without deleting the existing `hero.webp`.
2. **`W3.5` · Revalidatable `ETag` caching on `GET /api/recipes/{id}/hero`**
   - **Owner:** `api/src/RecipeApi/Controllers/RecipeMediaController.cs`, `api/src/RecipeApi/Services/ImageService.cs`, `api/src/RecipeApi.Tests/Controllers/RecipeMediaControllerTests.cs` (**new** or updated)
   - **Current:** `RecipeMediaController.GetHero` (`line 29`) sets `Cache-Control: public, max-age=31536000, immutable` on unversioned `/api/recipes/{id}/hero`, preventing browsers from fetching regenerated hero images.
   - **Target:** Compute a weak/strong `ETag` (from `hero.webp` length + last-write UTC ticks / content hash), honor `If-None-Match` → `304 Not Modified` (`0` image bytes transferred when unchanged), and emit `Cache-Control: public, max-age=60, must-revalidate` so everyday scrolling stays cached and fast while async batch hero regenerations appear automatically within seconds of `hero_updated` SSE.

### Verification Commands for Slice 3C

```bash
task test:api -- --filter "HeroImageBatch|RecipeHeroAgent|RecipeMedia"
task lint:api
```

### Kickoff Prompt

```text
Execute Slice 3C (W3.4, W3.5 — Worker hero-batch) from docs/design/plans/gemini-batch-and-capture-pace-plan.md using TDD. Prerequisite: Slice 3A is complete. Own ONLY HeroImageBatchResultHandler.cs, RecipeHeroAgent.cs, RecipeMediaService.cs, RecipeMediaController.cs, ImageService.cs, recipe-hero-regeneration.yaml, and their dedicated hero/media tests (do NOT touch SearchReconciliationWorkflow.cs, RecipeCorpusRebuildService.cs, or pwa/). Enforce D1 and D5 strictly: (1) Fast captures run GenerateHero live; (2) Economy captures and force-hero rebuilds enqueue GenerateHero to AiBatchCoordinatorService and hold SyncRecipe/RecipeReady in non-Processing parked state until hero.webp is saved (never publishing raw card photos or hero-less recipes, and honoring PromoteRecipeToLiveAsync); (3) recipe-hero-regeneration defaults to batched execution while keeping the existing hero intact until replacement bytes arrive; (4) replace immutable caching on GET /api/recipes/{id}/hero with ETag + If-None-Match 304 + Cache-Control: public, max-age=60, must-revalidate and emit hero_updated SSE. Verify with task test:api -- --filter "HeroImageBatch|RecipeHeroAgent|RecipeMedia" and task lint:api, then mark Slice 3C [x] in docs/design/plans/gemini-batch-and-capture-pace-plan.md.
```

---

## Ready-to-Execute Brief: Slice 3D (Wave 3 Worker `bulk-flex`) — Economy Flash Execution & Bulk Migration / Backfill Wiring

> **Why this matters (Human context):** Routes bulk corpus rebuilds (`POST /api/management/recipes/rebuild`), bulk pending imports (`POST /api/recipes/imports/bulk`), `No rush` captures, and metadata backfills through 50%-discounted `gemini-3.8-flash` inference (`D2`) without starving or breaking live dinner captures. **Parallel-safe with Slices 3B and 3C.**

### Scope

1. **`W3.6` · Dual-tier `economy` Flash execution (`Flex` or 2-wave `Batch` per `Slice 0`) + bulk workflow defaults**
   - **Owner:**
     - `api/src/RecipeApi/Services/Ai/EconomyChatClientFactory.cs` (**new**, or 2-wave `ExtractionBatchResultHandler.cs` if `Slice 0` selected `D2` Option B)
     - `api/src/RecipeApi/Services/Management/RecipeCorpusRebuildService.cs`, `api/src/RecipeApi/Controllers/ManagementController.cs`
     - `api/src/RecipeApi/Services/Recipes/RecipeImportBulkService.cs`
     - `api/src/RecipeApi/Services/Processors/BackfillRecipeCategorizationProcessor.cs`, `BackfillVegetarianClassificationProcessor.cs`
     - `api/src/RecipeApi/Services/Workflow/WorkflowZombieReaper.cs` (tier-aware lease / heartbeat guard for 1–15m Flex calls)
     - Dedicated unit tests in `api/src/RecipeApi.Tests/Services/Management/` & `Workflow/`
   - **Current:** All chat processors share one standard-tier `IChatClient` (`5m` timeout) and `WorkflowZombieReaper` reclaims any `Processing` task at `15m`; `RecipeCorpusRebuildService`, `RecipeImportBulkService`, and backfill processors always enqueue standard live runs.
   - **Target:**
     - Resolve `IChatClient` per workflow `executionTier`: `"fast"` uses the existing low-latency standard client; `"economy"` attaches `service_tier = "flex"` (`15m` network timeout, separate `economy` throttle semaphore so bulk Flex tasks never block a `"fast"` live `ExtractRecipe` slot!)—or dispatches via `AiBatchCoordinatorService` JSONL waves if `Slice 0` locked `D2` Option B.
     - Update `WorkflowZombieReaper` (or periodic task `UpdatedAt` heartbeat while awaiting an active `economy` HTTP stream) so active 5–15m Flex calls are never falsely reaped as zombies while genuinely crashed tasks still reclaim after timeout.
     - Default `RecipeCorpusRebuildService` (`executionTier` default `"economy"`, overridable to `"live"` on `CorpusRebuildRequest`), `RecipeImportBulkService`, `BackfillRecipeCategorizationProcessor`, and `BackfillVegetarianClassificationProcessor` to `executionTier = "economy"`, preserving `TryFastPathV3Async` Zero-AI rebuilds when `!force` and valid v3 `recipe.json` already exists on disk.

### Verification Commands for Slice 3D

```bash
task test:api -- --filter "CorpusRebuild|ZombieReaper|Backfill|ImportBulk|Economy"
task lint:api
```

### Kickoff Prompt

```text
Execute Slice 3D (W3.6 — Worker bulk-flex) from docs/design/plans/gemini-batch-and-capture-pace-plan.md using TDD. Prerequisite: Slice 0 and Slice 3A are complete; check D2 in docs/design/plans/gemini-batch-and-capture-pace-plan.md for the Slice 0 verified Flash transport. Own ONLY EconomyChatClientFactory.cs (or ExtractionBatchResultHandler.cs per D2), RecipeCorpusRebuildService.cs, ManagementController.cs (rebuild executionTier binding), RecipeImportBulkService.cs, BackfillRecipeCategorizationProcessor.cs, BackfillVegetarianClassificationProcessor.cs, WorkflowZombieReaper.cs, and their tests (do NOT touch SearchReconciliationWorkflow.cs, RecipeHeroAgent.cs, RecipeMediaController.cs, or pwa/). Isolate economy concurrency from fast live ExtractRecipe slots so a running 300-recipe rebuild never delays a live dinner capture, protect active Flex requests from premature ZombieReaper reclamation, preserve TryFastPathV3Async zero-AI rebuilds, and default bulk rebuilds/imports/backfills to economy (with optional executionTier="live" on CorpusRebuildRequest). Verify with task test:api -- --filter "CorpusRebuild|ZombieReaper|Backfill|ImportBulk|Economy" and task lint:api, then mark Slice 3D [x] in docs/design/plans/gemini-batch-and-capture-pace-plan.md.
```

---

## Ready-to-Execute Brief: Slice 4A (Wave 4 Worker `pwa-settings-detail`) — Settings Capture Pace & Queued Hero Regen Feedback

> **Why this matters (Human context):** Gives the home-server operator one calm place in Settings to choose the household's default capture pace (`Fast` vs. `No rush`), and gives honest non-blocking feedback when regenerating a recipe's hero image (`D1`, `D4`). **Parallel-safe with Slices 4B and 4C.**

### Scope

1. **`W4.1` · `CapturePaceSection` in Settings & queued hero regeneration feedback in Detail**
   - **Owner:**
     - `pwa/src/components/profile/CapturePaceSection.tsx` (**new**) + `CapturePaceSection.test.tsx` (**new**)
     - `pwa/src/app/(app)/profile/settings/SettingsPageContent.tsx`
     - `pwa/src/components/recipes/ActionGearMenu.tsx` / `RecipeDetailSheet` hero regeneration action & `hero_updated` SSE cache-bust handler
     - `pwa/src/lib/api/settings.ts` (or capture-pace client wrapper)
     - `pwa/src/locales/en/recipes.json`, `pwa/src/locales/fr/recipes.json`
   - **Current:** Settings has `UsualPortionsSection`, `SearchIndexSection`, and `FailedCapturesSection`, but no `Capture pace` setting; hero regeneration has no queued-batch disclosure or live `hero_updated` image refresh.
   - **Target (matching approved `Slice 2A` SVGs + `modern-web-guidance`):**
     - Build `CapturePaceSection` using Era 3 `rounded-3xl` white card (`border-chrome-line`), role-locked `aria-pressed` `min-h-12` choices (`Fast` / `Rapide` vs. `No rush` / `Sans presse`) that auto-save immediately on selection without an extra `Save` button (matching `Usual portions`), plain EN/FR copy explaining turnaround (~2 min vs. up to 24h) and ~50% lower Gemini cost, and a Demo Mode disabled/honesty note.
     - In Recipe Detail / `ActionGearMenu`, surface a calm inline/toast confirmation when hero regeneration is queued (_"Photo refresh queued · Updates automatically within 24h"_ / _"Actualisation de la photo mise en file · Mise à jour automatique sous 24 h"_) and append/bump the recipe hero image revision when `hero_updated` arrives over SSE so open cards swap to the new hero without page reload.

### Verification Commands for Slice 4A

```bash
task test:unit -- pwa/src/components/profile/CapturePaceSection.test.tsx pwa/src/components/recipes/
task typecheck
task lint:pwa
```

### Kickoff Prompt

```text
Execute Slice 4A (W4.1 — Worker pwa-settings-detail) from docs/design/plans/gemini-batch-and-capture-pace-plan.md using TDD. Prerequisite: Slice 2A SVGs and Slice 2B Kiota client are complete. Load nextjs-dev, designer, and modern-web-guidance skills first, and match the approved Slice 2A panels in settings-portions-and-reindex-suite.svg and recipe-detail-sheet-suite.svg. Own ONLY CapturePaceSection.tsx (+ test), SettingsPageContent.tsx, ActionGearMenu.tsx / detail hero-regen trigger & hero_updated image revision refresh, pwa/src/lib/api/settings*, and pwa/src/locales/{en,fr}/recipes.json (do NOT edit MinimalCapture.tsx, CaptureActivityBar.tsx, CaptureActivitySheet.tsx, capture.json, or home.json). Enforce Era 3 --role-* semantic tokens, >= 48x48px min-h-12 targets, >= 12px sentence-case EN/FR copy, and 320px/200% reflow (`min-w-0`). Verify with task test:unit -- pwa/src/components/profile/CapturePaceSection.test.tsx, task typecheck, and task lint:pwa, then mark Slice 4A [x] in docs/design/plans/gemini-batch-and-capture-pace-plan.md.
```

---

## Ready-to-Execute Brief: Slice 4B (Wave 4 Worker `pwa-capture-rapid`) — `/capture` Rapid-Scan Loop & Session-Sticky Pace

> **Why this matters (Human context):** Turns scanning 100 family recipe cards from 100 repetitive `/home` round-trips into one continuous, calm `"Save & add another"` session at 50% Gemini cost—while keeping everyday 1-recipe capture untouched and 1-tap fast (`D1`, `D4`, `D6`). **Parallel-safe with Slices 4A and 4C.**

### Scope

1. **`W4.2` · `useRapidCaptureSession` & `CaptureSaveDock` across Photo, PDF, Link & Describe flows**
   - **Owner:**
     - `pwa/src/components/capture/minimal/useRapidCaptureSession.ts` (**new**) + `useRapidCaptureSession.test.ts` (**new**)
     - `pwa/src/components/capture/minimal/CaptureSaveDock.tsx` (**new**) + `CaptureSaveDock.test.tsx` (**new**)
     - `pwa/src/components/capture/MinimalCapture.tsx`, `CaptureHeader.tsx`, `minimal/useMinimalCaptureController.ts`, `minimal/usePhotoCaptureFlow.ts`, `minimal/useUrlCaptureFlow.ts`, `minimal/useDescribeCaptureFlow.ts`, `PdfCaptureConfirmation.tsx`
     - `pwa/src/hooks/useCapture.ts`, `pwa/src/lib/api/recipes/crud.ts`, `pwa/src/lib/pdfCapture.ts`
     - `pwa/src/locales/en/capture.json`, `pwa/src/locales/fr/capture.json`
   - **Current:** Every capture flow submits without `processingPace` and unconditionally calls `router.push(returnTarget)` back to `/home`; `MinimalCapture.tsx` inlines `capture-save-dock` (`lines 197–216`) with a single `Save Recipe` button.
   - **Target (matching approved `Slice 2A` `capture-visual-design-suite.svg` & `capture-journeys.svg`):**
     - Extract `CaptureSaveDock` and `useRapidCaptureSession`:
       - Primary CTA remains `bg-hearth-fill` **`Save Recipe`** (`data-testid="capture-save-btn"` preserved for existing flows; saves and returns to `returnTarget`).
       - Secondary outlined `border-hearth-line text-hearth-ink` `min-h-12` **`Save & add another`** / **`Enregistrer et ajouter une autre`** keeps the user on `/capture`, resets staged photos/inputs/rating/notes cleanly, increments a calm header count pill (`"3 saved · Done"` / `"3 enregistrées · Terminé"`), and shows a brief non-blocking confirmation without full-screen route bounce.
       - Session-sticky pace control (`>= 48px` hit area, human-time copy, zero API-token jargon): when household default is `Fast`, offer a quiet `"No rush — save in background"` toggle (sticky across all cards in the rapid-scan session; optional auto-suggestion or 1-tap toggle on card #2+); when household default is `No rush`, show `"Saved for background processing · Usually ready overnight"` with an inline `"Need this tonight?"` override that sends just the current recipe with `processingPace = 'fast'`.
       - Tapping **`Done`** or top-right **`×`** when `savedInSession > 0 && economyItemsQueued` fires `POST /api/captures/batch/flush` (best-effort non-blocking) before navigating to `returnTarget` (`D6`).

### Verification Commands for Slice 4B

```bash
task test:unit -- pwa/src/components/capture/
task typecheck
task lint:pwa
```

### Kickoff Prompt

```text
Execute Slice 4B (W4.2 — Worker pwa-capture-rapid) from docs/design/plans/gemini-batch-and-capture-pace-plan.md using TDD. Prerequisite: Slice 2A SVGs and Slice 2B Kiota client are complete. Load nextjs-dev, designer, and modern-web-guidance skills first, and match the approved Slice 2A panels in capture-visual-design-suite.svg and capture-journeys.svg. Own ONLY useRapidCaptureSession.ts (+ test), CaptureSaveDock.tsx (+ test), MinimalCapture.tsx, CaptureHeader.tsx, minimal/use*Capture*.ts, PdfCaptureConfirmation.tsx, useCapture.ts, pwa/src/lib/api/recipes/crud.ts, pdfCapture.ts, and pwa/src/locales/{en,fr}/capture.json (do NOT edit SettingsPageContent.tsx, CaptureActivityBar.tsx, CaptureActivitySheet.tsx, recipes.json, or home.json). Preserve data-testid="capture-save-btn" and single-capture default ergonomics, enforce Era 3 semantic tokens, min-h-12 targets, min-w-0 320px/200% EN/FR reflow, and auto-flush waiting batch items on Done/exit. Verify with task test:unit -- pwa/src/components/capture/, task typecheck, and task lint:pwa, then mark Slice 4B [x] in docs/design/plans/gemini-batch-and-capture-pace-plan.md.
```

---

## Ready-to-Execute Brief: Slice 4C (Wave 4 Worker `pwa-home-queue`) — Home Calm `queued_batch` Stage & Escape Hatches

> **Why this matters (Human context):** Replaces 12-hour "stuck spinner" anxiety on Home with an honest, calm overnight queue showing saved original card thumbnails—and gives any household member a 1-tap `"Process now"` escape hatch if plans change and they want to cook a queued recipe tonight (`D1`, `D4`, `D6`). **Parallel-safe with Slices 4A and 4B.**

### Scope

1. **`W4.3` · `QueuedBatchCapturesGroup`, `CaptureActivityBar` calm summary & `captureStore` promotion actions**
   - **Owner:**
     - `pwa/src/components/home/QueuedBatchCapturesGroup.tsx` (**new**) + `QueuedBatchCapturesGroup.test.tsx` (**new**)
     - `pwa/src/components/home/CaptureActivityBar.tsx`, `CaptureActivitySheet.tsx`
     - `pwa/src/store/captureStore.ts`, `pwa/src/lib/api/captures.ts`, `pwa/src/hooks/useScheduleStream.ts`, `pwa/src/hooks/stream/activityAndHostingStreamHandlers.ts`
     - `pwa/src/locales/en/home.json`, `pwa/src/locales/fr/home.json`
   - **Current:** `CaptureActivityStage` supports only `'failed' | 'preparing' | 'indexing' | 'enriching' | 'enrichment_paused'`; `CaptureActivityBar` renders an active progress bar for all pending items; `CaptureActivitySheet` (`409` LOC) has no batch promotion or flush controls.
   - **Target (matching approved `Slice 2A` `capture-activity-recovery-suite.svg` & `capture-activity-recovery-journeys.svg`):**
     - Extend `captureStore` & `lib/api/captures.ts` with `stage: 'queued_batch'`, `batchSubstate`, `processNow(workflowInstanceId)` (`POST /api/captures/{id}/process-now`), and `flushBatch()` (`POST /api/captures/batch/flush`), plus SSE `hero_updated` / `capture_step_updated` silent re-hydration.
     - Priority order in `CaptureActivityBar`: `failed` > `active` (`preparing`/`indexing`) > `paused` (`enrichment_paused`) > `enriching` > `queued_batch`. When only `queued_batch` items exist, render a **calm static summary bar** (zero indeterminate animation/spinner, warm neutral/sunlight-ink framing: `"14 recipes queued · Usually ready overnight"` / `"14 recettes en file · Prêtes d’ici demain"`).
     - Render `QueuedBatchCapturesGroup` inside `CaptureActivitySheet` showing each queued item's `/api/recipes/{recipeId}/original/0` thumbnail (when `imageCount > 0`), honest substatus (`"Waiting for next batch"` vs. `"Sent for background processing · Up to 24h"`), a `min-h-12` **`Process now`** / **`Traiter maintenant`** button (dimensionally stable busy state, moves item smoothly into `Preparing`), and a group header **`Send batch now`** action whenever any item is in `collecting` substate.

### Verification Commands for Slice 4C

```bash
task test:unit -- pwa/src/components/home/ pwa/src/store/captureStore
task typecheck
task lint:pwa
```

### Kickoff Prompt

```text
Execute Slice 4C (W4.3 — Worker pwa-home-queue) from docs/design/plans/gemini-batch-and-capture-pace-plan.md using TDD. Prerequisite: Slice 2A SVGs and Slice 2B Kiota client are complete. Load nextjs-dev, designer, and modern-web-guidance skills first, and match the approved Slice 2A panels in capture-activity-recovery-suite.svg and capture-activity-recovery-journeys.svg. Own ONLY QueuedBatchCapturesGroup.tsx (+ test), CaptureActivityBar.tsx, CaptureActivitySheet.tsx, captureStore.ts, pwa/src/lib/api/captures.ts, useScheduleStream.ts, activityAndHostingStreamHandlers.ts, and pwa/src/locales/{en,fr}/home.json (do NOT edit MinimalCapture.tsx, SettingsPageContent.tsx, capture.json, or recipes.json). Ensure queued_batch never shows an anxious spinner, preserves dimensionally stable >= 48x48px "Process now" and "Send batch now" actions, displays original/0 thumbnail evidence while is_ready=false, and reflows cleanly at 320px/200% EN+FR. Verify with task test:unit -- pwa/src/components/home/, task typecheck, and task lint:pwa, then mark Slice 4C [x] in docs/design/plans/gemini-batch-and-capture-pace-plan.md.
```

---

## Ready-to-Execute Brief: Slice 4D (Phase 2 Integration) — Stateful E2E Mocks, AA/AAA Accessibility & Full `task verify`

> **Why this matters (Human context):** Proves the complete rapid-scan → calm overnight queue → `"Process now"` live promotion → batched hero refresh journey end-to-end in Chromium across Standard (`WCAG 2.2 AA`) and High Contrast (`AAA`) modes on `320px` EN & FR viewports, and updates schematic Board 02 to keep living documentation truthful (`W4.4`).

### Scope

1. **`W4.4` · Stateful Playwright mocks, visual/a11y E2E verification, living Board 02 sync & `task verify`**
   - **Owner:**
     - `pwa/e2e/mock-api/routes/captures.ts` (and settings/recipes mock route handlers + `pwa/src/testing/builders/` fixtures)
     - `pwa/e2e/capture-pace-and-batch.spec.ts` (**new**), existing `pwa/e2e/capture-flow.spec.ts` & `capture-activity-recovery.spec.ts` regression pass
     - `docs/design/visual-language/02-surfaces-controls-and-recovery.svg` (update Settings stack summary once `CapturePaceSection` ships)
     - Generated maps (`docs/generated/feature-map.md`, `route-map.md` via `task prepare` / map generators)
   - **Current:** Playwright mock API simulates immediate/live capture stages only.
   - **Target:**
     - Add stateful mock support for `capture_pace` (`fast | economy`), `processingPace`, `queued_batch` (`collecting` → `submitted` on `POST /api/captures/batch/flush`), `POST /api/captures/{id}/process-now` transitioning an item to `preparing` → `ready`, and batched `POST /api/recipes/{id}/hero/regenerate` + `ETag` revalidation.
     - Author `capture-pace-and-batch.spec.ts` exercising: (a) 3-card `"Save & add another"` + `"No rush"` session without `/home` bounce + auto-flush on `Done`; (b) calm `queued_batch` Home bar & sheet + `"Process now"` rescue; (c) Settings `Capture pace` auto-save + `"Need this tonight?"` `/capture` override; (d) `assertCookbookVisualA11y` in both `contrastLevel: 'aa'` and `contrastLevel: 'aaa'` plus `320px` / `200%` French reflow (`scrollWidth <= clientWidth`).
     - Update `02-surfaces-controls-and-recovery.svg` to reflect the shipped 8-section Settings stack, run `task design:check`, `task prepare`, and a single repository `task verify`.

### Verification Commands for Slice 4D

```bash
task test:e2e -- pwa/e2e/capture-pace-and-batch.spec.ts pwa/e2e/capture-flow.spec.ts pwa/e2e/capture-activity-recovery.spec.ts pwa/e2e/settings-portions-and-reindex.spec.ts
task design:check
task design:stale
task verify
```

### Kickoff Prompt

```text
Execute Slice 4D (W4.4 — Phase 2 Integration) from docs/design/plans/gemini-batch-and-capture-pace-plan.md. Prerequisite: Slices 3A–3D and Slices 4A–4C are complete. Load nextjs-qa, openapi-expert, and a11y-debugging skills. Add stateful mock-api handlers for capture_pace, processingPace, queued_batch (collecting/submitted), batch/flush, process-now promotion, and batched hero regeneration. Write pwa/e2e/capture-pace-and-batch.spec.ts covering the multi-card rapid-scan loop, calm Home queued_batch sheet + "Process now" escape hatch, Settings Capture pace + "Need this tonight?" override, and assertCookbookVisualA11y in both Standard ('aa') and High Contrast ('aaa') at 320px / 200% EN and FR. Sync docs/design/visual-language/02-surfaces-controls-and-recovery.svg with the shipped Settings stack, run task design:check, task design:stale, and full task verify, then mark Slice 4D [x] in docs/design/plans/gemini-batch-and-capture-pace-plan.md with the final verification summary.
```

---

## Design SVG Coverage & Harness Backlog

- **Boards to Update in `Slice 2A` (via `/designer` before OpenSpec & UI code):**
  1. [capture-visual-design-suite.svg](../visual-language/designs/capture-visual-design-suite.svg) — `CaptureSaveDock` (`Save Recipe` + `Save & add another`), session-sticky `No rush` / `Need this tonight?` pace disclosure, header `"3 saved · Done"` counter, `320px`/200% EN+FR & AAA slices.
  2. [capture-journeys.svg](../visual-language/designs/capture-journeys.svg) — Multi-card 100-recipe rapid-scan loop, auto-flush on `Done`/`×`, and single-recipe tonight override branch.
  3. [capture-activity-recovery-suite.svg](../visual-language/designs/capture-activity-recovery-suite.svg) — Calm static `queued_batch` Home bar & `QueuedBatchCapturesGroup` rows with `original/0` thumbnail, `Process now`, and `Send batch now`.
  4. [capture-activity-recovery-journeys.svg](../visual-language/designs/capture-activity-recovery-journeys.svg) — Coalescing (`collecting` → `submitted` → `ready`) and mid-wait `"Process now"` live promotion recovery loop.
  5. [settings-portions-and-reindex-suite.svg](../visual-language/designs/settings-portions-and-reindex-suite.svg) & [settings-portions-and-reindex-journeys.svg](../visual-language/designs/settings-portions-and-reindex-journeys.svg) — Auto-saving `Capture pace` (`Fast` vs. `No rush`) + Demo Mode honesty note.
  6. [recipe-detail-sheet-suite.svg](../visual-language/designs/recipe-detail-sheet-suite.svg) — Non-blocking queued hero regeneration confirmation state.
- **Schematic Reference Board to Sync in `Slice 4D` (post-implementation only, per Board 01–04 shipped-truth rule):**
  - [02-surfaces-controls-and-recovery.svg](../visual-language/02-surfaces-controls-and-recovery.svg) — Update Settings stack inventory once `CapturePaceSection` is shipped.
- **Current Harness Baseline (observed 2026-12-16):**
  - `task design:stale` → `0 potentially stale board(s)`.
  - `task design:check -- --strict-caps` → `32 file(s), 0 error(s), 126 warning(s), 98 ratcheted legacy error(s)`. Note: `capture-visual-design-suite.svg`, `capture-journeys.svg`, `capture-activity-recovery-journeys.svg`, `settings-portions-and-reindex-suite.svg`, and `settings-portions-and-reindex-journeys.svg` account for ~40 existing ALL-CAPS `--strict-caps` warnings; convert touched section headers on those boards to sentence case during `Slice 2A`.

---

## Deferred / Rethink & Already Executed

- **`D5` — Skipping AI Hero Generation or Displaying Raw Tagged Photos as Heroes (`Rejected — Do Not Revisit`):** Photo `0` is tagged as `selectedDishPhotoIndex` by default and is almost always the full printed recipe card (text, borders, step photos), which looks terrible on recipe cards. Never add a "skip hero image" option and never publish a recipe with raw `original/*` card scans in place of an AI-generated `hero.webp`.
- **`H1` — Multi-Recipe `.zip` / `.paprikarecipes` / `.melarecipes` Archive Parser UI (`Hold / Defer`):** Out of scope for this plan; external third-party cookbook format mapping is a separate product capability from batching WFS's own photo/PDF/URL/rebuild pipelines. Once `Slice 3A–3D` exist, any future multi-recipe file importer can plug directly into `executionTier = "economy"`.
- **`H2` — Inbound Google Cloud Webhook Callbacks for Batch Completion (`Rejected for Home-Server Topology`):** Self-hosted household servers behind NAT / Synology / private LAN tunnels cannot reliably or safely expose unauthenticated Google Cloud webhook endpoints; `AiBatchPollerHostedService` polling every 60s while active jobs exist requires zero inbound firewall rules.
- **Already Shipped Zero-AI Paths (Protect, Do Not Regress):**
  - `.txt` (`text/plain`) `wfs-share` `version: "2.0"` single-recipe bundles (`0` AI calls; bundles `hero.webp` + `search.index.json`).
  - Disconnected library export/import (`schemaVersion: 2`) and `sync-from-disk` (`0` AI calls when `EMBEDDING_MODEL_ID` and fingerprints match).
  - `recipe-corpus-rebuild` `TryFastPathV3Async` (`0` AI calls on bare-metal rebuild when valid v3 `recipe.json` and `hero.webp` already exist on disk and `force = false`).
