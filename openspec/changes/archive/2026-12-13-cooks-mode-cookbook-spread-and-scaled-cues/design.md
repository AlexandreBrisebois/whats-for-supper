# Design

## Context and Existing Ownership

This design implements the approved stove-side boards `docs/design/visual-language/designs/cooks-mode-suite.svg` and `docs/design/visual-language/designs/cooks-mode-journeys.svg` following the problem boundary in `proposal.md`.

**Observed current owners & seams:**

- **OpenAPI & generated models:** `specs/openapi/schemas/recipes.yaml` (`InstructionProjection`), bundled to `specs/openapi.yaml`, Kiota-generated into `pwa/src/lib/api/generated/models/index.ts`.
- **Backend step projection:** `api/src/RecipeApi/Dto/InstructionProjectionDto.cs`, `api/src/RecipeApi/Services/Cooking/CookingStepProjection.cs`, and `api/src/RecipeApi/Services/Cooking/CookingStepTextProjector.cs`. Currently `CookingStepTextProjector.ProjectStep` computes exact replacement spans `(Start, End, Text)` from validated bindings and drops all offset metadata when constructing `InstructionProjectionStepDto(step.Id, step.TextRevision, step.Text, text)`.
- **Stateful E2E mocks:** `pwa/e2e/mock-api/supper-servings/projection.ts` (`cookingProjection` helper) mirrors `InstructionProjection`.
- **Client state:** `pwa/src/store/plannerStore.ts` persists `cookProgress: Record<string, number>`, while `CooksMode.tsx` currently keeps `gatheredByRecipe` in ephemeral `useState` (wiped on unmount).
- **Cook's Mode UI:** `pwa/src/components/planner/CooksMode.tsx` and `pwa/src/components/planner/cooks-mode/` (`CooksModeHeroHeader.tsx`, `CooksModeIngredientsPrep.tsx`, `CooksModeStepByStepView.tsx`, `CooksModeAllStepsView.tsx`, `CooksModeContextBanners.tsx`, `CooksModeFooterControls.tsx`, `CooksModeOverlays.tsx`, `useCooksModeProjection.ts`, `useCooksModeNavigation.ts`), plus `pwa/src/lib/cooking/stepParser.ts`.
- **Bug root cause observed in source:** `projectedCookingSteps` in `pwa/src/lib/cooking/stepParser.ts` returns a non-null array whenever `projection.instructionProjection.sections` is an array—even when `validatedUses === 0` and zero step text changed—causing `useCooksModeProjection.ts` (`canToggleStepOriginalAmounts`) and `CooksModeContextBanners.tsx` (`stepsUnscaled`) to misclassify unscaled v2 recipes as projected.

## Decisions and Tradeoffs

1. **Additive `projectedSpans` + `originalSpans` on `InstructionProjectionStepDto` (P1-B):**
   - **Choice:** Add two optional arrays to `InstructionProjection.sections[].steps[]` in `specs/openapi/schemas/recipes.yaml`:
     - `projectedSpans`: `{ start: integer, end: integer, kind: "scaled" | "unscaled" }[]` (UTF-16 half-open offsets into `text`).
     - `originalSpans`: `{ start: integer, end: integer }[]` (UTF-16 half-open offsets into `originalText`).
   - **Exact offset computation in `CookingStepTextProjector.ProjectStep`:** Because replacements are non-overlapping validated bindings applied in source order, compute shifted `projectedSpans` in a single forward pass over ascending-sorted validated spans (`delta += replacement.Length - (end - start)`):
     - A binding whose rendered text is scaled for a changed target (`target != null && target != content.Servings && row.Scaling != "fixed" && binding.Role is not ("fixed" or "perItem")`, and for `"fraction"` only when an annotation span was replaced) emits `kind: "scaled"` over the replaced span (`annotation` for annotated fractions, parenthesized quantity or full span for remainders, `binding.Span` for whole/absolute).
     - Any validated binding that stays unscaled (`fixed`, `perItem`, unannotated `fraction`, `row.Scaling == "fixed"`, or `target == null || target == content.Servings`) emits `kind: "unscaled"` over its exact span.
     - Every validated binding emits its original UTF-16 span into `originalSpans` (sorted ascending, non-overlapping).
   - **Alternative rejected:** Client-side diffing of `originalText` vs `text` or client regexes for unscaled ingredients. Diffing fails on repeated tokens and cannot locate unscaled `fixed`/`perItem` bindings; client regexes risk false positives in prose.
   - **Preservation boundary:** Existing `text` and `originalText` rendering, paragraph splitting (`formatCookingInstruction`), and inline editing (`editableInstruction` = `originalText`) remain completely unchanged.

