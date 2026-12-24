# Cook’s Mode Journeys

**Status:** Shipped (Era 3 · Schema.org v3 adaptive step cues & detail parity)

| Role                                               | Code owner                                                            |
| -------------------------------------------------- | --------------------------------------------------------------------- |
| Main overlay & state wiring                        | `pwa/src/components/planner/CooksMode.tsx`                            |
| Hero header, view toggle, original/photo/flag      | `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx`       |
| Progress header, pin guard & recovery banners      | `pwa/src/components/planner/cooks-mode/CooksModeContextBanners.tsx`   |
| Footer controls, peek trigger & completion gate    | `pwa/src/components/planner/cooks-mode/CooksModeFooterControls.tsx`   |
| Ingredients prep, step groups & no-steps card      | `pwa/src/components/planner/cooks-mode/CooksModeIngredientsPrep.tsx`  |
| Mobile ingredients peek sheet                      | `pwa/src/components/planner/cooks-mode/CooksModeIngredientsSheet.tsx` |
| Dishes, post-dish, detail, report & photo overlays | `pwa/src/components/planner/cooks-mode/CooksModeOverlays.tsx`         |
| Adaptive step spans & marginalia cues              | `pwa/src/components/cooking/StepCues.tsx`                             |
| EN/FR strings (`cook.*`)                           | `pwa/src/locales/en/planner.json`, `pwa/src/locales/fr/planner.json`  |

## 1 · Primary Cooking & Detail Parity Flow

```mermaid
flowchart LR
  Entry["Detail / Home / Planner entry"] --> Loading["SolarLoader: Getting your kitchen ready..."]
  Loading --> Layout{"Viewport width"}
  Layout -->|"max-width: 767px"| MobilePrep["Stacked layout: Prep ingredients then Steps"]
  Layout -->|"md+ spread"| Spread["Left: Dish guide + step-grouped Ingredients / Right: Steps"]
  MobilePrep --> Peek["Mobile peek sheet: step-grouped alphabetical checklist"]
  Peek --> Store["cookGathered saved in plannerStore"]
  MobilePrep --> Steps["Step by step or All steps view toggle"]
  Spread --> Steps
  Steps --> Cues["Gate-3 adaptive cues: inline scaled bold Hearth + marginalia"]
  Cues --> CompleteBtn{"Assigned projection loaded?"}
  CompleteBtn -->|"No"| Disabled["Cooked button aria-busy and disabled"]
  CompleteBtn -->|"Yes"| Complete["Tap Cooked"]
  Complete --> MultiCheck{"Multiple supper dishes?"}
  MultiCheck -->|"No"| Done["Supper's done! celebration -> Home"]
  MultiCheck -->|"Yes"| PostDish["Post-dish sheet: pick remaining dish or Leave for now"]
```

## 2 · 0ms Original Toggle, Untouched Edit & Reference Overlays

```mermaid
flowchart TD
  Active["Active Cook's Mode session"] --> Amounts["Tap Planned / Original pill"]
  Amounts -->|"0ms local swap"| OriginalView["Show baseServings and original text while keeping checkmarks"]
  Active --> Edit["Tap Edit step (schema v2 or v3)"]
  Edit --> EditForm["Load untouched originalText"]
  EditForm -->|"Save"| Revalidate["Save step and revalidate bindings + announce Step saved"]
  EditForm -->|"Cancel"| Active
  Active --> ViewOrig["Tap View Original"]
  ViewOrig -->|"sourceType is url"| ExtUrl["Open sourceUrl in new tab"]
  ViewOrig -->|"saved photos/PDF"| OrigViewer["Open OriginalPhotosViewer modal"]
  Active --> PhotoTap["Tap dish photo"]
  PhotoTap --> HeroViewer["Open HeroPhotoViewer overlay"]
  Active --> FlagTap["Tap Flag button (when canReimport)"]
  FlagTap --> IssueSheet["Open RecipeImportIssueSheet for ingredients or steps"]
  Active --> CloseTap["Tap Close X"]
  CloseTap --> Persist["Close immediately; cookProgress and cookGathered kept"]
```

## 3 · Mid-Scroll Pin Guard & Zero-Trust Recovery

