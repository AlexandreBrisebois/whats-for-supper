# Design

## Context and Existing Ownership

This change adds hosting occasions without changing weekly discovery voting. Historical pre-implementation notes in `review-working.md` are superseded wherever they conflict with this document or the active specs under `specs/`.

- **Shipped baseline (archived on `main`)**:
  1. `2026-12-03-unify-supper-plan-model` shipped one explicit `SupperPlanDto` `kind` (`empty | meal | notCooking | mystery`, where `meal` holds ordered `dishes`) across server (`api/src/RecipeApi/Dto/SupperPlanDto.cs`), OpenAPI (`specs/openapi/schemas/schedule.yaml`), and PWA (`pwa/src/lib/planner/supperPlan.ts`).
  2. `2026-12-04-supper-dishes` shipped `supper_dishes` with `SupperDishes` (`api/src/RecipeApi/Services/ScheduleService.Dishes.cs`), dropped `calendar_events.recipe_id`, and added Planner multi-dish inline cards (`PlannerDayMealBody.tsx`, `useDishOrderDrag.ts`), `AddOrReplaceSheet.tsx` / `addOrReplace.ts`, `RecipeThumb.tsx`, and `intent=addDish` recipe search.

  This change adds the `hosting` kind on top of that live baseline. Note that `SupperDishes.SetHeadlineAsync` does not exist yet in `ScheduleService.Dishes.cs` (only `SetSingleDishAsync` and synchronous `SetHeadline`) and is added in Slice 3.

- **Planner date pivot & day cards**: `pwa/src/components/planner/PlanningPivotSheet.tsx` renders `Suggestions`, `Search library`, `Other plans` and `Remove recipe`. Day cards and overlays live under `pwa/src/app/(app)/planner/_components/` (`PlannerDayCard.tsx`, `PlannerDayMealBody.tsx`, `PlannerOverlays.tsx`, `usePlannerCalendarAndQuery.ts`, `usePlannerSlotActions.ts`) with overlay state in `pwa/src/lib/planner/plannerOverlay.ts`. `api/src/RecipeApi/Controllers/ScheduleController.cs` resolves any valid week through `DeploymentCalendar` (`calendar.Capture(clock.UtcNow).Today`).
- **Movement**: `POST /api/schedule/move` (`specs/openapi/paths/schedule.yaml`) owns `swap` (same-week drag), `tomorrow` (chain shift across weeks, `ScheduleService.Tomorrow.cs`) and `defer` (first date with no entry from next week, `ScheduleService.Defer.cs`). Planner drag lives in `pwa/src/components/planner/usePlannerDrag.ts`; `rereadTomorrow` lives in `pwa/src/lib/planner/slotAssignment.ts`. Home recovery lives in `pwa/src/components/home/SkipRecoveryDialog.tsx`, `TonightPivotCard.tsx`, and `pwa/src/components/home/command-center/{useTonightRecoveryFlow.ts,HomeCommandOverlays.tsx}`.
- **Non-cooking plans**: `pwa/src/components/planner/NonCookingDaySheet.tsx` stays recipe-free. `We're hosting` is a peer in `PlanningPivotSheet.tsx`, not inside `NonCookingDaySheet.tsx`.
- **Auth, route gating & API client**: `pwa/src/proxy.ts` enforces household access via **two** separate public-path checks: Stage 1 `isActuallyPublic` (`proxy.ts:23`) and Stage 2 `PUBLIC_PATHS` (`proxy.ts:4`). `api/src/RecipeApi/Program.cs:53-57` applies `RequireAuthenticatedUser()` globally; `HearthAuthenticationHandler.cs` authenticates `X-Hearth-Secret`, Bearer HMAC (`<payload>.<sig>`) or `h_access`. Root layout mounts `IdentityValidator.tsx` (which seeds `useFamilyStore` in `useLayoutEffect` before checking `isPublic`) and `LocaleProvider.tsx` for every route. Household `pwa/src/lib/api/api-client.ts` injects `X-Family-Member-Id`, sends cookies, and uses `demoFetch` (`/api/health`), so guest routes MUST use a separate anonymous client.
- **Locale**: `pwa/src/locales/index.ts` reads `localStorage['locale']` and merges JSON bundles (such as `demo-reset.json`). Hosting strings split into `pwa/src/locales/{en,fr}/hosting-host.json` and `hosting-guest.json` so host and guest workers never collide on `common.json`.
- **Dated portions**: `SupperServingsController.cs` and `SupperServingsService.cs` own per-date portions and grocery invalidation, serializing writes under `SupperServingsService.BeginAsync` (`LOCK TABLE weekly_plans, calendar_events, supper_dishes, supper_servings, family_settings, family_members IN SHARE ROW EXCLUSIVE MODE`). `pwa/src/components/planner/useSupperServingsEditor.tsx` owns the Planner Portions editor.
- **Weekly voting isolation**: `RecipeVote`, `VotingRoundState` and `WeeklyHouseholdInterest` are never read or written by hosting. `AwaitingConsensus` is not reused: Tomorrow rejects it and its transition to `Locked` purges weekly votes (`ScheduleService.cs:888-897`).
- **Response envelope trap**: `api/src/RecipeApi/Infrastructure/SuccessWrappingFilter.cs:54-59` silently skips `{ data }` wrapping for any C# DTO type ending in `Response`, `ResponseDto`, or `BundleDto`. All hosting C# DTO types MUST end in `Dto` (never `Response`/`ResponseDto`).
- **Recipe deletion & hero images**: `RecipeLifecycleService.SoftDeleteRecipe` refuses to soft-delete a recipe planned for today or later (`409 RECIPE_ASSIGNED_TO_PLANNER`). `GET /api/recipes/{id}/hero` is `[AllowAnonymous]` (`RecipeController.cs:433`). Unscaled ingredient display lines come from `RecipeMapper.cs` (`StructuredRecipeContentStore.Read`), not `SupperPlanDto.ToRecipeDto`.
- **Shell bootstrap and unified schedule state**: `pwa/src/app/(app)/layout.tsx` mounts `<AppShellBootstrap>` and `useScheduleStream()`; `pwa/src/store/weekStore.ts` owns the displayed Planner week and `pinnedCurrentWeek` (Home Tonight via `selectTodayState()`), guarded by monotonic `revision` and `pendingMutations`. `/hosting/[token]` sits outside `(app)`, so neither mounts on guest routes.
- **Database schema & recovery**: Declarative `psqldef` `api/database/schema.sql` (DDL-only; no `BETWEEN` in `CHECK`, no `COMMENT ON CONSTRAINT`) plus `api/database/compatibility.sql` (additive upgrade DDL run _before_ `schema.sql` by `migrate.sh`, so DDL referencing existing tables must guard with `to_regclass(...) IS NOT NULL`). `RecoverySnapshotService` (`Tables`, `DemoClearTables`, `CurrentDemoDispositions`, including `QuickVotesKey`) enforces `pg_tables == CurrentDemoDispositions.Keys` in Demo mode and handles backup/restore and demo reset.
- **Tagline**: `Menu's in!` / `Le menu est prêt !` (`discovery.menuIsIn`) is reused for the host celebration card, guest Menu Reveal, and Chosen Overview/Cancel eyebrow. Planner Chosen day cards use no pill (headline dish + `Users` icon + occasion title as plain text). Profile keeps `Table's Set!` / `À table !`.

