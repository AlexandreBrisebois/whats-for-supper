# Proposal

## Why

An empirical audit of the 282-recipe corpus (`143` FR, `139` EN; `1,574` steps across `269` `original/*`-backed captures and `13` `isSynthesized` text-only recipes) established that `0/282` recipes produce scaled step cues under the regex `CookingStepClauseParser` and `99.4%` (`3,612/3,635`) of `HowToSupply.name` entries copy raw full-line ingredient descriptions. Meanwhile, `task seed` (`ManagementSeedService`) regenerates random `Guid.NewGuid()` identifiers on rebuild, `.txt` `wfs-share` v1 sharing flattens structured content and triggers recipient AI work, `ExtractRecipeProcessor` / `WebAcquisitionAgent` slice raw HTML at `50,000` characters before JSON-LD blocks (truncating `1eafe1c9` whose JSON-LD starts at char `134,865`), and four live UI/accessibility defects impair kitchen reading: `RecipeInstructionsSection.tsx` hides the honesty notice when `projectedSteps` lacks scaled spans and bypasses `sliceStepParagraphsWithSpans`, `CooksModeStepByStepView.tsx` renders `~1.01:1` grayscale contrast (`text-ink-muted` prose vs. `text-hearth-ink` spans), `stepParser.ts` leaves generic section headers (`Instructions`, `Préparation`) unfiltered in `projectedCookingSteps`, and `CooksModeIngredientsSheet.tsx` shows only `3–4` staggered rows on `320px` phones while `useProjectionInvalidationProbe.ts` misses container/document scroll states for mid-scroll pinning.

## Outcome and Scope

This change delivers end-to-end **Schema.org Recipe v3, Zero-Trust Step Cues & Zero-AI Portability**, grounded in the verified `Slice 1A` cold-run Gates 1–4 (`24/24` strict `https://schema.org/Recipe` JSON-LD valid, `0` unsafe scalings across `{4p, 6p}` and `{2x, 3x}`, `97.50%` (`351/360`) consuming-addition recall, `100%` (`302/302`) clean grocery `HowToSupply.name` separation, and Gate-3 **Adaptive Thresholded Step Cues**).

**In scope:**

- **Three Clean Schema Boundaries:**
  1. **Disk (`data/app/recipes/<id>/recipe.json`):** Strict `https://schema.org/Recipe` JSON-LD only, with deterministic UUIDv5 IDs derived from `(recipeId, identifier)` and household state isolated to `recipe.info`.
  2. **Postgres:** App-optimized `< 1 ms` runtime reads with pre-validated rational quantities, food-vocabulary links, and pre-resolved step bindings/projections, 100% rebuildable from disk in `0 ms` with zero AI calls during `task seed`.
  3. **Portability (Library Export `schemaVersion: 2` & `.txt` `wfs-share` `version: "2.0"`):** Self-contained, Zero-PII (`addedBy`, private `notes`, `rating`, `lastCookedDate`, `rotation_*` scrubbed), Zero-AI restore/import encapsulating compliant `recipe.json`, pre-computed AI artifacts, `hero.webp`, and `original/*`—preserving the `.txt` (`text/plain`) extension for Android SMS/Messenger native share targets.
- **Sacred `original/*` Protection & 282-Recipe Upgrade:** SHA-256 read-only protection of all `data/app/recipes/*/original/*` files and an ID-preserving in-place upgrade of all `282` recipes (`269` `original/*` + `13` `isSynthesized`) preserving 100% of `recipe.id` UUIDs and relational household history.
- **PWA Step Cues & All 4 Live UI/A11y Fixes:** Projected cues across Cook's Mode (`< md` Step-by-step, `md+` Spread) and `RecipeDetailSheet` with `0 ms` `⇄ Original` toggle, untouched `originalText` editing, `320px` `7–8` row flat step-grouped alphabetical `CooksModeIngredientsSheet` (using plain step names as group headers, no red fills, no per-row pill buttons, and checked off without striking through text), AA/AAA contrast, and mid-scroll pin guard.
- **Dead-Code Purge & Sibling Plan Reconciliation:** Remove `~2,300+` LoC (`Services/CookingStepRelationships/*`, synthetic regex tests, redundant `recipes.ingredients` JSONB, `RecipeFormatMigrator`, retired backup shims, and v1 share flattening), reconciled cleanly with `docs/design/plans/retired-format-removal-plan.md` and `docs/design/plans/retire-legacy-canonical-compatibility-plan.md`.

