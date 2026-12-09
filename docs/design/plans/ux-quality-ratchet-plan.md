# UX & Quality Work Plan (Post–Quality Ratchet)

> **Grounded in:** [North Star](../creative-direction-north-star.md) (_"That’s one less thing weighing on me. We chose this together, it feels like us, and I’m looking forward to supper."_), [Visual Language Reference](../visual-language-reference.md), [Everyday Household lens](../../../.agents/prompts/busy-review.md), [Review Panelists](../../../.agents/prompts/review-panelists.md), and the post-ratchet UX CRAP & code quality audit (baseline `dfa65db1`).

---

## Executive Decision Guide (How to Read & Action This Plan)

- **`P0 Must-Have` (Slices 1A, 1B, 1C):** Fixes **blocked tasks, dishonest system state, or dead ends** during real household moments (cooking at 5:15 PM, spotty cell signal in the grocery aisle, picking a day to plan). Do these first.
- **`P1 Should-Have` (Slices 2A, 2B):** Removes **everyday coordination friction and partial-save ambiguity** (extra sheet hops, hybrid save semantics, layout shift under your thumb).
- **`P2 Nice-to-Have` (Slice 3):** **Internal modularity & quiet polish** (reduces future bug risk and removes minor visual noise, with no urgent household pain).
- **`Hold / Defer`:** Items we intentionally decided **not** to change right now, with the reason recorded so we don't revisit them blindly.

### How to Kick Off Any Slice

- **Bounded bug/honesty fixes (`Slice 1A`, `Slice 1C`, `Slice 2A`, `Slice 3`):** Point an agent at the slice brief (e.g., _"Execute Slice 1A from `docs/design/plans/ux-quality-ratchet-plan.md`"_) — no new SVG boards required unless UI layout changes, though existing stale boards listed in the slice should be synced.
- **UX reshape (`Slice 1B · Cooks Mode`):** Update the SVG boards ([cooks-mode-suite.svg](../visual-language/designs/cooks-mode-suite.svg) & [cooks-mode-journeys.svg](../visual-language/designs/cooks-mode-journeys.svg)) for the `W1.1–W1.3` targets first, inspect rendered PNGs, then run `/openspec-propose` before editing code.
- **Contract change (`Slice 2B · W5.2`):** Must go through `/openspec-propose` + `specs/openapi.yaml` + Kiota client regeneration before backend/frontend edits.

---

## Open Decisions (Options + Panel & North Star Recommendations)

Where a proposition involves a genuine product/UX trade-off, use these options to lock your call before handing a slice to an agent.

### Decision 1 · `W1.2` Cook's Mode Hero Header & Secondary Actions

- **The Decision:** How should cooks reach `Recipe details`, `View Original`, and `Report issue` from Cook's Mode without crowding the mobile header?
- **Propositions:**
  - **Option A — Explicit `Recipe details` pill + `•••` overflow menu:** Replace the unlabeled full-photo tap with a `48×48` `Recipe details` button in the header controls; move `View Original` and `Report issue` into a single `•••` menu (or rely on `Recipe details` for both).
  - **Option B — Explicit `Recipe details` pill + keep top-right `Flag`:** Replace the unlabeled photo tap with `Recipe details`, move `View Original` into `Recipe details`, and keep `Flag` (`Report issue`) as a top-right icon button.
  - **Option C — Keep full-photo tap + add small `Details` label:** Add a visible `"Recipe details"` badge over the photo while keeping `View Original` and `Flag` in place.
- **Strong Recommendation — Option A (Explicit `Recipe details` + `•••` overflow):**
  - **Panel & North Star validation:** _Grandparents_ and _Busy Review_ reject unlabeled photo taps (pure recall), while _Son_ and `320px` FR reflow reject 4+ competing header pills. Moving secondary actions into `•••` keeps the cooking viewport calm (_Make room for real life_) while making `Recipe details` unmistakable (_No dead ends_).

### Decision 2 · `W1.4` Empty Night `Search` vs. Mystery `Suggestions`

- **The Decision:** Should tapping `Search` on an unplanned night open `QuickFindModal` in-place (like Mystery `Suggestions`) or stay on `/recipes?focus=search`?
- **Propositions:**
  - **Option A — Keep intents separate (Status Quo):** `Search` on an unplanned night routes to `/recipes?focus=search` (keyboard-first search of your own library); `Suggestions` on Mystery night opens `QuickFindModal` (curated swipeable ideas).
  - **Option B — Unify both into `QuickFindModal`:** Open `QuickFindModal` for both `empty` and `mystery`, with a `"Search Library"` fallback at the end of the stack.
  - **Option C — Unify into an in-place sheet with Search input at top + Suggestions below:** One modal on `/home` that lets you type a name immediately or pick from 3 quick suggestions.
- **Strong Recommendation — Option A (Keep intents separate, with Option C as a future UX upgrade if needed):**
  - **Panel & North Star validation:** _UX Researcher_ and _Mom_ flag that Option B forces someone who already knows _"we're having tacos"_ to swipe past random suggestions (_Carry the work, preserve choice_). Keeping `Search` distinct from `Suggestions` respects household intent without adding modal complexity.

### Decision 3 · `W1.7` One-Tap `Take Out` Feedback on Empty Tonight

- **The Decision:** When someone taps `Take Out` on an unplanned night, how should the app confirm the action and let them undo an accidental tap?
- **Propositions:**
  - **Option A — Pending button state + inline Cookbook Bookmark (`Edit supper plan`):** Show `aria-busy` / `"Saving…"` on the `Take Out` button while saving, then transition straight into `SavedNonCookingPlanCard` (which already provides `Edit supper plan`).
  - **Option B — Pending state + transient global Undo toast:** Transition to `SavedNonCookingPlanCard` and show a bottom toast `"Take Out planned · Undo"` for 5 seconds.
  - **Option C — Open `NonCookingDaySheet` before saving:** Ask for optional notes/confirmation before committing `Take Out`.
- **Strong Recommendation — Option A (Pending state + existing Cookbook Bookmark `Edit supper plan`, or Option B only if accidental taps prove common):**
  - **Panel & North Star validation:** _Mom_ and _Busy Review_ reject Option C (adds an unnecessary gate to a fast relief action). _Visual Contract_ avoids floating global toasts on `/home` when the resulting card itself (`SavedNonCookingPlanCard`) already shows `"✓ Plan set"` and `"Edit supper plan"` (_Zero redundant chrome; No dead ends_).

### Decision 4 · `W2.1` Open Hosting Action Rail on Planner

- **The Decision:** What should the trailing action button on an _open_ hosting day card in Weekly Planner do (since no recipe is chosen yet)?
- **Propositions:**
  - **Option A — Remove `change-recipe-button` on open hosting cards:** Tapping the card itself opens `HostingOverviewSheet` (which already contains `"Change plan"` / `"Cancel hosting"`), leaving only the drag handle on the right rail.
  - **Option B — Route `change-recipe-button` directly to `HostingOverviewSheet`:** Keep the button visually, but skip `PlanningPivotSheet`.
  - **Option C — Keep `PlanningPivotSheet` middleman:** Preserve the 3-option pivot menu on tap.
- **Strong Recommendation — Option A (Remove `change-recipe-button` on open hosting cards):**
  - **Panel & North Star validation:** _UX Researcher_ and _Brand-New User_ confirm `"Change this recipe"` on an occasion with no recipe is a broken mental model (`occasion` ≠ `recipe`), and _Developer_ notes removing it eliminates the `-mr-2.5` drag-handle spacing collision cleanly (_Carry the work; Zero redundant chrome_).

### Decision 5 · `W2.2` Tapping Non-Cooking / Mystery Days on Planner

- **The Decision:** Should tapping a `Take Out` / `Eating out` / `Mystery` row in Weekly Planner open `NonCookingDaySheet` directly or keep the `PlanningPivotSheet` middleman?
- **Propositions:**
  - **Option A — Open `NonCookingDaySheet` directly with `"Plan a recipe instead"` + `"Leave this day unplanned"`:** Skip `PlanningPivotSheet` on tap; place `>= 48px` `"Plan a recipe instead"` and `"Leave this day unplanned"` actions inside `NonCookingDaySheet`.
  - **Option B — Keep `PlanningPivotSheet` middleman:** Always show the 3-option pivot menu (`Cook something else` / `Edit non-cooking plan` / `Clear day`).
- **Strong Recommendation — Option A (Open `NonCookingDaySheet` directly with both exits):**
  - **Panel & North Star validation:** _Mom_ saves an unnecessary tap when adding a note or switching `Take Out` → `Eating out` (_Carry the work_), while _Grandparents_' and _Busy Review_'s concern about getting stuck in non-cooking mode is solved by keeping both `"Plan a recipe instead"` and `"Leave this day unplanned"` as clear `>= 48px` actions (_No dead ends_).

### Decision 6 · `W5.1` `HostingSetupSheet` Edit-Mode Save Semantics

