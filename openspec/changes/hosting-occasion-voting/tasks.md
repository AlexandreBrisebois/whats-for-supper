# Tasks

## Swarm Execution and Sequence Guide

- **Position in sequence:** Change **3 of 3** (`unify-supper-plan-model` archived → `supper-dishes` archived, including `calendar_events.recipe_id` retirement → `hosting-occasion-voting`).
- **Prerequisites:** `unify-supper-plan-model` and `supper-dishes` are committed and archived. `ScheduleDayDto` exposes `plan` with `headlineDish(plan)` reading `dishes[0]` on any dish-bearing plan, `PlannerSlot` carries `plan` and `occurrenceId`, and `SupperDishes` (`ScheduleService.Dishes.cs`) is the sole dish writer (`calendar_events.recipe_id` is already dropped).
- **Wave structure for `/swarm`:**
  - Slices **1 → 2 → 3 → 4** advance sequentially at their contract/client step (`x.1`).
  - **Inside each slice**, once `x.1` (`specs/openapi/` + `task gen:client`) lands, work splits cleanly across non-overlapping worker shares:
    1. **API & DB share:** `api/database/*`, `api/src/RecipeApi/*`, `api/src/RecipeApi.Tests/*`.
    2. **Mock API share:** `pwa/e2e/mock-api.ts` (and `fixtures.ts` where needed).
    3. **Host PWA share:** `pwa/src/components/hosting/Hosting{Setup,PastGuests,Overview,FamilyVote,ChooseWinner,GuestInvite,FindDate,CancelConfirm}*`, Planner/Home seams, the Recipes page choosing for an occasion, and unit tests.
    4. **Guest PWA share:** `pwa/src/app/hosting/[token]/*`, `pwa/src/components/hosting/Hosting{GuestShell,WelcomeCard,BallotCard,BallotReview,PassThePhone,MenuRevealCard,ExpiredCard}*`, auth exemptions, and unit tests.
    *(Coordinate `pwa/src/locales/{en,fr}/common.json` and `HostingDietaryRestrictionsField.tsx` via a single owner per wave before running integrated `task typecheck`, `task test:unit`, `task check:contracts`, and Playwright.)*
  - **Slice 5** (`docs/user-guide.md`) runs once Slice 1–4 labels are final, followed by **Slice 6** (`task verify` + commit & archive).

Panel IDs (`host §`, `guest §`) refer to the design map in `design.md`. Each UI task must match its panels in `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg` and `hosting-occasion-voting-guest-suite.svg`, including copy, states, EN/FR and 320 px reflow.

Each slice ends with `task typecheck` and `task check:contracts` (route, schema and mock drift) in addition to its own checks.

## 1. Tracer Bullet: Create, Share, Vote Blind

**Outcome and scenarios:** A member creates `Grandma's Birthday` on a future date with 2 dishes and one guest, saves into the Overview, copies the guest's link, and the guest opens `/hosting/[token]`, sees the welcome card and casts one blind vote without `h_access`. Covers:

- `Create a hosting occasion on an unplanned Planner date`
- `Keep the Setup sheet free of invite links`
- `Build the candidate shortlist from scratch` (add only, including `+ Add a dish` from Setup)
- `Choose each dish on the Recipes page like planning a day`
- `Allow sharing only when there is a real choice`
- `Show who is at the table in the Overview` (status only)
- `Issue personalized scoped invite links` (including the same link every time)
- `Scope guest links strictly to one occasion` (including token masking and no referrer)
- `Frame the guest page and choose its language`
- `Welcome a guest once before the ballot`
- `Recover from guest loading, failure and empty shortlist`
- `Present blind Like/Pass ballots as Discovery voting cards`
- `Make guest votes idempotent and editable until the menu is set` (idempotency)
- `Save guest actions without interrupting voting`
- `household-identity`: all three requirements
- `meal-planning`: `Offer We're hosting as a peer on eligible Planner date pivots`, `Treat hosting days as taken`