2. **Two-tier inline typography for spans (no pill boxes):**
   - **Choice:** Render `kind: "scaled"` spans as `<span className="font-semibold text-hearth-ink underline decoration-hearth-line decoration-2 underline-offset-4">` (5.81:1 AA / 8.61:1 AAA on white; combines hue + weight + underline so it never relies on color alone and never looks like a clickable pill). Render `kind: "unscaled"` spans (and `originalSpans` when `showOriginalAmounts` is true) as `<span className="font-semibold text-ink-body">` (bold body ink, no color change, no underline).
   - **Paragraph splitting compatibility:** Create a small pure helper in `pwa/src/lib/cooking/stepSpans.ts` that splits step text into paragraphs (matching `formatCookingInstruction`) while slicing/rebasing span offsets per paragraph and clamping/dropping any out-of-bounds or overlapping spans defensively.

3. **Responsive Open Cookbook Spread (`md+`) vs. Mobile Prep-First + Peek Sheet (`< md`):**
   - **Choice:** Reuse the existing `stackedLayout = useMediaQuery('(max-width: 767px)')` breakpoint in `CooksMode.tsx`:
     - **`!stackedLayout` (`md+`, Open Cookbook Spread):** Render a two-column split (`md:grid` or `md:flex`):
       - Left column (`md:w-[38%] lg:w-[40%] bg-cream border-r border-chrome-line flex flex-col min-h-0`): top fixed **finished dish photo card** (`h-40 lg:h-48`, `rounded-2xl`, pinned `View Original` top-left when available, dish title at bottom of photo) + independently scrollable `CooksModeIngredientsPrep` below (`Ingredients · N portions`, `⇄ Original` pill, ready count, checkable rows, projection loading/error states).
       - Right column (`flex-1 flex flex-col min-h-0 bg-white`): header bar (`Steps | All` labeled toggle left, `Dishes · N`, `Flag`, `Close` right, plus `Edit` button in Step-by-step), progressbar, context/error banners, independently scrollable steps (`All steps` or `Step by step`), and footer (`Cooked`, or `Back`/`Next`/`Cooked` in Step-by-step with `Back` disabled on Step 1).
       - `isPrepStep` is `false` whenever `!stackedLayout` (no Prep-screen gate on `md+`; if `rawStepProgress === 0`, treat active step as `1` on `md+`).
     - **`stackedLayout` (`< md`, Mobile):** Preserve the slim ~108 px hero header (`View Original` top-left, `Flag` + `X` top-right), Prep-first entry when `cookProgress === 0`, and full-page Prep → `Let's Cook` flow. Once on steps (`!isPrepStep`), both `All steps` and `Step by step` render a thumb-zone footer `Ingredients · X/Y` trigger that opens a new `CooksModeIngredientsSheet` modal bottom sheet (`role="dialog"`, `aria-modal="true"`, `useDialogFocus`, backdrop click + `Escape` + `X` dismiss, returning focus to the footer trigger) without altering `cookProgress` or instruction `scrollTop`.
   - **Step-by-step `320px` EN/FR footer:** On mobile `Step by step`, render `[‹]` (`h-12 w-12 shrink-0`, `aria-label={t('cook.back', 'Back')}`) + `[Ingredients · X/Y]` (`min-h-12 min-w-0 flex-1`) + `[Next › / Cooked]` (`min-h-12 shrink-0 px-5`). This guarantees zero clipping or wrap-cramping at `320 px` in both EN and FR (`Ingrédients · 2/6` + `Suivant ›`).

4. **Persisted ingredient checks in `plannerStore`:**
   - **Choice:** Add `cookGathered: Record<string, Record<string, boolean>>` with `toggleCookGathered(key, ingredientKey)` and `resetCookGathered(key)` to `pwa/src/store/plannerStore.ts`, keyed by the exact same `progressKey` used for `cookProgress` (so dated occurrences, undated recipes, and sibling supper dishes stay cleanly isolated). Clear `cookGathered[progressKey]` alongside `cookProgress[progressKey]` when a dish completes.

