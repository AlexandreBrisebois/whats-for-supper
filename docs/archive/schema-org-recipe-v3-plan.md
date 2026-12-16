# Schema.org Recipe v3, Zero-Trust Step Cues & Zero-AI Portability Plan

> **Grounded in:** [North Star](../design/creative-direction-north-star.md), [Visual Language Reference](../design/visual-language-reference.md), [Everyday Household lens](../../.agents/prompts/busy-review.md), and [Review Panelists](../../.agents/prompts/review-panelists.md).
> **Companion Operator Handoff:** `/Users/alex/.gemini/antigravity/brain/d42e7a21-3de3-4a75-b230-7f2b29dc220b/schema-org-transformation-handoff.md` (read via `read_file`, never shell `cat`/`ls`).

This Dual-Audience Work Plan turns the empirical 282-recipe audit (`143` FR, `139` EN; `1,574` steps across `269` `original/` photo/PDF/web captures and `13` `isSynthesized` text recipes) into an end-to-end execution roadmap from read-only empirical prompt validation (**Wave 1**) through SVG-first OpenSpec design (**Wave 2**), contract-first TDD across Backend, Portability, and PWA/Accessibility (**Wave 3**), and ID-preserving 282-recipe migration + ruthless dead-code removal (**Wave 4**).

---

## Executive Decision Guide (How to Read & Action This Plan)

- **`P0 Must-Have`:** Fixes blocked tasks, dishonest state, unsafe cooking math, accessibility contrast failures, or data/history loss during real household supper moments.
- **`P1 Should-Have`:** Removes everyday 5:15 PM cooking friction, zero-AI restore/share barriers, and `320px` scanning bottlenecks.
- **`P2 Nice-to-Have`:** Internal modularity, dead-code removal, and legacy-shim retirement once all 282 household recipes are upgraded.
- **`Hold / Defer`:** Unlocked downstream capabilities intentionally kept out of v3 scope so the core schema, migration, and step cues land cleanly.

### Non-Negotiable Architecture Invariants (Encoded Across Every Wave)

```mermaid
flowchart LR
  W1["Wave 1 (Slice 1A): /goal 24-Recipe Read-Only Loop"] --> W2["Wave 2 (Slice 2A): SVG Boards + OpenSpec v3"]
  W2 --> W3A["Wave 3 (Slice 3A): Disk Schema.org + App DB + 2-Pass Pipeline"]
  W3A --> W3B["Wave 3 (Slice 3B): Zero-PII / Zero-AI Export & Share v2"]
  W3B --> W3C["Wave 3 (Slice 3C): Cook's Mode & Detail UI + 4 A11y/UI Fixes"]
  W3C --> W4A["Wave 4 (Slice 4A): Backup + 282-Recipe ID-Intact Re-Import"]
  W4A --> W4B["Wave 4 (Slice 4B): Dead-Code Purge, task verify & Archive"]
```

1. **Three Clean Schema Boundaries:**
   - **Boundary 1 — Disk `data/app/recipes/<id>/recipe.json` (Strict `https://schema.org/Recipe` JSON-LD Only):** Replace `languageCode` -> `inLanguage`; move card swap `notes` -> `HowToTip` / `comment` (personal household notes stay strictly in `recipe.info`); map `sourceName` -> `publisher` (`Organization`) + `isBasedOn`; remove `suggestedPairing`; separate clean grocery `HowToSupply.name` from prep/blend `HowToSupply.description` with stable `identifier`s; add `prepTime`, `cookTime`, `totalTime`, `recipeCuisine`, `recipeCategory`, `suitableForDiet`, and `tool: HowToTool[]`; and encode instructions as `HowToSection[] -> HowToStep (verbatim text) -> HowToDirection (supply[], tool[], performTime)` with `additionalProperty` (`PropertyValue[]`) placed **strictly on `QuantitativeValue`** (never on `HowToSupply` or `HowToStep`, and `supply` never directly on `HowToStep`).
   - **Boundary 2 — Postgres Schema (App-Optimized `< 1 ms` Runtime Reads, 100% Rebuildable From Disk):** Store pre-validated rational quantities, food-vocabulary links, and pre-resolved step bindings/projections using **deterministic UUIDv5 IDs** derived from `(recipeId, identifier)` so `task seed` (`POST /api/management/sync/from-disk`) rebuilds Postgres in `0 ms` with **zero AI calls** and zero random GUID churn.
   - **Boundary 3 — Library Export & Recipe Share Envelope (Self-Contained, Zero-PII, Zero-AI Restore):** Encapsulate compliant `recipe.json`, PII-scrubbed metadata (`addedBy`, private household `notes`, `rating`, `lastCookedDate`, and `rotation_*` scrubbed), and 100% of computed AI artifacts (step bindings/projections, descriptions, classifications, `search.index.json` embeddings, `hero.webp`, and read-only `original/*`) so importing a library archive or opening a shared `.txt` (`text/plain`) `wfs-share` v2 bundle requires **zero AI calls**, while keeping `.txt` (`text/plain`) for Android SMS/Messenger native share targets.
2. **Sacred Originals & Preserved Family History:** Every file under `data/app/recipes/*/original/*` (`0..N.jpg`, `source.pdf`, `content.html`) is strictly read-only and never modified or deleted (enforced via SHA-256 baseline checksums). Re-importing all `282` recipes preserves every `recipe.id` (`Guid`) and 100% of relational household history (`calendar_events`, `supper_dishes`, `recipe_votes`, `recipe_matches`, `rating`, `notes`, `added_by`, `last_cooked_date`, `finished_dish_index`, `is_discoverable`, and `rotation_*`), with a dedicated text-upgrade path for the `13` `isSynthesized: true` text-only recipes.

### Reconciliation With Sibling Active Plans

| Sibling Plan                                                                                    | Overlap Surface                                                                                                                                                                                                                        | Reconciliation Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| :---------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Retired Format Removal Plan](../design/plans/retired-format-removal-plan.md)                                   | `RecipeFormatMigrator.cs`, `MigrateRecipeFormatProcessor.cs`, `recipe-format-migration.yaml`, `PATCH /api/recipes/{id}` `409 upgradeRequired` (`D2`/`R3`), `BackfillFinishedDishIndicesAsync` (`D3`/`R2`), and held backup/share shims | **Zero collision:** `Slice 4A`'s 282-recipe v3 upgrade supersedes v1->v2 `RecipeFormatMigrator` (`R0`). Note that `retired-format-removal-plan.md` `R1` kept `CookingStepRelationshipProducer` alive only for v2; `Slice 4B` deletes `Services/CookingStepRelationships/*` outright and absorbs `R1` if `R1` has not already run (or skips already-removed `R1` files if it has). Keep `D2` (`409 upgradeRequired` refusal + mock parity `R3`) and protect `finished_dish_index` across `Slice 3A` / `Slice 4A`. |
| [Retire Legacy `canonical_*` Compatibility Plan](retire-legacy-canonical-compatibility-plan.md) | `api/database/compatibility.d/100-recipe-content.sql` (`W1.1`) and `"canonical_*"` snapshot fallback readers in `RecoverySnapshotReader.cs` / `RecoverySnapshotStager.cs` (`W1.2`)                                                     | **Zero collision:** `Slice 3A` and `Slice 3B` use only `structured_*` / v3 table and column names without re-introducing `canonical_*` tokens. `Slice 4A` captures fresh post-v3 exact recovery snapshots and demo baselines—satisfying the exact pre-flight gate for `W1.1` and `W1.2` so `Slice 4B` can fold or confirm both retirements cleanly.                                                                                                                                                              |

### How to Kick Off Any Slice

- **Run one slice per fresh conversation** by pasting that slice's self-contained `### Kickoff Prompt` below.
- **Wave 1 (`Slice 1A`):** Start with `/goal` for autonomous multi-iteration read-only experimentation in `scratch/`, persisting the winning prompts and JSON-LD template to `docs/design/plans/schema-org-recipe-v3-experiment-results.md`.
- **Wave 2 (`Slice 2A`):** Start with `/plan` to update paired `cooks-mode-*.svg` boards (`task design:check -- --strict-caps` + `task design:render`) before promoting into `openspec/changes/schema-org-recipe-v3/` via `openspec-propose`. Stop for human review before writing C#/TS code.
- **Wave 3 (`Slices 3A–3C`):** Execute approved tasks in `openspec/changes/schema-org-recipe-v3/tasks.md` via contract-first Red -> Green -> Refactor TDD (`specs/openapi/` -> `task gen:client` -> tests/mocks -> implementation -> `task prepare` -> `task verify`).
- **Wave 4 (`Slices 4A–4B`):** Start with `/goal` for pre-flight backup + checksum manifest, in-place 282-recipe upgrade, ruthless dead-code purge, full `task verify` + `task check:push`, OpenSpec archive, and moving this completed plan to `docs/archive/`.

---

## Open Decisions (Options + Panel & North Star Recommendations)

### Decision 1 · `D1` Step-Cue Extraction & Scaling Mechanism

- **The Decision:** How should WFS bind and scale ingredient quantities inside natural EN/FR cooking prose when `0 / 282` real recipes match today's regex `CookingStepClauseParser`?
- **Propositions:**
  - **Option A — Zero-trust 2-pass quote-anchored LLM bindings + deterministic C# validator/projector:** Pass 1 extracts strict Schema.org `HowToSupply[]` (`name` vs. `description` + stable `identifier`) and verbatim `HowToStep.text`; Pass 2 produces quote-anchored `HowToDirection.supply[]` bindings (`QuantitativeValue` + `additionalProperty`); `Services/Cooking/` verifies exact UTF-16 span resolution and rational conservation before projecting inline cues, falling back to untouched prose + honesty notice whenever uncertain.
  - **Option B — Deterministic C# lexical / head-noun matching:** Normalize `HowToSupply.name` strings and match nouns inside `HowToStep.text` without AI step bindings.
  - **Option C — Untouched prose + floating ingredient pill chips under each step:** Leave step text unedited and render scaled ingredient pills beneath matched steps.
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** Empirical corpus testing disproves Options B and C: lexical matching misses `48.6%` of rows (`"Mozzarella râpée"` -> `"le fromage"`, `"Épices..."` -> `"mélange d'épices"`), hits head-noun collisions in `33.7%` (`95 / 282`) of recipes (`Oignons verts` vs. `Oignon jaune`), and risks whole-total pan-dump errors on `87.4%` of matched steps (`42.2%` split additions + `68.1%` Step-1 prep + `89.4%` final plating); floating chips (`Option C`) leave contradictory prose numbers inside `30.6%` (`481`) of steps (`213` meal-kit `1 tbsp (2 tbsp)` clauses). Option A satisfies _Carry the work, preserve choice_ (Mom & Son read one truthful number at 5:30 PM, while Developer & Grandparents keep zero-trust fallback and `⇄ Original` in `0 ms`).

### Decision 2 · `D2` Dense `6+`-Ingredient Step Readability on `320px` / `200%` Zoom

- **The Decision:** How should omitted-amount noun doses (`"le vinaigre"`, `"1/4 du lait"`, `"le mélange d'épices"`) render when a single step binds `6+` ingredients on a `320px` French phone at `200%` text scaling?
- **Propositions:**
  - **Option A — Empirical Gate-3 bake-off in `Slice 1A` (Inline Parentheticals vs. 1-Line Marginalia Subline):** Default to inline parenthetical dose annotations (`"le vinaigre (60 ml)"`, `"1/4 du lait (100 ml)"`) and test them head-to-head against a calm 1-line marginalia subline on the 5 densest `6+`-item corpus steps in `Slice 1A` Gate 3 before locking [cooks-mode-suite.svg](../design/visual-language/designs/cooks-mode-suite.svg) in `Slice 2A`.
  - **Option B — Unconditional inline parentheticals without dense-step reflow testing:** Hardcode inline parentheticals everywhere prior to empirical testing.
  - **Option C — Multi-row ingredient mini-table under every step:** Always move step quantities into a sub-table beneath every step card.
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** _UX Researcher_ and _Tester_ require observed `320px` EN/FR evidence on dense spice-rub and sauce steps before freezing SVG contracts, while _Busy Review_ prunes Option C because repeating mini-tables under simple 1–3 item steps doubles scroll height and forces extra reading at the stove.

### Decision 3 · `D3` Disk `recipe.json` Purity vs. `< 1 ms` Postgres Reads & `0 ms` `task seed`

