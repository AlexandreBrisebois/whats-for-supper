# Tasks

Panel IDs (`host §`, `guest §`) refer to the design map in `design.md`. Each UI task must match its panels in `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg` and `hosting-occasion-voting-guest-suite.svg`, including copy, states, EN/FR and 320 px reflow.

## 1. Tracer Bullet: Create, Share, Vote Blind

**Outcome and scenarios:** A member creates `Grandma's Birthday` on a future date with 2 dishes and one guest, saves into the Overview, copies the guest's link, and the guest opens `/hosting/[token]`, sees the welcome card and casts one blind vote without `h_access`. Covers:

- `Create a hosting occasion on an unplanned Planner date`
- `Keep the Setup sheet free of invite links`
- `Build the candidate shortlist from scratch` (add only)
- `Allow sharing only when there is a real choice`
- `Show who is at the table in the Overview` (status only)
- `Issue personalized scoped invite links`
- `Scope guest links strictly to one occasion`
- `Frame the guest page and choose its language`
- `Welcome a guest once before the ballot`
- `Recover from guest loading, failure and empty shortlist`
- `Present blind Like/Pass ballots with scrubbed ingredient peek`
- `Make guest votes idempotent and editable until the menu is set` (idempotency)
- `household-identity`: `Exempt scoped hosting guest routes from the PWA page gate`, `Authenticate guest hosting API endpoints solely via scoped occasion tokens`
- `meal-planning`: `Offer We're hosting as a peer on eligible Planner date pivots`

**Panels:** host §1A, §2A, §2B, §3A (At the table, share gating), §4A; guest §1A, §1B, §1C.
**Owners and boundaries:**

- Contract and client: `specs/openapi/paths/hosting.yaml`, `specs/openapi/schemas/hosting.yaml`, `specs/openapi/schemas/schedule.yaml`, `specs/openapi/schemas/sse-stream-events.yaml`, `specs/openapi/manifest.yaml`, `pwa/src/lib/api/generated/`
- Mocks: `pwa/e2e/mock-api.ts` (and `fixtures.ts` override delegation; surface `hostingOccasion` in `GET /api/bootstrap` `currentWeek` without retired `family-storage`)
- API: `api/database/schema.sql` (DDL-only for `psqldef`), `api/database/compatibility.sql`, `api/src/RecipeApi/Data/RecipeDbContext.cs`, `api/src/RecipeApi/Services/RecoverySnapshotService.cs`, `api/src/RecipeApi/Controllers/HostingController.cs`, `api/src/RecipeApi/Services/HostingService.cs`, `api/src/RecipeApi/Services/ScheduleRevisionClock.cs`
- PWA seams: `pwa/src/proxy.ts`, `pwa/src/components/planner/PlanningPivotSheet.tsx` (`onHosting` seam), `pwa/src/app/(app)/planner/_components/PlannerOverlays.tsx`, `pwa/src/hooks/useScheduleStream.ts`
- New PWA files: `pwa/src/components/hosting/{HostingSetupSheet,HostingShortlistPickerSheet,HostingOverviewSheet,HostingGuestInviteDialog,HostingGuestShell,HostingWelcomeCard,HostingBallotCard}.tsx`, `pwa/src/app/hosting/[token]/page.tsx`
- Strings: `pwa/src/locales/{en,fr}/common.json`

**Dependencies:** none.
**Acceptance boundary:**

- `task test:api`, `task test:database`, and `task test:smoke -- --isolated` against `psqldef` `schema.sql` / `compatibility.sql`.
- `task gen:client:check`.
- Unit tests for the pivot, `proxy.ts`, Setup, picker, invite dialog, guest shell (locale resolution, zero `/api/bootstrap` or `/api/stream` requests) and ballot.
- Playwright against stateful mocks for `GET /api/bootstrap` (`currentWeek`), `POST /api/hosting`, `GET /api/hosting/{id}`, `GET /api/hosting/{id}/participants/{pid}/link`, `GET /api/hosting/guest/{token}` and `POST /api/hosting/guest/{token}/votes`.

