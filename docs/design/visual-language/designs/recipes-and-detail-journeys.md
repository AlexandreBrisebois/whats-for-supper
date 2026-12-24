# Recipes, Detail Sheet & Day-Picker Journeys

**Status:** Shipped (Era 3 · `+ Add` capture return, profile-saved A–Z / Smart Sort, detail reading/editing & direct occupied-day handoff)

| Role                                                                 | Code owner                                                                                               |
| -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Recipes page & orchestration                                         | `pwa/src/app/(app)/recipes/RecipesExperience.tsx`                                                        |
| Header toolbar, sort toggle, `+ Add` & planning banners              | `pwa/src/app/(app)/recipes/experience/RecipesToolbarAndSearch.tsx`                                       |
| Filters modal (GOTO retained in shortcuts)                           | `pwa/src/components/recipes/RecipeFiltersSheet.tsx`                                                      |
| Detail sheet shell, overlays & focus trap                            | `pwa/src/components/recipes/RecipeDetailSheet.tsx`                                                       |
| Detail toolbar (`Cook`, `GOTO`, `Share`, `•••`, `Close`)             | `pwa/src/components/recipes/detail/RecipeDetailToolbar.tsx`                                              |
| Detail hero photo, `Ready in`, `View Original` & regen banner        | `pwa/src/components/recipes/detail/RecipeDetailHeroAndHeader.tsx`                                        |
| Detail sticky planning dock & bordered `Change day`                  | `pwa/src/components/recipes/detail/RecipePlanningActionsDock.tsx`                                        |
| Overflow `•••` menu (`Edit`, `Original`, `Reindex`, `Report`, `Bin`) | `pwa/src/components/recipes/ActionGearMenu.tsx`                                                          |
| Day chooser modal & 2-zone row classifier                            | `pwa/src/components/recipes/PlanningDayChooser.tsx`, `pwa/src/components/recipes/classifyPlanningDay.ts` |
| Direct occupied-day add-or-replace dialog                            | `pwa/src/components/recipes/AddOrReplaceSheet.tsx`                                                       |
| EN/FR strings (`recipes.*`)                                          | `pwa/src/locales/en/recipes.json`, `pwa/src/locales/fr/recipes.json`                                     |

## 1 · Recipes Header, Sort Toggle & `+ Add` Capture Return Loop

```mermaid
flowchart LR
  Browse["/recipes browse (default A–Z)"] --> Search["Search toggle (expands input + clear)"]
  Browse --> Filters["Filters button (count badge when active)"]
  Filters --> Sheet["RecipeFiltersSheet (GOTO, Discovery, Quick, Meal, Focus, Cuisine)"]
  Sheet -->|"Apply"| Filtered["Reload list with active filters"]
  Browse --> Sort["Sort toggle (ArrowDownAZ <-> Sparkles)"]
  Sort -->|"Saves browseSortMode to member profile"| Query["Re-query GET /api/recipes (alphabetical or explore)"]
  Browse --> Add["+ Add Hearth button (replaces header GOTO)"]
  Add --> Capture["Navigate to /capture?returnTo=/recipes"]
  Capture -->|"Save or Cancel"| Return["Return to /recipes and refresh library"]
  Browse --> ViewMode["Stack / List toggle + Recycle Bin button"]
```

## 2 · Recipe Detail Sheet: Reading, Editing & Overlays

