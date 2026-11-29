# Design

## Context and Existing Ownership

This change builds on existing WFS capability owners without altering weekly discovery voting or recipe-free non-cooking plans:

- **Planner Date Pivot & Navigation**: `pwa/src/components/planner/PlanningPivotSheet.tsx` renders the `+ Plan supper` options (`Suggestions`, `Search library`, `Other plans`, and `Remove recipe`). `pwa/src/app/(app)/planner/_components/usePlannerCalendarAndQuery.ts` already supports unbounded future `weekOffset` navigation (`handleNextWeek` increments `currentWeekOffset + 1`), and `api/src/RecipeApi/Controllers/ScheduleController.cs` resolves arbitrary valid calendar weeks via `DeploymentCalendar`.
- **Non-Cooking Plans**: `pwa/src/components/planner/NonCookingDaySheet.tsx` owns recipe-free status-3 plans (`mystery`, `order_in`, `eating_out`, `custom` / "We made plans"). `We're hosting` is placed as a peer inside `PlanningPivotSheet.tsx` rather than inside `NonCookingDaySheet.tsx` so `non-cooking-plans` remains recipe-free.
- **Auth & Route Gating**: `pwa/src/proxy.ts` enforces `h_access` and `x-family-member-id` cookies for protected PWA routes while bypassing `PUBLIC_PATHS` (`/welcome`, `/invite`, `/join`, `/onboarding`, `/api`). On the API side, `api/src/RecipeApi/Infrastructure/HearthAuthenticationHandler.cs` authenticates `X-Hearth-Secret`, Bearer HMAC, or `h_access`.
- **Visual-Language Reference & Reusable Patterns (Read-Only Blueprints)**:
  - `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg` (Host & Household UI Suite), `docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg` (Scoped Guest UI Suite), and `docs/design/visual-language/designs/hosting-occasion-voting-journeys.svg` (End-to-End Journeys) define the complete Era 3 screens, tokens, states, decoupling boundaries, and journeys.
  - `pwa/src/components/common/InviteLinkDialog.tsx`, `pwa/src/components/discovery/DiscoveryCard.tsx`, and `pwa/src/components/discovery/PassThePhone.tsx` serve as visual/behavioral references **only**; they are NOT modified or coupled to hosting state.
  - `pwa/src/components/home/TonightMenuCard.tsx` renders Today's assigned supper on Home.
- **Dated Portions & Groceries**: `api/src/RecipeApi/Controllers/SupperServingsController.cs` and `api/src/RecipeApi/Services/SupperServingsService.cs` own per-date portions (`SupperServing`) and grocery projection invalidation.
- **Weekly Voting Isolation**: `RecipeVote`, `VotingRoundState`, and `WeeklyHouseholdInterest` in `api/src/RecipeApi/Data/RecipeDbContext.cs` own weekly discovery rounds. Hosting occasions will not read from or write to those tables.

## Decisions and Tradeoffs

1. **Dedicated Relational Model vs. Overloading `CalendarEvent` / `RecipeVote`**
   - **Decision**: Introduce dedicated tables (`HostingOccasion`, `HostingOccasionCandidate`, `HostingOccasionParticipant`, `HostingOccasionVote`) linked to a civil `SupperDate` (`DateOnly`), leaving `CalendarEvent` and `RecipeVote` untouched until the host chooses a winning recipe.
   - **Alternative & Tradeoff**: Storing shortlist/guest data inside `CalendarEvent` or reusing `RecipeVote` would risk leaking occasion votes into weekly `WeeklyHouseholdInterest` and `VotingRoundState` resets. Separate tables guarantee zero cross-talk with weekly voting and keep future-date occasions independent of whether a `WeeklyPlan` row exists yet.

2. **Database-Backed Per-Guest Capability Tokens vs. Stateless Signed Tokens Only**
   - **Decision**: Each external guest (`HostingOccasionParticipant` with `ParticipantKind = Guest`) receives an opaque random token (stored as a SHA-256 hash or unique token key in `HostingOccasionParticipant`) paired with a separate `/hosting/[token]` route and `/api/hosting/guest/{token}` endpoints exempted from `HearthAuthenticationHandler`.
   - **Alternative & Tradeoff**: Purely stateless HMAC tokens (like `/invite`) cannot be immediately revoked when the host removes a guest or cancels an occasion, and cannot cleanly mint a new token for a plus-one added during `PassThePhone` without household secrets on the guest device. A DB-backed per-guest record enables immediate revocation, idempotent ballot resumption, and safe on-device plus-one creation while never writing `h_access`.

