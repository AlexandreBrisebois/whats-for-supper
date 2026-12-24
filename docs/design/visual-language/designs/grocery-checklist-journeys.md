# Grocery Checklist & Aisle Order Journeys

**Status:** Shipped (Era 3 · Aisle checklist, recipe sources, extras composer & household aisle ordering)

| Role                                                        | Code owner                                                                                                                                 |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Main checklist container & week/store wiring                | `pwa/src/components/planner/GroceryList.tsx`                                                                                               |
| Header, aisle-order trigger, portions banners & empty state | `pwa/src/components/planner/grocery-list/GroceryListHeader.tsx`                                                                            |
| Collapsible aisle card, progress ring & row sorting         | `pwa/src/components/planner/grocery-list/GroceryAisleSection.tsx`                                                                          |
| Recipe row checkbox, subtotals, errors & sources toggle     | `pwa/src/components/planner/grocery-list/GroceryRecipeRow.tsx`                                                                             |
| Recipe sources disclosure & original-amounts links          | `pwa/src/components/planner/grocery-list/RecipeSourcesRegion.tsx`                                                                          |
| Household extra row (edit, check, past read-only)           | `pwa/src/components/planner/grocery-list/GroceryExtraRow.tsx`                                                                              |
| Bottom composer with autocomplete & idempotent retry        | `pwa/src/components/planner/grocery-list/GroceryExtraComposer.tsx`                                                                         |
| Section reclassification & conflict pill picker             | `pwa/src/components/planner/grocery-list/SectionPicker.tsx`                                                                                |
| Meals without listed ingredients notice                     | `pwa/src/components/planner/grocery-list/UnlistedMealIngredientsNotice.tsx`                                                                |
| Household aisle order dialog & slide-reorder drag           | `pwa/src/components/planner/grocery-list/AisleOrderSheet.tsx`                                                                              |
| EN/FR strings (`grocery.*`, `portions.*`)                   | `pwa/src/locales/en/grocery.json`, `pwa/src/locales/fr/grocery.json`, `pwa/src/locales/en/planner.json`, `pwa/src/locales/fr/planner.json` |

## 1 · Core Shopping Loop & Row Sorting

```mermaid
flowchart LR
  Entry["Planner Groceries tab (embedded or full-screen overlay)"] --> Check{"Any aisles or extras?"}
  Check -->|"No + pending-only week"| PendingEmpty["GroceryEmptyState: Your menu isn't saved yet + Back to Planner"]
  Check -->|"No + no meals"| Empty["GroceryEmptyState: Your list is empty + Start Planning"]
  Check -->|"Yes"| Notice["UnlistedMealIngredientsNotice (if meals lack ingredients)"]
  Notice --> Sections["GroceryAisleSection ordered by familyStore.aisleOrder"]
  Sections --> Sort["Row order: unchecked extras -> unchecked recipe items -> checked extras -> checked recipe items"]
  Sort --> Complete{"100% checked in aisle?"}
  Complete -->|"Yes"| Collapse["Header turns sage tint + CheckCircle2; aisle auto-collapses"]
  Sort --> Composer["GroceryExtraComposer (current week only, >= 2 char autocomplete)"]
```

## 2 · Source Inspection & Section Reclassification

```mermaid
flowchart TD
  RecipeRow["GroceryRecipeRow"] --> BookBtn["Tap BookOpen (RecipeSourcesToggleButton)"]
  BookBtn --> Sources["Expand Used in list with recipe title fetch"]
  Sources --> Link["Open /recipes?open=id&reviewAmounts=true (original quantities)"]

  RecipeRow --> TagBtn["Tap Tag (reclassify-btn)"]
  TagBtn --> Picker["RecipeItemSectionPicker"]
  Picker --> Conflict{"categoryStatus === 'conflict'?"}
  Conflict -->|"Yes"| ConflictCopy["Show Different saved sections apply + saved sections list"]
  Conflict -->|"No"| Pills["Tap aisle pill to move food override"]
  ConflictCopy --> Pills
  Pills --> Pending["Set aria-busy + disable options until saved"]

  ExtraRow["GroceryExtraRow (editable)"] --> ExtraTag["Tap Tag -> ExtraSectionPicker"]
  ExtraTag --> ExtraPick["Tap aisle pill -> mutate extra grocerySection"]
```

