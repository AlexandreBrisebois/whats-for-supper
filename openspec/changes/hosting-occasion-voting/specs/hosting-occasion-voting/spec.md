# Spec Delta

## Purpose

Let households host a single-evening supper vote for a specific date with a from-scratch recipe shortlist, household member toggles, and scoped per-guest invite links that support blind Like/Pass voting, read-only ingredient checks, Pass-the-phone with plus-ones, Menu Reveal, and post-supper expiry without exposing household access.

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

## ADDED Requirements

### Requirement: Create and edit a single-evening hosting occasion on a Planner date

An authorized household member SHALL be able to create and edit a named `We're hosting` occasion on a non-past civil date (`YYYY-MM-DD`) that lacks an assigned recipe, non-cooking plan, or other active occasion. Titles SHALL be trimmed nonblank strings of 1–80 Unicode scalar values.

#### Scenario: Create a named hosting occasion on an empty future date

- **WHEN** a household member opens `+ Plan supper` on an empty future Saturday in Planner, chooses `We're hosting`, and submits the occasion title `Grandma's Birthday`
- **THEN** a hosting occasion is created for that date in open state without assigning a recipe or creating a weekly voting round

#### Scenario: Reject blank or overly long occasion title

- **WHEN** a household member submits a blank title or a trimmed title longer than 80 Unicode scalar values
- **THEN** validation rejects the save without creating or modifying an occasion and preserves editable form input

### Requirement: Isolate hosting occasions from weekly voting and cancel cleanly

Hosting occasions SHALL remain isolated from the household's active weekly `VotingOpen` round, weekly convergence, and `weekly-household-interest` counts. Cancelling an occasion SHALL stop voting, revoke all guest links immediately, and restore the date when no meal is assigned.

#### Scenario: Cancel an active hosting occasion

- **WHEN** a household member cancels an open hosting occasion on a date
- **THEN** the occasion stops accepting votes, its guest links are revoked immediately, and the date returns to an unplanned state

#### Scenario: Active weekly voting round is unaffected

- **WHEN** a household creates, votes on, or closes a hosting occasion while a weekly voting round is open
- **THEN** the weekly round status, weekly votes, and weekly interest counts remain unchanged

### Requirement: Build and maintain the candidate recipe shortlist from scratch

A hosting occasion SHALL start with an empty candidate shortlist that the host builds explicitly by searching and adding ready, undeleted household recipes. While the occasion is open, the host SHALL be able to add or remove candidate recipes; removing a candidate SHALL discard votes for that candidate without deleting the underlying recipe or affecting weekly discovery votes.

#### Scenario: Add recipes to an empty shortlist

- **WHEN** the host searches and adds three ready recipes to `Grandma's Birthday`
- **THEN** the shortlist contains those three recipes in order and no unchosen library recipes are added automatically

#### Scenario: Remove a candidate recipe before winner selection

- **WHEN** the host removes one candidate recipe from an open occasion
- **THEN** remaining guests no longer see that recipe on their ballot and existing votes for other candidates remain intact

### Requirement: Manage household participation and named guests

Upon occasion creation, existing household members SHALL be automatically included as eligible occasion voters and SHALL be individually togglable on or off without altering household membership in Settings. The host SHALL be able to add named external guests (trimmed nonblank display name) and remove guests before or after voting begins. Removing an external guest SHALL immediately revoke that guest's scoped invite link and exclude their ballot from the host tally.

#### Scenario: Toggle a household member out of an evening

- **WHEN** a household member is toggled off from an occasion
- **THEN** that member is excluded from the occasion's active voter count and headcount without being removed from the household

#### Scenario: Remove a guest after inviting

- **WHEN** the host removes guest `Uncle Sam` from the occasion
- **THEN** `Uncle Sam`'s invite link becomes invalid immediately and his votes are excluded from the occasion tally

### Requirement: Issue personalized scoped invite links per guest

For each active external guest on an open hosting occasion, Planner SHALL offer an invite action reusing the Settings Invite dialog pattern (guest name, current-origin URL, Copy, native Share when supported, and dismissal) without extra LAN/HTTPS warning banners.

#### Scenario: Generate and copy a guest's scoped invite link

- **WHEN** the host opens Invite for guest `Grandma` on an open occasion
- **THEN** the dialog displays `Grandma`'s unique scoped link with Copy (and native Share when available) and omits household passphrase or LAN-warning clutter

### Requirement: Scope guest links strictly to one occasion

Each guest invite link SHALL authenticate only that guest's participation on that single occasion and SHALL NOT write `h_access` or grant access to household recipes, groceries, weekly voting, or settings.

#### Scenario: Guest link does not grant household access

- **WHEN** an external visitor opens a valid guest link and subsequently requests `/planner`, `/recipes`, or `/api/family`
- **THEN** no `h_access` cookie is written and household pages and APIs continue to deny access

### Requirement: Present blind Like/Pass ballots with scrubbed ingredient peek