- **The Decision:** How do we keep `data/app/recipes/<id>/recipe.json` 100% standards-compliant `https://schema.org/Recipe` JSON-LD while achieving `< 1 ms` runtime reads and `0 ms` zero-AI `task seed` rebuilds?
- **Propositions:**
  - **Option A — Strict Schema.org JSON-LD on disk + deterministic UUIDv5 `(recipeId, identifier)` projection into app-optimized Postgres tables/columns:** Persist all bindings in valid Schema.org types (`HowToSupply`, `HowToTool`, `HowToSection -> HowToStep -> HowToDirection`, `QuantitativeValue.additionalProperty`), keep household-only state in `recipe.info`, and project deterministically into Postgres via UUIDv5 `(recipeId, identifier)` with zero AI calls during `task seed`.
  - **Option B — Custom `wfs:*` / proprietary JSON fields inside `recipe.json`:** Embed internal C# DTO shapes, GUIDs, `languageCode`, and `suggestedPairing` directly in `recipe.json`.
  - **Option C — Minimal string-only Schema.org on disk + re-run Gemini during `task seed`:** Omit `HowToDirection` bindings on disk and invoke AI on restore/seed.
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** _Brand-New User_ and _Developer_ reject Option C (`task seed` and Demo Mode must work offline in `0 ms` with zero API cost and zero nondeterministic GUID drift across `StructuredRecipeVocabularyHistory`). Option A honors external Schema.org interoperability while eliminating `recipes.ingredients` JSONB duplication.

### Decision 4 · `D4` Library Export & `.txt` `wfs-share` v2 Envelope (Zero-PII, Zero-AI)

- **The Decision:** What belongs inside exported library archives and shared `.txt` (`text/plain`) `wfs-share` bundles so sharing works across Android SMS/Messenger native share targets, stays safe for family privacy, and is instant for recipients?
- **Propositions:**
  - **Option A — Self-contained Zero-PII, Zero-AI v2 envelope (keeping `.txt` / `text/plain`):** Bundle compliant `recipe.json`, PII-scrubbed recipe metadata (`addedBy`, private household `notes`, `rating`, `lastCookedDate`, and `rotation_*` stripped), pre-computed AI artifacts (step bindings/projections, food-vocabulary links, descriptions, classifications, `search.index.json` embeddings), `hero.webp`, and `original/*` inside the existing `.txt` (`text/plain`) file contract; retire v1 lossy outbound flattening.
  - **Option B — Strip AI artifacts and re-run Gemini on the recipient's server:** Share only raw text and photos, triggering extraction/classification/embedding workflows upon import.
  - **Option C — Raw `recipe.info` + DB row dump:** Include full `recipe.info` and database columns verbatim.
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** _Daughter_ (privacy boundaries) blocks Option C because sharing a recipe with a friend or relative must never leak family member names, ratings, or private notes. _Brand-New User_ and _Mom_ block Option B because importing a shared `.txt` `wfs-share` file must succeed immediately—even in Demo Mode or without paid AI quota—while `.txt` (`text/plain`) preserves Android SMS/Messenger native share compatibility.

### Decision 5 · `D5` Cook's Mode Ingredients Sheet Density, Active-Step Cues & Scroll Stability

- **The Decision:** How should `CooksModeIngredientsSheet` organize ingredients for cooking on a `320px` phone without visual clutter or mis-taps?
- **Propositions:**
  - **Option A — Calm `320px` 7–8 row flat list (no stagger) grouped under plain step name headers, sorted alphabetically per group + mid-scroll pin guard:** Use a flat hairline checklist (`>= 48px` tap rows, zero red fills or boxed row buttons, zero `framer-motion` stagger lag) grouped under plain step name headers (`1. Sear chicken`, `2. Roast with garlic`) with ingredients sorted alphabetically in each group, checking items off as you cook without striking through (`line-through`) text, and pin live projection invalidations while scrolled.
  - **Option B — Auto-sort active-step ingredients to the top of the sheet on step change:** Dynamically reorder the checklist as the cook advances steps.
  - **Option C — Keep current 3–4 row tall layout without step badges:** Change nothing in the ingredients peek sheet.
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** _Busy Review_ ("No layout shifts under a finger") and _Grandparents_ reject Option B because reordering a checklist breaks spatial memory while checking off gathered bowls. Option A makes prep and mid-cook verification effortless with one wet thumb.

### Decision 6 · `D6` Upgrade Strategy for the 282-Recipe Household Corpus & 13 `isSynthesized` Recipes

- **The Decision:** How do we transition the live 282-recipe household corpus to Schema.org v3 without breaking meal-plan history or losing synthesized text-only recipes?
- **Propositions:**
  - **Option A — Pre-flight backup + `original/*` SHA-256 baseline + ID-preserving in-place upgrade of all 282 recipes:** Re-extract `269` recipes from read-only `original/*` assets (`0..N.jpg`, `source.pdf`, `content.html`) and upgrade the `13` `isSynthesized: true` recipes in-place from their existing `recipe.json` text via the v3 synthesis/step-binding processor, preserving 100% of `recipe.id` UUIDs and relational FKs before deleting v2 legacy parsers in `Slice 4B`.
  - **Option B — Re-import as new recipe UUIDs and archive old rows:** Mint fresh UUIDs and leave historical `calendar_events` / `supper_dishes` pointing at soft-deleted v2 rows.
  - **Option C — Lazy dual-format support indefinitely:** Upgrade recipes only when edited, keeping v2 shims and `CookingStepRelationships` alive forever.
- **Strong Recommendation — Option A:**
  - **Panel & North Star validation:** _Mom_ and _Make it feel like their home_ forbid Option B severing votes, matches, cooldowns, notes, and calendar history; _Developer_ forbids Option C leaving `0 / 282` working step cues on the family's existing library and carrying `~2,300+` LoC of dead regex machinery.

---

## Prioritized Roadmap Summary

- [x] **Slice 1A · P0 Autonomous 24-Recipe Extraction & Step-Binding Experiment Loop (`W1.1`)** — Read-only `/goal` multi-iteration loop (`Iter 1–8` + `cold_final` uncached pass + `2` `isSynthesized` checks) in `scratch/` against the 24-recipe stratified golden slice: **Gate 1 = `0` unsafe scalings**, **Gate 2 = `97.50%` recall (`351/360`) & `100%` clean `HowToSupply.name` (`302/302`)**, **Gate 3 = `41` dense `6+`-item steps evaluated (Adaptive Thresholded Step Cues selected)**, **Gate 4 = `24/24` strict Schema.org JSON-LD valid**; winning prompts, deterministic rules, and JSON-LD template committed to [schema-org-recipe-v3-experiment-results.md](schema-org-recipe-v3-experiment-results.md).
- [x] **Slice 2A · P0 SVG Design Boards & OpenSpec v3 Promotion (`W2.1`, `W2.2`)** — Updated `cooks-mode-suite.svg` & `cooks-mode-journeys.svg` (`task design:check -- --strict-caps`: `0` errors, `0` warnings, `0` ratcheted legacy errors; PNG slices rendered and visually inspected via `read_file`), and authored `openspec/changes/schema-org-recipe-v3/` (`proposal.md`, 10 capability delta `specs/`, `Design-It-Twice` `design.md`, and Slices 3A–4B `tasks.md`; `task spec:check -- schema-org-recipe-v3 --type change` valid).
- [x] **Slice 3A · P0 Strict Schema.org Disk Mapper, App-Optimized Postgres Schema, `0 ms` `task seed` & 2-Pass Pipeline (`W3.1`, `W3.2`, `W3.3`)** — Boundary 1 `SchemaOrgRecipe` mapper, Boundary 2 Postgres schema (`psqldef`) with deterministic UUIDv5 `(recipeId, identifier)` & zero-AI `task seed`, 2-pass Gemini/DemoMode extraction, and zero-trust `Services/Cooking/` validator/projector. _(Verified: task db:bundle + task migrate applied v3 columns/constraints; 189/189 Slice 3A unit tests, 2,543/2,543 API tests, and 442/442 PostgreSQL tests passed with 0 skipped; deterministic RFC 9562 UUIDv5 task seed proven in 0 ms with zero Gemini calls and zero StructuredRecipeVocabularyHistory churn; >50k HTML JSON-LD pre-extraction, 2-pass retry/jitter, and Gate 1–3 zero-trust Services/Cooking/ safety guards verified; task agent:boundaries clean with 0 violations.)_
- [x] **Slice 3B · P1 Zero-PII / Zero-AI Library Export, `.txt` `wfs-share` v2 & Recovery Dispositions (`W3.4`, `W3.5`)** — Boundary 3 self-contained portable envelope across OpenAPI, `RecipeLibraryExportService`, `RecipeLibraryImportService`, `RecipeShareBundleService`, and `RecoverySnapshot*` / `RecoveryDemoBaselineCoordinator`.
- [x] **Slice 3C · P0 Cook's Mode & `RecipeDetailSheet` Step Cues + All 4 Live UI/A11y Bug Fixes (`W3.6`, `W3.7`)** — Wire projected cues, `⇄ Original` `0 ms` toggle, and `Edit` untouched-prose safety; fix `RecipeInstructionsSection` honesty/spans, `CooksModeStepByStepView` AA/AAA contrast, `stepParser` generic sections, and `CooksModeIngredientsSheet` `320px` 7–8 row flat step-grouped alphabetical list (step name headers, no red fills or per-row pill buttons) + mid-scroll pin guard. _(Verified: OpenAPI + C# wire DTOs + Kiota SDK + stateful mock-api updated for marginalia, ingredientLineId, stepNumbers, and contentSchemaVersion 2..3 with 0 route/schema/mock drift; 242/242 Vitest files / 2,996 tests, typecheck, ESLint + Knip deadcode, 13/13 C# CookingStepV3ProjectorTests, task agent:boundaries, and WFS_PWA_PORT=3123 WFS_ISOLATED_RUNNER=1 task check:push:pwa SUITES='tonight planning recipes' all passed including AA + High Contrast AAA assertCookbookVisualA11y and 320px EN/FR 200% text-zoom reflow.)_
- [x] **Slice 4A · P0 Pre-Flight Backup, In-Place 282-Recipe ID-Preserving Re-Import & `task seed` Parity Proof (`W4.1`, `W4.2`)** — `task db:backup`, `original/*` SHA-256 baseline, in-place upgrade of all `282` recipes (`269` `original/*` + `13` `isSynthesized`), `0 ms` zero-AI `task seed` round-trip proof, 100% FK/history parity check, and fresh v3 recovery snapshot + demo baseline. _(Verified: pre-flight DB dump + `565`-entry `recipe.{json,info}` archive saved; `516/516` `original/*` SHA-256 exact match `0` diffs; `282/282` strict Boundary 1 JSON-LD + fixed-point valid with `6,476` `HowToDirection` bindings; zero-AI `sync/from-disk` x2 with `GEMINI_ENDPOINT=http://127.0.0.1:1/` produced `0` GUID/ops churn; `100%` relational parity across `282` recipes, `99` `calendar_events`, `71` `supper_dishes`, `356` `weekly_household_interest`; fresh exact recovery snapshot `6462f5bf-1ae5-49c2-b423-ed749b4a672d` + demo baseline `a4ead541-e4bd-4fab-9779-79018d785183` + `sync/to-disk` captured with `0` `canonical_` tokens; `task test:database` `446/446` passed, `0` skipped.)_
- [x] **Slice 4B · P1 Ruthless Dead-Code Purge, Sibling Plan Reconciliation, Full `task verify` & Archive (`W4.3`, `W4.4`)** — Delete `Services/CookingStepRelationships/*` (`736` LoC + `~1,600` LoC synthetic tests), `recipes.ingredients` JSONB duplication, `RecipeFormatMigrator`, retired backup-field shims, and v1 share flattening (reconciled with sibling plans); pass `npm --prefix pwa run deadcode`, `task lint`, `task verify`, `task check:push`, `openspec-archive-change`, and archive plan to `docs/archive/`.

---

## Wave-by-Wave Evaluation Matrix

### Wave 1 — Empirical Validation (Read-Only)

| ID         | Proposal                                                                                            | Household Litmus (`busy-review`)                                                                                                                       | Panelists Signal (`review-panelists`)                                                                                                         | North Star Fit & Priority                          |
| :--------- | :-------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------- |
| **`W1.1`** | Multi-iteration `/goal` extraction & step-binding loop on 24 stratified EN/FR recipes (`Gates 1–4`) | **Pass:** Prevents pan-dump scaling bugs, scaled oven temps/pan sizes, and uncollapsed `2 tbsp (2 tbsp)` prose before any household recipe is touched. | **UX Researcher & Tester:** Replaces regex guesswork with cold-run precision/recall evidence and a real `320px` Gate-3 dense-step comparison. | **`P0 Must-Have`** _(Trust & Honest Expectations)_ |

### Wave 2 — SVG-First Design & OpenSpec Promotion

