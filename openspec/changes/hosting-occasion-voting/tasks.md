# Tasks

## Swarm Execution and Sequence Guide

- **Shipped baseline (archived on `main`):** `2026-12-03-unify-supper-plan-model` and `2026-12-04-supper-dishes` are already committed and archived. `SupperPlanDto` (`empty | meal | notCooking | mystery`), `SupperDishDto`, `supper_dishes`, `SupperDishes` (`ScheduleService.Dishes.cs`), `supperPlan.ts`, `PlannerDayMealBody.tsx`, `RecipeThumb.tsx`, and `intent=addDish` recipe search are live.
- **Wave structure for `/swarm`:**
  - Slices **1 → 2 → 3 → 4** advance sequentially across waves.
  - **Inside each slice:**
    - **Wave A (`x.1`, single lead owner):** OpenAPI partials (`specs/openapi/`), `task openapi:bundle`, `task gen:client`, plus shared cross-worker primitives (`supperPlan.ts`, `builders.ts`, `weekStore.ts` `hosting` kind, `locales/index.ts` in `1.1`; `HostingDietaryRestrictionsField.tsx` in `2.1`).
    - **Wave B (parallel non-overlapping worker shares):**
      1. **API & DB share:** `api/database/*`, `api/src/RecipeApi/*`, `api/src/RecipeApi.Tests/*`.
      2. **Mock API share:** `pwa/e2e/mock-api.ts` (and `fixtures.ts` where needed).
      3. **Host PWA share:** `pwa/src/components/hosting/Hosting{Setup,PastGuests,Overview,FamilyVote,ChooseWinner,GuestInvite,FindDate,CancelConfirm}*`, `pwa/src/lib/api/hosting.ts`, `pwa/src/locales/{en,fr}/hosting-host.json`, Planner/Home/Recipes seams, and Vitest unit tests.
      4. **Guest PWA share:** `pwa/src/app/hosting/*`, `pwa/src/components/hosting/Hosting{GuestShell,WelcomeCard,VoteCard,VoteReview,PassThePhone,MenuRevealCard,ExpiredCard}*`, `pwa/src/lib/api/hosting-guest.ts`, `pwa/src/locales/{en,fr}/hosting-guest.json`, auth/locale/referrer exemptions, and Vitest unit tests.
    - **Wave C (integrated verification):** Playwright E2E (including `320px` reflow and `assertCookbookVisualA11y` AA/AAA on the slice's panels), `task typecheck`, `task lint:pwa`, `task test:unit`, `task gen:client:check`, and `task check:contracts`.
  - **Slice 5** (`docs/user-guide.md`) runs once Slice 1–4 labels are final, followed by **Slice 6** (`task verify` + commit & archive).

Panel IDs (`host §`, `guest §`) refer to the design map in `design.md`. Where an SVG and a spec disagree, the spec wins (and the SVG is updated before final visual sign-off).

Each slice ends with `task typecheck` and `task check:contracts` (route, schema and mock drift) in addition to its own checks.

## 1. Tracer Bullet: Create, Share, Vote Blind

**Outcome and scenarios:** A member creates `Grandma's Birthday` on a future date with 2 dishes and one guest, saves into the Overview, copies the guest's (or family member's) scoped link, and the participant opens `/hosting/[token]`, sees the short text-only welcome card and casts one blind vote without `h_access`. Covers:

- `Create a hosting occasion on an unplanned Planner date`
- `Keep the Setup sheet free of invite links`
- `Build the candidate shortlist from scratch` (add only, including `+ Add a dish` from Setup)
- `Choose each dish via recipe search like Planner's Add a dish`
- `Allow sharing only when there is a real choice`
- `Show who is at the table in the Overview` (status + `Invite` on every row)
- `Issue personalized scoped invite links` (deterministic link for guests and household members)
- `Scope guest links strictly to one occasion` (token masking in request/error logs, no referrer)
- `Frame the guest page and choose its language`
- `Welcome a guest once before voting` (short text-only welcome card, no photo)
- `Recover from guest loading, failure and empty shortlist`
- `Present blind Like/Pass voting as Discovery voting cards` (no cook time / `Ready in`)
- `Make guest votes idempotent and editable until the menu is set` (idempotency)
- `Save guest actions without interrupting voting`
- `household-identity`: all three requirements
- `meal-planning`: `Offer We're hosting as a peer on eligible Planner date pivots`, `Treat hosting days as taken`

**Panels:** host §1A, §2A, §3A (At the table, share gating), §4A; guest §1A, §1B, §1C.
**Owners and boundaries:**

