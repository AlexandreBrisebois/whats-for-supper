# Design

## Context and Existing Ownership

- **Disk Schema.org Model & Mapper:** `api/src/RecipeApi/Models/SchemaOrgRecipe.cs` (`124` LoC) and `api/src/RecipeApi/Services/Recipes/SchemaOrgRecipeMapper.cs` (`456` LoC, hotspot approaching `debt_guard.py` cap) currently emit non-standard `notes`, `suggestedPairing`, and `languageCode`, omit `inLanguage`, `publisher`, `isBasedOn`, `prepTime`, `cookTime`, `recipeCuisine`, `recipeCategory`, `suitableForDiet`, `HowToTool[]`, `HowToTip`, and `HowToDirection`, and copy `99.4%` (`3,612/3,635`) of full-line ingredient strings into `HowToSupply.name`.
- **Database Rebuild & Vocabulary History:** `api/src/RecipeApi/Services/Management/ManagementSeedService.cs` (`294` LoC) and `api/src/RecipeApi/Services/StructuredContent/StructuredRecipeVocabularyHistory.cs` mint random `Guid.NewGuid()` identifiers on `task seed`, causing nondeterministic GUID churn across rebuilds.
- **Step-Binding & Extraction Pipeline:** `api/src/RecipeApi/Services/CookingStepRelationships/*` (`736` LoC + `~1,600` LoC synthetic tests) binds `0/282` real recipes. `api/src/RecipeApi/Services/Agents/ExtractRecipeProcessor.cs` (`407` LoC) and `WebAcquisitionAgent.cs` (`182` LoC) slice raw HTML at `50,000` chars before `<script type="application/ld+json">` (`1eafe1c9` JSON-LD starts at `134,865`). `api/src/RecipeApi/Services/Cooking/CookingStepTextProjector.cs` (`163` LoC) lacks `dual_tier` collapse, metric–imperial `equivalence` scaling, Gate-3 `marginalia`, and step-local `pantry_dose` protection.
- **Portability & Recovery:** `api/src/RecipeApi/Services/Management/RecipeLibraryExportService.cs` (`367` LoC, hotspot), `RecipeLibraryImportService.cs`, `api/src/RecipeApi/Services/Recipes/RecipeShareBundleService.cs` (`180` LoC, `7` constructor deps), and `RecipeShareBundleSerializer.cs` (`262` LoC) flatten `.txt` `wfs-share` v1 shares and force recipient AI recomputation. `Services/Recovery/RecoverySnapshotReader.cs` and `RecoverySnapshotStager.cs` still carry `canonical_*` fallback readers tracked by `docs/design/plans/retire-legacy-canonical-compatibility-plan.md`.
- **PWA Cooking & Detail UI (`4` Live Bugs):**
  1. `pwa/src/components/recipes/detail/RecipeInstructionsSection.tsx` (`260` LoC, lines `37–53, 239–248`): gates `recipe-instruction-limitation` on `!projectedSteps` instead of `!hasScaledStepSpans`, and calls `formatCookingInstruction` instead of `sliceStepParagraphsWithSpans`.
  2. `pwa/src/components/planner/cooks-mode/CooksModeStepByStepView.tsx` (`148` LoC, lines `112–144`): renders `font-bold text-ink-muted` prose with `font-semibold text-hearth-ink underline decoration-hearth-line` spans (`~1.01:1` grayscale ratio, failing WCAG 1.4.1 and High Contrast AAA).
  3. `pwa/src/lib/cooking/stepParser.ts` (`163` LoC, lines `28–38, 129–163`): `projectedCookingSteps` omits `GENERIC_SECTION_NAMES` filtering, leaving redundant `Instructions` / `Préparation` headers.
  4. `pwa/src/components/planner/cooks-mode/CooksModeIngredientsSheet.tsx` (`82` LoC) + `useProjectionInvalidationProbe.ts` (`114` LoC, line `74`): tall padded rows with `framer-motion` stagger show only `3–4` rows on `320px` without step-grouped organization, and `useProjectionInvalidationProbe` only checks `instructionScrollRef.current?.scrollTop`, missing container/document scroll states.

---

## Decisions and Tradeoffs

### 1. Boundary 1 — Disk `SchemaOrgRecipeDocument` & Deterministic Identity (`Design-It-Twice`)

