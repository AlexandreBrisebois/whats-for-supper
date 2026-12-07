# `hosting-occasion-voting` — Pre-Implementation Working Checklist

> [!WARNING]
> **HISTORICAL / SUPERSEDED (2026-12-05):** This file is a historical pre-implementation review log from 2026-12-03. Several items recorded here (including `Forget` past guests, manual portions overrides/`Set by hand`, `Cast your vote`, `HostingShortlistPickerSheet`, `Pick tonight's winner in Planner`, and old delta folder names) have since been superseded. **Do not implement from this file.** Use [proposal.md](proposal.md), [design.md](design.md), [tasks.md](tasks.md), and the active delta specs under `specs/` as the sole authority.

> [!NOTE]
> **Smart defaults (2026-12-03):** every item now has a **Smart default (for review)** line. Mechanical items default to the proposal (W-01 and W-07 are refined); UX items default to Option A except **W-21 (Option B)** and the noted refinements in W-04 and W-13. Nothing is decided until you tick the box.

> [!TIP]
> **How we will go through this file together:** Items marked **Mechanical Fix** have a single clear engineering resolution that preserves your settled product decisions and can be batch-approved in one go. Items marked **UX / Product Call** need an explicit choice between options (the recommended choice is listed first as **Option A (Recommended)**). As we agree on each item, we will mark its checkbox `[x]` and record the final decision in place before updating the OpenSpec files and SVGs.

## Progress Dashboard

| Track       | Scope                                                | Items               | Mix                               | Decided       |
| ----------- | ---------------------------------------------------- | ------------------- | --------------------------------- | ------------- |
| **Track 1** | Guest Tokens, Handoff Security & Privacy             | `W-01` – `W-05`     | 3 Mechanical · 2 UX/Product       | `5 / 5`       |
| **Track 2** | Planner, Tonight Recovery, Occupancy & Moves         | `W-06` – `W-09`     | 2 Mechanical · 2 UX/Product       | `4 / 4`       |
| **Track 3** | Visual Contract, Accessibility & UX Honesty          | `W-10` – `W-13`     | 0 Mechanical · 4 UX/Product       | `4 / 4`       |
| **Track 4** | Routing, SSE Live Updates, Demo Mode & Snapshots     | `W-14` – `W-17`     | 3 Mechanical · 1 UX/Product       | `4 / 4`       |
| **Track 5** | Concurrency, Lifecycle Integrity & API Contracts     | `W-18` – `W-22`     | 2 Mechanical · 3 UX/Product       | `5 / 5`       |
| **Track 6** | EN/FR Copy Table, Empty/Busy States & Focus/Keyboard | `W-23`              | 0 Mechanical · 1 UX/Product       | `1 / 1`       |
| **Track 7** | Slice Sequencing & Test Plan Hardening               | `W-24`              | 1 Mechanical · 0 UX/Product       | `1 / 1`       |
| **Track 8** | Dietary Restrictions                                 | `W-25` – `W-28`     | 0 Mechanical · 4 UX/Product       | `4 / 4`       |
| **Total**   | **All Review Findings & Guess-List Items**           | **`W-01` – `W-28`** | **11 Mechanical · 17 UX/Product** | **`28 / 28`** |

---

## Track 1 — Guest Tokens, Handoff Security & Privacy (`W-01`–`W-05`)

- [x] **W-01** (`BLK-01` · Mechanical Fix) — Reversible guest invite token storage & `<a.b>` HMAC hazard
  - **Status:** Decided
  - **Refs:** [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L49), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L119-L125), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L199-L211), [HearthAuthenticationHandler.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Infrastructure/HearthAuthenticationHandler.cs#L75-L95)
  - **Problem:** Storing only a one-way SHA-256 hash cannot serve `GET /api/hosting/{id}/participants/{pid}/link` idempotently without breaking already-sent links, while signing `<payload>.<sig>` with raw `HEARTH_SECRET` would be accepted as full `Role=Family` household authentication by `HearthAuthenticationHandler`.
  - **Proposal:** Generate `>= 256-bit` CSPRNG tokens formatted without `.` (`t_<43 base64url chars>`), stored with a unique `token_sha256` index for constant-time lookup **plus** AES-256-GCM `token_ciphertext` encrypted under an HKDF subkey (`HKDF-SHA256(HEARTH_SECRET, "hosting-guest-token-v1")`).
  - **Smart default (for review):** **Accept, simplified: derive instead of encrypt.** Token = `t_` + base64url(HMAC-SHA256(HKDF-SHA256(`HEARTH_SECRET`, `"hosting-guest-token-v1"`), `participantId ‖ tokenVersion`)), with no `.`, so `HearthAuthenticationHandler` can never read it as household auth. Re-fetching a link recomputes the same token (idempotent, already-sent links keep working); lookup stays on a unique `token_sha256`; revocation = participant inactive; rotation = bump `tokenVersion`. Drops the AES-GCM ciphertext column and decryption path. Rotating `HEARTH_SECRET` changes every link, same as the AES proposal.
  - **Decision:** **Derive (accepted smart default).** Token = `t_` + base64url(HMAC-SHA256(HKDF-SHA256(`HEARTH_SECRET`, `"hosting-guest-token-v1"`), `participantId ‖ tokenVersion`)); no `.`; unique `token_sha256` lookup; re-fetch recomputes; revoke by deactivating the participant; rotate by bumping `tokenVersion`. No ciphertext column.
  - **Target artifacts:** `design.md`, `specs/hosting-occasion-voting/spec.md`, `specs/household-identity/spec.md`

- [x] **W-02** (`MAJ-02` · Mechanical Fix) — Vote-only handoff grants & root-owner plus-one rate limiting
  - **Status:** Decided
  - **Refs:** [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L61-L65), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L124-L125), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L199-L202), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L332-L377)
  - **Problem:** Returning a permanent ballot token from `POST /handoff` or `POST /plus-ones` lets a guest hijack another guest's link (breaking Decisions #3 and #4) and lets a caller chain-mint `12 -> 144 -> 1,728` plus-ones per minute across returned tokens.
  - **Proposal:** Return a short-lived, vote-only handoff grant (`h_...`, 30-minute TTL, bound to `(occasionId, targetParticipantId, ownerParticipantId)`) accepted only on `PUT /api/hosting/guest/{grant}/votes/{candidateId}` (forbidding `GET` review, `/handoff`, and `/plus-ones`). Key the `12/min` sliding-window limit to `(occasionId, rootOwnerParticipantId)` with expired-entry eviction.
  - **Smart default (for review):** **Accept as proposed.** One addition from dietary restrictions: a handoff grant may also `PUT /dietary-restrictions` for its target only when the target has none recorded, and it can never read recorded restrictions.
  - **Decision:** **Vote-only grant (accepted).** 30-minute in-memory grant bound to `(occasionId, targetParticipantId, ownerParticipantId)`, valid only for vote writes (plus `PUT /dietary-restrictions` when the target has none recorded). Plus-one throttle keyed to `(occasionId, rootOwnerParticipantId)`.
  - **Target artifacts:** `design.md`, `specs/openapi/paths/hosting.yaml`, `specs/hosting-occasion-voting/spec.md`