| ID         | Proposal                                                                                                                              | Household Litmus (`busy-review`)                                                                                                         | Panelists Signal (`review-panelists`)                                                                                        | North Star Fit & Priority                              |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------- |
| **`W2.1`** | Update `cooks-mode-suite.svg` & `cooks-mode-journeys.svg` for step cues, `320px` 7–8 row flat step-grouped sheet, and AA/AAA contrast | **Pass:** Locks calm typography, `>= 48x48px` targets, step-grouped alphabetical lists, and instant `⇄ Original` recovery before coding. | **Grandparents & Son:** Explicit underline + bold weight works in grayscale/AAA while preserving `< 10 s` scanning momentum. | **`P0 Must-Have`** _(Carry the Work, Preserve Choice)_ |
| **`W2.2`** | Promote `openspec/changes/schema-org-recipe-v3/` with `Design-It-Twice` across Disk, DB, Export/Share v2, and OpenAPI                 | **Pass:** Aligns every seam on one source of truth so partial saves or mismatched DTOs never reach the kitchen.                          | **Developer:** Locks Boundary 1/2/3 ownership, deterministic UUIDv5 IDs, and sibling-plan reconciliation in Git.             | **`P0 Must-Have`** _(Single Authoritative Owner)_      |

### Wave 3 — Contract-First TDD Implementation

| ID         | Proposal                                                                                                                                     | Household Litmus (`busy-review`)                                                                                                                                                                       | Panelists Signal (`review-panelists`)                                                                                                    | North Star Fit & Priority                                |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------- |
| **`W3.1`** | Strict `https://schema.org/Recipe` disk model/mapper + clean `HowToSupply.name` vs. `description` + `HowToTool[]`                            | **Pass:** Clean grocery nouns eliminate 25-word spice-blend clutter on shopping lists while keeping prep notes intact.                                                                                 | **Mom & Developer:** Standards-pure `recipe.json` on disk; household notes isolated to `recipe.info`.                                    | **`P0 Must-Have`** _(Make It Feel Like Their Home)_      |
| **`W3.2`** | App-optimized Postgres schema (`psqldef`) + deterministic UUIDv5 `(recipeId, identifier)` + `0 ms` zero-AI `task seed`                       | **Pass:** Sub-millisecond recipe/step loads at 5:15 PM and instant deterministic server restores without burning AI quota.                                                                             | **Developer & Brand-New User:** `0 ms` `task seed` with zero random GUID churn across `StructuredRecipeVocabularyHistory`.               | **`P0 Must-Have`** _(Quiet Dependability)_               |
| **`W3.3`** | 2-pass extraction/synthesis processors (`DemoModeChatClient` safe) + zero-trust `Services/Cooking/` validator/projector                      | **Pass:** Safely collapses `1/4 tasse (1/2 tasse pour 4 pers.)`, scales `125 ml (1/2 tasse)`, and protects fixed pan/water/time clauses.                                                               | **Tester & Developer:** Deterministic UTF-16 quote verification + rational conservation guarantees zero silent math corruption.          | **`P0 Must-Have`** _(Trust First)_                       |
| **`W3.4`** | Zero-PII / Zero-AI Library Export & `.txt` `wfs-share` v2 envelope                                                                           | **Pass:** Receiving a family recipe works immediately with hero image, step bindings, and search embeddings—zero waiting or setup.                                                                     | **Daughter & Brand-New User:** Scrubs `addedBy`, private `notes`, `rating`, and `lastCookedDate`; works with zero Gemini calls.          | **`P1 Should-Have`** _(Privacy & Cold-Start Relief)_     |
| **`W3.5`** | `RecoverySnapshot*`, `RecoveryDemoBaselineCoordinator`, and workflow history dispositions for v3                                             | **Pass:** Exact server recovery and Demo Mode resets remain lossless and single-path.                                                                                                                  | **Developer:** Preserves online recovery invariants and reconciles cleanly with `canonical_*` retirement.                                | **`P1 Should-Have`** _(No Dead Ends)_                    |
| **`W3.6`** | OpenAPI + Kiota client + Cook's Mode & `RecipeDetailSheet` projected step cues (`⇄ Original`, `Edit` original prose)                         | **Pass:** Same scaled step cues appear when planning portions in `RecipeDetailSheet` and when cooking in Cook's Mode.                                                                                  | **Mom & UX Researcher:** Eliminates mental multiplication mid-recipe while `Edit` always mutates clean `originalText`.                   | **`P0 Must-Have`** _(One Visual & Interaction Language)_ |
| **`W3.7`** | Fix all 4 live UI/A11y bugs (`RecipeInstructionsSection`, `CooksModeStepByStepView`, `stepParser`, `CooksModeIngredientsSheet` + scroll pin) | **Pass:** Honest fallback banner when steps lack scaled spans, readable step contrast, no duplicate `"Instructions"` header, 7–8 flat step-grouped alphabetical rows at `320px`, zero mid-scroll jump. | **Grandparents, Busy Review & Tester:** Fixes `1.01:1` grayscale failure (`WCAG 1.4.1`), passes `aa` + `aaa` + `320px` `200%` FR reflow. | **`P0 Must-Have`** _(Trust & Accessibility Throughout)_  |

### Wave 4 — Corpus Migration, Dead-Code Purge, Verification & Archive

| ID         | Proposal                                                                                                                                    | Household Litmus (`busy-review`)                                                                                                            | Panelists Signal (`review-panelists`)                                                                                                  | North Star Fit & Priority                                |
| :--------- | :------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------- |
| **`W4.1`** | Pre-flight `task db:backup` + `original/*` SHA-256 baseline + in-place ID-preserving 282-recipe upgrade (`269` + `13`)                      | **Pass:** Every saved favourite, calendar meal, supper dish, vote, rating, and family note survives untouched alongside upgraded step cues. | **Mom, Daughter & Grandparents:** Sacred `original/*` photos/PDFs/HTML proven byte-identical; `task seed` round-trip proven in `0 ms`. | **`P0 Must-Have`** _(Sacred Originals & Family History)_ |
| **`W4.2`** | Fresh post-v3 exact recovery snapshot, demo baseline, and `sync/to-disk` export                                                             | **Pass:** Operators and Demo Mode start cleanly from the upgraded v3 baseline.                                                              | **Brand-New User & Ops:** Unblocks legacy snapshot shim retirement safely.                                                             | **`P1 Should-Have`** _(Honest Recovery)_                 |
| **`W4.3`** | Ruthless dead-code & legacy shim purge (`CookingStepRelationships/*`, `recipes.ingredients`, `RecipeFormatMigrator`, v1 share/backup shims) | **Pass:** Eliminates hidden fallback branches that could silently serve stale or unscaled ingredients.                                      | **Developer:** Deletes `~2,300+` LoC of dead regex code/tests and reconciles both sibling retirement plans to completion.              | **`P1 Should-Have`** _(Zero Zombie Code)_                |
| **`W4.4`** | Full `task lint`, `npm --prefix pwa run deadcode`, `task verify`, `task check:push`, OpenSpec archive & plan archive                        | **Pass:** Ships only after full production-build browser, accessibility, database, and contract gates pass.                                 | **Tester:** Reaches Evidence Rung 5 (isolated live stack + real PostgreSQL + production PWA).                                          | **`P0 Must-Have`** _(Verified Completion)_               |

---

## Ready-to-Execute Brief: Slice 1A — Autonomous 24-Recipe Extraction & Step-Binding Experiment Loop (`W1.1`)

> **Why this matters (Human context):** Today `0 / 282` household recipes produce scaled step cues because `CookingStepClauseParser` only matches synthetic single-clause English sentences. Before touching any database table, OpenSpec contract, or family recipe file, `Slice 1A` proves on 24 real EN/FR meal-kit, web, and edge-case recipes (`Decision 1` Option A, `Decision 2` Option A, `Decision 3` Option A) that our 2-pass prompts and deterministic C# rules achieve `0` unsafe scalings (`Gate 1`), `>= 85%` consuming-addition recall + `100%` clean grocery noun separation (`Gate 2`), optimal `320px` dense-step readability (`Gate 3`), and `24 / 24` strict `https://schema.org/Recipe` JSON-LD compliance on a cold uncached run (`Gate 4`).

### Scope

1. **`W1.1` · Read-Only Multi-Iteration Experiment Harness (`scratch/eval_24.py`)**
   - **Owner:** Conversation `<Artifact-Dir>/scratch/eval_24.py` (ephemeral workspace) -> durable committed appendix `docs/design/plans/schema-org-recipe-v3-experiment-results.md` + checkbox update in `docs/design/plans/schema-org-recipe-v3-plan.md`. **Zero mutations** to `data/app/recipes/`, PostgreSQL, `specs/`, `openspec/`, `api/`, or `pwa/`.
   - **Read-Only Inputs:** `data/app/recipes/<id>/original/*` (`0..N.jpg`, `source.pdf`, `content.html`), existing `data/app/recipes/<id>/recipe.json` (for baseline comparison and `isSynthesized` text structure), and configured Gemini model/endpoint conventions in `api/src/RecipeApi/Services/Ai/GeminiOptions.cs`.
   - **Verified 24-Recipe Stratified Golden Slice:**
     - **FR Goodfood (6):** `0384639a-96e2-48d9-89fe-c30d55e06c98`, `08ec7c3a-f1d3-4cea-b888-6abfb917e9ca`, `0a9a6a28-d41b-4105-874f-f1fe79885b7b`, `11b5b3fd-b40a-4cf2-bcbc-2c3c0d07faeb`, `16c94fe1-ea93-4adc-884d-381b0983a4a6`, `19a624d1-95a2-4790-9744-329e3e018dd2`
     - **EN HelloFresh (6):** `007b65f4-9d46-43b6-b3d3-7b566e58585f`, `0f5f607a-148c-4368-b582-f93d418d2b5f`, `19e4d2f8-d6f9-49e3-9b80-1489d47015ba`, `2ead03e5-bb41-42c3-b4ce-dbc2179e9fce`, `2f59bd4d-e1c8-4d6c-b6bd-4d5e00955ca9`, `2f9c7ac6-f26e-4591-ab60-bc0ca8809d1d`
     - **FR Cook it (4):** `0c846008-571d-429f-9d8e-96aa0473523a`, `1179c55d-8a18-4c63-89b5-8de3a240bb74`, `16c8a98f-354a-4105-8eb5-205ea6fedbb3`, `18bda135-3bfe-4534-bdf9-442222a4a3a6`
     - **Ricardo & QC Web Equivalences (4):** `4533ccc8-85c7-4861-925e-cfa25c92bf5e`, `ac4fa345-df11-40ff-af2d-41fc0e709d8b`, `020e28e5-42de-4564-a7da-4fc10fc8cec9`, `1eafe1c9-00d6-4cd4-b1ee-fb1c87a6e0d9`
     - **Collisions, Anatomy Splits & Pantry Doses (4):** `0732fd95-15ab-4ac2-8f68-3f42e811d6f0`, `0b226176-c826-4279-a12a-60215265218d`, `416a1ebd-b3a0-43fd-8e0a-f0a42f9dc844`, `665c0479-5b3d-442e-9c29-4b98dfbc6e41`
   - **Target Gates (Up to 8 Iterations + Mandatory Final Cold Uncached Run):**
     - **Gate 1 (Safety = `0` unsafe scalings across 24 x `{4p, 6p}`):** Zero scaled cook times, oven temperatures, pan dimensions (`18 cm (7 po)`), fixed boiling-water overrides (`(use same for 4 ppl)`), per-crêpe batter ladles (`60 ml (1/4 tasse) de pâte` in `4533ccc8`), anatomy-part cross-wiring (`bulbes blancs` / `tiges vertes` in `0732fd95`), or uncollapsed dual-tier / broken equivalence strings (`2 tbsp (2 tbsp)`, `250 ml (1/2 tasse)`).
     - **Gate 2 (Recall & Clean Nouns):** `>= 85%` recall on consuming ingredient additions (scalar amounts, omitted-amount nouns, fractional splits, remainders, compound dual-portion meal-kit tiers, metric–imperial equivalences, and step-local pantry doses) + `100%` clean grocery `HowToSupply.name` separated from prep/blend `HowToSupply.description` with stable `identifier`s.
     - **Gate 3 (Dense-Step UX Bake-Off):** Side-by-side rendered `Original` vs. `4p` vs. `6p` prose on the 5 densest `6+`-item steps comparing **Inline Parenthetical Noun Annotations** (`"le vinaigre (60 ml)"`) against a **1-Line Calm Marginalia Subline**, recording a concrete recommendation for `Slice 2A`.
     - **Gate 4 (Strict Boundary 1 Schema.org Validity):** `24 / 24` outputs validate cleanly against strict `https://schema.org/Recipe` domain/property law (`inLanguage`, `HowToTip`/`comment`, `publisher` + `isBasedOn`, no `suggestedPairing`, `HowToTool[]`, `HowToSection -> HowToStep -> HowToDirection`, `additionalProperty` strictly on `QuantitativeValue`) on a cold uncached run, with token and latency stats recorded.