- [ ] 1.1 Define the contract partials (create, overview with `canShare` and participant status, link, guest `GET` with `state` discriminator, guest votes; optional `hostingOccasion` on `ScheduleDayDto` and `HostingUpdatedEvent` in `specs/openapi/schemas/sse-stream-events.yaml`), bundle `specs/openapi.yaml`, run `task gen:client`, and confirm `task check:contracts` and `task gen:client:check`.
- [ ] 1.2 Add failing API tests:
  - create on a future unplanned date, with `400` for blank or >80-scalar titles, calling `ScheduleRevisionClock.BumpAsync` as the final SQL statement before commit and asserting `GET /api/bootstrap` returns `currentWeek` with `hostingOccasion`
  - `canShare` false with <2 dishes and true with 2
  - `FirstOpenedAt` set on the first guest read
  - the guest read is scrubbed (no notes, rating, instructions or vote counts) and writes no `h_access`
  - votes upsert per (participant, dish)
  - household endpoints (`/api/bootstrap`, `/api/stream`, `/api/hosting`) return `401` to a guest token

  Observe red with `task test:api`.

- [ ] 1.3 Implement the entities, DDL-only `api/database/schema.sql` + `api/database/compatibility.sql`, `RecoverySnapshotService` registration, `HostingService` (with `ScheduleRevisionClock.BumpAsync` before commit and post-commit lock-free SSE), `HostingController` (household auth on `/api/hosting`, token auth on `/api/hosting/guest/*`), and `ScheduleDayDto` projection. Run `task test:api`, `task test:database`, and `task test:smoke -- --isolated` until green.
- [ ] 1.4 Implement stateful mock handlers and builders in `pwa/e2e/mock-api.ts` (`MOCK_IDS` GUIDs) for the slice's routes (including `GET /api/bootstrap` `currentWeek` projection with per-test override delegation), `400`, `401` and `404`, idempotent votes and `canShare`.
- [ ] 1.5 Add failing tests:
  - **Unit:**
    - the pivot shows `We're hosting` between `Search library` and `Other plans`, and not on past or planned dates
    - Setup title validation; guest rows have no invite action; Save opens the Overview
    - picker search, `All`/`Favorites`, empty state and order kept
    - Overview `Invite link` disabled with the `Add at least 2 dishes to share invites` hint
    - invite dialog `Generating`/`Ready`/`Copied`/`Try again`, with no LAN text and the share text format
    - `proxy.ts` allows `/hosting/*` without setting `h_access`
    - guest shell locale (saved, then `fr*` browser, then `en`), `EN | FR` switch persisting, and zero `/api/bootstrap` or `/api/stream` mounts/requests on `/hosting/[token]`
    - the welcome card shows on first visit and is skipped after one vote
    - loading, error and empty states without a `/welcome` redirect
    - ballot Like/Pass, Ingredients peek, no counts, image fallback
  - **Playwright:** the full slice journey (including asserting `0` requests to `/api/bootstrap` and `/api/stream` on `/hosting/[token]`).

  Observe red with `task test:unit`.

- [ ] 1.6 Implement the slice UI to the cited panels. Run `task test:unit`, `task typecheck`, `task lint:pwa`, `task gen:client:check` and targeted Playwright until green.

## 2. Guests, Past-Supper Recall, Pass the Phone, Plus-Ones and Portions

**Outcome and scenarios:** Members toggle household members, add and remove guests (guest name rule), and bring guests back from past suppers. Guests wrap up, review and edit their votes, pass the phone (vote-only), and add plus-ones (throttled). Portions follow headcount with `Set by hand · Follow guest count`. Covers:

- `Manage household participation and named guests`
- `Bring back guests from a past supper`
- `Add brought-back guests as new invitations without a contact list`
- `Make guest votes idempotent and editable until the menu is set`
- `Wrap up the ballot and offer review`
- `Prompt for dishes added after a guest finished`
- `Pass the phone between guests without breaking blind voting`
- `Hand off behind a curtain and return to the link owner`
- `Add a plus-one from a guest's phone`
- `Throttle plus-one creation per link`
- `Build the candidate shortlist from scratch` (remove with confirmation)
- `supper-servings`: `Synchronize hosting occasion headcount with dated portions`, `Preserve manual portions overrides and allow returning to sync`

**Panels:** host §1D, §2A, §2B (remove confirm), §2C, §3A (`+1 via`, live); guest §2A, §2B, §3A, §3B, §3C.
**Owners and boundaries:**

