# Design

## Context and Existing Ownership

This change adds hosting occasions without changing weekly discovery voting or recipe-free non-cooking plans.

- **Planner date pivot**: `pwa/src/components/planner/PlanningPivotSheet.tsx` renders `Suggestions`, `Search library`, `Other plans` and `Remove recipe`. Future weeks are reachable through `pwa/src/app/(app)/planner/_components/usePlannerCalendarAndQuery.ts`, and `api/src/RecipeApi/Controllers/ScheduleController.cs` resolves any valid week through `DeploymentCalendar`.
- **Movement**: `POST /api/schedule/move` (`specs/openapi/paths/schedule.yaml`) owns three intents: `swap` (same-week drag), `tomorrow` (consecutive chain shift across weeks) and `defer` (first open slot from next week, with spillover and cooked disposition). Planner drag lives in `pwa/src/components/planner/usePlannerDrag.ts` (drag starts only on days with a recipe; `weekStore.commitMove`). Plan later is `deferToFollowingWeek` in `pwa/src/app/(app)/planner/_components/usePlannerSlotActions.ts`. Home recovery (`pwa/src/components/home/SkipRecoveryDialog.tsx`, `TonightPivotCard.tsx`) offers Move to Tomorrow, Save for Next Week, Just Drop Tonight and the Not cooking lane.
- **Non-cooking plans**: `pwa/src/components/planner/NonCookingDaySheet.tsx` stays recipe-free. `We're hosting` is a peer in `PlanningPivotSheet.tsx`, not inside `NonCookingDaySheet.tsx`.
- **Auth and route gating**: `pwa/src/proxy.ts` enforces `h_access` and `x-family-member-id` except for `PUBLIC_PATHS`. `api/src/RecipeApi/Infrastructure/HearthAuthenticationHandler.cs` authenticates `X-Hearth-Secret`, Bearer HMAC or `h_access`.
- **Locale**: `pwa/src/locales/index.ts` reads the `locale` key from `localStorage` and falls back to `DEFAULT_LOCALE`. Strings live in `pwa/src/locales/{en,fr}/common.json`.
- **Dated portions**: `SupperServingsController.cs` and `SupperServingsService.cs` own per-date portions and grocery invalidation. `pwa/src/components/planner/useSupperServingsEditor.tsx` owns the Planner Portions editor.
- **Weekly voting isolation**: `RecipeVote`, `VotingRoundState` and `WeeklyHouseholdInterest` in `api/src/RecipeApi/Data/RecipeDbContext.cs` are never read or written by hosting.
- **Shell bootstrap and unified schedule state**: `pwa/src/app/(app)/layout.tsx` mounts `<AppShellBootstrap>` (`GET /api/bootstrap`) and `useScheduleStream()` (single SSE connection keyed on `selectedFamilyMemberId`); `pwa/src/store/weekStore.ts` owns both the displayed Planner week and `pinnedCurrentWeek` (Home Tonight via `useTodayPlan()` / `selectTodayState()`), guarded by persisted monotonic `revision` and request-scoped `pendingMutations` (no `todayStore`, `StoreInitializer`, `echoSeq`, or `X-Move-Seq`). `/hosting/[token]` sits outside `(app)`, so `<AppShellBootstrap>` and `useScheduleStream()` never mount or call `/api/bootstrap` or `/api/stream` on guest routes.
- **Database schema**: declarative `psqldef` `api/database/schema.sql` (DDL-only; never DML) plus `api/database/compatibility.sql` (additive upgrade DDL), with `RecoverySnapshotService` (`Tables` / `DemoClearTables`) handling backup/restore and demo reset.
- **Tagline**: `Menu's in!` / `Le menu est prêt !` (`discovery.menuIsIn`) is the Discovery convergence moment, and `Menu's in` / `Menu prêt` (`navigation.menuReady`) is the nav medallion label. This change reuses the same phrase, with the existing strings, for a Chosen occasion. Profile keeps `Table's Set!` / `À table !`.

## Design References

Panel IDs used across specs and tasks:

- `host §` = `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg`
- `guest §` = `docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg`
- Journeys = `docs/design/visual-language/designs/hosting-occasion-voting-journeys.svg`

```text
HOST SUITE (host §)                         GUEST SUITE (guest §)
1A Pivot: "We're hosting" peer              1A Frame + EN|FR + Welcome card
1B Planner card: Open / Menu's in / past  1B Loading / Error / Empty
1C Hosting-day pivot (no Remove recipe)     1C Ballot card
1D Portions: synced / Set by hand           2A Wrap-up (+ "N new dishes")
1E Home Tonight: chosen / unchosen          2B Review & edit
2A Setup (no links)                         3A Chooser (vote-only) + plus-one
2B Shortlist picker (+ remove confirm)      3B Curtain
2C Bring back guests from a past supper     3C Handoff dock
3A Overview Open (tally + At the table)     4A Menu Reveal "Menu's in!" (+ date changed)
3B Family vote                              4B Expired x3
3C Pick winner confirm -> Menu's in!        4C FR 320px / AAA + inventory
3D Overview Chosen
4A Invite dialog x4
4B Change date
4C Cancel (Open / Chosen keep-or-clear)
```