### Verification Commands for Slice 1A

```bash
git status --short
task verify -- docs/design/plans/schema-org-recipe-v3-plan.md docs/design/plans/schema-org-recipe-v3-experiment-results.md
```

### Kickoff Prompt

```text
/goal Follow AGENT.md loading rules and execute Slice 1A (W1.1) from docs/design/plans/schema-org-recipe-v3-plan.md. First read both docs/design/plans/schema-org-recipe-v3-plan.md and /Users/alex/.gemini/antigravity/brain/d42e7a21-3de3-4a75-b230-7f2b29dc220b/schema-org-transformation-handoff.md using read_file (never use shell commands on cross-conversation brain paths).

Run a strictly read-only, autonomous multi-iteration extraction and step-binding experiment loop in your conversation scratch/ directory against data/app/recipes/<id>/original/* using the repository's configured GeminiOptions model/endpoint conventions. Mutate ZERO files in data/app/recipes/, PostgreSQL, specs/, openspec/, api/, or pwa/.

Verified 24-Recipe Stratified Golden Slice:
- FR Goodfood (6): 0384639a-96e2-48d9-89fe-c30d55e06c98, 08ec7c3a-f1d3-4cea-b888-6abfb917e9ca, 0a9a6a28-d41b-4105-874f-f1fe79885b7b, 11b5b3fd-b40a-4cf2-bcbc-2c3c0d07faeb, 16c94fe1-ea93-4adc-884d-381b0983a4a6, 19a624d1-95a2-4790-9744-329e3e018dd2
- EN HelloFresh (6): 007b65f4-9d46-43b6-b3d3-7b566e58585f, 0f5f607a-148c-4368-b582-f93d418d2b5f, 19e4d2f8-d6f9-49e3-9b80-1489d47015ba, 2ead03e5-bb41-42c3-b4ce-dbc2179e9fce, 2f59bd4d-e1c8-4d6c-b6bd-4d5e00955ca9, 2f9c7ac6-f26e-4591-ab60-bc0ca8809d1d
- FR Cook it (4): 0c846008-571d-429f-9d8e-96aa0473523a, 1179c55d-8a18-4c63-89b5-8de3a240bb74, 16c8a98f-354a-4105-8eb5-205ea6fedbb3, 18bda135-3bfe-4534-bdf9-442222a4a3a6
- Ricardo & QC Web Equivalences (4): 4533ccc8-85c7-4861-925e-cfa25c92bf5e, ac4fa345-df11-40ff-af2d-41fc0e709d8b, 020e28e5-42de-4564-a7da-4fc10fc8cec9, 1eafe1c9-00d6-4cd4-b1ee-fb1c87a6e0d9
- Collisions, Anatomy Splits & Pantry Doses (4): 0732fd95-15ab-4ac2-8f68-3f42e811d6f0, 0b226176-c826-4279-a12a-60215265218d, 416a1ebd-b3a0-43fd-8e0a-f0a42f9dc844, 665c0479-5b3d-442e-9c29-4b98dfbc6e41

Locked Boundary 1 Schema.org Rules:
- Strict https://schema.org/Recipe JSON-LD only: replace languageCode -> inLanguage, card swap notes -> HowToTip/comment (household personal notes stay in recipe.info), sourceName -> publisher (Organization) + isBasedOn, remove suggestedPairing, separate clean grocery HowToSupply.name from prep/blend HowToSupply.description with stable identifiers, add prepTime/cookTime/totalTime/recipeCuisine/recipeCategory/suitableForDiet + tool: HowToTool[], and structure recipeInstructions as HowToSection[] -> HowToStep (verbatim text) -> HowToDirection (supply[], tool[], performTime) with additionalProperty (PropertyValue[]) strictly on QuantitativeValue (never on HowToSupply or HowToStep).

Protocol:
1. Build scratch/eval_24.py FIRST: programmatic Schema.org domain/property validator + deterministic quote-to-UTF16 span resolver + rational conservation & 2p/4p/6p step projector + automated Gate 1–4 scorer.
2. Iterate up to 8 runs (caching unchanged Pass-1 OCR/HTML outputs in scratch/cache/ while tuning Pass-2 step-binding prompts and schema rules; never stop after Iteration 1 if any gate fails or has regressions):
   - Gate 1: 0 unsafe scalings across all 24 x {4p, 6p} (times, temps, 18 cm (7 po) pan size, (use same for 4 ppl) boiling water, 60 ml (1/4 tasse) de pâte crêpe ladle in 4533ccc8, bulbes blancs/tiges vertes in 0732fd95, or uncollapsed 2 tbsp (2 tbsp) / 250 ml (1/2 tasse)).
   - Gate 2: >= 85% recall on consuming additions (omitted amounts, fractions, remainders, dual-portion tiers, metric-imperial equivalences, step-local pantry doses) + 100% clean HowToSupply.name vs description separation.
   - Gate 3: Rendered Original vs 4p vs 6p comparison on the 5 densest 6+-item steps comparing Inline Parenthetical Noun Annotations (e.g. le vinaigre (60 ml)) vs 1-line calm marginalia subline for 320px/200% EN/FR readability.
   - Gate 4: 24 / 24 strict Schema.org JSON-LD validity + token/latency metrics.
3. Run one final COLD UNCACHED end-to-end pass across all 24 recipes confirming Gates 1–4 hold without cache assistance.
4. Write the complete durable experiment report (iteration log, Gate 1–4 scorecard, Gate 3 UX winner, verbatim winning Pass-1/Pass-2/synthesis prompts, and exact compliant recipe.json JSON-LD template) to docs/design/plans/schema-org-recipe-v3-experiment-results.md, mark Slice 1A [x] in docs/design/plans/schema-org-recipe-v3-plan.md with the verification summary, confirm zero data/app/recipes or code mutations via git status --short, and run task verify -- docs/design/plans/schema-org-recipe-v3-plan.md docs/design/plans/schema-org-recipe-v3-experiment-results.md.
```

---

## Ready-to-Execute Brief: Slice 2A — SVG Design Boards & OpenSpec Promotion (`W2.1`, `W2.2`)

> **Why this matters (Human context):** Locks the visual grammar (`Decision 2` Gate-3 winner, `Decision 5` Option A) on our SVG design and journey boards first, then commits the complete `Design-It-Twice` architecture across all three schema boundaries (`Decisions 1–6`) into `openspec/changes/schema-org-recipe-v3/` so every Wave 3 and Wave 4 slice executes against an approved, Git-tracked specification. **Pre-flight gate:** `Slice 1A` must be `[x]` with `docs/design/plans/schema-org-recipe-v3-experiment-results.md` passing Gates 1–4.

### Scope

1. **`W2.1` · Update Cook's Mode & Detail Parity SVG Boards**
   - **Owner:** [cooks-mode-suite.svg](../design/visual-language/designs/cooks-mode-suite.svg), [cooks-mode-journeys.svg](../design/visual-language/designs/cooks-mode-journeys.svg)
   - **Current:** `cooks-mode-suite.svg` and `cooks-mode-journeys.svg` pass `task design:check -- --strict-caps` with `0` errors, `0` warnings, and `0` ratcheted legacy errors, but predate the v3 quote-anchored inline step-cue grammar, `320px` 7–8 row Ingredients peek density with non-reordering `Step k` / `Étape k` row highlights, `RecipeDetailSheet` span/honesty-notice parity, and the WCAG 1.4.1 / High Contrast AAA `text-ink-body` + `font-bold` + `decoration-current` underline contrast fix.
   - **Target:** Update both SVG boards to depict `< md` `320px` EN/FR (`200%` text-scale safe) Step-by-step, `md+` Open Cookbook Spread, `RecipeDetailSheet` instruction projection + `!hasScaledStepSpans` honesty notice, `320px` 7–8 row `CooksModeIngredientsSheet` with in-place `Step k` / `Étape k` badges, `⇄ Original` `0 ms` toggle, `Edit` untouched `originalText`, mid-scroll update pin notice, and dual-mode Standard AA / High Contrast AAA contrast—preserving `0` errors, `0` `--strict-caps` warnings, and `0` ratcheted legacy errors, and visually inspecting rendered PNG slices.
2. **`W2.2` · Promote Complete OpenSpec Change (`openspec/changes/schema-org-recipe-v3/`)**
   - **Owner:** `openspec/changes/schema-org-recipe-v3/` (`proposal.md`, `design.md`, delta `specs/`, and phased TDD `tasks.md`)
   - **Current:** No active OpenSpec change exists for Schema.org Recipe v3.
   - **Target:** Author a complete, validated OpenSpec change covering:
     - `Design-It-Twice` boundary comparisons for **Boundary 1** (strict `https://schema.org/Recipe` disk JSON-LD), **Boundary 2** (app-optimized Postgres schema + deterministic UUIDv5 `(recipeId, identifier)` + `0 ms` zero-AI `task seed`), **Boundary 3** (Zero-PII / Zero-AI Library Export & `.txt` `wfs-share` v2 envelope), and **OpenAPI** wire DTOs (`specs/openapi/`).
     - Sacred `original/*` read-only protection, 282-recipe ID-preserving upgrade (`269` `original/*` + `13` `isSynthesized`), all 4 live UI/A11y bug fixes + scroll pin guard, and sibling-plan reconciliation (`retired-format-removal-plan.md` & `retire-legacy-canonical-compatibility-plan.md`).
     - Phased TDD `tasks.md` mapped 1:1 to `Slices 3A`, `3B`, `3C`, `4A`, and `4B`. Zero C#/TS application edits in this slice.

### Verification Commands for Slice 2A

```bash
task design:check -- docs/design/visual-language/designs/cooks-mode-suite.svg docs/design/visual-language/designs/cooks-mode-journeys.svg --strict-caps
task design:render -- docs/design/visual-language/designs/cooks-mode-suite.svg docs/design/visual-language/designs/cooks-mode-journeys.svg
task spec:check -- schema-org-recipe-v3 --type change
task verify -- docs/design/visual-language/designs/cooks-mode-suite.svg docs/design/visual-language/designs/cooks-mode-journeys.svg openspec/changes/schema-org-recipe-v3 docs/design/plans/schema-org-recipe-v3-plan.md
```

### Kickoff Prompt

```text
/plan Load AGENT.md, .agents/skills/designer/SKILL.md, and .agents/skills/openspec-propose/SKILL.md. First read all three of these files via read_file:
1. docs/design/plans/schema-org-recipe-v3-plan.md
2. docs/design/plans/schema-org-recipe-v3-experiment-results.md (confirm Slice 1A Gates 1–4 passed)
3. /Users/alex/.gemini/antigravity/brain/d42e7a21-3de3-4a75-b230-7f2b29dc220b/schema-org-transformation-handoff.md

Execute Slice 2A (W2.1, W2.2) from docs/design/plans/schema-org-recipe-v3-plan.md:
1. SVG-First Design Boards: Update docs/design/visual-language/designs/cooks-mode-suite.svg and docs/design/visual-language/designs/cooks-mode-journeys.svg for the Gate-3-validated step-cue grammar across < md 320px EN/FR (200% zoom), md+ Open Cookbook Spread, RecipeDetailSheet parity (projected spans + !hasScaledStepSpans honesty notice), 320px 7–8 row CooksModeIngredientsSheet peek density (no stagger) with in-place non-reordering active-step row highlights (Step k / Étape k), 0ms ⇄ Original toggle, Edit untouched originalText, mid-scroll update pin notice, and Standard AA + High Contrast AAA underline/ink contrast (text-ink-body prose + font-bold text-hearth-ink underline decoration-current). Run task design:check -- docs/design/visual-language/designs/cooks-mode-suite.svg docs/design/visual-language/designs/cooks-mode-journeys.svg --strict-caps (must remain 0 errors, 0 warnings, 0 ratcheted legacy errors) and task design:render -- docs/design/visual-language/designs/cooks-mode-suite.svg docs/design/visual-language/designs/cooks-mode-journeys.svg, and visually inspect the rendered PNG slices via read_file.
2. OpenSpec Promotion (Design-It-Twice): Author openspec/changes/schema-org-recipe-v3/ (proposal.md, design.md, delta specs/ across affected capabilities, and ordered TDD tasks.md aligned to Slices 3A, 3B, 3C, 4A, and 4B). Encode Design-It-Twice comparisons across all Three Clean Schema Boundaries:
   - Boundary 1 (Disk data/app/recipes/<id>/recipe.json): strict https://schema.org/Recipe JSON-LD only (inLanguage, HowToTip/comment vs personal notes in recipe.info, publisher + isBasedOn, remove suggestedPairing, clean grocery HowToSupply.name vs prep/blend description with stable identifiers, tool: HowToTool[], HowToSection -> HowToStep -> HowToDirection (supply[], tool[], performTime) with additionalProperty strictly on QuantitativeValue).
   - Boundary 2 (Postgres): app-optimized < 1 ms runtime reads with pre-validated rational quantities, food-vocabulary links, and pre-resolved step bindings/projections using deterministic UUIDv5 IDs from (recipeId, identifier) so task seed rebuilds Postgres in 0 ms with zero AI calls.
   - Boundary 3 (Library Export & .txt wfs-share v2): self-contained, Zero-PII (addedBy, private notes, rating, lastCookedDate scrubbed), Zero-AI restore/import encapsulating compliant recipe.json + all AI artifacts (bindings, descriptions, classifications, search.index.json embeddings, hero.webp, read-only original/*), keeping `.txt` (text/plain) for Android native share targets.
   Include Sacred Originals protection, 282-recipe ID-preserving upgrade (269 original/* + 13 isSynthesized), all 4 live UI/A11y bug fixes, and reconciliation with docs/design/plans/retired-format-removal-plan.md and docs/design/plans/retire-legacy-canonical-compatibility-plan.md.
3. Do NOT modify specs/openapi.yaml, openspec/specs/ main specs, or C#/TS application source code in this slice. Verify with task spec:check -- schema-org-recipe-v3 --type change and task verify -- docs/design/visual-language/designs/cooks-mode-suite.svg docs/design/visual-language/designs/cooks-mode-journeys.svg openspec/changes/schema-org-recipe-v3 docs/design/plans/schema-org-recipe-v3-plan.md. Mark Slice 2A [x] in docs/design/plans/schema-org-recipe-v3-plan.md with the verification summary and stop for human approval before Slice 3A.
```

