# Adaptive AI Tiers, AI-First Non-Regression & Zero-AI Family Cookbook Plan

> **Grounded in:** [North Star](../creative-direction-north-star.md), [Visual Language Reference](../visual-language-reference.md), [Designer Skill](../../../.agents/skills/designer/SKILL.md), [Everyday Household lens](../../../.agents/prompts/busy-review.md), [Review Panelists](../../../.agents/prompts/review-panelists.md), and [Modularity Review](../../../.agents/prompts/modularity-review.md).

What's for Supper (WFS) is being gifted to three distinct self-hosted household setups, unified under a single runtime capability state (`aiStatus`: `unconfigured` | `paused` | `active`), strictly decoupled from `demoMode`:

1. **No AI (`GEMINI_API_KEY` blank/unset — `unconfigured`):** A complete, warm Family Cookbook where planning, Discovery voting, Pass-the-Phone, Hosting, Cook's Mode, live Groceries, keyword search, manual recipe creation, original card photos, real cooked-dish hero photos, and shared recipe file imports work seamlessly—with **zero** visible AI controls, **zero** "feature disabled" cards, and **zero** hint of a degraded experience.
2. **Limited AI Budget (Google-side quota/billing limits — `active` → `paused`):** Full AI-first experience while within Google's quota/billing limits; upon Google quota or billing exhaustion, transitions cleanly to `paused` with a calm contextual notice only inside **Add a recipe**, **Settings**, and interrupted Home capture rows—**zero** global banner, **zero** lost photos/work, instant `0ms` keyword search, and manual-only resume via **Check again** in Settings or server restart.
3. **Full AI (`active`):** Existing live & overnight Economy AI pipelines, enhanced with optional real household dish hero photos (`$0`, protected from AI overwrite) and additive manual recipe creation.

---

## Executive Decision Guide (How to Read & Action This Plan)

- **`P0 Must-Have`:** Fixes blocked installs/startups, dishonest Home/Cook's Mode states, lost captures on quota exhaustion, broken hero-less cards, and unmerged manual grocery rows.
- **`P1 Should-Have`:** Delivers the invisible No-AI Family Cookbook, Google-side quota/billing circuit breaker, contextual paused UX, Zero-AI URL/PDF/multi-`.txt` intake, on-demand AI gap-fill, and complete Family Guide & install documentation.
- **`P2 Nice-to-Have`:** Quiet polish, support-detail tucking, and copy-rule ratchets.
- **`Hold / Defer`:** App-side monthly dollar/token caps (`D1`), automatic daily quota probing (`D3`), and PWA UI for bulk library export/import (`D9` — kept API-only).

### Wave & Dependency Flow

```mermaid
flowchart LR
  W1A["Wave 1A: /designer SVG Suite & Journeys"] --> W1B["Wave 1B: /openspec-propose (Specs & Tasks)"]
  W1B --> W20["Wave 2.0 (Phase 0): OpenAPI, Kiota, DB & Shell Anchor"]
  W20 --> S2A["Slice 2A: api-ai-core"]
  W20 --> S2B["Slice 2B: api-recipes-zero-ai"]
  W20 --> S2C["Slice 2C: pwa-capture-and-detail"]
  W20 --> S2D["Slice 2D: pwa-cooking-grocery-settings"]
  W20 --> S3A["Slice 3A: docs-guides (User Guide & Install Docs)"]
  S2A --> S3B["Slice 3B (Phase 2): release-template & Single task verify"]
  S2B --> S3B
  S2C --> S3B
  S2D --> S3B
  S3A --> S3B
```

### How to Kick Off Any Slice

- **Design & Spec Slice (`Slice 1A` → `Slice 1B`):** Author and check the paired SVG design/journey boards first (`task design:check` + `task design:render`), then run `/openspec-propose` to lock delta specs and tasks before modifying `api/`, `pwa/`, `specs/openapi/`, or `release-template/`.
- **Phase 0 Contract Anchor (`Slice 2.0`):** Single-lead update to `specs/openapi/`, `task openapi:bundle`, `task gen:client`, EF/DB `hero_source` column, and shared C#/TS capability DTOs before fanning out Phase 1 workers.
- **Parallel Phase 1 Workers (`Slices 2A`, `2B`, `2C`, `2D`, `3A`):** Disjoint file ownership verified via `task verify:plan -- --workers`. Workers run only slice-scoped checks (`task test:api`, `task test:unit`, `task typecheck`, `task lint:*`) and never run `git`, `task prepare`, or `task verify`.
- **Phase 2 Integration (`Slice 3B`):** Land `release-template/synology/` changes (`compose.yaml`, `setup.sh`, `.env.example`), regenerate `docs/generated/*`, and run a single repository `task verify`.

---

## Non-Negotiable Product & Architecture Invariants