The SVGs are the visual contract for layout, copy and states. Where an SVG and a spec disagree, the spec wins and the SVG is corrected.

## Decisions and Tradeoffs

1. **Dedicated relational model.** Add `HostingOccasion`, `HostingOccasionCandidate`, `HostingOccasionParticipant` and `HostingOccasionVote`, linked to a civil `SupperDate` (`DateOnly`). `CalendarEvent` and `RecipeVote` are untouched until a winner is assigned through the existing assignment path. Reusing `RecipeVote` would leak into weekly interest and round resets.

2. **Database-backed per-guest tokens.** Each external guest has a random opaque token stored as a SHA-256 hash. `/hosting/[token]` and `/api/hosting/guest/{token}/*` bypass `HearthAuthenticationHandler`. Stateless HMAC tokens (as in `/invite`) cannot be revoked per guest or minted for plus-ones without household secrets.

3. **Scrubbed guest projection.** The guest ballot returns only `recipeId` (opaque per occasion), `title`, `description`, `totalTimeDisplay`, `imageUrl` and ingredient display lines. Never `rating`, notes, instructions or other votes.

4. **Lifecycle: Open → Chosen → (Cancelled); no reopen.** Stored `Status` is `Open | Chosen | Cancelled`. "Expired" and "no menu set" are derived from `DeploymentCalendar.Today > SupperDate` on every read; no background job. Chosen locks the shortlist and votes; guests, links, headcount and portions stay live. A wrong pick is fixed with `Change dish`, which reassigns the date and keeps the occasion Chosen. The Menu Reveal reads the recipe currently assigned to `SupperDate`, so it always matches Planner.

5. **Menu's in as the Chosen signature.** The family's own phrase appears in three places: the host's `Menu's in!` success card after confirming, the guest Menu Reveal headline, and the Planner badge (`We're hosting` → `Menu's in`). One phrase means "the menu is decided" everywhere in the app. The confirm button reads `Set the menu` / `Fixer le menu`. Tradeoff: in weekly Discovery, `Menu's in!` celebrates matches that are not yet assigned, whereas for hosting the dish is already assigned; the hosting card always shows the assigned dish and date, so the outcome stays explicit, as the North Star asks.

6. **Sharing gated on a real choice.** Invite actions are enabled only with ≥ 2 dishes. There is no maximum. Links already shared stay valid if the count drops; guests then see the empty state when there are 0 dishes.

7. **Setup holds no links; Overview owns sharing.** Tokens exist only after save, so Setup is a plain form and `Save occasion` opens the Overview. The Overview's `At the table` list owns every `Invite link`, in both Open and Chosen. Status `Opened` needs `FirstOpenedAt` on the participant, set by the first successful guest read.

8. **Pass the phone is vote-only and owner-anchored.** The chooser lists other external guests; Voted guests are inert (`Voted ✓`). Review and edit are only for the link owner. The URL keeps the owner's token; borrowed identities (another guest's token, or a new plus-one's token returned by the API) are held in React state only, never in `localStorage`, cookies or the URL. A dock offers `← Back to <Owner>`. Reload always shows the owner.

9. **Plus-ones are full guests, without caps.** A plus-one is a `Guest` participant with `AddedByParticipantId` and its own token. Its link is visible only to the household (Invite dialog), never on the guest device. Product rule: no limit on guests or plus-ones. Abuse guard: at most 12 plus-ones per minute per creating token (sliding window, in-process; `429` with `Retry-After`). Each plus-one shows live in `At the table` tagged `+1 via <Owner>`, so strays are easy to remove.

10. **Past-supper guest recall instead of a contact list.** `GET /api/hosting/past-guests?q=` (household-authenticated) returns other occasions (any status, newest `SupperDate` first) with their external guest names. Setup merges the selected sets case-insensitively, drops names already present, and creates new participants with new tokens. Past occasions and names are retained after expiry; only tokens die. There's no delete-a-past-supper action in this change. This was chosen over an address book (Evite/Paperless Post: removed contacts return when old lists are reused) and saved groups (extra entity to maintain). Names fall out of use simply by not being ticked.

