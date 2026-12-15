# Proposal

## Why

At the stove with one hand occupied and divided attention, Cook's Mode (`pwa/src/components/planner/CooksMode.tsx`) currently loses to scrolling the Recipe Detail Sheet (`pwa/src/components/recipes/RecipeDetailSheet.tsx`) in two observed ways:

1. **Ingredients and steps are mutually exclusive screens:** On tablet/desktop (`md+`), 40% of the screen holds only the static dish photo while Ingredients and Steps remain walled apart; on mobile (`< md`), Step-by-step mode has no Ingredients shortcut (forcing repeated `Back` taps that overwrite `cookProgress`), All-steps swaps the entire viewport, and checked ingredients (`gatheredByRecipe`) live in ephemeral component state that resets on exit.
2. **Step scaling honesty is broken and opaque:** `projectedCookingSteps` (`pwa/src/lib/cooking/stepParser.ts`) treats any non-null `instructionProjection.sections` array as projected steps even when `validatedUses === 0`, suppressing the unscaled-step notice (`CooksModeContextBanners.tsx`) and showing a no-op `⇄ Original` pill on unscaled steps. When steps _are_ scaled, flat step text gives no visual cue distinguishing scaled amounts from unscaled bound ingredients, making distracted cooks either distrust the numbers or overlook unscaled ingredients.

## Outcome and Scope

Make Cook's Mode clearly better than scrolling `RecipeDetailSheet` for getting supper done—while preserving the cookbook warmth of seeing the finished dish photo as a visual cooking guide, keeping `All steps` as default (`Step by step` retained), and leaving `View Original` behavior unchanged for now.

**In scope (this slice):**

- **iPad / Desktop (`md+`) Open Cookbook Spread:** Left column shows the finished dish photo card at top above the independently scrollable, checkable Ingredients list (`Ingredients · N portions`, `⇄ Original` / `⇄ Planned` pill, ready count); right column shows Steps (`All steps` or `Step by step`), header controls (`Steps | All` labeled toggle, `Dishes · N`, `Flag`, `Close`), progress bar, and completion footer—eliminating the separate Prep gate on `md+`.
- **Mobile (`< md`) Prep-First + Thumb-Zone `Ingredients` Peek Sheet:** Keep mobile Prep-first entry (`Ingredients` → `Let's Cook`) and the slim dish photo header; add a thumb-zone footer `Ingredients · X/Y` trigger in _both_ `All steps` and `Step by step` (using a `320px` EN/FR-safe `‹ | Ingredients · X/Y | Next ›` row in Step-by-step) that opens a peekable bottom sheet over the dimmed active step without resetting `cookProgress`.
- **Persisted ingredient checks & labeled view toggle:** Persist checked ingredients (`cookGathered`) alongside `cookProgress` in `pwa/src/store/plannerStore.ts`, and render visible concise `Steps` / `All` labels inside the `>= 48 × 48 CSS px` view toggle (matching `docs/design/visual-language/designs/cooks-mode-suite.svg`).
- **P1-B Scaling Honesty & Two-Tier Inline Span Cues:** Fix `validatedUses === 0` detection so unscaled steps show the calm unscaled notice and hide the no-op step toggle pill; extend `InstructionProjectionStepDto` (`specs/openapi/schemas/recipes.yaml`) with additive `projectedSpans` (`start`, `end`, `kind: "scaled" | "unscaled"`) and `originalSpans` (`start`, `end`) so scaled amounts render in bold Hearth ink + soft `2px` Hearth underline (`text-hearth-ink font-semibold underline decoration-hearth-line decoration-2 underline-offset-4`), while unscaled validated spans and `Original`-mode spans render in bold body ink (`font-semibold text-ink-body`, no color change).

**Explicit exclusions (parked for later slices):**

- Expanding deterministic split-ingredient regexes (P2) or adding text-only LLM binding enrichment (P3) for unbound multi-clause prose.
- Changing `View Original` destinations, embedding external URLs, or changing `OriginalPhotosViewer` default page ordering.
- Adding inline ingredient editing inside Cook's Mode.

## What Changes

- **Additive OpenAPI contract change:** Extend `InstructionProjection.sections[].steps[]` in `specs/openapi/schemas/recipes.yaml` with optional `projectedSpans` (`{ start, end, kind: "scaled" | "unscaled" }[]`) and `originalSpans` (`{ start, end }[]`), emitted by `api/src/RecipeApi/Services/Cooking/CookingStepTextProjector.cs`, regenerated via `task gen:client`, and mirrored in `pwa/e2e/mock-api/supper-servings/projection.ts`.
- **Cooking presentation & layout:** Responsive Open Cookbook Spread on `md+` (`Dish photo + scrollable Ingredients` left, `Steps` right) and mobile `< md` Prep-first entry with a peekable footer-triggered Ingredients bottom sheet in both `All steps` and `Step by step`.
- **State & accessibility:** Persist ingredient checks in `pwa/src/store/plannerStore.ts`, restore visible `Steps` / `All` labels on the cooking view toggle, and render two-tier inline typography cues for validated step spans while preserving WCAG 2.2 AA and High Contrast AAA contrast without relying on color alone.
- **Visual design boards:** Paired boards `docs/design/visual-language/designs/cooks-mode-suite.svg` and `docs/design/visual-language/designs/cooks-mode-journeys.svg` are already updated and checked (`task design:check`, 0 errors, 0 warnings).

## Capabilities

### New Capabilities

_(None — all requirements belong to the existing `cooking` capability.)_

### Modified Capabilities

- `cooking`: Update tablet/desktop layout to the Open Cookbook Spread, add mobile thumb-zone peekable Ingredients bottom sheet across both step views, persist ingredient checks in client memory, show visible `Steps` / `All` toggle labels, fix `validatedUses === 0` scaling honesty, and add two-tier inline span cues (`scaled` vs `unscaled` / `Original`) via additive `projectedSpans` / `originalSpans`.

## Impact

- **Specs & visual boards:** `openspec/specs/cooking/spec.md`, `docs/design/visual-language/designs/cooks-mode-suite.svg`, `docs/design/visual-language/designs/cooks-mode-journeys.svg`.
- **OpenAPI & generated client:** `specs/openapi/schemas/recipes.yaml`, bundled `specs/openapi.yaml`, generated `pwa/src/lib/api/generated/models/index.ts`.
- **Backend:** `api/src/RecipeApi/Dto/InstructionProjectionDto.cs`, `api/src/RecipeApi/Services/Cooking/CookingStepTextProjector.cs`, backend unit/integration tests under `api/src/RecipeApi.Tests/`.
- **PWA & E2E mocks:** `pwa/src/store/plannerStore.ts`, `pwa/src/lib/cooking/stepParser.ts`, `pwa/src/components/planner/CooksMode.tsx`, `pwa/src/components/planner/cooks-mode/*`, `pwa/src/locales/{en,fr}/planner.json`, `pwa/e2e/mock-api/supper-servings/projection.ts`, and Cook's Mode unit + Playwright E2E suites.
