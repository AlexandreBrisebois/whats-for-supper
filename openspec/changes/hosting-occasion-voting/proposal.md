# Proposal

## Why

Planning a special evening, such as a birthday or holiday supper with extended family or friends, currently leaves households with two poor options. They either choose alone, or send the permanent `/invite` link, which writes a 1-year `h_access` cookie and exposes the whole recipe library, groceries and settings. Weekly voting is global (one active round, convergence clears weekly votes), so it doesn't fit a single evening planned weeks ahead with a host-curated shortlist. Households that host several times a year also shouldn't have to retype the same dozen guest names each time.

## Outcome and Scope

A household can host a single-evening recipe vote from any future Planner date (`+ Plan supper` → `We're hosting`). They build a dish shortlist from scratch, choose which household members take part, add guests (or bring them back from a past supper), and share a personal scoped link with each guest. Guests vote blind with Like/Pass, can check ingredients, and can pass the phone to another guest or a plus-one, without household access. When the host picks the dish, the occasion becomes **Menu's in!**, the same phrase the family already sees when their weekly votes match. Guests then see a read-only Menu Reveal until the supper date passes.

```text
END-TO-END JOURNEY
===========================================================================

1. TRIGGER (Planner)
   Future date -> [+ Plan supper] -> [We're hosting]   (peer of Other plans)

2. SETUP (any household member)
   Title, dishes from scratch, family toggles, guest names
   [Bring back guests from a past supper] -> tick list
   Save -> Overview (all invite links live here; need >= 2 dishes)
   Portions follow headcount until edited by hand ("Follow guest count")

3. INVITE & VOTE
   Per-guest link -> welcome card -> blind Like/Pass + Ingredients
   No h_access, no passphrase, EN|FR switch, no household nav
   Wrap-up -> Review & edit -> Pass the phone (vote-only, plus-ones)
   Household members vote in-app; Overview shows tally + At the table

4. TABLE'S SET
   Choose -> confirm -> "Menu's in!" card; Planner badge "Menu's in"
   Guests see Menu Reveal; guests/links/portions stay live; no reopen
   Moves (drag, Tomorrow, Next Week, Change date) carry the occasion
   Cancel asks keep-dish or clear-day; links expire after supper
```

### Boundaries and Exclusions

- **Single evening**: occasions are anchored to one civil date and isolated from the weekly round, convergence and `weekly-household-interest`.
- **From-scratch shortlist**: not derived from the Discovery queue.
- **Recipe-free plans stay recipe-free**: `We're hosting` is a peer of `Other plans`, which stays recipe-free.
- **No contact list**: repeat guests come from past occasions, not an address book.
- **No caps on dishes or guests**: only a plus-one creation throttle (12/min per link) as an abuse guard.
- **No LAN/HTTPS banners in the invite dialog**: reachability guidance lives in `docs/user-guide.md`.
- **Deferred**: notifications when everyone has voted; deleting past suppers.

## What Changes

- **Planner**:
  - `We're hosting` peer in `pwa/src/components/planner/PlanningPivotSheet.tsx`, with a hosting-safe option set on hosting days (`Manage occasion`, `Change dish`, `Change date`, `Cancel occasion`; no `Remove recipe`).
  - Day card states: Open, `Menu's in`, and past `no menu set`.
  - Portions `Synced from <Title>` and `Set by hand · Follow guest count`.
  - Drop onto an Open-occasion date swaps it.
- **Hosting sheets** (new, under `pwa/src/components/hosting/`):
  - Setup without links, shortlist picker, past-supper guest recall.
  - Overview with tally and the `At the table` list (status and invite links).
  - In-app family vote; choose-winner confirmation and `Menu's in!` card.
  - Invite dialog, Change date, cancel dialog (keep the dish or clear the day for Chosen occasions).
- **Guest route `/hosting/[token]`**:
  - Minimal frame with `EN | FR` (browser language default) and a one-time welcome card.
  - Loading, error and empty states; blind ballot with Ingredients peek; wrap-up, review/edit and a new-dish prompt.
  - Vote-only Pass the phone with plus-ones, curtain and `Back to <Owner>` dock.
  - `Menu's in!` Menu Reveal (with a date-changed note) and three expired states.