Opening a valid guest link while open SHALL recognize the guest automatically without a passphrase and present candidate cards one at a time using Like/Pass controls. Each card SHALL offer a read-only `Ingredients` peek while scrubbing household notes, ratings, internal IDs, and other voters' votes.

#### Scenario: Guest votes blind with ingredient check

- **WHEN** `Grandma` opens her link, expands `Ingredients` on `Homemade Lasagna`, and taps `Like`
- **THEN** she sees the ingredient list without household notes or ratings, sees no vote counts from other guests or family members, and advances to the next candidate card

### Requirement: Support idempotent ballot resumption and updates

Submitting or changing a guest vote SHALL be idempotent per `(guest, recipe)` so revisiting the link lets the guest resume, review, or update choices cleanly until the host picks a winner.

#### Scenario: Guest revisits link after an interruption

- **WHEN** `Grandma` closes the browser mid-ballot and reopens her scoped link later while voting is open
- **THEN** she resumes without re-entering a name or passphrase and can review or update her ballot

### Requirement: Support scoped Pass-the-phone and on-device plus-one addition

After a guest completes or views their ballot on the scoped guest view, the view SHALL offer `Pass the phone` scoped strictly to that occasion. Activating `Pass the phone` SHALL allow handing the device to another invited external guest or adding a new named plus-one guest on the spot. Adding a plus-one SHALL persist that guest to the occasion's guest list, issue them a scoped voter identity, and start their blind Like/Pass ballot on the same device without exposing household controls.

#### Scenario: Hand the phone to another invited guest

- **WHEN** `Grandma` finishes voting, taps `Pass the phone`, and confirms handing off to `Grandpa`
- **THEN** the view switches to `Grandpa`'s blind ballot for the same occasion without leaving the scoped guest route

#### Scenario: Add a plus-one while passing the phone

- **WHEN** `Grandma` taps `Pass the phone`, enters plus-one `Cousin Alex`, and confirms
- **THEN** `Cousin Alex` is added to the occasion guest list, counted in the occasion headcount, and immediately presented with the blind ballot

### Requirement: Support in-app household voting and host vote breakdown

Included household members SHALL be able to vote Like/Pass on an open occasion directly inside the authenticated app using their active member context. In Planner, household members SHALL see each voter's status and the per-person Like/Pass breakdown across the shortlist so ties or preferences (such as a guest of honor's Like) are clear.

#### Scenario: Host inspects per-person breakdown with a tie

- **WHEN** two candidate recipes both have four Likes in Planner
- **THEN** Planner shows who liked each recipe (for example `Grandma` and three others) so the host can choose the winner deliberately

### Requirement: Choose the winning recipe and preserve occasion title

While a hosting occasion is open, an authorized household member SHALL be able to choose a recipe from the occasion's shortlist (or pick another recipe via Planner replacement) as the winning meal for that date. Choosing the winner SHALL assign that recipe to the target date through the existing meal assignment boundary, close the occasion's voting, and preserve the occasion title for display alongside the assigned meal in Planner and on Home when that date is Today.

#### Scenario: Host picks the winner on the target date

- **WHEN** the host selects `Homemade Lasagna` as the winner for `Grandma's Birthday` on Saturday
- **THEN** Saturday's calendar entry is assigned `Homemade Lasagna`, occasion voting closes, and both Planner and Home (when Saturday is Today) display `Grandma's Birthday` alongside `Homemade Lasagna`

### Requirement: Show Menu Reveal after closing

Once a winning recipe is chosen, opening an active guest's scoped link before expiration SHALL present a warm, read-only Menu Reveal card showing the occasion title, supper date, and chosen recipe title and photo without allowing new votes.

#### Scenario: Guest opens link after winner selection before supper date

- **WHEN** `Grandma` opens her scoped link after `Homemade Lasagna` is chosen and before the day after the supper date
- **THEN** she sees the read-only Menu Reveal card for `Grandma's Birthday` featuring `Homemade Lasagna`

### Requirement: Expire guest links automatically after supper or revocation

Guest links SHALL expire automatically once the deployment-calendar date advances past the supper date (`today > supperDate`), or immediately when the guest is removed or the occasion is cancelled, displaying a clear, calm expired-link message without redirecting to `/welcome`.

#### Scenario: Guest opens link the day after the supper date

- **WHEN** `Grandma` opens her scoped link when deployment-local today is after the supper date
- **THEN** the guest endpoint rejects voting and the page displays a clear expired-invitation message without redirecting to household login

### Requirement: Document remote guest link HTTPS requirements in the user guide

The user guide (`docs/user-guide.md`) SHALL document how `We're hosting` works and explain that remote guest links require an HTTPS-reachable public/tunnel origin rather than a LAN-only or `localhost` address, while on-device `Pass the phone` works locally without remote sharing.

#### Scenario: User guide covers remote guest link reachability

- **WHEN** a self-hoster consults `docs/user-guide.md` for hosting occasions
- **THEN** they find the end-to-end hosting workflow and the HTTPS / remote reachability requirement for guest links