- [x] **W-03** (`MAJ-09` · Mechanical Fix) — Scrub internal `Recipe.Id` GUIDs from guest images & redact token paths in logs
  - **Status:** Decided
  - **Refs:** [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L272), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L51), [ScheduleService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.cs#L60), [RecipeController.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Controllers/RecipeController.cs#L431), [Program.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Program.cs#L443-L447)
  - **Problem:** Emitting `/api/recipes/{Recipe.Id}/hero` in guest ballot/reveal payloads leaks internal `Recipe.Id` GUIDs, while Serilog logs raw `/api/hosting/guest/{token}/...` paths in cleartext.
  - **Proposal:** Proxy candidate and winner hero images through `/api/hosting/guest/{token}/candidates/{candidateId}/hero` and `/api/hosting/guest/{token}/winner/hero`, set `Referrer-Policy: no-referrer` on `/hosting/*` responses, and redact guest tokens in Serilog request logging (`Program.cs:445`).
  - **Smart default (for review):** **Accept as proposed.**
  - **Decision:** **Redact logs only (user choice, 2026-12-03).** Recipe IDs are not private (they differ per installation), and `GET /api/recipes/{id}/hero` is already `[AllowAnonymous]` (`RecipeController.cs:433`), so guest payloads keep the existing hero URLs. Still: mask guest tokens in Serilog request logging and send `Referrer-Policy: no-referrer` on `/hosting/*`. No hero proxy endpoints.
  - **Target artifacts:** `design.md`, `specs/openapi/paths/hosting.yaml`, `specs/hosting-occasion-voting/spec.md`

- [x] **W-04** (`MIN-02` · UX / Product Call) — When `IssuedForSupperDate` is stamped for the `"Date changed"` banner
  - **Status:** Decided
  - **Refs:** [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L56), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L466-L469)
  - **Problem:** Stamping `IssuedForSupperDate` when a guest row is created causes a false `"Date changed"` banner if the household adjusts the supper date before ever sharing or opening the link.
  - **Options:**
    - **Option A (Recommended):** Leave `IssuedForSupperDate = null` until the link is first fetched via `GET .../participants/{pid}/link` or first opened via `GET /guest/{token}`, stamping the occasion's current `SupperDate` at that moment (and updating `IssuedForSupperDate` if the household re-fetches `GET .../link` after moving the date).
    - **Option B:** Stamp `IssuedForSupperDate` at participant creation so any post-setup move triggers the banner.
  - **Smart default (for review):** **Option A, without re-stamping.** Stamp `IssuedForSupperDate` on the first link fetch or first guest open, whichever comes first, and never re-stamp. A guest who saw Dec 19 always gets `Date changed`, even if the host re-copies the link after moving the date.
  - **Decision:** **First share/open, never re-stamped (accepted).** `IssuedForSupperDate` stays null until the first `GET .../participants/{pid}/link` or first guest open, whichever comes first, then never changes.
  - **Target artifacts:** `design.md`, `specs/hosting-occasion-voting/spec.md`

- [x] **W-05** (`MIN-03` + Guess #8, #11 · UX / Product Call) — Past-guest retention, name validation, sorting & member name collisions
  - **Status:** Decided
  - **Refs:** [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L148-L162), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L120), `host §3A` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg))
  - **Problem:** `past-guests` keeps cancelled/unvoted plus-ones forever with no removal path, omits sorting/length/duplication rules, and gives ambiguous `Liked: Maya, Sam, Sam` tallies when a guest shares a household member's name.
  - **Options:**
    - **Option A (Recommended):** Exclude unvoted plus-ones from `Cancelled` occasions in `GET /api/hosting/past-guests`; allow removing a past name (`DELETE /api/hosting/past-guests?name=...`) from `Bring back guests from a past supper`; sort most-recent `supperDate` descending (counting only non-cancelled or previously voted dates, case-insensitive trim dedupe, max 50 items); validate guest names (`1..60` trimmed chars, reject case-insensitive duplicate guest names on the same occasion); and disambiguate colliding Overview chips as `<Name> (guest)` / `<Name> (invité)` only when a household member shares that name.
    - **Option B:** Keep `past-guests` strictly read-only without a delete action while still excluding unvoted cancelled plus-ones, validating `1..60` chars, and disambiguating colliding names in Overview.
  - **Smart default (for review):** **Option A.** Dietary restrictions now travel with past names, so the remove path (`Forget <Name>`) is also the privacy control: it removes the name from recall and clears the dietary restrictions remembered with it. The guest name rule (1–60, case-insensitive unique) is already in the spec; keep the `(guest)` / `(invité)` chip suffix only on a real collision.
  - **Decision:** **Add 'Forget' (accepted).** Exclude unvoted plus-ones from cancelled occasions; newest `supperDate` first, case-insensitive trimmed dedupe, max 50; `Forget <Name>` removes the name from recall and clears its remembered dietary restrictions; `(guest)` / `(invité)` suffix only on a collision with a household member's name.
  - **Target artifacts:** `specs/hosting-occasion-voting/spec.md`, `design.md`, `specs/openapi/paths/hosting.yaml`

---

## Track 2 — Planner, Tonight Recovery, Occupancy & Moves (`W-06`–`W-09`)

