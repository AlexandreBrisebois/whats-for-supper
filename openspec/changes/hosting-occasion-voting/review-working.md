# `hosting-occasion-voting` — Pre-Implementation Working Checklist

> [!TIP]
> **How we will go through this file together:** Items marked **Mechanical Fix** have a single clear engineering resolution that preserves your settled product decisions and can be batch-approved in one go. Items marked **UX / Product Call** need an explicit choice between options (the recommended choice is listed first as **Option A (Recommended)**). As we agree on each item, we will mark its checkbox `[x]` and record the final decision in place before updating the OpenSpec files and SVGs.

## Progress Dashboard

| Track       | Scope                                                | Items               | Mix                               | Decided      |
| ----------- | ---------------------------------------------------- | ------------------- | --------------------------------- | ------------ |
| **Track 1** | Guest Tokens, Handoff Security & Privacy             | `W-01` – `W-05`     | 3 Mechanical · 2 UX/Product       | `0 / 5`      |
| **Track 2** | Planner, Tonight Recovery, Occupancy & Moves         | `W-06` – `W-09`     | 2 Mechanical · 2 UX/Product       | `0 / 4`      |
| **Track 3** | Visual Contract, Accessibility & UX Honesty          | `W-10` – `W-13`     | 0 Mechanical · 4 UX/Product       | `0 / 4`      |
| **Track 4** | Routing, SSE Live Updates, Demo Mode & Snapshots     | `W-14` – `W-17`     | 3 Mechanical · 1 UX/Product       | `0 / 4`      |
| **Track 5** | Concurrency, Lifecycle Integrity & API Contracts     | `W-18` – `W-22`     | 2 Mechanical · 3 UX/Product       | `0 / 5`      |
| **Track 6** | EN/FR Copy Table, Empty/Busy States & Focus/Keyboard | `W-23`              | 0 Mechanical · 1 UX/Product       | `0 / 1`      |
| **Track 7** | Slice Sequencing & Test Plan Hardening               | `W-24`              | 1 Mechanical · 0 UX/Product       | `0 / 1`      |
| **Total**   | **All Review Findings & Guess-List Items**           | **`W-01` – `W-24`** | **11 Mechanical · 13 UX/Product** | **`0 / 24`** |

---

## Track 1 — Guest Tokens, Handoff Security & Privacy (`W-01`–`W-05`)

- [ ] **W-01** (`BLK-01` · Mechanical Fix) — Reversible guest invite token storage & `<a.b>` HMAC hazard
  - **Status:** Pending
  - **Refs:** [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L49), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L119-L125), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L199-L211), [HearthAuthenticationHandler.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Infrastructure/HearthAuthenticationHandler.cs#L75-L95)
  - **Problem:** Storing only a one-way SHA-256 hash cannot serve `GET /api/hosting/{id}/participants/{pid}/link` idempotently without breaking already-sent links, while signing `<payload>.<sig>` with raw `HEARTH_SECRET` would be accepted as full `Role=Family` household authentication by `HearthAuthenticationHandler`.
  - **Proposal:** Generate `>= 256-bit` CSPRNG tokens formatted without `.` (`t_<43 base64url chars>`), stored with a unique `token_sha256` index for constant-time lookup **plus** AES-256-GCM `token_ciphertext` encrypted under an HKDF subkey (`HKDF-SHA256(HEARTH_SECRET, "hosting-guest-token-v1")`).
  - **Decision:** _Pending_
  - **Target artifacts:** `design.md`, `specs/hosting-occasion-voting/spec.md`, `specs/household-identity/spec.md`

- [ ] **W-02** (`MAJ-02` · Mechanical Fix) — Vote-only handoff grants & root-owner plus-one rate limiting
  - **Status:** Pending
  - **Refs:** [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L61-L65), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L124-L125), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L199-L202), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L332-L377)
  - **Problem:** Returning a permanent ballot token from `POST /handoff` or `POST /plus-ones` lets a guest hijack another guest's link (breaking Decisions #3 and #4) and lets a caller chain-mint `12 -> 144 -> 1,728` plus-ones per minute across returned tokens.
  - **Proposal:** Return a short-lived, vote-only handoff grant (`h_...`, 30-minute TTL, bound to `(occasionId, targetParticipantId, ownerParticipantId)`) accepted only on `PUT /api/hosting/guest/{grant}/votes/{candidateId}` (forbidding `GET` review, `/handoff`, and `/plus-ones`). Key the `12/min` sliding-window limit to `(occasionId, rootOwnerParticipantId)` with expired-entry eviction.
  - **Decision:** _Pending_
  - **Target artifacts:** `design.md`, `specs/openapi/paths/hosting.yaml`, `specs/hosting-occasion-voting/spec.md`