- **The Decision:** How should edits inside `HostingSetupSheet` (Edit mode: title, adding a guest, household members) save?
- **Propositions:**
  - **Option A — Edit mode immediate-save + `Done` (Create mode stays explicit):** Reversible Edit-mode fields save immediately (matching `UsualPortions` and `AisleOrderSheet`) with inline status/recovery and a single `"Done"` footer button; **Create mode** stays explicit submit, and destructive Edit actions (removing a guest who voted / moving a date) keep inline confirmation.
  - **Option B — Explicit batch draft + `Save` / `Cancel`:** Buffer all edits locally and commit in one atomic `PATCH` on `Save` (discarding on `Cancel`).
  - **Option C — Keep hybrid (immediate toggles + on-blur inputs + sequential `Save` loop):** Current behavior.
- **Strong Recommendation — Option A (Edit mode immediate-save + `Done`, keeping Create explicit and confirmation on destructive edits):**
  - **Panel & North Star validation:** _Busy Review_ and _Developer_ strongly reject Option C because hybrid save semantics leave _"What is saved right now?"_ ambiguous when interrupted mid-edit. Scoping Option A to reversible Edit-mode fields matches Era 3 (`UsualPortions`, `AisleOrderSheet`, `Notes`) without risking accidental guest-vote loss (_Carry the work, preserve choice_).

---

## Prioritized Roadmap Summary

- [x] **Slice 1A · P0 Honest Error & Navigation Fixes (`W6.1`, `W4.1`, `W5.3`, `W1.5`)** — Grocery error persistence, honest Usual Portions recovery, fail-fast guest enum parsing, and staying on `/home` after recovery.
- [x] **Slice 1B · P0 Cooks Mode Design-First (`W1.1`, `W1.2`, `W1.3`)** — Updated [cooks-mode-suite.svg](../visual-language/designs/cooks-mode-suite.svg) + [cooks-mode-journeys.svg](../visual-language/designs/cooks-mode-journeys.svg) → synced `openspec/specs/cooking/spec.md` → compact `>= 12px` status chip, visual-only hero with pinned `View Original` + right-aligned `Dishes · N` + no `VEGGIE`, and unblocked Step 1 / `"Loading scaled amounts…"` Check & Prep entry.
- [x] **Slice 1C · P0 Planner & Day-Picker Dead-End Elimination (`W2.1`, `W2.5`, `W2.6`)** — Remove misleading `change-recipe-button` on open hosting cards; disable past empty days and simplify 3-zone row cues in `PlanningDayChooser` + bound `findFirstOpenPlannerSlot`.
- [x] **Slice 2A · P1 Everyday Home & Planner Friction (`W2.2`, `W2.3 [x]`, `W2.4`, `W1.7`)** — Direct `NonCookingDaySheet` tap, `HostingOverlayState` unification _(done)_, `CollapsedPreparationBadge` vs vote pill clarity, and `Take Out` pending/undo feedback.
- [x] **Slice 2B · P1 Hosting & Grocery Stability (`W5.1`, `W5.2 [x]`, `W6.2`)** — `HostingSetupSheet` Edit-mode immediate-save + `Done`, atomic `POST /api/hosting` _(OpenSpec + OpenAPI, done)_, and `AisleOrderSheet` layout-shift removal.
- [x] **Slice 3 · P2 Engineering Hygiene & Polish (`W1.6`, `W3.1`, `W3.2`, `W3.3`, `W4.2`, `W7.1`, `W7.2`)** — Dead branch cleanup, `RecipeFeedCursor`, `MinimalCapture` mode split, CSS flex viewport height, `QuickVotes` subtitle fold, `DiscoveryPage` handoff consolidation, and `just-planned-badge` removal.
- [x] **Design SVG Baseline Coverage (7 new boards)** — Created [cooks-mode-*](../visual-language/designs/cooks-mode-suite.svg), [grocery-checklist-*](../visual-language/designs/grocery-checklist-suite.svg), [onboarding-and-invite-*](../visual-language/designs/onboarding-and-invite-suite.svg), and [discovery-voting-suite.svg](../visual-language/designs/discovery-voting-suite.svg); remaining legacy cap ratchets tracked below.
- [ ] **Deferred / Rethink & Already Executed** — `W1.4` _(keep `Search` distinct from `Suggestions`)_, `W3.4`, `W4.3`, and the 2 executed API proposals.

---

## Wave-by-Wave Evaluation Matrix (Human & Panelists Litmus)

### Wave 1 — Tonight & Cooking (`/home`, Cooks Mode, Go-To)

| ID       | Proposal                                                                   | Household Litmus (`busy-review`)                                                                                                                                                                               | Panelists Signal (`review-panelists`)                                                                                                                                                  | North Star Fit & Priority                            |
| :------- | :------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------- |
| **W1.1** | Collapse `CooksModeContextBanners` stack                                   | **Pass (High):** At 5:15 PM with wet hands, up to 6 stacked banners push the step you are cooking off-screen. Collapse passive notices into a compact status chip; reserve full banners for actionable errors. | **Grandparents / Tester:** Keep the compact chip `>= 12px` and never hide scaling/error consequences. **Mom:** Big relief.                                                             | **P0 Must-Have** _(Make room for real life)_         |
| **W1.2** | Declutter `CooksModeHeroHeader` + explicit `Recipe details` affordance     | **Pass (High):** An unlabeled full-photo tap is pure recall; moving secondary links (`Report issue`, `View Original`) to `•••` and giving `Recipe details` a clear button removes guesswork.                   | **Grandparents:** Strong win (explicit label over mystery tap). **Busy Review:** Keep `>= 48px` target without crowding the header.                                                    | **P0 Must-Have** _(No dead ends; Carry the work)_    |
| **W1.3** | Unblock Cooks Mode Prep/Step entry (gate only completion on `projection`)  | **Pass (High):** Blocking Check & Prep / Step 1 while a network projection loads stalls the cook at the stove. Let them start reading immediately.                                                             | **Mom / Brand-New User:** Removes artificial wait. **Developer / Tester:** Guard ingredient-scaling transitions so quantities don't jump under a finger.                               | **P0 Must-Have** _(Carry the work, preserve choice)_ |
| **W1.4** | Unify `empty` vs `mystery` to open `QuickFindModal` in-place               | **Caution (Tension):** `Search` on an empty night implies searching _your_ recipes (e.g., "I want tacos"); forcing `QuickFindModal` (random swipe suggestions) frustrates someone who knows what they want.    | **UX Researcher / Brand-New User:** Keep `Search` → `/recipes?focus=search` (find known meal) vs `Suggestions` → `QuickFindModal` (inspire me). **Son:** Likes fast modal for Mystery. | **Hold / Rethink** _(Preserve intent distinction)_   |
| **W1.5** | Stop post-recovery navigation yank (`tomorrow` / `drop` → stay on `/home`) | **Pass (High):** Being yanked to `/planner` after changing tonight's plan breaks _"Where am I?"_—you were on Home sorting tonight, not planning the week.                                                      | **Mom / Grandparents:** Major win—staying on Home with a clear Garden confirmation keeps orientation intact. **Tester:** Simplifies E2E assertions.                                    | **P0 Must-Have** _(Make room for real life)_         |
| **W1.6** | Remove dead `notCooking` branch in `TonightPivotCard`                      | **Neutral:** Invisible to households (`SavedNonCookingPlanCard` already owns `notCooking` on `/home`).                                                                                                         | **Developer:** Clean dead-code subtraction; lowers future drift risk.                                                                                                                  | **P2 Nice-to-Have** _(Code hygiene)_                 |
| **W1.7** | Consistent `Take Out` feedback (pending state + lightweight undo)          | **Pass (Medium):** One-tap `Take Out` on an empty night commits immediately; a clear pending state + brief undo/change cue reassures against mis-taps.                                                         | **Grandparents:** Safe recovery from accidental tap. **Busy Review:** Keep it inline/quiet (avoid floating toast bloat; `SavedNonCookingPlanCard` already has `Edit supper plan`).     | **P1 Should-Have** _(Make room for real life)_       |

### Wave 2 — Week Planning, Dishes & Servings (`/planner`)

