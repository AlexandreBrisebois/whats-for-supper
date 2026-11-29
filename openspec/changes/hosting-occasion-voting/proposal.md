# Proposal

## Why

What's For Supper helps households choose weekly meals together, but planning a special evening—such as a birthday dinner or holiday meal with extended family or friends—currently forces households into two awkward workarounds: either choosing alone without guest input, or sending a permanent `/invite` link that writes a 1-year `h_access` household cookie and exposes the entire recipe library, grocery list, and settings. Meanwhile, weekly voting is global (only one week owns the active voting round, and closing promotes and clears weekly votes across the whole library), which does not fit a single-evening occasion scheduled weeks in advance with a host-curated shortlist.

## Outcome and Scope

Households can host a single-evening recipe vote directly from any future date in Planner (`+ Plan supper` -> `We're hosting`), curate a recipe shortlist from scratch, manage a guest list with auto-included (togglable) household members, and share personalized, scoped invite links that let guests vote blind with Like/Pass (plus read-only scrubbed ingredient peek and scoped Pass-the-phone) without granting household access.

```text
END-TO-END JOURNEY
===========================================================================

1. TRIGGER (Planner)
   Navigate to target date -> [+ Plan supper] -> [We're hosting]
   (Peer of "Pick a recipe" and "Other plans"; keeps Other plans recipe-free)

2. SETUP (Host)
   - Name the occasion (e.g., "Grandma's Birthday")
   - Build the candidate recipe shortlist from scratch
   - Build the guest list (household members auto-included & togglable)
   - Portions for that date auto-sync to (included family + guests)
     and stay live as guests are added or removed (manual override allowed)

3. INVITE & VOTE (Scoped, Blind, Zero-Friction)
   - Each guest gets a personalized, scoped invite link (Settings Invite UI)
   - Guest taps link -> auto-recognized as themselves, NO h_access cookie,
     NO passphrase, NO access to library / groceries / settings
   - Classic Like / Pass cards (reusing Discovery) + read-only "Ingredients"
     peek for allergies/dietary needs (private household notes/ratings scrubbed)
   - Voting is blind for guests; host sees per-person breakdown in Planner
   - After voting, "Pass the phone" lets another guest or a new plus-one vote
     on the same device (plus-one is added to the guest list & Portions)

4. CLOSE & AFTER-STATE (No Dead Ends)
   - Host picks the winning recipe from Planner -> assigns recipe to that date
   - Occasion title ("Grandma's Birthday") stays visible on Planner & Home
   - Guest link flips to a warm, read-only Menu Reveal card ("We're having X!")
   - Link expires automatically the day after the supper date (or immediately
     if the guest is removed or the occasion is cancelled)
   - Remote-link reachability / HTTPS note documented in the user guide
     (no extra UI clutter in the invite dialog)
```

### Boundaries and Exclusions

- **Single-evening scope**: Occasions are anchored to one civil date (`YYYY-MM-DD`) and stay isolated from the weekly `VotingOpen` round, weekly convergence, and `weekly-household-interest` counts.
- **No pre-cleaned Discovery queue**: The host builds the candidate shortlist from scratch for the occasion rather than filtering/pruning the household's live Discovery queue.
- **No recipe-free conflation**: `We're hosting` sits alongside recipe picking and `Other plans` in the Planner date pivot; `non-cooking-plans` remains strictly recipe-free.
- **No invite-dialog LAN/HTTPS warning clutter**: Self-hosted HTTPS and remote reachability guidance for guest links is documented in `docs/user-guide.md`, not added as extra banners in the guest link dialog.

## What Changes

- **Planner entry & occasion lifecycle**:
  - Add **We're hosting** to the Planner date pivot (`pwa/src/components/planner/PlanningPivotSheet.tsx`) for current/future dates without an assigned recipe or non-cooking plan.
  - Allow the host to create, edit, and cancel a named hosting occasion on that date, curate a candidate recipe shortlist from scratch, toggle which household members are included, and add or remove named guests.
  - Show active hosting status and per-person vote breakdown to household members in Planner, and let the host pick the winning recipe to assign to that date (with occasion title preserved on Planner and Home Tonight cards).