- [x] **W-06** (`BLK-03` · UX / Product Call) — Resolving the Chosen dish-replacement & Home Tonight recovery deadlock
  - **Status:** Decided
  - **Refs:** [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/meal-planning/spec.md#L42-L55), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/tonight-meal-decisions/spec.md#L5-L19), `host §1E` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg#L264-L280)), [SkipRecoveryDialog.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/home/SkipRecoveryDialog.tsx#L341-L662), [useTonightRecoveryFlow.ts](file:///Users/alex/Code/whats-for-supper/pwa/src/components/home/command-center/useTonightRecoveryFlow.ts#L116-L225), [usePlannerSlotActions.ts](<file:///Users/alex/Code/whats-for-supper/pwa/src/app/(app)/planner/_components/usePlannerSlotActions.ts#L77-L90>), [TonightPivotCard.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/home/TonightPivotCard.tsx#L28-L243)
  - **Problem:** Because `SkipRecoveryDialog` is 2-step (Step 1 has only `Not cooking tonight` and `Cook something else`), hiding `Not cooking tonight` and `Just Drop Tonight` makes `Move to Tomorrow` / `Save for Next Week` unreachable standalone from Home and forces `Change dish` / `Cook something else` to move the occasion off its date instead of swapping the dish in place. Also, `HomeCommandCenter` renders `TonightPivotCard` (`Take Out`) on empty nights unless suppressed for an `Open` occasion.
  - **Options:**
    - **Option A (Recommended):** (1) On a `Chosen` hosting day, Planner `Change dish` and Home `Cook something else` replace the winning dish **in place** via `POST /api/schedule/assign` (`requireEmpty: false`), keeping the `Chosen` occasion on its date without opening Step 2 move-away recovery; (2) on Home `SkipRecoveryDialog` Step 1 for a `Chosen` hosting day, hide `Not cooking tonight` and show three standalone actions (`Cook something else`, `Move to Tomorrow`, `Save for Next Week`), updating `host §1E`; (3) in `HomeCommandCenter`, replace `TonightPivotCard` with the `Open` hosting banner whenever Today has an `Open` occasion.
    - **Option B:** Same Home Step 1 and `TonightPivotCard` fix, but when choosing `Cook something else` / `Change dish`, offer a prompt to optionally move the _previous_ dish alone to Tomorrow/Next Week while leaving the `Chosen` occasion + new dish on the original date.
  - **Smart default (for review):** **Option A.** Replacing the dish in place matches `Change dish keeps the occasion` and avoids moving the party by accident.
  - **Decision:** **Swap in place (accepted).** On a Chosen hosting day, Planner `Change dish` and Home `Cook something else` replace the dish on the same date and keep the occasion Chosen. Home Step 1 on a hosting day offers `Cook something else` and `Find a new date` (see W-09; this replaces `Move to Tomorrow` / `Save for Next Week` there). An Open occasion tonight replaces `TonightPivotCard` with its banner.
  - **Target artifacts:** `specs/tonight-meal-decisions/spec.md` (`MODIFIED`), `specs/meal-planning/spec.md`, `specs/meal-assignment/spec.md` (`MODIFIED`), `design.md`, `tasks.md`, `hosting-occasion-voting-suite.svg` (`host §1E`)

- [x] **W-07** (`BLK-05` · Mechanical Fix) — Enforcing `Open` & `Chosen` hosting occupancy across Smart Defaults, `Close Voting`, `assign`, `validate`, and `remove`
  - **Status:** Decided
  - **Refs:** [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L47-L68), [SmartDefaultsReader.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/SmartDefaultsReader.cs#L45-L80), [VotingSession.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/VotingSession.cs#L55-L62), [ScheduleService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.cs#L367-L462), [ScheduleService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.cs#L577-L663), [weekStore.ts](file:///Users/alex/Code/whats-for-supper/pwa/src/store/weekStore.ts#L241-L258)
  - **Problem:** Because an `Open` occasion has no `CalendarEvent`, `SmartDefaultsReader`, `VotingSession`, `weekStore` pending suggestions, `PlanningDayChooser`, `AssignRecipeAsync`, `ValidateDayAsync`, and `RemoveRecipeAsync` ignore `Open` / `Chosen` hosting constraints.
  - **Proposal:** Treat active (`Open | Chosen`) `HostingOccasion` dates as occupied in `SmartDefaultsReader` and `PlanningDayChooser`; reject `AssignRecipeAsync`/`AssignEmptySupperAsync` on `Open` dates (`409`); reject `ValidateDayAsync` `Skipped` (`status: 3`) on `Open | Chosen` dates (`409`); reject `RemoveRecipeAsync` on `Chosen` dates (`409`); suppress pending weekly suggestions on `Open` slots in `weekStore`; and add `MODIFIED` deltas to `recipe-discovery`, `meal-assignment`, and `non-cooking-plans`.
  - **Smart default (for review):** **Accept the guards, but keep the rule in one place.** Add one slot-occupancy rule (date has a `CalendarEvent` or an `Open | Chosen` occasion) and have `SmartDefaultsReader`, `PlanningDayChooser`, assign/validate/remove, Tomorrow and Defer call it, with one matching `weekStore` selector. **Do not** hold Open dates with `AwaitingConsensus`: Move to Tomorrow rejects it (`ScheduleService.Tomorrow.cs:35`) and its move to `Locked` purges weekly `RecipeVotes` (`ScheduleService.cs:814`), which breaks weekly isolation.
  - **Decision:** **Hosting entry, preceded by a separate supper-plan change (user idea, 2026-12-03).** (1) New prerequisite OpenSpec change (working name `unify-supper-plan-model`), behaviour-preserving: one explicit `SupperPlan` with `kind` = `empty | recipe | notCooking | mystery` on the server, in `ScheduleDayDto` and in the PWA, replacing inference from nullable recipe + status 0–4 + `nonCooking` (38 PWA files, ~190 references today). Add it alongside the old fields, migrate readers, then retire them. (2) Hosting then adds the `hosting` kind: an Open occasion is a recipe-free schedule entry of kind `hosting`; the occasion links to that entry and takes its date from it; choosing the winner gives the same entry the recipe and keeps the link. Occupancy (suggestions, Close Voting, day chooser, next-week search, PWA empty-day logic) and the one-entry-per-date rule then hold without per-reader guards; assign/remove/mark-not-cooking return `409` on a hosting entry. Do not reuse `AwaitingConsensus` (it blocks Tomorrow and its move to `Locked` purges weekly votes, `ScheduleService.cs:814`). Supersedes design decisions 1 and 11 ("`CalendarEvent` untouched until a winner is assigned"; occasion stores its own `SupperDate`).
  - **Target artifacts:** `specs/recipe-discovery/spec.md` (`MODIFIED`), `specs/meal-assignment/spec.md` (`MODIFIED`), `specs/non-cooking-plans/spec.md` (`MODIFIED`), `specs/meal-planning/spec.md`, `design.md`, `tasks.md`

- [x] **W-08** (`MAJ-01` · UX / Product Call) — `SupperServing` portions across moves, swaps, cancellation & Portions-mode `Follow guest count`
  - **Status:** Decided
  - **Refs:** [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/specs/supper-servings/spec.md#L54-L67), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/specs/meal-planning/spec.md#L586-L595), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/supper-servings/spec.md#L1-L35), [SupperServingsService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/SupperServingsService.cs#L84-L89), [useSupperServingsEditor.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/planner/useSupperServingsEditor.tsx#L418-L450)
  - **Problem:** Existing `supper-servings` and `meal-planning` specs forbid moving date overrides on schedule shifts and forbid per-row reset buttons in Portions mode without `MODIFIED` deltas; vacated source dates retain stale overrides; and `Follow guest count` can trigger `409 ServingConflictException` against dirty drafts in `useSupperServingsEditor`.
  - **Options:**
    - **Option A (Recommended):** Add `MODIFIED` deltas to `supper-servings` and `meal-planning`. When an occasion moves, carry its portion state (whether synced headcount or `Set by hand` manual count) to the destination date and clear the vacated date's `SupperServing` override (or swap overrides cleanly if two occupied dates swap). On `Cancel`, clear any synced override (`Clear the day` always clears; `Keep <Recipe> as supper` preserves the count as a normal manual override). Make `Follow guest count` reconcile `state.version` in `useSupperServingsEditor` without discarding dirty edits on other dates.
    - **Option B:** Same vacated-date clear and `version` reconciliation, except moving an occasion resets any `Set by hand` manual override back to synced guest headcount.
  - **Smart default (for review):** **Option A.** A hand-set count was a deliberate choice (for example leftovers), so it should survive a move.
  - **Decision:** **Carry as-is (accepted).** Portion state moves with the occasion (synced stays synced; `Set by hand` keeps its number); the vacated date's override is cleared, or swapped cleanly. Cancel: `Clear the day` clears the override; `Keep <Recipe>` returns synced portions to the household default and keeps hand-set portions as an ordinary override. `Follow guest count` reconciles `state.version` without dropping unsaved edits on other dates. Needs `MODIFIED` deltas to `supper-servings` and `meal-planning`.
  - **Target artifacts:** `specs/supper-servings/spec.md` (`MODIFIED`), `specs/meal-planning/spec.md` (`MODIFIED`), `design.md`

- [x] **W-09** (`MAJ-11` · Mechanical Fix) — Unified Tomorrow chains through `Open` occasions, Defer spillover & deferred unique date constraint
  - **Status:** Decided
  - **Refs:** [ScheduleService.Tomorrow.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.Tomorrow.cs#L41-L65), [ScheduleService.Defer.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.Defer.cs#L62-L83), [ScheduleService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.cs#L250-L254), [ScheduleService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/ScheduleService.cs#L342-L364), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L67-L71)
  - **Problem:** `MoveTomorrowAsync` stops at empty `CalendarEvents` (colliding or dropping shifted `Open` occasions onto the following day's `CalendarEvent`), `DeferCookedSupperAsync` ignores `Open` occasions, `MoveScheduleEventAsync` skips `HostingOccasion` when `toEvent == null`, and moving/swapping consecutive occasions violates a non-deferred active `(supper_date)` unique index (`23505`).
  - **Proposal:** Define occupied date as `CalendarEvent != null || ActiveHostingOccasion != null` in both `MoveTomorrowAsync` (collecting and reverse-shifting both `CalendarEvents` and `HostingOccasions` across contiguous occupied days) and `DeferCookedSupperAsync`; handle `toEvent == null` swaps cleanly in `MoveScheduleEventAsync`; auto-create destination `WeeklyPlan` on cross-week `Change date`; and make the active `(supper_date)` unique constraint `DEFERRABLE INITIALLY DEFERRED` (plus two-phase/reverse updates).
  - **Smart default (for review):** **Accept as proposed, using W-07's single occupancy rule** so Tomorrow, Defer and swap can't disagree about which dates are taken.
  - **Decision:** **Anchor hosting days; quick moves jump over anchored days (user idea, 2026-12-03).** (1) A hosting occasion moves only by explicit choice: on a hosting day, Planner and Home replace `Move to Tomorrow` / `Save for Next Week` with `Find a new date`, the same sheet as Overview `Change date` (W-11 stepper). Any non-past date can be picked; another occasion's date is not selectable; a date holding a recipe or a non-cooking plan runs the existing recovery pivot for that supper before the occasion lands. (2) Quick moves for recipes never move anchored days: a Move to Tomorrow chain pushes recipe-bearing suppers forward and skips over non-cooking, Mystery and hosting days, each recipe landing on the next available date; Save for Next Week's first-open-date search already skips them. Meals cannot be dropped onto a hosting date by drag; drag the hosting day itself or use `Find a new date`. (3) Remaining code: only Defer's create-new-entry path needs care (it must not touch a hosting entry). This replaces the original W-09 proposal (no deferred unique index) and **changes existing behaviour for non-cooking days, including Mystery** (today a Tomorrow chain shifts them along; `AwaitingConsensus` entries keep their existing rejection): add a `MODIFIED` `meal-rescheduling` requirement with scenarios, and rewrite the hosting `meal-rescheduling` deltas ("carry with the chain" becomes "anchored"). Also simplifies `tonight-meal-decisions` (W-06).
  - **Target artifacts:** `design.md`, `specs/meal-rescheduling/spec.md`, `tasks.md`

---

## Track 3 — Visual Contract, Accessibility & UX Honesty (`W-10`–`W-13`)

- [x] **W-10** (`MAJ-03` · UX / Product Call) — Replacing inaccurate `"only you see your picks"` privacy claim
  - **Status:** Decided
  - **Refs:** `guest §1A` ([hosting-occasion-voting-guest-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg#L49-L67)), `host §3B` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg#L679)), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L177), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L245), [creative-direction-north-star.md](file:///Users/alex/Code/whats-for-supper/docs/design/creative-direction-north-star.md#L43-L54)
  - **Problem:** Telling guests `"only you see your picks"` / `« vos choix restent privés »` (and telling family voters `"only you see your picks"`) contradicts `host §3A`, where every household member sees `Liked: Grandma, Grandpa, Maya, Sam` and `Passed: Uncle Sam`.
  - **Options:**
    - **Option A (Recommended):** Update guest copy to `"Vote on each dish — other guests won't see your picks."` / `« Votez pour chaque plat — les autres invités ne verront pas vos choix. »` and `host §3B` helper copy to `"Tap heart or pass for each dish."`
    - **Option B:** Keep `"only you see your picks"` and change `host §3A` / Overview to show anonymous numeric Like/Pass counts without voter names.
  - **Smart default (for review):** **Option A.** It's honest and keeps names on the household tally, which the host needs. The welcome card also adds `Only the hosts see this.` for dietary restrictions (W-26).
  - **Decision:** **Anonymous tally (user choice, 2026-12-03).** Keep `only you see your picks` / `vos choix restent privés` (guest welcome and family vote) and make it true: the Overview tally shows counts only (`4 Likes · 1 Pass`) with no voter names for guests or household members. Ties stay in shortlist order for the host to decide. `At the table` still shows who has voted (`Voted` / `Opened` / `Not yet`), which reveals no picks. Dietary restrictions keep names (W-26), since the guest is told `Only the hosts see this.` Requires rewording `Show the vote tally in the Overview` and its tie scenario.
  - **Target artifacts:** `specs/hosting-occasion-voting/spec.md`, `hosting-occasion-voting-guest-suite.svg` (`guest §1A`), `hosting-occasion-voting-suite.svg` (`host §3B`)

- [x] **W-11** (`MAJ-04` · UX / Product Call) — `48 × 48 CSS px` touch targets & replacing `host §4B`'s 7-column calendar at `320 CSS px`
  - **Status:** Decided
  - **Refs:** `host §2A, §2B, §3A, §3D, §4B, §4C` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg)), `guest §1A–§4A` ([hosting-occasion-voting-guest-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg)), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L541-L549), [PlanningDayChooser.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/recipes/PlanningDayChooser.tsx#L160-L191)
  - **Problem:** Seven `48 px` circles cannot fit in a `320 CSS px` viewport (`7 × 48 = 336 px` min), and 8 controls across the SVGs (`EN | FR`, `Invite`, guest remove `×`, sheet close `×`, `All`/`Favorites` pills, `Cast your vote`, `← Back to <Name>`, `Try again`) are drawn under `48 × 48 px`, failing `assertCookbookVisualA11y`.
  - **Options:**
    - **Option A (Recommended):** Replace `host §4B`'s 7-column calendar grid with shipped `PlanningDayChooser`'s vertical 7-day week stepper (`48 × 48` Previous/Next week arrows + full-width `min-h-14` day rows with occupancy/swap badges), and size every interactive button/hit-area to `>= 48 × 48 CSS px` across both SVGs and components.
    - **Option B:** Use a 7-column calendar on viewports `>= 375 px` and switch to the vertical list below `375 px`, while fixing all sub-`48 px` buttons to `>= 48 × 48 CSS px`.
  - **Smart default (for review):** **Option A.** Reuse the shipped `PlanningDayChooser` stepper (one control, already accessible) instead of a second calendar.
  - **Decision:** **Calendar + fallback (user choice, 2026-12-03).** `Change date` / `Find a new date` (W-09) uses a 7-column month grid at ≥ 375 CSS px and the shipped `PlanningDayChooser` vertical list below 375 px. Grid cells carry compact markers for meal, no-cook and hosting days; tapping a date shows what would be displaced before confirming. Every hosting control is ≥ 48 × 48 CSS px in both SVGs and components.
  - **Target artifacts:** `hosting-occasion-voting-suite.svg`, `hosting-occasion-voting-guest-suite.svg`, `specs/hosting-occasion-voting/spec.md`

- [x] **W-12** (`MAJ-05` · UX / Product Call) — Restoring `Edit` / guest removal / family toggles in `Chosen` `HostingOverviewSheet` (`host §3D`)
  - **Status:** Decided
  - **Refs:** `host §3D` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg#L752-L805)), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L101-L125), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/hosting-occasion-voting/spec.md#L421-L431)
  - **Problem:** `host §3D` replaces `Edit` with `Dish` and renders no remove control on `At the table` rows, leaving no UI path in `Chosen` state to remove a guest, toggle family participation, rename the occasion, or view the read-only shortlist.
  - **Options:**
    - **Option A (Recommended):** Retain `Edit` in `Chosen` `HostingOverviewSheet` (e.g., compact header `Edit` action or 2x2 footer buttons `Change dish` / `Edit details` / `Change date` / `Cancel occasion`) opening `HostingSetupSheet` in its Chosen mode (shortlist read-only; title, household toggles, and guest add/remove active) alongside Overview's inline `Add a late guest`.
    - **Option B:** Add inline remove `×` buttons and household member toggles directly inside `HostingOverviewSheet` (`host §3D`) instead of keeping an `Edit` path to Setup.
  - **Smart default (for review):** **Option A.** One `Edit` path, so Setup stays the only editor (it now also owns dietary restrictions).
  - **Decision:** **Keep Edit → Setup (accepted).** The Chosen Overview keeps `Edit`, which opens Setup in Chosen mode (shortlist read-only; title, family toggles, guests and dietary restrictions editable). `Add a late guest` stays inline in the Overview.
  - **Target artifacts:** `hosting-occasion-voting-suite.svg` (`host §3D`), `specs/hosting-occasion-voting/spec.md`

- [x] **W-13** (`MIN-01` + `Q-01` + Guess #12 · UX / Product Call) — Reconciling 8 spec-vs-SVG copy, anatomy & state discrepancies
  - **Status:** Decided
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
  - **Smart default (for review):** **Option A, accept all 8.** For 13h use `Invitation pour le sam. 19 déc.` rather than `convié·e`: screen readers read the midpoint poorly.
  - **Decision:** **Accept all 8 (accepted)**, with 13h using `Invitation pour le sam. 19 déc.`
  - **Superseded (2026-12-03):** `13f` is reversed by Post-Review reconciliation item 6: borrowed turns end on `Nice picks, <Name>!`, as in the Discovery kids' turn.
  - **Target artifacts:** `hosting-occasion-voting-suite.svg`, `hosting-occasion-voting-guest-suite.svg`, `specs/hosting-occasion-voting/spec.md`, `specs/meal-planning/spec.md`

---

## Track 4 — Routing, SSE Live Updates, Demo Mode & Snapshots (`W-14`–`W-17`)

- [x] **W-14** (`BLK-02` · Mechanical Fix) — Exempt `/hosting` prefix in root `IdentityValidator` & `LocaleProvider`
  - **Status:** Decided
  - **Refs:** [layout.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/app/layout.tsx#L140), [IdentityValidator.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/identity/IdentityValidator.tsx#L36-L85), [LocaleProvider.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/common/LocaleProvider.tsx#L35), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L96-L103), [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/specs/member-context/spec.md#L71-L84)
  - **Problem:** Root `IdentityValidator` redirects `/hosting/[token]` to `/onboarding` -> `/welcome` on 401 `/api/family/me`, and `LocaleProvider` overrides the guest locale selector with `backendLocale` on household tablets.
  - **Proposal:** Exempt `pathname?.startsWith('/hosting')` in both `IdentityValidator.tsx` and `LocaleProvider.tsx`, add both files to `design.md` seams and `tasks.md` Slice 1, and add a `MODIFIED` delta to `member-context`.
  - **Smart default (for review):** **Accept as proposed.**
  - **Decision:** **Exempt /hosting (accepted).** `IdentityValidator.tsx` and `LocaleProvider.tsx` skip paths starting with `/hosting`; both join the design seam list and slice 1; add a `MODIFIED` `member-context` requirement.
  - **Target artifacts:** `design.md`, `tasks.md`, `specs/member-context/spec.md` (`MODIFIED`)

- [x] **W-15** (`BLK-04` · UX / Product Call) — Register all 4 `hosting_*` tables in `RecoverySnapshotService` & choose Demo reset behavior
  - **Status:** Decided
  - **Refs:** [RecoverySnapshotService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/RecoverySnapshotService.cs#L22-L54), [RecoverySnapshotService.Demo.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/RecoverySnapshotService.Demo.cs#L15-L53), [RecoverySnapshotService.VocabularyRestore.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/RecoverySnapshotService.VocabularyRestore.cs#L17-L26), [RecoverySnapshotService.Restore.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/RecoverySnapshotService.Restore.cs#L91-L125)
  - **Problem:** Unclassified `hosting_*` tables break Demo baseline validation (`ValidateDemoInventoryAsync`) and crash snapshot restores (`DELETE FROM recipes` / `family_members`) with PostgreSQL `23503` FK errors.
  - **Options:**
    - **Option A (Recommended):** Register all 4 `hosting_*` tables in FK order in `CurrentTables` (restored on exact backup, pre-cleared on legacy v1–v4 restore) with Demo disposition `"clear"` (`DemoClearTables`) so Demo resets start empty like `weekly_plans` and `calendar_events`.
    - **Option B:** Register all 4 tables in `CurrentTables` with Demo disposition `"restore"` if a seeded demo hosting occasion should survive Demo resets.
  - **Smart default (for review):** **Option A (clear on Demo reset).** Demo households shouldn't keep fake guests or their dietary restrictions.
  - **Decision:** **Clear on reset (accepted).** Register the hosting tables (2 after W-18: `hosting_occasions`, `hosting_guest_tokens`) in FK order in `CurrentTables` (restored on exact backup, pre-cleared on legacy restore) with Demo disposition `clear` (`DemoClearTables`): demos start with no occasions, guests or dietary restrictions.
  - **Target artifacts:** `design.md`, `tasks.md`

- [x] **W-16** (`MAJ-06` · Mechanical Fix) — Specify `hosting_updated` in OpenAPI SSE schema, `household-live-updates`, and `useScheduleStream.ts`
  - **Status:** Decided
  - **Refs:** [sse-stream-events.yaml](file:///Users/alex/Code/whats-for-supper/specs/openapi/schemas/sse-stream-events.yaml#L4-L25), [useScheduleStream.ts](file:///Users/alex/Code/whats-for-supper/pwa/src/hooks/useScheduleStream.ts#L1-L120), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L126-L137), [tasks.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/tasks.md#L24-L26)
  - **Problem:** `hosting_updated` is absent from `sse-stream-events.yaml`, `household-live-updates`, and `useScheduleStream.ts`, and `design.md:136` makes `week_updated` suppress `hosting_updated` when plus-ones change portions.
  - **Proposal:** Add `HostingUpdatedEvent` (`type: "hosting_updated"`, `occasionId`, `supperDate`, `weekStart`) to `sse-stream-events.yaml`, add a `MODIFIED` delta to `household-live-updates`, add `useScheduleStream.ts` to `design.md`, and emit `hosting_updated` after commit on **every** hosting mutation (additionally emitting `week_updated` whenever `CalendarEvent` or `SupperServing` changes) so both Planner day cards and open `HostingOverviewSheet` refresh live.
  - **Smart default (for review):** **Accept as proposed.**
  - **Decision:** **Always both (accepted).** Add `HostingUpdatedEvent` to `sse-stream-events.yaml` and a `MODIFIED` `household-live-updates` requirement; handle it in `useScheduleStream.ts`. Every hosting mutation emits `hosting_updated` post-commit; schedule or portions changes also emit `week_updated`.
  - **Target artifacts:** `specs/openapi/schemas/sse-stream-events.yaml`, `specs/household-live-updates/spec.md` (`MODIFIED`), `design.md`, `tasks.md`

- [x] **W-17** (`MAJ-07` · Mechanical Fix) — Track `X-Demo-Generation` on guest requests & document `412`/`503` in OpenAPI
  - **Status:** Decided
  - **Refs:** [RecoveryBoundaryMiddleware.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Middleware/RecoveryBoundaryMiddleware.cs#L14-L54), [layout.tsx](<file:///Users/alex/Code/whats-for-supper/pwa/src/app/(app)/layout.tsx#L98-L100>), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L121-L125)
  - **Problem:** `RecoveryBoundaryMiddleware` rejects every non-GET `/api/*` request without `X-Demo-Generation` (`412`) when Demo Mode runs on PostgreSQL, and `/hosting/[token]` lacks `DemoResetBoundary`.
  - **Proposal:** Store the latest `X-Demo-Generation` header returned by `GET /api/hosting/guest/{token}` in memory on the guest page and attach it to `PUT /votes`, `POST /handoff`, and `POST /plus-ones` (on `412`, re-fetch `GET /api/hosting/guest/{token}` cleanly); document `DemoGeneration` / `412` / `503` in `specs/openapi/paths/hosting.yaml`.
  - **Smart default (for review):** **Accept as proposed.**
  - **Decision:** **Carry header (accepted).** The guest page keeps the `X-Demo-Generation` from its `GET` in memory, sends it on every write (votes, handoff, plus-ones, dietary restrictions), and on `412` reloads the invitation; document `DemoGeneration` / `412` / `503` in `hosting.yaml`.
  - **Target artifacts:** `specs/openapi/paths/hosting.yaml`, `design.md`, `tasks.md`

---

## Track 5 — Concurrency, Lifecycle Integrity & API Contracts (`W-18`–`W-22`)

- [x] **W-18** (`MAJ-08` · UX / Product Call) — Deleted/not-ready recipes, `FamilyMember` deletion & canonical lock order
  - **Status:** Decided
  - **Refs:** [RecipeDbContext.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Data/RecipeDbContext.cs#L163-L166), [RecipePurgeService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/RecipePurgeService.cs#L58-L64), [FamilyService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/FamilyService.cs#L129-L154), [SupperServingsService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/SupperServingsService.cs#L20-L31)
  - **Problem:** Soft-deleting a recipe hides `CalendarEvent.Recipe` behind `DeletedAt == null` filters, `RecipePurgeService` leaves `Chosen` occasions dishless, `FamilyService.DeleteFamilyMember` risks FK violations or stale synced headcounts, and inconsistent table lock orders risk PostgreSQL `40P01` deadlocks.
  - **Options:**
    - **Option A (Recommended):** Reject recipe soft-delete (`409`) while it is the chosen dish of a non-expired `Chosen` occasion or would drop an active `Open` occasion below 2 candidates (`IgnoreQueryFilters()` for past/cancelled occasions; cascade candidates/votes on physical purge); keep already-shortlisted recipes valid if later marked not-ready; on `FamilyMember` deletion, remove them from active occasions and recompute synced headcounts (`FamilyMemberId = null` on past occasions); enforce canonical lock order (`weekly_plans..family_members` before `hosting_occasions`).
    - **Option B:** Allow soft-deleting any recipe anytime (projecting via `IgnoreQueryFilters()` and auto-removing non-chosen candidates if `>= 2` remain) plus the `FamilyMember` and canonical lock fixes.
  - **Smart default (for review):** **Option A.** Blocking the delete with a clear reason beats a guest Menu Reveal with no dish.
  - **Decision:** **JSON document with read-time repair + existing delete rule (user direction, 2026-12-03).** Replace the 4 relational tables with 2: `hosting_occasions` (`id`, `schedule_entry_id` → the W-07 `hosting` supper entry, `status`, `version`, `document jsonb`) and `hosting_guest_tokens` (`token_sha256` PK, `occasion_id`, `participant_id`). The document holds `schemaVersion`, title, shortlist recipe IDs, `portionsFollowHeadcount`, participants (`id`, `kind`, `familyMemberId?`, `name`, `addedBy?`, `tokenVersion`, `firstOpenedAt`, `issuedForDate`, `foodNeeds`) and votes (`participantId → recipeId → like|pass`). No FKs to recipes or family members: one read projection drops deleted shortlist recipes and deleted household members and recomputes headcount; deleting a family member makes one call to resync that date's portions when they follow headcount. A deleted shortlist recipe simply leaves the ballot and tally (the existing 2-dish and empty-shortlist rules apply). The chosen dish keeps the existing `recipe-recycle-bin` rule (409 `RECIPE_ASSIGNED_TO_PLANNER` for today or later), with a message naming the occasion. Guest-name uniqueness and one-vote-per-dish move from DB constraints to code and tests. One fixed lock order: schedule tables before `hosting_occasions`. Supersedes design decision 1 ("four tables"); also simplifies W-15 (2 tables to register) and W-24.
  - **Target artifacts:** `design.md`, `specs/hosting-occasion-voting/spec.md`

- [x] **W-19** (`MAJ-10` · Mechanical Fix) — Guest/household status codes (`404`/`409`/`410`), concurrency guards & additive participant endpoints
  - **Status:** Decided
  - **Refs:** [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/household-identity/spec.md#L16), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L112-L125), `guest §4B` ([hosting-occasion-voting-guest-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg#L556))
  - **Problem:** `household-identity/spec.md:16` says `"SHALL reject"` expired tokens while `GET /guest/{token}` returns `200 { state: "expired" }`; `/handoff` & `/plus-ones` omit `409`/`410`; full-replace `PUT /{id}` can clobber live guest plus-ones; and concurrent `Open -> Chosen` vs `Cancel` races are unguarded.
  - **Proposal:** Specify `404` for unknown/revoked tokens, `200 { state: "expired" | "chosen" }` on `GET` vs `410` (expired/cancelled) and `409` (`Chosen`) on `PUT`/`POST` (mid-handoff revocation returns borrowed phone cleanly to owner wrap-up); guard `PUT /{id}`, `POST /choose`, and `POST /cancel` with `FOR UPDATE` + `version` / `expectedStatus` (`409` on mismatch); add `POST /api/hosting/{id}/participants` and `DELETE /api/hosting/{id}/participants/{pid}` (for `Add a late guest` & safe removal) and merge guests non-destructively in `PUT /{id}`.
  - **Smart default (for review):** **Accept as proposed.**
  - **Decision:** **Per-occasion write coordinator (user direction, 2026-12-03).** Reuse the `GroceryCheckCoordinator` pattern: in-process gate + `pg_advisory_xact_lock` keyed on the occasion; writes apply one at a time in order. Writes are single intents (`vote`, `set dietary restrictions`, `add plus-one`, `add guest`, `remove guest`, `toggle member`, `rename`), never whole-list replaces, so guests can't conflict and a plus-one is never wiped. Every write carries a `mutationId` (idempotent replay); the guest page retries silently with the same id while the guest keeps voting, shows `Saving your picks… we'll keep trying` only after a sustained outage, and turns 409 (Chosen) / 410 (expired, cancelled) / 404 (unknown token) into the matching screen, never an error. `GET /guest/{token}` returns 200 with `state` (`ballot | menuReveal | expired`). Only `choose` and `cancel` carry the status the host saw (`expectedStatus`); a mismatch refreshes that host's sheet with an explanation. Add `POST` / `DELETE /{id}/participants`. Fix `household-identity` wording ("rejects writes", not "rejects" reads).
  - **Target artifacts:** `specs/household-identity/spec.md`, `specs/hosting-occasion-voting/spec.md`, `design.md`, `specs/openapi/paths/hosting.yaml`

- [x] **W-20** (Guess #1 & #2 · Mechanical Fix) — `{ data }` response envelope & full OpenAPI DTO field specification
  - **Status:** Decided
  - **Refs:** [SuccessWrappingFilter.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Infrastructure/SuccessWrappingFilter.cs#L1-L64), [design.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/design.md#L105-L127), [schedule.yaml](file:///Users/alex/Code/whats-for-supper/specs/openapi/schemas/schedule.yaml)
  - **Problem:** `design.md` does not confirm whether `/api/hosting/*` uses `SuccessWrappingFilter`'s `{ data }` envelope and omits field-level DTO schemas for `hosting.yaml`, `schedule.yaml` (`WeekDayViewDto.hostingOccasion`), and `sse-stream-events.yaml`.
  - **Proposal:** Use the standard `SuccessWrappingFilter` `{ data: T }` envelope on all `/api/hosting/*` and `/api/hosting/guest/*` JSON endpoints (`RawJsonResult` not used), and add complete field-level DTO tables in `design.md` before OpenAPI authoring.
  - **Smart default (for review):** **Accept as proposed.**
  - **Decision:** **Standard wrapper (accepted).** All `/api/hosting/*` and `/api/hosting/guest/*` JSON uses `SuccessWrappingFilter`'s `{ data }`. `design.md` gets field tables (document fields, guest projections, `hosting` supper-plan kind, `HostingUpdatedEvent`) before OpenAPI authoring.
  - **Target artifacts:** `design.md`, `specs/openapi/schemas/hosting.yaml`, `specs/openapi/schemas/schedule.yaml`

- [x] **W-21** (Guess #3 · UX / Product Call) — `Menu Reveal` ingredient list projection & scaling (`host §3C`, `guest §4A`)
  - **Status:** Decided
  - **Refs:** [IngredientProjectionService.cs](file:///Users/alex/Code/whats-for-supper/api/src/RecipeApi/Services/IngredientProjectionService.cs#L41-L80), `host §3C` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg)), `guest §4A` ([hosting-occasion-voting-guest-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg#L465-L530))
  - **Problem:** Specs do not state whether `Menu Reveal`'s `"What we're cooking with"` ingredient list shows quantities scaled to the occasion's dated portion count or raw unscaled recipe lines.
  - **Options:**
    - **Option A (Recommended):** Project via `SupperIngredientProjection.Read(recipe, targetServings)` using the occasion's active portion count (`SupperServing.OverrideServings ?? familySettingsDefault`), rendering formatted scaled text when scalable and original line text when unscaled/partial.
    - **Option B:** Show unscaled original recipe ingredient lines regardless of guest headcount.
  - **Smart default (for review):** **Change to Option B: unscaled lines, same projection as the ballot peek.** Guests don't cook from the Menu Reveal; one projection serves the ballot and the reveal; there's less to build. Scaled quantities already live in Planner and Cook for the household.
  - **Decision:** **Recipe's own lines (accepted smart default).** The Menu Reveal shows the same unscaled ingredient lines as the ballot peek.
  - **Target artifacts:** `design.md`, `specs/hosting-occasion-voting/spec.md`, `specs/openapi/schemas/hosting.yaml`

- [x] **W-22** (Guess #5, #6, #7 · UX / Product Call) — Planner deep-link, new household member joins & unidentifed `Cast your vote`
  - **Status:** Decided
  - **Refs:** [spec.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/specs/meal-planning/spec.md#L59), [IdentityHint.tsx](file:///Users/alex/Code/whats-for-supper/pwa/src/components/identity/IdentityHint.tsx), `host §3A` ([hosting-occasion-voting-suite.svg](file:///Users/alex/Code/whats-for-supper/docs/design/visual-language/designs/hosting-occasion-voting-suite.svg))
  - **Problem:** Three small household behaviors are unspecified: how Home deep-links into Planner Overview, whether newly added family members auto-join existing `Open` occasions, and how `Cast your vote` behaves if no `selectedMemberId` is active on the tablet.
  - **Options:**
    - **Option A (Recommended):** (`22a`) Navigate to `/planner?date=<today>&hosting=<id>`, jump to Today's week, open `HostingOverviewSheet`, and strip `hosting` from URL query state; (`22b`) do not retroactively add newly created `FamilyMembers` to already-created occasions (preserve explicit headcount until toggled in Setup); (`22c`) if `selectedMemberId == null` when tapping `Cast your vote`, open an inline picker of unvoted household participants (or auto-select when only one remains).
    - **Option B:** Change any of `22a` / `22b` / `22c` (e.g., auto-include new household members on `Open` occasions).
  - **Smart default (for review):** **Option A** (all three sub-items).
  - **Decision:** **Accept a, b, c (accepted).** (a) `/planner?date=<today>&hosting=<id>` opens the Overview then strips `hosting`; (b) new household members are not auto-added to existing occasions; (c) `Cast your vote` with no active member opens an inline picker of unvoted household participants (auto-select when one remains).
  - **Target artifacts:** `design.md`, `specs/hosting-occasion-voting/spec.md`, `specs/meal-planning/spec.md`

---

## Track 6 — EN/FR Copy Table, Empty/Busy States & Focus/Keyboard (`W-23`)

- [x] **W-23** (Guess #4, #9, #10 · UX / Product Call) — Full EN/FR copy table, `< 2` recipe empty state, busy guards & modal keyboard rules
  - **Status:** Decided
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
  - **Smart default (for review):** **Option A, plus dietary-restrictions strings:** `Any dietary restrictions?` / `Des restrictions alimentaires ?`; `Only the hosts see this.` / `Seuls les hôtes voient ceci.`; `Dietary restrictions` / `Restrictions alimentaires`; `No dietary restrictions shared yet` / `Aucune restriction alimentaire partagée pour l'instant`; `Add dietary restrictions` / `Ajouter des restrictions alimentaires`.
  - **Decision:** **Accept (accepted), with optimistic guest voting.** (1) Setup with < 2 ready recipes: `You need at least 2 planning-ready recipes to start a hosting vote.` / `Il faut au moins 2 recettes prêtes pour lancer un vote d'accueil.` + `Browse recipes`. (2) Host confirm buttons disable while in flight; guest Like/Pass never lock or wait (the next dish appears immediately; W-19 saves quietly). (3) Sheets trap focus, focus heading or first field, return focus on close; Escape closes a nested confirmation first. (4) The EN/FR table above plus the dietary-restrictions strings.
  - **Target artifacts:** `design.md`, `specs/hosting-occasion-voting/spec.md`, `tasks.md`

---

## Track 7 — Slice Sequencing & Test Plan Hardening (`W-24`)

- [x] **W-24** (`MIN-04` · Mechanical Fix) — Fix Slice 1 dependencies, per-slice contract checks & concurrency/move test coverage
  - **Status:** Decided
  - **Refs:** [tasks.md](file:///Users/alex/Code/whats-for-supper/openspec/changes/hosting-occasion-voting/tasks.md#L47-L259)
  - **Problem:** Slice 1 currently omits `RecoverySnapshotService` (`W-15`) and `IdentityValidator.tsx`/`LocaleProvider.tsx` (`W-14`), defers `IssuedForSupperDate` to Slice 4 (forcing a second EF migration), waits until Slice 6 to run `task check:contracts`, and lacks tests for key concurrency and move edge cases.
  - **Proposal:** Move `IssuedForSupperDate`, `RecoverySnapshotService`, and `IdentityValidator.tsx`/`LocaleProvider.tsx` into Slice 1; run `task check:contracts` (`agent:drift:routes`, `agent:drift:schemas`, `agent:drift:mocks`) at the end of Slices 1, 2, 3, 4, and 6; and add explicit tests for concurrent `choose`/`cancel`, `MoveTomorrowAsync` through an `Open` occasion into a `Planned` day, `DeferCookedSupperAsync` spillover past an `Open` occasion, two-occasion swap, recipe soft-delete guard, and Demo Mode `X-Demo-Generation` on guest POSTs.
  - **Smart default (for review):** **Accept, plus dietary restrictions:** the participant `dietaryRestrictions` document fields go in slice 1's DDL (no second migration), and tasks 2.2/2.4 and 3.2/3.4 carry the dietary-restrictions tests.
  - **Decision:** **Accept (accepted), updated for decisions.** (1) The prerequisite `unify-supper-plan-model` change lands before slice 1. (2) Slice 1 creates both hosting tables with every document field (dietary restrictions, `issuedForDate`), registers them for backup/Demo, and adds the `IdentityValidator` / `LocaleProvider` exemptions. (3) `task check:contracts` at the end of slices 1, 2, 3, 4 and 6. (4) Explicit tests: Tomorrow chain jumping over a no-cook day and a hosting day; Save for Next Week skipping a hosting date; `Find a new date` onto an occupied date running the recovery pivot; concurrent guest votes through the coordinator; `mutationId` replay counted once; choose-vs-cancel collision; deleted shortlist recipe and deleted member healing with portions resync; chosen-dish delete refused naming the occasion; `X-Demo-Generation` on guest writes.
  - **Target artifacts:** `tasks.md`

---

## Track 8 — Dietary Restrictions (`W-25`–`W-28`)

> Added 2026-12-03. Updated 2026-12-03 (post-review): terminology standardized to `Dietary restrictions` (`Restrictions alimentaires`), with Menu Reveal editing, direct `Add dishes` on `< 2` dish Overview, and inline optional dietary restrictions on `Add a late guest`.

- [x] **W-25** (`NEW` · UX / Product Call) — Where dietary restrictions are stored and remembered
  - **Status:** Decided
  - **Refs:** `specs/hosting-occasion-voting/spec.md` (`Record household participants' dietary restrictions in Setup`), `design.md` decision 16
  - **Problem:** Re-entering everyone's allergies for every supper is tedious, but a household health profile widens scope and creates sensitive data outside hosting.
  - **Options:**
    - **Option A (Recommended):** Store dietary restrictions only on occasion participants. Setup prefills a household member from their most recent other occasion, and a brought-back guest from the recalled participant, labelled `From <Title>`. No `FamilyMember` schema change and no contact list, consistent with decision 10.
    - **Option B:** Add a `Dietary restrictions` section to Profile (a `member-preferences` delta), reusable later in Discovery and Tonight.
  - **Smart default (for review):** **Option A.** It delivers the value for hosting now without a new profile surface; Option B can follow in its own change if everyday use proves useful.
  - **Decision:** **On participants (accepted).** Dietary restrictions are a field on each participant in the occasion document (W-18). Setup prefills a household member from their most recent other occasion and a brought-back guest from the recalled one (`From <Title>`). No profile field, no contact list; `Forget <Name>` (W-05) clears them.
  - **Target artifacts:** `specs/hosting-occasion-voting/spec.md`, `design.md`, `tasks.md`

- [x] **W-26** (`NEW` · UX / Product Call) — Who sees a guest's dietary restrictions
  - **Status:** Decided
  - **Refs:** `specs/hosting-occasion-voting/spec.md` (`Keep dietary restrictions private and removable`, `Show the table's dietary restrictions in the Overview`)
  - **Problem:** Hosts need names to plan, but dietary restrictions can reveal health information, and Pass the phone puts one guest's device in another's hands.
  - **Options:**
    - **Option A (Recommended):** Visible to the household with names, and to the owner on their own link. Never in another guest's response. A handoff turn can add restrictions only for a target with none recorded and can never read them.
    - **Option B:** The household sees only anonymous counts (`2 guests: peanuts`).
  - **Smart default (for review):** **Option A.** Anonymous counts stop the host from asking the person or planning a side dish, and the guest is told `Only the hosts see this.`
  - **Decision:** **Names to household (accepted).** The household sees each person's dietary restrictions by name in `Dietary restrictions`; a guest sees only their own; other guests never see anyone's; a handoff turn can add restrictions for a target with none recorded but never read them. Guest copy: `Only the hosts see this.`
  - **Target artifacts:** `specs/hosting-occasion-voting/spec.md`, `design.md`

- [x] **W-27** (`NEW` · UX / Product Call) — How dishes are flagged
  - **Status:** Decided
  - **Refs:** `design.md` decision 16, `api/src/RecipeApi/Resources/base-household-vocabulary.json` (142 foods; no peanut, tree-nut or wheat entries, and no hidden sources such as mayonnaise or pesto)
  - **Problem:** The validated food vocabulary can't detect allergens, and AI at read time would break the deterministic-read rule that groceries follow.
  - **Options:**
    - **Option A (Recommended):** A reviewed, versioned bilingual term list per food group, matched deterministically on dish title and ingredient lines; `Vegetarian` uses `isVegetarian`; free-text notes are shown verbatim and never matched (note: rejected in W-27 decision below).
    - **Option B:** No matching. Show `Dietary restrictions` only and let people read ingredients.
  - **Smart default (for review):** **Option A.** The warning at `Set the menu?` is the moment that prevents a bad evening; the wording keeps it honest about what text matching can miss.
  - **Decision:** **No matching (user choice, 2026-12-03).** No dish flags, no `Mentions` lines, no term list, no warning at `Set the menu?`. The household reads `Dietary restrictions` and checks recipes themselves.
  - **Target artifacts:** `specs/hosting-occasion-voting/spec.md`, `design.md`, `tasks.md`

- [x] **W-28** (`NEW` · UX / Product Call) — Which food groups to offer
  - **Status:** Decided
  - **Refs:** `specs/hosting-occasion-voting/spec.md` (Terms: **Dietary restrictions**)
  - **Problem:** Too few groups miss real needs; too many turn the welcome card into a form.
  - **Options:**
    - **Option A (Recommended):** Canada's priority food allergens (`Peanuts`, `Tree nuts`, `Sesame`, `Milk`, `Eggs`, `Fish`, `Crustaceans and molluscs`, `Soy`, `Wheat`, `Mustard`, `Sulphites`) plus `Gluten` and `Vegetarian`. Everything else goes in `Anything else?`. Show `Crustaceans and molluscs` as `Shellfish` / `Fruits de mer` on chips.
    - **Option B:** Option A plus `Pork` and `Vegan` chips (common for extended-family and cultural or religious needs, and easy to match: `pork`, `bacon`, `ham`, `porc`, `jambon`, `lard`).
  - **Smart default (for review):** **Option A**, with **Option B's `Pork` worth serious consideration** if your extended family or friends often need it. It costs one chip and a short term list.
  - **Decision:** **Free text only (user choice, 2026-12-03).** No chips: guests, plus-ones and household rows get one optional `Any dietary restrictions?` / `Des restrictions alimentaires ?` text field (≤ 200 Unicode scalar values), shown verbatim to the household; `Dietary restrictions` lists people with their note (`Grandma — no peanuts, easy on the spice`) or `No dietary restrictions shared yet`.

---

## Post-Review UX & Design Reconciliation (2026-12-03)

1. **Terminology (`Dietary restrictions` everywhere):** Standardized on `Dietary restrictions` / `Restrictions alimentaires` (and `Any dietary restrictions?` / `Des restrictions alimentaires ?`) across host and guest surfaces, specs, contracts (`dietaryRestrictions`), and SVGs.
2. **Menu Reveal editable dietary restrictions (`guest §4A`):** Guests (including late guests added after `Menu's in!`) see and can edit their `Dietary restrictions: <text> · Edit` / `Add dietary restrictions` row (`Only the hosts see this.`) on Menu Reveal until the supper date passes (`PUT /dietary-restrictions` remains open in `Chosen`).
3. **Direct `Add dishes` on `< 2` dish Overview (`host §3A`):** Overview displays a direct `Add dishes` (`Ajouter des plats`) action beside `Add at least 2 dishes to share invites`, opening `HostingShortlistPickerSheet` directly.
4. **Inline `Add a late guest` optional dietary restrictions (`host §3D`):** Expanding `Add a late guest` in `Chosen` Overview presents Name + optional Dietary restrictions + Add.
5. **Prefill clarity (`host §2A`):** Keep `From <Title>` on prefilled dietary restrictions in Setup with no extra helper text.
6. **Guest voting copies the Discovery kids' Pass the phone turn (user choice, 2026-12-03; supersedes `13f`):** The guest ballot (`guest §1C`), borrowed turns (`guest §3B`/`§3C`) and the household family vote (`host §3B`) use the Discovery voting screen from a kid's turn: a swipe stack with round ✕/♥ buttons and no other controls. Ingredients move off the ballot into `Review & edit my votes` (expandable) and the Menu Reveal. The curtain says `Let's go, <Name>!`; a finished borrowed turn shows `Nice picks, <Name>!` with only the dock; leaving early asks `Return to <Owner>?` with `Keep voting`; returning shows the `Welcome back, <Owner> — <Name>'s votes are saved.` toast. The Hosting chooser keeps `Who's voting next?`, the Voted chips and plus-ones.
7. **Guest copy pass and dietary restrictions after voting (user choice, 2026-12-03; refines `W-25`–`W-28` placement only):** A designer review against the North Star found the guest screens repeated themselves. The welcome card is now `Hi <Guest>!`, title and date, `<n> dishes · only you see your picks`, `Start voting`, and asks nothing before voting. The wrap-up says what happens next (`The hosts will pick the menu. Check back on this link to see it.`), asks `Any dietary restrictions?` until recorded, and shows a single `Pass the phone` button. Removed: the liked count, `Voting is closed.`, `Valid until …`, `Grandma's picks are hidden.`, `Guests on this occasion`, `Not voted` chips, and the plus-one subline. `Date changed` sits next to the new date. The curtain failure uses the shipped Discovery copy. Borrowed turns still offer the field before the first dish (unchanged).
