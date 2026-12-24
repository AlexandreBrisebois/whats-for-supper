# Pivot & Recovery Journeys

**Status:** Shipped (Era 3 · Unified compact pivot/recovery sheets & Cookbook Bookmark no-cook cards)

| Role                                                            | Code owner                                                                                                                           |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Shared Era 3 sheet shell & meal context                         | `pwa/src/components/ui/PivotSheetShell.tsx`                                                                                          |
| Plan B two-step recovery dialog                                 | `pwa/src/components/home/SkipRecoveryDialog.tsx`                                                                                     |
| Plan B Step 1 (3-up no-cook + cook lane)                        | `pwa/src/components/home/skip-recovery/SkipRecoveryStepOne.tsx`                                                                      |
| Plan B Step 2 (original meal disposition)                       | `pwa/src/components/home/skip-recovery/SkipRecoveryStepTwo.tsx`                                                                      |
| In-sheet conflict, retry & abandon view                         | `pwa/src/components/home/skip-recovery/SkipRecoveryConflictView.tsx`                                                                 |
| Hosting-specific recovery choices                               | `pwa/src/components/home/skip-recovery/SkipRecoveryHostingChoices.tsx`                                                               |
| Settled no-cook Cookbook Bookmark card                          | `pwa/src/components/home/command-center/SavedNonCookingPlanCard.tsx`                                                                 |
| Unsettled Mystery night companion card                          | `pwa/src/components/home/TonightPivotCard.tsx`                                                                                       |
| Shared 4-kind inline SVG vignette                               | `pwa/src/components/home/NonCookingVignette.tsx`                                                                                     |
| Planner day pivot sheet                                         | `pwa/src/components/planner/PlanningPivotSheet.tsx`                                                                                  |
| Other plans / non-cooking day sheet                             | `pwa/src/components/planner/NonCookingDaySheet.tsx`                                                                                  |
| EN/FR strings (`home.*`, `planner.*`, `planning.replacement.*`) | `pwa/src/locales/en/home.json`, `pwa/src/locales/fr/home.json`, `pwa/src/locales/en/planner.json`, `pwa/src/locales/fr/planner.json` |

## 1 · Home Plan B Recovery Flow (Zero Extra Menus)

```mermaid
flowchart LR
  Entry["Home: TonightMenuCard Change plan"] --> Step1["SkipRecoveryDialog Step 1 of 2"]
  Step1 -->|"Take Out / Eating out"| Step2["SkipRecoveryDialog Step 2 of 2"]
  Step1 -->|"Made plans"| InlineNote["Inline 1-80 char input + Next"]
  InlineNote -->|"Valid text"| Step2
  Step1 -->|"Suggestions"| QuickFind["QuickFindModal deck"]
  Step1 -->|"Search"| Library["Library search /recipes?planDay=..."]
  QuickFind -->|"Recipe picked"| Step2
  QuickFind -->|"Dismissed"| KeepPlan["Original plan untouched"]
  Library -->|"Recipe picked"| Step2
  Step2 -->|"Move to date"| MoveSave["Atomic move forward + save backup"]
  Step2 -->|"Save for Next Week"| NextWeek["First open slot from next week"]
  Step2 -->|"Remove from date"| Drop["Remove meal; keep recipe in library"]
  MoveSave --> Resolved["SavedNonCookingPlanCard or updated TonightMenuCard"]
  NextWeek --> Resolved
  Drop --> Resolved
```

## 2 · Planner Pivot, Other Plans & Direct Replacement Entry

```mermaid
flowchart TD
  DayCard["Planner day card"] -->|"Tap day or Edit supper plan"| Pivot["PlanningPivotSheet: Planner options"]
  Pivot -->|"Add a dish / Save for Next Week / Remove"| DirectMut["Apply direct day mutation"]
  Pivot -->|"Suggestions / Search library"| PickRepl{"Occupied day?"}
  PickRepl -->|"Yes"| DirectStep2["SkipRecoveryDialog Step 2 direct entry; no Back pill"]
  PickRepl -->|"No"| SaveNew["Save recipe directly to day"]
  Pivot -->|"Other plans / Edit supper plan"| OtherPlans["NonCookingDaySheet: Back returns to Pivot"]
  OtherPlans --> Kinds["4 kinds: Mystery night, Take Out, Eating out, We made plans"]
  Kinds -->|"Save"| Bookmark["Home renders SavedNonCookingPlanCard or Mystery TonightPivotCard"]
  Kinds -->|"Plan a recipe instead"| Pivot
  Kinds -->|"Leave this day unplanned"| ClearDay["Clear day slot"]
```

