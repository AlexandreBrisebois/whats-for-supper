# Design

## Context and Existing Ownership

This change adds hosting occasions without changing weekly discovery voting. Decisions recorded in `review-working.md` (W-01 to W-28, decided 2026-12-03) are folded in below.

- **Prerequisites**, applied and archived in this order:
  1. `unify-supper-plan-model` replaces the inferred supper-night shape (nullable recipe, status 0–4, `nonCooking`) with one explicit plan `kind` (`empty | meal | notCooking | mystery`, where `meal` holds ordered `dishes`) on the server, in `ScheduleDayDto` and in the PWA.
  2. `supper-dishes` stores every dish in `supper_dishes` through one `SupperDishes` writer, and retires `calendar_events.recipe_id`.

  This change adds the `hosting` kind. Slice 1 depends on both.
- **Planner date pivot**: `pwa/src/components/planner/PlanningPivotSheet.tsx` renders `Suggestions`, `Search library`, `Other plans` and `Remove recipe`. Future weeks are reachable through `pwa/src/app/(app)/planner/_components/usePlannerCalendarAndQuery.ts`, and `api/src/RecipeApi/Controllers/ScheduleController.cs` resolves any valid week through `DeploymentCalendar`.
- **Movement**: `POST /api/schedule/move` (`specs/openapi/paths/schedule.yaml`) owns `swap` (same-week drag), `tomorrow` (chain shift across weeks, `ScheduleService.Tomorrow.cs`) and `defer` (first date with no entry from next week, `ScheduleService.Defer.cs`). Planner drag lives in `pwa/src/components/planner/usePlannerDrag.ts`; Plan later is `deferToFollowingWeek` in `usePlannerSlotActions.ts`. Home recovery lives in `SkipRecoveryDialog.tsx` and `TonightPivotCard.tsx`.
- **Non-cooking plans**: `pwa/src/components/planner/NonCookingDaySheet.tsx` stays recipe-free. `We're hosting` is a peer in `PlanningPivotSheet.tsx`, not inside `NonCookingDaySheet.tsx`.
- **Auth and route gating**: `pwa/src/proxy.ts` enforces `h_access` and `x-family-member-id` except for `PUBLIC_PATHS`. `api/src/RecipeApi/Infrastructure/HearthAuthenticationHandler.cs` authenticates `X-Hearth-Secret`, Bearer HMAC (`<payload>.<sig>`) or `h_access`. The root layout mounts `IdentityValidator.tsx` and `LocaleProvider.tsx` for every route.
- **Locale**: `pwa/src/locales/index.ts` reads the `locale` key from `localStorage` and falls back to `DEFAULT_LOCALE`. Strings live in `pwa/src/locales/{en,fr}/common.json`.
- **Dated portions**: `SupperServingsController.cs` and `SupperServingsService.cs` own per-date portions and grocery invalidation. `pwa/src/components/planner/useSupperServingsEditor.tsx` owns the Planner Portions editor.
- **Weekly voting isolation**: `RecipeVote`, `VotingRoundState` and `WeeklyHouseholdInterest` are never read or written by hosting. The `AwaitingConsensus` status is not reused: Tomorrow rejects it and its transition to `Locked` purges weekly votes (`ScheduleService.cs:814`).
- **Write serialization precedent**: `GroceryCheckCoordinator.cs` serializes grocery-map writes with an in-process gate plus `pg_advisory_xact_lock` and makes replays safe with a `mutationId`.
- **Recipe deletion**: `recipe-recycle-bin` already refuses to soft-delete a recipe planned for today or later (409 `RECIPE_ASSIGNED_TO_PLANNER` with dates). `GET /api/recipes/{id}/hero` is `[AllowAnonymous]` (`RecipeController.cs:433`).
- **Shell bootstrap and unified schedule state**: `pwa/src/app/(app)/layout.tsx` mounts `<AppShellBootstrap>` and `useScheduleStream()`; `pwa/src/store/weekStore.ts` owns the displayed Planner week and `pinnedCurrentWeek` (Home Tonight via `selectTodayState()`), guarded by monotonic `revision` and `pendingMutations`. `/hosting/[token]` sits outside `(app)`, so neither mounts on guest routes.
- **Database schema**: declarative `psqldef` `api/database/schema.sql` (DDL-only) plus `api/database/compatibility.sql` (additive upgrade DDL), with `RecoverySnapshotService` (`Tables` / `DemoClearTables`) handling backup/restore and demo reset.
- **Tagline**: `Menu's in!` / `Le menu est prêt !` (`discovery.menuIsIn`) and `Menu's in` / `Menu prêt` (`navigation.menuReady`) are reused for a Chosen occasion. Profile keeps `Table's Set!` / `À table !`.