**Panels:** host §1A, §2A, §2B, §3A (At the table, share gating), §4A; guest §1A, §1B, §1C.
**Owners and boundaries:**

- Contract and client: `specs/openapi/paths/hosting.yaml`, `specs/openapi/schemas/hosting.yaml`, `specs/openapi/schemas/schedule.yaml` (`hosting` kind), `specs/openapi/schemas/sse-stream-events.yaml`, `specs/openapi/manifest.yaml`, `pwa/src/lib/api/generated/`
- Mocks: `pwa/e2e/mock-api.ts` (and `fixtures.ts` override delegation; surface the `hosting` kind in `GET /api/bootstrap` `currentWeek`)
- API: `api/database/schema.sql`, `api/database/compatibility.sql` (both tables with every document field, so later slices need no migration), `RecipeDbContext.cs`, `RecoverySnapshotService.cs` and `RecoverySnapshotService.Demo.cs` (2 tables in `Tables`, `DemoClearTables` and `CurrentDemoDispositions`), `HostingController.cs`, `HostingService.cs`, `HostingWriteCoordinator.cs`, `ScheduleService.cs` and `ScheduleService.Dishes.cs` (hosting entry and guards, including `409` on dish operations for Open hosting entries), `ScheduleRevisionClock.cs`, `Program.cs` (request-log token masking)
- PWA seams: `pwa/src/proxy.ts`, `IdentityValidator.tsx`, `LocaleProvider.tsx`, `PlanningPivotSheet.tsx` (`onHosting`), `PlannerOverlays.tsx`, `useScheduleStream.ts`, Recipes page choosing for an occasion (`RecipesExperience.tsx`, `useRecipesUrlPlanningContext.ts`, `RecipesToolbarAndSearch.tsx`, `RecipePlanningActionsDock.tsx`)
- New PWA files: `pwa/src/components/hosting/{HostingSetupSheet,HostingOverviewSheet,HostingGuestInviteDialog,HostingGuestShell,HostingWelcomeCard,HostingBallotCard}.tsx`, `pwa/src/app/hosting/[token]/page.tsx`
- Strings: `pwa/src/locales/{en,fr}/common.json`

**Dependencies:** `unify-supper-plan-model` and `supper-dishes` archived.
**Acceptance boundary:**

- `task test:api`, `task test:database`, and `task test:smoke -- --isolated`.
- `task gen:client:check` and `task check:contracts`.
- Unit tests for the pivot, `proxy.ts`, the `IdentityValidator` / `LocaleProvider` exemptions, Setup, Recipes choosing for an occasion, invite dialog, guest shell (locale resolution, zero `/api/bootstrap`, `/api/stream` or `/api/family/me` requests) and ballot.
- Playwright against stateful mocks for the slice's routes.

- [ ] 1.1 Define the contract partials (`{ data }` envelope; `mutationId` on writes; create, overview with `canShare` and participant status, link, guest `GET` with `state`, guest `PUT /votes/{recipeId}`; the `hosting` supper-plan kind; `HostingUpdatedEvent`; `X-Demo-Generation`, `412`, `503`), bundle `specs/openapi.yaml`, run `task gen:client`, and confirm `task check:contracts` and `task gen:client:check`.
- [ ] 1.2 Add failing API tests:
  - create on a future unplanned date makes a `hosting` supper entry, with `400` for blank or >80-scalar titles, `ScheduleRevisionClock.BumpAsync` as the final SQL statement before commit, and `GET /api/bootstrap` showing the `hosting` kind
  - assign, remove and non-cooking writes on a hosting entry return `409`; suggestions and Close Voting skip it
  - `canShare` false with < 2 dishes and true with 2
  - the derived token has no `.`, is the same on every link fetch, is not accepted by household auth, and is masked in request logs
  - `firstOpenedAt` and `issuedForDate` set once on the first guest read or link fetch
  - the guest read is scrubbed (no notes, rating, instructions, counts or other dietary restrictions) and writes no `h_access`
  - votes are stored once per (participant, dish); a replayed `mutationId` counts once; concurrent votes from two guests both persist through the coordinator
  - household endpoints return `401` to a guest token
  - backup/restore round-trips both tables and Demo reset clears them

  Observe red with `task test:api`.