---

## Ready-to-Execute Brief: Slice 3A — Core Backend: Strict Schema.org Disk Mapper, App-Optimized Postgres Schema, `0 ms` `task seed` & 2-Pass Pipeline (`W3.1`, `W3.2`, `W3.3`)

> **Why this matters (Human context):** Establishes the authoritative backend foundation (`Decisions 1 & 3` Option A): disk `recipe.json` becomes 100% pure `https://schema.org/Recipe` JSON-LD, PostgreSQL delivers `< 1 ms` reads and rebuilds from disk in `0 ms` with zero AI calls via deterministic UUIDv5 IDs, and newly extracted/synthesized recipes gain zero-trust verified step cues without breaking Demo Mode or vocabulary history. **Guardrails:** `SchemaOrgRecipeMapper.cs` is already `456` LoC (`debt_guard.py` per-file line caps only shrink)—extract focused sibling mappers/helpers under `Services/Recipes/` or `Services/StructuredContent/` rather than growing existing files, and add zero `= null` optional service constructor parameters (`boundary_guard.py`).

### Scope

1. **`W3.1` · Boundary 1 Strict `https://schema.org/Recipe` JSON-LD Model & Lossless Mapper**
   - **Owner:** `api/src/RecipeApi/Models/SchemaOrgRecipe.cs`, `api/src/RecipeApi/Services/Recipes/SchemaOrgRecipeMapper.cs` (plus cohesive new v3 helper classes under `api/src/RecipeApi/Services/Recipes/` or `Services/StructuredContent/`), `api/src/RecipeApi/Services/StructuredContent/StructuredRecipeContentStore.cs`
   - **Current:** `SchemaOrgRecipe.cs` carries non-standard `notes` and `suggestedPairing`, lacks `inLanguage`, `publisher`, `isBasedOn`, `prepTime`, `cookTime`, `recipeCuisine`, `recipeCategory`, `suitableForDiet`, `HowToTool`, `HowToTip`, and `HowToDirection`, and `99.4%` of `HowToSupply.name` entries copy raw full-line descriptions.
   - **Target:** Model and losslessly round-trip strict Schema.org JSON-LD (`inLanguage`, card tips as `HowToTip`/`comment` while household notes stay in `recipe.info`, `publisher` + `isBasedOn`, no `suggestedPairing`, clean grocery `HowToSupply.name` vs. `description` + stable `identifier`, `tool: HowToTool[]`, and `HowToSection -> HowToStep (verbatim text) -> HowToDirection (supply[], tool[], performTime)` with `additionalProperty: PropertyValue[]` strictly on `QuantitativeValue`), deriving deterministic UUIDv5 IDs from `(recipeId, identifier)`.
2. **`W3.2` · Boundary 2 App-Optimized Postgres Schema & `0 ms` Zero-AI `task seed`**
   - **Owner:** `api/database/schema.d/`, `api/database/compatibility.d/`, `api/database/schema.sql` & `api/database/compatibility.sql` (generated via `task db:bundle`), `api/src/RecipeApi/Data/RecipeDbContext.cs`, `api/src/RecipeApi/Data/Configurations/RecipeConfigurations.cs`, `api/src/RecipeApi/Services/Management/ManagementSeedService.cs`, `api/src/RecipeApi/Services/StructuredContent/StructuredRecipeVocabularyHistory.cs`
   - **Current:** `task seed` and structured content projection do not hydrate v3 `HowToDirection` bindings/tools or deterministic UUIDv5 supply/step identities from disk.
   - **Target:** Evolve `schema.d/` + `compatibility.d/` cleanly (`task db:bundle` + `task migrate` via `psqldef`, using zero `canonical_*` tokens) for `< 1 ms` recipe reads, step projections, and grocery aggregation; `ManagementSeedService` (`task seed`) deterministically rebuilds Postgres from disk `recipe.json` + `recipe.info` in `0 ms` with **zero AI calls** and zero GUID churn across `StructuredRecipeVocabularyHistory`.
3. **`W3.3` · 2-Pass Extraction/Synthesis Pipeline & Zero-Trust `Services/Cooking/` Projector**
   - **Owner:** `api/src/RecipeApi/Prompts/extract-recipe.md`, `api/src/RecipeApi/Prompts/extract-web-recipe.md`, `api/src/RecipeApi/Prompts/synthesize-recipe.md`, `api/src/RecipeApi/Prompts/bind-recipe-steps.md` (new), `api/src/RecipeApi/Services/Ai/PromptType.cs`, `api/src/RecipeApi/Services/Ai/EmbeddedPromptRepository.cs`, `api/src/RecipeApi/Services/Ai/DemoModeChatClient.cs`, `api/src/RecipeApi/Services/Agents/ExtractRecipeProcessor.cs`, `api/src/RecipeApi/Services/Agents/SynthesizeRecipeProcessor.cs`, `api/src/RecipeApi/Services/Agents/WebAcquisitionAgent.cs`, `api/src/RecipeApi/Services/Cooking/CookingStepBindingValidator.cs`, `api/src/RecipeApi/Services/Cooking/CookingStepTextProjector.cs`, `api/src/RecipeApi/Services/Cooking/CookingStepAllocationGroupResolver.cs`, `api/src/RecipeApi/Services/Cooking/CookingStepProjectionModels.cs`
   - **Current:** Single-pass extraction outputs unseparated `HowToSupply.name` strings and relies on regex `CookingStepClauseParser` (`0 / 282` real bindings); `CookingStepTextProjector` lacks meal-kit compound dual-portion tier collapse, dual metric–imperial equivalence scaling, parenthetical noun annotations, and step-local pantry dose protection.
   - **Target:** Install the `Slice 1A` winning 2-pass prompts and processors (including deterministic offline `DemoModeChatClient` responses so Demo Mode never makes external calls) and evolve `Services/Cooking/` to deterministically verify quote-anchored UTF-16 spans, rational conservation, compound dual-portion collapse (`"1/4 tasse d'eau (1/2 tasse pour 4 pers.)"` -> `"1/2 tasse d'eau"` at `4p`), metric–imperial equivalences (`"125 ml (1/2 tasse)"` -> `"250 ml (1 tasse)"`), Gate-3 dense/noun annotations, `fixed`/`mention` protection, anatomy splits, and step-local pantry units.
   - **Modularity execution note:** Phase 0 locks shared `SchemaOrgRecipe` + UUIDv5 + `CookingStepProjectionModels` types; Phase 1 can run disjoint workers across (a) Disk Mapper + `ManagementSeedService` + DB schema, (b) 2-Pass Prompts/Processors + `DemoModeChatClient`, and (c) `Services/Cooking/` Validator/Projector unit tests; Phase 2 runs single `task prepare` + `task verify`.

### Verification Commands for Slice 3A

```bash
task db:bundle
task migrate
task test:api:unit
task test:api
task test:database
task agent:boundaries
task prepare -- <slice-3a-changed-paths>
task verify -- <slice-3a-changed-paths>
```

### Kickoff Prompt

```text
Load AGENT.md, .agents/skills/openspec-apply-change/SKILL.md, .agents/skills/database/SKILL.md, and .agents/skills/dotnet-dev/SKILL.md (plus .agents/skills/swarm-modularity/SKILL.md if dispatching disjoint Phase 1 workers). First read via read_file:
1. docs/design/plans/schema-org-recipe-v3-plan.md
2. docs/design/plans/schema-org-recipe-v3-experiment-results.md
3. openspec/changes/schema-org-recipe-v3/ (proposal.md, design.md, specs/, tasks.md)
4. /Users/alex/.gemini/antigravity/brain/d42e7a21-3de3-4a75-b230-7f2b29dc220b/schema-org-transformation-handoff.md

Execute Slice 3A (W3.1, W3.2, W3.3) from docs/design/plans/schema-org-recipe-v3-plan.md and the corresponding Phase 3 tasks in openspec/changes/schema-org-recipe-v3/tasks.md using strict contract-first Red -> Green -> Refactor TDD:
1. Boundary 1 Disk Schema.org Model & Mapper: Upgrade SchemaOrgRecipe.cs and decompose focused v3 mapper helpers alongside SchemaOrgRecipeMapper.cs (respecting debt_guard.py shrinking file-size caps and boundary_guard.py zero `= null` service ctors). Enforce strict https://schema.org/Recipe JSON-LD only: inLanguage, card swap notes -> HowToTip/comment (personal household notes stay strictly in recipe.info), publisher + isBasedOn, remove suggestedPairing, clean grocery HowToSupply.name vs prep/blend description with stable identifiers, tool: HowToTool[], HowToSection -> HowToStep (verbatim text) -> HowToDirection (supply[], tool[], performTime) with additionalProperty (PropertyValue[]) strictly on QuantitativeValue, and deterministic UUIDv5 IDs derived from (recipeId, identifier).
2. Boundary 2 App-Optimized Postgres Schema & 0ms Zero-AI task seed: Update api/database/schema.d/ and api/database/compatibility.d/ (run task db:bundle + task migrate; never introduce canonical_* tokens) and EF mappings for < 1 ms recipe display, step projection, and grocery list aggregation. Prove in Postgres integration tests that ManagementSeedService (task seed / POST /api/management/sync/from-disk) rebuilds Postgres from disk in 0 ms with zero AI calls, preserving finished_dish_index and StructuredRecipeVocabularyHistory determinism.
3. 2-Pass Extraction/Synthesis & Zero-Trust Services/Cooking/ Projector: Wire the Slice 1A winning prompts (extract-recipe.md, extract-web-recipe.md, synthesize-recipe.md, bind-recipe-steps.md) across ExtractRecipeProcessor, SynthesizeRecipeProcessor, WebAcquisitionAgent, and DemoModeChatClient (deterministic offline short-circuit). Evolve Services/Cooking/ (CookingStepBindingValidator, CookingStepTextProjector, CookingStepAllocationGroupResolver) for compound dual-portion collapse, dual metric-imperial scaling, Gate-3 noun/dense-step annotations, fixed/mention protection, anatomy splits, and step-local pantry units.

Verify with task db:bundle, task migrate, task test:api:unit, task test:api, task test:database, task agent:boundaries, task prepare -- <changed-paths>, and task verify -- <changed-paths>. Mark completed tasks [x] in openspec/changes/schema-org-recipe-v3/tasks.md and mark Slice 3A [x] in docs/design/plans/schema-org-recipe-v3-plan.md with the verification summary and safety facts.
```

---

## [x] Ready-to-Execute Brief: Slice 3B — Portability Backend: Zero-PII / Zero-AI Library Export, `.txt` `wfs-share` v2 & Recovery Dispositions (`W3.4`, `W3.5`)

> **Verification Summary (Slice 3B):** `task gen:client:check`, `task check:contracts`, `task agent:boundaries`, `task test:unit` (`242` files, `2,991` tests), `task test:api` (`2,545` tests, `0` skipped), and `task test:database` (`446` real PostgreSQL tests, `0` skipped) all passed. `PortabilityV3ZeroAiPostgresTests` proved `schemaVersion: 2` library export/import and `.txt` (`text/plain`) `wfs-share` `version: "2.0"` export/import execute zero Gemini chat/embedding calls (`MockBehavior.Strict`) and leak zero PII, while `OnlineRecoveryPostgresTests.V3Dispositions` proved exact v3 online recovery snapshot round-trip and Demo Mode baseline capture/reset parity.