- Wave A (shared): `specs/openapi/{paths/hosting.yaml,schemas/hosting.yaml,schemas/schedule.yaml,schemas/sse-stream-events.yaml,manifest.yaml}`, `pwa/src/lib/api/generated/`, `pwa/src/lib/planner/supperPlan.ts`, `pwa/src/testing/builders.ts`, `pwa/src/store/weekStore.ts` (`hosting` kind preservation), `pwa/src/locales/index.ts` (registering `hosting-host.json` and `hosting-guest.json`)
- Mocks: `pwa/e2e/mock-api.ts` (and `fixtures.ts`; surface `hosting` kind in `GET /api/bootstrap` `currentWeek`)
- API & DB: `api/database/schema.sql`, `api/database/compatibility.sql` (all 3 tables: `hosting_occasions`, `hosting_guest_tokens`, `hosting_mutation_outcomes`, guarded with `to_regclass`), `RecipeDbContext.cs`, `RecoverySnapshotService` (`.cs`, `.Demo.cs`, `.Restore.cs`, `.VocabularyRestore.cs` — register all 3 tables with v1–v4 legacy restore compatibility), `HostingController.cs`, `HostingService.cs`, `HostingWriteCoordinator.cs`, `HostingPathMasker.cs`, `ScheduleService.cs` & `ScheduleService.Dishes.cs` (hosting entry guards, Open `409`, Sunday→Monday displacement guard, `CloseRoundInTransactionAsync` exclusion), `IScheduleEventPublisher` / `SseEventPublisher.cs` (lock-free `PublishHostingUpdatedAsync` & `PublishWeekUpdatedWithoutVotingRefreshAsync`), `RecoveryBoundaryMiddleware.cs`, `Program.cs` (Serilog masking + CORS `Retry-After`), `ErrorHandlingMiddleware.cs` (token masking)
- Host PWA: `pwa/src/lib/api/hosting.ts`, `pwa/src/locales/{en,fr}/hosting-host.json`, `pwa/src/components/planner/PlanningPivotSheet.tsx` (`onHosting`), `pwa/src/lib/planner/plannerOverlay.ts`, `pwa/src/app/(app)/planner/_components/{PlannerOverlays.tsx,usePlannerSlotActions.ts}`, `pwa/src/hooks/useScheduleStream.ts`, recipe search add-dish mode (`pwa/src/app/(app)/recipes/experience/{RecipesExperience.tsx,useRecipesUrlPlanningContext.ts,useRecipesPlanningTarget.ts,RecipesToolbarAndSearch.tsx,recipesSearchHelpers.ts,useRecipesSlotAssignment.ts}`), `pwa/src/components/hosting/{HostingSetupSheet,HostingOverviewSheet,HostingGuestInviteDialog}.tsx`
- Guest PWA: `pwa/src/lib/api/hosting-guest.ts` (`AnonymousAuthenticationProvider`, `credentials: 'omit'`, in-memory `X-Demo-Generation`), `pwa/src/locales/{en,fr}/hosting-guest.json`, `pwa/src/proxy.ts` (Stage 1 `isActuallyPublic` + Stage 2 `PUBLIC_PATHS`), `pwa/src/components/identity/IdentityValidator.tsx` (`useLayoutEffect` guard), `pwa/src/components/common/LocaleProvider.tsx`, `pwa/next.config.js` (`Referrer-Policy: no-referrer`), `pwa/public/sw.js` (verify no `/hosting` caching), `pwa/src/app/hosting/{layout.tsx,[token]/page.tsx}`, `pwa/src/components/hosting/{HostingGuestShell,HostingWelcomeCard,HostingVoteCard}.tsx` (freeze `HostingVoteCard` props for Slice 3 reuse)

**Acceptance boundary:**

- `task test:api`, `task test:database`, and `task test:smoke -- --isolated`.
- `task gen:client:check` and `task check:contracts`.
- Unit tests for pivot, `proxy.ts` (Stages 1 & 2), `IdentityValidator` / `LocaleProvider` exemptions, `hosting-locale` isolation, `hosting-guest.ts` (`credentials: 'omit'` + `X-Demo-Generation`/`412`), `Referrer-Policy: no-referrer`, Setup, recipe search `intent=addDish`, invite dialog, guest shell (zero `/api/bootstrap`, `/api/stream` or `/api/family/me` requests) and voting.
- Playwright against stateful mocks for the slice's routes + `320px` reflow & `assertCookbookVisualA11y` (AA/AAA) on Slice 1 panels.