3. **Guest Ingredient Scrubbing Boundary**
   - **Decision**: The guest ballot endpoint projects candidate recipes directly into a scrubbed guest DTO containing only `recipeId`, `title`, `description`, `totalTimeDisplay`, `imageUrl`, and read-only `ingredients` lines (`name`/display text), explicitly omitting `rating`, household `notes`, instructions, and other voters' votes.
   - **Alternative & Tradeoff**: Reusing `GET /api/recipes/{id}` would require opening a household endpoint to guest tokens and risks leaking private notes/ratings. A dedicated scrubbed projection enforces blind voting and privacy at the API boundary.

4. **Portions Auto-Sync vs. Prompt-on-Close**
   - **Decision**: Maintain a `PortionsFollowsHeadcount` boolean (or sync rule against `SupperServing` origin metadata) on the hosting occasion. When `true` (default), creating/editing guests, adding a plus-one via `PassThePhone`, or toggling household participation recalculates `headcount = Max(1, includedHouseholdCount + activeGuestCount)` and updates that date's `SupperServing` via `SupperServingsService` (triggering grocery refresh if a recipe is already assigned). If a household member explicitly saves a manual count for that date in Planner `At the table`, `PortionsFollowsHeadcount` flips to `false` (or manual override wins) so manual edits like leftovers are never overwritten.
   - **Alternative & Tradeoff**: Prompting only when choosing a winner would go stale if guests RSVP or cancel after the menu is picked. Syncing via `SupperServingsService` reuses the existing scaling and grocery pipeline.