- **Shape A (Chosen):** Closed, strongly-typed C# `SchemaOrgRecipeDocument` record graph without `[JsonExtensionData]` (forbidding unknown keys like `languageCode`, `sourceName`, `suggestedPairing`, or household `notes`), paired with `RecipeDeterministicIdentity` (RFC 9562 UUIDv5 derived from `(recipeId, identifier)` using SHA-1/namespace UUID) and cohesive sibling collaborators (`SchemaOrgRecipeDocumentReader`, `SchemaOrgRecipeDocumentWriter`, `SchemaOrgStepDirectionAssembler`) extracted under `api/src/RecipeApi/Services/Recipes/` so `SchemaOrgRecipeMapper.cs` shrinks below its `456` LoC cap.

```csharp
public sealed record SchemaOrgRecipeDocument(
    [property: JsonPropertyName("@context")] string Context,
    [property: JsonPropertyName("@type")] string Type,
    string Name,
    string InLanguage,
    string? RecipeYield,
    SchemaOrgOrganization? Publisher,
    string? IsBasedOn,
    string? PrepTime,
    string? CookTime,
    string? TotalTime,
    string? RecipeCuisine,
    string? RecipeCategory,
    IReadOnlyList<string>? SuitableForDiet,
    IReadOnlyList<string> RecipeIngredient,
    IReadOnlyList<SchemaOrgHowToSupply> Supply,
    IReadOnlyList<SchemaOrgHowToTool> Tool,
    IReadOnlyList<SchemaOrgHowToSection> RecipeInstructions,
    IReadOnlyList<SchemaOrgComment>? Comment,
    SchemaOrgNutritionInformation? Nutrition);

public static class RecipeDeterministicIdentity
{
    public static Guid DeriveId(Guid recipeId, string identifier);
    public static string DeriveSeedRevision(Guid recipeId, string jsonContentSha256);
}
```

- **Shape B (Rejected):** Splitting `SchemaOrgRecipeMapper.cs` into `partial class` files while keeping `[JsonExtensionData]` dictionaries. Rejected because `partial` files preserve a single monolithic dependency surface and `[JsonExtensionData]` silently tolerates legacy or PII keys on disk.

### 2. Boundary 2 — App-Optimized Postgres Schema (`Design-It-Twice`)

- **Shape A (Chosen):** Single-row guarded `recipes` aggregate reusing existing `total_time`, `cuisine_type`, `meal_types`, and `is_vegetarian` columns, adding only missing v3 columns (`content_schema_version` `2..3`, `in_language`, `prep_time`, `cook_time`) and pre-resolved `structured_content` v3 JSONB containing deterministic UUIDv5 `(recipeId, identifier)` keys for supplies, tools, sections, steps, directions, and validated bindings—plus `structured_recipe_operations` replayed by `StructuredRecipeVocabularyHistory` without any `canonical_*` tokens.

```sql
ALTER TABLE recipes
  ADD COLUMN IF NOT EXISTS content_schema_version integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS in_language text,
  ADD COLUMN IF NOT EXISTS prep_time text,
  ADD COLUMN IF NOT EXISTS cook_time text;
```

- **Shape B (Rejected):** Five normalized child tables (`recipe_supplies`, `recipe_tools`, `recipe_sections`, `recipe_steps`, `recipe_step_bindings`) joined on every recipe read. Rejected because `recipes` is already an aggregate guarded by `guard_structured_recipe_content()`, and 5-table joins add read latency, FK cascade complexity, and snapshot churn compared to `< 1 ms` single-row reads with `0 ms` deterministic UUIDv5 `task seed` hydration.

### 3. Boundary 3 — Shared Zero-PII / Zero-AI Portable Envelope (`Design-It-Twice`)