## Design References

Panel IDs used across specs and tasks:

- `host §` = `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg`
- `guest §` = `docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg`
- Journeys = `docs/design/visual-language/designs/hosting-occasion-voting-journeys.svg`

```text
HOST SUITE (host §)                         GUEST SUITE (guest §)
1A Pivot: "We're hosting" peer              1A Frame + EN|FR + Text-only Welcome card
1B Planner card: Open / Chosen (no pill) /  1B Loading / Error / Empty
   past no menu set                         1C Voting card (no Ready in)
1C Hosting-day pivot (Add a dish, Find a    2A Wrap-up (+ "N new dishes", dietary line)
   new date, Change dish, Cancel hosting)   2B Review & edit (with Ingredients)
1D Portions: read-only From <Title>         3A Chooser (external guests only) + plus-one
1E Home Tonight: chosen / Open pivot card   3B Curtain (+ dietary field if none)
2A Setup (no links, dietary restrictions)   3C Handoff dock (no Ready in)
2C Bring back guests (read-only)            4A Menu Reveal "Menu's in!" (photo, headline
3A Overview Open (anonymous tally,             only, editable dietary, date changed)
   At the table + Invite on every row,      4B Expired x3
   Dietary restrictions, + Add a dish)      4C FR 320px / AAA + inventory (16)
3B Family vote (+ who's voting picker)
3C Pick winner confirm -> Menu's in! (Done)
3D Overview Chosen (Edit, Add a late guest
   + optional dietary restrictions)
4A Invite dialog x4 (guests & family)
4B Find a new date (grid >= 375 / list)
4C Cancel (Open / Chosen keep-or-clear)
```

Where an SVG and a spec disagree, the spec wins and the SVG is corrected.

## Decisions and Tradeoffs

1. **An occasion is a hosting supper entry plus three tables.** An Open occasion holds its date as a recipe-free `calendar_events` entry of kind `hosting`; choosing the winner sets its headline dish via `SupperDishes`. Three tables live in `api/database/schema.sql` and `api/database/compatibility.sql`:
   - `hosting_occasions`: `id uuid PRIMARY KEY`, `schedule_entry_id uuid NULL REFERENCES calendar_events(id) ON DELETE SET NULL`, `supper_date date NOT NULL`, `status text NOT NULL CHECK (status IN ('open','chosen','cancelled'))`, `version integer NOT NULL DEFAULT 1 CHECK (version >= 1)`, `document jsonb NOT NULL`, `created_at timestamptz NOT NULL DEFAULT now()`, `updated_at timestamptz NOT NULL DEFAULT now()`. Partial unique index `hosting_occasions_active_entry_idx ON hosting_occasions (schedule_entry_id) WHERE schedule_entry_id IS NOT NULL`; index `hosting_occasions_supper_date_idx ON hosting_occasions (supper_date DESC, created_at DESC)` for `GET /past-guests`. Storing `supper_date` alongside nullable `schedule_entry_id` preserves past/cancelled history when cancelling (`status = 'cancelled'`, `schedule_entry_id = NULL`, even on `keep dish`) or when `RecipePurgeService` runs on past recipes (guard `RecipePurgeService.cs:87-90` not to delete a `calendar_events` row referenced by an active occasion). EF Core maps `Document` as `string` (`HasColumnType("jsonb")`) and `Version` as `.IsConcurrencyToken()`.
   - `hosting_guest_tokens`: `token_sha256 text PRIMARY KEY`, `occasion_id uuid NOT NULL REFERENCES hosting_occasions(id) ON DELETE CASCADE`, `participant_id uuid NOT NULL`. Token rows are deleted ONLY on guest removal or token rotation — **retained on occasion cancellation** so cancelled links resolve to `expiredReason: cancelled` instead of `notActive`.
   - `hosting_mutation_outcomes`: mirrors `grocery_mutation_outcomes` (`id uuid PRIMARY KEY`, `occasion_id uuid NULL REFERENCES hosting_occasions(id) ON DELETE CASCADE`, `input_hash text NOT NULL`, `outcome jsonb NOT NULL`, `created_at timestamptz NOT NULL DEFAULT now()`), checked before mutating state or incrementing the plus-one throttle so every `mutationId` replay is exact and safe.
   - Read projection heals soft-deleted shortlist recipes and deleted `family_members`, resolves household `displayName` live from `family_members.name`, recomputes headcount, and guards against vacuous `Voted` when `liveShortlist.Count == 0`.