5. **Schedule & Home Presentation via Read-Model Projection**
   - **Decision**: Project an optional `HostingOccasionSummaryDto` (`id`, `title`, `status`, `supperDate`, `candidateCount`, `votedCount`, `totalParticipants`, `chosenRecipeId`) onto `ScheduleDayDto` and Home's Today payload (`schedule` / `today` read) so Planner and Home display the occasion badge/title (`Grandma's Birthday`) both while open and after a recipe is assigned.
   - **Tradeoff**: Keeps existing assignment (`POST /api/schedule/assign`) and replacement (`Change plan`) mechanics intact; if the assigned recipe is later replaced or removed, the occasion title stays cleanly associated with that date unless the occasion itself is cancelled.

6. **Decoupled Hosting UI Components vs. Shared Household Discovery/Invite Coupling**
   - **Decision**: Build 11 dedicated, self-contained UI components under `pwa/src/components/hosting/` (`HostingSetupSheet.tsx`, `HostingShortlistPickerSheet.tsx`, `HostingOverviewSheet.tsx`, `HostingFamilyVoteSheet.tsx`, `HostingGuestInviteDialog.tsx`, `HostingCancelConfirmDialog.tsx`, `HostingBallotCard.tsx`, `HostingBallotReview.tsx`, `HostingPassThePhone.tsx`, `HostingMenuRevealCard.tsx`, `HostingExpiredCard.tsx`) sharing only foundational CSS/role tokens, `pwa/src/components/ui/button.tsx`, and `pwa/src/components/ui/PivotSheetShell.tsx`. Limit edits to existing UI files strictly to four minimal additive seams:
     1. `pwa/src/components/planner/PlanningPivotSheet.tsx` (optional `onHosting` peer row on unplanned non-past dates),
     2. `pwa/src/app/(app)/planner/_components/PlannerDayCard.tsx`, `PlannerOverlays.tsx`, and `pwa/src/components/planner/useSupperServingsEditor.tsx` (optional `hostingOccasion` badge/action, isolated hosting sheet mount, and quiet "Synced from occasion" vs manual override cue in Portions),
     3. `pwa/src/components/home/TonightMenuCard.tsx` and `pwa/src/components/home/HomeCommandCenter.tsx` (optional `occasionTitle` pill on Tonight's chosen meal and calm "Pick tonight's winner in Planner" link if Today is an unchosen occasion),
     4. `pwa/src/proxy.ts` (`'/hosting'` public route allowance).
   - **Alternative & Tradeoff**: Parameterizing `DiscoveryCard.tsx`, `PassThePhone.tsx`, `InviteLinkDialog.tsx`, `QuickFindModal.tsx`, or `NonCookingDaySheet.tsx` directly would couple external guest flows (blind ballots, scrubbed ingredients, 1-tap ballot review/edit, inline plus-ones, no `h_access`) to core household flows and risk regressions as either side evolves. Keeping 11 focused components under `pwa/src/components/hosting/` keeps existing family journeys completely uncoupled and independently evolvable.

## First Observable Slice

The tracer bullet exercises the full vertical seam across contract, API, DB, and PWA for creating an occasion and casting one guest vote:

1. **OpenAPI & Client**: Add `specs/openapi/paths/hosting.yaml`, `specs/openapi/schemas/hosting.yaml`, and optional `hostingOccasion` field in `specs/openapi/schemas/schedule.yaml`; register in `specs/openapi/manifest.yaml`, bundle `specs/openapi.yaml`, and regenerate `pwa/src/lib/api/generated/`.
2. **Backend + DB**: Add `HostingOccasion*` entities + migration in `api/src/RecipeApi/Data/`, `HostingService` + `HostingController` (`POST /api/hosting`, `GET /api/hosting/{id}`, `GET /api/hosting/guest/{token}`, `POST /api/hosting/guest/{token}/votes`), and allow anonymous token-validated access on `/api/hosting/guest/*`.
3. **Mocks**: Add stateful handlers and builders in `pwa/e2e/mock-api.ts` matching the new endpoints.
4. **Frontend**: Add the `We're hosting` seam in `pwa/src/components/planner/PlanningPivotSheet.tsx`, decoupled `HostingSetupSheet.tsx`, `HostingShortlistPickerSheet.tsx`, and `HostingGuestInviteDialog.tsx` under `pwa/src/components/hosting/`, exempt `/hosting` in `pwa/src/proxy.ts`, and render `/hosting/[token]` with loading/error/empty-shortlist shell states and decoupled `HostingBallotCard.tsx` submitting Like/Pass to the guest vote endpoint.

## State, Concurrency and Recovery

- **Occasion Lifecycle**:
  - `Open` -> `Chosen` (when host picks a winning recipe for `supperDate` -> assigns recipe via `ScheduleService` and records `ChosenRecipeId`).
  - `Open` | `Chosen` -> `Cancelled` (revokes all guest links immediately; if a recipe was already assigned, cancelling detaches the hosting metadata without destroying unrelated non-hosting meals unless requested).
  - Guest access automatically transitions to `Expired` when `DeploymentCalendar.Today > SupperDate` (checked on every guest read/write; no background cron required for enforcement).
- **Idempotency & Concurrency**:
  - Guest and household votes upsert on `(OccasionId, ParticipantId, RecipeId)` with `Like` / `Pass` (`1` / `2`), so double-taps on flaky mobile connections or returning to revise votes never duplicate tallies.
  - If the host chooses a winner or removes a guest while the guest is mid-ballot, a subsequent `POST /api/hosting/guest/{token}/votes` returns `409 Conflict` (for closed/chosen) or `401`/`410` (for revoked/expired), and the guest client immediately refreshes `/api/hosting/guest/{token}` to show the Menu Reveal or Expired card cleanly.
  - Adding a plus-one via `PassThePhone` generates a new `HostingOccasionParticipant` (`Guest`, `AddedViaPassThePhone = true`) with a fresh token, syncs dated portions, and switches the local client state to the new guest's token without touching cookies.

## Persistence and Side Effects

- **Database Boundary**: Host mutations (`create`, `update shortlist`, `add/remove guest`, `toggle household member`, `choose winner`, `cancel`) and guest plus-one creation execute within a relational transaction in `HostingService` alongside `SupperServingsService` headcount sync (when not manually overridden) and `ScheduleService` recipe assignment (on `choose winner`).
- **Live Household Updates**: After transaction commit succeeds, `HostingService` publishes an SSE update (`week_updated` when schedule/portions change, and/or `hosting_updated` on the household stream) so open Planner tabs reflect incoming guest votes and plus-ones without polling; publication failure logs a warning without rolling back committed votes.

## Compatibility, Rollout and Reversal

- **Additive Contract**: All additions to `ScheduleDayDto` and Home Today responses are optional/nullable fields (`hostingOccasion?: HostingOccasionSummaryDto | null`). Existing Planner, Home, Discovery, and `non-cooking-plans` flows behave identically on dates without a hosting occasion.
- **Database Migration**: Additive tables and foreign keys (`HostingOccasions`, `HostingOccasionCandidates`, `HostingOccasionParticipants`, `HostingOccasionVotes`); reversible by dropping the new tables if rolled back before production use.

## User Experience

Visual specifications live in `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg` (Host & Household UI Suite), `docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg` (Scoped Guest UI Suite), and `docs/design/visual-language/designs/hosting-occasion-voting-journeys.svg` (Era 3 Family Cookbook tokens, Standard AA & High Contrast AAA, `320px` FR/EN reflow).

- **Trigger & Minimal Seams**: `We're hosting` appears inside `PlanningPivotSheet.tsx` with Shared Table Era 3 tokens, keeping `>= 48 x 48 CSS px` touch targets and clear accessible labels in English and French, while leaving `NonCookingDaySheet.tsx`, `QuickFindModal.tsx`, `DiscoveryCard.tsx`, `PassThePhone.tsx`, and `InviteLinkDialog.tsx` unmodified.
- **Host Setup & Breakdown (`pwa/src/components/hosting/`)**:
  - `HostingSetupSheet.tsx` + `HostingShortlistPickerSheet.tsx` provide occasion naming (1–80 char validation), a dedicated from-scratch ready-recipe shortlist picker (search, `All`/`Favorites` filters, empty state), household toggles, named guest list, and live synced headcount.
  - `HostingGuestInviteDialog.tsx` mirrors the `InviteLinkDialog.tsx` modal/copy/native-share layout (`Generating`, `Ready`, `Copied`, `Retry` states) with **zero** extra LAN/HTTPS warning banners inside the dialog.
  - `HostingOverviewSheet.tsx` + `HostingFamilyVoteSheet.tsx` + `HostingCancelConfirmDialog.tsx` display waiting-for-votes empty state, per-person Like/Pass breakdown resolving ties, an in-app household member voting flow, one-action winner selection, and pre-commit cancel confirmation.
- **Guest Ballot & No Dead Ends (`/hosting/[token]`)**:
  - `/hosting/[token]` renders loading, network-error retry, and empty-shortlist shell states plus `HostingBallotCard.tsx` (blind Like/Pass, solid `bg-cream` `Ready in` pill, expandable read-only scrubbed `Ingredients` peek, `409` mid-ballot recovery), `HostingBallotReview.tsx` (`Thanks, <Guest>!` wrap-up + 1-tap `Review & edit my votes` list), and `HostingPassThePhone.tsx` (guest chooser + inline plus-one validation + full-screen cream Handoff Curtain + error retry).
  - After winner selection, revisiting the link renders `HostingMenuRevealCard.tsx` (`We're having <Recipe>!` + optional read-only `Ingredients` peek). After `supperDate` passes, or upon guest removal or occasion cancellation, it renders `HostingExpiredCard.tsx` with three distinct honest messages and zero redirects to `/welcome`.
- **Documentation**: `docs/user-guide.md` adds a concise section explaining `We're hosting` and noting that remote guest links require an HTTPS-reachable public/tunnel URL (because LAN-only / `localhost` origins are only reachable on the local network, where `Pass the phone` remains available).

## Risks and Deferrable Questions

- **Risk — Guest opens link on a shared family tablet**: Mitigated because guest links never set `h_access`, and `PassThePhone` switches strictly between participants of that single occasion; household members still authenticate separately inside the household app.
- **Risk — Choosing a recipe not on the original shortlist**: If the host assigns a different recipe later via Planner `Change plan`, the occasion title remains preserved on that date and Menu Reveal reflects the currently assigned recipe for that date (until expired).
- **Deferrable**: Whether to notify the host via push/email when all guests finish voting — out of scope for this change (live SSE refresh in Planner is sufficient).