> **Why this matters (Human context):** Sharing a favourite supper with friends or restoring a home-server library archive must never leak family member names, ratings, or private household notes (`Decision 4` Option A) and must never force the recipient or Demo Mode install to run paid/slow Gemini calls. **Guardrails:** Keep the `.txt` (`text/plain`) share file extension and MIME type unchanged so Android native share targets (SMS, Messenger) continue accepting shared files; both `RecipeLibraryExportService.cs` (`367` LoC) and `RecipeShareBundleService.cs` (`180` LoC, `7` ctor deps) are modularity hotspots—extract a single cohesive Zero-PII / Zero-AI Portable Recipe Envelope builder/reader rather than adding constructor bloat or `= null` optional parameters, and update `pwa/e2e/mock-api/` in the same slice as any `specs/openapi/` schema change.

### Scope

1. **`W3.4` · Boundary 3 Zero-PII / Zero-AI Library Export & `.txt` `wfs-share` v2 Envelope**
   - **Owner:** `specs/openapi/schemas/schedule.yaml`, `specs/openapi/schemas/management.yaml`, `specs/openapi/paths/recipes.yaml`, `specs/openapi/paths/management.yaml` (bundled via `task gen:client`), `api/src/RecipeApi/Dto/RecipeShareBundleDto.cs`, `api/src/RecipeApi/Dto/RecipeShareInfoDto.cs`, `api/src/RecipeApi/Services/Management/RecipeLibraryExportService.cs`, `api/src/RecipeApi/Services/Management/RecipeLibraryImportService.cs`, `api/src/RecipeApi/Services/Recipes/RecipeShareBundleService.cs`, `api/src/RecipeApi/Services/Recipes/RecipeShareBundleSerializer.cs`, plus matching handlers/builders in `pwa/e2e/mock-api/`
   - **Current:** `RecipeShareBundleSerializer.cs` (`v1.0`) flattens structured content back into plain `Ingredients` strings and `HowToStepDto { Text }` rows, discarding step bindings, classifications, food mappings, and search embeddings so recipients lose rich structure or require AI follow-up work.
   - **Target:** Implement the v2 portable envelope (keeping `.txt` / `text/plain` file delivery for Android SMS/Messenger native sharing) encapsulating compliant `recipe.json` (Boundary 1), PII-scrubbed recipe metadata (`addedBy`, private household `notes`, `rating`, `lastCookedDate`, and `rotation_*` strictly scrubbed), pre-computed AI artifacts (step bindings/projections, food-vocabulary links, descriptions, classifications, `search.index.json` embeddings), `hero.webp`, and read-only `original/*` (`0..N.jpg`, `source.pdf`, `content.html`). Prove in integration tests that importing an exported library or `.txt` `wfs-share` v2 bundle into a clean PostgreSQL database executes **zero Gemini chat or embedding calls** and leaks **zero PII**.
2. **`W3.5` · Online Recovery & Demo Baseline v3 Dispositions**
   - **Owner:** `api/src/RecipeApi/Services/Recovery/RecoverySnapshotReader.cs`, `api/src/RecipeApi/Services/Recovery/RecoverySnapshotStager.cs`, `api/src/RecipeApi/Services/Recovery/RecoverySnapshotService.cs`, `api/src/RecipeApi/Services/Recovery/RecoveryDemoBaselineCoordinator.cs`, `api/src/RecipeApi/Services/Workflow/WorkflowProcessorHistoryFormatter.cs`
   - **Current:** Snapshot validation, staging, demo-baseline coordination, and workflow processor history formatting reflect v2 table/column dispositions.
   - **Target:** Update exact recovery snapshot manifests/dispositions, demo baseline staging, and workflow history formatting for all v3 columns/tables and 2-pass processor history records—preserving compatibility with [Retire Legacy `canonical_*` Compatibility Plan](retire-legacy-canonical-compatibility-plan.md) until fresh v3 snapshots are captured in `Slice 4A`.

### Verification Commands for Slice 3B

```bash
task gen:client
task gen:client:check
task check:contracts
task test:api
task test:database
task test:unit
task agent:boundaries
task prepare -- <slice-3b-changed-paths>
task verify -- <slice-3b-changed-paths>
```

### Kickoff Prompt

```text
Load AGENT.md, .agents/skills/openspec-apply-change/SKILL.md, .agents/skills/openapi-expert/SKILL.md, and .agents/skills/dotnet-dev/SKILL.md. First read docs/design/plans/schema-org-recipe-v3-plan.md and openspec/changes/schema-org-recipe-v3/ (proposal.md, design.md, specs/, tasks.md) via read_file.

Execute Slice 3B (W3.4, W3.5) from docs/design/plans/schema-org-recipe-v3-plan.md and the corresponding Phase 4 tasks in openspec/changes/schema-org-recipe-v3/tasks.md using strict contract-first Red -> Green -> Refactor TDD:
1. Boundary 3 Zero-PII / Zero-AI Library Export & .txt wfs-share v2 Envelope (preserve .txt / text/plain extension for Android SMS/Messenger native share targets):
   - Update OpenAPI partials under specs/openapi/ first, run task gen:client, and update stateful mock handlers/builders in pwa/e2e/mock-api/ in the same slice.
   - Extract a cohesive portable-envelope builder/validator (avoiding file-size cap growth in RecipeLibraryExportService.cs / RecipeShareBundleService.cs and adding zero `= null` service ctors) and wire it across RecipeLibraryExportService, RecipeLibraryImportService, RecipeShareBundleService, and RecipeShareBundleSerializer.
   - Encapsulate compliant Boundary 1 recipe.json, PII-scrubbed metadata (scrub addedBy, private household notes, rating, lastCookedDate, and rotation_*), and 100% of AI artifacts (step bindings/projections, food-vocabulary links, descriptions, classifications, search.index.json embeddings, hero.webp, and read-only original/*).
   - Prove in PostgreSQL integration tests that importing an exported archive or .txt wfs-share v2 bundle into a clean DB performs ZERO Gemini chat/embedding calls and leaks ZERO household PII.
2. Recovery & Demo Dispositions:
   - Update RecoverySnapshotReader, RecoverySnapshotStager, RecoverySnapshotService, RecoveryDemoBaselineCoordinator, and WorkflowProcessorHistoryFormatter for the v3 schema and 2-pass processor history without re-introducing canonical_* tokens.
   - Prove exact online recovery snapshot round-trip and Demo Mode baseline parity in Postgres integration tests.

Verify with task gen:client:check, task check:contracts, task test:api, task test:database, task test:unit, task agent:boundaries, task prepare -- <changed-paths>, and task verify -- <changed-paths>. Mark completed tasks [x] in openspec/changes/schema-org-recipe-v3/tasks.md and mark Slice 3B [x] in docs/design/plans/schema-org-recipe-v3-plan.md with the verification summary.
```

---

## Ready-to-Execute Brief: Slice 3C — PWA UX: Cook's Mode & `RecipeDetailSheet` Step Cues + All 4 Live UI/A11y Bug Fixes (`W3.6`, `W3.7`)

> **Why this matters (Human context):** Brings verified step cues into the kitchen across phones, tablets, and `RecipeDetailSheet` while fixing four real-world trust and accessibility defects (`Decisions 2 & 5` Option A): missing honesty notices when steps cannot scale, unreadable `1.01:1` grayscale contrast in Step-by-step Cook's Mode, duplicate `"Instructions"` section headers, and cramped 3–4 row ingredient peek sheets on `320px` phones.

### Scope

1. **`W3.6` · OpenAPI Projection Cues & Cook's Mode / `RecipeDetailSheet` Parity**
   - **Owner:** `specs/openapi/schemas/recipes.yaml`, `specs/openapi/schemas/schedule.yaml` (if wire DTOs add active-step ingredient correlation or Gate-3 cue fields -> `task gen:client`), `pwa/e2e/mock-api/`, `pwa/src/components/planner/cooks-mode/CooksModeAllStepsView.tsx`, `pwa/src/components/planner/cooks-mode/CooksModeStepByStepView.tsx`, `pwa/src/components/recipes/detail/RecipeInstructionsSection.tsx`
   - **Current:** Step projections lack v3 active-step ingredient correlation and `RecipeDetailSheet` drops projected highlight spans.
   - **Target:** Render projected step cues consistently across `< md` Step-by-step, `md+` Open Cookbook Spread, and `RecipeDetailSheet` (dated & `2 / 4 / 6` portion previews); keep `⇄ Original` (`CooksModeAmountsPill`) instant (`0 ms`); and ensure `Edit` always edits untouched `originalText` (`editableInstruction`).
2. **`W3.7` · All 4 Live UI & Accessibility Bug Fixes + Mid-Scroll Pin Guard**
   - **Bug 1 (`RecipeInstructionsSection.tsx` honesty notice & span rendering):**
     - **Owner:** `pwa/src/components/recipes/detail/RecipeInstructionsSection.tsx` (lines 37–53, 239–248)
     - **Current:** `data-testid="recipe-instruction-limitation"` checks `!projectedSteps` instead of `!hasScaledStepSpans` (hiding the `"Ingredients are adjusted; step amounts remain original."` honesty notice whenever `instructionProjection` exists with zero `scaled` spans), and lines 239–247 call plain `formatCookingInstruction` instead of `sliceStepParagraphsWithSpans`.
     - **Target:** Gate the honesty notice on `!hasScaledStepSpans` whenever `displayedProjection.factor !== 1` and at least one ingredient line scaled, and render projected/original spans via `sliceStepParagraphsWithSpans` in both dated and `2 / 4 / 6` preview views.
   - **Bug 2 (`CooksModeStepByStepView.tsx` WCAG 1.4.1 / `1.01:1` grayscale & AAA underline contrast):**
     - **Owner:** `pwa/src/components/planner/cooks-mode/CooksModeStepByStepView.tsx` (lines 112–144), plus shared span token alignment in `CooksModeAllStepsView.tsx` and `RecipeInstructionsSection.tsx`
     - **Current:** `CooksModeStepByStepView.tsx` sets step prose to `font-bold text-ink-muted` (`#6E645B`) while `scaled` spans render `font-semibold text-hearth-ink underline decoration-hearth-line` (`#A44A37`)—a lighter weight (`600` inside `700`), a `~1.01:1` grayscale luminance ratio violating WCAG 1.4.1, and a `decoration-hearth-line` underline failing High Contrast AAA.
     - **Target:** Render step prose in `text-ink-body` (`font-normal` / `font-medium`) and `scaled` spans in `font-bold text-hearth-ink underline decoration-current decoration-2 underline-offset-4` (`unscaled` spans in `font-bold text-ink-body`) so cues stand out by weight, underline, and contrast in both Standard `aa` and High Contrast `aaa`.
   - **Bug 3 (`stepParser.ts` generic section-name filter in `projectedCookingSteps`):**
     - **Owner:** `pwa/src/lib/cooking/stepParser.ts` (lines 28–38, 129–163)
     - **Current:** `parseRecipeSteps` filters `GENERIC_SECTION_NAMES` (`preparation`, `instructions`, `steps`, `directions`, `method`, `préparation`, `étapes`), but `projectedCookingSteps` (line 140) passes `sectionTitle: section.name ?? undefined` unfiltered, rendering redundant `Instructions` subheaders whenever projection data loads.
     - **Target:** Apply the shared `GENERIC_SECTION_NAMES` filter inside `projectedCookingSteps` so generic section titles are suppressed identically in projected and unprojected modes.
   - **Bug 4 (`CooksModeIngredientsSheet.tsx` `320px` 7–8 row density, no stagger, flat step-grouped alphabetical list + `useProjectionInvalidationProbe.ts` mid-scroll pin guard):**
     - **Owner:** `pwa/src/components/planner/cooks-mode/CooksModeIngredientsSheet.tsx`, `pwa/src/components/planner/cooks-mode/CooksModeIngredientsPrep.tsx`, `pwa/src/components/planner/cooks-mode/useProjectionInvalidationProbe.ts`
     - **Current:** Tall row padding and `framer-motion` stagger show only 3–4 rows on a `320px` screen with no step-grouped organization; `useProjectionInvalidationProbe.ts` (line 74) only checks `instructionScrollRef.current?.scrollTop`, missing document/container scroll states where background invalidations can shift step text mid-read.
     - **Target:** Flat hairline list geometry in `CooksModeIngredientsSheet` / `CooksModeIngredientsPrep` (no red row fills, no boxed row cards or per-row pill buttons) so `320px` shows `7–8` rows cleanly (keeping `>= 48px` hit targets and `>= 12px` type) with zero stagger lag; group ingredients under plain step name headers (`1. Sear chicken`, `2. Roast with garlic`) sorted alphabetically within each group on `< md` and `md+` Spread, checking items off as you cook without striking through (`line-through`) or dimming the text; and harden `useProjectionInvalidationProbe.ts` so any non-zero scroll or active step progress pins the current projection behind the explicit refresh banner rather than shifting layout mid-scroll.