2. **Derived per-participant scoped tokens (guests and household members).** Every included participant (household member or external guest) has a `tokenVersion` and a deterministic scoped vote token: `t_` + base64url(HMAC-SHA256(HKDF-SHA256(`HEARTH_SECRET`, `"hosting-guest-token-v1"`), UTF-8 `"{participantId:D}:{tokenVersion}"`)). Fail closed (`503`) if `HEARTH_SECRET` is null or whitespace. The token contains no `.`, so `HearthAuthenticationHandler` can never accept it as household auth. Verify tokens with `CryptographicOperations.FixedTimeEquals` and upsert `hosting_guest_tokens` on link issuance so rotating `HEARTH_SECRET` cleanly rotates links. Removing a guest deactivates them and deletes their token row; toggling a household member out (`included = false`) immediately deactivates their link (`notActive`) until re-included; household members stay excluded from guest Pass the phone and can still vote in-app (both write to the same participant votes). Exact guest-read precedence:
   1. Token missing, HMAC mismatch, `!participant.active`, or (`kind == household` && `!participant.included`) → `expired` / `notActive`
   2. `occasion.status == cancelled` → `expired` / `cancelled`
   3. `calendar.Capture(clock.UtcNow).Today > occasion.supperDate` → `expired` / `supperPassed`
   4. `occasion.status == chosen` → `menuReveal`
   5. Otherwise → `voting`

   A shared `HostingPathMasker.Mask(PathString)` helper masks the token segment of `/hosting/*` and `/api/hosting/guest/*` in BOTH `Program.cs` (via custom Serilog `{MaskedRequestPath}` / `GetMessageTemplateProperties`) AND `ErrorHandlingMiddleware.cs` (`L20, L24`). `pwa/next.config.js` (`headers()` for `/hosting/:path*`) and `pwa/src/app/hosting/layout.tsx` (`metadata.referrer = 'no-referrer'`) enforce `Referrer-Policy: no-referrer`.

3. **Scrubbed guest projection (no cook time).** Guest voting returns only dish `recipeId`, `title`, `description`, the existing public `/api/recipes/{id}/hero` URL, and the recipe's own unscaled `ingredientLines[]` (via `RecipeMapper` / `StructuredRecipeContentStore`, shared with Menu Reveal). Never `totalTimeDisplay` / cook time, `rating`, notes, instructions, other votes or counts, or other participants' dietary restrictions.

4. **Lifecycle: Open → Chosen → (Cancelled); no reopen.** Stored `status` is `open | chosen | cancelled`. "Expired" and "no menu set" are derived from `calendar.Capture(clock.UtcNow).Today > supperDate` on every read. Chosen locks the shortlist and votes; guests, links, dietary restrictions, headcount and portions stay live (including `PUT /dietary-restrictions` until supper passes). A wrong pick is fixed with `Change dish` (Planner) or `Cook something else` (Home) via **`PUT /api/hosting/{id}/dish`**, which calls new `SupperDishes.SetHeadlineAsync` to replace the headline on the same entry (deduplicating/promoting if already a side) while keeping other dishes. Menu Reveal reads the hosting entry's headline dish only. Ordinary dish endpoints (`PUT`/`DELETE /api/schedule/day/{date}/dishes/{recipeId}`) work for non-headline sides on a Chosen hosting entry, while `PUT` with `headline: true` and `DELETE` on the headline return `409`; `UpsertSupperDishAsync` disables auto-promoting an added `main` dish over a non-`main` Chosen hosting headline. Open hosting entries refuse all dish endpoints (`409`). `UpsertSupperDishAsync`, `RemoveSupperDishAsync`, `ValidateDayAsync`, and `ReadScheduleAsync` load active `hosting_occasions` when building `ScheduleDayDto` so hosting cards never revert to `kind: "meal"`. `CloseRoundInTransactionAsync` skips hosting `CalendarEvent` rows (never locks them or overwrites `VoteCount`). `AssignRecipeAsync`'s Sunday (`DayIndex == 6`) displacement skips a Monday hosting day rather than clobbering it.

5. **Menu's in as the Chosen signature.** `Menu's in!` / `Le menu est prêt !` (`discovery.menuIsIn`) appears on the host celebration card (`Done` only), the guest Menu Reveal, and the Chosen Overview/Cancel eyebrow. The confirm button reads `Set the menu` / `Valider le menu`. Planner Chosen day cards render ordinary card layout with the headline dish and `Users` icon + occasion title as plain text (no pill).

6. **Sharing gated on a real choice.** Invite actions are enabled only with ≥ 2 dishes. When `< 2` dishes exist, Overview shows invite actions disabled alongside `Add at least 2 dishes to share invites` and direct `+ Add a dish` (decision 18). Links already shared stay valid if the count drops; guests see the empty state at 0 dishes.

7. **Setup holds no links; Overview owns sharing.** Before creation, Setup loads household members' remembered dietary restrictions via `GET /api/hosting/setup-defaults`. `Save` opens Overview, whose `At the table` owns every `Invite` button (family and guests) in Open and Chosen. Setup's `+ Add a dish` saves first (name optional, 0–80 scalars, blank falls back to `We're hosting`), then opens recipe search in add-dish mode. Link issuance uses **`POST /api/hosting/{id}/participants/{pid}/link`** (idempotent recomputation; satisfies `RecoveryBoundaryMiddleware`'s write lease when stamping `issuedForDate` once). `firstOpenedAt` is stamped on the first successful `GET /api/hosting/guest/{token}` (classified in `RecoveryBoundaryMiddleware` for write-drain safety without requiring `X-Demo-Generation` on `GET`) and emits `hosting_updated` when transitioning `null → now`.