- [ ] 1.3 Implement the two tables, `RecoverySnapshotService` registration, the `hosting` supper entry and its guards, `HostingWriteCoordinator`, derived tokens, `HostingService`, `HostingController` (household auth on `/api/hosting`, token auth on `/api/hosting/guest/*`), log masking and the schedule projection. Run `task test:api`, `task test:database` and `task test:smoke -- --isolated` until green.
- [ ] 1.4 Implement stateful mock handlers and builders in `pwa/e2e/mock-api.ts` (`MOCK_IDS` GUIDs) for the slice's routes, `400`, `401`, `404`, idempotent votes and `canShare`.
- [ ] 1.5 Add failing tests:
  - **Unit:**
    - the pivot shows `We're hosting` between `Search library` and `Other plans`, and not on past or planned dates
    - Setup title validation; guest rows have no invite action; Save opens the Overview; `+ Add a dish` saves first, then opens Recipes, and refuses a blank title; `Add to <Title>` and `Cancel` return to Setup with entries kept
    - Recipes choosing for an occasion: banner `Choosing for <Title> · <Date>` with `Cancel` returning unchanged, recipe detail `Add to <Title>` (no change-day button) returning to its sheet with the dish at the end, one copy on re-add, `Not ready yet`, no tags, filters or counts, a shortlisted recipe not treated as planned and the winner shown as `Planned for <day>`, the `409` locked message with `Back to the occasion`, and `addToDay` day planning unchanged
    - Overview `Invite link` disabled with the `Add at least 2 dishes to share invites` hint and direct `+ Add a dish` button opening the Recipes page for one dish
    - invite dialog `Generating`/`Ready`/`Copied`/`Try again`, the same link on reopening, no LAN text, share text format
    - `proxy.ts`, `IdentityValidator` and `LocaleProvider` leave `/hosting/*` alone
    - guest shell locale (saved, then `fr*` browser, then `en`), `EN | FR` persisting, and zero app-shell requests
    - welcome card on first visit, skipped after one vote
    - loading, error and empty states without a `/welcome` redirect
    - ballot Like/Pass advances immediately while saving, retries quietly with the same `mutationId`, shows `Saving your picks… we'll keep trying` only after sustained failure; swipe right/left and the ✕/♥ buttons both vote; no other controls, no Ingredients and no counts on the ballot; `<k> of <n>` above the card and the occasion · date line under ✕/♥; image fallback
  - **Playwright:** the full slice journey, asserting `0` requests to `/api/bootstrap`, `/api/stream` and `/api/family/me` on `/hosting/[token]`.

  Observe red with `task test:unit`.

- [ ] 1.6 Implement the slice UI to the cited panels. Run `task test:unit`, `task typecheck`, `task lint:pwa`, `task gen:client:check`, `task check:contracts` and targeted Playwright until green.

## 2. Guests, Past-Supper Recall, Pass the Phone, Plus-Ones, Dietary Restrictions and Portions

**Outcome and scenarios:** Members toggle household members, add and remove guests, and bring guests back from past suppers (or forget them). Guests and members record dietary restrictions. Guests wrap up, review and edit votes, pass the phone with a vote-only grant, and add plus-ones (throttled per root link). Portions follow headcount with `Set by hand · Follow guest count`. Covers:

- `Manage household participation and named guests`
- `Bring back guests from a past supper`
- `Add brought-back guests as new invitations without a contact list`
- `Forget a past guest`
- `Make guest votes idempotent and editable until the menu is set`
- `Wrap up the ballot and offer review`
- `Prompt for dishes added after a guest finished`
- `Pass the phone between guests without breaking blind voting`
- `Hand off behind a curtain and return to the link owner`
- `End a borrowed turn as in the Discovery kids' turn`
- `Add a plus-one from a guest's phone`
- `Throttle plus-one creation per link`
- `Build the candidate shortlist from scratch` (remove with confirmation)
- `Let guests tell the hosts their dietary restrictions`
- `Collect dietary restrictions during a borrowed turn without exposing them`
- `Record household participants' dietary restrictions in Setup`
- `Keep dietary restrictions private and removable`
- `supper-servings`: `Synchronize hosting occasion headcount with dated portions`, `Preserve manual portions overrides and allow returning to sync`
- `meal-planning`: `Switch Planner rows into At the table inline` (Follow guest count)

**Panels:** host §1D, §2A (dish remove confirm), §2C; guest §1A (dietary restrictions), §2A, §2B, §3A, §3B, §3C.
**Owners and boundaries:**

- Contract and client: `specs/openapi/paths/hosting.yaml`, `specs/openapi/schemas/hosting.yaml`, `pwa/src/lib/api/generated/`
- Mocks: `pwa/e2e/mock-api.ts`
- API: `HostingService.cs`, `HostingWriteCoordinator.cs`, `SupperServingsService.cs`
- PWA seam: `useSupperServingsEditor.tsx`
- New PWA files: `pwa/src/components/hosting/{HostingPastGuestsSheet,HostingBallotReview,HostingPassThePhone,HostingDietaryRestrictionsField}.tsx`, plus updates to Setup (dish rows with remove), Recipes and Overview

`pwa/src/components/discovery/PassThePhone.tsx` stays untouched.
**Dependencies:** slice 1 green.
**Acceptance boundary:** API and `SupperServingsService` integration tests for the list below, mock parity, unit and Playwright tests for the guest flows, `task check:contracts`.

- [ ] 2.1 Extend the contract: `PATCH /{id}`, `POST` (with optional `dietaryRestrictions`)/`DELETE /{id}/participants`, `POST`/`DELETE /{id}/candidates`, `PUT /{id}/participants/{pid}/dietary-restrictions`, `GET`/`DELETE /past-guests`, `POST /{id}/portions/follow`, guest `PUT /dietary-restrictions`, `POST /handoff` (grant; `409` for a Voted target) and `POST /plus-ones` (grant; `400`/`409`/`429` with `Retry-After`). Bundle, regenerate, update the mocks.
- [ ] 2.2 Add failing API tests:
  - household members auto-included and togglable; a household member created later is not added
  - guest name rule; adding or removing one guest never rewrites other participants (a plus-one added concurrently survives)
  - removing a guest revokes the link (guest `GET` shows `notActive`; writes `410`) and drops their votes and dietary restrictions
  - candidate removal clears only that dish's votes
  - past guests: up to 50, newest first, cancelled included, current occasion excluded, unvoted plus-ones of cancelled occasions excluded; `Forget` hides a name everywhere and clears its dietary restrictions
  - dietary restrictions: ≤ 200 scalars (`400` above), replace on save, prefill from the most recent other occasion, absent from every other guest's response
  - grants: vote-only, 30-minute expiry, cannot read reviews or dietary restrictions, can set dietary restrictions only when none are recorded (`409` otherwise), cannot hand off or add plus-ones
  - plus-ones throttled at 12 per minute per root link, including plus-ones added during borrowed turns
  - headcount sync on add, remove, toggle and plus-one (groceries refresh when assigned); manual edit sets `portionsFollowHeadcount=false`; follow resyncs
  - `ScheduleRevisionClock.BumpAsync` advances `revision` for headcount and portions changes; dietary-restrictions changes emit `hosting_updated` only

  Observe red.