- Contract and client: `specs/openapi/paths/hosting.yaml`, `specs/openapi/schemas/hosting.yaml`, `pwa/src/lib/api/generated/`
- Mocks: `pwa/e2e/mock-api.ts`
- API: `HostingService.cs`, `SupperServingsService.cs`
- PWA seam: `pwa/src/components/planner/useSupperServingsEditor.tsx`
- New PWA files: `pwa/src/components/hosting/{HostingPastGuestsSheet,HostingBallotReview,HostingPassThePhone}.tsx`, plus updates to Setup, picker and Overview

`pwa/src/components/discovery/PassThePhone.tsx` stays untouched.
**Dependencies:** slice 1 green.
**Acceptance boundary:**

- API and `SupperServingsService` integration tests: sync, override, follow, revocation, plus-one creation, `429` after 12 per minute, `GET /past-guests` ordering and merge inputs.
- Mock parity.
- Unit and Playwright tests for the guest flows (handoff, reload during handoff, voted guest inert).

- [ ] 2.1 Extend the contract:
  - `PUT /{id}` (toggles and guests) and `PUT /{id}/candidates`
  - `GET /past-guests`
  - `POST /{id}/portions/follow`
  - guest `POST /handoff` (`409` for a Voted target) and guest `POST /plus-ones` (`400`/`409`/`429` with `Retry-After`)

  Then bundle, regenerate, and update the mocks.

- [ ] 2.2 Add failing API tests:
  - household members are auto-included and can be toggled
  - guest name rule (1–60, case-insensitive unique)
  - removing a guest revokes their link (`410` with `notActive`)
  - candidate removal clears only that dish's votes
  - headcount sync on add, remove, toggle and plus-one, including the groceries refresh when assigned
  - a manual edit sets `PortionsFollowsHeadcount=false`, and follow resyncs
  - plus-ones get `AddedByParticipantId` and their own token; the 13th within a minute returns `429`
  - past guests: newest first, cancelled included, current occasion excluded
  - `ScheduleRevisionClock.BumpAsync` advances `revision` monotonically before commit on headcount, portions, and guest mutations

  Observe red.

- [ ] 2.3 Implement guest management, past-guest recall, handoff, the plus-one endpoint with a sliding-window throttle, and portions sync and follow, calling `ScheduleRevisionClock.BumpAsync` as the final SQL statement before commit with lock-free post-commit SSE `hosting_updated` and `week_updated`. Run `task test:api` and `task test:database` until green.
- [ ] 2.4 Add failing tests:
  - **Unit:**
    - Setup toggles and guest add/remove with inline errors
    - remove-dish confirmation copy
    - past-supper sheet: list, search, multi-select, merged tick list and `No past suppers yet`
    - Portions `Synced from`, `Set by hand · <n> at the table` and `Follow guest count`
    - wrap-up copy, review toggles with `aria-pressed`, and the new-dish prompt
    - chooser lists only external guests, with Voted guests inert
    - plus-one validation and the throttle message
    - curtain focus trap and Escape; failure copy
    - the dock and `Back to <Owner>`
    - reload during a handoff returns to the owner
    - no plus-one link rendered on the guest device
  - **Playwright** for the journeys.

  Then implement, and run `task test:unit`, `task gen:client:check` and targeted Playwright until green.

## 3. Family Vote, Tally, Menu's In, Menu Reveal, Cancel and Expiry

**Outcome and scenarios:** Household members vote in-app. The Overview shows the tally and statuses. Choosing a winner confirms and shows `Menu's in!`. The Chosen state keeps guests and links live. Guests see the Menu Reveal. `Change dish` keeps the occasion. Cancel offers keep or clear. Links expire. Planner and Home show the states. Covers:

- `Isolate hosting occasions from weekly voting`
- `Show the vote tally in the Overview`
- `Let included household members vote in the app`
- `Pick the winning dish with confirmation and a Menu's in moment`
- `Set the menu when the winner is confirmed`
- `Keep guests, links and portions live after the winner is chosen`
- `Show the Menu's in Menu Reveal to guests`
- `Cancel an occasion with an honest outcome`
- `Choose what happens to the dish when cancelling a Chosen occasion`
- `Expire guest links after supper or revocation`
- `Explain why a guest link expired`
- `Record a supper date that passes without a winner`
- `Meet accessibility and localization targets on hosting surfaces`
- `meal-planning`: `Show hosting occasions on Planner day cards`, `Offer hosting-safe actions on a hosting day's pivot`, `Display hosting occasion title on Home Tonight`

**Panels:** host §1B, §1C, §1E, §3A, §3B, §3C, §3D, §4C; guest §4A, §4B, §4C.
**Owners and boundaries:**