**Consequential exclusions (`Hold / Defer`):**

- `F1`: Interactive step countdown timer UI (though `HowToDirection.performTime` is extracted and persisted).
- `F2`: Ingredient-constrained portion scaling UI ("I only have 300 g of chicken").
- `F3`: Multi-dish parallel prep and oven pacing UI.
- `F4`: Direct third-party Schema.org JSON-LD file drop-in UI beyond URL capture and `.txt` `wfs-share` v2.

## What Changes

- **BREAKING** **Disk `recipe.json` Strict `https://schema.org/Recipe` v3 Purity:** Replace `languageCode` with `inLanguage`, `sourceName` with `publisher` (`Organization`) + `isBasedOn`, card swap `notes` with `HowToTip`/`comment` (personal notes strictly in `recipe.info`), remove `suggestedPairing`, separate clean `HowToSupply.name` from `HowToSupply.description` with stable `identifier`s, add `prepTime`/`cookTime`/`totalTime`/`recipeCuisine`/`recipeCategory`/`suitableForDiet`/`tool: HowToTool[]`, and structure `recipeInstructions` as `HowToSection[] -> HowToStep (verbatim text) -> HowToDirection (supply[], tool[], performTime)` with `additionalProperty` (`PropertyValue[]`) strictly on `QuantitativeValue`.
- **BREAKING** **Zero-PII / Zero-AI Portability (`schemaVersion: 2` / `.txt` `wfs-share` `version: "2.0"`):** Retire v1 lossy flattening; bundle compliant `recipe.json`, scrubbed metadata (`includeNotes` stays `false` by default; `wfs-share` `version: "2.0"` scrubs `addedBy`, `notes`, `rating`, `lastCookedDate`, and `rotation_*`), pre-computed step bindings/projections, food-vocabulary links, descriptions, classifications, `search.index.json` embeddings, `hero.webp`, and `original/*` so import/restore requires zero AI calls, while keeping the `.txt` (`text/plain`) extension for Android native share targets (SMS/Messenger).
- **OpenAPI & Wire Projections:** Extend `contentSchemaVersion` (`2..3`), add `InstructionProjection.steps[].marginalia` (for Gate-3 adaptive thresholded step cues), and add `IngredientProjectionLine.{ingredientLineId, stepNumbers}` for step-grouped alphabetical ingredient presentation.
- **2-Pass AI Pipeline & HTML Pre-Extraction:** Adopt `Slice 1A` winning Pass-1 (`extract-recipe.md`, `extract-web-recipe.md`, `synthesize-recipe.md`) and Pass-2 (`bind-recipe-steps.md`) prompts, `<script type="application/ld+json">` pre-extraction before HTML capping (`1eafe1c9`), and zero-trust `Services/Cooking/` UTF-16 span validation and rational conservation (keeping `DemoModeChatClient` blocking outgoing calls in Demo Mode).
- **Deterministic Postgres Rebuild & `0 ms` `task seed`:** Evolve `api/database/schema.d/` and `compatibility.d/` with promoted v3 columns and deterministic UUIDv5 `(recipeId, identifier)` keys so `task seed` rebuilds Postgres in `0 ms` with zero AI calls and zero GUID churn.
- **Cook's Mode & `RecipeDetailSheet` UX + 4 UI/A11y Fixes:** Unify projected step cues, `⇄ Original` toggle, and `Edit` original prose; fix honesty notice gating (`!hasScaledStepSpans`), `1.01:1` grayscale AA/AAA contrast, generic section header filtering, `320px` `7–8` row flat step-grouped alphabetical ingredient list (plain step name headers, no red fills or per-row pill buttons, check off without `line-through`), and mid-scroll projection pinning.
- **282-Recipe Upgrade & Dead-Code Purge:** Upgrade all `282` recipes in-place (`269` `original/*` + `13` `isSynthesized`) with SHA-256 `original/*` protection, then delete `CookingStepRelationships/*`, `recipes.ingredients` JSONB, `RecipeFormatMigrator`, and retired shims.

## Capabilities

### New Capabilities