- [ ] 2.3 Implement guest management, past-guest recall and Forget, dietary restrictions, handoff grants, the plus-one endpoint with its throttle, and portions sync and follow, all through the coordinator with post-commit SSE. Run `task test:api` and `task test:database` until green.
- [ ] 2.4 Add failing tests, then implement:
  - **Unit:**
    - Setup toggles, guest add/remove with inline errors, dietary-restrictions field with `From <Title>` prefill
    - Setup dish rows: remove, with the vote-count confirmation copy when the dish has votes
    - past-supper sheet: list, search, multi-select, merged tick list, `Forget <Name>`, `No past suppers yet`
    - Portions `Synced from`, `Set by hand · <n> at the table` and `Follow guest count` keeping other dates' unsaved edits
    - no dietary-restrictions field on the welcome card; wrap-up `Any dietary restrictions?` prompt (`Only the hosts see this.`) until recorded, then `Dietary restrictions: … · Edit`, save failure keeps the text
    - wrap-up copy, review toggles with `aria-pressed`, review `View ingredients` / `Hide ingredients` disclosure, new-dish prompt
    - chooser lists only external guests, Voted guests inert
    - borrowed turn: dock, vote-only, dietary-restrictions field only when none recorded and never showing recorded text, `Nice picks, <Name>!` after the last dish, `Return to <Owner>?` with `Keep voting` when leaving early, `Welcome back` toast on return, removal mid-turn returns to the owner, reload returns to the owner
    - plus-one validation with optional dietary restrictions, throttle message
    - curtain `Let's go, <Name>!`, focus trap and Escape; failure copy
    - no plus-one link rendered on the guest device
  - **Playwright** for the journeys.

  Run `task test:unit`, `task gen:client:check`, `task check:contracts` and targeted Playwright until green.

## 3. Family Vote, Anonymous Tally, Dietary Restrictions, Menu's In, Menu Reveal, Cancel, Healing and Expiry

**Outcome and scenarios:** Household members vote in-app. The Overview shows the anonymous tally, statuses and `Dietary restrictions`. Choosing a winner confirms and shows `Menu's in!`. The Chosen state keeps guests, links and dietary restrictions live with `Edit` and inline `Add a late guest` (name + optional dietary restrictions). Guests see the Menu Reveal with editable dietary restrictions until supper passes. `Change dish` keeps the occasion. Cancel offers keep or clear. Deletions heal. Links expire. Planner and Home show the states. Covers:

- `Isolate hosting occasions from weekly voting`
- `Show an anonymous vote tally in the Overview`
- `Show the table's dietary restrictions in the Overview`
- `Let included household members vote in the app`
- `Pick the winning dish with confirmation and a Menu's in moment`
- `Set the menu when the winner is confirmed`
- `Keep guests, links and portions live after the winner is chosen`
- `Show the Menu's in Menu Reveal to guests`
- `Cancel an occasion with an honest outcome`
- `Choose what happens to the dish when cancelling a Chosen occasion`
- `Heal an occasion when a recipe or household member is deleted`
- `Name the occasion when its dish cannot be deleted`
- `Expire guest links after supper or revocation`
- `Explain why a guest link expired`
- `Record a supper date that passes without a winner`
- `Meet accessibility and localization targets on hosting surfaces`
- `household-live-updates`: both requirements
- `meal-planning`: `Show hosting occasions on Planner day cards`, `Offer hosting-safe actions on a hosting day's pivot` (without `Find a new date`, added in slice 4), `Display hosting occasion title on Home Tonight`

**Panels:** host §1B, §1C, §1E, §3A, §3B, §3C, §3D, §4C; guest §4A, §4B, §4C.
**Owners and boundaries:**