- **Shape A (Chosen):** One cohesive `api/src/RecipeApi/Services/Portability/PortableRecipeEnvelopeBuilder.cs` and `PortableRecipeEnvelopeReader.cs` shared by both Library Export (`schemaVersion: 2`) and `.txt` `wfs-share` (`version: "2.0"`). Every envelope bundles strict Boundary 1 `recipe.json`, PII-scrubbed metadata (`addedBy: null`, `notes: null`, `rating: Unknown`, `lastCookedDate: null`, `rotationHumanOff: false`, `rotationSource: Unknown`), pre-computed AI artifacts (step bindings, food-vocabulary links, descriptions, classifications, `search.index.json` embeddings), `hero.webp`, and `original/*` (up to 5 in `.txt` `wfs-share`). Shared recipe files MUST keep the `.txt` (`text/plain`) extension and MIME type so Android native Web Share targets (SMS, Messenger) accept them; only the serialized `wfs-share` JSON payload inside the `.txt` file upgrades to `version: "2.0"`.
- **Shape B (Rejected):** Raw DB row dump or v1 flattened string export (`RecipeShareBundleSerializer` v1). Rejected because raw dumps leak family PII (`notes`, `addedBy`, `rating`) and v1 flattening forces recipients (and Demo Mode) to re-run Gemini extraction and embeddings.

### 4. OpenAPI Wire Projection (`Design-It-Twice`)

- **Shape A (Chosen):** Server-authoritative projection extensions in `specs/openapi/schemas/recipes.yaml` and `schedule.yaml`:

```yaml
InstructionProjectionStep:
  properties:
    marginalia:
      type: string
      nullable: true
IngredientProjectionLine:
  properties:
    ingredientLineId:
      type: string
      format: uuid
    stepNumbers:
      type: array
      items:
        type: integer
```

`contentSchemaVersion` spans `2..3` (`minimum: 2, maximum: 3`). Server computes Gate-3 `marginalia` (`>= 4` noun annotations or pre-parenthetical collision) and `stepNumbers` correlations deterministically from validated `HowToDirection` bindings.

- **Shape B (Rejected):** Client-assembled offsets or client-side regex matching in `pwa/`. Rejected because client heuristics cannot enforce rational conservation or disambiguate `Oignon jaune` vs. `Oignons verts`, and drift across `RecipeDetailSheet` and Cook's Mode.

### 5. 2-Pass Pipeline & HTML Pre-Extraction

- **Pass 1 (`extract-recipe.md`, `extract-web-recipe.md`, `synthesize-recipe.md`):** Extracts strict Boundary 1 JSON-LD with clean grocery `HowToSupply.name` separated from `description`, `HowToTool[]`, and verbatim `HowToStep.text`. `WebAcquisitionAgent` / `ExtractRecipeProcessor` pre-extracts `<script type="application/ld+json">` blocks and strips `<style>`, non-LD `<script>`, `<svg>`, `<noscript>`, and comments before prompt capping (fixing `1eafe1c9` truncation at `50,000` chars).
- **Pass 2 (`bind-recipe-steps.md`):** Returns compact `{"steps": [{"stepId", "performTime", "toolIds", "bindings": [...]}]}` (with completeness retry if trailing steps return `0` bindings and temperature jitter `[0.1, 0.2, 0.0, 0.3]` on JSON parse errors). `Services/Cooking/CookingStepBindingValidator` verifies UTF-16 spans, `sum(consuming shares) <= 1`, and hard safety guards (temps, durations, dimensions, `(use same for 4 ppl)`, per-crêpe/batch/each, anatomy splits).
- **`DemoModeChatClient` & Test Doubles:** `DemoModeChatClient` continues throwing on any outgoing AI call when Demo Mode is enabled; zero-AI `task seed`, library import, and `wfs-share` v2 import never invoke `IChatClient`, while automated extraction/synthesis tests inject `IChatClient` test doubles.

### 6. Mode A Modularity Placement & Hotspot Diversion Table

All new collaborators respect `boundary_guard.py` (zero `= null` optional service constructor parameters) and `debt_guard.py` (zero comment/doc-comment bloat, zero skipped tests, shrinking hotspot file sizes):