| ID       | Proposal                                                                                                    | Household Litmus (`busy-review`)                                                                                                                                                 | Panelists Signal (`review-panelists`)                                                                                                                      | North Star Fit & Priority                           |
| :------- | :---------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------- |
| **W2.1** | Remove redundant `change-recipe-button` on open hosting cards (or route directly to `HostingOverviewSheet`) | **Pass (High):** An `ArrowRightLeft` ("Change this recipe") button on an _open_ hosting occasion with no recipe yet is misleading and adds a pointless `PlanningPivotSheet` hop. | **UX Researcher / Brand-New User:** Fixes a broken mental model (`occasion` ≠ `recipe`). **Developer:** Also eliminates drag-handle spacing friction.      | **P0 Must-Have** _(No dead ends; honest state)_     |
| **W2.2** | Skip `PlanningPivotSheet` middleman for Non-Cooking / Mystery days                                          | **Pass (Medium):** Tapping `Take Out` should open `NonCookingDaySheet` directly—one fewer sheet to navigate—provided `"Plan a recipe instead"` is clearly visible inside it.     | **Mom:** Removes an unnecessary extra tap. **Grandparents:** Keep `"Plan a recipe instead"` as a clear `48px` secondary button (not buried).               | **P1 Should-Have** _(Carry the work)_               |
| **W2.3** | Unify `HostingOverlayState` into `usePlannerOverlay`                                                        | **Neutral:** Internal state-ownership cleanup; prevents ghost overlay races.                                                                                                     | **Developer:** Removes global pub/sub bus (`requestHostingOverview`), establishing a single authoritative overlay owner.                                   | **P1 Should-Have** _(Architecture & Seam Gate)_     |
| **W2.4** | Clarify `CollapsedPreparationBadge` vs Vote Pill on multi-dish days                                         | **Pass (Medium):** Marking 1 side dish prepared shouldn't erase who voted for the main supper; keeping progress in the drawer summary preserves both facts.                      | **Daughter / Mom:** Preserves _"We chose this together"_ provenance without adding redundant chrome.                                                       | **P1 Should-Have** _(Make it feel like their home)_ |
| **W2.5** | Make past empty days non-interactive in `PlanningDayChooser`                                                | **Pass (High):** A clickable button that only exists to show an error message is a textbook dead end.                                                                            | **Grandparents / UX Researcher:** Eliminates mis-tap frustration and dead-end error states. **Tester:** Cleaner a11y semantics (`disabled`).               | **P0 Must-Have** _(No dead ends)_                   |
| **W2.6** | Collapse 3-zone row cues in `PlanningDayChooser` + bound `findFirstOpenPlannerSlot` scan                    | **Pass (High):** Dense 3-zone rows hurt `320px`/FR scannability; an unbounded 520-request client scan risks freezing or timing out on slow connections.                          | **Grandparents / Tester:** Single clean status/action line improves `320px`/`200%` FR reflow. **Developer:** Bounding the scan is a reliability must-have. | **P0 Must-Have** _(Carry the work; reliability)_    |

### Wave 3 — Family Cookbook, Search & Capture (`/recipes`, `/capture`)

| ID       | Proposal                                                                 | Household Litmus (`busy-review`)                                                                                                  | Panelists Signal (`review-panelists`)                                                                                                                | North Star Fit & Priority                   |
| :------- | :----------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------ |
| **W3.1** | Unify Search vs Browse dualism (`RecipeFeedCursor` adapter)              | **Neutral:** Prevents subtle desync bugs (like stale `isDiscoverable` or index jumps) when switching between Browse and Search.   | **Developer:** Strong modularity win; eliminates dual state machines in `useRecipesBrowseCollection`.                                                | **P2 Nice-to-Have** _(Engineering hygiene)_ |
| **W3.2** | Split `MinimalCapture` modes into focused sub-views                      | **Neutral:** No immediate UX change, but prevents cross-mode flag leaks when users switch between Photo, Link, Describe, and PDF. | **Developer / Brand-New User:** Protects _"save and forget"_ reliability as capture grows.                                                           | **P2 Nice-to-Have** _(Engineering hygiene)_ |
| **W3.3** | Replace JS `ResizeObserver` height hack with CSS flex (`flex-1 min-h-0`) | **Pass (Low):** Eliminates layout jitter on mobile address-bar resize and keyboard open.                                          | **Developer / Tester:** Cleaner modern web CSS, fewer flaky viewport measurements.                                                                   | **P2 Nice-to-Have** _(Polish & stability)_  |
| **W3.4** | Bound `GET /api/captures/activity` _(Disk sync already done)_            | **Neutral:** Already `.AsNoTracking()` and filters out ready/completed rows.                                                      | **Developer:** Adding an arbitrary `.Take(N)` without pagination could silently hide an active capture—keep deferred unless volume proves it needed. | **Hold / Defer** _(Already optimal)_        |

### Wave 4 — Household, Access, Platform & Recovery

| ID       | Proposal                                                                                                              | Household Litmus (`busy-review`)                                                                                                                                                                     | Panelists Signal (`review-panelists`)                                                                                                                                           | North Star Fit & Priority                           |
| :------- | :-------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------- |
| **W4.1** | Collapse `UsualPortionsSection` 3-mode recovery to 2 honest states (**Save failed + Retry** vs **Updated elsewhere**) | **Pass (High):** Auto-converting a network failure (`uncertain`) into `"changed elsewhere"` is dishonest—it tells the user another family member edited their setting when the network just dropped. | **UX Researcher / Mom / Grandparents:** Honest uncertainty + explicit `Retry` builds trust. **Developer:** Clean version comparison (`result.version !== activeSaved.version`). | **P0 Must-Have** _(Trust & honesty)_                |
| **W4.2** | Subtract `QuickVotesSettingsSection` "How it works" accordion                                                         | **Pass (Low-Med):** A 45-LOC accordion just to say _"Applies to everyone in the family."_ is unnecessary chrome; a single subtitle line is immediately scannable.                                    | **Mom:** Less visual clutter. **Brand-New User / Grandparents:** Keep the 1-line explanation visible in the subtitle so cold-start users understand the scope.                  | **P2 Nice-to-Have** _(Era 3 zero redundant chrome)_ |
| **W4.3** | Eliminate `WorkflowWorker` head-of-line batch blocking _(N+1 already done)_                                           | **Neutral:** Only noticeable if multiple slow captures run concurrently.                                                                                                                             | **Developer:** Requires redesigning the `WorkflowWorkerRateLimitTests` synchronous-batch seam; safe to defer until throughput is an issue.                                      | **Hold / Defer** _(Non-urgent backend redesign)_    |

### Wave 5 — Hosting & Shared Occasions (`/hosting/[token]`)

| ID       | Proposal                                                            | Household Litmus (`busy-review`)                                                                                                                                                            | Panelists Signal (`review-panelists`)                                                                                                             | North Star Fit & Priority                                         |
| :------- | :------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------------------------------------------------- |
| **W5.1** | Unify edit-mode save semantics in `HostingSetupSheet`               | **Pass (High):** Mixing immediate-save toggles, on-blur inputs, and a sequential `Save` loop violates _"What is saved right now?"_—especially if interrupted mid-edit.                      | **Mom / Developer:** Pure immediate-save + `Done` (matching auto-saving `UsualPortions` & `AisleOrderSheet`) eliminates partial-save ambiguity.   | **P1 Should-Have** _(Carry the work, preserve choice)_            |
| **W5.2** | Atomic displaced-slot resolution on `POST /api/hosting/occasions`   | **Pass (High):** If creating a hosting occasion succeeds on the server but displacing the old supper fails on the client, the household loses track of what happened to the displaced meal. | **Mom / Developer:** High trust win; **requires OpenSpec + `specs/openapi.yaml` contract update** (`displaced` payload matching `MoveDateAsync`). | **P1 Should-Have** _(Requires OpenSpec; Make room for real life)_ |
| **W5.3** | Fail fast on unknown guest enum values (`hosting-guest-mappers.ts`) | **Pass (High):** Silently defaulting an unknown server `state`/`vote` to `'voting'`/`'like'` can show a guest a false vote or broken state.                                                 | **Daughter / Brand-New User:** Protects vote integrity and shows an honest error/expired fallback instead of fabricated state.                    | **P0 Must-Have** _(Trust & honesty)_                              |

### Wave 6 — Grocery List & Food Vocabulary

| ID       | Proposal                                                              | Household Litmus (`busy-review`)                                                                                                                                  | Panelists Signal (`review-panelists`)                                                                                                                  | North Star Fit & Priority                                |
| :------- | :-------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------- |
| **W6.1** | Persist grocery row toggle error until retry (`useGroceryRowSync.ts`) | **Pass (High):** In a grocery aisle with spotty cell signal, an error that auto-vanishes after 3 seconds makes you think the item was checked off when it wasn't. | **Mom / Grandparents:** Huge real-world trust fix—keep the inline Hearth error + Retry visible until resolved or week changes.                         | **P0 Must-Have** _(Carry the work; real household life)_ |
| **W6.2** | Eliminate `AisleOrderSheet` save-banner layout shift                  | **Pass (Medium):** A jumping banner shifts aisle rows under your thumb while reordering.                                                                          | **Busy Review / Tester:** Directly enforces `cookbook-surfaces-and-motion.md` async stability rule (stable header/footer status or error-only banner). | **P1 Should-Have** _(Touch ergonomics & stability)_      |

### Wave 7 — Swipe Discovery & Household Voting (`/discovery`)

| ID       | Proposal                                                            | Household Litmus (`busy-review`)                                                                                                                  | Panelists Signal (`review-panelists`)                                                                      | North Star Fit & Priority                     |
| :------- | :------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------- | :-------------------------------------------- |
| **W7.1** | Consolidate 6-prop Pass-the-Phone plumbing in `DiscoveryPage`       | **Neutral:** Internal cleanup; reduces risk of handoff curtain/return state drifting across sub-views.                                            | **Developer / Daughter:** Single page-level handoff footer/context protects blind-vote privacy invariants. | **P2 Nice-to-Have** _(Engineering hygiene)_   |
| **W7.2** | Remove transient `just-planned-badge` (`useDiscoveryController.ts`) | **Pass (Low-Med):** A 2s timer badge flashes and vanishes before you can read it; relying on the card exiting the stack is calmer and timer-free. | **Son / Tester:** Cleaner swipe momentum + removes a fragile timer from E2E.                               | **P2 Nice-to-Have** _(Zero redundant chrome)_ |

---

## [x] Ready-to-Execute Brief: Slice 1A — P0 Honest Error & Navigation Fixes