```mermaid
flowchart TD
  Open["Open RecipeDetailSheet (h-dvh mobile / max-w-5xl md+)"] --> Toolbar["Toolbar: Cook (Hearth if planned) · GOTO · Share · ••• · Close"]
  Toolbar -->|"Tap Cook"| Cooks["CooksMode overlay (parent sheet set inert + aria-hidden)"]
  Toolbar -->|"Tap View Original"| Orig{"sourceType === 'url'?"}
  Orig -->|"Yes"| ExtTab["Open sourceUrl in new tab"]
  Orig -->|"No"| OrigModal["OriginalPhotosViewer modal"]
  Toolbar -->|"Tap hero photo"| HeroModal["HeroPhotoViewer modal"]
  Toolbar -->|"Tap •••"| Gear["ActionGearMenu: Original qty / Reset / Edit / Report or Review / Refresh search / Move to Bin"]
  Gear -->|"Edit"| Editor["Inline editor + RecipeEditorFooterDock (field-level conflict reconcile)"]
  Editor -->|"Regenerate hero"| HeroQueue["Queued banner: Hero refresh queued · Updates within 24h"]
  Gear -->|"Report / Review issue"| Issue["RecipeImportIssueSheet / PairedDuplicateReviewSheet"]
```

## 3 · Direct Day-Picker to Add-or-Replace Handoff