8. **Stateless HMAC vote-only handoff grants via `X-Hosting-Grant`.** `POST /handoff` and `POST /plus-ones` return a 30-minute stateless HMAC-signed grant (`HKDF-SHA256(HEARTH_SECRET, "hosting-handoff-grant-v1")`, encoding `occasionId|targetParticipantId|ownerParticipantId|targetTokenVersion|expiresAtUnix`) plus `HandoffGrantDto` (`grant`, `expiresAtUtc`, `targetParticipantId`, `targetName`, `hasDietaryRestrictions`, `unvotedRecipeIds[]`), held in React state only. Using stateless HMAC avoids in-memory loss across restarts/replicas while still verifying live `occasion.status == open`, `today <= supperDate`, `owner.active`, `target.active`, and `targetTokenVersion` on every write. The guest client sends the grant in the `X-Hosting-Grant` header on `/api/hosting/guest/{ownerToken}/votes/{recipeId}` and `/dietary-restrictions` (never in URL logs). Grants can cast votes and set dietary restrictions ONLY when none are recorded (`409` otherwise); they cannot read `GET`, call `POST /handoff`, or call `POST /plus-ones` (`403`/`409`). Reload always shows the owner. Revoking the target mid-turn returns the page to the owner's wrap-up.

9. **Plus-ones are full guests, without caps.** A plus-one is an external guest participant with `addedBy` and its own token, visible only to the household (Invite dialog). Plus-ones are created only from the link owner's root link (borrowed-turn grants rejected). Abuse guard: at most 12 plus-ones per minute per `(occasionId, rootOwnerParticipantId)` (sliding window, expired entries evicted; `429` with `Retry-After`, exposing `Retry-After` in `Program.cs` CORS `WithExposedHeaders`).

10. **Past-hosting guest recall (read-only).** `GET /api/hosting/past-guests?q=&excludeOccasionId=` returns up to 50 past/cancelled hosting occasions (`supper_date < today OR status = 'cancelled'`, excluding `excludeOccasionId`), newest first, with their guest names and remembered dietary restrictions, omitting unvoted plus-ones of cancelled hosting. Setup lets the host tap a past hosting row, untick anyone not coming, and add selected names as new participants with new tokens without altering history. No address book and no `Forget` endpoint.

11. **Hosting days are anchored.** Quick moves never move a hosting day: `ScheduleService.Tomorrow.cs` skips anchored dates (non-cooking, Mystery, and hosting — even if Cooked) before `CheckMovable`, lands each movable recipe on the next non-anchored date, computes `affected` Mondays from actual landing dates, returns `actualLandingDate` in `MoveScheduleResultDto.DestinationDate`, and `rereadTomorrow` in `pwa/src/lib/planner/slotAssignment.ts` re-reads `weekOffset + 1` on unknown network outcome. `ScheduleService.Defer.cs` skips hosting dates. `MoveScheduleEventAsync` throws a `409`-mapped conflict when `fromEvent` or `toEvent` is a hosting entry. An occasion moves only via `POST /{id}/date` (`Find a new date` or dragging an Open/Chosen hosting day) to any non-past date without another occasion; when the target holds a meal or non-cooking plan, the client resolves the displaced-supper choice first and the server commits both atomically. Each participant stores `issuedForDate` (stamped once on first link fetch or first guest open); guest UI shows `Date changed` next to the new date when it differs from `supperDate`.

12. **Hosting-safe removal and multi-dish continuity.** A hosting day never loses its dish or becomes recipe-free implicitly. `assign`, `remove` and non-cooking writes on a hosting entry return `409` outside `HostingService`. Hosting-day pivot offers `Add a dish` (Chosen), `Manage guests & votes`, `Change dish` (Chosen), `Find a new date`, and `Cancel hosting`. In Planner, a Chosen hosting card with >1 dish renders `with …` / `avec …` and expands inline via `PlannerDayMealBody.tsx` (Slot 1 protected headline with no remove or `Show first`; remove/reorder on non-headline sides only; `+ Add a dish` footer). Home on a Chosen hosting day offers `Cook something else` (`PUT /api/hosting/{id}/dish`) and `Find a new date` in one step; an Open hosting day tonight shows `TonightPivotCard` (`<Title>`, `Voting open · <voted>/<voters> voted`, `Pick tonight's menu` deep-linking to Planner Overview). Cancel of a Chosen occasion has top-right `✕` Close, shows the dish card, and offers two direct actions: `Cancel hosting, keep dish` (`dishDisposition: keep`, converting all `supper_dishes` into an ordinary `meal`, setting `hosting_occasions.status = 'cancelled'` + `schedule_entry_id = NULL`, and clearing the hosting portions override back to household default) and `Cancel & clear day` (`dishDisposition: clear`, deleting all dishes, recalculating `LastCookedDate`, setting `status = 'cancelled'` + `schedule_entry_id = NULL`, and clearing the override). Recipe soft-delete conflicts name `change the dish first` for a Chosen headline and `remove it in Planner first` for a non-headline side.

13. **Portions always follow headcount (read-only in Portions mode).** Every guest, toggle, plus-one, or member-deletion change sets the date's `SupperServing` to `max(1, includedHousehold + activeGuests)` via `SupperServingsService` (overwriting any dormant override on create). `SupperServingsService.ReadSnapshotAsync` sets `editable = false` for active hosting dates (blocking `PUT /api/schedule/servings`), and `useSupperServingsEditor.tsx` renders headcount read-only with `From <Title>` (no stepper, no manual override, no `portions/follow`). When an occasion moves, its headcount portions move with it and the vacated date's override is cleared.