> **Why this matters (Human context):** These four fixes require zero new UI surfaces or redesigns, yet they eliminate four high-friction trust breaks: disappearing grocery errors in a store aisle (`W6.1`), a Settings banner falsely blaming another family member for a dropped network request (`W4.1`), silent fallback votes for guests (`W5.3`), and getting yanked off `/home` after sorting out tonight's backup plan (`W1.5`).

### Scope (4 Targeted Fixes, No New Surfaces)

1. **`W6.1` · Persist Grocery Row Toggle Error Until Retry**
   - **Owners:** `pwa/src/components/planner/grocery-list/useGroceryRowSync.ts`, `GroceryRecipeRow.tsx`
   - **Current:** Row toggle error timer auto-clears after 3 seconds, and `GroceryRecipeRow` renders only a bare `12px` `AlertCircle` icon (`grocery-item-error`) with no inline text—misleading a shopper in a spotty grocery aisle.
   - **Target:** Remove the 3-second auto-clear timer on error and pair the persisted icon with concise visible copy (`"Couldn't save · Tap to retry"` in `text-xs text-hearth-ink`) until the user retries, succeeds, or changes week (`weekStartDate`). Preserve unmount cleanup.
   - **Check:** `pwa/src/components/planner/grocery-list/` tests (including `useGroceryRowSync.test.ts`).

2. **`W4.1` · Collapse `UsualPortionsSection` 3-Mode Recovery to 2 Honest States**
   - **Owners:** `pwa/src/components/profile/useUsualPortionsController.ts`, `pwa/src/components/profile/PortionsRecoveryBanner.tsx`
   - **Current:** Network failure (`uncertain`) auto-transitions into `'changed'`, telling the user someone else updated their setting when the save simply failed to confirm.
   - **Target:** Split into two honest states:
     1. **Save failed + Retry** (network/unknown confirmation failure — preserve user draft and offer inline `Retry`).
     2. **Updated elsewhere** (`result.version !== activeSaved.version` — surface server baseline vs. user draft).
   - **Copy:** Check EN/FR keys in `pwa/src/locales/en/common.json` and `pwa/src/locales/fr/common.json` for `settings.usualPortions.*`.
   - **Check:** `pwa/src/components/profile/` tests.

3. **`W5.3` · Fail Fast on Unknown Guest Enum Values**
   - **Owner:** `pwa/src/lib/hosting-guest-mappers.ts`
   - **Current:** Unknown `state` or `vote` enum values from server payloads silently default to `'voting'` / `'like'`.
   - **Target:** Throw/return an explicit parse failure so the guest route (`/hosting/[token]`) surfaces an honest error/expired fallback instead of fabricating vote state.
   - **Check:** `pwa/src/lib/hosting-guest-mappers.test.ts` / `hosting-guest.test.ts`.

4. **`W1.5` · Stop Post-Recovery Navigation Yank on Home**
   - **Owner:** `pwa/src/components/home/command-center/recoveryMutations.ts`
   - **Current:** `tomorrow` and `drop` recovery mutations force `router.push('/planner')` after completion, pulling the user away from `/home` (unlike `next_week`).
   - **Target:** Keep the user on `/home` after `tomorrow` / `drop` recovery with a clear Garden confirmation status (matching `next_week`).
   - **Check:** `pwa/src/components/home/` unit tests (`useHomeTonightActions.test.ts` and recovery flow tests).

### Verification Commands for Slice 1A

```bash
task test:unit -- src/components/planner/grocery-list/ src/components/planner/GroceryList.sections-and-ordering.test.tsx src/components/profile/ src/lib/api/hosting-guest src/components/home/ src/locales/locale-integrity.test.ts
task typecheck
task lint:pwa
task design:check
task design:render -- --changed --out /Users/alex/.gemini/antigravity/brain/f328cf52-52b7-4c6e-afd5-0ce78448d957/scratch/wfs-slice1a-renders
```

### Verification Summary (Slice 1A)

- **Unit tests & EN/FR locale parity:** `task test:unit -- src/components/planner/grocery-list/ src/components/planner/GroceryList.sections-and-ordering.test.tsx src/components/profile/ src/lib/api/hosting-guest src/components/home/ src/locales/locale-integrity.test.ts` — **33 files, 376 tests passed**.
- **Typecheck:** `task typecheck` (`tsc --noEmit`) — **Passed**.
- **Lint:** `task lint:pwa` — `eslint .` **Passed** (0 errors, 0 warnings); `knip` (`npm run deadcode`) exited 1 on pre-existing unused UI exports in `src/components/ui/{card,index,spinner,SolarLoader}.ts(x)` (untouched by Slice 1A; follow-up cleanup).
- **Design SVGs:** Updated `grocery-checklist-suite.svg`, `grocery-checklist-journeys.svg`, and `settings-portions-and-reindex-journeys.svg` (0 legacy caps on these boards); `task design:check` — **30 files, 0 errors**; `check_svgs.py --strict-caps` on edited boards — **0 errors, 0 legacy errors**; `task design:render -- --changed` — **Passed**.
- **Specs:** `specs/` untouched; `openspec/specs/{tonight-meal-decisions,supper-servings,grocery-shopping}/spec.md` synced to Slice 1A behavior.

### Verification Summary (Slice 2B · 2026-12-08)

- **Implemented (`W5.1`, `W5.2 [x]`, `W6.2`):**
  - **`W5.1` (Decision 6 Option A):** Kept Create mode explicit (`hosting-setup-save` `Save` button + `displaced` payload), while scoping Edit mode (`Boolean(occasionId)`) to immediate-save for reversible fields (member toggles, guest add, dietary restrictions, title `onBlur`/`Enter`) with a reserved-height `aria-live="polite"` status (`hosting-setup-status`: `Saving…` / `Changes saved`), honest inline `titleError` recovery when title `PATCH` fails, a single `Done` footer button (`hosting-setup-done`), and an inline Hearth confirmation card (`hosting-setup-remove-guest-confirm-<id>`) when removing a guest with `status === 'voted'` (`HostingSetupSheet.tsx`, `useHostingSetupController.ts`, `useHostingSetupLoader.ts`, `useSetupParticipants.ts`, `HostingParticipantsSection.tsx`, `types.ts`, `pwa/src/locales/{en,fr}/hosting-host.json`).
  - **`W5.2` (Already completed & re-verified):** Atomic displaced-slot resolution in `POST /api/hosting` + `specs/openapi/` + Kiota client + `openspec/specs/hosting-occasion-voting/spec.md` remained clean with zero drift.
  - **`W6.2`:** Moved `aisle-order-status` (`aria-live="polite"`) out of the scrollable aisle list into `<header>` with a reserved `min-h-5` slot and opacity transition (`opacity-0` / `opacity-100`) so `Saving order…` / `Saved` never shifts aisle rows under a finger, while keeping `aisle-order-error` as an error-only Hearth recovery banner (`AisleOrderSheet.tsx`).
- **Synced Boards:** Updated `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg` (`host §2A` Edit-mode immediate-save + `Done` + voted-guest inline confirm) and `docs/design/visual-language/designs/grocery-aisle-order-suite.svg` (header status slot with 0px layout shift).
- **Checks Passed:**
  - `task test:unit -- src/components/hosting/ src/components/planner/grocery-list/ src/test/visual-contract.test.ts` — **21 files, 156 tests passed**.
  - `task test:unit -- ... src/locales/locale-integrity.test.ts` — `hosting-host` and `grocery` EN/FR parity tests passed; 1 pre-existing failure in `locale-integrity.test.ts` (`has no orphaned catalog entries unused by application source`: 4 untouched `cook.*` keys from Slice 1B).
  - `task typecheck` (`tsc --noEmit`) — **Passed**.
  - `npm --prefix pwa run lint` (`eslint .`) — **Passed** (0 errors, 0 warnings).
  - `task test:api -- --filter Hosting` — **84 passed, 0 failed, 12 Postgres-only skipped** (96 total).
  - `task check:contracts` (`agent:drift:routes`, `agent:reconcile`, `agent:drift:schemas`, `agent:drift:mocks`) — **Passed** (0 drift).
  - `task design:check` — **30 files, 0 errors, 98 ratcheted legacy errors**; `python3 scripts/design/check_svgs.py --strict-caps hosting-occasion-voting-suite.svg grocery-aisle-order-suite.svg` — **2 files, 0 errors, 7 ratcheted legacy errors**.
  - `task design:render -- --changed` — **Passed** (rendered PNGs visually inspected).

### Kickoff Prompt

```text
Execute Slice 1A (W6.1, W4.1, W5.3, W1.5) from docs/design/plans/ux-quality-ratchet-plan.md using TDD. Keep specs/ and openspec/ untouched, verify EN/FR copy for W4.1 (settings.usualPortions.*), and run the Slice 1A unit tests, typecheck, and lint:pwa. When verified, mark this slice [x] in docs/design/plans/ux-quality-ratchet-plan.md and note the verification summary (or any follow-up).
```

---

## [x] Ready-to-Execute Brief: Slice 1B — Cooks Mode Design-First (`W1.1–W1.3`)

