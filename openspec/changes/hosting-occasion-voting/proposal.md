# Proposal

## Why

Planning a special evening, such as a birthday or holiday supper with extended family or friends, currently leaves households with two poor options. They either choose alone, or send the permanent `/invite` link, which writes a 1-year `h_access` cookie and exposes the whole recipe library, groceries and settings. Weekly voting is global (one active round, convergence clears weekly votes), so it doesn't fit a single evening planned weeks ahead with a host-curated shortlist. Households that host several times a year also shouldn't have to retype the same dozen guest names each time, and hosts need to know their guests' dietary restrictions.

## Outcome and Scope

A household can host a single-evening recipe vote from any future Planner date (`+ Plan supper` → `We're hosting`). They build a dish shortlist from scratch, choose which household members take part, add guests (or bring them back from a past supper), and share a personal scoped link with each guest. Guests vote blind with Like/Pass, can check ingredients, can share their dietary restrictions with the hosts, and can pass the phone to another guest or a plus-one, without household access. The household sees an anonymous tally and each person's dietary restrictions. When the household picks the dish, the occasion becomes **Menu's in!**, the same phrase the family already sees when their weekly votes match. Guests then see a read-only Menu Reveal (with editable dietary restrictions until supper passes) until the supper date passes. A hosting day stays on its date unless someone deliberately finds a new one.

```text
END-TO-END JOURNEY
===========================================================================

1. TRIGGER (Planner)
   Future date -> [+ Plan supper] -> [We're hosting]   (peer of Other plans)

2. SETUP (any household member)
   Title, family toggles, guest names
   [+ Add a dish] -> saves, then Recipes (Choosing for <Title>) -> Add to <Title> -> back to Setup
   Dietary restrictions per person (free text, remembered from their last supper)
   [Bring back guests from a past supper] -> tick list (or Forget a name)
   Save -> Overview (all invite links live here; need >= 2 dishes; + Add a dish here too)
   Portions follow headcount until edited by hand ("Follow guest count")

3. INVITE & VOTE
   Per-guest link -> short welcome card
   -> blind Like/Pass swipe cards, as in a Discovery Pass the phone turn;
      saving never interrupts voting
   No h_access, no passphrase, EN|FR switch, no household nav
   Wrap-up ("Any dietary restrictions?") -> Review & edit (with Ingredients) -> Pass the phone (vote-only, plus-ones)
   Household members vote in-app; Overview shows anonymous tally,
   At the table and Dietary restrictions

4. TABLE'S SET
   Choose -> confirm -> "Menu's in!" card; Planner badge "Menu's in"
   Guests see a photo-led Menu Reveal of the headline dish (+ editable dietary restrictions);
   inline Add a late guest (name + optional dietary restrictions); no reopen
   Hosting day is anchored: quick moves of other meals jump over it;
   it moves only via "Find a new date" (or dragging a Chosen day)
   Cancel asks keep-dish or clear-day; links expire after supper
```

### Boundaries and Exclusions

- **Prerequisites**, in order:
  1. `unify-supper-plan-model` introduces an explicit supper-plan `kind` with a dish list across server, contract and PWA.
  2. `supper-dishes` lets a supper hold several dishes.

  This change adds the `hosting` kind on top of both. The winning vote becomes the hosting day's headline dish, and hosts add sides, desserts and drinks with the ordinary dish tools, which feed the grocery list. Guests see only the headline dish.
- **Single evening**: occasions are anchored to one civil date and isolated from the weekly round, convergence and `weekly-household-interest`.
- **From-scratch shortlist**: not derived from the Discovery queue.
- **Recipe-free plans stay recipe-free**: `We're hosting` is a peer of `Other plans`, which stays recipe-free.
- **No contact list**: repeat guests come from past occasions, not an address book.
- **Dietary restrictions are notes, not checks**: one optional free-text field per person, shown as written to the household. No allergen lists, no matching against dishes, no household health profile; hosting surfaces only.
- **Anonymous tally**: the household sees Like and Pass counts, never who picked what.
- **No caps on dishes or guests**: only a plus-one creation throttle (12/min per root link) as an abuse guard.
- **No LAN/HTTPS banners in the invite dialog**: reachability guidance lives in `docs/user-guide.md`.
- **Deferred**: notifications when everyone has voted; deleting past suppers.

## What Changes

- **Planner**:
  - `We're hosting` peer in `PlanningPivotSheet.tsx`, with a hosting-day option set (`Manage occasion`, `Change dish`, `Find a new date`, `Cancel occasion`).
  - Day card states: Open, `Menu's in` (ordinary card layout with drag handle), and past `no menu set`.
  - Portions `Synced from <Title>` and `Set by hand · Follow guest count`.
  - Hosting days are taken: suggestions, Close Voting and direct assignment never place a recipe there; meals can't be dropped onto them.
