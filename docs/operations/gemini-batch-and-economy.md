# Gemini economy and batch processing

Operator reference for the lower-cost processing tier. Family-facing behavior is in the [family guide](../user-guide.md#fast-or-no-rush).

## Tiers

| Work                                                                                                           | Tier    | Transport                                   |
| -------------------------------------------------------------------------------------------------------------- | ------- | ------------------------------------------- |
| Fast capture (default), single-recipe reindex, search queries                                                  | Live    | Standard Gemini calls                       |
| Flash text steps of No rush captures, corpus rebuilds, `imports/bulk`, unified enrichment (`POST /api/management/recipes/enrich`) | Economy | `service_tier: "flex"` on `/v1beta/openai/` |
| Hero images (No rush captures, forced rebuilds, every hero regeneration)                                       | Economy | Gemini Batch API (`Files` + `Batches`)      |
| Bulk search embeddings (reconciliation, `POST /api/management/search/reindex`, economy captures)               | Economy | `asyncBatchEmbedContent`                    |

Google advertises about 50% off for Flex and Batch. The discount was not visible in any API response, so confirm it in your Google billing console. Cost is relative: the hero image is still the largest per-recipe cost, and Flash pricing is scheduled to change, so check [Google's pricing](https://ai.google.dev/gemini-api/docs/pricing).

## Hero model

Heroes use `gemini-nano-banana-3` (`GEMINI_MODEL_ID_HERO`), which replaced `models/gemini-3-pro-image` (briefly `gemini-nano-banana-2.1`, which has the same prices). Set the ID without the `models/` prefix; Gemini adds it. Published paid-tier prices per 2K image are about $0.050 live and $0.025 in a batch, against about $0.165 live for the previous model. A live 2K hero with thinking measured about $0.06, including thinking tokens.

The request asks for a `1:1` image at 2K with `thinkingLevel` `minimal` (live and batch), no `thinkingBudget` and no `includeThoughts`, and sends no `maxOutputTokens`: `gemini-nano-banana-3` rejects it with HTTP 400 (`max_output_tokens is not supported for this model`). Do not add it back; on `gemini-nano-banana-2.1`, thinking tokens counted against it and a 2048 cap ended a live call with `MAX_TOKENS` and no final image. Thinking tokens (about 440 at `minimal`) are billed as text even though thoughts are not returned; the final image is billed as 1,680 output tokens. Any `thought: true` part is still skipped.

## Household default

`capture_pace` (`fast` default, or `economy`) is set in **Settings → Capture speed**. A capture can override it with `processingPace`. A rebuild defaults to economy; `executionTier: "live"` on a rebuild runs it live, including any forced hero.

## Behavior to expect

- **No hero-less recipes.** A No rush recipe stays `is_ready = false` until extraction and its AI hero both finish. Raw original photos are never used as the hero. A live answer without an image fails the step instead of marking the recipe ready.
- **Hero regeneration** keeps the current hero and `is_ready = true`. The replacement saves the final non-thought image as a square WebP (requested at 2K, center-cropped, downscaled to at most 1024 px, never upscaled, WebP quality 80 (about 100 to 150 KB)), identically for live and batch. The untouched generated image is kept as `original/hero-master.<ext>` in the recipe folder (never served to the app, included in recovery snapshots) and is replaced by the next regeneration, then sends `hero_updated`. A failed regeneration keeps the current hero and pauses the workflow.
- **Hero caching.** `GET /api/recipes/{id}/hero` uses `ETag` and `Cache-Control: public, max-age=60, must-revalidate`, not a one-year `immutable`.
- **Search stays keyword-searchable.** Reconciliation saves the keyword document first, then batches the embedding. Vectors for text that has since changed, a retired model or a deleted recipe are discarded.
- **Zero-AI paths are unchanged:** `wfs-share` bundles, library import, `sync-from-disk` and the v3 rebuild fast path.

## Batching windows

Items collect in `ai_batch_jobs` until a job seals at 100 items or 40 MB of media, or after a quiet period:

- bulk and hero-regeneration work: 60 s of quiet, 30 min ceiling;
- interactive No rush captures: 10 min of quiet, 30 min ceiling.

Closing a rapid-capture session, or **Start overnight run**, flushes immediately (`POST /api/captures/batch/flush`). **Process now** (`POST /api/captures/{id}/process-now`) promotes one recipe to the live path; a late batch result for it is ignored.

Batch jobs are not held by a workflow lease. The API polls Gemini every 60 s while jobs are active (5 min when idle), under a Postgres advisory lock, so restarts do not lose queued work and no inbound firewall rule is needed. Typical turnaround is minutes; Google's service level is up to 24 hours.

## Flex behavior and failures

- Flex is capacity-limited. In the probe, 6 of 15 tiny calls returned `503 UNAVAILABLE` within about 2 s without `Retry-After`. A Flex `503` waits 30 s, 2 min and 5 min inside the call, then follows the normal task retry schedule, and finally pauses the workflow. It never falls back to the standard tier.
- Flex calls use a 15 min timeout. A 5 min `updated_at` heartbeat keeps them from `WorkflowZombieReaper`, which still reclaims a crashed call 15 min after its last heartbeat.
- Live and economy work run in separate lanes, so a full rebuild never holds a live capture's `ExtractRecipe` slot. A `429` spaces out only pending tasks of the same processor and tier.
- The OpenAI-compatible response does not report which tier served the call.

## Files and cleanup

Payloads over the 15 MB inline margin, and all hero jobs, upload through the Files API (48 h expiry). The input file is deleted after results are ingested. The output file cannot be deleted directly (its ID exceeds the 40-character limit); deleting the batch job removes it.

## Demo Mode

Demo Mode makes no Gemini calls and queues no batch work. The Capture speed choice is stored for when live mode is active.

## Not established

Batch discount on `gemini-nano-banana-3` (the batch response reports a standard service tier), billing tier, the discount itself, and behavior with full-size extraction prompts, image inputs or very large batches were not verified against a live key. No live batch ran in automated tests (the batch client is doubled).