- **Scoped guest access, voting, and Pass-the-phone**:
  - Issue one personalized, scoped capability link per guest (reusing the `pwa/src/components/common/InviteLinkDialog.tsx` pattern) pointing to a dedicated guest route exempted from the `h_access` page gate.
  - Let guests vote blind using classic Like/Pass cards (reusing `pwa/src/components/discovery/DiscoveryCard.tsx`) with a read-only **Ingredients** peek (private household notes and ratings scrubbed).
  - Support scoped **Pass the phone** (reusing `pwa/src/components/discovery/PassThePhone.tsx`) after voting so another invited guest or a newly added plus-one can vote on the same device; adding a plus-one persists that guest to the occasion guest list.
  - Transition guest links to a warm read-only **Menu Reveal** view once a winning recipe is chosen, expiring automatically the day after the supper date or immediately upon guest removal or occasion cancellation.
- **Dated portions synchronization**:
  - Automatically sync the target date's portions baseline with `(included household members + active guests)` as guests or toggles change (including plus-ones added during Pass-the-phone), while preserving explicit manual portion overrides on that date.
- **User documentation**:
  - Document self-hosted HTTPS / remote-link reachability for guest links in `docs/user-guide.md`.

## Capabilities

### New Capabilities

- `hosting-occasion-voting`: Single-evening hosting occasions on a target date, including host setup (occasion title, from-scratch recipe shortlist, guest list, household participation toggles), per-guest scoped invite links, blind Like/Pass voting with scrubbed ingredient peek, scoped Pass-the-phone with plus-one creation, host vote breakdown and winner selection, read-only Menu Reveal, and post-supper or revocation expiry.

### Modified Capabilities

- `household-identity`: Exempt the scoped guest hosting voting page route and dedicated token-authenticated guest endpoints from `h_access` household authentication without granting household access or writing `h_access`.
- `meal-planning`: Expose **We're hosting** as a top-level option on the Planner date pivot and display an occasion title on Planner (and Home Tonight) when an occasion is active or assigned on a date.
- `supper-servings`: Automatically synchronize an active hosting date's portions target with `included household members + active guests` as guests are added or removed, while allowing explicit manual overrides.

## Impact

- **Contracts & Generated Client**: New OpenAPI partial under `specs/openapi/` (registered in `specs/openapi/manifest.yaml`) plus schedule/servings read model additions in `specs/openapi/schemas/schedule.yaml` (occasion summary/title on day snapshots); regenerated Kiota client under `pwa/src/lib/api/generated/`.
- **Backend (`api/src/RecipeApi/`)**: New relational persistence entities/tables in `RecipeDbContext` and PostgreSQL migrations for hosting occasions, shortlist recipes, participants/guests, and occasion votes; new controller and service for host management and scoped guest token endpoints; schedule snapshot projection and `SupperServingsService` integration; SSE publication for household live updates when guests vote or a plus-one joins.
- **Frontend (`pwa/src/`)**: `pwa/src/proxy.ts` public route allowance for the scoped guest route; Planner pivot (`pwa/src/components/planner/PlanningPivotSheet.tsx`), hosting setup/review sheets, Planner/Home occasion title presentation (`pwa/src/components/home/TonightMenuCard.tsx`), and the scoped guest voting/Menu Reveal route reusing `InviteLinkDialog`, `DiscoveryCard`, and `PassThePhone`.
- **Mocks & Tests**: Schema-compliant handlers and builders in `pwa/e2e/mock-api.ts`, API integration tests, PWA unit tests, and Playwright E2E specs.
- **Documentation**: `docs/user-guide.md` section covering hosting occasions and HTTPS/remote-link reachability.