1. **Zero Regression to the AI-First Experience (`aiStatus === 'active'`):** 1-tap "Save & forget" photo/PDF/link/describe capture, overnight Economy & `"Need this tonight?"` (~2 min) pacing, rapid-scan `+ Add`, `RecipeHeroAgent` illustrated covers, guided background AI issue repair, `Smart Sort` / `Explore`, `Similar` recipes, and hybrid semantic + keyword search remain primary with **zero** extra taps, forced title gates, or diluted hierarchy.
2. **Invisible First-Class No-AI Experience (`aiStatus === 'unconfigured'`):** Never reuse `DEMO_MODE` (`POST /api/family` `403`, demo watermarks, `412` reset boundaries, `<DemoAiActionGate>` cards). All 4 capture categories work natively without AI: Photos (originals + optional real dish cover), Write a recipe, Website link (deterministic Schema.org JSON-LD extraction with saved-link fallback), and Recipe files (multi-file `.txt` WFS share bundles + local PDFium page rendering for `View Original`).
3. **Zero Technical Jargon:** No user-facing surface or copy may mention `GEMINI_API_KEY`, `Gemini`, `API key`, `quota`, `429`, `RESOURCE_EXHAUSTED`, `embeddings`, `Search index`, `Reindex`, or `workflow` (except in operator/helper server installation sections of `docs/user-guide.md` and `docs/install/*`).
4. **Real Family Hero Photo Protection (`heroSource: 'none' | 'user' | 'ai'`):** Anyone across all 3 tiers can set a real meal photo directly as `hero.webp` (instant, `$0` via SkiaSharp `ImageService.NormalizeHero`); later AI extraction, gap-fill, re-import, or rebuild **never overwrites** `heroSource === 'user'` unless `"Create illustrated photo"` is explicitly requested.
5. **Zero Lost Work & No Surprise Billing:** Hitting a quota limit mid-capture preserves uploaded originals/PDF/link so the user can finish manually tonight or wait; adding a key later never auto-bills across existing recipes on startup.

---

## Codebase Blind-Spot Audit (11 Observed Gaps)