_(None — all requirements belong to existing capabilities.)_

### Modified Capabilities

- `cooking`: Read supported section instructions in source order, return to ingredients and resume single-page reading, preserve cooking work when serving context changes remotely (with mid-scroll pinning), and distinguish scaled and unscaled bound step spans honestly (including Gate-3 adaptive marginalia and `RecipeDetailSheet` parity).
- `supper-servings`: Scale each usable ingredient from its saved basis, and project quote-anchored step bindings with zero-trust safety guards (`dual_tier`, `equivalence`, `pantry_dose`, `fraction`/`remainder`, `omitted_amount`, `fixed`, `mention`, and non-scaling clause protection).
- `recipe-library`: Persist strict `https://schema.org/Recipe` v3 JSON-LD on disk, project deterministic UUIDv5 `(recipeId, identifier)` identities in zero-AI disk sync, and protect sacred `original/*` assets and household history across corpus upgrades.
- `recipe-capture`: Pre-extract `<script type="application/ld+json">` before HTML capping in web acquisition, and run 2-pass extraction/synthesis (`extract-recipe`, `extract-web-recipe`, `synthesize-recipe`, `bind-recipe-steps`) with clean grocery `HowToSupply.name` separation.
- `recipe-editing`: Synchronize edited recipe portions and content to strict `https://schema.org/Recipe` v3 JSON-LD on disk while preserving clean `originalText` editing and personal `recipe.info` isolation.
- `grocery-shopping`: Prefer clean structured `HowToSupply.name` over raw ingredient text when aggregating grocery items.
- `recipe-library-export`: Export self-contained `schemaVersion: 2` Zero-AI library archives (with default Zero-PII scrubbing) and hydrate them with zero AI calls and zero ghost members.
- `recipe-sharing`: Generate privacy-scrubbed `.txt` `wfs-share` `version: "2.0"` bundles with full v3 AI artifacts and accept/persist them into the library with zero AI calls, preserving `.txt` (`text/plain`) for Android native share targets.
- `data-backup-and-recovery`: Refresh metadata while retaining v3 recipe content, reconstruct recipes via deterministic zero-AI `task seed` and v3 snapshot dispositions, maintain online independent exact recovery, and remove retired legacy content reading.
- `demo-household`: Capture the core demo data set using v3 fixtures and refuse unavailable AI actions before accepting private content without external model calls.

## Impact

- **Design Boards:** `docs/design/visual-language/designs/cooks-mode-suite.svg` and `docs/design/visual-language/designs/cooks-mode-journeys.svg` (updated in `Slice 2A`).
- **Contracts & Generated Clients:** `specs/openapi/schemas/*.yaml`, `specs/openapi/paths/*.yaml`, `pwa/src/lib/api/generated/*` (`task gen:client`), and `pwa/e2e/mock-api/`.
- **Database:** `api/database/schema.d/`, `api/database/compatibility.d/`, `api/database/schema.sql`, `api/database/compatibility.sql`, `api/src/RecipeApi/Data/RecipeDbContext.cs`, `api/src/RecipeApi/Data/Configurations/RecipeConfigurations.cs`.
- **Backend C# Services & Prompts:** `api/src/RecipeApi/Models/SchemaOrgRecipe.cs`, `api/src/RecipeApi/Services/Recipes/`, `api/src/RecipeApi/Services/Cooking/`, `api/src/RecipeApi/Services/Portability/`, `api/src/RecipeApi/Services/Management/`, `api/src/RecipeApi/Services/Recovery/`, `api/src/RecipeApi/Services/Agents/`, `api/src/RecipeApi/Services/Ai/`, `api/src/RecipeApi/Prompts/`, and removal of `api/src/RecipeApi/Services/CookingStepRelationships/`.
- **PWA & Locales:** `pwa/src/components/planner/cooks-mode/`, `pwa/src/components/recipes/detail/RecipeInstructionsSection.tsx`, `pwa/src/lib/cooking/stepParser.ts`, `pwa/src/locales/{en,fr}/planner.json`, `pwa/src/locales/{en,fr}/recipes.json`, and Playwright/Vitest suites.
- **Household Corpus:** `data/app/recipes/*` (`282` in-place upgrades with read-only `original/*` SHA-256 verification and `task db:backup` pre-flight).