- [ ] **W-03** (`MAJ-09` · Mechanical Fix) — Scrub internal `Recipe.Id` GUIDs from guest images & redact token paths in logs
  - **Status:** Pending
  - **Refs:** [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L272), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L51), [ScheduleService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.cs#L60), [RecipeController.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Controllers/RecipeController.cs#L431), [Program.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Program.cs#L443-L447)
  - **Problem:** Emitting `/api/recipes/{Recipe.Id}/hero` in guest ballot/reveal payloads leaks internal `Recipe.Id` GUIDs, while Serilog logs raw `/api/hosting/guest/{token}/...` paths in cleartext.
  - **Proposal:** Proxy candidate and winner hero images through `/api/hosting/guest/{token}/candidates/{candidateId}/hero` and `/api/hosting/guest/{token}/winner/hero`, set `Referrer-Policy: no-referrer` on `/hosting/*` responses, and redact guest tokens in Serilog request logging (`Program.cs:445`).
  - **Decision:** _Pending_
  - **Target artifacts:** `design.md`, `specs/openapi/paths/hosting.yaml`, `specs/hosting-occasion-voting/spec.md`

- [ ] **W-04** (`MIN-02` · UX / Product Call) — When `IssuedForSupperDate` is stamped for the `"Date changed"` banner
  - **Status:** Pending
  - **Refs:** [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L56), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L466-L469)
  - **Problem:** Stamping `IssuedForSupperDate` when a guest row is created causes a false `"Date changed"` banner if the household adjusts the supper date before ever sharing or opening the link.
  - **Options:**
    - **Option A (Recommended):** Leave `IssuedForSupperDate = null` until the link is first fetched via `GET .../participants/{pid}/link` or first opened via `GET /guest/{token}`, stamping the occasion's current `SupperDate` at that moment (and updating `IssuedForSupperDate` if the household re-fetches `GET .../link` after moving the date).
    - **Option B:** Stamp `IssuedForSupperDate` at participant creation so any post-setup move triggers the banner.
  - **Decision:** _Pending_
  - **Target artifacts:** `design.md`, `specs/hosting-occasion-voting/spec.md`

- [ ] **W-05** (`MIN-03` + Guess #8, #11 · UX / Product Call) — Past-guest retention, name validation, sorting & member name collisions
  - **Status:** Pending
  - **Refs:** [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L148-L162), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L120), `host §3A` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg))
  - **Problem:** `past-guests` keeps cancelled/unvoted plus-ones forever with no removal path, omits sorting/length/duplication rules, and gives ambiguous `Liked: Maya, Sam, Sam` tallies when a guest shares a household member's name.
  - **Options:**
    - **Option A (Recommended):** Exclude unvoted plus-ones from `Cancelled` occasions in `GET /api/hosting/past-guests`; allow removing a past name (`DELETE /api/hosting/past-guests?name=...`) from `Bring back guests from a past supper`; sort most-recent `supperDate` descending (counting only non-cancelled or previously voted dates, case-insensitive trim dedupe, max 50 items); validate guest names (`1..60` trimmed chars, reject case-insensitive duplicate guest names on the same occasion); and disambiguate colliding Overview chips as `<Name> (guest)` / `<Name> (invité)` only when a household member shares that name.
    - **Option B:** Keep `past-guests` strictly read-only without a delete action while still excluding unvoted cancelled plus-ones, validating `1..60` chars, and disambiguating colliding names in Overview.
  - **Decision:** _Pending_
  - **Target artifacts:** `specs/hosting-occasion-voting/spec.md`, `design.md`, `specs/openapi/paths/hosting.yaml`

---

## Track 2 — Planner, Tonight Recovery, Occupancy & Moves (`W-06`–`W-09`)