```mermaid
flowchart LR
  Dock["RecipePlanningActionsDock"] -->|"Tap bordered 48px Change day"| Chooser["PlanningDayChooser (7-day week stepper)"]
  Chooser --> Classify{"classifyPlanningDay()"}
  Classify -->|"Past empty day"| Disabled["Disabled Tier 3 row (Past)"]
  Classify -->|"Empty future / today"| PlanDirect["Direct plan assignment"]
  Classify -->|"Voting / prepared read-only"| Review["Open day in Planner"]
  Classify -->|"Occupied meal or non-cooking"| Handoff["Direct handoff to AddOrReplaceSheet (0 extra taps)"]
  Handoff --> Context["Currently planned card + thumbnail"]
  Context --> Already{"alreadyInMeal?"}
  Already -->|"Yes"| OpenDay["Open Weekday in Planner"]
  Already -->|"No"| Actions["Add to the meal / Replace Day's supper"]
  Actions --> Back["<- Choose another day returns to Chooser"]
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control             | Locale key                                    | English                                                | French                                                                |
| --------------------------- | --------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------- |
| Planning mode banner        | `recipes.choosingForDay`                      | Choosing for {{day}}                                   | Choisir pour {{day}}                                                  |
| Add recipe header button    | `recipes.addRecipe`                           | Add recipe                                             | Ajouter une recette                                                   |
| Sort A–Z / Smart Sort       | `recipes.sortAlphabetical` / `sortSmart`      | Sort: A–Z / Smart Sort                                 | Tri : A–Z / Tri intelligent                                           |
| Filters active ARIA         | `recipes.filtersActiveCount`                  | Filters, {{count}} active                              | Filtres actifs : {{count}}                                            |
| GOTO filter chip            | `recipes.filterGoto`                          | GOTO                                                   | GOTO                                                                  |
| Detail planned dock CTA     | `recipes.plannedForDay`                       | Planned for {{day}}                                    | Prévu pour {{day}}                                                    |
| Detail refresh search item  | `recipes.reindex`                             | Refresh search                                         | Actualiser la recherche                                               |
| Hero refresh queued banner  | `recipes.heroRefreshQueuedTitle`              | Hero refresh queued · Updates within 24h               | Nouvelle image en file                                                |
| Day chooser empty cue       | `recipes.planCue` / `emptySupper`             | Plan / No supper planned                               | Planifier / Aucun souper prévu                                        |
| Day chooser occupied cue    | `recipes.addOrReplaceCue`                     | Tap to add as side or replace                          | Toucher pour ajouter ou remplacer                                     |
| Day chooser already-in cue  | `recipes.alreadyInSupperCue`                  | Already in this supper · Open in Planner               | Déjà dans ce souper · Ouvrir dans le planificateur                    |
| Day chooser week read error | `recipes.weekReadFailed`                      | Could not read this week. Retry before choosing a day. | Impossible de lire cette semaine. Réessayez avant de choisir un jour. |
| Add-or-replace header       | `recipes.addOrReplaceTitle`                   | Plan {{recipe}}                                        | Planifier {{recipe}}                                                  |
| Currently planned label     | `recipes.currentlyPlanned`                    | Currently planned                                      | Souper prévu                                                          |
| Add / Replace buttons       | `recipes.addToDaySupper` / `replaceDaySupper` | Add to the meal / Replace {{day}}'s supper             | Ajouter au repas / Remplacer le souper de {{day}}                     |
| Back to chooser link        | `recipes.chooseAnotherDay`                    | Choose another day                                     | Choisir un autre jour                                                 |

## Accessibility & Layout Contract

- **6-control header wrap budget:** At `>= 376px`, `Search` + `Filters` + `Sort` (left) and `+ Add` + `Stack/List` + `Recycle Bin` (right) sit on a single row; at `320px`, the two clusters wrap cleanly into 2 rows with zero overflow and `>= 48×48px` targets.
- **Non-color sort affordance:** Toggling A–Z ↔ Smart Sort morphs `ArrowDownAZ` ↔ `Sparkles` alongside `aria-pressed` and `bg-sage-50 border-garden-line text-garden-ink`.
- **Direct handoff & inert overlays:** `RecipeDetailSheet` sets `inert` and `aria-hidden` while `CooksMode`, `OriginalPhotosViewer`, or `HeroPhotoViewer` is open; `PlanningDayChooser` disables past empty days (`disabled={c.isPastEmpty}`) and keeps Tier 3 `bg-cream` surfaces for locked/past rows.
- **Keyboard menu hygiene:** `ActionGearMenu` handles `ArrowDown`, `ArrowUp`, `Home`, `End`, and `Escape`, returning focus to the `•••` trigger on close.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/app/(app)/recipes/experience/RecipesToolbarAndSearch.tsx:314,322,332,349,382,398`: Uses raw alpha classes (`border-charcoal/8`, `bg-sage/20`, `bg-white/85`, `ring-terracotta/40`, `hover:bg-charcoal/5`, `backdrop-blur-sm`) instead of semantic tokens (`border-chrome-line`, `bg-sage-50`, `bg-white`, `ring-hearth-line`, `hover:bg-cream`).
  - `pwa/src/components/recipes/RecipeFiltersSheet.tsx:135,233,245,353,360`: Filter chips, close button, and footer buttons use `min-h-11` / `h-11 w-11` (`44px`) instead of `48px` (`min-h-12`); borders and overlays use raw `border-charcoal/10`, `border-charcoal/15`, `bg-charcoal/40`, and `hover:bg-charcoal/5` instead of `border-chrome-line` / `hover:bg-cream`.
  - `pwa/src/components/recipes/ActionGearMenu.tsx:101,113,124,137,150,164,181,192`: Trigger uses `bg-charcoal/5 hover:bg-charcoal/10`, dropdown uses `border-white/40 bg-[rgba(253,252,240,0.98)] backdrop-blur-md` (missing High Contrast opaque/chrome border override), and menu items use `hover:bg-charcoal/5` instead of `hover:bg-cream`.
  - `pwa/src/components/recipes/detail/RecipeDetailToolbar.tsx:83,136,164` and `pwa/src/components/recipes/detail/RecipePlanningActionsDock.tsx:105,157,173`: Hover states use `hover:bg-charcoal/5`, and close button uses `bg-charcoal/5 hover:bg-charcoal/10` instead of `border border-chrome-line bg-white hover:bg-cream`.
  - `pwa/src/components/recipes/detail/RecipeDetailHeroAndHeader.tsx:99,122,141`: Empty hero container uses `bg-charcoal/5` instead of `bg-cream`; hero photo viewer and `View Original` pills use `bg-cream/90 backdrop-blur-md` without an explicit High Contrast opaque override.
  - `pwa/src/components/recipes/PlanningDayChooser.tsx:37` and `pwa/src/components/recipes/AddOrReplaceSheet.tsx:124`: Dialog backdrops use `bg-charcoal/45 backdrop-blur-sm` without a High Contrast scrim fallback.