- Contract and client: `specs/openapi/paths/hosting.yaml`, `specs/openapi/schemas/hosting.yaml`, `specs/openapi/schemas/sse-stream-events.yaml`, `pwa/src/lib/api/generated/`
- Mocks: `pwa/e2e/mock-api.ts`
- API: `HostingService.cs`, `ScheduleService.cs`, `ScheduleRevisionClock.cs`, `FamilyService.cs` (member deletion resync), `RecipeController.cs` (delete conflict message)
- PWA seams: `weekStore.ts` (`hosting` kind in `UILocalScheduleDay`, `pinnedCurrentWeek`, `selectTodayState`), `useScheduleStream.ts`, `PlannerDayCard.tsx`, `PlanningPivotSheet.tsx`, `TonightMenuCard.tsx`, `HomeCommandCenter.tsx`, `TonightPivotCard.tsx`
- New PWA files: `pwa/src/components/hosting/{HostingFamilyVoteSheet,HostingChooseWinnerDialog,HostingCancelConfirmDialog,HostingMenuRevealCard,HostingExpiredCard}.tsx`

**Dependencies:** slice 2 green.
**Acceptance boundary:** API tests for weekly isolation (`RecipeVote`, `VotingRoundState`, `WeeklyHouseholdInterest` unchanged), choose with `expectedStatus`, Chosen locking (`409`), Menu Reveal reflecting the current dish, cancel keep/clear portions rules, healing, the delete message, derived expiry and reasons; mocks for the transitions; unit and Playwright tests plus `assertCookbookVisualA11y` AA and AAA and `visual-contract.test.ts`; `task check:contracts`.

- [ ] 3.1 Extend the contract: household `POST /{id}/votes`, the anonymous tally and `Dietary restrictions` on `GET /{id}`, `POST /{id}/choose` and `POST /{id}/cancel` with `expectedStatus`, the guest `menuReveal` and `expired` states with `expiredReason`, the `hosting` kind's `status` and `dishes` (`SupperDishDto[]` when Chosen). Bundle, regenerate, implement the mock transitions.
- [ ] 3.2 Add failing API tests for the acceptance boundary above, plus:
  - `choose` racing `cancel`: the second returns `409` with the current status and changes nothing
  - guest votes after Chosen return `409`, after expiry or cancellation `410`
  - guest `PUT /dietary-restrictions` succeeds in `Chosen` and returns `410` after expiry or cancellation
  - Chosen hosting dish seams: adding and removing non-headline sides via `/dishes/{recipeId}` succeeds and stays off the guest `menuReveal`, which shows the headline dish only; `DELETE` on the Chosen headline or `PUT` with `headline: true` returns `409`; `Change dish` (`SupperDishes.SetHeadlineAsync`) selecting a recipe already present as a side deduplicates/promotes it without a PK conflict and preserves other sides
  - deleting a shortlisted recipe removes it from ballot, tally and votes; deleting an included member removes them and resyncs following portions
  - deleting the chosen headline dish is refused with `change the dish first`, and deleting an added side on a Chosen hosting day is refused with `remove it in Planner first`
  - cancel keep: keeps all `supper_dishes` on the date as an ordinary `meal` supper, synced portions return to the default, hand-set portions stay; cancel clear removes all dishes (recalculating `LastCookedDate` for any prepared dish) and clears the override
  - monotonic `revision` and zero `VotingBoundary` locks on `hosting_updated` broadcasts

  Observe red.