- Contract and client: `specs/openapi/paths/hosting.yaml`, `specs/openapi/schemas/hosting.yaml`, `specs/openapi/schemas/schedule.yaml`, `specs/openapi/schemas/sse-stream-events.yaml`, `pwa/src/lib/api/generated/`
- Mocks: `pwa/e2e/mock-api.ts`
- API: `HostingService.cs`, `ScheduleService.cs`, `ScheduleRevisionClock.cs`
- PWA seams: `pwa/src/store/weekStore.ts` (`UILocalScheduleDay`, `pinnedCurrentWeek`, `selectTodayState`), `pwa/src/hooks/useScheduleStream.ts`, `pwa/src/app/(app)/planner/_components/PlannerDayCard.tsx`, `PlanningPivotSheet.tsx` (hosting-day options), `pwa/src/components/home/TonightMenuCard.tsx`, `HomeCommandCenter.tsx`
- New PWA files: `pwa/src/components/hosting/{HostingFamilyVoteSheet,HostingChooseWinnerDialog,HostingCancelConfirmDialog,HostingMenuRevealCard,HostingExpiredCard}.tsx`, `pwa/src/app/hosting/[token]/page.tsx`

**Dependencies:** slice 2 green.
**Acceptance boundary:**

- API tests: weekly isolation (`RecipeVote`, `VotingRoundState` and `WeeklyHouseholdInterest` unchanged); choose via `ScheduleService` with `ScheduleRevisionClock.BumpAsync` before commit and post-commit lock-free SSE `hosting_updated` + `week_updated`; Chosen locks candidates (`409`); Menu Reveal reflects the current assignment; cancel keep/clear; derived expiry (`DeploymentCalendar.Today > SupperDate`) and its reasons.
- Mocks for the transitions (including `GET /api/bootstrap` `currentWeek`).
- Unit and Playwright tests, plus `assertCookbookVisualA11y` AA and AAA and `visual-contract.test.ts`.

- [ ] 3.1 Extend the contract:
  - `POST /{id}/votes` (household)
  - tally on `GET /{id}`
  - `POST /{id}/choose`
  - `POST /{id}/cancel` (`dishDisposition`)
  - the guest `menuReveal` and `expired` states with `expiredReason`
  - schedule `hostingOccasion.status`
  - `HostingUpdatedEvent` (`hosting_updated`) in `specs/openapi/schemas/sse-stream-events.yaml`

  Then bundle, regenerate, and implement the mock transitions.

- [ ] 3.2 Add failing API tests for the acceptance boundary above (including monotonic `revision` and zero `VotingBoundary` locks on `hosting_updated` broadcasts), plus guest votes after Chosen returning `409` and after expiry returning `410`. Observe red.
- [ ] 3.3 Implement household voting, the tally projection (sorted by Likes, ties in shortlist order), choose, Chosen locking, cancel with keep/clear (keep returns portions to the household default), `ScheduleRevisionClock.BumpAsync` before commit, and derived expiry. Run `task test:api` and `task test:database` until green.
- [ ] 3.4 Add failing tests:
  - **Unit:**
    - Overview waiting state, ties with names, and `Cast your vote`
    - family vote returns to the Overview
    - the choose confirmation shows the not-voted count, and `Not yet` changes nothing
    - the `Menu's in!` card with `Share the menu`
    - Overview Chosen is read-only with guests editable
    - Planner day card Open, `Menu's in` and past `no menu set`
    - hosting-day pivot options (no `Remove recipe`); `Change dish` keeps Chosen
    - Home occasion pill and unchosen-tonight banner derived via `weekStore` (`selectTodayState`) from bootstrap/SSE without extra startup fetch
    - Menu Reveal copy (`Menu's in!`, `We're having …`)
    - mid-ballot `409` switches to the Menu Reveal
    - the three expired messages with no redirect
    - cancel dialogs for Open and Chosen, with inline retry
    - EN/FR copy and 320 px reflow
  - **Playwright** for the journeys.

  Then implement, and run `task test:unit`, `task gen:client:check` and targeted Playwright until green.

## 4. Occasions Move with Their Supper Slot

**Outcome and scenarios:** Drag swap, drop onto an Open occasion, Move to Tomorrow, Save for Next Week (including cooked) and `Change date` all carry the occasion, and guests see `Date changed`. Home Tonight hides `Just Drop Tonight` and `Not cooking tonight` on a hosting day. Covers:

- `meal-rescheduling`: `Carry hosting occasions with their supper slot`, `Swap hosting occasions through Planner drag`, `Shift hosting occasions with a Move to Tomorrow chain`, `Defer hosting occasions with their meal`
- `hosting-occasion-voting`: `Change the occasion's date`
- `tonight-meal-decisions`: `Limit Tonight recovery choices on a hosting day`

**Panels:** host §1B, §1E, §4B; guest §1A, §4A (date-changed note).
**Owners and boundaries:**

- Contract and client: `specs/openapi/paths/schedule.yaml` (move description), `specs/openapi/paths/hosting.yaml` (`POST /{id}/date`), `specs/openapi/schemas/hosting.yaml` (`issuedForSupperDate`), `pwa/src/lib/api/generated/`
- Mocks: `pwa/e2e/mock-api.ts`
- API: `ScheduleService.cs` (swap, tomorrow and defer with `ScheduleRevisionClock.BumpAsync` before commit), `HostingService.cs`
- PWA seams: `pwa/src/store/weekStore.ts` (`commitMove` via `pendingMutations` + monotonic `revision`, no `echoSeq`/`X-Move-Seq`), `pwa/src/components/planner/usePlannerDrag.ts` (drop onto an Open-occasion date), `pwa/src/components/home/SkipRecoveryDialog.tsx`, `TonightPivotCard.tsx`
- New PWA file: `pwa/src/components/hosting/HostingChangeDateSheet.tsx`

**Dependencies:** slice 3 green.
**Acceptance boundary:**

- API tests for each intent with occasions:
  - swap with a Chosen occasion, and a drop onto an Open one
  - Tomorrow chain across weeks with an Open occasion
  - defer moves a Chosen occasion and skips Open dates
  - cooked defer
  - a rejected move leaves the occasion unchanged
- `Change date` validation (past or taken dates rejected) and monotonic `revision` advancement.
- Expiry and portions follow the new date.
- Unit and Playwright tests for the drag drop, the Change date sheet, the date-changed note and the Home choice set.

- [ ] 4.1 Update the move description and add `POST /{id}/date` and `issuedForSupperDate` to the contract, then bundle, regenerate and update the mocks.
- [ ] 4.2 Add failing API tests for the acceptance boundary above. Observe red.
- [ ] 4.3 Implement occasion carrying inside the existing movement transaction (`ScheduleRevisionClock.BumpAsync` before commit) and `Change date`. Run `task test:api` and `task test:database` until green.
- [ ] 4.4 Add failing tests:
  - **Unit:**
    - drag preview and commit (`pendingMutations` + `revision`) when dropping onto an Open-occasion date
    - the Change date sheet only offers eligible dates
    - the guest `Date changed · now …` note on the welcome card, ballot header and Menu Reveal
    - Home recovery on a hosting day hides the two choices and keeps the rest
  - **Playwright.**

  Then implement, and run `task test:unit` and targeted Playwright until green.

## 5. User Guide

**Outcome and scenarios:** `Document remote guest link HTTPS requirements in the user guide`.
**Owners and boundaries:** `docs/user-guide.md` (documentation only; a red/green behavior cycle does not apply).
**Dependencies:** slices 1–4 labels final.
**Acceptance boundary:** consistency review against the implemented labels and routes; documentation checks pass in `task verify`.

- [ ] 5.1 Add a `We're hosting` section covering:
  - creating an occasion and building the shortlist
  - bringing back past guests
  - sharing links (needs 2 dishes)
  - Pass the phone and plus-ones
  - picking the winner (`Menu's in!`)
  - changing the date and how moves carry the occasion
  - cancelling
  - why remote guest links need an HTTPS-reachable public or tunnel URL

## 6. Final Integration and Verification

- [ ] 6.1 Reconcile every scenario under `openspec/changes/hosting-occasion-voting/specs/` with test evidence and every cited panel with the implemented UI.
- [ ] 6.2 Run `openspec validate hosting-occasion-voting --strict`.
- [ ] 6.3 Confirm `git diff` stays within the authorized scope.
- [ ] 6.4 Run `task agent:map`, `task check:contracts`, `task gen:client:check`, `task test:api`, `task test:database`, `task test:unit`, `task test:smoke -- --isolated`, targeted Playwright, and `task verify` on the reviewed changed-path set.