5. **Fix `validatedUses === 0` scaling honesty:**
   - **Choice:** In `pwa/src/components/planner/cooks-mode/useCooksModeProjection.ts`, derive `hasScaledStepSpans` from `projection?.instructionProjection` by checking whether any step has a `projectedSpans` item with `kind === 'scaled'` (with safe fallback: if `projectedSpans` is absent from an older fixture, `validatedUses > 0 && step.text !== step.originalText`).
   - Set `canToggleStepOriginalAmounts = Boolean(ingredientContext && projection && hasScaledStepSpans)` and `stepsUnscaled = Boolean(scaled && !hasScaledStepSpans && !showOriginalAmounts)`.
   - On `md+`, omit `stepAmountsPill` from the right-pane header because the left-pane `Ingredients` header already shows the single unified `⇄ Original` / `⇄ Planned` pill.

## First Observable Slice

Smallest vertical tracer bullet exercising every required seam end-to-end:

1. Update `specs/openapi/schemas/recipes.yaml` (`projectedSpans`, `originalSpans`) and run `task gen:client`.
2. Implement span computation in `CookingStepTextProjector.cs` + `InstructionProjectionDto.cs` with C# unit tests covering scaled, fixed/unscaled, remainder, annotated fraction, and `Original` spans.
3. Mirror `projectedSpans` / `originalSpans` in `pwa/e2e/mock-api/supper-servings/projection.ts`.
4. Render the two-tier spans + fix `validatedUses === 0` honesty in `stepParser.ts`, `stepSpans.ts`, `useCooksModeProjection.ts`, and `CooksMode*` views, then wire `plannerStore.cookGathered`, the `md+` Open Cookbook Spread, mobile `CooksModeIngredientsSheet`, and labeled `Steps | All` toggle.

## State, Concurrency and Recovery

- **Peek sheet vs. overlays:** Opening `CooksModeIngredientsSheet` sets `inert` on the underlying Cook's Mode container (same pattern as `OriginalPhotosViewer`) and restores focus to the footer `Ingredients` trigger on close. Entering step edit hides/disables the footer trigger; active sheet closes if dish switches.
- **Viewport resize across `768 px` (e.g., iPad Split View):** If a cook starts on phone Prep (`cookProgress === 0`) and expands to `md+`, the spread shows Ingredients (left) and Step 1 / All steps (right) seamlessly without discarding checks; shrinking back to `< md` while on steps keeps the exact step and enables the footer peek sheet.
- **Remote quantity updates (SSE):** Existing `useProjectionInvalidationProbe` tracks `gathered` from `plannerStore.cookGathered[progressKey]`, so remote updates still auto-apply before any checks/progress and prompt `Refresh quantities` once checks or step work exist.
- **Honest error states preserved:** Projection failure in the left spread column or peek sheet keeps the full Hearth retry banner + `Show original ingredients` fallback; `View Original` remains completely unchanged.

## Compatibility, Rollout and Reversal

- **Wire compatibility:** `projectedSpans` and `originalSpans` are additive optional fields on `InstructionProjectionStepDto`. Clients ignoring them continue reading `text` and `originalText` unchanged; PWA consumers degrade cleanly when older/minimal mock fixtures omit `projectedSpans`.
- **Reversibility:** Fully self-contained in projection DTO + Cook's Mode UI/store; no database schema migrations or recipe reimports required.

## User Experience

- **Visual & accessibility invariants:**
  - Dual-mode semantic tokens only (`text-hearth-ink`, `decoration-hearth-line`, `text-ink-body`, `bg-cream`, `border-chrome-line`, `bg-sage-50`, `text-garden-ink`, `bg-hearth-fill`).
  - All interactive controls (`Steps`, `All`, `Back`, `Ingredients · X/Y`, `Next`, `Cooked`, `View Original`, `Flag`, `Close`, sheet `X`, `⇄ Original` outer hit area) maintain `>= 48 × 48 CSS px` touch targets and `outline-ink-body` focus rings.
  - Verify Standard AA (`contrastLevel: 'aa'`) and High Contrast AAA (`contrastLevel: 'aaa'`) plus `320 px` EN/FR reflow via `assertCookbookVisualA11y`.
  - Keep `RecipeDetailSheet` untouched (its projection view continues to read `text` cleanly).