```mermaid
flowchart TD
  Session["Cook's Mode with ingredientContext"] --> Stream["Remote SSE projection update"]
  Stream --> Guard{"User scrolled, sheet open, editing, or past prep?"}
  Guard -->|"No"| AutoApply["Apply updated projection cleanly"]
  Guard -->|"Yes"| StickyBar["Sticky bar: Updated quantities are available. + Refresh quantities"]
  StickyBar -->|"Tap Refresh quantities"| Refresh["Reload projection; preserve checkmarks"]
  Refresh -->|"Failure"| RefreshErr["Alert: Could not confirm updated quantities. Work kept."]

  Session --> ScaledCheck{"scaled and not hasScaledStepSpans?"}
  ScaledCheck -->|"Yes"| Notice["Notice: Ingredients are adjusted; step amounts remain original."]

  Session --> ProjErr{"projectionError?"}
  ProjErr -->|"Yes"| ProjRecover["Retry / Show original ingredients / Recipe details"]

  Session --> ContentErr{"No instructions available"}
  ContentErr -->|"canReimport false + original exists"| CardFallback["CooksModeOriginalCardFallback: Cook from your saved recipe card"]
  ContentErr -->|"contentError or no original"| NoStepsCard["CooksModeNoStepsCard: Retry / Report steps / Recipe details"]

  Session --> UncertainWrite{"preparationReview set?"}
  UncertainWrite -->|"required"| ReviewSupper["Sticky bar: Review current supper"]
  UncertainWrite -->|"quantities"| RefreshFirst["Sticky bar: Refresh changed quantities first"]
  UncertainWrite -->|"checkingPreparation"| CheckPrep["Footer CTA switches to Check preparation"]
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control       | Locale key                                                       | English                                                                                  | French                                                                                                    |
| --------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Loading overlay       | `cook.gettingReady`                                              | Getting your kitchen ready...                                                            | Préparation de votre cuisine...                                                                           |
| View toggle           | `cook.viewStepByStep` / `cook.viewAllSteps`                      | Step by step / All steps                                                                 | Étape par étape / Toutes les étapes                                                                       |
| Amounts toggle        | `cook.amountsPlanned` / `cook.amountsOriginal`                   | Planned / Original                                                                       | Prévu / D’origine                                                                                         |
| Unscaled steps notice | `cook.originalAmounts`                                           | Ingredients are adjusted; step amounts remain original.                                  | Les ingrédients sont ajustés ; les quantités des étapes restent d’origine.                                |
| Pin guard bar         | `cook.quantitiesAvailable` / `cook.refreshQuantities`            | Updated quantities are available. / Refresh quantities                                   | Des quantités mises à jour sont disponibles. / Actualiser les quantités                                   |
| Refresh failure       | `cook.quantityRefreshFailed`                                     | Could not confirm updated quantities. Your current quantities and cooking work are kept. | Impossible de confirmer les nouvelles quantités. Vos quantités actuelles et votre travail sont conservés. |
| Projection error      | `cook.scaledAmountsUnavailable` / `cook.showOriginalIngredients` | Scaled amounts could not be confirmed yet. / Show original ingredients                   | Les quantités ajustées n’ont pas pu être confirmées. / Afficher les ingrédients d’origine                 |
| Saved card fallback   | `cook.originalCardReadyTitle`                                    | Cook from your saved recipe card                                                         | Cuisinez depuis votre fiche enregistrée                                                                   |
| No-steps card         | `cook.instructionsUnavailable` / `cook.recipeDetails`            | Cooking instructions are not available for this recipe. / Recipe details                 | Les instructions de cuisson de cette recette ne sont pas disponibles. / Détails de la recette             |
| Multi-dish switcher   | `cook.dishesCount` / `cook.leaveForNow`                          | Dishes · {{count}} / Leave for now                                                       | Plats · {{count}} / Continuer plus tard                                                                   |
| Completion CTA        | `cook.cooked` / `cook.checkPreparation`                          | Cooked / Check preparation                                                               | Cuisiné / Vérifier la préparation                                                                         |
| Celebration           | `cook.supperDoneTitle` / `cook.supperDoneSubtitle`               | Supper's done! / Nice work.                                                              | Le souper est prêt ! / Beau travail.                                                                      |

## Accessibility & Layout Contract

- **Dual-mode cues:** Scaled step spans render with `font-bold text-hearth-ink underline decoration-current decoration-2 underline-offset-4` (never color alone); unscaled spans render `font-bold text-ink-body`; marginalia renders inside a `border-chrome-line bg-charcoal-50` chip.
- **Mobile 320px & FR reflow:** `min-w-0 break-words` on buttons/headings, compact step footer (`Back` + `48×48` Ingredients icon peek + `Next`/`Cooked`), full `<= 150ms` fade entrance with `prefers-reduced-motion` bypass.
- **Focus & dialog hygiene:** `CooksModeIngredientsSheet` returns focus to the peek trigger; `OriginalPhotosViewer` returns focus to `View Original`; `HeroPhotoViewer` returns focus to the hero photo button; main overlay sets `inert` and `aria-hidden` while a child sheet/viewer is open.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx:147,212,219,290`: empty photo slot uses `bg-charcoal/5` + `text-charcoal/15` instead of `bg-cream text-garden-ink`; mobile border uses `border-charcoal/5` instead of `border-chrome-line`; mobile close button omits `type="button"`; `bg-white/95` + `backdrop-blur-md` lacks High Contrast opaque override.
  - `pwa/src/components/planner/cooks-mode/CooksModeContextBanners.tsx:57,157`: progress bar animates raw `var(--color-terracotta)` instead of `var(--role-hearth-fill)` (so it does not deepen in High Contrast AAA); banner wrapper uses `border-charcoal/10` instead of `border-chrome-line`.
