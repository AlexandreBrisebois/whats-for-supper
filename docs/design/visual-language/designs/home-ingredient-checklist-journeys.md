# Home Ingredient Checklist Journeys

**Status:** Shipped (Era 3 · Option A flat A–Z checklist & Cook’s Mode continuity)

| Role                                            | Code owner                                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Main dish card & CTA shell                      | `pwa/src/components/home/TonightMenuCard.tsx`                                                                                        |
| Main dish collapsible checklist drawer          | `pwa/src/components/home/tonight-menu/TonightMenuIngredientsSection.tsx`                                                             |
| Secondary dish rows & isolated drawers          | `pwa/src/components/home/tonight-menu/TonightSecondaryDishes.tsx`                                                                    |
| Checklist keys, sorting & ready label hook      | `pwa/src/components/home/tonight-menu/useDishChecklist.ts`                                                                           |
| Projection fetch & SSE invalidation hook        | `pwa/src/components/home/tonight-menu/useDishIngredientProjection.ts`                                                                |
| Shared flat checklist row primitive             | `pwa/src/components/cooking/IngredientChecklistRow.tsx`                                                                              |
| Progress key builder & past-date pruner         | `pwa/src/lib/cooking/ingredientChecklist.ts`                                                                                         |
| Persisted `cookGathered` store (`localStorage`) | `pwa/src/store/plannerStore.ts`                                                                                                      |
| EN/FR strings (`home.*`, `recipes.projection*`) | `pwa/src/locales/en/home.json`, `pwa/src/locales/fr/home.json`, `pwa/src/locales/en/recipes.json`, `pwa/src/locales/fr/recipes.json` |

## 1 · Primary Continuity Flow (Home Drawer → Cook’s Mode → Done)

```mermaid
flowchart LR
  Entry["Home: TonightMenuCard"] --> Toggle["Tap View ingredients"]
  Toggle --> Load{"Dated ingredientContext?"}
  Load -->|"Yes"| Fetch["Fetch scaled projection for planned portions"]
  Load -->|"No"| Undated["Use recipe's undated ingredient strings"]
  Fetch --> FlatList["Flat A-Z checklist sorted by sortName"]
  Undated --> FlatList
  FlatList --> Check["Tap 48px checkbox rows while checking fridge"]
  Check --> Persist["toggleCookGathered saves in plannerStore localStorage"]
  Persist --> ReadyBadge["Toggle shows N/M ready badge"]
  Persist --> EnterCook["Tap Cook or secondary dish row"]
  EnterCook --> CooksMode["Cook's Mode reads same progressKey and item keys"]
  CooksMode --> OrigSwap["0ms Planned / Original swap keeps checkmarks"]
  CooksMode --> Finish["Mark Cooked calls resetCookGathered"]
  Hydrate["Next store hydration"] --> Prune["pruneExpiredCookGathered drops past supperDate keys"]
```

## 2 · Multi-Dish Isolation, Reload Continuity & Scope Boundaries

```mermaid
flowchart TD
  Meal["Multi-dish supper on TonightMenuCard"] --> MainDrawer["Main dish drawer: own progressKey"]
  Meal --> SecDrawer["Secondary dish drawer: own progressKey"]
  MainDrawer --> CollapsedDefault["Collapsed by default; resets on recipeId change"]
  SecDrawer --> CollapsedDefault
  CollapsedDefault --> Reload["Tab switch, phone lock, or PWA reload"]
  Reload --> Returning{"Any saved checks in localStorage?"}
  Returning -->|"Yes, before fetch"| CountOnly["Shows N ready without eager API fetch"]
  CountOnly -->|"Expand drawer"| UpgradedCount["Upgrades to N/M ready once projection loads"]
  Returning -->|"No"| CleanToggle["Shows View ingredients only"]
  FlatList["Home checklist scope"] --> LocalOnly["Device localStorage only; no server sync"]
  FlatList --> NoGrocery["Never modifies Grocery checklist"]
  FlatList --> NoOrigToggle["No Original toggle on Home; scaled to planned portions"]
```

## 3 · Live Plan Updates & Zero-Dead-End Recovery