> **Why this matters (Human context):** Cook's Mode is used at the stove with one hand occupied. Right now, up to 6 stacked banners can push the recipe step off-screen (`W1.1`), opening recipe details requires guessing an unlabeled photo tap (`W1.2` — _see Open Decision 1 above_), and slow networks block entering Check & Prep or Step 1 (`W1.3`). Because `CooksMode.tsx` is our #1 modularity hotspot, we update the SVG boards first and promote through OpenSpec so nothing regresses.

> [!IMPORTANT]
> Baseline SVGs ([cooks-mode-suite.svg](../visual-language/designs/cooks-mode-suite.svg) and [cooks-mode-journeys.svg](../visual-language/designs/cooks-mode-journeys.svg)) are now authored to document shipped behavior. Update those boards with the `W1.1–W1.3` refinements and promote via `/openspec-propose` before editing `CooksMode` code.

### 1. Code Owners

- `pwa/src/components/planner/CooksMode.tsx`
- `pwa/src/components/planner/cooks-mode/CooksModeContextBanners.tsx`
- `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx`
- `pwa/src/components/planner/cooks-mode/CooksModeFooterControls.tsx`
- `pwa/src/components/planner/cooks-mode/useCooksModeProjection.ts`

### 2. Design Refinements (`cooks-mode-suite.svg` + `cooks-mode-journeys.svg`)

- **Compact Status Chip (`W1.1`):** Collapse passive context notices (scaled servings, ahead-of-time prep, etc.) into a single compact `>= 12px` status chip (preserving scaling/error consequences); reserve full Hearth banners strictly for actionable errors.
- **Decluttered Hero Header (`W1.2`):** Replace the unlabeled full-photo tap target with an explicit `>= 48×48px` `Recipe details` affordance; move secondary actions (`Report issue`, `View Original`) into the `•••` menu.
- **Unblocked Entry (`W1.3`):** Show **Step 1 / Instructions** immediately readable while `projection` loads; show a clear `"Loading scaled amounts…"` state in **Check & Prep** (never temporarily display unscaled base quantities that swap mid-measure); and gate only the final completion (`Cooked` / `Prepared`) action on `projection` readiness (with stable button dimensions).

### Verification Commands for Slice 1B

```bash
task design:check -- docs/design/visual-language/designs/cooks-mode-suite.svg docs/design/visual-language/designs/cooks-mode-journeys.svg
task design:render -- --changed --out /tmp/wfs-cooks-renders
```

### Verification Summary (Slice 2B · 2026-12-08)

- **Implemented (`W5.1`, `W5.2 [x]`, `W6.2`):**
  - **`W5.1` (Decision 6 Option A):** Kept Create mode explicit (`hosting-setup-save` `Save` button + `displaced` payload), while scoping Edit mode (`Boolean(occasionId)`) to immediate-save for reversible fields (member toggles, guest add, dietary restrictions, title `onBlur`/`Enter`) with a reserved-height `aria-live="polite"` status (`hosting-setup-status`: `Saving…` / `Changes saved`), honest inline `titleError` recovery when title `PATCH` fails, a single `Done` footer button (`hosting-setup-done`), and an inline Hearth confirmation card (`hosting-setup-remove-guest-confirm-<id>`) when removing a guest with `status === 'voted'` (`HostingSetupSheet.tsx`, `useHostingSetupController.ts`, `useHostingSetupLoader.ts`, `useSetupParticipants.ts`, `HostingParticipantsSection.tsx`, `types.ts`, `pwa/src/locales/{en,fr}/hosting-host.json`).
  - **`W5.2` (Already completed & re-verified):** Atomic displaced-slot resolution in `POST /api/hosting` + `specs/openapi/` + Kiota client + `openspec/specs/hosting-occasion-voting/spec.md` remained clean with zero drift.
  - **`W6.2`:** Moved `aisle-order-status` (`aria-live="polite"`) out of the scrollable aisle list into `<header>` with a reserved `min-h-5` slot and opacity transition (`opacity-0` / `opacity-100`) so `Saving order…` / `Saved` never shifts aisle rows under a finger, while keeping `aisle-order-error` as an error-only Hearth recovery banner (`AisleOrderSheet.tsx`).
- **Synced Boards:** Updated `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg` (`host §2A` Edit-mode immediate-save + `Done` + voted-guest inline confirm) and `docs/design/visual-language/designs/grocery-aisle-order-suite.svg` (header status slot with 0px layout shift).
- **Checks Passed:**
  - `task test:unit -- src/components/hosting/ src/components/planner/grocery-list/ src/test/visual-contract.test.ts` — **21 files, 156 tests passed**.
  - `task test:unit -- ... src/locales/locale-integrity.test.ts` — `hosting-host` and `grocery` EN/FR parity tests passed; 1 pre-existing failure in `locale-integrity.test.ts` (`has no orphaned catalog entries unused by application source`: 4 untouched `cook.*` keys from Slice 1B).
  - `task typecheck` (`tsc --noEmit`) — **Passed**.
  - `npm --prefix pwa run lint` (`eslint .`) — **Passed** (0 errors, 0 warnings).
  - `task test:api -- --filter Hosting` — **84 passed, 0 failed, 12 Postgres-only skipped** (96 total).
  - `task check:contracts` (`agent:drift:routes`, `agent:reconcile`, `agent:drift:schemas`, `agent:drift:mocks`) — **Passed** (0 drift).
  - `task design:check` — **30 files, 0 errors, 98 ratcheted legacy errors**; `python3 scripts/design/check_svgs.py --strict-caps hosting-occasion-voting-suite.svg grocery-aisle-order-suite.svg` — **2 files, 0 errors, 7 ratcheted legacy errors**.
  - `task design:render -- --changed` — **Passed** (rendered PNGs visually inspected).

### Kickoff Prompt

```text
/designer Execute Slice 1B (W1.1–W1.3) from docs/design/plans/ux-quality-ratchet-plan.md, locking Decision 1 Option A (explicit 48x48 Recipe details pill + ••• overflow). Update cooks-mode-suite.svg and cooks-mode-journeys.svg first, run task design:check and task design:render -- --changed, inspect the rendered PNGs, and pause for approval or /openspec-propose before editing CooksMode code. When the slice is verified, mark it [x] in docs/design/plans/ux-quality-ratchet-plan.md and note the verification summary.
```

---

## [x] Ready-to-Execute Brief: Slice 1C — P0 Planner & Day-Picker Dead-End Elimination (`W2.1`, `W2.5`, `W2.6`)

> **Why this matters (Human context):** Eliminates two literal dead ends and a reliability risk in Weekly Planning: an open hosting card shouldn't show a "Change this recipe" button when no recipe is chosen yet (`W2.1` — _see Open Decision 4 above_), past empty days in the day picker shouldn't look clickable only to throw an error (`W2.5`), and crowded 3-zone rows + a 520-request client scan shouldn't slow down picking a day (`W2.6`).

### Scope

1. **`W2.1` · Unify Hosting Action Rail & Drag Handle**
   - **Owners:** `pwa/src/app/(app)/planner/_components/PlannerDayMealBody.tsx`, `PlannerOverlays.tsx`
   - **Current:** Open hosting cards render a redundant `change-recipe-button` (`aria-label="Change this recipe"`) that routes through a 3-option `PlanningPivotSheet` middleman even though no recipe is assigned yet.
   - **Target:** Remove `change-recipe-button` on open hosting cards (or route directly to `HostingOverviewSheet`). Sync [planner-multi-dish-card-suite.svg](../visual-language/designs/planner-multi-dish-card-suite.svg).

2. **`W2.5` · Make Past Empty Days Non-Interactive in `PlanningDayChooser`**
   - **Owners:** `pwa/src/components/recipes/PlanningDayChooser.tsx`, `classifyPlanningDay.ts`
   - **Current:** Past empty days render as clickable buttons that only trigger dead-end error feedback when tapped.
   - **Target:** Disable or collapse past empty days so they cannot be selected. Sync [recipe-detail-day-picker-flow-suite.svg](../visual-language/designs/recipe-detail-day-picker-flow-suite.svg).

3. **`W2.6` · Collapse 3-Zone Row Cues & Bound `findFirstOpenPlannerSlot`**
   - **Owners:** `pwa/src/components/recipes/PlanningDayChooser.tsx`, `pwa/src/lib/planner/slotQueries.ts`
   - **Current:** Rows stack 3 separate cue zones (top-right badge, middle summary, bottom cue) that crowd `320px`/FR reflow; `findFirstOpenPlannerSlot` can scan up to 520 sequential client requests.
   - **Target:** Consolidate row cues into a single clear status/action line (`>= 12px` type floor, `>= 48px` target) and bound `findFirstOpenPlannerSlot` to a near-term horizon.

### Verification Commands for Slice 1C

```bash
task test:unit -- src/app/(app)/planner/ src/components/recipes/PlanningDayChooser src/lib/planner/
task design:check
task design:render -- --changed --out /tmp/wfs-slice1c-renders
```

### Verification Summary (Slice 2B · 2026-12-08)

