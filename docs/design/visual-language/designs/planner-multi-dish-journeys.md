# Planner Multi-Dish Card Journeys

**Status:** Shipped (Era 3 · Zero-repetition expanded dish editor & date-scoped add-dish flow)

| Role                                                    | Code owner                                                           |
| ------------------------------------------------------- | -------------------------------------------------------------------- |
| Day card shell, Today label & temporal state            | `pwa/src/app/(app)/planner/_components/PlannerDayCard.tsx`           |
| Collapsed headline, hosting, non-cooking & empty bodies | `pwa/src/app/(app)/planner/_components/PlannerDayMealBody.tsx`       |
| Expanded dish drawer, reorder & add-dish footer         | `pwa/src/app/(app)/planner/_components/PlannerDayDishDrawer.tsx`     |
| Dish pointer & keyboard reorder hook                    | `pwa/src/app/(app)/planner/_components/useDishOrderDrag.ts`          |
| Day-level keyboard slot move hook                       | `pwa/src/app/(app)/planner/_components/usePlannerDaySlotMove.ts`     |
| EN/FR strings (`planner.*`, `cook.preparedOn`)          | `pwa/src/locales/en/planner.json`, `pwa/src/locales/fr/planner.json` |

## 1 · Collapsed Headline Card vs. Expanded Dish Editor

```mermaid
flowchart LR
  DayCard["PlannerDayCard (Tier 2 white / Tier 3 past cream)"] --> Kind{"Day plan kind"}
  Kind -->|"empty"| Empty["EmptyMealBody: dashed Hearth + Plan supper"]
  Kind -->|"notCooking / mystery"| NonCook["NonCookingMealBody: icon + label + optional note"]
  Kind -->|"hosting open"| HostOpen["HostingOpenMealBody: opens HostingOverviewSheet (omits Swap)"]
  Kind -->|"meal or hosting chosen"| HasMulti{"dishes.length > 1 and not pending?"}
  HasMulti -->|"No (1 dish)"| Single["Collapsed headline + day Swap and DragHandle"]
  HasMulti -->|"Yes"| Collapsed["Collapsed: headline + day Swap/DragHandle + with... disclosure"]
  Collapsed -->|"Tap disclosure"| Expanded["Expanded: compact N dishes · Hide bar (+ Swap, day DragHandle)"]
  Expanded --> Slot1["Slot 1: 3px garden-fill left bar + bg-sage-50/50 tint (no pill)"]
  Expanded --> OtherSlots["Slots 2+: 40x40 thumbnail or Utensils fallback + Trash2 + dish DragHandle"]
  Expanded --> AddFooter["Bottom row: dashed Hearth + Add a dish"]
  Single -->|"Tap Swap -> Pivot sheet"| AddDish["Open /recipes scoped to this date"]
  Collapsed -->|"Tap Swap -> Pivot sheet"| AddDish
  AddFooter --> AddDish
```

## 2 · Dish Reorder, Removal & Collapse Focus Guard

```mermaid
stateDiagram-v2
  [*] --> Collapsed
  Collapsed --> Expanded: Tap dish-line-toggle (aria-expanded=true)
  Expanded --> Collapsed: Tap N dishes · Hide (aria-expanded=false)
  Expanded --> Reordering: Hold dish DragHandle (250ms) or press ArrowUp/ArrowDown
  Reordering --> Expanded: Commit new Slot 1 via showDishFirst() and restore handle focus
  Expanded --> Removing: Tap remove-dish Trash2
  Removing --> Expanded: dishes.length >= 2 remains
  Removing --> Collapsed: dishes.length drops to 1 (focus returns to edit-recipe-button)
```

## 3 · Read-Only Past Days, Hosting & Pending Guards