```mermaid
flowchart TD
  Open["Expanded Home ingredient drawer"] --> SSE["SSE ingredient projection invalidation"]
  SSE --> Stable["Existing rows stay mounted and interactive during reload"]
  Stable --> KeepChecks["Checkmarks preserved; no layout shift under a finger"]

  Open --> Replace["Recipe replaced via Change plan"]
  Replace --> NewKey["recipeId mismatch auto-collapses drawer and uses fresh progressKey"]

  Open --> LoadingState["First dated fetch in flight"]
  LoadingState --> StatusMsg["role='status': Loading ingredients for this date..."]

  Open --> FetchErr{"projectionError or null context?"}
  FetchErr -->|"Yes"| AlertBox["role='alert': Could not confirm ingredients for this supper."]
  AlertBox --> RetryBtn["48px Retry button reloads projection"]
  AlertBox --> FallbackExit["Collapse drawer or tap Cook to recover in Cook's Mode"]

  Open --> PartialCheck{"status is partial or unresolved?"}
  PartialCheck -->|"Yes"| ReviewNote["Honest review note above active interactive checklist"]

  Open --> EmptyCheck{"items.length === 0 after load?"}
  EmptyCheck -->|"Yes"| EmptyMsg["Honest copy: No ingredients listed"]
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control             | Locale key                       | English                                                | French                                                               |
| --------------------------- | -------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------- |
| Card eyebrow                | `home.tonightsMenu`              | Tonight's menu                                         | Au menu ce soir                                                      |
| Ready time pill             | `common.readyIn`                 | READY IN {{time}}                                      | PRÊT EN {{time}}                                                     |
| Primary CTA                 | `home.cook`                      | Cook                                                   | Cuisiner                                                             |
| Secondary CTA               | `home.changePlan`                | Change plan                                            | Changer le plan                                                      |
| Drawer open trigger         | `home.viewIngredients`           | View ingredients                                       | Voir les ingrédients                                                 |
| Drawer close trigger        | `home.hideIngredients`           | Hide ingredients                                       | Masquer les ingrédients                                              |
| Ready count (collapsed, 1)  | `home.ingredientsReadyOne`       | {{checked}} ready                                      | {{checked}} prêt                                                     |
| Ready count (collapsed, N)  | `home.ingredientsReadyMany`      | {{checked}} ready                                      | {{checked}} prêts                                                    |
| Ready ratio (expanded, 1)   | `home.ingredientsReadyRatioOne`  | {{checked}}/{{total}} ready                            | {{checked}}/{{total}} prêt                                           |
| Ready ratio (expanded, N)   | `home.ingredientsReadyRatioMany` | {{checked}}/{{total}} ready                            | {{checked}}/{{total}} prêts                                          |
| Drawer heading              | `home.ingredientsAndInfo`        | Ingredients & info                                     | Ingrédients et info                                                  |
| Portion label               | `recipes.portionCount`           | {{count}} portions                                     | {{count}} portions                                                   |
| Initial loading             | `recipes.projectionLoading`      | Loading ingredients for this date…                     | Chargement des ingrédients pour cette date…                          |
| Load failure alert          | `recipes.projectionFailed`       | Could not confirm ingredients for this supper.         | Impossible de confirmer les ingrédients de ce souper.                |
| Retry button                | `common.retry`                   | Retry                                                  | Réessayer                                                            |
| Partial / unresolved notice | `recipes.projectionReview`       | Some amounts need review. Consult the original recipe. | Certaines quantités sont à vérifier. Consultez la recette originale. |
| Empty list                  | `home.noIngredients`             | No ingredients listed                                  | Aucun ingrédient listé                                               |

## Accessibility & Layout Contract

- **Checklist rows & states:** `IngredientChecklistRow` renders `<button type="button" role="checkbox" aria-checked={checked}>` at `min-h-12` (48px), circular `bg-garden-fill` check indicator with no strikethrough text, and `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body`.
- **Disclosures & reflow:** Both main and secondary drawer toggles enforce `min-h-12 min-w-12 max-w-full flex-wrap`, `aria-expanded`, `aria-controls`, and `min-w-0 break-words` so French strings wrap cleanly at `320px` and 200% zoom without horizontal overflow.
- **Honest async feedback:** Loading uses `role="status"`, failures use persistent `role="alert"` (never auto-dismissing, no unscaled fallback pills pretending to be scaled), and past-date entries in `cookGathered` are pruned on next store hydration.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/components/home/TonightMenuCard.tsx:24`: `TonightCardBase` uses `border border-white` with `shadow-charcoal/20` instead of `border-chrome-line`, leaving the card perimeter invisible against white surfaces in High Contrast AAA.
  - `pwa/src/components/home/TonightMenuCard.tsx:138,148`: `cook-mode-btn` and `skip-tonight-btn` omit explicit `type="button"`.
  - `pwa/src/components/home/tonight-menu/TonightSecondaryDishes.tsx:86`: secondary ready-count badge uses `text-xs` with `text-garden-ink` whereas the main disclosure (`TonightMenuIngredientsSection.tsx:66`) uses `text-sm` (minor typographic scale mismatch across sibling disclosures on the same card).
  - `pwa/src/components/home/tonight-menu/TonightMenuIngredientsSection.tsx:121`: retry button uses `focus-visible:outline-offset-2` while disclosure toggles and card CTAs use `focus-visible:outline-offset-4` (minor focus ring offset drift within the same component).