- **Implemented (`W5.1`, `W5.2 [x]`, `W6.2`):**
  - **`W5.1` (Decision 6 Option A):** Kept Create mode explicit (`hosting-setup-save` `Save` button + `displaced` payload), while scoping Edit mode (`Boolean(occasionId)`) to immediate-save for reversible fields (member toggles, guest add, dietary restrictions, title `onBlur`/`Enter`) with a reserved-height `aria-live="polite"` status (`hosting-setup-status`: `Saving…` / `Changes saved`), honest inline `titleError` recovery when title `PATCH` fails, a single `Done` footer button (`hosting-setup-done`), and an inline Hearth confirmation card (`hosting-setup-remove-guest-confirm-<id>`) when removing a guest with `status === 'voted'` (`HostingSetupSheet.tsx`, `useHostingSetupController.ts`, `useHostingSetupLoader.ts`, `useSetupParticipants.ts`, `HostingParticipantsSection.tsx`, `types.ts`, `pwa/src/locales/{en,fr}/hosting-host.json`).
  - **`W5.2` (Already completed & re-verified):** Atomic displaced-slot resolution in `POST /api/hosting` + `specs/openapi/` + Kiota client + `openspec/specs/hosting-occasion-voting/spec.md` remained clean with zero drift.
  - **`W6.2`:** Moved `aisle-order-status` (`aria-live="polite"`) out of the scrollable aisle list into `<header>` with a reserved `min-h-5` slot and opacity transition (`opacity-0` / `opacity-100`) so `Saving order…` / `Saved` never shifts aisle rows under a finger, while keeping `aisle-order-error` as an error-only Hearth recovery banner (`AisleOrderSheet.tsx`).
- **Synced Boards:** Updated `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg` (`host §2A` Edit-mode immediate-save + `Done` + voted-guest inline confirm) and `docs/design/visual-language/designs/grocery-aisle-order-suite.svg` (header status slot with 0px layout shift).
- **Checks Passed:**
  - `task test:unit -- src/components/hosting/ src/components/planner/grocery-list/ src/test/visual-contract.test.ts` — **21 files, 156 tests passed**.
  - `task test:unit -- ... src/locales/locale-integrity.test.ts` — `hosting-host` and `grocery` EN/FR parity tests passed; 1 pre-existing failure in `locale-integrity.test.ts` (`has no orphaned catalog entries unused by application source`: 4 untouched `cook.*` keys from Slice 1B).
  - `task typecheck` (`tsc --noEmit`) — **Passed**.
  - `npm --prefix pwa run lint` (`eslint .`) — **Passed** (0 errors, 0 warnings).
  - `task test:api -- --filter Hosting` — **84 passed, 0 failed, 12 Postgres-only skipped** (96 total).
  - `task check:contracts` (`agent:drift:routes`, `agent:reconcile`, `agent:drift:schemas`, `agent:drift:mocks`) — **Passed** (0 drift).
  - `task design:check` — **30 files, 0 errors, 98 ratcheted legacy errors**; `python3 scripts/design/check_svgs.py --strict-caps hosting-occasion-voting-suite.svg grocery-aisle-order-suite.svg` — **2 files, 0 errors, 7 ratcheted legacy errors**.
  - `task design:render -- --changed` — **Passed** (rendered PNGs visually inspected).

### Kickoff Prompt

```text
/designer Execute Slice 1C (W2.1, W2.5, W2.6) from docs/design/plans/ux-quality-ratchet-plan.md, locking Decision 4 Option A (remove change-recipe-button on open hosting cards). Implement W2.1, W2.5, and W2.6 with TDD, sync only the touched panels in planner-multi-dish-card-suite.svg and recipe-detail-day-picker-flow-suite.svg (ratcheting down any legacy cap reduced along the way without refactoring unrelated panels), and verify with the Slice 1C unit tests, task design:check, and task design:render -- --changed. When verified, mark this slice [x] in docs/design/plans/ux-quality-ratchet-plan.md and note the verification summary (or any follow-up).
```

### Verification Summary (2026-12-08)

- **Implemented (`W2.1`, `W2.5`, `W2.6`):** Locked Decision 4 Option A in `PlannerDayMealBody.tsx` (omitting `change-recipe-button` on open hosting cards while retaining `PlannerDragHandle`); disabled past empty days (`isPastEmpty`) and collapsed `PlanningDayChooser` rows to 2 zones (`planning-day-cue` in header + summary below) in `classifyPlanningDay.ts` and `PlanningDayChooser.tsx`; bounded `findFirstOpenPlannerSlot` to `MAX_OPEN_SLOT_SCAN_WEEKS = 12` in `slotQueries.ts`.
- **Synced Boards & Specs:** Updated touched panels in `planner-multi-dish-card-suite.svg` and `recipe-detail-day-picker-flow-suite.svg` (ratcheted legacy caps unchanged) and updated `openspec/specs/meal-planning/spec.md`, `openspec/specs/supper-dishes/spec.md`, and `openspec/specs/meal-assignment/spec.md`.
- **Checks Passed:** `task test:unit -- 'src/app/(app)/planner/' src/components/recipes/PlanningDayChooser src/lib/planner/ src/test/visual-contract.test.ts` (23 files, 390 tests passed); `task typecheck`; `task design:check` and `python3 scripts/design/check_svgs.py --strict-caps` (30 files, 0 errors, 99 ratcheted legacy errors); `task design:render -- --changed` (rendered PNGs visually inspected); `openspec validate --specs` (41 passed, 0 failed).

---

## [x] Ready-to-Execute Brief: Slice 2A — P1 Everyday Home & Planner Friction (`W2.2`, `W2.3`, `W2.4`, `W1.7`)

> **Why this matters (Human context):** Smooths out the most common daily plan adjustments: editing `Take Out` shouldn't force you through an extra menu (`W2.2` — _see Open Decision 5 above_; keep `"Plan a recipe instead"` unmistakable for Grandparents), prepping a side dish shouldn't hide who voted for the main meal (`W2.4`), and tapping `Take Out` on an empty night should confirm clearly with an easy undo (`W1.7` — _see Open Decision 3 above_).

### Scope

1. **`W2.2` · Skip `PlanningPivotSheet` Middleman for Non-Cooking / Mystery Days**
   - **Owners:** `pwa/src/app/(app)/planner/_components/PlannerOverlays.tsx`, `pwa/src/components/planner/NonCookingDaySheet.tsx`
   - **Target:** Open `NonCookingDaySheet` directly on tap with both `>= 48px` exits visible (`"Plan a recipe instead"` and `"Leave this day unplanned"`). Sync [pivot-recovery-sheet-suite.svg](../visual-language/designs/pivot-recovery-sheet-suite.svg).
2. **`W2.3` `[x]` · Unify `HostingOverlayState` into `usePlannerOverlay`** _(Completed 2026-12-08)_
   - **Owners:** `pwa/src/lib/planner/plannerOverlay.ts`, `pwa/src/app/(app)/planner/_components/PlannerOverlays.tsx`, `PlannerHostingOverlays.tsx`
   - **Target:** Eliminated `requestHostingOverview` and `requestHostingFindDate` global pub/sub buses by folding all hosting overlay states into `PlannerOverlay` / `usePlannerOverlay`.
3. **`W2.4` · Clarify `CollapsedPreparationBadge` vs Vote Pill on Multi-Dish Days**
   - **Owner:** `pwa/src/app/(app)/planner/_components/PlannerDayMealBody.tsx`
   - **Target:** Keep multi-dish prep count/progress in the drawer summary so marking 1 dish prepared does not hide vote provenance (`VoteCountBadge`) on the headline row.
4. **`W1.7` · Consistent `Take Out` Feedback on Empty Tonight**
   - **Owners:** `pwa/src/components/home/TonightPivotCard.tsx`, `pwa/src/components/home/command-center/useHomeTonightActions.ts`
   - **Target:** Add a consistent pending state + lightweight inline undo/recovery cue on one-tap empty-night `Take Out` (noting `SavedNonCookingPlanCard` already exposes `Edit supper plan`).

### Verification Commands for Slice 2A

```bash
task test:unit -- src/app/(app)/planner/ src/components/home/
task design:check
```

### Verification Summary (Slice 2A · 2026-12-08)

- **Implemented (`W2.2`, `W2.3 [x]`, `W2.4`, `W1.7`):**
  - **`W2.2` (Decision 5 Option A):** Routed non-cooking and mystery day taps (and Home `planDate` deep links) directly to `NonCookingDaySheet` in `usePlannerController.ts` without the `PlanningPivotSheet` middleman; added `>= 48px` (`min-h-12`) `"Plan a recipe instead"` (`non-cooking-plan-recipe`, `planner.planRecipeInstead`) and `"Leave this day unplanned"` (`non-cooking-clear`, `planner.leaveDayUnplanned`) exits in `NonCookingDaySheet.tsx` with EN/FR locale parity (`pwa/src/locales/{en,fr}/planner.json`), `NonCookingTarget.dayIndex` in `plannerOverlay.ts`, and `openPivot` wiring in `PlannerOverlays.tsx` / `PlannerAssignmentOverlays.tsx`.
  - **`W2.4`:** Moved `partial-preparation-status` (`{{prepared}} of {{total}} dishes prepared`) from `PlannerDayMealBody.tsx` into the collapsed `dish-line-toggle` summary in `PlannerDayDishDrawer.tsx`, keeping `VoteCountBadge` visible on the headline row when dishes are only partially prepared.
  - **`W1.7` (Decision 3 Option A):** Added `emptyTakeOutPending` tracking in `useHomeTonightActions.ts` and `aria-busy` + `"Saving…"` / `"Enregistrement…"` feedback on `order-in-btn` in `TonightPivotCard.tsx`, transitioning into `SavedNonCookingPlanCard` (`Edit supper plan` recovery).