| #      | Blind Spot Observed in Code                                                                                                                                                                                                                                                                                                                                                                     | Human Consequence if Unfixed                                                                                                                                               | Planned Resolution                                                                                                                                                                                                                                 |
| :----- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1**  | `release-template/synology/compose.yaml` (`${GEMINI_API_KEY:?...}`) and `release-template/synology/setup.sh` hard-fail when `GEMINI_API_KEY` is blank.                                                                                                                                                                                                                                          | A gifted No-AI household cannot install or start the server.                                                                                                               | Allow blank `GEMINI_API_KEY` (`${GEMINI_API_KEY:-}`) in `compose.yaml`, make the prompt optional in `setup.sh`, and add the Compose reconciliation note in `docs/install/updates.md`.                                                              |
| **2**  | `DEMO_MODE` conflates showcase restrictions (`POST /api/family` `403`, `<DemoAiActionGate>`, `412` reset) with AI availability.                                                                                                                                                                                                                                                                 | Reusing Demo Mode blocks family setup and tells the household their app is restricted.                                                                                     | Keep `demoMode` strictly for the showcase; introduce `aiStatus` (`unconfigured \| paused \| active`) on `GET /api/bootstrap` and SSE.                                                                                                              |
| **3**  | Empty `GEMINI_API_KEY` substitutes `"none"` in `AiServiceCollectionExtensions.cs`, causing `PATCH /api/recipes/{id}` → `SearchIndexWorkflow.cs` to emit yellow `Searchable · Enrichment paused` Home warnings, `POST /api/recipes/search` → `RecipeSearchRetrievalService.cs` to stall up to `2s`, and nightly `dreaming` (`06:00 UTC`) → `SearchReconciliationWorkflow.cs` to fail batch jobs. | Editing a recipe in a No-AI or Paused home surfaces broken warning bars on Home and slows down search.                                                                     | Short-circuit all 4 AI boundaries (`IChatClient`, `RecipeHeroAgent`, `GeminiEmbeddingProvider`, `GeminiBatchClient`) when `aiStatus !== 'active'`; keep lexical search `0ms` with zero `enrichment_paused` noise.                                  |
| **4**  | `WorkflowTaskExecutor.cs` retries hard `429` quota exhaustion 10 times across 5 days, `AiBatchSubmitter.cs` retries every 5 min for 24h, and live `RecipeHeroAgent.cs` throws `Google.GenAI.ApiException` (unmapped in `AiExceptionHandler.IsTransient`).                                                                                                                                       | Hard quota/billing exhaustion hammers a dead key for days while stranding captures in opaque retries.                                                                      | Classify Google quota/billing rejections (`429` exhausted/limit:0, `403` billing/key, `400`/`401` invalid key, plus `Google.GenAI.ApiException`) separately from brief RPM `429` spikes; transition `AiCapabilityService` to `paused` immediately. |
| **5**  | `RecipeDetailHeroAndHeader.tsx` and `RecipeMediaService.cs` gate the Camera button behind `[DemoAiAction]`, do not update `finishedDishIndex`, and trigger paid AI hero regeneration instead of direct `ImageService.NormalizeHero`.                                                                                                                                                            | No-AI users cannot photograph their own meal as the hero cover, and Limited-Budget users waste budget illustrating dishes they already photographed.                       | Add `PUT /api/recipes/{id}/hero` (Zero-AI, `$0`) using `ImageService.NormalizeHero` and `heroSource = "user"`, plus a non-AI original photo append path.                                                                                           |
| **6**  | `RecipesListView.tsx`, `RecipeStackCard.tsx`, and `DiscoveryCard.tsx` lack `onError` hero fallbacks (unlike `RecipeDetailSheet` and `CooksMode`).                                                                                                                                                                                                                                               | Any manual recipe saved before taking a dish photo shows a broken `<img>` icon in Browse and Discovery.                                                                    | Render a consistent warm `bg-cream text-garden-ink` (`UtensilsCrossed`) placeholder across every card surface when `hero.webp` is absent.                                                                                                          |
| **7**  | `RecipeShareBundleService.cs` (`GET /api/recipes/{id}/share`) rejects hero-less recipes with `400` and `RecipeDetailToolbar.tsx` hides `Share`.                                                                                                                                                                                                                                                 | A No-AI household cannot share a typed recipe via `.txt` until they add a dish photo.                                                                                      | Allow `wfs-share` `version: "2.0"` `.txt` export and import with `hero: null` while preserving `originals` up to 5.                                                                                                                                |
| **8**  | `FoodMappingQualification.cs` skips deterministic (Zero-AI) `FoodVocabularyDefinitions.Resolve` when `origin == "human"`, forcing `FoodId = null`.                                                                                                                                                                                                                                              | Manual ingredients (`fallback:*`) never merge with shared/AI recipes (`food:<uuid>`) in `GroceryLineAggregator.cs` and lose bilingual EN/FR labels.                        | Run deterministic `FoodVocabularyDefinitions.Resolve` on human-entered `shopping.name` (keeping custom spellings when unmatched).                                                                                                                  |
| **9**  | `RecipeDetailSheet.tsx` Edit Mode and `UpdateRecipeDto` lack an `isVegetarian` toggle.                                                                                                                                                                                                                                                                                                          | Manually created vegetarian recipes are excluded from the `/recipes` `Vegetarian` filter.                                                                                  | Add `isVegetarian` to `UpdateRecipeDto`, `RecipeMutationService`, and the Recipe Detail editor.                                                                                                                                                    |
| **10** | `CooksModeIngredientsPrep.tsx` shows `"Extraction in progress..."` on ready manual photo/PDF cards with `0` typed steps; `RecipeImportIssueSheet.tsx` disables `Duplicate` / manual notes when AI is off; `GroceryList.tsx` gives no hint if a planned meal has `0` listed ingredients.                                                                                                         | Cooking from a photographed handwritten card feels broken, manual notes/duplicates are blocked, and a planned meal with no ingredients silently adds nothing to groceries. | Surface **View Original** + **Add ingredients & steps** in Cook's Mode for empty-step ready recipes with originals; keep manual issue notes & `Duplicate` enabled; add a quiet 0-ingredient meal reminder in `GroceryList`.                        |
| **11** | Technical jargon (`"Smart-search enriched"`, `"embeddings"`, `"Reindex"`, Home's `"Snap, paste, upload, or describe"` when AI is off) and 1-by-1 `.txt` picker friction in `PhotoCaptureSection.tsx`.                                                                                                                                                                                           | Technical terms break household warmth, and importing a gifted set of `.txt` recipes takes too many taps.                                                                  | Purge user-facing jargon in EN/FR, adapt Home's subtitle to `aiStatus`, and support multi-file `.txt` batch import.                                                                                                                                |

---

## Locked Decisions (`D1`–`D10` from `/grill-me`)

### Decision 1 · `D1` Google-Side Budget Enforcement _(Decided)_

- **Choice:** **Google-side only** — WFS tracks no app-side monthly dollar or token cap itself and pauses only when Gemini rejects calls for quota or billing exhaustion.
- **Panel & North Star validation:** Avoids false-positive local shutoffs when Google free-tier or GCP billing limits differ from estimates; requires clear classification of hard quota/billing errors vs. brief per-minute traffic spikes (`429`).

### Decision 2 · `D2` Paused-Limit Notification Surface _(Decided)_

- **Choice:** **Contextual only** — calm Sunlight notice inside **Add a recipe (`/capture`)**, a plain-language **"Automatic recipe reading"** status card in **Settings (`/profile/settings`)**, and recovery actions on Home's **`CaptureActivityBar` / `CaptureActivitySheet`** if an active capture was interrupted (**zero** global app-shell banner).
- **Panel & North Star validation:** Wins all 5 Review Panelist gates—everyday 5:15 PM cooking, Discovery swiping, Planner edits, and grocery shopping remain completely calm and uninterrupted.

### Decision 3 · `D3` Resuming After Limit Reached _(Decided)_

- **Choice:** **Manual only** — stay `paused` with zero background Gemini probes until someone taps **"Check again"** in Settings (`POST /api/settings/ai-status/check`) or restarts the server.
- **Panel & North Star validation:** Prevents wasted background probes against an exhausted key and keeps household control explicit.

### Decision 4 · `D4` Zero-AI Manual Recipe Creation & Safeguards _(Decided)_

- **Choice:** **Fast & flexible** — only a **Recipe Name** is required to save an immediately usable recipe (`is_ready = true`), with optional original card photos, real dish hero photo, and structured details (servings, meal types, Vegetarian, cuisine, time, ingredients, steps) editable now or later. Paired with deterministic food-vocabulary grocery linking, a quiet Grocery List reminder when a planned meal for the week has `0` ingredients listed yet, and Cook's Mode **View Original** + **Add ingredients & steps** when a ready recipe has originals and `0` typed steps.

### Decision 5 · `D5` Real Dish Photos vs. AI Hero Illustrations _(Decided)_

- **Choice:** Anyone in **any** tier can set a real dish photo directly as `hero.webp` (instant, `$0` via `ImageService.NormalizeHero`), tagged `heroSource = "user"` so later AI runs never overwrite it unless **"Create illustrated photo"** is explicitly chosen. Recipes without a hero render a warm `bg-cream text-garden-ink` placeholder across all card surfaces.

### Decision 6 · `D6` Zero-AI File, Link & PDF Intake _(Decided)_

- **Choice:** Enable **all four** Zero-AI intake capabilities when AI is `unconfigured` or `paused`:
  1. Multi-file WFS shared recipe (`.txt`) batch import + allow sharing `.txt` bundles even before a hero photo is added.
  2. Keep bulk library export/import (`recipes-export` / `recipes-import`) API-only (`D9`).
  3. Local PDF recipe card save without AI (renders PDF pages locally via PDFium for `View Original` + manual title/details, upgradable with AI later).
  4. Zero-AI website link import: deterministically parse `<script type="application/ld+json">` `schema.org/Recipe` metadata (and download hero/original image if supplied), falling back cleanly to saving the link + title for `View Original` and manual editing when structured metadata is absent.

### Decision 7 · `D7` Upgrading From No-AI to AI Later _(Decided)_

- **Choice:** **On-demand, never surprise-billing** — offer **"Fill in missing details"** (fills empty fields/ingredients/steps without overwriting manual edits, notes, ratings, or `heroSource = "user"` photos) and **"Re-read from original"** (with confirmation) per recipe, plus an optional 1-tap **"Fill in unfinished recipes (overnight)"** button in Settings when AI is active.

### Decision 8 · `D8` Eliminating Technical Jargon _(Decided)_

- **Choice:** Hide `Search index`, `Prepare recipes overnight`, and `••• → Reindex` completely when AI is `unconfigured`; when AI is configured, rewrite all copy in plain household language (zero `"index"`, `"embeddings"`, `"Gemini"`, `"API key"`, `"quota"`, or raw status codes) and tuck failed-capture diagnostics behind _"Copy support details"_.

### Decision 9 · `D9` Bulk Collection Export/Import Boundary _(Decided)_

- **Choice:** Bulk library export and import (`POST /api/management/recipes/export` and `POST /api/management/recipes/import`) remain **API-only**; household members share individual recipes via the built-in `.txt` share action and can import multiple `.txt` files at once on `/capture`.

### Decision 10 · `D10` Execution Sequence _(Decided)_

- **Choice:** **Design & Spec slice first** — build and render the paired SVG design/journey boards (`Slice 1A`) and draft the OpenSpec change (`Slice 1B`) for approval before modifying runtime `api/`, `pwa/`, `specs/openapi/`, or `release-template/` files.

---

## Mode A Modularity Placement & Parallel Execution Topology

Pre-edit quantitative checks (`task agent:boundaries`, `task agent:modularity -- --paths ...`, and `task verify:plan -- --workers ...`) confirm **clean architectural boundaries** and **zero direct or choke-point collisions** across the Phase 1 worker split:

- **Hotspots Diverted (Zero Accretion):**
  - `pwa/src/components/planner/CooksMode.tsx` (`510 LOC`, `62` branches, friction `18,876`) & `CooksModeIngredientsPrep.tsx` (`442 LOC`, `55` branches, friction `5,196`) → isolate empty-step ready original-card UI into `pwa/src/components/planner/cooks-mode/CooksModeOriginalCardFallback.tsx`.
  - `pwa/src/components/recipes/RecipeDetailSheet.tsx` (`261 LOC`, friction `4,913`) & `RecipeDetailHeroAndHeader.tsx` (`336 LOC`, `41` branches, friction `2,178`) → isolate edit-mode hero actions into `pwa/src/components/recipes/detail/RecipeHeroEditControls.tsx` and on-demand AI gap-fill/re-read actions into `pwa/src/components/recipes/detail/RecipeAiUpgradeActions.tsx`.
  - `pwa/src/components/planner/GroceryList.tsx` (`247 LOC`, friction `2,230`) → isolate 0-ingredient planned-meal notice into `pwa/src/components/planner/grocery-list/UnlistedMealIngredientsNotice.tsx`.
  - `api/src/RecipeApi/Services/Agents/RecipeHeroAgent.cs` (`221 LOC`, `38` branches, `8` ctor deps, `2` `= null` ratcheted defaults) → add **zero** constructor dependencies to `RecipeHeroAgent`; place direct user cover uploads in `api/src/RecipeApi/Services/Recipes/UserRecipeHeroService.cs` and enforce `AiCapabilityService` at the DI/client boundary.
  - `pwa/src/components/capture/minimal/PhotoCaptureSection.tsx` (`374 LOC`, `31` branches, friction `1,649`) & `pwa/src/components/home/CaptureActivityBar.tsx` (`309 LOC`, `50` branches, friction `1,638`) → leave AI-first `PhotoCaptureSection.tsx` clean when `aiStatus === 'active'`; place Zero-AI / Paused flows in `pwa/src/components/capture/manual/ManualCaptureWorkspace.tsx`, `MultiBundleImportReview.tsx`, `PausedAiCaptureNotice.tsx`, and `pwa/src/components/ai/AiCapabilityProvider.tsx`.
  - `release-template/synology/*` (`unknown` path class triggering `e2e_impact.run_all: true`) → isolate into `Slice 3B` (Phase 2) so `Slice 3A` (`docs-guides`) stays strictly `documentation`-scoped.

### Placement & Ownership Table

| Slice / Worker                                | Planned Target File(s)                                                                                                                                                                                                                                                                                                                                                                     | Choke Point / Hotspot Avoided                                                    | `verify:plan` Scope                                                                                  | Parallel-Safe?                |
| :-------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------- | :---------------------------- |
| **Slice 1A (`design-svg`)**                   | `docs/design/visual-language/designs/adaptive-ai-cookbook-{suite,journeys}.svg`, `docs/design/visual-language-reference.md`, `scripts/design/copy-rules.json`                                                                                                                                                                                                                              | New Era 3 boards; `0` legacy error caps                                          | `task design:check`, `task design:render`                                                            | Sequential (first)            |
| **Slice 1B (`openspec`)**                     | `openspec/changes/adaptive-ai-tiers-and-manual-cookbook/{.openspec.yaml,proposal.md,design.md,tasks.md,specs/*/spec.md}`                                                                                                                                                                                                                                                                   | Planning artifacts only; `< 500` char requirement bodies                         | `openspec validate --strict`                                                                         | Sequential (after 1A)         |
| **Slice 2.0 (`phase-0-anchor`)**              | `specs/openapi/{paths,schemas}/*.yaml`, `specs/openapi.yaml`, `pwa/src/lib/api/generated/**`, `api/database/{schema.d,compatibility.d}/`, `api/src/RecipeApi/Models/Recipe.cs`, `pwa/src/components/ai/AiCapabilityProvider.tsx`                                                                                                                                                           | Single-lead contract & Kiota anchor before Phase 1 fan-out                       | `task spec:check`, `task gen:client`, `task db:bundle`, `task check:contracts`                       | Sequential anchor             |
| **Slice 2A (`api-ai-core`)**                  | `api/src/RecipeApi/Services/Ai/AiCapabilityService.cs`, `AiExceptionHandler.cs`, `Infrastructure/DependencyInjection/AiServiceCollectionExtensions.cs`, `Services/Search/{SearchIndexWorkflow,RecipeSearchRetrievalService,SearchReconciliationWorkflow}.cs`, `Services/Workflows/WorkflowTaskExecutor.cs`, `Services/Management/BootstrapService.cs`, `Controllers/SettingsController.cs` | Diverts `RecipeHeroAgent.cs` ctor ratchet; guards all 4 AI transports cleanly    | `task test:api:unit`, `task test:api -- --filter AiCapability`                                       | **Yes** (with 2B, 2C, 2D, 3A) |
| **Slice 2B (`api-recipes-zero-ai`)**          | `api/src/RecipeApi/Services/Recipes/{UserRecipeHeroService,ManualRecipeCreationService,ZeroAiUrlRecipeExtractor,RecipeShareBundleService,RecipeMutationService}.cs`, `Services/FoodVocabulary/FoodMappingQualification.cs`, `Controllers/{Recipe,RecipeIngestion,RecipeMedia}Controller.cs`                                                                                                | Focused domain services instead of bloating `RecipeImportAndStatusService`       | `task test:api -- --filter ZeroAi`                                                                   | **Yes** (with 2A, 2C, 2D, 3A) |
| **Slice 2C (`pwa-capture-and-detail`)**       | `pwa/src/components/capture/manual/{ManualCaptureWorkspace,MultiBundleImportReview,PausedAiCaptureNotice}.tsx`, `pwa/src/components/recipes/detail/{RecipeHeroEditControls,RecipeAiUpgradeActions}.tsx`, `pwa/src/components/recipes/{RecipeCardPlaceholder,RecipeImportIssueSheet}.tsx`, `pwa/src/locales/{en,fr}/*.json`                                                                 | Leaves AI-first `PhotoCaptureSection.tsx` & `RecipeDetailHeroAndHeader.tsx` lean | `task test:unit -- src/components/capture src/components/recipes`, `task typecheck`, `task lint:pwa` | **Yes** (with 2A, 2B, 2D, 3A) |
| **Slice 2D (`pwa-cooking-grocery-settings`)** | `pwa/src/components/planner/cooks-mode/CooksModeOriginalCardFallback.tsx`, `pwa/src/components/planner/grocery-list/UnlistedMealIngredientsNotice.tsx`, `pwa/src/components/profile/AiReadingSettingsSection.tsx`, `pwa/e2e/mock-api/routes/*.ts`, `pwa/e2e/*.spec.ts`                                                                                                                     | Diverts `CooksMode.tsx` (`510` LoC) and `GroceryList.tsx` (`247` LoC)            | `task test:unit -- src/components/planner src/components/profile`, isolated `task test:e2e`          | **Yes** (with 2A, 2B, 2C, 3A) |
| **Slice 3A (`docs-guides`)**                  | `docs/user-guide.md`, `docs/install/{quick-start,gemini-key,updates,troubleshooting}.md`, `release-template/synology/README.md`, `README.md`                                                                                                                                                                                                                                               | Pure `documentation` class; zero code/E2E contention                             | `task verify -- docs/user-guide.md ...`                                                              | **Yes** (with 2A–2D)          |
| **Slice 3B (`phase-2-release-verify`)**       | `release-template/synology/{compose.yaml,setup.sh,.env.example}`, `docs/generated/{feature-map,route-map}.md`, final integration                                                                                                                                                                                                                                                           | Isolates `unknown` Compose/shell class `run_all` blast radius to Phase 2         | `task agent:boundaries`, `task prepare`, `task verify`                                               | Sequential finale             |

---

## Wave-by-Wave Evaluation Matrix

### Wave 1 — SVG Design & OpenSpec Specification

| ID         | Proposal                                                                     | Household Litmus (`busy-review`)                                               | Panelists Signal (`review-panelists`)                                        | North Star Fit & Priority                     |
| :--------- | :--------------------------------------------------------------------------- | :----------------------------------------------------------------------------- | :--------------------------------------------------------------------------- | :-------------------------------------------- |
| **`W1.1`** | Author `adaptive-ai-cookbook-{suite,journeys}.svg` (`Slice 1A`)              | Pass: validates `320px` EN/FR reflow, zero global banners, and AI-first parity | Grandparents + Son + Mom: visual clarity for No-AI, Paused, and Active modes | **`P0 Must-Have`** _(Zero Dead Ends & Trust)_ |
| **`W1.2`** | Propose `adaptive-ai-tiers-and-manual-cookbook` OpenSpec change (`Slice 1B`) | Pass: locks requirements for zero-lost-work capture & documentation            | Developer + Tester: `< 500` char requirements, clear contract boundaries     | **`P0 Must-Have`** _(Contract-First Clarity)_ |

### Wave 2 — Phase 0 Anchor + Parallel API & PWA Implementation

| ID         | Proposal                                                                                                                            | Household Litmus (`busy-review`)                          | Panelists Signal (`review-panelists`)                                         | North Star Fit & Priority                      |
| :--------- | :---------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------- | :---------------------------------------------------------------------------- | :--------------------------------------------- |
| **`W2.0`** | OpenAPI `aiStatus`, `heroSource`, `isVegetarian`, manual/hero endpoints + Kiota regen                                               | Pass: enables clean client/server agreement               | Developer: single source of truth across seams                                | **`P0 Must-Have`** _(Seam Parity)_             |
| **`W2.1`** | `AiCapabilityService` + quota/billing detection + 4-boundary short-circuit (`Slice 2A`)                                             | Pass: eliminates `2s` search stalls & false Home warnings | Cold-Start + Busy Review: `0ms` keyword search, zero noisy retries            | **`P0 Must-Have`** _(Quiet Dependability)_     |
| **`W2.2`** | Zero-AI manual create, real dish hero `$0` upload, JSON-LD link, PDF card, human grocery vocab (`Slice 2B`)                         | Pass: manual + shared groceries merge automatically       | Mom + Daughter: real family photos never overwritten; hero-less sharing works | **`P0 Must-Have`** _(Make It Feel Like Home)_  |
| **`W2.3`** | Adaptive `/capture` (AI-first intact + No-AI + Paused card), multi-`.txt`, universal card placeholder, upgrade actions (`Slice 2C`) | Pass: 1-tap AI capture untouched; No-AI feels native      | Son + Grandparents: zero jargon, warm placeholders, multi-file import         | **`P1 Should-Have`** _(Carry the Work)_        |
| **`W2.4`** | Cook's Mode original-card fallback, 0-ingredient Grocery reminder, plain Settings + **"Check again"** (`Slice 2D`)                  | Pass: prevents empty-pot surprises at the store or stove  | Busy Review + Grandparents: clear next steps at 5:15 PM                       | **`P0 Must-Have`** _(Make Room for Real Life)_ |

### Wave 3 — Family Guide, Install Docs & Final Verification

| ID         | Proposal                                                                                   | Household Litmus (`busy-review`)                                                | Panelists Signal (`review-panelists`)                            | North Star Fit & Priority                    |
| :--------- | :----------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------ | :--------------------------------------------------------------- | :------------------------------------------- |
| **`W3.1`** | Update `docs/user-guide.md` & install guides (`Slice 3A`)                                  | Pass: families & helpers know how No-AI, AI, pause/recovery, and upgrading work | Cold-Start ("No Alex to Ask"): self-explanatory setup & recovery | **`P1 Should-Have`** _(Honest Expectations)_ |
| **`W3.2`** | Optional `GEMINI_API_KEY` in `compose.yaml` & `setup.sh` + full `task verify` (`Slice 3B`) | Pass: gifted No-AI server boots cleanly on first run                            | Developer + Tester: full repo boundary & verification evidence   | **`P0 Must-Have`** _(Shippable Quality)_     |

---

## Ready-to-Execute Slice Briefs

### Slice 1A — Paired Era 3 SVG Design & Journey Boards (`P0`)

> **Why this matters:** Visualizes AI-first non-regression alongside No-AI, Paused-Budget, Real Dish Hero, Cook's Mode Original-Card, Grocery 0-ingredient safeguard, and Future-AI Gap-Fill journeys across `320px` EN/FR and High Contrast AAA before any code is written.

- **Owned Files:**
  - `docs/design/visual-language/designs/adaptive-ai-cookbook-suite.svg` _(new)_
  - `docs/design/visual-language/designs/adaptive-ai-cookbook-journeys.svg` _(new)_
  - `docs/design/visual-language-reference.md` _(index both boards)_
  - `scripts/design/copy-rules.json` _(ban user-facing jargon: `embeddings`, `GEMINI_API_KEY`, `RESOURCE_EXHAUSTED`)_
- **Verification Commands:**

```bash
task design:check -- docs/design/visual-language/designs/adaptive-ai-cookbook-suite.svg docs/design/visual-language/designs/adaptive-ai-cookbook-journeys.svg
task design:render -- docs/design/visual-language/designs/adaptive-ai-cookbook-suite.svg docs/design/visual-language/designs/adaptive-ai-cookbook-journeys.svg
```

- **Kickoff Prompt:**

```text
Execute Slice 1A from docs/design/plans/adaptive-ai-tiers-and-manual-cookbook-plan.md. Load .agents/skills/designer/SKILL.md and docs/design/visual-language-reference.md. Create docs/design/visual-language/designs/adaptive-ai-cookbook-suite.svg and adaptive-ai-cookbook-journeys.svg covering AI-Active non-regression, No-AI native Add/Create/Multi-.txt/JSON-LD/PDF, Paused-Limit contextual notice + Settings Check again, direct $0 real hero photo vs illustration, universal hero-less card placeholder, Cook's Mode View Original fallback, Grocery 0-ingredient reminder, and Future-AI Fill-in-missing-details. Index both in docs/design/visual-language-reference.md and add jargon bans to scripts/design/copy-rules.json. Verify with task design:check and task design:render and inspect every PNG slice.
```

---

### Slice 1B — OpenSpec Change Proposal, Specs & Tasks (`P0`)

> **Why this matters:** Translates the approved SVG boards and `D1`–`D10` into strict OpenSpec requirements (`< 500` chars per `### Requirement:` body) and dependency-ordered TDD tasks.

- **Owned Files:**
  - `openspec/changes/adaptive-ai-tiers-and-manual-cookbook/.openspec.yaml`
  - `openspec/changes/adaptive-ai-tiers-and-manual-cookbook/proposal.md`
  - `openspec/changes/adaptive-ai-tiers-and-manual-cookbook/design.md`
  - `openspec/changes/adaptive-ai-tiers-and-manual-cookbook/tasks.md`
  - `openspec/changes/adaptive-ai-tiers-and-manual-cookbook/specs/{app-shell-bootstrap,recipe-capture,capture-recovery,recipe-media,recipe-editing,recipe-sharing,cooking,grocery-shopping,search-indexing,recipe-search,installation-assistance}/spec.md`
- **Verification Commands:**

```bash
openspec status --change adaptive-ai-tiers-and-manual-cookbook
openspec validate adaptive-ai-tiers-and-manual-cookbook --strict
```

---

### Slice 2.0 — Phase 0 Contract, Kiota & Database Anchor (`P0`, Sequential)

- **Owned Files:** `specs/openapi/{paths,schemas}/*.yaml`, `specs/openapi.yaml`, `pwa/src/lib/api/generated/**`, `api/database/schema.d/`, `api/database/compatibility.d/`, `api/src/RecipeApi/Models/Recipe.cs`, `pwa/src/components/ai/AiCapabilityProvider.tsx`.
- **Key Additions:** `aiStatus` (`unconfigured | paused | active`) + `aiPausedReason` on `BootstrapDto` and SSE `ai_status_changed`; `POST /api/settings/ai-status/check`; `heroSource` (`none | user | ai`) on `Recipe` / `RecipeDto`; `PUT /api/recipes/{id}/hero`; `POST /api/recipes/manual`; `POST /api/recipes/{id}/ai-fill`; `isVegetarian` on `UpdateRecipeDto`; nullable `hero` in `RecipeShareBundleDto`.
- **Verification Commands:** `task spec:check && task openapi:bundle && task gen:client && task db:bundle && task check:contracts`.

---

### Slices 2A–2D — Parallel Phase 1 Implementation Workers (`P0`/`P1`, Disjoint Ownership)

- **Slice 2A (`api-ai-core`):** `AiCapabilityService` (startup key check, Google quota/billing vs. spike classifier including `Google.GenAI.ApiException`, manual resume endpoint `POST /api/settings/ai-status/check`), short-circuiting all 4 AI boundaries (`IChatClient`, `RecipeHeroAgent`, `GeminiEmbeddingProvider`, `GeminiBatchClient`), `SearchIndexWorkflow` / `SearchReconciliationWorkflow` / `RecipeSearchRetrievalService` instant lexical mode, and `BootstrapService` projection. _Forbidden:_ `git`, `task prepare`, `task verify`. _Verify:_ `task test:api:unit && task test:api -- --filter AiCapability`.
- **Slice 2B (`api-recipes-zero-ai`):** `ManualRecipeCreationService` (name-only or full recipe + originals + optional real hero), `UserRecipeHeroService` (`PUT /api/recipes/{id}/hero` via `ImageService.NormalizeHero`, `heroSource = "user"` protection, non-AI original append), `ZeroAiUrlRecipeExtractor` (Schema.org JSON-LD + fallback), local PDFium card save, hero-optional `RecipeShareBundleService`, `FoodMappingQualification` deterministic vocabulary matching for human ingredients, `isVegetarian` update support, and on-demand `"Fill in missing details"` workflow preserving manual edits & real user heroes. _Verify:_ `task test:api -- --filter ZeroAi`.
- **Slice 2C (`pwa-capture-and-detail`):** Decouple `AiCapabilityProvider` from `DemoModeProvider`; keep `PhotoCaptureSection` 1-tap AI-first when `active`; add `ManualCaptureWorkspace`, `MultiBundleImportReview`, and `PausedAiCaptureNotice` on `/capture`; add `RecipeHeroEditControls` (`$0` real dish photo + AI illustration when active), `RecipeAiUpgradeActions`, universal `RecipeCardPlaceholder`, `isVegetarian` edit toggle, manual `RecipeImportIssueSheet` support, and jargon-free EN/FR locales. _Verify:_ `task test:unit -- src/components/capture src/components/recipes && task typecheck && task lint:pwa`.
- **Slice 2D (`pwa-cooking-grocery-settings`):** `CooksModeOriginalCardFallback` (View Original + Add steps when ready recipe has `0` steps and originals), `UnlistedMealIngredientsNotice` on Grocery List, `AiReadingSettingsSection` (omitted when `unconfigured`, plain status + **Check again** when `paused`, plain search + **Fill in unfinished recipes (overnight)** when `active`), interrupted capture `"Finish recipe yourself"` in `CaptureActivitySheet`, and E2E mocks/specs (`320px` EN/FR + `assertCookbookVisualA11y` AA/AAA + AI-first non-regression check). _Verify:_ `task test:unit -- src/components/planner src/components/profile src/components/home` and isolated `WFS_PWA_PORT=31xx WFS_ISOLATED_RUNNER=1 task test:e2e -- ...`.

---

### Slice 3A — Family Guide & Installation Documentation (`P1`, Parallel-Safe)

> **Why this matters:** Ensures gifted households and their server helpers understand No-AI vs. With-AI capabilities, activating AI, what happens when AI runs out and how to recover, and upgrading from No-AI to AI later.

- **Owned Files:**
  - `docs/user-guide.md` _(add clear sections covering: With-AI vs. Without-AI feature comparison; how to activate Automatic Recipe Reading; what happens when AI runs out—zero global disruption, finishing interrupted captures manually, and resuming via Settings → Automatic recipe reading → Check again; and starting without AI then adding AI later with Fill in missing details & Fill in unfinished recipes without overwriting real family photos)_
  - `docs/install/quick-start.md`, `docs/install/gemini-key.md`, `docs/install/troubleshooting.md`, `release-template/synology/README.md`, `README.md` _(remove "no model-free version exists", document optional key setup and adding a key later)_
  - `docs/install/updates.md` _(document manual Compose reconciliation for the optional `GEMINI_API_KEY` template change)_
- **Verification Commands:** `task verify -- docs/user-guide.md docs/install/quick-start.md docs/install/gemini-key.md docs/install/updates.md docs/install/troubleshooting.md release-template/synology/README.md README.md`.

---

### Slice 3B — Phase 2 Template Update & Single Repository Verification (`P0`, Sequential Finale)

- **Owned Files:** `release-template/synology/compose.yaml` (`GEMINI_API_KEY: ${GEMINI_API_KEY:-}`), `release-template/synology/setup.sh` (optional key prompt + `--non-interactive`), `release-template/synology/.env.example`, `docs/generated/feature-map.md`, `docs/generated/route-map.md`.
- **Verification Commands:** `task agent:features && task agent:map && task agent:boundaries && task prepare && task verify`.