### Verification Commands for Slice 3C

```bash
task gen:client:check
task check:contracts
task test:unit
task typecheck
task lint:pwa
WFS_PWA_PORT=3123 WFS_ISOLATED_RUNNER=1 task check:push:pwa SUITES='tonight planning recipes'
task prepare -- <slice-3c-changed-paths>
task verify -- <slice-3c-changed-paths>
```

### Kickoff Prompt

```text
Load AGENT.md, .agents/skills/openspec-apply-change/SKILL.md, .agents/skills/designer/SKILL.md, .agents/skills/modern-web-guidance/SKILL.md, .agents/skills/openapi-expert/SKILL.md, and .agents/skills/nextjs-dev/SKILL.md. First read docs/design/plans/schema-org-recipe-v3-plan.md, openspec/changes/schema-org-recipe-v3/ (design.md, specs/, tasks.md), and docs/design/visual-language/designs/cooks-mode-suite.svg via read_file.

Execute Slice 3C (W3.6, W3.7) from docs/design/plans/schema-org-recipe-v3-plan.md and the corresponding Phase 5 tasks in openspec/changes/schema-org-recipe-v3/tasks.md using strict contract-first Red -> Green -> Refactor TDD:
1. OpenAPI & Mock Parity: If wire DTOs under specs/openapi/ need active-step ingredient correlation or v3 step-cue fields, update the domain partials first, run task gen:client, and update stateful handlers/builders in pwa/e2e/mock-api/ (using valid GUID MOCK_IDS) in the same slice. Also ensure mock PATCH /api/recipes/{id} aligns with 409 upgradeRequired rules per retired-format-removal-plan.md R3 if touched.
2. Step Cues Across Cook's Mode & RecipeDetailSheet: Wire projected step cues across CooksModeAllStepsView.tsx, CooksModeStepByStepView.tsx, and RecipeInstructionsSection.tsx so ⇄ Original toggles in 0ms and Edit always edits untouched originalText.
3. Fix All 4 Live UI & Accessibility Bugs + Mid-Scroll Pin Guard:
   - (a) RecipeInstructionsSection.tsx: show data-testid="recipe-instruction-limitation" on !hasScaledStepSpans (whenever factor !== 1 and ingredient lines scaled, even when projectedSteps exists with zero scaled spans) and render spans via sliceStepParagraphsWithSpans in dated and 2/4/6 preview views.
   - (b) CooksModeStepByStepView.tsx (and span class parity in CooksModeAllStepsView.tsx / RecipeInstructionsSection.tsx): fix the 1.01:1 WCAG 1.4.1 grayscale contrast defect by rendering step prose in text-ink-body (font-normal/font-medium) and scaled spans in font-bold text-hearth-ink underline decoration-current decoration-2 underline-offset-4 so cues pass Standard AA and High Contrast AAA.
   - (c) stepParser.ts: apply GENERIC_SECTION_NAMES filtering in projectedCookingSteps matching parseRecipeSteps so generic headers (Instructions, Steps, Étapes, Préparation, etc.) never render redundant subheaders.
   - (d) CooksModeIngredientsSheet.tsx & CooksModeIngredientsPrep.tsx: achieve 320px 7–8 row flat step-grouped alphabetical list (>= 48px touch targets, >= 12px type, zero stagger animation, plain step name headers, no red fills or per-row pill buttons, check off without line-through strikethrough) on < md and md+ Spread; harden useProjectionInvalidationProbe.ts mid-scroll pin guard so SSE invalidations never jump step layout while scrolled.
4. Cover every behavior and bug fix with red->green Vitest unit tests and Playwright E2E specs running assertCookbookVisualA11y for both contrastLevel: 'aa' and contrastLevel: 'aaa' plus 320px EN/FR 200% text-zoom reflow.

Verify with task gen:client:check, task check:contracts, task test:unit, task typecheck, task lint:pwa, WFS_PWA_PORT=3123 WFS_ISOLATED_RUNNER=1 task check:push:pwa SUITES='tonight planning recipes', task prepare -- <changed-paths>, and task verify -- <changed-paths>. Mark completed tasks [x] in openspec/changes/schema-org-recipe-v3/tasks.md and mark Slice 3C [x] in docs/design/plans/schema-org-recipe-v3-plan.md with the verification summary.
```

---

## [x] Ready-to-Execute Brief: Slice 4A — Pre-Flight Backup, In-Place 282-Recipe ID-Preserving Re-Import & `task seed` Parity Proof (`W4.1`, `W4.2`)

> **Why this matters (Human context):** Upgrades all `282` real family recipes (`143` FR, `139` EN) to Schema.org v3 so scaled step cues, clean grocery nouns, and zero-AI sharing work across the entire household collection today—while proving mathematically that zero `original/*` photos/PDFs/HTML files were touched and 100% of recipe UUIDs, calendar plans, supper dishes, votes, ratings, and family notes survived (`Decision 6` Option A).

### Scope

1. **`W4.1` · Pre-Flight Safety Backup, `original/*` SHA-256 Baseline & Relational History Manifest**
   - **Owner:** Local operator backup artifacts + `data/app/recipes/*` verification manifest (recorded in conversation `scratch/` and summarized in `Slice 4A` completion notes)
   - **Current:** `282` undeleted recipes (`269` with `original/*` photo/PDF/HTML captures; `13` `isSynthesized: true` text-only recipes) store v2 `recipe.json` without `HowToDirection` bindings or clean `HowToSupply.name` separation.
   - **Target:** Before mutating a single row or file:
     1. Run `task db:backup` and archive a timestamped snapshot of `data/app/recipes/*/recipe.{json,info}`.
     2. Compute and save a SHA-256 manifest of every file inside `data/app/recipes/*/original/*` (`0..N.jpg`, `source.pdf`, `content.html`).
     3. Record exact baseline row counts, `recipe.id` UUID sets, and per-recipe FK/column checksums across `recipes` (`id`, `rating`, `notes`, `added_by`, `last_cooked_date`, `finished_dish_index`, `is_discoverable`, `is_synthesized`, `rotation_human_off`, `rotation_source`, `cooked_suppressed`), `calendar_events`, `supper_dishes`, `recipe_votes`, and `recipe_matches`.
2. **`W4.2` · In-Place 282-Recipe ID-Preserving Upgrade, `0 ms` `task seed` Round-Trip & Fresh v3 Baselines**
   - **Owner:** `data/app/recipes/*/recipe.json`, PostgreSQL `recipes` + v3 app-optimized tables, exact recovery snapshot, and demo baseline
   - **Current:** No recipe on disk uses the v3 `https://schema.org/Recipe` JSON-LD structure.
   - **Target:**
     1. Execute the ID-preserving in-place re-import/upgrade across all `282` undeleted recipes: `269` re-extracted from read-only `original/*` assets + `13` `isSynthesized: true` upgraded via the v3 text/synthesis step-binding path from their existing `recipe.json` text (never inventing fake photos or altering `original/*`).
     2. Verify **five hard post-migration invariants**:
        - `282 / 282` `data/app/recipes/<id>/recipe.json` files pass strict Boundary 1 Schema.org JSON-LD validation.
        - `100%` of `data/app/recipes/*/original/*` SHA-256 checksums match the pre-flight manifest (`0` modified, `0` deleted, `0` added).
        - `100%` identical `recipe.id` (`Guid`) set and `100%` before/after FK and column parity across `calendar_events`, `supper_dishes`, `recipe_votes`, `recipe_matches`, `rating`, `notes`, `added_by`, `last_cooked_date`, `finished_dish_index`, `is_discoverable`, and `rotation_*`.
        - `task seed` (`POST /api/management/sync/from-disk`) rebuilds Postgres cleanly from disk in `0 ms` with **zero AI calls** and zero GUID drift.
        - Capture a fresh post-v3 exact recovery snapshot, demo baseline, and `sync/to-disk` export (satisfying the pre-flight gate for `Slice 4B` and [Retire Legacy `canonical_*` Compatibility Plan](retire-legacy-canonical-compatibility-plan.md)).

### Verification Commands for Slice 4A

```bash
task db:backup
task seed
task test:database
```

### Kickoff Prompt

```text
/goal Load AGENT.md, .agents/skills/openspec-apply-change/SKILL.md, .agents/skills/database/SKILL.md, and .agents/skills/dotnet-dev/SKILL.md. First read docs/design/plans/schema-org-recipe-v3-plan.md, openspec/changes/schema-org-recipe-v3/tasks.md (confirm Slices 3A, 3B, and 3C are complete), and /Users/alex/.gemini/antigravity/brain/d42e7a21-3de3-4a75-b230-7f2b29dc220b/schema-org-transformation-handoff.md via read_file.

Execute Slice 4A (W4.1, W4.2) from docs/design/plans/schema-org-recipe-v3-plan.md:
1. Pre-Flight Safety Backup & Baseline Checksums (MANDATORY FIRST STEP):
   - Run task db:backup and archive a timestamped pre-migration backup of data/app/recipes/*/recipe.{json,info}.
   - Compute and record SHA-256 checksums for every file under data/app/recipes/*/original/* (0..N.jpg, source.pdf, content.html).
   - Record exact baseline row counts, recipe.id UUID sets, and per-recipe checksums for calendar_events, supper_dishes, recipe_votes, recipe_matches, rating, notes, added_by, last_cooked_date, finished_dish_index, is_discoverable, is_synthesized, and rotation_*.
2. In-Place 282-Recipe ID-Preserving Re-Import:
   - Upgrade all 282 undeleted recipes in-place: re-extract the 269 original/*-backed recipes from their read-only original/* assets and upgrade the 13 isSynthesized: true text-only recipes via the v3 text/synthesis step-binding processor from their existing recipe.json text.
   - Preserve 100% of recipe.id UUIDs and personal recipe.info metadata.
3. Hard Post-Migration Proofs & Fresh v3 Snapshot Capture:
   - Prove 282 / 282 data/app/recipes/<id>/recipe.json files pass strict Boundary 1 https://schema.org/Recipe JSON-LD validation.
   - Re-verify 100% of data/app/recipes/*/original/* SHA-256 hashes match the pre-flight manifest (zero files modified or deleted).
   - Prove 100% before/after parity across recipes.id, calendar_events, supper_dishes, recipe_votes, recipe_matches, rating, notes, added_by, last_cooked_date, finished_dish_index, is_discoverable, and rotation_*.
   - Execute task seed (POST /api/management/sync/from-disk) and prove Postgres rebuilds cleanly from disk in 0 ms with zero AI calls and zero GUID churn.
   - Capture a fresh post-v3 exact recovery snapshot, demo baseline, and sync/to-disk export, and run task test:database.

Record the before/after parity counts and checksum verification summary in openspec/changes/schema-org-recipe-v3/tasks.md and mark Slice 4A [x] in docs/design/plans/schema-org-recipe-v3-plan.md.
```

---

## [x] Ready-to-Execute Brief: Slice 4B — Ruthless Dead-Code Purge, Sibling Plan Reconciliation, Full `task verify` & Archive (`W4.3`, `W4.4`)

> **Why this matters (Human context):** Leaves the codebase smaller, cleaner, and faster for both humans and future agents by deleting `~2,300+` lines of obsolete regex parsers, synthetic tests, duplicate JSONB columns, and transitional format shims—reconciling cleanly with both sibling retirement plans before running full production verification and archiving the completed change. **Pre-flight gate:** Do **not** start `Slice 4B` until `Slice 4A` is marked `[x]` with 282/282 parity and fresh post-v3 snapshots captured.

### Scope