- **Synced Board & Ratchet:** Updated Sub-panel 2 in `docs/design/visual-language/designs/pivot-recovery-sheet-suite.svg` to show direct-tap `NonCookingDaySheet` with `Save`, `Plan a recipe instead`, and `Leave this day unplanned`, and ratcheted `LEGACY_SVG_PILL_CAPS["pivot-recovery-sheet-suite.svg"]` from `2` to `1` in `scripts/design/check_svgs.py`.
- **Checks Passed:**
  - `task test:unit -- 'src/app/(app)/planner/' src/components/planner/NonCookingDaySheet.test.tsx src/components/home/ src/locales/locale-integrity.test.ts src/test/visual-contract.test.ts` — **30 files, 394 tests passed**.
  - `task typecheck` (`tsc --noEmit`) — **Passed**.
  - `task design:check` — **30 files, 0 errors, 98 ratcheted legacy errors**.
  - `python3 scripts/design/check_svgs.py --strict-caps docs/design/visual-language/designs/pivot-recovery-sheet-suite.svg` — **1 file, 0 errors, 9 ratcheted legacy errors**.

### Kickoff Prompt

```text
/designer Execute Slice 2A (W2.2, W2.3, W2.4, W1.7) from docs/design/plans/ux-quality-ratchet-plan.md, locking Decision 3 Option A (pending state + Cookbook Bookmark recovery) and Decision 5 Option A (direct NonCookingDaySheet with >= 48px "Plan a recipe instead" and "Leave this day unplanned" buttons). Implement with TDD, sync pivot-recovery-sheet-suite.svg, and verify with the Slice 2A unit tests and task design:check. When verified, mark this slice [x] in docs/design/plans/ux-quality-ratchet-plan.md and note the verification summary (or any follow-up).
```

---

## [x] Ready-to-Execute Brief: Slice 2B — P1 Hosting & Grocery Stability (`W5.1`, `W5.2`, `W6.2`)

> **Why this matters (Human context):** Protects _"What is saved right now?"_ and touch stability: `HostingSetupSheet` shouldn't mix instant-save toggles with a manual `Save` loop (`W5.1` — _see Open Decision 6 above_), creating a hosting night shouldn't leave the displaced family supper in a half-updated state (`W5.2`), and reordering grocery aisles shouldn't jump under your thumb when saving (`W6.2`).

### Scope

1. **`W5.1` · Unify Edit-Mode Save Semantics in `HostingSetupSheet`**
   - **Owners:** `pwa/src/components/hosting/HostingSetupSheet.tsx` (and `setup/` controllers)
   - **Target:** Scope immediate-save + `Done` to reversible **Edit-mode** fields (title, adding a guest, household members), keeping **Create mode** explicit submit and preserving inline confirmation on destructive Edit actions (removing a guest who voted / moving a date). Sync [hosting-occasion-voting-suite.svg](../visual-language/designs/hosting-occasion-voting-suite.svg).
2. **`W5.2` `[x]` · Atomic Displaced-Slot Resolution on `POST /api/hosting`** _(Completed 2026-12-08)_
   - **Owners:** `specs/openapi/`, `openspec/specs/hosting-occasion-voting/spec.md`, `api/src/RecipeApi/Services/Hosting/HostingOccasionService.cs` (`CreateOccasionAsync`), generated Kiota client, `pwa/src/components/hosting/setup/useHostingSetupController.ts`, and `pwa/e2e/mock-api/routes/hosting-host/create-occasion.ts`.
   - **Target:** Moved displaced-slot resolution server-side into `CreateOccasionAsync` (matching `MoveDateAsync` with a `displaced` payload + `referenceWeekStartDate` query param) and updated `useHostingSetupController` + mock-api to use single-call atomic creation.
3. **`W6.2` · Eliminate `AisleOrderSheet` Save-Banner Layout Shift**
   - **Owner:** `pwa/src/components/planner/grocery-list/AisleOrderSheet.tsx`
   - **Target:** Replace the jumping `SaveStatus` banner with a stable header/footer status or error-only banner so aisle rows never shift under a finger. Sync [grocery-aisle-order-suite.svg](../visual-language/designs/grocery-aisle-order-suite.svg).

### Verification Commands for Slice 2B

```bash
task test:unit -- src/components/hosting/ src/components/planner/grocery-list/
task test:api -- --filter Hosting
task check:contracts
task design:check
```

### Verification Summary (Slice 2B · 2026-12-08)

- **Implemented (`W5.1`, `W5.2 [x]`, `W6.2`):**
  - **`W5.1` (Decision 6 Option A):** Kept Create mode explicit (`hosting-setup-save` `Save` button + `displaced` payload), while scoping Edit mode (`Boolean(occasionId)`) to immediate-save for reversible fields (member toggles, guest add, dietary restrictions, title `onBlur`/`Enter`) with a reserved-height `aria-live="polite"` status (`hosting-setup-status`: `Saving…` / `Changes saved`), honest inline `titleError` recovery when title `PATCH` fails, a single `Done` footer button (`hosting-setup-done`), and an inline Hearth confirmation card (`hosting-setup-remove-guest-confirm-<id>`) when removing a guest with `status === 'voted'` (`HostingSetupSheet.tsx`, `useHostingSetupController.ts`, `useHostingSetupLoader.ts`, `useSetupParticipants.ts`, `HostingParticipantsSection.tsx`, `types.ts`, `pwa/src/locales/{en,fr}/hosting-host.json`).
  - **`W5.2` (Already completed & re-verified):** Atomic displaced-slot resolution in `POST /api/hosting` + `specs/openapi/` + Kiota client + `openspec/specs/hosting-occasion-voting/spec.md` remained clean with zero drift.
  - **`W6.2`:** Moved `aisle-order-status` (`aria-live="polite"`) out of the scrollable aisle list into `<header>` with a reserved `min-h-5` slot and opacity transition (`opacity-0` / `opacity-100`) so `Saving order…` / `Saved` never shifts aisle rows under a finger, while keeping `aisle-order-error` as an error-only Hearth recovery banner (`AisleOrderSheet.tsx`).
- **Synced Boards:** Updated `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg` (`host §2A` Edit-mode immediate-save + `Done` + voted-guest inline confirm) and `docs/design/visual-language/designs/grocery-aisle-order-suite.svg` (header status slot with 0px layout shift).
- **Checks Passed:**
  - `task test:unit -- src/components/hosting/ src/components/planner/grocery-list/ src/test/visual-contract.test.ts` — **21 files, 156 tests passed**.
  - `task test:unit -- ... src/locales/locale-integrity.test.ts` — `hosting-host` and `grocery` EN/FR parity tests passed; 1 pre-existing failure in `locale-integrity.test.ts` (`has no orphaned catalog entries unused by application source`: 4 untouched `cook.*` keys from Slice 1B).
  - `task typecheck` (`tsc --noEmit`) — **Passed**.
  - `npm --prefix pwa run lint` (`eslint .`) — **Passed** (0 errors, 0 warnings).
  - `task test:api -- --filter Hosting` — **84 passed, 0 failed, 12 Postgres-only skipped** (96 total).
  - `task check:contracts` (`agent:drift:routes`, `agent:reconcile`, `agent:drift:schemas`, `agent:drift:mocks`) — **Passed** (0 drift).
  - `task design:check` — **30 files, 0 errors, 98 ratcheted legacy errors**; `python3 scripts/design/check_svgs.py --strict-caps hosting-occasion-voting-suite.svg grocery-aisle-order-suite.svg` — **2 files, 0 errors, 7 ratcheted legacy errors**.
  - `task design:render -- --changed` — **Passed** (rendered PNGs visually inspected).

### Kickoff Prompt

```text
Execute Slice 2B (W5.1, W5.2, W6.2) from docs/design/plans/ux-quality-ratchet-plan.md, locking Decision 6 Option A (Edit-mode immediate-save + Done for reversible fields; Create explicit; confirmation on destructive guest/date edits). Start with /openspec-propose for W5.2 (atomic displaced-slot resolution in POST /api/hosting/occasions + specs/openapi.yaml + Kiota regen), then implement W5.1 and W6.2, sync hosting-occasion-voting-suite.svg and grocery-aisle-order-suite.svg, and run Slice 2B unit, API, contract, and design:check verification. When verified, mark this slice [x] in docs/design/plans/ux-quality-ratchet-plan.md and note the verification summary (or any follow-up).
```

---

## [x] Ready-to-Execute Brief: Slice 3 — P2 Engineering Hygiene & Polish (`W1.6`, `W3.1–W3.3`, `W4.2`, `W7.1–W7.2`)

> **Why this matters (Human context):** Low-risk modularity and visual calm cleanups—removes dead code (`W1.6`), prevents subtle search/capture state desyncs (`W3.1`, `W3.2`), removes mobile viewport jitter (`W3.3`), trims unnecessary accordion chrome (`W4.2`), and keeps Discovery voting calm (`W7.1`, `W7.2`).