| Existing Hotspot                | Constraint               | Diversion / Extracted Collaborator                                                                                                                                                |
| :------------------------------ | :----------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SchemaOrgRecipeMapper.cs`      | `456` LoC                | Extract `SchemaOrgRecipeDocumentReader.cs`, `SchemaOrgRecipeDocumentWriter.cs`, `SchemaOrgStepDirectionAssembler.cs`, `RecipeDeterministicIdentity.cs` under `Services/Recipes/`. |
| `RecipeLibraryExportService.cs` | `367` LoC                | Extract `Services/Portability/PortableRecipeEnvelopeBuilder.cs` & `PortableRecipeEnvelopeReader.cs` (shared with `RecipeLibraryImportService` & `RecipeShareBundleService`).      |
| `RecipeShareBundleService.cs`   | `180` LoC, `7` ctor deps | Delegate bundle assembly/validation to `PortableRecipeEnvelopeBuilder` / `PortableRecipeEnvelopeReader` without adding constructor parameters.                                    |
| `ExtractRecipeProcessor.cs`     | `407` LoC                | Extract `HtmlJsonLdPreExtractor.cs` & `TwoPassRecipeExtractionCoordinator.cs` under `Services/Agents/`.                                                                           |

---

## First Observable Slice

The smallest end-to-end vertical slice (`Slice 3A` `W3.1`–`W3.3`) exercises:

1. `SchemaOrgRecipeDocument` + `RecipeDeterministicIdentity` serializing a v3 `recipe.json` with clean `HowToSupply.name`, `HowToTool[]`, and `HowToSection -> HowToStep -> HowToDirection`.
2. `ManagementSeedService` (`POST /api/management/sync/from-disk`) hydrating Postgres in `0 ms` with zero AI calls and identical UUIDv5 IDs across repeated runs.
3. `CookingStepBindingValidator` + `CookingStepTextProjector` projecting a `dual_tier` + `omitted_amount` + Gate-3 `marginalia` step cleanly at `4p` and `6p`.

---

## State, Concurrency and Recovery

- **Deterministic Rebuild:** `task seed` (`ManagementSeedService`) derives UUIDv5 `(recipeId, identifier)` keys and `DeriveSeedRevision(recipeId, jsonContentSha256)` so repeated runs are idempotent with zero `StructuredRecipeVocabularyHistory` churn.
- **UI Concurrency & Pinning:** `useProjectionInvalidationProbe.ts` inspects both `instructionScrollRef.current?.scrollTop` and active container/document scroll offsets (`window.scrollY` / scroll container) plus active step progress; any SSE invalidation arriving while scrolled pins the displayed projection behind the unified Era 3 refresh bar.
- **Recovery Dispositions:** `RecoverySnapshotReader`, `RecoverySnapshotStager`, `RecoverySnapshotService`, `RecoveryDemoBaselineCoordinator`, and `WorkflowProcessorHistoryFormatter` support v3 `structured_*` columns/tables and 2-pass processor history without `canonical_*` keys.

---

## Persistence and Side Effects

- **Disk Authority & Atomicity:** `{id}/recipe.json` stores strict `https://schema.org/Recipe` v3 JSON-LD; `{id}/recipe.info` stores household-only state (`addedBy`, `notes`, `rating`, `lastCookedDate`, `finishedDishIndex`, `isDiscoverable`, `rotation_*`). Writes are atomic (`temp` + `replace`) without `.publications` staging directories.
- **Sacred Originals:** Files under `data/app/recipes/*/original/*` (`0..N.jpg`, `source.pdf`, `content.html`) are strictly read-only and never mutated or deleted during capture, edit, export, restore, or corpus upgrade.
- **Database Trigger Guard:** `guard_structured_recipe_content()` continues guarding `recipes.structured_content` mutations; `recipes.ingredients` JSONB duplication is retained during `Slice 3A`–`4A` and dropped in `Slice 4B`.

---

## Compatibility, Rollout and Reversal