## 3 · Cookbook Bookmark No-Cook Card Mapping (All 4 Kinds)

```mermaid
flowchart LR
  Plan["SupperPlan on Home"] -->|"kind: eating_out"| EatOut["SavedNonCookingPlanCard: Garden 'Plan set' pill + bistro vignette"]
  Plan -->|"kind: order_in"| TakeOut["SavedNonCookingPlanCard: Garden 'Plan set' pill + counter box vignette"]
  Plan -->|"kind: custom"| Custom["SavedNonCookingPlanCard: Garden 'We made plans' pill + keepsake vignette"]
  Plan -->|"kind: mystery, no ready GOTO"| Mystery["TonightPivotCard: Sunlight 'Deciding tonight' pill + cloche vignette"]
  Plan -->|"kind: mystery, ready GOTO"| GotoCard["TonightPivotCard: Real GOTO photo leads"]
  EatOut --> EditHandoff["Edit supper plan opens dated Planner handoff"]
  TakeOut --> EditHandoff
  Custom --> EditHandoff
  Mystery --> MysteryCTAs["Primary Suggestions + Secondary Take Out; keeps Mystery plan"]
```

## 4 · Partial-Failure & Abandon Recovery Inside the Sheet

```mermaid
stateDiagram-v2
  [*] --> Pending: moving / saving (aria-busy, Close/Back disabled)
  Pending --> Saved: Commit succeeded
  Pending --> Retry: Original updated, new meal failed
  Pending --> Unknown: New meal unconfirmed
  Pending --> Conflict: Plan changed before commit
  Pending --> DispositionUnknown: Original meal unconfirmed
  Pending --> Refresh: Meal saved, refresh failed
  Retry --> ConfirmAbandon: User taps Close
  Conflict --> ConfirmAbandon: User taps Close
  Unknown --> ConfirmAbandon: User taps Close
  DispositionUnknown --> ConfirmAbandon: User taps Close
  ConfirmAbandon --> Retry: Keep editing (autoFocus)
  ConfirmAbandon --> [*]: Leave replacement (completed changes stay)
  Conflict --> [*]: Choose another day / Open date in Planner
  Refresh --> [*]: Refresh plan
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control            | Locale key                         | English                               | French                                   |
| -------------------------- | ---------------------------------- | ------------------------------------- | ---------------------------------------- |
| Plan B eyebrow             | `home.recoveryFlow`                | Plan B                                | Plan B                                   |
| Step progress              | `home.stepOf`                      | Step {{current}} of {{total}}         | Étape {{current}} sur {{total}}          |
| Step 1 heading             | `home.backupPlanTitle`             | What’s the backup plan?               | Qu'est-ce qu'on fait à la place ?        |
| No-cook lane               | `home.notCookingLane`              | Not cooking tonight                   | Pas de cuisine ce soir                   |
| Cook lane                  | `home.cookSomethingElseLane`       | Cook something else                   | Cuisiner autre chose                     |
| Take Out choice            | `home.orderingIn`                  | Take Out                              | À emporter                               |
| Eating out choice          | `planner.eatingOut`                | Eating out                            | Manger à l’extérieur                     |
| Made plans choice          | `home.madePlans`                   | Made plans                            | On a des plans                           |
| Made plans validation      | `planner.nonCookingInvalid`        | Enter a message with 1–80 characters. | Entrez un message de 1 à 80 caractères.  |
| Step 2 context eyebrow     | `home.originalMeal`                | Original meal                         | Repas initial                            |
| Step 2 move action         | `planning.replacement.moveDate`    | Move to {{date}}                      | Déplacer au {{date}}                     |
| Step 2 next-week action    | `home.saveForNextWeek`             | Save for Next Week                    | Garder pour la semaine prochaine         |
| Step 2 remove action       | `planning.replacement.removeDate`  | Remove from {{date}}                  | Retirer du {{date}}                      |
| Abandon confirm title      | `planning.replacement.leaveTitle`  | Leave this replacement?               | Quitter ce remplacement ?                |
| Keep editing CTA           | `planning.replacement.keepEditing` | Keep editing                          | Continuer                                |
| Leave replacement CTA      | `planning.replacement.leave`       | Leave replacement                     | Quitter le remplacement                  |
| Planner options eyebrow    | `planner.choosePathLabel`          | Planner options                       | Options du planificateur                 |
| Other plans eyebrow        | `planner.noCooking`                | Other plans                           | Autres plans                             |
| Mystery night label        | `planner.mysteryNight`             | Mystery night                         | Souper mystère                           |
| Settled status pill        | `home.planSet`                     | Plan set                              | Plan prévu                               |
| Unsettled status pill      | `home.decidingTonight`             | Deciding tonight                      | À décider ce soir                        |
| Bookmark edit CTA          | `planner.editSupperPlan`           | Edit supper plan                      | Modifier le souper                       |
| Empty custom note fallback | `home.noCookingPlanSaved`          | No cooking tonight · plan saved       | Pas de cuisine ce soir · plan enregistré |

## Accessibility & Layout Contract

- **Locked header & zero false affordance:** `PivotSheetShell` locks the top-left eyebrow/subtitle stack across Step 1 ↔ Step 2 and Planner ↔ Other plans (`consistentMinHeight` prevents vertical jumps), places `[Back]` beside `[Close]` on the right, and renders read-only meal context on cream beside a `3.5px` `bg-hearth-fill` bar rather than inside a clickable card.
- **Dual-mode vignette & contrast:** `NonCookingVignette` uses inline SVG driven by CSS custom properties (`var(--role-garden-line)`, `var(--color-sage-50)`, `var(--color-ochre-50)`) with `aria-hidden="true"` and `.cookbook-vignette-decor` hooks for High Contrast AAA simplification.
- **Reflow, targets & motion:** All buttons/tiles enforce `min-h-12` (48px+) targets, `min-w-0 break-words` wrapping at `320px` and 200% zoom, `role="alert"` / `role="status"` announcements inside `SkipRecoveryConflictView`, and `usePrefersReducedMotion()` disabling slide/fade transitions.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/components/home/command-center/SavedNonCookingPlanCard.tsx:80`: `Edit supper plan` `<button>` omits explicit `type="button"`.
  - `pwa/src/components/home/TonightMenuCard.tsx:24` (shared by `SavedNonCookingPlanCard` and `TonightPivotCard`): `TonightCardBase` uses `border-white` instead of `border-chrome-line`, removing the card perimeter border in High Contrast AAA.
  - `pwa/src/components/home/skip-recovery/SkipRecoveryConflictView.tsx:76-77`: feedback icon badge uses translucent `bg-sage/15` and `bg-terracotta/10` instead of opaque dual-mode semantic role fills (`bg-sage-50` / `bg-terracotta-50`).
  - `pwa/src/components/planner/NonCookingDaySheet.tsx:148`: selected choice uses `border-[1.5px] border-garden-line` while `SkipRecoveryStepOne.tsx:135` uses `border-2 border-garden-ink` (inconsistent selected border strength across sibling sheets).
  - `pwa/src/components/home/TonightPivotCard.tsx:164,175,193`: `confirm-goto-btn`, `discover-btn`, and `order-in-btn` omit explicit `type="button"`.
  - `pwa/src/components/home/command-center/SavedNonCookingPlanCard.tsx:66-75`: note helper fallback checks `eating_out` vs `order_in`/`custom` inconsistently when a `custom` plan includes a note (shows `home.takeoutNoCooking` instead of `home.noCookingPlanSaved`).