1. **`W4.3` · Ruthless Dead-Code & Legacy Artifact Purge (Reconciled With Sibling Plans)**
   - **Delete `CookingStepRelationships` (`736` LoC) & Synthetic Regex Tests (`~1,600` LoC):**
     - `api/src/RecipeApi/Services/CookingStepRelationships/CookingStepClauseParser.cs`
     - `api/src/RecipeApi/Services/CookingStepRelationships/CookingStepPerItemDiscovery.cs`
     - `api/src/RecipeApi/Services/CookingStepRelationships/CookingStepRelationshipModels.cs`
     - `api/src/RecipeApi/Services/CookingStepRelationships/CookingStepRelationshipProducer.cs`
     - `api/src/RecipeApi/Services/CookingStepRelationships/CookingStepRelationshipValidator.cs`
     - `api/src/RecipeApi/Services/CookingStepRelationships/CookingStepRemainderDiscovery.cs`
     - Corresponding synthetic single-clause regex tests under `api/src/RecipeApi.Tests/`.
   - **Drop Redundant `recipes.ingredients` JSONB Duplication & Retired Backup/Share Shims:**
     - Remove redundant `recipes.ingredients` JSONB duplication across `api/database/schema.d/`, `api/database/compatibility.d/` (`task db:bundle` + `task migrate`), `api/src/RecipeApi/Models/Recipe.cs`, `api/src/RecipeApi/Data/Configurations/RecipeConfigurations.cs`, and `api/src/RecipeApi/Services/Recipes/RecipeMapper.cs`.
     - Remove `RetiredRecipeBackupFields` and legacy raw-metadata backup shims in `api/src/RecipeApi/Services/Management/ManagementSharedHelpers.cs`.
     - Remove v1 lossy share flattening in `api/src/RecipeApi/Services/Recipes/RecipeShareBundleSerializer.cs`.
   - **Reconcile With [Retired Format Removal Plan](../design/plans/retired-format-removal-plan.md):**
     - If `retired-format-removal-plan.md` `Slice 1A (R1)` has not yet run, absorb `R1`: delete `api/src/RecipeApi/Workflows/recipe-format-migration.yaml`, `api/src/RecipeApi/Services/Processors/MigrateRecipeFormatProcessor.cs`, `api/src/RecipeApi/Services/Recipes/RecipeFormatMigrator.cs`, its migration test files (moving any non-migration assertions first), DI registrations in `WorkflowServiceCollectionExtensions.cs` / `RecipeServiceCollectionExtensions.cs`, `api/src/RestClient/07-workflow.rest` block C4, and `docs/operations/recipe-format-migration.md` (plus its link in `docs/operations/recovery-exports.md`), and rewrite `CanonicalIngredientConversionPostgresTests.cs` arrange helpers to seed v3 content directly. Update `retired-format-removal-plan.md` checkboxes/notes (or archive it if all slices are resolved).
   - **Reconcile With [Retire Legacy `canonical_*` Compatibility Plan](retire-legacy-canonical-compatibility-plan.md):**
     - With fresh v3 snapshots and demo baselines captured in `Slice 4A`, confirm with the operator whether all target deployments have migrated past `canonical_*`; if confirmed and `W1.1` / `W1.2` are still open, fold `W1.1` (`100-recipe-content.sql` `canonical_*` rename block) and `W1.2` (`RecoverySnapshotReader.cs` / `RecoverySnapshotStager.cs` `canonical_*` fallback branches) and archive `retire-legacy-canonical-compatibility-plan.md`.
2. **`W4.4` · Full Gate Verification, OpenSpec Archive & Plan Archive**
   - **Owner:** `openspec/changes/schema-org-recipe-v3/` -> `openspec/changes/archive/`, `openspec/specs/`, `docs/design/plans/schema-org-recipe-v3-plan.md` & `docs/design/plans/schema-org-recipe-v3-experiment-results.md` -> `docs/archive/`, [docs/README.md](../README.md)
   - **Target:** `npm --prefix pwa run deadcode` (`knip`), `task lint`, `task agent:boundaries`, `task test:database`, `task check:push`, and full `task verify` pass 100%; delta specs sync cleanly into `openspec/specs/` and `openspec/changes/schema-org-recipe-v3/` archives via `openspec-archive-change`; completed plan files move from `docs/design/plans/` to `docs/archive/` with `docs/README.md` updated.

### Verification Commands for Slice 4B

```bash
task db:bundle
task migrate
npm --prefix pwa run deadcode
task prepare -- <all-slice-4b-changed-paths>
task lint
task agent:boundaries
task test:database
task verify -- <all-slice-4b-changed-paths>
task check:push
```

### Kickoff Prompt

```text
/goal Load AGENT.md, .agents/skills/openspec-apply-change/SKILL.md, .agents/skills/openspec-archive-change/SKILL.md, and .agents/skills/tech-debt/SKILL.md. First read via read_file:
1. docs/design/plans/schema-org-recipe-v3-plan.md (STOP immediately if Slice 4A is not marked [x] with verified 282/282 parity and fresh v3 snapshots)
2. docs/design/plans/retired-format-removal-plan.md
3. docs/design/plans/retire-legacy-canonical-compatibility-plan.md
4. openspec/changes/schema-org-recipe-v3/tasks.md

Execute Slice 4B (W4.3, W4.4) from docs/design/plans/schema-org-recipe-v3-plan.md:
1. Ruthless Dead-Code & Legacy Artifact Purge:
   - Delete api/src/RecipeApi/Services/CookingStepRelationships/* (736 LoC) and all synthetic single-clause regex tests (~1,600 LoC).
   - Remove redundant recipes.ingredients JSONB duplication across api/database/schema.d/, api/database/compatibility.d/ (run task db:bundle + task migrate), EF mappings, and RecipeMapper.cs.
   - Remove RetiredRecipeBackupFields and raw-metadata backup shims in ManagementSharedHelpers.cs, and remove v1 lossy share flattening in RecipeShareBundleSerializer.cs.
   - Reconcile with docs/design/plans/retired-format-removal-plan.md: if Slice 1A (R1) has not run yet, delete recipe-format-migration.yaml, MigrateRecipeFormatProcessor.cs, RecipeFormatMigrator.cs, its migration tests (preserving any non-migration assertions), DI registrations, 07-workflow.rest block C4, and docs/operations/recipe-format-migration.md, and update CanonicalIngredientConversionPostgresTests.cs arrange steps to seed v3 content directly.
   - Reconcile with docs/design/plans/retire-legacy-canonical-compatibility-plan.md: if all target deployments have migrated and fresh v3 snapshots/demo baselines from Slice 4A are in place, fold W1.1 and W1.2 (or confirm their completion status) so zero canonical_* shims remain.
2. Full Gate Verification:
   - Run npm --prefix pwa run deadcode, task prepare -- <changed-paths>, task lint, task agent:boundaries, task test:database, full task verify -- <changed-paths>, and task check:push. Every required check must be passed (zero failed, zero unacknowledged blocked live/DB checks).
3. OpenSpec & Plan Archive:
   - Sync delta specs and archive openspec/changes/schema-org-recipe-v3/ using openspec-archive-change (task spec:check).
   - Mark Slice 4B [x] with the final verification summary, move docs/design/plans/schema-org-recipe-v3-plan.md and docs/design/plans/schema-org-recipe-v3-experiment-results.md to docs/archive/ (updating relative links and docs/README.md), and run a final task verify on the archived docs and spec files.
```

> **Verification Summary (Slice 4B):** Completed `5.1` (`Services/CookingStepRelationships/*` + 4 synthetic regex test files deleted; `recipes.ingredients` JSONB column/EF/mapper duplication dropped; `RetiredRecipeBackupFields` and v1 share flattening removed), `5.2` (reconciled `R1` from `retired-format-removal-plan.md` and `W1.1`/`W1.2` from `retire-legacy-canonical-compatibility-plan.md`, preserving non-migration assertions in `MaintenanceCommandPruningTests.cs` and `StructuredRecipeContentStoreRepairTests.cs`), and `5.3`: `task db:bundle`, `task migrate` (`282/282` v3 recipes intact, `recipes.ingredients` dropped), `test_structured_migration` OK, `npm --prefix pwa run deadcode` (`0` issues), `task lint` (`0` errors), `task agent:boundaries` clean, `task test:api` (`2277/2277` passed, `0` failed, `0` skipped), `task test:database` (`446/446` passed, `0` skipped), `task test:agent` (`379` Python + `35` JS passed), `task check:push:api` (`2277/2277` Release), `task check:push:pwa` (`125/125` Playwright E2E), `task test:smoke -- --isolated` passed, `task verify` passed (`292/292` impacted E2E, `2277/2277` API, `446/446` DB, `0` failed, `0` skipped), and OpenSpec change synced to `openspec/specs/` and archived to `openspec/changes/archive/2026-12-15-schema-org-recipe-v3/` (`task spec:check` `42/42`).

---

## Design SVG Coverage & Harness Backlog

- **Boards Updated in `Slice 2A` (`0` errors, `0` `--strict-caps` warnings, `0` ratcheted legacy errors required):**
  - [cooks-mode-suite.svg](../design/visual-language/designs/cooks-mode-suite.svg) — Add Gate-3-validated step-cue typography (`text-ink-body` prose + `font-bold text-hearth-ink underline decoration-current`), `< md` `320px` (`200%` EN/FR) Step-by-step and `md+` Spread parity, `320px` 7–8 row flat step-grouped alphabetical `CooksModeIngredientsSheet` (step name headers, no red fills or per-row pill buttons), `⇄ Original` `0 ms` toggle, `Edit` untouched `originalText`, and `RecipeDetailSheet` instruction-projection + `!hasScaledStepSpans` honesty-notice callout.
  - [cooks-mode-journeys.svg](../design/visual-language/designs/cooks-mode-journeys.svg) — Update end-to-end cooking journeys for portion-scaled inline cues, mid-scroll SSE invalidation pin notice (`useProjectionInvalidationProbe`), zero-trust unscaled fallback honesty, and `⇄ Original` / `Edit` transitions.
- **Missing Boards:** None (Schema.org disk/DB/portability boundaries have no new standalone route; existing Capture/Share and Recipe Detail flows reuse established surfaces).
- **Stale / Ratcheted Boards (`task design:stale`, `task design:check -- --strict-caps`):**
  - `task design:stale` currently reports `0` stale boards.
  - `cooks-mode-suite.svg` and `cooks-mode-journeys.svg` currently have `0` errors, `0` `--strict-caps` warnings, and `0` ratcheted legacy errors (`Slice 2A` must preserve `0 / 0 / 0`).
  - [recipe-detail-sheet-suite.svg](../design/visual-language/designs/recipe-detail-sheet-suite.svg) currently carries `0` warnings and `9` ratcheted legacy errors; `Slice 2A` documents `RecipeDetailSheet` step-cue parity in `cooks-mode-suite.svg` (and if `recipe-detail-sheet-suite.svg` is touched directly, its ratcheted count may only shrink, never grow).

---

## Deferred / Rethink & Already Executed

### Hold / Defer (Unlocked by v3 Schema Hooks, Out of Scope for This Plan)

- **`F1` One-Tap Step Timers (`Hold`):** `HowToDirection.performTime` (`PT12M`) is extracted and persisted in v3 so future Cook's Mode timers require zero re-extraction, but interactive countdown timer chrome is intentionally deferred to keep `Slice 3C` focused on reading clarity and accessibility.
- **`F2` Ingredient-Constrained Portion Scaling ("I only have 300 g of chicken") (`Hold`):** Enabled downstream by v3 rational `QuantitativeValue` + `HowToDirection` conservation math, but requires its own UX discovery and SVG exploration.
- **`F3` Multi-Dish Parallel Prep & Oven Pacing (`Hold`):** Enabled by `prepTime`, `cookTime`, `HowToTool[]`, and `HowToDirection.performTime`, deferred until single-recipe step cues ship across all 282 household recipes.
- **`F4` Direct Third-Party Schema.org Recipe File Drop-In UI (`Hold`):** Boundary 1 guarantees WFS `recipe.json` files are standard `https://schema.org/Recipe` JSON-LD for external tools; richer inbound third-party JSON-LD file import UX beyond existing URL capture and `.txt` `wfs-share` v2 is deferred.

### Already Executed (Do Not Relitigate)

- **Empirical 282-Recipe Corpus Audit Completed:** Verified `282` undeleted recipes (`143` FR, `139` EN; `1,574` steps; `269` `original/*` photo/PDF/HTML captures + `13` `isSynthesized`), diagnosed why `0 / 282` bind under `CookingStepClauseParser.cs`, quantified why lexical matching (`48.6%` miss rate, `33.7%` head-noun collisions, `87.4%` pan-dump risk) and untouched-prose pill chips (`30.6%` conflicting prose numbers) fail, and verified the 24-recipe stratified golden slice UUIDs.
- **Core `canonical_*` -> `structured_*` Codebase Rename Completed:** Application code, EF mappings, math/grocery helpers, and `docs/generated/route-map.md` already use `structured_content` / `structured_recipe_operations` (tracked to final shim retirement in [Retire Legacy `canonical_*` Compatibility Plan](retire-legacy-canonical-compatibility-plan.md)).
- **Manual v1->v2 Format Migration Isolation Completed:** Legacy startup migration and legacy raw-array recipe editing were already removed from the API and PWA (tracked to final workflow deletion in [Retired Format Removal Plan](../design/plans/retired-format-removal-plan.md) and superseded in `Slice 4B`).