## 3 · Household Store Aisle Order Sheet

```mermaid
sequenceDiagram
  actor User
  participant Header as GroceryListHeader
  participant Sheet as AisleOrderSheet
  participant Store as familyStore

  User->>Header: Tap 48x48 ArrowUpDown trigger
  Header->>Sheet: Open dialog (focus moves to heading)
  opt aisleOrder not yet loaded
    Sheet->>Store: loadAisleOrder()
  end
  User->>Sheet: Hold GripVertical (250ms) and slide row (never swaps) or ArrowUp/ArrowDown
  Sheet->>Store: saveAisleOrder(nextOrder) on drop or keypress
  Store-->>Sheet: Optimistic update -> header status Saving order...
  alt Save succeeds
    Store-->>Sheet: Confirm -> header status Saved (0px layout shift)
  else Save fails
    Store-->>Sheet: Revert order + hearth alert Couldn't save order. Reverted. + Retry
  end
  User->>Sheet: Tap Done / Close / Escape (cancels active drag first)
  Sheet->>Header: Restore focus to grocery-aisle-order-trigger
```

## 4 · Sync Failure, Extra Recovery & Portions Refresh

```mermaid
flowchart TD
  Toggle["Recipe row toggle"] --> ToggleFail{"Sync error kind"}
  ToggleFail -->|"save_error"| ErrSave["Hearth inline alert: Couldn't save · Tap to retry"]
  ToggleFail -->|"quantity_updated"| ErrQty["Sunlight inline alert: Updated · Tap to check"]

  AddExtra["Composer submit"] --> AddFail{"Request failed?"}
  AddFail -->|"Yes"| KeepDraft["Keep input text + clientId for idempotent retry + inline alert"]
  AddFail -->|"Suggestions fail"| NonBlock["Non-blocking alert; manual text entry still works"]

  ExtraEdit["Extra check/edit mutation"] --> ExtraFail{"Request failed?"}
  ExtraFail -->|"Yes"| ExtraAlert["Inline alert: Could not save. Refreshing; try again."]

  Portions["Portions changed on Planner"] --> Refresh{"servingRefresh.status"}
  Refresh -->|"updating"| GardenBar["Garden status banner: Updating your shopping list…"]
  Refresh -->|"failed / refreshError"| HearthBar["Hearth alert banner: Portions saved. Shopping list needs updating. + Retry"]
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control             | Locale key                                         | English                                                                      | French                                                                                                     |
| --------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Header title                | `grocery.checklist`                                | Grocery Checklist                                                            | Liste de Courses                                                                                           |
| Aisle order trigger ARIA    | `grocery.aisleOrder.triggerAria`                   | Store aisle order                                                            | Ordre des rayons                                                                                           |
| Aisle order subtitle        | `grocery.aisleOrder.subtitle`                      | Applies for the whole household                                              | S’applique à tout le foyer                                                                                 |
| Aisle drag instructions     | `grocery.aisleOrder.dragInstructions`              | Hold to drag {{aisle}}, or use the Up and Down arrow keys to reorder.        | Maintenir pour déplacer {{aisle}}, ou utiliser les flèches Haut et Bas.                                    |
| Aisle status saving / saved | `grocery.aisleOrder.saving` / `saved`              | Saving order… / Saved                                                        | Enregistrement… / Enregistré                                                                               |
| Aisle save error            | `grocery.aisleOrder.saveError`                     | Couldn't save order. Reverted.                                               | Impossible d’enregistrer. Rétabli.                                                                         |
| Aisle reset / done          | `grocery.aisleOrder.reset` / `done`                | Reset to default / Done                                                      | Réinitialiser / Terminé                                                                                    |
| Empty state (normal)        | `grocery.emptyTitle`                               | Your list is empty                                                           | Votre liste vous attend                                                                                    |
| Empty state (pending week)  | `grocery.pendingEmptyTitle`                        | Your menu isn’t saved yet                                                    | Votre menu n’est pas encore enregistré                                                                     |
| Section conflict prompt     | `grocery.categoryConflict`                         | Different saved sections apply. Choose one for this food.                    | Plusieurs rayons sont enregistrés. Choisissez-en un pour cet aliment.                                      |
| Toggle save / qty error     | `grocery.toggleSaveError` / `quantityUpdatedRetry` | Couldn't save · Tap to retry / Updated · Tap to check                        | Échec de l’enregistrement · Touchez pour réessayer / Quantité modifiée · Touchez pour cocher               |
| Composer placeholder        | `grocery.extraPlaceholder`                         | Add milk, coffee, foil…                                                      | Ajouter lait, café, papier…                                                                                |
| Composer failure            | `grocery.addExtraError`                            | Could not add this extra. Your text is still here; try again.                | Impossible d’ajouter cet extra. Votre texte est conservé; réessayez.                                       |
| Past-week extra status      | `grocery.bought` / `notBought`                     | Bought / Not bought                                                          | Acheté / Non acheté                                                                                        |
| Portions updating / failed  | `portions.updating` / `refreshFailed`              | Updating your shopping list… / Portions saved. Shopping list needs updating. | Mise à jour de votre liste de courses… / Portions enregistrées. La liste de courses doit être mise à jour. |
| Unlisted meal notice        | `grocery.unlistedMeals.oneTitle`                   | 1 planned meal has no ingredients listed yet                                 | 1 repas prévu n’a pas encore d’ingrédients                                                                 |

## Accessibility & Layout Contract

- **Focus & dialog hygiene:** `AisleOrderSheet` focuses its heading on open, traps `Tab`/`Shift+Tab`, cancels an active drag before closing on `Escape`, and restores focus to `grocery-aisle-order-trigger` on close.
- **Zero-shift live region:** `aisle-order-status` reserves `min-h-5` with `aria-live="polite"` so aisle rows never jump under the thumb when transitioning between `Saving order…` and `Saved`.
- **Safe areas & 320px French reflow:** `AisleOrderSheet` uses additive `pt-[calc(1rem+env(safe-area-inset-top))]` and `pb-[calc(1rem+env(safe-area-inset-bottom))]`; recipe rows use `@container` with `@min-[18rem]:basis-0` so action buttons wrap cleanly on narrow screens.
- **Read-only past weeks:** Past-week extras render non-interactive `Bought` / `Not bought` text and hide the bottom composer.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/components/planner/grocery-list/GroceryExtraRow.tsx:74,79,88,113,144,173`: Interactive controls (`input`, save/delete buttons, checkbox, edit button) use `min-h-11` / `h-11 w-11` (`44px`) instead of the Era 3 `48px` (`min-h-12` / `h-12 w-12`) target floor; `ExtraSectionPicker` in `pwa/src/components/planner/grocery-list/SectionPicker.tsx:108` also uses `min-h-11`.
  - `pwa/src/components/planner/grocery-list/GroceryAisleSection.tsx:127,181`: Complete aisle header uses raw `bg-sage/20`, incomplete header uses `from-charcoal/2`, and row divider uses `divide-charcoal/5` instead of semantic tokens (`bg-sage-50`, `bg-white`, `divide-chrome-line`).
  - `pwa/src/components/planner/grocery-list/SectionPicker.tsx:31,108`: Recipe picker container uses raw `bg-charcoal/3` and extra picker chips use `bg-charcoal/5` without `border-chrome-line`.
  - `pwa/src/components/planner/grocery-list/GroceryListHeader.tsx:33,146`: Header keeps `backdrop-blur-md` on opaque `bg-white` and empty-state CTA uses raw `shadow-terracotta/20`.
  - `pwa/src/components/planner/grocery-list/AisleOrderSheet.tsx:190,244`: Backdrop uses `bg-charcoal/45 backdrop-blur-sm` and close button hover uses `hover:bg-charcoal/5` instead of `hover:bg-cream`.
  - `pwa/src/components/planner/grocery-list/GroceryExtraComposer.tsx:66`: Autocomplete option button uses `min-h-11` (`44px`) and `focus:bg-sage/10` instead of `min-h-12` and `focus:bg-sage-50`.