## Design References

Panel IDs used across specs and tasks:

- `host §` = `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg`
- `guest §` = `docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg`
- Journeys = `docs/design/visual-language/designs/hosting-occasion-voting-journeys.svg`

```text
HOST SUITE (host §)                         GUEST SUITE (guest §)
1A Pivot: "We're hosting" peer              1A Frame + EN|FR + Welcome card
1B Planner card: Open / Menu's in / past    1B Loading / Error / Empty
1C Hosting-day pivot (Find a new date)      1C Ballot card
1D Portions: synced / Set by hand           2A Wrap-up (+ "N new dishes", dietary restrictions line)
1E Home Tonight: chosen / unchosen          2B Review & edit
2A Setup (no links, dietary restrictions)   3A Chooser (vote-only) + plus-one
2B Recipes: Choosing for <Title> (Add to)   3B Curtain (+ dietary restrictions if none)
2C Bring back guests (+ Forget)             3C Handoff dock
3A Overview Open (anonymous tally,          4A Menu Reveal "Menu's in!" (photo, headline only,
   At the table, Dietary restrictions,         dietary restrictions, date changed)
   + Add a dish, direct if < 2)             4B Expired x3
3B Family vote (+ who's voting picker)      4C FR 320px / AAA + inventory
3C Pick winner confirm -> Menu's in!
3D Overview Chosen (Edit, Add a late guest + dietary restrictions)
4A Invite dialog x4
4B Find a new date (grid >= 375 / list)
4C Cancel (Open / Chosen keep-or-clear)
```