- [ ] 3.3 Implement household voting, the anonymous tally (sorted by Likes, ties in shortlist order), `Dietary restrictions`, choose, Chosen locking and dish-endpoint headline guards, `SetHeadlineAsync` side deduplication, cancel with multi-dish keep/clear, healing and the member-deletion resync, the headline-vs-side delete messages, and derived expiry. Run `task test:api` and `task test:database` until green.
- [ ] 3.4 Add failing tests, then implement:
  - **Unit:**
    - Overview waiting state, anonymous tally (counts, no names, ties in shortlist order), `Dietary restrictions` with `No dietary restrictions shared yet`, and `Cast your vote` with the who's-voting picker
    - family vote shows `Voting as <Name> · <k> of <n>` and returns to the Overview
    - the choose confirmation shows the not-voted count; `Not yet` changes nothing; a status collision refreshes with an explanation
    - the `Menu's in!` card with `Share the menu` and the quiet Recipes side/dessert hint
    - Chosen Overview: read-only tally, `Edit` opens Setup in Chosen mode, inline `Add a late guest` (name + optional dietary restrictions)
    - Planner day card Open, `Menu's in` (ordinary layout, drag handle, plus `with …` expand line and inline flat dish list with `Remove` only on non-headline sides and `Show first` hidden) and past `no menu set`
    - `PlanningDayChooser`: Open hosting day shows `Voting open` and opens Planner; Chosen hosting day offers only `Add to <Day>'s supper`
    - hosting-day pivot options; `Change dish` keeps Chosen and sides on the same date
    - Home occasion pill and the Open-tonight banner replacing the `Take Out` choices, with the Planner deep link
    - photo-led Menu Reveal with the `Menu's in!` label on the photo, headline dish only (no sides), ingredient lines, and editable dietary restrictions row (including for a late guest); mid-ballot `409` switches to the Menu Reveal
    - the three expired messages with no redirect
    - cancel dialogs for Open and Chosen (including `+ <n> dishes` / `(<n> dishes)` multi-dish labels), with inline retry
    - EN/FR copy (`Sat, Dec 19` / `sam. 19 déc.`) and 320 px reflow
  - **Playwright** for the journeys.

  Run `task typecheck`, `task test:unit`, `task gen:client:check`, `task check:contracts` and targeted Playwright until green.

## 4. Anchored Hosting Days and Find a New Date

**Outcome and scenarios:** Hosting days stay put during quick moves; Tomorrow chains skip anchored dates; meals can't be dropped onto hosting days; `Find a new date` (Overview, hosting-day pivot, Home, or dragging a Chosen day) moves the occasion anywhere non-past, resolving a displaced supper first; guests see `Date changed` only when their link was already shared or opened; portions move with the occasion. Covers:

- `hosting-occasion-voting`: `Find a new date for an occasion`, `Lay out the date picker for small screens`, `Tell guests when the date changed`
- `meal-rescheduling`: `Keep hosting days on their date during quick moves`, `Move a Chosen hosting day by dragging it`, and the modified `Preserve the Tomorrow supper chain across weeks` and `Preserve movable Tomorrow entry content`
- `meal-planning`: `Offer hosting-safe actions on a hosting day's pivot` (`Find a new date`)
- `tonight-meal-decisions`: `Limit Tonight recovery choices on a hosting day`
- `supper-servings`: modified `Keep serving intent attached to dates through meal changes`

**Panels:** host §1B, §1C, §1E, §4B; guest §1A, §4A (date-changed note).
**Owners and boundaries:**

- Contract and client: `specs/openapi/paths/schedule.yaml` (move descriptions: anchored-date skip, hosting days never moved), `specs/openapi/paths/hosting.yaml` (`POST /{id}/date` with displaced disposition), `pwa/src/lib/api/generated/`
- Mocks: `pwa/e2e/mock-api.ts`
- API: `ScheduleService.Tomorrow.cs` (anchored-date skip), `ScheduleService.Defer.cs` (never touches a hosting entry), `ScheduleService.cs` (swap refuses hosting targets), `HostingService.cs` (date change with displaced supper in one transaction), `SupperServingsService.cs` (portions move, vacated override cleared)
- PWA seams: `weekStore.ts` (`commitMove`), `usePlannerDrag.ts`, `SkipRecoveryDialog.tsx`, `TonightPivotCard.tsx`, `PlanningPivotSheet.tsx`
- New PWA file: `pwa/src/components/hosting/HostingFindDateSheet.tsx` (month grid ≥ 375 CSS px; `PlanningDayChooser` week list below)

**Dependencies:** slice 3 green.
**Acceptance boundary:** API tests for each intent and the date change, unit and Playwright tests for the picker, drag and Home choices, `task check:contracts`.