14. **Guest frame, auth/cookie isolation, and language.** `/hosting/[token]` sits outside `(app)` in `pwa/src/app/hosting/layout.tsx` with the wordmark and `EN | FR` switch. Guest requests use a dedicated `pwa/src/lib/api/hosting-guest.ts` client (`AnonymousAuthenticationProvider`, `credentials: 'omit'`, in-memory `X-Demo-Generation` tracking, never calling `apiClient` or `demoFetch`). All `/api/hosting/guest/*` actions use `[AllowAnonymous]` and ignore `HttpContext.User` / cookies. Guest locale persists under `localStorage['hosting-locale']` (fallback: `fr` if `navigator.language` starts with `fr`, else `en`), completely isolated from household `locale`. `proxy.ts` exempts `/hosting` in BOTH Stage 1 (`isActuallyPublic`) and Stage 2 (`PUBLIC_PATHS`); `IdentityValidator.tsx` skips `useLayoutEffect` seeding, `canRenderImmediately`, and `verifyIdentity()` for `/hosting`; `LocaleProvider.tsx` skips `/hosting`. Verify `pwa/public/sw.js` does not cache `/hosting/*` or `/api/hosting/guest/*`. A short text-only welcome card (no photo) is shown until the participant has at least one vote.

15. **Decoupled hosting UI that copies the Discovery Pass the phone turn.** Guests and voting household members share identical `HostingVoteCard` swipe/button behavior (drag thresholds, haptics, Like/Pass badges, round ✕/♥ buttons, no cook time, no extra controls). `HostingPassThePhone` copies the curtain (`Let's go, <Name>!`), dock, `Nice picks, <Name>!`, `Return to <Owner>?` and `Welcome back` toast, reusing shipped `discovery.passThePhone.*` copy where matching. Components under `pwa/src/components/hosting/` do not import or modify `DiscoveryCard.tsx`, `PassThePhone.tsx`, `InviteLinkDialog.tsx`, `QuickFindModal.tsx` or `NonCookingDaySheet.tsx`. They share only tokens, `button.tsx`, `RecipeThumb.tsx`, `PivotSheetShell.tsx` and, below 375 CSS px, `PlanningDayChooser.tsx`.

    | Component                                                              | Panels                                  |
    | ---------------------------------------------------------------------- | --------------------------------------- |
    | `HostingSetupSheet.tsx`                                                | host §2A                                |
    | `HostingPastGuestsSheet.tsx`                                           | host §2C                                |
    | `HostingOverviewSheet.tsx` (tally, At the table, Dietary restrictions) | host §3A, §3D                           |
    | `HostingFamilyVoteSheet.tsx` (with who's-voting picker)                | host §3B                                |
    | `HostingChooseWinnerDialog.tsx` (confirm + Menu's in card)             | host §3C                                |
    | `HostingGuestInviteDialog.tsx`                                         | host §4A                                |
    | `HostingFindDateSheet.tsx` (grid ≥ 375 px, list below)                 | host §4B                                |
    | `HostingCancelConfirmDialog.tsx`                                       | host §4C                                |
    | `HostingDietaryRestrictionsField.tsx` (optional free text)             | guest §2A, §3A, §3B, §4A; host §2A, §3D |
    | `HostingGuestShell.tsx` (frame, EN\|FR, loading/error/empty)           | guest §1A, §1B                          |
    | `HostingWelcomeCard.tsx` (short text-only, no photo)                   | guest §1A                               |
    | `HostingVoteCard.tsx` (identical for guests & family; no cook time)    | guest §1C, §3C; host §3B                |
    | `HostingVoteReview.tsx` (wrap-up, review, new dishes)                  | guest §2A, §2B                          |
    | `HostingPassThePhone.tsx` (chooser, plus-one, curtain, dock)           | guest §3A–§3C                           |
    | `HostingMenuRevealCard.tsx`                                            | guest §4A                               |
    | `HostingExpiredCard.tsx`                                               | guest §4B                               |

    Edits to existing files are bounded to these exact seams:
    - **Planner / shared plan model:** `pwa/src/lib/planner/{supperPlan.ts,plannerOverlay.ts,slotAssignment.ts}`, `pwa/src/testing/builders.ts`, `pwa/src/store/weekStore.ts`, `pwa/src/hooks/useScheduleStream.ts`, `pwa/src/components/planner/{PlanningPivotSheet.tsx,usePlannerDrag.ts,useSupperServingsEditor.tsx}`, `pwa/src/app/(app)/planner/_components/{PlannerDayCard.tsx,PlannerDayMealBody.tsx,PlannerOverlays.tsx,usePlannerCalendarAndQuery.ts,usePlannerSlotActions.ts}`.
    - **Home:** `pwa/src/components/home/{TonightMenuCard.tsx,HomeCommandCenter.tsx,SkipRecoveryDialog.tsx,TonightPivotCard.tsx}`, `pwa/src/components/home/command-center/{useTonightRecoveryFlow.ts,HomeCommandOverlays.tsx}`.
    - **Recipes / day chooser:** `pwa/src/components/recipes/{PlanningDayChooser.tsx,addOrReplace.ts}`, `pwa/src/app/(app)/recipes/experience/{RecipesExperience.tsx,useRecipesUrlPlanningContext.ts,useRecipesPlanningTarget.ts,RecipesToolbarAndSearch.tsx,recipesSearchHelpers.ts,useRecipesSlotAssignment.ts}`.
    - **Auth / routing / locale:** `pwa/src/proxy.ts` (Stage 1 + Stage 2), `pwa/src/components/identity/IdentityValidator.tsx`, `pwa/src/components/common/LocaleProvider.tsx`, `pwa/src/locales/index.ts`, `pwa/next.config.js`, `pwa/public/sw.js` (verify no `/hosting` caching).
    - **API:** `ScheduleService` (`ScheduleService.cs`, `ScheduleService.Dishes.cs`, `ScheduleService.Tomorrow.cs`, `ScheduleService.Defer.cs`), `SupperServingsService.cs`, `FamilyService.cs`, `RecipeLifecycleService.cs`, `RecipeController.cs`, `RecipePurgeService.cs`, `IScheduleEventPublisher` / `SseEventPublisher.cs`, `RecoveryBoundaryMiddleware.cs`, `RecoverySnapshotService` (`RecoverySnapshotService.cs`, `.Demo.cs`, `.Restore.cs`, `.VocabularyRestore.cs`), `Program.cs` (Serilog masking + CORS `Retry-After`), `ErrorHandlingMiddleware.cs` (token masking).

16. **Dietary restrictions are one free-text note per participant.** Stored in `document` on each participant (≤ 200 Unicode scalar values) with `dietaryRestrictionsUpdatedAt`. Setup prefills household members from `GET /api/hosting/setup-defaults` (most recent other occasion by `familyMemberId`) and brought-back guests from the recalled participant, labelled `From <Title>`. The household sees each person's note by name in `Dietary restrictions`; a participant sees only their own (editable on wrap-up and Menu Reveal until supper passes; never asked on the welcome card); no other guest response carries them. No interpretation or dish matching; no household health profile.

17. **Deadlock-free write coordination; guests never see conflicts.** `HostingWriteCoordinator` enforces a single DB lock order compatible with `SupperServingsService.BeginAsync` and Neon (no outer in-process `SemaphoreSlim` on schedule-touching writes, avoiding AB-BA cross-runtime deadlocks when `FamilyService.DeleteFamilyMember` holds Postgres `LOCK TABLE` and resyncs hosting):
    - **Schedule/portions-touching writes** (`create`, guest add/remove, toggle member, `plus-one`, `choose`, `change-dish`, `date`, `cancel`, `FamilyService.DeleteFamilyMember`, `RecipeLifecycleService.SoftDeleteRecipe`): acquire `SupperServingsService.BeginAsync(db, ct)` FIRST, then `SELECT ... FROM hosting_occasions WHERE id = @id FOR UPDATE` (ordered by `id` if multiple), then `ScheduleRevisionClock.BumpAsync(db, ct)` as the final SQL statement before commit.
    - **Occasion-only writes** (`votes`, `dietary-restrictions`, `candidates`, `PATCH` title, `firstOpenedAt`, `issuedForDate`): `BeginTransactionAsync` → `SELECT ... FROM hosting_occasions WHERE id = @id FOR UPDATE` → `ScheduleRevisionClock.BumpAsync(db, ct)` (when schedule-visible) → `CommitAsync` (never acquires `LOCK TABLE`).

    Writes are single intents (never whole-list replaces), each carrying a client `mutationId` persisted in `hosting_mutation_outcomes` for exact replay. Only `choose` and `cancel` carry `expectedStatus`; a mismatch returns `409` and the host's sheet refreshes.

18. **Dishes come from recipe search, one per trip, mirroring Planner's Add a dish.** `+ Add a dish` opens `/recipes?hostingOccasion=<id>&intent=addDish&returnTo=<setup|overview>&weekOffset=<n>&referenceWeekStartDate=<YYYY-MM-DD>` (cannot combine with `addToDay`). Search loads the occasion header (`GET /api/hosting/{id}`) to render the banner `Adding to <Title> · <Day, Mon D>` with `Cancel` (graceful error/back state on 404/409). Selecting a recipe (via `RecipeDetailSheet`, matching `useRecipesSlotAssignment.ts`) calls `POST /{id}/candidates` with a `mutationId` (idempotent on re-add) and returns to the originating Planner week and sheet (`setup` or `overview`); `Cancel` returns unchanged. Search adds no tags, filters or counts; shortlisted recipes are not treated as planned, while the Chosen winner shows `Planned for <day>`. Removal (`DELETE /{id}/candidates/{recipeId}`, with vote-count confirmation) lives on Setup's dish rows. A `409` (Chosen or Cancelled) shows a locked message and `Back to hosting` (Overview if Chosen, Planner if Cancelled).

## Data Shapes

All `/api/hosting/*` and `/api/hosting/guest/*` JSON responses use `SuccessWrappingFilter` `{ data: T }` (every C# DTO name ends in `Dto`, never `Response`/`ResponseDto`).

**`hosting_occasions.document` (`schemaVersion: 1`)**

| Field           | Type                                                | Notes                                                                      |
| --------------- | --------------------------------------------------- | -------------------------------------------------------------------------- |
| `schemaVersion` | int                                                 | `1`                                                                        |
| `title`         | string                                              | optional, 0–80 Unicode scalars, trimmed (`""` displays as `We're hosting`) |
| `shortlist`     | `[{ recipeId, addedAt }]`                           | insertion order; soft-deleted recipes dropped on read                      |
| `participants`  | `[Participant]`                                     | see below                                                                  |
| `votes`         | `{ participantId: { recipeId: "like" \| "pass" } }` | one value per pair                                                         |

**`Participant`**

| Field                          | Type                 | Notes                                                                                                                            |
| ------------------------------ | -------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `id`                           | uuid                 |                                                                                                                                  |
| `kind`                         | `household \| guest` |                                                                                                                                  |
| `familyMemberId`               | uuid?                | household only; deleted members dropped on read; `displayName` read live from `family_members.name`                              |
| `name`                         | string               | guest name rule (guests); fallback for household                                                                                 |
| `included`                     | boolean              | household toggle (`false` deactivates scoped link)                                                                               |
| `addedBy`                      | uuid?                | plus-one's creating root owner participant                                                                                       |
| `active`                       | boolean              | `false` once removed (link not active)                                                                                           |
| `tokenVersion`                 | int                  | all participants (starts at `1`; bumped on rotation)                                                                             |
| `firstOpenedAt`                | timestamp?           | first successful scoped link read                                                                                                |
| `issuedForDate`                | date?                | stamped once on first link issuance or first scoped link open                                                                    |
| `completedAt`                  | timestamp?           | stamped once when participant first votes on all current shortlist dishes (distinguishes mid-voting from new dishes added later) |
| `dietaryRestrictions`          | string?              | ≤ 200 Unicode scalars                                                                                                            |
| `dietaryRestrictionsUpdatedAt` | timestamp?           |                                                                                                                                  |

**Guest `GET /api/hosting/guest/{token}` (`HostingGuestViewDto`)**: `state` (`voting | menuReveal | expired`), `expiredReason` (`supperPassed | cancelled | notActive` | null), `occasion` (`title`, `supperDate`, `dateChanged`), `me` (`name`, `dietaryRestrictions`, `hasVoted`, `hasCompletedOnce`), `dishes[]` (`recipeId`, `title`, `description`, `heroUrl`, `ingredientLines[]`, `myVote`), `newDishIds[]` (unvoted dish IDs added after `completedAt`), `otherGuests[]` (`participantId`, `name`, `voted` — external guests only, never household members), `menu` (`recipeId`, `title`, `description`, `heroUrl`, `ingredientLines[]` when `menuReveal`).

**Handoff `POST /handoff` & `POST /plus-ones` (`HostingHandoffGrantDto`)**: `grant` (HMAC-signed `h_...`), `expiresAtUtc`, `targetParticipantId`, `targetName`, `hasDietaryRestrictions` (boolean only, never the text), `unvotedRecipeIds[]`.

**Household `GET /api/hosting/{id}` (`HostingOverviewDto`)**: `id`, `status`, `version`, `title`, `supperDate`, `canShare`, `shortlist[]` (`recipeId`, `title`, `description`, `heroUrl`, `ingredientLines[]`, `voteCount` in shortlist order), `tally[]` (`recipeId`, `title`, `likes`, `passes` sorted by Likes then shortlist order), `myVotes` (`{ recipeId: "like" | "pass" }` for active member when included), `participants[]` (`id`, `kind`, `familyMemberId`, `displayName`, `status`, `addedByName`, `included`, `dietaryRestrictions`, `dietaryRestrictionsFrom`), `headcount`, `portions`.

**Setup Prefill `GET /api/hosting/setup-defaults` (`HostingSetupDefaultsDto`)**: `members[]` (`familyMemberId`, `displayName`, `dietaryRestrictions`, `dietaryRestrictionsFrom`).

**Past Guests `GET /api/hosting/past-guests?q=&excludeOccasionId=` (`HostingPastGuestsDto`)**: `occasions[]` (`occasionId`, `title`, `supperDate`, `guestCount`, `guests[]`: `{ name, dietaryRestrictions }`).

**Schedule (`HostingPlanDto` in `SupperPlanDto`)**: `kind: "hosting"`, `occasionId`, `title`, `status` (`open | chosen`), `votedCount`, `voterCount`, `headcount`, and `dishes` (`SupperDishDto[]`, headline first) when Chosen.

**SSE (`HostingUpdatedEvent`)**: `type: "hosting_updated"`, `occasionId`, `supperDate`, `weekStartDate`, `revision` (persisted household schedule revision, or `null` when unchanged), `occasionVersion`.

## Contract Outline

New partials `specs/openapi/paths/hosting.yaml` + `specs/openapi/schemas/hosting.yaml` (registered in `specs/openapi/manifest.yaml`). Every POST/PUT/PATCH write body carries `mutationId`; `DELETE` operations are naturally idempotent (optional `X-Mutation-Id` header or no body for Kiota compatibility).

- **Household (`/api/hosting`, household auth):**
  - `GET /setup-defaults` → `HostingSetupDefaultsDto` (remembered household dietary restrictions before creation)
  - `GET /past-guests?q=&excludeOccasionId=` → `HostingPastGuestsDto` (read-only, up to 50)
  - `POST /` create (`supperDate`, `title?`, `excludedFamilyMemberIds?`, `guests?: [{ name, dietaryRestrictions? }]`, `memberDietaryRestrictions?`, `mutationId`) → `HostingOverviewDto`
  - `GET /{id}` → `HostingOverviewDto`
  - `PATCH /{id}` title or household member include toggle (single intents + `mutationId`)
  - `POST /{id}/participants` (`name`, `dietaryRestrictions?`, `mutationId`), `DELETE /{id}/participants/{pid}`
  - `PUT /{id}/participants/{pid}/dietary-restrictions` (`dietaryRestrictions`, `mutationId`)
  - `POST /{id}/candidates` (`recipeId`, `mutationId`), `DELETE /{id}/candidates/{recipeId}` (Open only; `409` when Chosen/Cancelled)
  - `GET /{id}/votes?participantId={pid}` (read active or picked household member's own votes for `HostingFamilyVoteSheet` review) & `POST /{id}/votes` (`participantId`, `recipeId`, `vote`, `mutationId`)
  - `POST /{id}/choose` (`recipeId`, `expectedStatus`, `mutationId`)
  - `PUT /{id}/dish` (`recipeId`, `mutationId`; Chosen only — `Change dish` / `Cook something else` via `SupperDishes.SetHeadlineAsync`)
  - `POST /{id}/date` (`date`, `displaced?: { action: "tomorrow" | "next_week" | "drop", expectedPlanToken?, cookedDisposition?: "reset" | "preserve" }`, `mutationId`) → `{ overview, displacedDestinationDate? }`; `409` (`TARGET_DATE_OCCUPIED` / `TARGET_DATE_HAS_OCCASION`)
  - `POST /{id}/cancel` (`expectedStatus`, `dishDisposition?: "keep" | "clear"`, `mutationId`)
  - `POST /{id}/participants/{pid}/link` (recomputed deterministically for household member or guest; stamps `issuedForDate` once; upserts `hosting_guest_tokens`)
- **Guest (`/api/hosting/guest/{token}`, `[AllowAnonymous]`, token or `X-Hosting-Grant`):**
  - `GET` → `200` `HostingGuestViewDto` for any token state (unknown/inactive → `expired` / `notActive`); stamps `firstOpenedAt` & `issuedForDate` once if missing
  - `PUT /votes/{recipeId}` (owner token or `X-Hosting-Grant`; `vote`, `mutationId`): `409` Chosen, `410` expired/cancelled/notActive, `404` unknown dish
  - `PUT /dietary-restrictions` (owner token while Open or Chosen, or `X-Hosting-Grant` when target has none: else `409`; `410` expired/cancelled/notActive)
  - `POST /handoff` (owner token only; `403`/`409` with grant; `participantId`, `mutationId`) → `HostingHandoffGrantDto`; `409` for Voted target or household member
  - `POST /plus-ones` (owner token only; `403`/`409` with grant; `name`, `dietaryRestrictions?`, `mutationId`) → `HostingHandoffGrantDto`; `400` invalid, `409` duplicate, `429` throttled (`Retry-After`)
  - Writes send `X-Demo-Generation` captured from `GET`; `412` triggers a clean invitation reload. Document `412` and `503` in `hosting.yaml`.
- **Schedule (`specs/openapi/schemas/schedule.yaml`):** `HostingPlanDto` (`kind: "hosting"`) in `SupperPlanDto` (propagates to `GET /api/bootstrap`, `GET /api/schedule`, SSE `connected` / `slot_updated` / `week_updated`). Update `MoveScheduleDto` descriptions for anchored-date skipping and hosting-day immovability.
- **SSE (`specs/openapi/schemas/sse-stream-events.yaml`):** `HostingUpdatedEvent`.

## First Observable Slice

Create an occasion with 2 dishes and one guest, copy the guest's link from the Overview, and cast one blind vote on `/hosting/[token]` without `h_access`. This touches the contract, generated client, `supperPlan.ts`/`weekStore.ts` `hosting` kind, the 3-table migration, `HostingService` / `HostingWriteCoordinator` / `HostingController`, the `hosting` supper entry, mocks, the pivot seam, Setup, Overview (At the table + Invite), `hosting-guest.ts`, the guest shell and the voting card.

## State, Concurrency, SSE and Recovery

- All occasion writes go through `HostingWriteCoordinator` (decision 17) and check `hosting_mutation_outcomes` for `mutationId` replays before mutating or incrementing throttles. Votes are map entries, so double-taps and retries never double count.
- The guest page applies Like/Pass optimistically, queues writes in page memory and retries with the same `mutationId`; it shows `Saving your picks… we'll keep trying` only after a sustained failure. `409` renders Menu Reveal, `410` / `404` render the expired card, `412` reloads the invitation.
- Schedule-visible commits call `ScheduleRevisionClock.BumpAsync(db, ct)` as the final SQL statement before `CommitAsync()`.
- **Lock-free SSE:** `IScheduleEventPublisher` adds `PublishHostingUpdatedAsync` and `PublishWeekUpdatedWithoutVotingRefreshAsync` (or `refreshVotingSession: false`), broadcasting directly via `SseConnectionManager.BroadcastAsync` with explicit camelCase anonymous objects and **never** calling `VotingSession.RefreshAfterMutationAsync` / `VotingBoundary.BeginAsync`. Every hosting commit emits `hosting_updated` post-commit; schedule-visible changes also emit `week_updated`. Publish failure logs a warning and keeps the commit.
- **Deletions & healing:** `RecipeLifecycleService.SoftDeleteRecipe` acquires `SupperServingsService.BeginAsync` so it cannot race `Choose`. Deleted shortlist recipes leave voting and tally on read (guarding vacuous `Voted` at 0 dishes). `FamilyService.DeleteFamilyMember` updates upcoming hosting occasions, resyncs portions, enlists affected weeks, bumps `ScheduleRevisionClock`, and publishes `hosting_updated` + `week_updated` even when `usualPortions` is `explicit`. Chosen headline/side delete conflicts return structured occasion metadata and the exact headline vs side message.
- **`RecoverySnapshotService`:** Registers `hosting_occasions`, `hosting_guest_tokens`, and `hosting_mutation_outcomes` in FK order in `Tables`, `DemoClearTables`, and `CurrentDemoDispositions` (`"clear"`), while preserving compatibility with legacy v1–v4 snapshots in `RecoverySnapshotService.VocabularyRestore.cs` / `Restore.cs` (pre-clearing hosting tables during legacy restores without expecting them in v1–v4 archives).
- **Neon PostgreSQL operational notes:** `ConnectionStringHelper.cs` strips query parameters (`?sslmode=require&options=endpoint=...`) on `postgres://` URIs — Neon deployments must use ADO.NET connection strings (or preserve URI query params). Because `RecoveryBoundary.cs` uses session-level `pg_advisory_lock`, Neon connections must use the direct endpoint or session pooling (not PgBouncer transaction pooling). `HostingWriteCoordinator`'s `FOR UPDATE` locks are transaction-scoped and safe on both.

## Compatibility, Rollout and Reversal

Built directly on archived `unify-supper-plan-model` and `supper-dishes`. All schedule and Home additions use the new `hosting` supper-plan kind; dates without occasions behave as before, except that Tomorrow chains now skip anchored dates (non-cooking, Mystery, hosting) instead of shifting them. The migration is additive (3 tables); reversible by dropping them and their hosting entries before production use.

## Risks and Deferrable Questions

- **Leaked or forwarded link**: can vote as that participant and (for external guests) add plus-ones. Mitigated by per-participant revocation/toggle-off, the 12/min throttle keyed to the root link, vote-only stateless grants, live `+1 via` visibility and expiry after supper.
- **Shared family tablet**: scoped links never set `h_access` and use `hosting-guest.ts` (`credentials: 'omit'`) + isolated `hosting-locale`; grants are memory-only and expire after 30 minutes.
- **Dietary-restrictions notes**: free text can contain health information. Visible only to the household and the author, removed with the guest, kept only with occasions in backups and cleared on Demo reset. The app never interprets them.
- **Changed Tomorrow behaviour**: households used to non-cooking days shifting with a Tomorrow chain will now see them stay put; the confirmation names the actual landing date.
- **Deferred**: push or email notification when everyone has voted; deleting past hosting from history; any matching of dietary restrictions against dishes; `ManagementBackupService` JSON file export of occasions (exact PostgreSQL snapshots via `RecoverySnapshotService` cover full backup/restore).