- **Hosting sheets** (new, under `pwa/src/components/hosting/`):
  - Setup without links, with per-person dietary restrictions, a dish list with remove, and `+ Add a dish` (saves first); past-supper recall with `Forget`.
  - Overview with anonymous tally, `+ Add a dish` (direct, with the hint, when `< 2` dishes), `At the table` (status, invite links, and inline `Add a late guest` with optional dietary restrictions) and `Dietary restrictions`.
  - In-app family vote (with a who's-voting picker on shared devices); choose-winner confirmation and `Menu's in!` card.
  - Invite dialog, `Find a new date` (month grid ≥ 375 px, week list below, with displaced-supper choices), cancel dialog.
- **Guest route `/hosting/[token]`**:
  - Minimal frame with `EN | FR` (browser language default) and a one-time welcome card; dietary restrictions are asked on the wrap-up, after voting.
  - Loading, error and empty states; blind swipe ballot with no extra controls (Ingredients in review); optimistic voting with quiet retries; wrap-up, review/edit and a new-dish prompt.
  - Vote-only Pass the phone with plus-ones, copied from the Discovery kids' turn: curtain, `Back to <Owner>` dock, `Nice picks, <Name>!`, `Return to <Owner>?` and the `Welcome back` toast.
  - Photo-led `Menu's in!` Menu Reveal of the headline dish (with editable dietary restrictions and a date-changed note) and three expired states.
- **Recipes page**: `+ Add a dish` opens it exactly as planning a day does, one dish per trip: the banner `Choosing for <Title> · <Date>` with `Cancel`, and `Add to <Title>` in recipe detail where `Plan for <day>` sits, which returns to the sheet. Recipes is otherwise unchanged (no tags, filters or counts), so dishes are chosen with the full library instead of a separate picker.
- **Movement**: Tomorrow chains skip anchored dates (non-cooking, Mystery and hosting days) and land each recipe on the next free date; this also changes existing behaviour for non-cooking days. Save for Next Week already skips them. Home on a hosting day offers `Cook something else` and `Find a new date`.
- **Portions**: headcount sync with a manual override and an explicit way back; portions move with the occasion.
- **Deletions heal**: deleted shortlist recipes and household members drop out of occasions; the chosen dish stays protected by the existing recycle-bin rule, with a message naming the occasion.
- **User guide**: the hosting workflow, dietary restrictions, and HTTPS reachability for remote guest links.

Guests and voting household members get the same voting experience as a kid's Pass the phone turn in Discovery. Hosting components copy the look and behavior of `DiscoveryCard.tsx`, `PassThePhone.tsx` and `InviteLinkDialog.tsx` but do not import or modify them.

## Capabilities

### New Capabilities

- `hosting-occasion-voting`: occasion lifecycle (Open → Chosen → Cancelled, derived expiry), shortlist, participants and guests, past-supper recall and Forget, dietary restrictions, scoped derived links and sharing gate, guest frame and language, blind ballots with quiet saving, review, Pass the phone with vote-only grants and throttled plus-ones, in-app family vote, anonymous tally, winner confirmation and Menu's in, Menu Reveal, Find a new date, cancellation outcomes, deletion healing and expiry.

### Modified Capabilities

- `household-identity`: exempt `/hosting/*` and `/api/hosting/guest/*` from household authentication without granting it; keep member identity recovery and household language off guest routes.
- `household-live-updates`: emit `hosting_updated` after every hosting commit, plus `revision` and `week_updated` for schedule-visible changes.
- `meal-planning`: `We're hosting` pivot peer, hosting-day pivot options, Planner day card states, hosting days count as taken, Home Tonight display, and `Follow guest count` in Portions.
- `meal-rescheduling`: hosting days are anchored; Tomorrow chains skip anchored dates; dragging a Chosen hosting day.
- `tonight-meal-decisions`: hosting-day Home recovery choices.
- `supper-servings`: headcount sync, manual override, `Follow guest count`, portions moving with an occasion.

## Impact

- **Contracts and generated client**:
  - New `specs/openapi/paths/hosting.yaml` and `specs/openapi/schemas/hosting.yaml` (registered in `specs/openapi/manifest.yaml`), with the `{ data }` envelope and `mutationId` on every write.
  - The `hosting` supper-plan kind in `specs/openapi/schemas/schedule.yaml` (on top of the prerequisite change), surfaced on Planner, Home Tonight (`GET /api/bootstrap` `currentWeek`) and SSE `connected` / `slot_updated`.
  - New `HostingUpdatedEvent` in `specs/openapi/schemas/sse-stream-events.yaml`.
  - Anchored-date rules in the `POST /api/schedule/move` description.
  - Regenerated client under `pwa/src/lib/api/generated/`.
- **Backend (`api/src/RecipeApi/`)**:
  - Two new tables (`hosting_occasions` with a `jsonb` document, `hosting_guest_tokens`) in `api/database/schema.sql` and `api/database/compatibility.sql`, plus `RecoverySnapshotService` registration (Demo clear).
  - `HostingService`, `HostingWriteCoordinator` and `HostingController`; derived guest tokens; token masking in request logs.
  - `ScheduleService` hosting-entry guards and the anchored-date skip in Tomorrow; `SupperServingsService` sync; `FamilyService` portions resync on member deletion; recipe delete conflict message naming the occasion.
  - Lock-free post-commit SSE `hosting_updated` / `week_updated`.
- **Frontend (`pwa/src/`)**:
  - The `/hosting` public path in `proxy.ts`, `IdentityValidator.tsx` and `LocaleProvider.tsx` exemptions, and the guest route `/hosting/[token]` outside `(app)`.
  - Hosting components, `weekStore.ts` (the `hosting` kind), `useScheduleStream.ts` (`hosting_updated`), and the seams listed in `design.md`.
  - Hosting locale strings (EN/FR), reusing `discovery.menuIsIn` and `navigation.menuReady`.
- **Mocks and tests**: stateful handlers in `pwa/e2e/mock-api.ts`, API integration tests (coordinator, healing, anchored moves), PWA unit tests, Playwright E2E, AA/AAA checks.
- **Design**: the three hosting SVGs under `docs/design/visual-language/designs/` are updated to the decided panel map in `design.md`.
- **Documentation**: `docs/user-guide.md`.