- [ ] 4.1 Update the move descriptions and add `POST /{id}/date` (with `displaced` disposition) to the contract, then bundle, regenerate and update the mocks.
- [ ] 4.2 Add failing API tests:
  - Tomorrow: a recipe jumps over a non-cooking day, a Mystery day and a hosting day; a Friday meal jumping over an anchored weekend (Order In Saturday + Hosting Sunday) onto next Monday creates/enlists next Monday's `WeeklyPlan`, recomputes next week's groceries and broadcasts `week_updated` for both weeks; a chain with a hosting day in the middle; the result reports each landing date; `AwaitingConsensus` and Cooked rejections unchanged
  - Defer never moves a hosting entry and skips hosting dates
  - swap and drop refuse a hosting-day target; dragging a Chosen hosting day to an empty date moves occasion, all dishes, portions and expiry
  - date change: to a free date; onto a recipe (including multi-dish) with each displaced disposition, atomically; onto another occasion's date refused; past dates refused
  - `issuedForDate` set once; moves before sharing never flag `Date changed`
  - portions state moves with the occasion and the vacated override is cleared
  - monotonic `revision` advancement

  Observe red.

- [ ] 4.3 Implement the anchored-date skip (computing `affected` Mondays from actual landing dates), hosting-entry refusals in swap and defer, and the date change with displaced supper. Run `task test:api` and `task test:database` until green.
- [ ] 4.4 Add failing tests, then implement:
  - **Unit:**
    - `HostingFindDateSheet`: month grid at ≥ 375 CSS px with meal / no-cook / hosting markers, week list below 375 px with 48 × 48 week controls, another occasion's date disabled, displaced-supper choices before confirming, cancel changes nothing
    - drag: hosting days are not drop targets; dragging a Chosen hosting day opens the same flow
    - Tomorrow confirmation names the landing date when it isn't tomorrow, and `rereadTomorrow` in `slotAssignment.ts` re-reads `weekOffset + 1` on unknown outcome
    - guest `Date changed` next to the new date on the welcome card, the ballot's occasion line and the Menu Reveal
    - Home on a hosting day offers only `Cook something else` and `Find a new date`; Cook something else keeps the occasion and sides on Today
  - **Playwright.**

  Run `task typecheck`, `task test:unit`, `task check:contracts` and targeted Playwright until green.

## 5. User Guide

**Outcome and scenarios:** `Document hosting and remote guest link HTTPS requirements in the user guide`.
**Owners and boundaries:** `docs/user-guide.md` (documentation only; a red/green behavior cycle does not apply).
**Dependencies:** slices 1–4 labels final.
**Acceptance boundary:** consistency review against the implemented labels and routes; documentation checks pass in `task verify`.

- [ ] 5.1 Add a `We're hosting` section covering:
  - creating an occasion and building the shortlist
  - bringing back and forgetting past guests
  - dietary restrictions: who sees them, and that hosts read them and check recipes themselves
  - sharing links (needs 2 dishes)
  - Pass the phone and plus-ones
  - picking the winner (`Menu's in!`) and the anonymous tally
  - finding a new date, and how quick moves of other meals jump over hosting and non-cooking days
  - cancelling
  - why remote guest links need an HTTPS-reachable public or tunnel URL

## 6. Final Integration and Verification

- [ ] 6.1 Reconcile every scenario under `openspec/changes/hosting-occasion-voting/specs/` with test evidence and every cited panel with the implemented UI.
- [ ] 6.2 Run `task spec:check -- hosting-occasion-voting --type change`.
- [ ] 6.3 Confirm `git diff` stays within the authorized scope.
- [ ] 6.4 Run `task agent:map`, `task check:contracts`, `task gen:client:check`, `task typecheck`, `task test:api`, `task test:database`, `task test:unit`, `task test:smoke -- --isolated`, targeted Playwright, and `task verify` on the reviewed changed-path set.

## Workflow follow-up

- Commit and archive `hosting-occasion-voting` (`openspec archive hosting-occasion-voting`, then run `task spec:check`).