- **Pre-Flight & Sacred Originals Baseline (`Slice 4A`):** Before upgrading the `282` household recipes, run `task db:backup`, snapshot `data/app/recipes/*/recipe.{json,info}`, record SHA-256 hashes of all `data/app/recipes/*/original/*` files, and record exact baseline row counts and per-recipe FK/column checksums (`recipes.id`, `rating`, `notes`, `added_by`, `last_cooked_date`, `finished_dish_index`, `is_discoverable`, `is_synthesized`, `rotation_*`, `calendar_events`, `supper_dishes`, `recipe_votes`, `recipe_matches`).
- **282-Recipe ID-Preserving Upgrade:** Re-extract `269` `original/*`-backed recipes from read-only `original/*` and upgrade `13` `isSynthesized: true` recipes in-place from their existing `recipe.json` text via Pass 1C + Pass 2, preserving 100% of `recipe.id` UUIDs and relational history. Re-verify `100%` `original/*` SHA-256 parity and `0 ms` zero-AI `task seed` round-trip, then capture fresh v3 exact recovery snapshots and demo baselines.
- **Reconciliation With Sibling Plans (`Slice 4B`):**
  - `docs/design/plans/retired-format-removal-plan.md`: `Slice 4A`'s 282-recipe upgrade supersedes `R0` (`RecipeFormatMigrator`). `Slice 4B` deletes `Services/CookingStepRelationships/*` (`736` LoC + `~1,600` LoC tests), drops `recipes.ingredients` JSONB, removes `RetiredRecipeBackupFields` and v1 share flattening, and absorbs `R1` (`recipe-format-migration.yaml`, `MigrateRecipeFormatProcessor.cs`, `RecipeFormatMigrator.cs`, `07-workflow.rest` C4, `docs/operations/recipe-format-migration.md`) if not already completed, while preserving `D2` (`409 upgradeRequired` + mock parity `R3`) and `finished_dish_index`.
  - `docs/design/plans/retire-legacy-canonical-compatibility-plan.md`: `Slice 3A`–`3B` introduce zero `canonical_*` tokens; `Slice 4A`'s fresh v3 recovery snapshot and demo baseline satisfy the `W1.1`/`W1.2` pre-flight gate so `Slice 4B` can fold/confirm retirement of `100-recipe-content.sql` rename blocks and `"canonical_*"` snapshot fallbacks.

---

## Operational Diagnosis

- **Pass-1 / Pass-2 Telemetry:** Workflow history logs Pass-1 and Pass-2 token counts, latency, completeness retries, and rejected binding reasons (`unsafe_temperature`, `unsafe_dimension`, `unsafe_fixed_clause`, `share_conservation_exceeded`, `utf16_span_mismatch`) without logging private household `notes` or credentials.
- **Migration Verification:** `Slice 4A` emits a structured parity diff confirming `282/282` Boundary 1 JSON-LD validity, `0` `original/*` SHA-256 diffs, and `100%` FK/column parity.

---

## User Experience

Matching `docs/design/visual-language/designs/cooks-mode-suite.svg` and `cooks-mode-journeys.svg`:

- **Step-Cue Contrast & Typography (`Bug 2`):** Step prose renders in `text-ink-body` (`font-normal`/`font-medium`); `scaled` spans render in `font-bold text-hearth-ink underline decoration-current decoration-2 underline-offset-4`; `unscaled` spans render in `font-bold text-ink-body`—passing Standard `aa` and High Contrast `aaa` (`WCAG 1.4.1`).
- **Gate-3 Adaptive Thresholded Step Cues:** Numeric collapses (`dual_tier`, `equivalence`, `pantry_dose`) always render inline; noun annotations (`omitted_amount`, `fraction`, `remainder`) render inline for `1–3` annotations and promote to a single calm `↳ ...` `marginalia` subline when `>= 4` annotations or before an author parenthetical.
- **Honesty Notice & `RecipeDetailSheet` Parity (`Bug 1`):** `RecipeInstructionsSection.tsx` gates `recipe-instruction-limitation` on `!hasScaledStepSpans` (whenever `factor !== 1` and ingredients scaled) and renders `sliceStepParagraphsWithSpans` in dated and `2/4/6` previews. `⇄ Original` switches to `originalText` in `0 ms`, and `Edit` always mutates untouched `originalText`.
- **Generic Section Filtering (`Bug 3`):** `projectedCookingSteps` in `stepParser.ts` applies `GENERIC_SECTION_NAMES` identically to `parseRecipeSteps`.
- **Ingredients Sheet Density & Scroll Pin (`Bug 4`):** `CooksModeIngredientsSheet.tsx` and `CooksModeIngredientsPrep.tsx` show `7–8` rows on `320px` (`>= 48px` hit targets, `>= 12px` type, zero stagger lag) as a calm flat hairline list (no red row fills, no boxed row cards or per-row pill buttons) grouped under plain step name headers (`1. Sear chicken`, `2. Roast with garlic`) with ingredients sorted alphabetically inside each group (multi-step items placed under their first consuming step; unbound items in a trailing `Other` group), checking off items without `line-through` strikethrough or dimmed text, plus mid-scroll projection pinning in `useProjectionInvalidationProbe.ts`.