The SVGs are the visual contract for layout, copy and states and reflect the settled decisions (including anonymous tally, `Dietary restrictions`, `Forget <Name>`, `Find a new date`, Home's two-choice recovery, `48 × 48` CSS px targets, `W-13` fixes, `+ Add a dish` opening the Recipes page one dish per trip, like planning a day (direct on a `< 2` dish Overview), dish removal on Setup's dish rows, the ballot's position line above the card and occasion line below it, the photo-led headline-only Menu Reveal, inline `Add a late guest` with optional dietary restrictions, and editable dietary restrictions on Menu Reveal). Where an SVG and a spec disagree, the spec wins and the SVG is corrected.

## Decisions and Tradeoffs

1. **An occasion is a hosting supper entry plus one document.** An Open occasion holds its date as a recipe-free schedule entry of the `hosting` kind; choosing the winner sets it as that same entry's headline dish through the `SupperDishes` writer. `hosting_occasions` (`id`, `schedule_entry_id`, `status`, `version`, `document jsonb`) links to the entry and takes its date from it, so occupancy, the one-entry-per-date rule, swaps and next-week searches hold without hosting-specific checks. The document carries the title, shortlist, participants, votes, dietary restrictions and portions mode (field tables below). It has no foreign keys to recipes or family members; one read projection drops deleted shortlist recipes and deleted members and recomputes headcount. `hosting_guest_tokens` (`token_sha256` PK, `occasion_id`, `participant_id`) gives constant-time link lookup and revocation. Tradeoff: guest-name uniqueness and one-vote-per-dish are enforced in code and tests rather than by constraints; the document needs a `schemaVersion`.

2. **Derived per-guest tokens.** Token = `t_` + base64url(HMAC-SHA256(HKDF-SHA256(`HEARTH_SECRET`, `"hosting-guest-token-v1"`), `participantId ‖ tokenVersion`)). It contains no `.`, so `HearthAuthenticationHandler` can never read it as household auth. `Invite link` recomputes the same link every time; revocation deactivates the participant (and deletes its token row); rotation bumps `tokenVersion`. Rotating `HEARTH_SECRET` changes every guest link. Request logging masks the token segment of `/hosting/*` and `/api/hosting/guest/*` paths, and guest pages send `Referrer-Policy: no-referrer`.

3. **Scrubbed guest projection.** The guest ballot returns only dish `recipeId`, `title`, `description`, `totalTimeDisplay`, the existing public hero URL, and the recipe's own ingredient display lines (unscaled; the Menu Reveal uses the same lines). Never `rating`, notes, instructions, other votes or counts, or other participants' dietary restrictions.

4. **Lifecycle: Open → Chosen → (Cancelled); no reopen.** Stored `status` is `Open | Chosen | Cancelled`. "Expired" and "no menu set" are derived from `DeploymentCalendar.Today > supperDate` on every read. Chosen locks the shortlist and votes; guests, links, dietary restrictions, headcount and portions stay live (including guest `PUT /dietary-restrictions` until the supper date passes). A wrong pick is fixed with `Change dish` (or Home's `Cook something else`), which calls `SupperDishes.SetHeadlineAsync` to replace the headline dish on the same entry (deduplicating/promoting if the chosen recipe is already a side on that occurrence) and keeps the other dishes. The Menu Reveal reads the hosting entry's headline dish, so it always matches Planner; sides stay on the Planner and the grocery list. Dish operations (`supper-dishes`: `PUT` and `DELETE` `/api/schedule/day/{date}/dishes/{recipeId}`) are accepted for non-headline dishes on a Chosen hosting entry, while `PUT` with `headline: true` and `DELETE` targeting the headline return `409`. An Open hosting entry has no dishes and refuses all dish operations with `409`.

5. **Menu's in as the Chosen signature.** The family's phrase appears on the host's `Menu's in!` card, the guest Menu Reveal headline and the Planner badge. The confirm button reads `Set the menu` / `Valider le menu`. The hosting card always shows the assigned dish and date, so the outcome stays explicit.

6. **Sharing gated on a real choice.** Invite actions are enabled only with ≥ 2 dishes. When `< 2` dishes exist, Overview shows `+ Add a dish` directly beside `Add at least 2 dishes to share invites`, opening the Recipes page for one dish (decision 18). Links already shared stay valid if the count drops; guests then see the empty state when there are 0 dishes.

7. **Setup holds no links; Overview owns sharing.** `Save occasion` opens the Overview, whose `At the table` list owns every `Invite link` in Open and Chosen. Setup's `+ Add a dish` saves the occasion first (same title rules), then opens the Recipes page; `Add to <Title>` or `Cancel` returns to Setup, whose dish rows own removal. In Chosen, `Edit` reopens Setup with the shortlist read-only, and `Add a late guest` accepts the guest name and optional dietary restrictions inline. Status `Opened` needs `firstOpenedAt`, set by the first successful guest read.

8. **Pass the phone hands out a vote-only grant.** `POST /handoff` and `POST /plus-ones` return a 30-minute grant bound to `(occasionId, targetParticipantId, ownerParticipantId)`, held in React state only. It can cast the target's votes and, when the target has no dietary restrictions, set them; it cannot read the ballot review, hand off, add plus-ones or read dietary restrictions. Reload always shows the owner. Revoking the target mid-turn returns the page to the owner's wrap-up.

9. **Plus-ones are full guests, without caps.** A plus-one is a guest participant with `addedBy` and its own token, visible only to the household (Invite dialog). Abuse guard: at most 12 plus-ones per minute per `(occasionId, rootOwnerParticipantId)`, where the root owner is the link the device opened (sliding window, in-process, expired entries evicted; `429` with `Retry-After`).

10. **Past-supper guest recall, with Forget.** `GET /api/hosting/past-guests?q=` returns up to 50 other occasions, newest first, with their guest names and remembered dietary restrictions, omitting unvoted plus-ones of cancelled occasions. `DELETE /api/hosting/past-guests?name=` forgets a name across past documents (it stops being offered and its dietary restrictions are cleared). Setup merges selected sets case-insensitively and creates new participants with new tokens. No address book.

11. **Hosting days are anchored.** Quick moves never move a hosting day: the Tomorrow chain skips anchored dates (recipe-free entries, including Mystery, and hosting entries) and lands each recipe on the next non-anchored date, computing `affected` Mondays from each entry's actual landing date (and re-reading `weekOffset + 1` in `rereadTomorrow` on unknown network outcome so weekend jumps into Monday refresh next week's plan/groceries); `defer`'s first-date search already skips any entry. An occasion moves only through `POST /{id}/date` (`Find a new date`, from the Overview, the hosting-day pivot or Home) or by dragging a Chosen hosting day: any non-past date except another occasion's; when the target holds a recipe or non-cooking plan, the client first runs the existing displaced-supper choices and the server applies both moves in one transaction. Meals cannot be dropped onto a hosting day. Each participant stores `issuedForDate`, set once on the first link fetch or first guest open; the guest UI shows `Date changed · now <date>` when it differs from the current date.

12. **Hosting-safe removal and multi-dish continuity.** A hosting day never loses its dish or becomes recipe-free implicitly. `assign`, `remove` and non-cooking writes on a hosting entry return `409` outside `HostingService`. The hosting-day pivot offers `Manage occasion`, `Change dish` (Chosen), `Find a new date` and `Cancel occasion`. In Planner, a Chosen hosting card with >1 dish renders the `with …` expand line and flat inline dish list (`Remove` only on non-headline rows; `Show first` hidden). Home on a Chosen hosting day offers `Cook something else` (same date) and `Find a new date` in one step; an Open hosting day tonight replaces `TonightPivotCard` with its banner. Cancel of a Chosen occasion asks `Keep <Recipe> [+ <n> dishes] as supper` (deleting/cancelling the occasion link so all `supper_dishes` remain as an ordinary `meal`; synced portions return to the household default; hand-set portions stay as an ordinary override) or `Clear the day too [(<n> dishes)]` (existing remove path, clearing all dishes, recalculating `LastCookedDate` for any prepared dish, and clearing the portions override). Recipe soft-delete conflicts name `change the dish first` for the Chosen headline and `remove it in Planner first` for a non-headline side.

13. **Portions auto-sync with an explicit way back.** The document stores `portionsFollowHeadcount` (default `true`). While true, every guest, toggle or member-deletion change sets the date's `SupperServing` to `max(1, includedHousehold + activeGuests)` through `SupperServingsService`. A manual Portions edit sets it `false`; `Follow guest count` resyncs, reconciling `state.version` in `useSupperServingsEditor` without discarding unsaved edits on other dates. When the occasion moves, its portions state moves too and the vacated date's override is cleared.

14. **Guest frame and language.** The guest route has its own layout with the wordmark and an `EN | FR` switch. Initial locale: saved `localStorage` locale, else `fr` when `navigator.language` starts with `fr`, else `en`. `IdentityValidator.tsx` and `LocaleProvider.tsx` skip paths starting with `/hosting`. A one-time welcome card is shown until the participant has at least one vote.

15. **Decoupled hosting UI that copies the Discovery Pass the phone turn.** Guests and voting household members get the same voting experience as a kid's Pass the phone turn in Discovery (`pass-the-phone-handoff-suite.svg` §2B and §3). `HostingBallotCard` copies `DiscoveryCard`'s swipe stack: drag thresholds, haptics, the Like/Pass drag badges, the round ✕/♥ buttons below the stack, and no other controls, so Ingredients live in review and the Menu Reveal rather than on the ballot. `HostingPassThePhone` copies the curtain (`Let's go, <Name>!`), the dock, `Nice picks, <Name>!`, the `Return to <Owner>?` confirmation and the `Welcome back` toast, reusing the shipped `discovery.passThePhone.*` copy where the wording matches. Hosting components under `pwa/src/components/hosting/` copy this behavior but do not import or modify `DiscoveryCard.tsx`, `PassThePhone.tsx`, `InviteLinkDialog.tsx`, `QuickFindModal.tsx` or `NonCookingDaySheet.tsx`. They share only tokens, `button.tsx`, `PivotSheetShell.tsx` and, below 375 CSS px, `PlanningDayChooser.tsx`.

    | Component                                                    | Panels                    |
    | ------------------------------------------------------------ | ------------------------- |
    | `HostingSetupSheet.tsx`                                      | host §2A                  |
    | `HostingPastGuestsSheet.tsx` (with Forget)                   | host §2C                  |
    | `HostingOverviewSheet.tsx` (tally, At the table, Dietary restrictions) | host §3A, §3D            |
    | `HostingFamilyVoteSheet.tsx` (with who's-voting picker)      | host §3B                  |
    | `HostingChooseWinnerDialog.tsx` (confirm + Menu's in card)   | host §3C                  |
    | `HostingGuestInviteDialog.tsx`                               | host §4A                  |
    | `HostingFindDateSheet.tsx` (grid ≥ 375 px, list below)       | host §4B                  |
    | `HostingCancelConfirmDialog.tsx`                             | host §4C                  |
    | `HostingDietaryRestrictionsField.tsx` (optional free text)   | guest §1A, §3A; host §2A, §3D |
    | `HostingGuestShell.tsx` (frame, EN\|FR, loading/error/empty) | guest §1A, §1B            |
    | `HostingWelcomeCard.tsx`                                     | guest §1A                 |
    | `HostingBallotCard.tsx` (also used by FamilyVoteSheet)       | guest §1C                 |
    | `HostingBallotReview.tsx` (wrap-up, review, new dishes)      | guest §2A, §2B            |
    | `HostingPassThePhone.tsx` (chooser, plus-one, curtain, dock) | guest §3A–§3C             |
    | `HostingMenuRevealCard.tsx`                                  | guest §4A                 |
    | `HostingExpiredCard.tsx`                                     | guest §4B                 |

    Edits to existing files are limited to these seams:
    - `PlanningPivotSheet.tsx`: `onHosting` peer row, plus the hosting-day option set.
    - `PlannerDayCard.tsx` and `PlannerOverlays.tsx`: hosting card states, and mounting the hosting sheets.
    - `useSupperServingsEditor.tsx`: the synced and set-by-hand cue, and `Follow guest count`.
    - `TonightMenuCard.tsx` and `HomeCommandCenter.tsx`: the occasion pill and the Open-tonight banner.
    - `SkipRecoveryDialog.tsx` and `TonightPivotCard.tsx`: the hosting-day choice set.
    - `usePlannerDrag.ts`: hosting days are not drop targets; dragging a Chosen hosting day runs `Find a new date`.
    - `weekStore.ts`: the `hosting` supper-plan kind through `UILocalScheduleDay`, `pinnedCurrentWeek` and `selectTodayState`.
    - `useScheduleStream.ts`: handle `hosting_updated`.
    - `proxy.ts`, `IdentityValidator.tsx`, `LocaleProvider.tsx`: the `/hosting` exemptions.
    - Recipes page (`RecipesExperience.tsx`, `useRecipesUrlPlanningContext.ts`, `RecipesToolbarAndSearch.tsx`, `RecipePlanningActionsDock.tsx`): choosing a dish for an occasion (decision 18).
    - API: `ScheduleService` (hosting-entry guards; Tomorrow anchored-date skip), `FamilyService` (member deletion calls the portions resync), `RecipeController` delete conflict message, Serilog request logging (token masking), `RecoverySnapshotService` (2 tables).

16. **Dietary restrictions are one free-text note per participant.** Stored in the document on each participant (≤ 200 Unicode scalar values) with `dietaryRestrictionsUpdatedAt`. Setup prefills a household member from their most recent other occasion (by `familyMemberId`) and a brought-back guest from the recalled participant, labelled `From <Title>`. The household sees each person's note by name in `Dietary restrictions`; a guest sees only their own (editable on welcome, wrap-up and Menu Reveal until the supper date passes); no other guest response carries them. The app does not interpret or match the text against dishes, so it never implies a dish is safe; hosts read the notes and check recipes themselves. No household health profile.

17. **One writer per occasion; guests never see conflicts.** `HostingWriteCoordinator` follows `GroceryCheckCoordinator`: an in-process gate plus `pg_advisory_xact_lock` keyed on the occasion, applying writes one at a time in order. Writes are single intents (vote, set dietary restrictions, add plus-one, add or remove guest, toggle member, rename, add or remove dish), never whole-list replaces, each carrying a client `mutationId` for idempotent replay. Only `choose` and `cancel` carry `expectedStatus`; a mismatch returns `409` and the host's sheet refreshes with an explanation.

18. **Dishes come from the Recipes page, one per trip, like planning a day.** `+ Add a dish` (Setup, after saving; Overview while Open) navigates to `/recipes?hostingOccasion=<id>`, a URL context that cannot be combined with `addToDay`/`weekOffset`. It mirrors `addToDay`: the blush banner reads `Choosing for <Title> · <Day, Mon D>` with `Cancel`, and `RecipePlanningActionsDock` shows `Add to <Title>` where `Plan for <day>` sits (no change-day button), or `Not ready yet`. `Add to <Title>` writes the existing single intent `POST /{id}/candidates` with a `mutationId`, idempotent for a recipe already on the shortlist, then returns to the sheet it came from, where the dish joins the end of the list; `Cancel` returns with nothing changed. Recipes adds no tags, filters or counts, and a recipe that is only on the shortlist is not treated as planned; once the menu is set, the winner shows the usual `Planned for <day>`. Removal (`DELETE /{id}/candidates/{recipeId}`, with the vote-count confirmation) lives on Setup's dish rows. A `409` (Chosen or Cancelled) replaces `Add to <Title>` with a locked message and `Back to the occasion`, which opens the Overview, or the Planner if the occasion was cancelled. Day planning and the `recipe-search` / `meal-assignment` rules for `addToDay` are unchanged. Tradeoff: one round trip per dish, accepted so that choosing a dish is the same full experience as planning a day; hosting also reaches into Recipes page files, which the original decoupling avoided.

## Data Shapes

All `/api/hosting/*` and `/api/hosting/guest/*` JSON responses use the standard `SuccessWrappingFilter` `{ data: T }` envelope.

**`hosting_occasions.document` (`schemaVersion: 1`)**

| Field | Type | Notes |
| --- | --- | --- |
| `title` | string | 1–80 Unicode scalars, trimmed |
| `shortlist` | `[{ recipeId, addedAt }]` | order added; deleted recipes dropped on read |
| `portionsFollowHeadcount` | boolean | default `true` |
| `participants` | `[Participant]` | see below |
| `votes` | `{ participantId: { recipeId: "like" \| "pass" } }` | one value per pair |

**`Participant`**

| Field | Type | Notes |
| --- | --- | --- |
| `id` | uuid | |
| `kind` | `household \| guest` | |
| `familyMemberId` | uuid? | household only; deleted members dropped on read |
| `name` | string | guest name rule |
| `included` | boolean | household toggle |
| `addedBy` | uuid? | plus-one's creating participant |
| `active` | boolean | `false` once removed (link not active) |
| `tokenVersion` | int | guests only |
| `firstOpenedAt` | timestamp? | first guest read |
| `issuedForDate` | date? | set once on first link fetch or guest open |
| `dietaryRestrictions` | string? | ≤ 200 Unicode scalars |
| `dietaryRestrictionsUpdatedAt` | timestamp? | |
| `forgotten` | boolean | set by `Forget <Name>`; excluded from recall, dietary restrictions cleared |

**Guest `GET /api/hosting/guest/{token}`**: `state` (`ballot | menuReveal | expired`), `expiredReason` (`supperPassed | cancelled | notActive`), `occasion` (`title`, `supperDate`, `dateChanged`), `me` (`name`, `dietaryRestrictions`, `hasVoted`), `dishes[]` (`recipeId`, `title`, `description`, `totalTimeDisplay`, `heroUrl`, `ingredientLines[]`, `myVote`), `otherGuests[]` (`participantId`, `name`, `voted`) for Pass the phone, `menu` (Menu Reveal dish fields).

**Household `GET /api/hosting/{id}`**: `status`, `version`, `title`, `supperDate`, `canShare`, `tally[]` (`recipeId`, `title`, `likes`, `passes`), `participants[]` (`id`, `kind`, `displayName`, `status`, `addedByName`, `included`, `dietaryRestrictions`, `dietaryRestrictionsFrom`), `headcount`, `portions`, `portionsFollowHeadcount`.

**Schedule**: the `hosting` supper-plan kind carries `occasionId`, `title`, `status`, `votedCount`, `voterCount`, `headcount`, `portionsFollowHeadcount`, and `dishes` (headline first, same `SupperDishDto` as `meal`) when Chosen.

**SSE**: `HostingUpdatedEvent` (`type: "hosting_updated"`, `occasionId`, `supperDate`, `weekStart`, `revision`).

## Contract Outline

New partial `specs/openapi/paths/hosting.yaml` + `specs/openapi/schemas/hosting.yaml` (registered in `specs/openapi/manifest.yaml`). Every write body carries `mutationId`.

- Household (`/api/hosting`, household auth):
  - `POST /` create
  - `GET /{id}` overview
  - `PATCH /{id}` title or household toggles (single intents)
  - `POST /{id}/participants` (`name`, optional `dietaryRestrictions`), `DELETE /{id}/participants/{pid}`
  - `PUT /{id}/participants/{pid}/dietary-restrictions`
  - `POST /{id}/candidates`, `DELETE /{id}/candidates/{recipeId}` (Open only, `409` when Chosen)
  - `POST /{id}/votes` (active or chosen member)
  - `POST /{id}/choose` (`recipeId`, `expectedStatus`)
  - `POST /{id}/date` (`date`, optional `displaced` disposition for the target's supper)
  - `POST /{id}/cancel` (`expectedStatus`, `dishDisposition: keep | clear` when Chosen)
  - `POST /{id}/portions/follow`
  - `GET /{id}/participants/{pid}/link` (recomputed, idempotent; stamps `issuedForDate` once)
  - `GET /past-guests`, `DELETE /past-guests?name=`
- Guest (`/api/hosting/guest/{token}`, token or grant):
  - `GET` → 200 with `state` (any token state; unknown token → `expired` / `notActive`)
  - `PUT /votes/{recipeId}` (token or grant): `409` Chosen, `410` expired or cancelled, `404` unknown
  - `PUT /dietary-restrictions` (owner token while Open or Chosen, or grant whose target has none: else `409`; `410` expired or cancelled)
  - `POST /handoff` (`participantId`) → grant; `409` for a Voted target
  - `POST /plus-ones` (`name`, optional `dietaryRestrictions`) → grant; `400` invalid, `409` duplicate, `429` throttled
  - Writes send the `X-Demo-Generation` returned by `GET`; `412` means reload the invitation. Document `412` and `503`.
- Schedule (`specs/openapi/schemas/schedule.yaml`): the `hosting` supper-plan kind (from the prerequisite change), surfaced in `GET /api/bootstrap` (`currentWeek`), `GET /api/schedule`, and SSE `connected` / `slot_updated`. `MoveScheduleDto` descriptions document the anchored-date skip and that hosting days are never moved by `swap`, `tomorrow` or `defer`.
- SSE (`specs/openapi/schemas/sse-stream-events.yaml`): `HostingUpdatedEvent`.

## First Observable Slice

Create an occasion with 2 dishes and one guest, copy the guest's link from the Overview, and cast one blind vote on `/hosting/[token]` without `h_access`. This touches the contract, generated client, the 2-table migration, `HostingService` / `HostingWriteCoordinator` / `HostingController`, the `hosting` supper entry, mocks, the pivot seam, Setup, Overview (At the table + Invite), the guest shell and the ballot card.

## State, Concurrency and Recovery

- All occasion writes go through `HostingWriteCoordinator` (decision 17). Votes are map entries, so double-taps and `mutationId` replays never double count.
- The guest page applies Like/Pass optimistically, queues writes in page memory and retries with the same `mutationId`; it shows `Saving your picks… we'll keep trying` only after a sustained failure. `409` renders the Menu Reveal, `410` / `404` render the expired card; none is shown as an error.
- Host mutations, plus-one creation, portions sync, choose, date change and cancel each run in one transaction with one lock order: schedule tables, then `hosting_occasions`. Schedule-visible changes call `ScheduleRevisionClock.BumpAsync(db, ct)` as the final SQL statement before `CommitAsync()`.
- Every hosting commit publishes `hosting_updated` post-commit; schedule or portions changes also publish `week_updated`, both via the lock-free `SseEventPublisher` path. Publish failure logs a warning and keeps the commit.
- Deletions heal on read: deleted shortlist recipes leave the ballot and tally; deleted members leave participants, and `FamilyService` calls the portions resync for their upcoming hosting days. The chosen dish is protected by the existing recycle-bin rule, whose message names the occasion.
- `RecoverySnapshotService` registers `hosting_occasions` and `hosting_guest_tokens` in FK order in `Tables` (restored on exact backup, pre-cleared on legacy restore), in `DemoClearTables`, and as `"clear"` in `CurrentDemoDispositions`.

## Compatibility, Rollout and Reversal

Requires `unify-supper-plan-model` and then `supper-dishes` first. All schedule and Home additions are a new supper-plan kind; dates without occasions behave as before, except that Tomorrow chains now skip recipe-free (non-cooking and Mystery) dates instead of shifting them. The migration is additive (2 tables); reversible by dropping them and their hosting entries before production use.

## Risks and Deferrable Questions

- **Leaked or forwarded link**: it can vote as that guest and add plus-ones. Mitigated by per-guest revocation, the 12/min throttle keyed to the root link, vote-only grants, live `+1 via` visibility and expiry after supper.
- **Shared family tablet**: guest links never set `h_access`; grants are memory-only and expire after 30 minutes.
- **Dietary-restrictions notes**: free text can contain health information. Visible only to the household and the author, removed with the guest, cleared by `Forget`, kept only with occasions in backups and cleared on Demo reset. The app never interprets them.
- **Changed Tomorrow behaviour**: households used to non-cooking days shifting with a Tomorrow chain will now see them stay put; the confirmation names the actual landing date.
- **Deferred**: push or email notification when everyone has voted; deleting past suppers from history; any matching of dietary restrictions against dishes.