11. **Occasions move with their supper slot.** `ScheduleService` movement intents treat an occasion as part of the slot. `swap` swaps occasions with their slots, and dropping onto an Open occasion's date (no recipe) swaps the occasion to the source date. `tomorrow` treats an Open occasion's date as occupied and shifts it with the chain. `defer` moves a Chosen occasion with its meal, and its first-open-slot search skips Open-occasion dates. The occasion's `SupperDate` changes in the same transaction as the schedule change. `Change date` (`POST /api/hosting/{id}/date`) moves Open or Chosen occasions to any non-past date that is unplanned and has no occasion. Each participant stores `IssuedForSupperDate`; the guest UI shows `Date changed · now <date>` when it differs from `SupperDate`. Drag start stays limited to recipe days (Open occasions move by drop-swap, Tomorrow or Change date).

12. **Hosting-safe removal.** A hosting day never loses its dish or becomes recipe-free implicitly. The hosting-day pivot offers `Manage occasion`, `Change dish` (Chosen), `Change date` and `Cancel occasion`, and hides `Remove recipe`, `Leave this day unplanned`, `Other plans`. Home Tonight hides `Just Drop Tonight` and the `Not cooking tonight` lane on a Chosen hosting day; `Cook something else`, `Move to Tomorrow` and `Save for Next Week` remain. Cancel of a Chosen occasion asks `Keep <Recipe> as supper` (the slot becomes ordinary and portions revert to the household default) or `Clear the day too` (the existing remove path).

13. **Portions auto-sync with an explicit way back.** The occasion stores `PortionsFollowsHeadcount` (default `true`). While true, every guest, toggle or date change sets the date's `SupperServing` to `max(1, includedHousehold + activeGuests)` through `SupperServingsService`. A manual Portions edit on that date sets it `false`. The Portions row then shows `Set by hand · <n> at the table — Follow guest count`; activating it resyncs and sets it `true`.

14. **Guest frame and language.** The guest route has its own layout (no app nav, install prompt or member controls) with the wordmark and an `EN | FR` switch. Initial locale: saved `localStorage` locale, else `fr` when `navigator.language` starts with `fr`, else `en`. The switch writes through the existing `setLocale`. A one-time welcome card is shown until the participant has at least one vote.