- **Movement**: drag swap, Move to Tomorrow, Save for Next Week and cooked defer carry the occasion. Home Tonight hides `Just Drop Tonight` and `Not cooking tonight` on a hosting day.
- **Portions**: headcount sync with a manual override and an explicit way back.
- **User guide**: the hosting workflow and HTTPS reachability for remote guest links.

Hosting components visually mirror `DiscoveryCard.tsx`, `PassThePhone.tsx` and `InviteLinkDialog.tsx` but do not import or modify them.

## Capabilities

### New Capabilities

- `hosting-occasion-voting`: occasion lifecycle (Open → Chosen → Cancelled, derived expiry), shortlist, participants and guests, past-supper recall, scoped links and sharing gate, guest frame and language, blind ballots, review, Pass the phone and plus-ones (throttled), in-app family voting, Overview, winner confirmation and Menu's in, Menu Reveal, Change date, cancellation outcomes and expiry.

### Modified Capabilities

- `household-identity`: exempt `/hosting/*` and `/api/hosting/guest/*` from household authentication without granting it, and leave `<AppShellBootstrap>` / `/api/bootstrap` / `/api/stream` unmounted on guest routes.
- `household-live-updates`: emit lock-free post-commit `hosting_updated` SSE events and advance monotonic schedule `revision` on schedule-visible hosting mutations.
- `meal-planning`: `We're hosting` pivot peer, hosting-day pivot options, Planner day card states, Home Tonight occasion display.
- `meal-rescheduling`: occasions move with their supper slot through swap, Tomorrow and defer.
- `tonight-meal-decisions`: hosting-day limits on Home recovery choices.
- `supper-servings`: headcount sync, manual override, `Follow guest count`.

## Impact

- **Contracts and generated client**:
  - New `specs/openapi/paths/hosting.yaml` and `specs/openapi/schemas/hosting.yaml` (registered in `specs/openapi/manifest.yaml`).
  - Optional `hostingOccasion` on `ScheduleDayDto` (`specs/openapi/schemas/schedule.yaml`), automatically surfaced on Planner (`GET /api/schedule`), Home Tonight (`GET /api/bootstrap` `currentWeek`), and SSE `connected` / `slot_updated` (there is no separate Home Today endpoint or `todayStore`).
  - New `HostingUpdatedEvent` (`type: "hosting_updated"`) in `specs/openapi/schemas/sse-stream-events.yaml`.
  - Occasion-carrying rules in the `POST /api/schedule/move` description.
  - Regenerated client under `pwa/src/lib/api/generated/`.
- **Backend (`api/src/RecipeApi/`)**:
  - Four new tables in `api/database/schema.sql` (DDL-only for `psqldef`) and `api/database/compatibility.sql` (additive upgrade DDL), plus `RecoverySnapshotService` table registration.
  - `HostingService` and `HostingController`.
  - Changes to `ScheduleService` movement and assignment, and `SupperServingsService` sync, calling `ScheduleRevisionClock.BumpAsync` as the final SQL statement before commit on schedule-visible mutations.
  - Plus-one throttle; lock-free post-commit SSE `hosting_updated` / `week_updated`.
- **Frontend (`pwa/src/`)**:
  - The `/hosting` public path in `proxy.ts` and the guest route `/hosting/[token]` outside `(app)` (so `<AppShellBootstrap>` and `useScheduleStream()` never mount on guest pages).
  - Hosting components, `pwa/src/store/weekStore.ts` (`UILocalScheduleDay`, `pinnedCurrentWeek`, `selectTodayState`), `pwa/src/hooks/useScheduleStream.ts` (`hosting_updated` dispatch), and the seams listed in `design.md`.
  - Hosting locale strings (EN/FR), reusing `discovery.menuIsIn` and `navigation.menuReady`.
- **Mocks and tests**: stateful handlers in `pwa/e2e/mock-api.ts`, API integration tests, PWA unit tests, Playwright E2E, AA/AAA checks.
- **Design**: the three hosting SVGs under `docs/design/visual-language/designs/` are updated to the panel map in `design.md`.
- **Documentation**: `docs/user-guide.md`.