- [ ] 1.1 Wave A — Define contract partials (`{ data }` envelope with `*Dto` C# naming for `SuccessWrappingFilter`; `mutationId` on writes; `GET /setup-defaults`, `POST /`, `GET /{id}`, `POST /{id}/candidates`, `POST /{id}/participants/{pid}/link`, guest `GET` with `state`/`hasCompletedOnce`/`newDishIds[]` and no `totalTimeDisplay`, guest `PUT /votes/{recipeId}`; `HostingPlanDto` in `SupperPlanDto`; `HostingUpdatedEvent` with `weekStartDate`; `X-Demo-Generation`, `412`, `503`), bundle `specs/openapi.yaml`, run `task gen:client`, update `supperPlan.ts`, `builders.ts`, `weekStore.ts` (`hosting` kind), and `locales/index.ts`. Confirm `task check:contracts` and `task gen:client:check`.
- [ ] 1.2 Add failing API tests:
  - create on a future unplanned date makes a `hosting` supper entry; blank title falls back to `We're hosting`; `>80`-scalar title returns `400`; `ScheduleRevisionClock.BumpAsync` is the final SQL statement before commit; `GET /api/bootstrap` shows the `hosting` kind
  - assign, remove, non-cooking writes, and Open dish endpoints on a hosting entry return `409`; Sunday displacement skips Monday hosting; `CloseRound` excludes hosting entries; suggestions and Close Voting skip it
  - `canShare` false with `< 2` dishes and true with `2`
  - derived token (for both external guests and household members) has no `.`, fails closed (`503`) on blank `HEARTH_SECRET`, is identical on every `POST .../link`, is rejected (`401`) by household auth, and is masked in both Serilog request logs and `ErrorHandlingMiddleware` logs
  - `firstOpenedAt` and `issuedForDate` stamp once under write-safe `RecoveryBoundaryMiddleware` handling, and `firstOpenedAt` transition emits `hosting_updated`
  - guest read is scrubbed (no `totalTimeDisplay`, notes, rating, instructions, counts or other dietary restrictions) and writes no `h_access`
  - votes store once per `(participant, dish)`; `hosting_mutation_outcomes` replays `mutationId` without re-applying; concurrent votes from two participants both persist through deadlock-free `HostingWriteCoordinator`; guest writes enforce `X-Demo-Generation` (`412` on mismatch)
  - SSE `hosting_updated` and `week_updated` broadcast lock-free without acquiring `VotingBoundary` locks
  - `RecoverySnapshotService` backup/restore round-trips all 3 tables, legacy v1–v4 restore pre-clears them cleanly, and Demo reset clears them

  Observe red with `task test:api`.

- [ ] 1.3 Implement the 3 tables (`schema.sql` + guarded `compatibility.sql`), `RecoverySnapshotService` registration + v1–v4 compatibility, `hosting` supper entry and guards, deadlock-free `HostingWriteCoordinator`, derived per-participant tokens, `HostingService`, `HostingController`, `HostingPathMasker` (`Program.cs` + `ErrorHandlingMiddleware.cs`), `RecoveryBoundaryMiddleware.cs`, lock-free `SseEventPublisher` methods, and schedule projection. Run `task test:api`, `task test:database` and `task test:smoke -- --isolated` until green.
- [ ] 1.4 Implement stateful mock handlers and builders in `pwa/e2e/mock-api.ts` (`MOCK_IDS` GUIDs) for Slice 1 routes (`400`, `401`, `404`, `412`, idempotent votes, `canShare`, `setup-defaults`).
- [ ] 1.5 Add failing PWA tests:
  - **Unit:**
    - pivot shows `We're hosting` between `Search library` and `Other plans`, and not on past or planned dates
    - Setup optional name (blank defaults to `We're hosting`; `> 80` chars rejected); guest rows have no invite action; `Save` opens Overview; `+ Add a dish` saves entered fields first (even with blank name), then opens `/recipes?hostingOccasion=<id>&intent=addDish&returnTo=setup&...`; selecting a recipe or tapping `Cancel` returns to Setup with entries kept
    - Recipe search add-dish mode: banner `Adding to <Title> · <Date>` with `Cancel` returning unchanged, selecting a recipe appends directly and returns to originating sheet (`setup` or `overview`), one copy on re-add, no tags/filters/counts, shortlisted recipe not treated as planned while winner shows `Planned for <day>`, `409` locked message with `Back to hosting`, and `addToDay` day planning unchanged
    - Overview `Invite` disabled with `Add at least 2 dishes to share invites` and direct `+ Add a dish` button when `< 2` dishes; enabled `48×48` `Invite` button on every row (family & guests) when `>= 2`
    - invite dialog `Generating` / `Ready` / `Link copied!` / `Try again`, identical link on reopen, no passphrase or LAN text, share text format
    - `proxy.ts` (Stage 1 + Stage 2), `IdentityValidator` (`useLayoutEffect` guard) and `LocaleProvider` leave `/hosting/*` alone; `hosting-locale` never overwrites household `locale`
    - `hosting-guest.ts` sends `credentials: 'omit'`, no `X-Family-Member-Id`, carries `X-Demo-Generation` and reloads on `412`; `Referrer-Policy: no-referrer` header configured
    - guest shell locale (saved `hosting-locale`, then `fr*` browser, then `en`), `EN | FR` persisting, and zero app-shell requests
    - short text-only welcome card (no photo) on first visit, skipped after one vote
    - loading, error and empty states without a `/welcome` redirect
    - voting Like/Pass advances immediately, retries quietly with the same `mutationId`, shows `Saving your picks… we'll keep trying` only after sustained failure; swipe and ✕/♥ buttons both vote; no cook time (`Ready in`), no Ingredients, no counts, no extra controls; `<k> of <n>` above and occasion · date below; image fallback
  - **Playwright (Wave C):** full Slice 1 journey asserting `0` requests to `/api/bootstrap`, `/api/stream`, `/api/family/me`, plus `320px` reflow and `assertCookbookVisualA11y` (AA/AAA) on Slice 1 views.

  Observe red with `task test:unit`.

- [ ] 1.6 Implement Slice 1 Host & Guest UI. Run `task test:unit`, `task typecheck`, `task lint:pwa`, `task gen:client:check`, `task check:contracts` and targeted Playwright until green.

## 2. Guests, Past-Hosting Recall, Pass the Phone, Plus-Ones, Dietary Restrictions and Portions

**Outcome and scenarios:** Members toggle household members, add and remove guests, and bring guests back from past hosting (read-only). Participants record dietary restrictions. Guests wrap up, review and edit votes, pass the phone with a stateless vote-only `X-Hosting-Grant`, and add plus-ones (throttled per root link). Portions follow headcount read-only (`From <Title>`). Covers:

- `Manage household participation and named guests`
- `Bring back past guests`
- `Add brought-back guests as new invitations without a contact list`
- `Make guest votes idempotent and editable until the menu is set`
- `Wrap up voting and offer review`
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
- `supper-servings`: `Synchronize hosting occasion headcount with dated portions`
- `meal-planning`: `Switch Planner rows into At the table inline` (read-only hosting headcount `From <Title>`)

**Panels:** host §1D, §2A (dish remove confirm, family dietary prefill), §2C; guest §2A, §2B, §3A, §3B, §3C.
**Owners and boundaries:**

- Wave A (shared): `specs/openapi/{paths/hosting.yaml,schemas/hosting.yaml}`, `pwa/src/lib/api/generated/`, `pwa/src/components/hosting/HostingDietaryRestrictionsField.tsx`
- Mocks: `pwa/e2e/mock-api.ts`
- API & DB: `HostingService.cs`, `HostingWriteCoordinator.cs`, `SupperServingsService.cs` (`editable = false` on hosting dates)
- Host PWA: `pwa/src/components/planner/useSupperServingsEditor.tsx`, `pwa/src/components/hosting/HostingPastGuestsSheet.tsx`, updates to `HostingSetupSheet.tsx` and `HostingOverviewSheet.tsx`
- Guest PWA: `pwa/src/components/hosting/{HostingVoteReview,HostingPassThePhone}.tsx`, updates to `HostingGuestShell.tsx` and `/hosting/[token]/page.tsx`

`pwa/src/components/discovery/PassThePhone.tsx` stays untouched.
**Dependencies:** Slice 1 green.
**Acceptance boundary:** API and `SupperServingsService` integration tests, mock parity, unit and Playwright tests (including `320px` & AA/AAA on Slice 2 panels), `task check:contracts`.

- [ ] 2.1 Wave A — Extend contract: `PATCH /{id}`, `POST` (with optional `dietaryRestrictions`)/`DELETE /{id}/participants`, `DELETE /{id}/candidates/{recipeId}`, `PUT /{id}/participants/{pid}/dietary-restrictions`, `GET /past-guests?q=&excludeOccasionId=`, guest `PUT /dietary-restrictions`, `POST /handoff` (`HostingHandoffGrantDto`; `409` for Voted target or household member) and `POST /plus-ones` (`HostingHandoffGrantDto`; `400`/`409`/`429` with `Retry-After`), `X-Hosting-Grant` header auth. Bundle, regenerate, and create shared `HostingDietaryRestrictionsField.tsx`. Update mocks.
- [ ] 2.2 Add failing API tests:
  - household members auto-included and togglable; toggling a member out deactivates their scoped link (`notActive`) until re-included; a household member created later is not added
  - guest name rule; adding or removing one guest never rewrites other participants (a concurrent plus-one survives)
  - removing a guest deletes their token row (`notActive` on read, `410` on write) and drops votes and dietary restrictions
  - candidate removal clears only that dish's votes; `completedAt` / `newDishIds[]` distinguishes mid-voting from new dishes added after finishing
  - past guests: up to 50 (`supper_date < today OR status = 'cancelled'`), newest first, `excludeOccasionId` honored, unvoted plus-ones of cancelled hosting excluded
  - dietary restrictions: `<= 200` scalars (`400` above), replace on save, `GET /setup-defaults` prefills from most recent other occasion, absent from every other guest's response
  - stateless HMAC `X-Hosting-Grant`: 30-minute expiry, cannot read `GET`, `POST /handoff` or `POST /plus-ones` (`403`/`409`), sets dietary restrictions only when none recorded (`409` otherwise), respects target revocation/tokenVersion bump
  - plus-ones throttled at 12/min per `(occasionId, rootOwnerParticipantId)` with `Retry-After` exposed in CORS; `mutationId` replay does not double-count throttle
  - headcount sync on add, remove, toggle and plus-one; `SupperServingsService` marks active hosting dates `editable = false` (rejects `PUT /api/schedule/servings`); groceries refresh when assigned
  - `ScheduleRevisionClock.BumpAsync` advances `revision` for headcount/portions changes; dietary-restrictions changes emit `hosting_updated` only (`revision: null`)

  Observe red.

- [ ] 2.3 Implement guest management, past-hosting recall, dietary restrictions + `setup-defaults`, stateless `X-Hosting-Grant` handoff, plus-one creation + throttle + `Retry-After`, `completedAt` / `newDishIds[]`, and read-only portions sync through `HostingWriteCoordinator` with lock-free post-commit SSE. Run `task test:api` and `task test:database` until green.
- [ ] 2.4 Add failing tests, then implement:
  - **Unit:**
    - Setup toggles, guest add/remove with inline errors, family & guest dietary-restrictions fields with `From <Title>` prefill from `GET /setup-defaults`
    - Setup dish rows: remove with vote-count confirmation copy when dish has votes
    - past-hosting sheet: list, search, tap row to open grouped checkboxes with remembered dietary notes, `No past hosting yet`
    - Portions read-only headcount (`From <Title>`, no stepper) on hosting days
    - no dietary-restrictions field on welcome card; wrap-up `Any dietary restrictions?` (`Only the hosts see this.`) until recorded, then `Dietary restrictions: … · Edit`, save failure keeps text
    - wrap-up copy, review toggles with `aria-pressed`, review `View ingredients` / `Hide ingredients`, new-dish prompt (`1 new dish to vote on` / `<n> new dishes to vote on`)
    - chooser lists only external guests (never household members), Voted guests inert
    - borrowed turn: dock, `X-Hosting-Grant` vote-only, dietary field only when `hasDietaryRestrictions === false` and never showing recorded text, `Nice picks, <Name>!` after last dish, `Return to <Owner>?` with `Keep voting` when leaving early, `Welcome back` toast on return, removal mid-turn returns to owner, reload returns to owner
    - plus-one validation with optional dietary restrictions, throttle message (`Slow down — try again in a moment`), no plus-one link rendered on guest device
    - curtain `Let's go, <Name>!`, focus trap and Escape; failure copy
  - **Playwright (Wave C):** Slice 2 journeys + `320px` reflow & `assertCookbookVisualA11y` (AA/AAA) on Slice 2 panels.

  Run `task test:unit`, `task typecheck`, `task gen:client:check`, `task check:contracts` and targeted Playwright until green.

## 3. Family Vote, Anonymous Tally, Dietary Restrictions, Menu's In, Menu Reveal, Cancel, Healing and Expiry

**Outcome and scenarios:** Household members vote in-app (or via their scoped link). Overview shows anonymous tally, statuses and `Dietary restrictions`. Choosing a winner confirms and shows `Menu's in!` (`Done` only). Chosen keeps guests, links and dietary restrictions live with `Edit` and inline `Add a late guest` (name + optional dietary restrictions). Guests see photo-led Menu Reveal with editable dietary restrictions until supper passes. `Change dish` (`PUT /api/hosting/{id}/dish`) keeps the occasion and sides. Cancel offers `Cancel hosting, keep dish` or `Cancel & clear day`. Deletions heal. Links expire. Planner and Home show the states. Covers:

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
- `meal-planning`: `Show hosting occasions on Planner day cards`, `Offer hosting-safe actions on a hosting day's pivot` (without `Find a new date`, added in Slice 4), `Govern dish operations and chooser rows on hosting days`, `Display hosting title on Home Tonight`

**Panels:** host §1B, §1C, §1E, §3A, §3B, §3C, §3D, §4C; guest §4A, §4B, §4C.
**Owners and boundaries:**

- Wave A (shared): `specs/openapi/{paths/hosting.yaml,schemas/hosting.yaml,schemas/sse-stream-events.yaml}`, `pwa/src/lib/api/generated/`
- Mocks: `pwa/e2e/mock-api.ts`
- API & DB: `HostingService.cs`, `ScheduleService.cs`, `ScheduleService.Dishes.cs` (add `SupperDishes.SetHeadlineAsync`, disable `main` auto-promotion on Chosen hosting, load `hosting_occasions` in `BuildScheduleDayDto`), `ScheduleRevisionClock.cs`, `FamilyService.cs` (member deletion resync + revision/SSE even under explicit usual portions), `RecipeLifecycleService.cs` (transaction lock vs `Choose`), `RecipeController.cs` (headline vs side delete conflict messages), `RecipePurgeService.cs` (protect active Chosen entry)
- Host PWA: `pwa/src/store/weekStore.ts`, `pwa/src/hooks/useScheduleStream.ts`, `pwa/src/app/(app)/planner/_components/{PlannerDayCard.tsx,PlannerDayMealBody.tsx,usePlannerCalendarAndQuery.ts}`, `pwa/src/components/planner/PlanningPivotSheet.tsx`, `pwa/src/components/recipes/{PlanningDayChooser.tsx,addOrReplace.ts}`, `pwa/src/components/home/{TonightMenuCard.tsx,HomeCommandCenter.tsx,TonightPivotCard.tsx}`, `pwa/src/components/hosting/{HostingFamilyVoteSheet,HostingChooseWinnerDialog,HostingCancelConfirmDialog}.tsx`
- Guest PWA: `pwa/src/components/hosting/{HostingMenuRevealCard,HostingExpiredCard}.tsx`

**Dependencies:** Slice 2 green.
**Acceptance boundary:** API tests for weekly isolation (`RecipeVote`, `VotingRoundState`, `WeeklyHouseholdInterest` unchanged), choose with `expectedStatus`, `PUT /api/hosting/{id}/dish`, Chosen locking (`409`), Menu Reveal reflecting current headline, cancel keep/clear portions rules + `expiredReason: cancelled`, healing, delete messages, derived expiry; mocks; unit & Playwright tests + `assertCookbookVisualA11y` AA/AAA and `visual-contract.test.ts`; `task check:contracts`.

- [ ] 3.1 Wave A — Extend contract: `GET /{id}/votes?participantId=`, `POST /{id}/votes`, `shortlist[]` card metadata + `tally[]` + `myVotes` on `GET /{id}`, `POST /{id}/choose` (`expectedStatus`), `PUT /{id}/dish` (`Change dish` / `Cook something else`), `POST /{id}/cancel` (`expectedStatus`, `dishDisposition: keep | clear`), guest `menuReveal` and `expired` states with `expiredReason`, `HostingPlanDto` `status` and `dishes`. Bundle, regenerate, update mocks.
- [ ] 3.2 Add failing API tests for the acceptance boundary above, plus:
  - `choose` racing `cancel`: second returns `409` with current status and changes nothing
  - guest votes after Chosen return `409`, after expiry or cancellation `410`; cancelled occasions retain `hosting_guest_tokens` rows so `GET` returns `expiredReason: cancelled` (not `notActive`)
  - guest `PUT /dietary-restrictions` succeeds in `Chosen` and returns `410` after expiry or cancellation
  - household member voting via scoped link and in-app `POST /{id}/votes` writes to the same participant votes and `At the table` status
  - Chosen hosting dish seams: adding/removing non-headline sides via `/dishes/{recipeId}` succeeds and stays off guest `menuReveal`; adding a `main` side does NOT auto-promote over a non-`main` Chosen headline; `BuildScheduleDayDto` preserves `kind: "hosting"` on dish/validate writes; `DELETE` on headline or `PUT` with `headline: true` returns `409`; `PUT /api/hosting/{id}/dish` (`SupperDishes.SetHeadlineAsync`) promotes/deduplicates an existing side without PK conflict and preserves other sides
  - deleting a shortlisted recipe removes it from voting, tally and votes (0 live dishes never vacuously marks participants `Voted`); `SoftDeleteRecipe` locks against `Choose`; deleting an included member removes them, resyncs portions, bumps `revision`, and emits `hosting_updated` + `week_updated` even when usual portions are `explicit`
  - deleting the Chosen headline dish is refused with `change the dish first`, and deleting an added side is refused with `remove it in Planner first`
  - cancel `keep`: detaches `hosting_occasions` (`status = 'cancelled'`, `schedule_entry_id = NULL`, keeps `supper_date`), converts all `supper_dishes` into an ordinary `meal`, and returns portions to the household default; cancel `clear` removes all dishes (recalculating `LastCookedDate`) and clears the override
  - monotonic `revision` and zero `VotingBoundary` locks on `hosting_updated` and hosting `week_updated` broadcasts

  Observe red.

- [ ] 3.3 Implement household voting (`GET`/`POST /{id}/votes`), anonymous tally, `Dietary restrictions`, `choose`, `PUT /{id}/dish` + `SupperDishes.SetHeadlineAsync`, Chosen dish guards & `BuildScheduleDayDto` hosting projection, cancel keep/clear (retaining token rows for `cancelled` reason), `SoftDeleteRecipe` locking & healing, `FamilyService` explicit-portions resync/SSE, headline-vs-side delete messages, `RecipePurgeService` guard, and derived expiry. Run `task test:api` and `task test:database` until green.
- [ ] 3.4 Add failing tests, then implement:
  - **Unit:**
    - Overview waiting state, anonymous tally (counts, no names, ties in shortlist order), `Dietary restrictions` with `No dietary restrictions shared yet`, and `Vote to help pick the menu` with `Who's voting?` picker
    - family vote uses `HostingVoteCard` with `<k> of <n>` (no `Voting as <Name>`, no cook time / `Ready in`), supports review with ingredients, and returns to Overview
    - choose confirmation shows not-voted count; `Not yet` changes nothing; status collision refreshes with explanation
    - `Menu's in!` card with `Done` and quiet Recipes side/dessert hint
    - Chosen Overview: read-only tally, `Edit` opens Setup in Chosen mode, inline `Add a late guest` (name + optional dietary restrictions)
    - Planner day card Open (`Users` icon tile + pill), Chosen (ordinary layout, drag handle, headline dish + `Users` icon + title as plain text with NO pill and NO guest count; multi-dish `with …` expand line + inline `PlannerDayMealBody` with Slot 1 protected and `+ Add a dish` footer) and past `no menu set`
    - `PlanningDayChooser`: Open hosting day shows `Voting open` and opens Planner; Chosen hosting day offers only `Add to <Day>'s supper`
    - hosting-day pivot options (`Add a dish`, `Manage guests & votes`, `Change dish`, `Cancel hosting`); `Change dish` calls `PUT /api/hosting/{id}/dish` and keeps Chosen + sides on same date
    - Home `Hosting · <Title>` on Chosen Tonight card, and `TonightPivotCard` (`<Title>`, `Voting open · <voted>/<voters> voted`, `Pick tonight's menu`) on Open Tonight replacing `Take Out` choices, deep-linking to Planner Overview
    - photo-led Menu Reveal with `Menu's in!` label on photo, headline dish only (no sides), ingredient lines, and editable dietary restrictions row (including late guest); mid-voting `409` switches to Menu Reveal
    - all three expired messages (`supperPassed`, `cancelled`, `notActive`) with no redirect
    - cancel dialogs for Open (`Cancel hosting`) and Chosen (`Cancel hosting, keep dish` / `Cancel & clear day` + top-right `✕` Close), with inline retry
    - EN/FR copy (`Sat, Dec 19` / `sam. 19 déc.`) and `320px` reflow
  - **Playwright (Wave C):** Slice 3 journeys + `assertCookbookVisualA11y` (AA/AAA) + `visual-contract.test.ts`.

  Run `task typecheck`, `task test:unit`, `task gen:client:check`, `task check:contracts` and targeted Playwright until green.

## 4. Anchored Hosting Days and Find a New Date

**Outcome and scenarios:** Hosting days stay put during quick moves; Tomorrow chains skip anchored dates (even if Cooked); meals can't be dropped onto hosting days; `Find a new date` (Overview, hosting-day pivot, Home, or dragging an Open/Chosen hosting day) moves the occasion anywhere non-past, resolving a displaced supper atomically; guests see `Date changed` only when their link was already shared or opened; headcount portions move with the occasion. Covers:

- `hosting-occasion-voting`: `Find a new date for an occasion`, `Lay out the date picker for small screens`, `Tell guests when the date changed`
- `meal-rescheduling`: `Keep hosting days on their date during quick moves`, `Move a hosting day by dragging it`, and modified `Preserve the Tomorrow supper chain across weeks` and `Preserve movable Tomorrow entry content`
- `meal-planning`: `Offer hosting-safe actions on a hosting day's pivot` (`Find a new date`)
- `tonight-meal-decisions`: `Limit Tonight recovery choices on a hosting day`
- `supper-servings`: modified `Keep serving intent attached to dates through meal changes`

**Panels:** host §1B, §1C, §1E, §4B; guest §1A, §4A (date-changed note).
**Owners and boundaries:**

- Wave A (shared): `specs/openapi/{paths/schedule.yaml,paths/hosting.yaml}`, `pwa/src/lib/api/generated/`
- Mocks: `pwa/e2e/mock-api.ts`
- API & DB: `ScheduleService.Tomorrow.cs` (anchored-date skip before `CheckMovable`, returning `actualLandingDate`), `ScheduleService.Defer.cs` (skips hosting dates), `ScheduleService.cs` (swap throws `409`-mapped conflict on hosting source/target), `HostingService.cs` (`POST /{id}/date` with displaced supper in one transaction), `SupperServingsService.cs` (portions move, vacated override cleared)
- Host PWA: `pwa/src/store/weekStore.ts` (`commitMove`), `pwa/src/lib/planner/slotAssignment.ts` (`rereadTomorrow`), `pwa/src/components/planner/{usePlannerDrag.ts,PlanningPivotSheet.tsx}`, `pwa/src/components/home/{SkipRecoveryDialog.tsx,TonightPivotCard.tsx}`, `pwa/src/components/home/command-center/{useTonightRecoveryFlow.ts,HomeCommandOverlays.tsx}`, `pwa/src/components/hosting/HostingFindDateSheet.tsx` (month grid ≥ 375 CSS px; `PlanningDayChooser` week list below)
- Guest PWA: `Date changed` badge on `HostingWelcomeCard.tsx`, `HostingVoteCard.tsx`, `HostingMenuRevealCard.tsx`

**Dependencies:** Slice 3 green.
**Acceptance boundary:** API tests for each intent and date change, unit and Playwright tests (including `320px` & AA/AAA on `HostingFindDateSheet`), `task check:contracts`.

- [ ] 4.1 Wave A — Update move descriptions and add `POST /{id}/date` (`displaced` payload, `{ overview, displacedDestinationDate? }`, `409` `TARGET_DATE_OCCUPIED` / `TARGET_DATE_HAS_OCCASION`) to contract, bundle, regenerate and update mocks.
- [ ] 4.2 Add failing API tests:
  - Tomorrow: recipe jumps over non-cooking day, Mystery day, and hosting day (including a Cooked Chosen hosting day); Friday meal jumping over an anchored weekend onto next Monday creates/enlists next Monday's `WeeklyPlan`, recomputes next week's groceries and broadcasts `week_updated` for both weeks; chain with hosting day in the middle; response returns `actualLandingDate`; `AwaitingConsensus` and movable Cooked rejections unchanged
  - Defer never moves a hosting entry and skips hosting dates
  - swap and drop return `409` on a hosting source/target; dragging an Open or Chosen hosting day to an empty date moves occasion, any dishes, portions and expiry
  - `POST /{id}/date`: to a free date; onto a recipe (including multi-dish) with each displaced disposition (`tomorrow`, `next_week`, `drop`) atomically; `409` `TARGET_DATE_OCCUPIED` when `displaced` omitted/stale; `409` `TARGET_DATE_HAS_OCCASION` onto another occasion; past dates refused (`400`)
  - `issuedForDate` stamped once; moves before sharing never flag `Date changed`
  - headcount portions move with occasion and vacated override is cleared; monotonic `revision` advances

  Observe red.

- [ ] 4.3 Implement anchored-date skip in `ScheduleService.Tomorrow.cs` (computing `affected` Mondays from actual landing dates), hosting `409` refusals in swap and defer, and atomic `POST /{id}/date` with displaced supper. Run `task test:api` and `task test:database` until green.
- [ ] 4.4 Add failing tests, then implement:
  - **Unit:**
    - `HostingFindDateSheet`: month grid at `>= 375` CSS px with meal / no-cook / hosting markers, week list below `375` px with `48 × 48` week controls, another occasion's date disabled, displaced-supper choices before confirming, cancel changes nothing
    - drag: hosting days are not drop targets; dragging an Open or Chosen hosting day opens the same flow
    - Tomorrow confirmation names the landing date when it isn't tomorrow, and `rereadTomorrow` in `slotAssignment.ts` re-reads `weekOffset + 1` on unknown outcome
    - guest `Date changed` next to new date on welcome card, voting card's occasion line and Menu Reveal
    - Home on a Chosen hosting day offers only `Cook something else` (`PUT /api/hosting/{id}/dish`) and `Find a new date`; `Cook something else` keeps the occasion and sides on Today
  - **Playwright (Wave C):** Slice 4 journeys + `320px` reflow & `assertCookbookVisualA11y` (AA/AAA).

  Run `task typecheck`, `task test:unit`, `task check:contracts` and targeted Playwright until green.

## 5. User Guide

**Outcome and scenarios:** `Document hosting and remote guest link HTTPS requirements in the user guide`.
**Owners and boundaries:** `docs/user-guide.md` (documentation only; a red/green behavior cycle does not apply).
**Dependencies:** Slices 1–4 labels final.
**Acceptance boundary:** consistency review against implemented labels and routes; documentation checks pass in `task verify`.

- [ ] 5.1 Add a `We're hosting` section covering:
  - creating an occasion and building the shortlist
  - bringing back past guests
  - dietary restrictions: who sees them, and that hosts read them and check recipes themselves
  - sharing links (needs 2 dishes; works for guests and family)
  - Pass the phone and plus-ones
  - picking the winner (`Menu's in!`) and the anonymous tally
  - finding a new date, and how quick moves of other meals jump over hosting and non-cooking days
  - cancelling (`Cancel hosting, keep dish` vs `Cancel & clear day`)
  - why remote guest links need an HTTPS-reachable public or tunnel URL

## 6. Final Integration and Verification

- [ ] 6.1 Reconcile every scenario under `openspec/changes/hosting-occasion-voting/specs/` with test evidence and sync any remaining visual-design SVG drift before final visual sign-off.
- [ ] 6.2 Run `task spec:check -- hosting-occasion-voting --type change`.
- [ ] 6.3 Confirm `git diff` stays within the authorized scope.
- [ ] 6.4 Run `task agent:map`, `task check:contracts`, `task gen:client:check`, `task typecheck`, `task test:api`, `task test:database`, `task test:unit`, `task test:smoke -- --isolated`, targeted Playwright, and `task verify` on the reviewed changed-path set.

## Workflow follow-up

- Commit and archive `hosting-occasion-voting` (`openspec archive hosting-occasion-voting`, then run `task spec:check`).