15. **Decoupled hosting UI.** Hosting components under `pwa/src/components/hosting/` visually mirror but do not import or modify `DiscoveryCard.tsx`, `PassThePhone.tsx`, `InviteLinkDialog.tsx`, `QuickFindModal.tsx` or `NonCookingDaySheet.tsx`. They share only tokens, `pwa/src/components/ui/button.tsx` and `pwa/src/components/ui/PivotSheetShell.tsx`.

    | Component                                                    | Panels         |
    | ------------------------------------------------------------ | -------------- |
    | `HostingSetupSheet.tsx`                                      | host §2A       |
    | `HostingShortlistPickerSheet.tsx`                            | host §2B       |
    | `HostingPastGuestsSheet.tsx`                                 | host §2C       |
    | `HostingOverviewSheet.tsx`                                   | host §3A, §3D  |
    | `HostingFamilyVoteSheet.tsx`                                 | host §3B       |
    | `HostingChooseWinnerDialog.tsx` (confirm + Menu's in card)   | host §3C       |
    | `HostingGuestInviteDialog.tsx`                               | host §4A       |
    | `HostingChangeDateSheet.tsx`                                 | host §4B       |
    | `HostingCancelConfirmDialog.tsx`                             | host §4C       |
    | `HostingGuestShell.tsx` (frame, EN\|FR, loading/error/empty) | guest §1A, §1B |
    | `HostingWelcomeCard.tsx`                                     | guest §1A      |
    | `HostingBallotCard.tsx` (also used by FamilyVoteSheet)       | guest §1C      |
    | `HostingBallotReview.tsx` (wrap-up, review, new dishes)      | guest §2A, §2B |
    | `HostingPassThePhone.tsx` (chooser, plus-one, curtain, dock) | guest §3A–§3C  |
    | `HostingMenuRevealCard.tsx`                                  | guest §4A      |
    | `HostingExpiredCard.tsx`                                     | guest §4B      |

    Edits to existing files are limited to these seams:
    - `PlanningPivotSheet.tsx`: `onHosting` peer row, plus the hosting-day option set.
    - `PlannerDayCard.tsx` and `PlannerOverlays.tsx`: badge and card states, and mounting the hosting sheets.
    - `useSupperServingsEditor.tsx`: the synced and set-by-hand cue, and `Follow guest count`.
    - `TonightMenuCard.tsx` and `HomeCommandCenter.tsx`: the occasion pill and the unchosen-tonight banner.
    - `SkipRecoveryDialog.tsx` and `TonightPivotCard.tsx`: hide two choices on a hosting day.
    - `usePlannerDrag.ts`: allow dropping onto an Open-occasion date.
    - `pwa/src/store/weekStore.ts`: carry `hostingOccasion` through `UILocalScheduleDay`, `pinnedCurrentWeek`, and `selectTodayState` (using monotonic `revision` and `pendingMutations`).
    - `pwa/src/hooks/useScheduleStream.ts`: handle `hosting_updated` on the single mounted shell SSE connection.
    - `proxy.ts`: the `/hosting` public path.

## Contract Outline

New partial `specs/openapi/paths/hosting.yaml` + `specs/openapi/schemas/hosting.yaml` (registered in `specs/openapi/manifest.yaml`):

- Household (`/api/hosting`, household auth):
  - `POST /` create
  - `GET /{id}` overview: tally, participants with status, `canShare`
  - `PUT /{id}` title, toggles, guests
  - `PUT /{id}/candidates` (Open only)
  - `POST /{id}/votes` (active member)
  - `POST /{id}/choose` (`recipeId`)
  - `POST /{id}/date`
  - `POST /{id}/cancel` (`dishDisposition: keep | clear`, Chosen only)
  - `POST /{id}/portions/follow`
  - `GET /{id}/participants/{pid}/link`
  - `GET /past-guests`
- Guest (`/api/hosting/guest/{token}`, token only):
  - `GET` returns a `state` discriminator: `ballot | menuReveal | expired`, with `expiredReason: supperPassed | cancelled | notActive`
  - `POST /votes`: `409` when Chosen, `410` when expired
  - `POST /handoff` (`participantId`) returns that guest's ballot token for in-memory use, rejecting Voted guests with `409`
  - `POST /plus-ones` (`name`): `400` invalid, `409` duplicate, `429` throttled
- Schedule (`specs/openapi/schemas/schedule.yaml`): optional `hostingOccasion` (`id`, `title`, `status`, `votedCount`, `voterCount`, `headcount`, `portionsFollowsHeadcount`) on `ScheduleDayDto`, automatically surfaced in `GET /api/bootstrap` (`currentWeek`), `GET /api/schedule`, and SSE `connected` / `slot_updated` (no separate Home Today endpoint). `MoveScheduleDto` behavior descriptions gain occasion-carrying rules; no new intents.
- SSE (`specs/openapi/schemas/sse-stream-events.yaml`): `HostingUpdatedEvent` (`type: "hosting_updated"`, `occasionId`, `supperDate`, `weekStart`, `revision`).

## First Observable Slice

Create an occasion with 2 dishes and one guest, copy the guest's link from the Overview, and cast one blind vote on `/hosting/[token]` without `h_access`. This touches the contract, generated client, `schema.sql` / `compatibility.sql` migration, `HostingService`/`HostingController`, mocks, the pivot seam, Setup, Overview (At the table + Invite), the guest shell, and the ballot card.

## State, Concurrency and Recovery

- Votes upsert on `(OccasionId, ParticipantId, RecipeId)`, so double-taps never double count.
- Guest writes after Chosen return `409`; the client refetches and renders the Menu Reveal. Writes after expiry or revocation return `410`; the client renders the expired card.
- Host mutations, plus-one creation, portions sync, choose (via `ScheduleService` assignment), date change and movement run in one transaction. Every mutation that changes schedule-visible state (`POST /api/hosting`, title/guest/toggle/plus-one headcount or portions changes, `choose`, `date`, `cancel`, `portions/follow`, and votes that update `votedCount`/`voterCount` on `ScheduleDayDto`) calls `ScheduleRevisionClock.BumpAsync(db, ct)` as its **final SQL statement immediately before `CommitAsync()`**, preventing AB-BA lock-order deadlocks and ensuring `weekStore` (`acceptedRevision`) accepts the resulting SSE snapshots and `slot_updated` events.
- SSE broadcasts (`hosting_updated`, plus `week_updated` whenever schedule or portions change) publish post-commit via the lock-free `SseEventPublisher` / concurrent `SseConnectionManager.BroadcastAsync` path without acquiring `VotingBoundary` table locks; publish failure logs a warning and keeps the commit.
- `RecoverySnapshotService` (`Tables` / `DemoClearTables`) includes the four hosting tables so backup/restore (with monotonic `GREATEST` schedule revision) and demo reset stay consistent.
- Concurrent edits: the Overview refreshes from the latest SSE `hosting_updated` event on the single mounted stream; `PUT /{id}/candidates` after Chosen returns `409` and the sheet refreshes to read-only.

## Compatibility, Rollout and Reversal

All schedule and Home additions are optional fields. Dates without occasions behave exactly as before. The migration is additive (four tables); reversible by dropping them before production use.

## Risks and Deferrable Questions

- **Leaked or forwarded link**: it can vote as that guest and add plus-ones. Mitigated by per-guest revocation, the 12/min plus-one throttle, live `+1 via` visibility and expiry after supper.
- **Shared family tablet**: guest links never set `h_access`; borrowed identities are memory-only.
- **Deferred**: push or email notification when everyone has voted; deleting past suppers from history.