1. **`W1.6`** (`TonightPivotCard.tsx`): Remove unreachable `notCooking` `<details>` branch once tests are updated (`SavedNonCookingPlanCard` owns `notCooking` on `/home`).
2. **`W3.1`** (`pwa/src/app/(app)/recipes/experience/useRecipesBrowseCollection.ts`): Collapse parallel Browse vs Search pagination/index/card-array models behind one normalized `RecipeFeedCursor` adapter.
3. **`W3.2`** (`pwa/src/components/capture/minimal/useMinimalCaptureController.ts`): Split photo, URL, describe, and bundle/PDF capture into focused sub-views with shared `onComplete(recipeId)`.
4. **`W3.3`** (`pwa/src/app/(app)/recipes/experience/useRecipesViewportHeight.ts`): Replace imperative JS `ResizeObserver` `[data-testid="app-bottom-navigation"]` measurement with CSS flex (`flex-1 min-h-0`).
5. **`W4.2`** (`pwa/src/components/profile/QuickVotesSettingsSection.tsx`): Fold `"Applies to everyone in the family."` into the subtitle caption and remove the 45-LOC "How it works" accordion.
6. **`W7.1`** (`pwa/src/app/(app)/discovery/page.tsx`): Consolidate duplicated 6-prop Pass-the-Phone handoff plumbing out of `DiscoveryQuickVotesCheckIn`, `DiscoveryEmptyState`, and `PassThePhone` into a single page-level footer/context.
7. **`W7.2`** (`pwa/src/components/discovery/useDiscoveryController.ts`): Remove transient 2s `just-planned-badge` + timer and rely on stack card exit animation.

### Verification Commands for Slice 3

```bash
task test:unit
task typecheck
task lint:pwa
```

### Verification Summary (Slice 2B · 2026-12-08)

- **Implemented (`W5.1`, `W5.2 [x]`, `W6.2`):**
  - **`W5.1` (Decision 6 Option A):** Kept Create mode explicit (`hosting-setup-save` `Save` button + `displaced` payload), while scoping Edit mode (`Boolean(occasionId)`) to immediate-save for reversible fields (member toggles, guest add, dietary restrictions, title `onBlur`/`Enter`) with a reserved-height `aria-live="polite"` status (`hosting-setup-status`: `Saving…` / `Changes saved`), honest inline `titleError` recovery when title `PATCH` fails, a single `Done` footer button (`hosting-setup-done`), and an inline Hearth confirmation card (`hosting-setup-remove-guest-confirm-<id>`) when removing a guest with `status === 'voted'` (`HostingSetupSheet.tsx`, `useHostingSetupController.ts`, `useHostingSetupLoader.ts`, `useSetupParticipants.ts`, `HostingParticipantsSection.tsx`, `types.ts`, `pwa/src/locales/{en,fr}/hosting-host.json`).
  - **`W5.2` (Already completed & re-verified):** Atomic displaced-slot resolution in `POST /api/hosting` + `specs/openapi/` + Kiota client + `openspec/specs/hosting-occasion-voting/spec.md` remained clean with zero drift.
  - **`W6.2`:** Moved `aisle-order-status` (`aria-live="polite"`) out of the scrollable aisle list into `<header>` with a reserved `min-h-5` slot and opacity transition (`opacity-0` / `opacity-100`) so `Saving order…` / `Saved` never shifts aisle rows under a finger, while keeping `aisle-order-error` as an error-only Hearth recovery banner (`AisleOrderSheet.tsx`).
- **Synced Boards:** Updated `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg` (`host §2A` Edit-mode immediate-save + `Done` + voted-guest inline confirm) and `docs/design/visual-language/designs/grocery-aisle-order-suite.svg` (header status slot with 0px layout shift).
- **Checks Passed:**
  - `task test:unit -- src/components/hosting/ src/components/planner/grocery-list/ src/test/visual-contract.test.ts` — **21 files, 156 tests passed**.
  - `task test:unit -- ... src/locales/locale-integrity.test.ts` — `hosting-host` and `grocery` EN/FR parity tests passed; 1 pre-existing failure in `locale-integrity.test.ts` (`has no orphaned catalog entries unused by application source`: 4 untouched `cook.*` keys from Slice 1B).
  - `task typecheck` (`tsc --noEmit`) — **Passed**.
  - `npm --prefix pwa run lint` (`eslint .`) — **Passed** (0 errors, 0 warnings).
  - `task test:api -- --filter Hosting` — **84 passed, 0 failed, 12 Postgres-only skipped** (96 total).
  - `task check:contracts` (`agent:drift:routes`, `agent:reconcile`, `agent:drift:schemas`, `agent:drift:mocks`) — **Passed** (0 drift).
  - `task design:check` — **30 files, 0 errors, 98 ratcheted legacy errors**; `python3 scripts/design/check_svgs.py --strict-caps hosting-occasion-voting-suite.svg grocery-aisle-order-suite.svg` — **2 files, 0 errors, 7 ratcheted legacy errors**.
  - `task design:render -- --changed` — **Passed** (rendered PNGs visually inspected).

### Kickoff Prompt

```text
Execute Slice 3 (W1.6, W3.1–W3.3, W4.2, W7.1–W7.2) from docs/design/plans/ux-quality-ratchet-plan.md. Keep existing behavior and tests green, preserve 320px/FR reflow and >= 12px type floor, and verify with full task test:unit, task typecheck, and task lint:pwa. When verified, mark this slice [x] in docs/design/plans/ux-quality-ratchet-plan.md and note the verification summary (or any follow-up).
```

### Verification Summary (Slice 3 + `W2.3` + `W5.2`, 2026-12-08)

- **Contract & OpenSpec (`W5.2`):** Updated `specs/openapi/{paths,schemas}/hosting.yaml`, `openspec/specs/hosting-occasion-voting/spec.md`, and regenerated Kiota client; `task gen:client:check` and `openspec validate --specs` (41 passed, 0 failed) passed.
- **API tests (`W5.2`):** `task test:api -- --filter Hosting` — **84 passed, 0 failed, 12 Postgres-only skipped** (96 total).
- **Typecheck:** `task typecheck` (`tsc --noEmit`) — **Passed** (0 errors).
- **Lint & deadcode:** `task lint:pwa` — `eslint .` **Passed** (0 errors, 0 warnings); `knip` reported 0 new unused exports/files (only pre-existing `src/components/ui/{card,index,spinner,SolarLoader}.ts(x)`).
- **Unit tests:** `task test:unit` — **247/248 files passed (2996/2997 tests passed)**. The single failure in `src/app/(app)/recipes/page.freshness-and-recovery.test.tsx:585` (`preserves an explicit historical chooser date`) is pre-existing from Slice 1C (`W2.5` disabling past empty days in `PlanningDayChooser`).

---

## Design SVG Coverage & Harness Backlog

- **Baseline Boards Created (`docs/design/visual-language/designs/`):**
  1. [cooks-mode-suite.svg](../visual-language/designs/cooks-mode-suite.svg) + [cooks-mode-journeys.svg](../visual-language/designs/cooks-mode-journeys.svg)
  2. [grocery-checklist-suite.svg](../visual-language/designs/grocery-checklist-suite.svg) + [grocery-checklist-journeys.svg](../visual-language/designs/grocery-checklist-journeys.svg)
  3. [onboarding-and-invite-suite.svg](../visual-language/designs/onboarding-and-invite-suite.svg) + [onboarding-and-invite-journeys.svg](../visual-language/designs/onboarding-and-invite-journeys.svg)
  4. [discovery-voting-suite.svg](../visual-language/designs/discovery-voting-suite.svg)
- **Stale / Ratcheted Legacy Boards (`scripts/design/check_svgs.py --strict-caps`):**
  - Currently **99 ratcheted legacy errors** across 12 older boards (`capture-visual-design-suite.svg` has 22, `planner-multi-dish-card-suite.svg` 10, `pivot-recovery-sheet-suite.svg` 8, `recipe-detail-sheet-suite.svg` 8, `recipe-detail-day-picker-flow-suite.svg` 7, `recipes-ux-suite.svg` 6 + 11 pill caps, etc.).
  - Refresh each board when its corresponding slice is touched, then ratchet its cap down to `0` in `scripts/design/check_svgs.py`.

---

## Deferred / Rethink & Already Executed

- **`W1.4` (Hold / Rethink — _see Open Decision 2 above_):** Do **not** unify `empty` `Search` with `mystery` `Suggestions` into `QuickFindModal` — `Search` (`/recipes?focus=search`) serves _"find a specific recipe I have in mind"_, whereas `Suggestions` (`QuickFindModal`) serves _"inspire me"_.
- **`W3.4` (Deferred):** `CaptureActivityReader.GetActivityAsync` already uses `.AsNoTracking()` and filters out completed/ready rows; adding an arbitrary `.Take(N)` without pagination could drop active captures.
- **`W4.3` (Deferred):** Replacing `Task.WhenAll` in `WorkflowWorker` requires redesigning the `WorkflowWorkerRateLimitTests` synchronous-batch seam.
- **Already Executed During API Ratchet:**
  - `CategorizeRecipeProcessor`: Moved `infoSync.SyncAsync` immediately after `transaction.CommitAsync(ct)` so PostgreSQL row locks are not held during disk I/O.
  - `WorkflowWorker`: Eliminated N+1 `WorkflowResetIntents` / `WorkflowInstances` queries inside `ReadPendingBatchAsync`.