```mermaid
flowchart TD
  State{"Day temporal & plan flags"} --> Past{"isPast (strictly before Today)"}
  Past -->|"Yes"| PastCard["Tier 3 bg-cream surface: read-only, omits Swap, Trash2, dish DragHandle & Add a dish"]
  Past -->|"No (Today or future)"| Pending{"day._isPending?"}
  Pending -->|"Yes"| PendingBadge["Disable expand/Swap; VoteCountBadge shows Not saved yet"]
  Pending -->|"No"| HostCheck{"isHostingChosen?"}
  HostCheck -->|"Yes"| HostRules["Show hosting subtitle; hide Slot 1 Trash2 and all dish DragHandles (fixed main)"]
  HostCheck -->|"No"| FullEdit["Full edit: Swap + day/dish DragHandles + Trash2 + Add a dish footer"]
  CollapsedState["Collapsed multi-dish day"] --> PrepCheck{"Some dishes prepared, not all?"}
  PrepCheck -->|"Yes (and not past)"| PartialPill["Show badge: N of M dishes prepared"]
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control             | Locale key                        | English                                                            | French                                                                              |
| --------------------------- | --------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Today divider               | `planner.today`                   | Today                                                              | Aujourd’hui                                                                         |
| Empty slot CTA              | `planner.planSupper`              | Plan supper                                                        | Planifier le souper                                                                 |
| Collapsed disclosure        | `planner.withDishes`              | with {{dishes}}                                                    | avec {{dishes}}                                                                     |
| Expanded top bar            | `planner.dishesHide`              | {{count}} dishes · Hide                                            | {{count}} plats · Masquer                                                           |
| Add dish footer & pivot row | `planner.addDish`                 | Add a dish                                                         | Ajouter un plat                                                                     |
| Pivot row subtitle          | `planner.addDishSubtitle`         | Add a side, salad, dessert, or another dish                        | Ajouter un accompagnement, une salade ou un autre plat                              |
| Day-level swap button       | `planner.choosePathTitle`         | Change this recipe                                                 | Changer cette recette                                                               |
| Remove dish ARIA            | `planner.removeDishAria`          | Remove {{name}}                                                    | Retirer {{name}}                                                                    |
| Dish drag handle ARIA       | `planner.holdToReorderDish`       | Hold to reorder {{name}}                                           | Maintenir pour réorganiser {{name}}                                                 |
| Dish drag instructions      | `planner.reorderDishInstructions` | Hold to reorder. Use the Up and Down arrow keys to move this dish. | Maintenir pour réorganiser. Utilisez les flèches Haut et Bas pour déplacer ce plat. |
| Partial prep progress       | `planner.dishesPreparedProgress`  | {{prepared}} of {{total}} dishes prepared                          | {{prepared}} sur {{total}} plats préparés                                           |
| Dish prepared date          | `cook.preparedOn`                 | Prepared {{date}}                                                  | Préparé {{date}}                                                                    |
| Pending save badge          | `planner.pendingNotSaved`         | Not saved yet                                                      | Pas encore enregistré                                                               |
| Unvoted meal badge          | `planner.chosen`                  | Chosen                                                             | Choisie                                                                             |

## Accessibility & Layout Contract

- **Slot 1 hierarchy without pill noise:** Expanded Slot 1 renders `border-l-[3px] border-l-garden-fill bg-sage-50/50` to mark the headline dish with zero added "Primary" pill.
- **Touch targets & keyboard parity:** `dish-line-toggle`, `change-recipe-button`, `remove-dish-*`, `add-dish-button`, and `DragHandle` all satisfy `min-h-12` (`48px`); dish reordering supports `250ms` hold-to-drag plus `ArrowUp`/`ArrowDown` with focus restored after commit.
- **Narrow 320px French reflow:** Card actions wrap cleanly inside `max-[360px]:flex-col` / `flex-wrap`, headings use `break-words`, and missing thumbnails render `bg-cream text-garden-ink` with a `UtensilsCrossed` icon.
- **Focus recovery on collapse:** When removing a dish drops a day from `2` to `1` while expanded, `PlannerDayCard` automatically collapses the drawer and restores focus to `[data-testid="edit-recipe-button"]`.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/app/(app)/planner/_components/PlannerDayDishDrawer.tsx:246`: Expanded header still renders the day-level `PlannerDragHandle` beside `change-recipe-button` when `!isReadOnly`, conflicting with the `planner-multi-dish-card-suite.svg` contract ("Expanded = dish-level grabber only; day drag hidden so only one grabber mode appears at a time").
  - `pwa/src/app/(app)/planner/_components/PlannerDayMealBody.tsx:165,168,275,346,348`: Uses raw alpha classes (`bg-sage/10`, `bg-charcoal/5`, `active:bg-terracotta/10`, `group-hover:bg-terracotta/10`) instead of semantic tokens (`bg-sage-50`, `bg-cream`, `bg-terracotta-50`).
  - `pwa/src/app/(app)/planner/_components/PlannerDayCard.tsx:136`: Today separator line uses `bg-terracotta/15` instead of semantic `bg-hearth-line`.
  - `pwa/src/app/(app)/planner/_components/PlannerDayDishDrawer.tsx:387`: Add-dish footer hover/active uses `hover:bg-terracotta-50/60 active:bg-terracotta/10` instead of solid `hover:bg-terracotta-50 active:bg-terracotta-100`.
  - `pwa/src/app/(app)/planner/_components/PlannerDayMealBody.tsx:159,289,343`: Non-cooking, recipe-open, and empty meal buttons omit explicit `type="button"`.