- [ ] **W-06** (`BLK-03` · UX / Product Call) — Resolving the Chosen dish-replacement & Home Tonight recovery deadlock
  - **Status:** Pending
  - **Refs:** [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/meal-planning/spec.md#L42-L55), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/tonight-meal-decisions/spec.md#L5-L19), `host §1E` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg#L264-L280)), [SkipRecoveryDialog.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/home/SkipRecoveryDialog.tsx#L341-L662), [useTonightRecoveryFlow.ts](file:///Users/alex/Code/whats-for-supper/pwa/src/components/home/command-center/useTonightRecoveryFlow.ts#L116-L225), [usePlannerSlotActions.ts](<file:///Users/alex/Code/whats-for-supper/pwa/src/app/(app)/planner/_components/usePlannerSlotActions.ts#L77-L90>), [TonightPivotCard.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/home/TonightPivotCard.tsx#L28-L243)
  - **Problem:** Because `SkipRecoveryDialog` is 2-step (Step 1 has only `Not cooking tonight` and `Cook something else`), hiding `Not cooking tonight` and `Just Drop Tonight` makes `Move to Tomorrow` / `Save for Next Week` unreachable standalone from Home and forces `Change dish` / `Cook something else` to move the occasion off its date instead of swapping the dish in place. Also, `HomeCommandCenter` renders `TonightPivotCard` (`Take Out`) on empty nights unless suppressed for an `Open` occasion.
  - **Options:**
    - **Option A (Recommended):** (1) On a `Chosen` hosting day, Planner `Change dish` and Home `Cook something else` replace the winning dish **in place** via `POST /api/schedule/assign` (`requireEmpty: false`), keeping the `Chosen` occasion on its date without opening Step 2 move-away recovery; (2) on Home `SkipRecoveryDialog` Step 1 for a `Chosen` hosting day, hide `Not cooking tonight` and show three standalone actions (`Cook something else`, `Move to Tomorrow`, `Save for Next Week`), updating `host §1E`; (3) in `HomeCommandCenter`, replace `TonightPivotCard` with the `Open` hosting banner whenever Today has an `Open` occasion.
    - **Option B:** Same Home Step 1 and `TonightPivotCard` fix, but when choosing `Cook something else` / `Change dish`, offer a prompt to optionally move the _previous_ dish alone to Tomorrow/Next Week while leaving the `Chosen` occasion + new dish on the original date.
  - **Decision:** _Pending_
  - **Target artifacts:** `specs/tonight-meal-decisions/spec.md` (`MODIFIED`), `specs/meal-planning/spec.md`, `specs/meal-assignment/spec.md` (`MODIFIED`), `design.md`, `tasks.md`, `hosting-occasion-voting-suite.svg` (`host §1E`)

- [ ] **W-07** (`BLK-05` · Mechanical Fix) — Enforcing `Open` & `Chosen` hosting occupancy across Smart Defaults, `Close Voting`, `assign`, `validate`, and `remove`
  - **Status:** Pending
  - **Refs:** [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L47-L68), [SmartDefaultsReader.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/SmartDefaultsReader.cs#L45-L80), [VotingSession.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/VotingSession.cs#L55-L62), [ScheduleService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.cs#L367-L462), [ScheduleService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.cs#L577-L663), [weekStore.ts](file:///Users/alex/Code/whats-for-supper/pwa/src/store/weekStore.ts#L241-L258)
  - **Problem:** Because an `Open` occasion has no `CalendarEvent`, `SmartDefaultsReader`, `VotingSession`, `weekStore` pending suggestions, `PlanningDayChooser`, `AssignRecipeAsync`, `ValidateDayAsync`, and `RemoveRecipeAsync` ignore `Open` / `Chosen` hosting constraints.
  - **Proposal:** Treat active (`Open | Chosen`) `HostingOccasion` dates as occupied in `SmartDefaultsReader` and `PlanningDayChooser`; reject `AssignRecipeAsync`/`AssignEmptySupperAsync` on `Open` dates (`409`); reject `ValidateDayAsync` `Skipped` (`status: 3`) on `Open | Chosen` dates (`409`); reject `RemoveRecipeAsync` on `Chosen` dates (`409`); suppress pending weekly suggestions on `Open` slots in `weekStore`; and add `MODIFIED` deltas to `recipe-discovery`, `meal-assignment`, and `non-cooking-plans`.
  - **Decision:** _Pending_
  - **Target artifacts:** `specs/recipe-discovery/spec.md` (`MODIFIED`), `specs/meal-assignment/spec.md` (`MODIFIED`), `specs/non-cooking-plans/spec.md` (`MODIFIED`), `specs/meal-planning/spec.md`, `design.md`, `tasks.md`

- [ ] **W-08** (`MAJ-01` · UX / Product Call) — `SupperServing` portions across moves, swaps, cancellation & Portions-mode `Follow guest count`
  - **Status:** Pending
  - **Refs:** [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/specs/supper-servings/spec.md#L54-L67), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/specs/meal-planning/spec.md#L586-L595), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/supper-servings/spec.md#L1-L35), [SupperServingsService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/SupperServingsService.cs#L84-L89), [useSupperServingsEditor.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/planner/useSupperServingsEditor.tsx#L418-L450)
  - **Problem:** Existing `supper-servings` and `meal-planning` specs forbid moving date overrides on schedule shifts and forbid per-row reset buttons in Portions mode without `MODIFIED` deltas; vacated source dates retain stale overrides; and `Follow guest count` can trigger `409 ServingConflictException` against dirty drafts in `useSupperServingsEditor`.
  - **Options:**
    - **Option A (Recommended):** Add `MODIFIED` deltas to `supper-servings` and `meal-planning`. When an occasion moves, carry its portion state (whether synced headcount or `Set by hand` manual count) to the destination date and clear the vacated date's `SupperServing` override (or swap overrides cleanly if two occupied dates swap). On `Cancel`, clear any synced override (`Clear the day` always clears; `Keep <Recipe> as supper` preserves the count as a normal manual override). Make `Follow guest count` reconcile `state.version` in `useSupperServingsEditor` without discarding dirty edits on other dates.
    - **Option B:** Same vacated-date clear and `version` reconciliation, except moving an occasion resets any `Set by hand` manual override back to synced guest headcount.
  - **Decision:** _Pending_
  - **Target artifacts:** `specs/supper-servings/spec.md` (`MODIFIED`), `specs/meal-planning/spec.md` (`MODIFIED`), `design.md`

- [ ] **W-09** (`MAJ-11` · Mechanical Fix) — Unified Tomorrow chains through `Open` occasions, Defer spillover & deferred unique date constraint
  - **Status:** Pending
  - **Refs:** [ScheduleService.Tomorrow.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.Tomorrow.cs#L41-L65), [ScheduleService.Defer.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.Defer.cs#L62-L83), [ScheduleService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.cs#L250-L254), [ScheduleService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.cs#L342-L364), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L67-L71)
  - **Problem:** `MoveTomorrowAsync` stops at empty `CalendarEvents` (colliding or dropping shifted `Open` occasions onto the following day's `CalendarEvent`), `DeferCookedSupperAsync` ignores `Open` occasions, `MoveScheduleEventAsync` skips `HostingOccasion` when `toEvent == null`, and moving/swapping consecutive occasions violates a non-deferred active `(supper_date)` unique index (`23505`).
  - **Proposal:** Define occupied date as `CalendarEvent != null || ActiveHostingOccasion != null` in both `MoveTomorrowAsync` (collecting and reverse-shifting both `CalendarEvents` and `HostingOccasions` across contiguous occupied days) and `DeferCookedSupperAsync`; handle `toEvent == null` swaps cleanly in `MoveScheduleEventAsync`; auto-create destination `WeeklyPlan` on cross-week `Change date`; and make the active `(supper_date)` unique constraint `DEFERRABLE INITIALLY DEFERRED` (plus two-phase/reverse updates).
  - **Decision:** _Pending_
  - **Target artifacts:** `design.md`, `specs/meal-rescheduling/spec.md`, `tasks.md`

---

## Track 3 — Visual Contract, Accessibility & UX Honesty (`W-10`–`W-13`)

- [ ] **W-10** (`MAJ-03` · UX / Product Call) — Replacing inaccurate `"only you see your picks"` privacy claim
  - **Status:** Pending
  - **Refs:** `guest §1A` ([hosting-occasion-voting-guest-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg#L49-L67)), `host §3B` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg#L679)), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L177), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L245), [creative-direction-north-star.md](file:///Users/alex/Code/whats-for-supper/docs/design/creative-direction-north-star.md#L43-L54)
  - **Problem:** Telling guests `"only you see your picks"` / `« vos choix restent privés »` (and telling family voters `"only you see your picks"`) contradicts `host §3A`, where every household member sees `Liked: Grandma, Grandpa, Maya, Sam` and `Passed: Uncle Sam`.
  - **Options:**
    - **Option A (Recommended):** Update guest copy to `"Vote on each dish — other guests won't see your picks."` / `« Votez pour chaque plat — les autres invités ne verront pas vos choix. »` and `host §3B` helper copy to `"Tap heart or pass for each dish."`
    - **Option B:** Keep `"only you see your picks"` and change `host §3A` / Overview to show anonymous numeric Like/Pass counts without voter names.
  - **Decision:** _Pending_
  - **Target artifacts:** `specs/hosting-occasion-voting/spec.md`, `hosting-occasion-voting-guest-suite.svg` (`guest §1A`), `hosting-occasion-voting-suite.svg` (`host §3B`)

- [ ] **W-11** (`MAJ-04` · UX / Product Call) — `48 × 48 CSS px` touch targets & replacing `host §4B`'s 7-column calendar at `320 CSS px`
  - **Status:** Pending
  - **Refs:** `host §2A, §2B, §3A, §3D, §4B, §4C` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg)), `guest §1A–§4A` ([hosting-occasion-voting-guest-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg)), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L541-L549), [PlanningDayChooser.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/recipes/PlanningDayChooser.tsx#L160-L191)
  - **Problem:** Seven `48 px` circles cannot fit in a `320 CSS px` viewport (`7 × 48 = 336 px` min), and 8 controls across the SVGs (`EN | FR`, `Invite`, guest remove `×`, sheet close `×`, `All`/`Favorites` pills, `Cast your vote`, `← Back to <Name>`, `Try again`) are drawn under `48 × 48 px`, failing `assertCookbookVisualA11y`.
  - **Options:**
    - **Option A (Recommended):** Replace `host §4B`'s 7-column calendar grid with shipped `PlanningDayChooser`'s vertical 7-day week stepper (`48 × 48` Previous/Next week arrows + full-width `min-h-14` day rows with occupancy/swap badges), and size every interactive button/hit-area to `>= 48 × 48 CSS px` across both SVGs and components.
    - **Option B:** Use a 7-column calendar on viewports `>= 375 px` and switch to the vertical list below `375 px`, while fixing all sub-`48 px` buttons to `>= 48 × 48 CSS px`.
  - **Decision:** _Pending_
  - **Target artifacts:** `hosting-occasion-voting-suite.svg`, `hosting-occasion-voting-guest-suite.svg`, `specs/hosting-occasion-voting/spec.md`

- [ ] **W-12** (`MAJ-05` · UX / Product Call) — Restoring `Edit` / guest removal / family toggles in `Chosen` `HostingOverviewSheet` (`host §3D`)
  - **Status:** Pending
  - **Refs:** `host §3D` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg#L752-L805)), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L101-L125), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L421-L431)
  - **Problem:** `host §3D` replaces `Edit` with `Dish` and renders no remove control on `At the table` rows, leaving no UI path in `Chosen` state to remove a guest, toggle family participation, rename the occasion, or view the read-only shortlist.
  - **Options:**
    - **Option A (Recommended):** Retain `Edit` in `Chosen` `HostingOverviewSheet` (e.g., compact header `Edit` action or 2x2 footer buttons `Change dish` / `Edit details` / `Change date` / `Cancel occasion`) opening `HostingSetupSheet` in its Chosen mode (shortlist read-only; title, household toggles, and guest add/remove active) alongside Overview's inline `Add a late guest`.
    - **Option B:** Add inline remove `×` buttons and household member toggles directly inside `HostingOverviewSheet` (`host §3D`) instead of keeping an `Edit` path to Setup.
  - **Decision:** _Pending_
  - **Target artifacts:** `hosting-occasion-voting-suite.svg` (`host §3D`), `specs/hosting-occasion-voting/spec.md`

- [ ] **W-13** (`MIN-01` + `Q-01` + Guess #12 · UX / Product Call) — Reconciling 8 spec-vs-SVG copy, anatomy & state discrepancies
  - **Status:** Pending
  - **Refs:** `host §1A–§4A` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg)), `guest §1A–§4B` ([hosting-occasion-voting-guest-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg)), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/specs/meal-rescheduling/spec.md#L524)
  - **Problem:** Eight minor mismatches exist between the prose specs and SVG panels (including `Q-01` visual disambiguation of `"Menu's in"` on `host §1B`).
  - **Proposed resolution per sub-item (Option A Recommended: accept all 8 as written; Option B: flag any sub-letter to handle differently):**
    - `13a` (`host §1A`): Remove unspecified yellow `"New"` badge and `border-sunlight-line` from `We're hosting`.
    - `13b` (`host §1B`, addresses `Q-01`): Render shipped `PlannerDayCard`'s fixed `w-11` left date column plus `ArrowRightLeft` + `PlannerDragHandle` on `Chosen` days (making committed `"Menu's in"` cards visually distinct from pending weekly matches); remove unspecified `Ready in 55m`; recipe title opens `RecipeDetailSheet` while `Manage` opens `HostingOverviewSheet`.
    - `13c` (`host §1E`): Include required CTA `Pick tonight's winner in Planner` on Home's Open hosting banner.
    - `13d` (`host §2C`): Use spec copy `Bring back guests from a past supper` and omit unspecified `+1 last time` chip.
    - `13e` (`host §3A / §3D`): Keep visual button label `Invite` (`aria-label="Invite link for <Name>"`) and use wrapping/2x2 footer buttons labeled `Edit`, `Change date`, `Cancel occasion` so FR fits cleanly at `320 CSS px`.
    - `13f` (`guest §3C`): Label the return dock `← Back to <Name>` and return directly to `<Owner>`'s wrap-up card after the borrowed voter finishes (removing the intermediate `"Nice picks, Cousin Alex!"` screen).
    - `13g` (`host §4A`): Replace 4-char sample token `t_9k2m` with realistic truncated opaque token (`t_8xQ9...v4Kp`), keep `Copy link` (or `Copy`), and on fetch failure keep `Copy` disabled alongside inline `Try again` (`Spec` + `SVG` aligned).
    - `13h` (`guest §1A, §4A, §4B` + `host §4B`): Standardize dates to `<Day, Mon D>` (`Sat, Dec 19` / `sam. 19 déc.`) and use gender-neutral French welcome copy (`Vous êtes convié·e` or `Invitation pour le sam. 19 déc.`).
  - **Decision:** _Pending_
  - **Target artifacts:** `hosting-occasion-voting-suite.svg`, `hosting-occasion-voting-guest-suite.svg`, `specs/hosting-occasion-voting/spec.md`, `specs/meal-planning/spec.md`

---

## Track 4 — Routing, SSE Live Updates, Demo Mode & Snapshots (`W-14`–`W-17`)

- [ ] **W-14** (`BLK-02` · Mechanical Fix) — Exempt `/hosting` prefix in root `IdentityValidator` & `LocaleProvider`
  - **Status:** Pending
  - **Refs:** [layout.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/app/layout.tsx#L140), [IdentityValidator.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/identity/IdentityValidator.tsx#L36-L85), [LocaleProvider.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/common/LocaleProvider.tsx#L35), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L96-L103), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/specs/member-context/spec.md#L71-L84)
  - **Problem:** Root `IdentityValidator` redirects `/hosting/[token]` to `/onboarding` -> `/welcome` on 401 `/api/family/me`, and `LocaleProvider` overrides the guest locale selector with `backendLocale` on household tablets.
  - **Proposal:** Exempt `pathname?.startsWith('/hosting')` in both `IdentityValidator.tsx` and `LocaleProvider.tsx`, add both files to `design.md` seams and `tasks.md` Slice 1, and add a `MODIFIED` delta to `member-context`.
  - **Decision:** _Pending_
  - **Target artifacts:** `design.md`, `tasks.md`, `specs/member-context/spec.md` (`MODIFIED`)

- [ ] **W-15** (`BLK-04` · UX / Product Call) — Register all 4 `hosting_*` tables in `RecoverySnapshotService` & choose Demo reset behavior
  - **Status:** Pending
  - **Refs:** [RecoverySnapshotService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/RecoverySnapshotService.cs#L22-L54), [RecoverySnapshotService.Demo.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/RecoverySnapshotService.Demo.cs#L15-L53), [RecoverySnapshotService.VocabularyRestore.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/RecoverySnapshotService.VocabularyRestore.cs#L17-L26), [RecoverySnapshotService.Restore.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/RecoverySnapshotService.Restore.cs#L91-L125)
  - **Problem:** Unclassified `hosting_*` tables break Demo baseline validation (`ValidateDemoInventoryAsync`) and crash snapshot restores (`DELETE FROM recipes` / `family_members`) with PostgreSQL `23503` FK errors.
  - **Options:**
    - **Option A (Recommended):** Register all 4 `hosting_*` tables in FK order in `CurrentTables` (restored on exact backup, pre-cleared on legacy v1–v4 restore) with Demo disposition `"clear"` (`DemoClearTables`) so Demo resets start empty like `weekly_plans` and `calendar_events`.
    - **Option B:** Register all 4 tables in `CurrentTables` with Demo disposition `"restore"` if a seeded demo hosting occasion should survive Demo resets.
  - **Decision:** _Pending_
  - **Target artifacts:** `design.md`, `tasks.md`

- [ ] **W-16** (`MAJ-06` · Mechanical Fix) — Specify `hosting_updated` in OpenAPI SSE schema, `household-live-updates`, and `useScheduleStream.ts`
  - **Status:** Pending
  - **Refs:** [sse-stream-events.yaml](file:///Users/alex/Code/whats-for-supper/specs/openapi/schemas/sse-stream-events.yaml#L4-L25), [useScheduleStream.ts](file:///Users/alex/Code/whats-for-supper/pwa/src/hooks/useScheduleStream.ts#L1-L120), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L126-L137), [tasks.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/tasks.md#L24-L26)
  - **Problem:** `hosting_updated` is absent from `sse-stream-events.yaml`, `household-live-updates`, and `useScheduleStream.ts`, and `design.md:136` makes `week_updated` suppress `hosting_updated` when plus-ones change portions.
  - **Proposal:** Add `HostingUpdatedEvent` (`type: "hosting_updated"`, `occasionId`, `supperDate`, `weekStart`) to `sse-stream-events.yaml`, add a `MODIFIED` delta to `household-live-updates`, add `useScheduleStream.ts` to `design.md`, and emit `hosting_updated` after commit on **every** hosting mutation (additionally emitting `week_updated` whenever `CalendarEvent` or `SupperServing` changes) so both Planner day cards and open `HostingOverviewSheet` refresh live.
  - **Decision:** _Pending_
  - **Target artifacts:** `specs/openapi/schemas/sse-stream-events.yaml`, `specs/household-live-updates/spec.md` (`MODIFIED`), `design.md`, `tasks.md`

- [ ] **W-17** (`MAJ-07` · Mechanical Fix) — Track `X-Demo-Generation` on guest requests & document `412`/`503` in OpenAPI
  - **Status:** Pending
  - **Refs:** [RecoveryBoundaryMiddleware.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Middleware/RecoveryBoundaryMiddleware.cs#L14-L54), [layout.tsx](<file:///Users/alex/Code/whats-for-supper/pwa/src/app/(app)/layout.tsx#L98-L100>), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L121-L125)
  - **Problem:** `RecoveryBoundaryMiddleware` rejects every non-GET `/api/*` request without `X-Demo-Generation` (`412`) when Demo Mode runs on PostgreSQL, and `/hosting/[token]` lacks `DemoResetBoundary`.
  - **Proposal:** Store the latest `X-Demo-Generation` header returned by `GET /api/hosting/guest/{token}` in memory on the guest page and attach it to `PUT /votes`, `POST /handoff`, and `POST /plus-ones` (on `412`, re-fetch `GET /api/hosting/guest/{token}` cleanly); document `DemoGeneration` / `412` / `503` in `specs/openapi/paths/hosting.yaml`.
  - **Decision:** _Pending_
  - **Target artifacts:** `specs/openapi/paths/hosting.yaml`, `design.md`, `tasks.md`

---

## Track 5 — Concurrency, Lifecycle Integrity & API Contracts (`W-18`–`W-22`)

- [ ] **W-18** (`MAJ-08` · UX / Product Call) — Deleted/not-ready recipes, `FamilyMember` deletion & canonical lock order
  - **Status:** Pending
  - **Refs:** [RecipeDbContext.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Data/RecipeDbContext.cs#L163-L166), [RecipePurgeService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/RecipePurgeService.cs#L58-L64), [FamilyService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/FamilyService.cs#L129-L154), [SupperServingsService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/SupperServingsService.cs#L20-L31)
  - **Problem:** Soft-deleting a recipe hides `CalendarEvent.Recipe` behind `DeletedAt == null` filters, `RecipePurgeService` leaves `Chosen` occasions dishless, `FamilyService.DeleteFamilyMember` risks FK violations or stale synced headcounts, and inconsistent table lock orders risk PostgreSQL `40P01` deadlocks.
  - **Options:**
    - **Option A (Recommended):** Reject recipe soft-delete (`409`) while it is the chosen dish of a non-expired `Chosen` occasion or would drop an active `Open` occasion below 2 candidates (`IgnoreQueryFilters()` for past/cancelled occasions; cascade candidates/votes on physical purge); keep already-shortlisted recipes valid if later marked not-ready; on `FamilyMember` deletion, remove them from active occasions and recompute synced headcounts (`FamilyMemberId = null` on past occasions); enforce canonical lock order (`weekly_plans..family_members` before `hosting_occasions`).
    - **Option B:** Allow soft-deleting any recipe anytime (projecting via `IgnoreQueryFilters()` and auto-removing non-chosen candidates if `>= 2` remain) plus the `FamilyMember` and canonical lock fixes.
  - **Decision:** _Pending_
  - **Target artifacts:** `design.md`, `specs/hosting-occasion-voting/spec.md`

- [ ] **W-19** (`MAJ-10` · Mechanical Fix) — Guest/household status codes (`404`/`409`/`410`), concurrency guards & additive participant endpoints
  - **Status:** Pending
  - **Refs:** [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/household-identity/spec.md#L16), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L112-L125), `guest §4B` ([hosting-occasion-voting-guest-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg#L556))
  - **Problem:** `household-identity/spec.md:16` says `"SHALL reject"` expired tokens while `GET /guest/{token}` returns `200 { state: "expired" }`; `/handoff` & `/plus-ones` omit `409`/`410`; full-replace `PUT /{id}` can clobber live guest plus-ones; and concurrent `Open -> Chosen` vs `Cancel` races are unguarded.
  - **Proposal:** Specify `404` for unknown/revoked tokens, `200 { state: "expired" | "chosen" }` on `GET` vs `410` (expired/cancelled) and `409` (`Chosen`) on `PUT`/`POST` (mid-handoff revocation returns borrowed phone cleanly to owner wrap-up); guard `PUT /{id}`, `POST /choose`, and `POST /cancel` with `FOR UPDATE` + `version` / `expectedStatus` (`409` on mismatch); add `POST /api/hosting/{id}/participants` and `DELETE /api/hosting/{id}/participants/{pid}` (for `Add a late guest` & safe removal) and merge guests non-destructively in `PUT /{id}`.
  - **Decision:** _Pending_
  - **Target artifacts:** `specs/household-identity/spec.md`, `specs/hosting-occasion-voting/spec.md`, `design.md`, `specs/openapi/paths/hosting.yaml`

- [ ] **W-20** (Guess #1 & #2 · Mechanical Fix) — `{ data }` response envelope & full OpenAPI DTO field specification
  - **Status:** Pending
  - **Refs:** [SuccessWrappingFilter.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Infrastructure/SuccessWrappingFilter.cs#L1-L64), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L105-L127), [schedule.yaml](file:///Users/alex/Code/whats-for-supper/specs/openapi/schemas/schedule.yaml)
  - **Problem:** `design.md` does not confirm whether `/api/hosting/*` uses `SuccessWrappingFilter`'s `{ data }` envelope and omits field-level DTO schemas for `hosting.yaml`, `schedule.yaml` (`WeekDayViewDto.hostingOccasion`), and `sse-stream-events.yaml`.
  - **Proposal:** Use the standard `SuccessWrappingFilter` `{ data: T }` envelope on all `/api/hosting/*` and `/api/hosting/guest/*` JSON endpoints (`RawJsonResult` not used), and add complete field-level DTO tables in `design.md` before OpenAPI authoring.
  - **Decision:** _Pending_
  - **Target artifacts:** `design.md`, `specs/openapi/schemas/hosting.yaml`, `specs/openapi/schemas/schedule.yaml`

- [ ] **W-21** (Guess #3 · UX / Product Call) — `Menu Reveal` ingredient list projection & scaling (`host §3C`, `guest §4A`)
  - **Status:** Pending
  - **Refs:** [IngredientProjectionService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/IngredientProjectionService.cs#L41-L80), `host §3C` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg)), `guest §4A` ([hosting-occasion-voting-guest-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg#L465-L530))
  - **Problem:** Specs do not state whether `Menu Reveal`'s `"What we're cooking with"` ingredient list shows quantities scaled to the occasion's dated portion count or raw unscaled recipe lines.
  - **Options:**
    - **Option A (Recommended):** Project via `SupperIngredientProjection.Read(recipe, targetServings)` using the occasion's active portion count (`SupperServing.OverrideServings ?? familySettingsDefault`), rendering formatted scaled text when scalable and original line text when unscaled/partial.
    - **Option B:** Show unscaled original recipe ingredient lines regardless of guest headcount.
  - **Decision:** _Pending_
  - **Target artifacts:** `design.md`, `specs/hosting-occasion-voting/spec.md`, `specs/openapi/schemas/hosting.yaml`

- [ ] **W-22** (Guess #5, #6, #7 · UX / Product Call) — Planner deep-link, new household member joins & unidentifed `Cast your vote`
  - **Status:** Pending
  - **Refs:** [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/meal-planning/spec.md#L59), [IdentityHint.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/identity/IdentityHint.tsx), `host §3A` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg))
  - **Problem:** Three small household behaviors are unspecified: how Home deep-links into Planner Overview, whether newly added family members auto-join existing `Open` occasions, and how `Cast your vote` behaves if no `selectedMemberId` is active on the tablet.
  - **Options:**
    - **Option A (Recommended):** (`22a`) Navigate to `/planner?date=<today>&hosting=<id>`, jump to Today's week, open `HostingOverviewSheet`, and strip `hosting` from URL query state; (`22b`) do not retroactively add newly created `FamilyMembers` to already-created occasions (preserve explicit headcount until toggled in Setup); (`22c`) if `selectedMemberId == null` when tapping `Cast your vote`, open an inline picker of unvoted household participants (or auto-select when only one remains).
    - **Option B:** Change any of `22a` / `22b` / `22c` (e.g., auto-include new household members on `Open` occasions).
  - **Decision:** _Pending_
  - **Target artifacts:** `design.md`, `specs/hosting-occasion-voting/spec.md`, `specs/meal-planning/spec.md`

---

## Track 6 — EN/FR Copy Table, Empty/Busy States & Focus/Keyboard (`W-23`)

- [ ] **W-23** (Guess #4, #9, #10 · UX / Product Call) — Full EN/FR copy table, `< 2` recipe empty state, busy guards & modal keyboard rules
  - **Status:** Pending
  - **Refs:** [common.json](file:///Users/alex/Code/whats-for-supper/pwa/src/locales/en/common.json#L454-L455), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md), `host §2B` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg))
  - **Problem:** French (`fr`) strings are missing across host sheets and error states; Setup Step 2 has no empty state for `< 2` planning-ready recipes; and button busy locks and modal focus/`Escape` rules are unspecified.
  - **Proposed defaults (Option A Recommended — adopt table & UX rules below; Option B — revise specific strings/behaviors):**
    - **Empty state (`< 2` planning-ready recipes):** Show `"You need at least 2 planning-ready recipes to start a hosting vote."` / `« Il faut au moins 2 recettes prêtes pour lancer un vote d'accueil. »` with a `Browse recipes` link (`Next` stays disabled until `>= 2` selected).
    - **Busy & concurrency guards:** Disable submit/confirm buttons (`Set up`, `Set the menu`, `Add`, `Move`, `Cancel`) while in-flight; guest `Heart`/`X` buttons prevent double-submission per card while showing saving state; guest `EN <-> FR` switches chrome copy immediately while preserving recipe titles/ingredients in their authored language.
    - **Keyboard & focus:** Each sheet/dialog traps focus, focuses its heading or primary field (`title` input in Setup Step 1, guest `name` in Plus-One) on open, returns focus to its trigger on close, and `Escape` dismisses any nested sub-confirmation (`Pick a winner`, `Cancel occasion`) before closing the parent sheet.
    - **Proposed missing EN / FR pairs (key examples to confirm):**
      - `We're hosting` -> `On reçoit`
      - `Set up the evening and invite guests to vote` -> `Organisez la soirée et invitez vos proches à voter`
      - `Open` / `No menu set` -> `Ouvert` / `Aucun menu choisi`
      - `Voted` / `Opened` / `Not yet` -> `A voté` / `Ouvert` / `Pas encore`
      - `Bring back guests from a past supper` -> `Réinviter des proches d'un souper passé`
      - `Set the menu` -> `Valider le menu`
      - `<count> haven't voted yet — set the menu anyway?` -> `<count> n'ont pas encore voté — valider le menu quand même ?` (singular: `1 n'a pas encore voté...`)
      - `Change date` / `Cancel occasion` -> `Changer la date` / `Annuler l'événement`
      - `Keep <Recipe> as supper` / `Clear the day` -> `Garder <Recipe> pour ce souper` / `Libérer la journée`
      - `Set by hand` / `Follow guest count` -> `Réglé à la main` / `Suivre le nombre de convives`
      - `Pass the phone` / `← Back to <Name>` -> `Passer le téléphone` / `← Retour à <Name>`
      - Plus-one `429` error -> `Too many guests added right now — try again in a minute.` / `Trop d'invités ajoutés pour l'instant — réessayez dans une minute.`
  - **Decision:** _Pending_
  - **Target artifacts:** `design.md`, `specs/hosting-occasion-voting/spec.md`, `tasks.md`

---

## Track 7 — Slice Sequencing & Test Plan Hardening (`W-24`)

- [ ] **W-24** (`MIN-04` · Mechanical Fix) — Fix Slice 1 dependencies, per-slice contract checks & concurrency/move test coverage
  - **Status:** Pending
  - **Refs:** [tasks.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/tasks.md#L47-L259)
  - **Problem:** Slice 1 currently omits `RecoverySnapshotService` (`W-15`) and `IdentityValidator.tsx`/`LocaleProvider.tsx` (`W-14`), defers `IssuedForSupperDate` to Slice 4 (forcing a second EF migration), waits until Slice 6 to run `task check:contracts`, and lacks tests for key concurrency and move edge cases.
  - **Proposal:** Move `IssuedForSupperDate`, `RecoverySnapshotService`, and `IdentityValidator.tsx`/`LocaleProvider.tsx` into Slice 1; run `task check:contracts` (`agent:drift:routes`, `agent:drift:schemas`, `agent:drift:mocks`) at the end of Slices 1, 2, 3, 4, and 6; and add explicit tests for concurrent `choose`/`cancel`, `MoveTomorrowAsync` through an `Open` occasion into a `Planned` day, `DeferCookedSupperAsync` spillover past an `Open` occasion, two-occasion swap, recipe soft-delete guard, and Demo Mode `X-Demo-Generation` on guest POSTs.
  - **Decision:** _Pending_
  - **Target artifacts:** `tasks.md`
