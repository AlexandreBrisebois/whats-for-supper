# hosting-occasion-voting Specification

## Purpose

Let households host a single-evening supper vote for a specific date. The host builds a recipe shortlist from scratch, chooses which household members take part, and shares a personal link with each guest. Guests vote Like/Pass without anyone seeing their picks, can check ingredients, can share their dietary restrictions with the hosts, can pass the phone to another guest or a plus-one, and see a read-only "Menu's in!" Menu Reveal once the household picks the dish. A hosting day stays on its date unless someone deliberately chooses a new one. Guest links expire after supper and never grant household access.

Design references use panel IDs from two files: `host §` means `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg`, and `guest §` means `docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg`. The end-to-end journeys are in `docs/design/visual-language/designs/hosting-occasion-voting-journeys.svg`.

```text
OCCASION LIFECYCLE
===========================================================================

  [create] --> OPEN --(pick winner)--> CHOSEN ("Menu's in!")
                |                        |
                |                        +-- guests, links, portions, dietary restrictions stay live
                |                        +-- shortlist and votes locked; no reopen
                |                        +-- wrong dish: Change dish (same date)
                |
                +--(cancel)--> CANCELLED <--(cancel: keep dish | clear day)-- CHOSEN
                |
                +--(date passes, no winner)--> shown as "no menu set" (derived)

  The date changes only through "Find a new date" (or dragging a hosting day).
  Quick moves of other meals jump over hosting days.

  Guest link state (derived on every guest read):
    occasion OPEN, guest active, today <= supperDate  -> Voting
    occasion CHOSEN, guest active, today <= supperDate -> Menu Reveal
    today > supperDate                                  -> Expired: supper passed
    occasion CANCELLED                                  -> Expired: cancelled
    guest removed or token unknown                      -> Expired: link not active
```

Terms used below:

- **Occasion**: one hosted supper anchored to one civil date (`supperDate`, `YYYY-MM-DD`) with a title, a dish shortlist, household participants and external guests.
- **Hosting day**: the Planner date that holds an Open or Chosen occasion.
- **Participant**: an included household member or an external guest of one occasion; every included participant has their own scoped vote link, and household members can also vote in-app.
- **External guest**: a named non-household participant (never appears in household membership; eligible for guest Pass the phone). A **plus-one** is an external guest created from another guest's link during Pass the phone.
- **Link owner**: the guest whose token is in the `/hosting/[token]` URL.
- **Borrowed turn**: another guest voting on the link owner's device after Pass the phone.
- **Voted** (participant status): the participant has a Like or Pass recorded for every current shortlist dish. **Opened**: the guest has opened their link at least once but is not Voted. **Not yet**: neither.
- **Guest name rule**: a trimmed display name of 1–60 Unicode scalar values that is unique, case-insensitively, among the occasion's active participants.
- **Dietary restrictions**: an optional free-text note of at most 200 Unicode scalar values in which one participant shares their dietary restrictions for this occasion. The app shows it as written and does not interpret it.

## Requirements

### Requirement: Create a hosting occasion on an unplanned Planner date

An authorized household member SHALL be able to create a `We're hosting` occasion on a non-past civil date with no other occasion. When the date holds a recipe or non-cooking plan, `POST /api/hosting` SHALL reject with `409 DATE_OCCUPIED` (if `displaced` is omitted or `expectedPlanToken` is stale) or atomically resolve the displaced slot (`tomorrow`, `next_week`, or `drop`, with optional `referenceWeekStartDate`).

Design: host §1A, host §2A.

#### Scenario: Create a named hosting occasion on an empty future date

- **WHEN** a household member opens `+ Plan supper` on an empty future Saturday, chooses `We're hosting`, enters `Grandma's Birthday` and saves
- **THEN** an Open occasion exists for that date with no recipe assigned and no weekly voting round created
- **AND** the Overview (host §3A) opens for the new occasion

### Requirement: Normalize hosting titles and allow any household member to manage occasions

Titles SHALL be optional trimmed strings of up to 80 Unicode scalar values; when left blank, the display falls back to `We're hosting`. Any household member SHALL be able to create, edit, pick the winner for, move or cancel an occasion; there is no host-only role.

#### Scenario: Save hosting with a blank name

- **WHEN** a household member leaves `Name` blank and taps `Save`
- **THEN** the hosting entry is saved using `We're hosting` as its fallback display name and the Overview (host §3A) opens

#### Scenario: Reject overly long hosting name

- **WHEN** a household member enters a trimmed name longer than 80 Unicode scalar values and taps `Save`
- **THEN** the save is rejected with the inline message `Keep the name under 80 characters`, no occasion is created or changed, and the entered values stay editable

### Requirement: Keep the Setup sheet free of invite links

The Setup sheet SHALL collect the title, household participation, guest names and dietary restrictions, list the chosen dishes with `+ Add a dish`, and SHALL NOT offer invite links. Guest rows in Setup SHALL show the guest's name, their dietary restrictions and a remove control only. Saving Setup SHALL open the Overview, which owns all invite actions.

Design: host §2A.

#### Scenario: Guest rows in Setup have no invite actions

- **WHEN** a household member adds guests `Grandma` and `Grandpa` in Setup before saving
- **THEN** each guest row shows the name and a remove control, and no invite, copy or share action appears

### Requirement: Isolate hosting occasions from weekly voting

Hosting occasions SHALL NOT read or change the household's weekly voting round, weekly votes, weekly convergence or `weekly-household-interest` counts.

#### Scenario: Active weekly voting round is unaffected

- **WHEN** a household creates an occasion, votes on it, picks its winner or cancels it while a weekly voting round is open
- **THEN** the weekly round status, weekly votes and weekly interest counts are unchanged

### Requirement: Build the candidate shortlist from scratch

An occasion SHALL start empty. While Open, `+ Add a dish` in Setup and the Overview SHALL open recipe search in add-dish mode (`Cancel` returns unchanged; selecting a recipe appends it and returns). In Setup it SHALL save first under `Save`'s name rules (including a blank `Name`). Dishes have no cap, keep insertion order, and Setup dish rows SHALL own removal after confirming cleared vote count.

Design: host §2A, host §3A.

#### Scenario: Add recipes to an empty shortlist

- **WHEN** a member taps `+ Add a dish` in the Overview, selects `Homemade Lasagna` in recipe search, then taps `+ Add a dish` again and selects `Herb Roast Chicken`
- **THEN** the member is returned to the Overview after each selection, and the shortlist lists `Homemade Lasagna` then `Herb Roast Chicken`

#### Scenario: Add a dish from Setup saves the occasion first

- **WHEN** a member enters `Grandma's Birthday` in Setup and taps `+ Add a dish` before saving
- **THEN** the occasion is created with the entered values and recipe search opens in add-dish mode for it
- **AND** selecting a recipe adds it to the shortlist and returns to Setup with the other entries kept

#### Scenario: Add a dish with a blank name

- **WHEN** a member taps `+ Add a dish` in Setup with a blank `Name`
- **THEN** the hosting entry is saved with the fallback name `We're hosting` and recipe search opens in add-dish mode for it

#### Scenario: Remove a dish that has votes

- **WHEN** a member taps remove on `Lemon Berry Tart`, which has 3 votes, in Setup
- **THEN** a confirmation reads `Remove Lemon Berry Tart? 3 votes on it will be cleared.`
- **AND** confirming removes the dish and its 3 votes, leaves votes on other dishes intact, and guests no longer see that dish

#### Scenario: Shortlist is locked once the winner is chosen

- **WHEN** an occasion is Chosen
- **THEN** the shortlist cannot be changed, `+ Add a dish` is not offered, and Setup shows the dishes read-only without remove controls

### Requirement: Choose each dish via recipe search like Planner's Add a dish

Choosing a dish SHALL follow Planner's `+ Add a dish` recipe search flow (`planner-multi-dish-card-suite`). Selecting a recipe in search SHALL add it directly to the shortlist and return to the sheet it came from; `Cancel` SHALL return unchanged. A recipe only on the shortlist SHALL NOT count as planned, and adding it again SHALL keep one copy. Day planning SHALL be unchanged.

Design: host §2A, `planner-multi-dish-card-suite`.

#### Scenario: Cancel leaves the shortlist unchanged

- **WHEN** a member opens recipe search from `+ Add a dish` in the Overview and taps `Cancel`
- **THEN** the Overview opens and the shortlist is unchanged

#### Scenario: A shortlisted recipe is not planned

- **WHEN** `Homemade Lasagna` is on the shortlist and a member opens recipe search in add-dish mode for `Grandma's Birthday`
- **THEN** search shows no tag, filter or count for it, and selecting `Homemade Lasagna` returns to the sheet with `Homemade Lasagna` listed once

#### Scenario: The winner shows as planned

- **WHEN** `Homemade Lasagna` is chosen as the menu for Sat, Dec 19
- **THEN** its recipe detail shows `Planned for <day>` as for any planned day

#### Scenario: Menu set while choosing a dish

- **WHEN** another member sets the menu or cancels the occasion while a member is selecting a dish in recipe search
- **THEN** selecting a recipe shows that the dishes for `<Title>` are locked and `Back to hosting` opens the Overview, or the Planner if the occasion was cancelled

### Requirement: Allow sharing only when there is a real choice

Invite actions SHALL be enabled only while the occasion's shortlist has 2 or more dishes. With fewer than 2 dishes, the Overview SHALL show invite actions disabled alongside the hint `Add at least 2 dishes to share invites` and a direct `+ Add a dish` action that opens recipe search in add-dish mode. Links already shared stay valid if the shortlist later drops below 2; a guest whose voting list has no dishes sees the empty-shortlist state.

Design: host §3A, guest §1B.

#### Scenario: One dish is not enough to share

- **WHEN** an Open occasion has exactly 1 dish
- **THEN** every `Invite link` action in the Overview is disabled, the hint `Add at least 2 dishes to share invites` is shown alongside `+ Add a dish`, and activating `+ Add a dish` opens recipe search in add-dish mode

#### Scenario: Two dishes enable sharing

- **WHEN** a second dish is added
- **THEN** `Invite link` actions become enabled

### Requirement: Manage household participation and named guests

On creation, every household member SHALL be included and togglable without changing household membership. Members SHALL be able to add guests (guest name rule, no limit) and remove them while Open or Chosen. Removing a guest SHALL revoke their link immediately and drop their votes and dietary restrictions. A member added to the household later SHALL NOT join existing occasions automatically.

Design: host §2A, host §3A, host §3D.

#### Scenario: Toggle a household member out of an evening

- **WHEN** household member `Sam` is toggled off
- **THEN** `Sam` is excluded from the occasion's voters and headcount and remains a household member

#### Scenario: Reject an invalid or duplicate guest name

- **WHEN** a member adds a blank guest name, a name longer than 60 Unicode scalar values, or `grandma` when `Grandma` is already a participant
- **THEN** the guest is not added and the inline message reads `Enter a name (1-60 characters)` or `Grandma is already on the list`, respectively

#### Scenario: Remove a guest after inviting

- **WHEN** a member removes guest `Uncle Sam`
- **THEN** `Uncle Sam`'s link immediately shows the link-not-active expired state and his votes no longer count in the tally

#### Scenario: New household member does not join existing occasions

- **WHEN** a new household member `Leo` is added while `Grandma's Birthday` is Open
- **THEN** `Leo` is not a participant and the headcount is unchanged until a member includes `Leo` in Setup

### Requirement: Bring back past guests

Setup SHALL offer `Bring back past guests`: up to 50 past hosting dates (cancelled included), newest first, searchable by title, with date and guest count. Tapping a past hosting row SHALL open its guests' names directly in a grouped list with checkboxes (all ticked by default) and remembered dietary restrictions shown beneath each name, to untick before adding. Names already on this hosting and plus-ones who never voted on a cancelled hosting SHALL be omitted.

Design: host §2C.

#### Scenario: No past hosting

- **WHEN** the household has no past hosting
- **THEN** the past-hosting list shows `No past hosting yet` and the guest name field remains available

#### Scenario: Unvoted plus-one from cancelled hosting

- **WHEN** `Cousin Alex` was added as a plus-one to a cancelled hosting and never voted
- **THEN** `Cousin Alex` is not offered from that hosting

### Requirement: Add brought-back guests as new invitations without a contact list

Each brought-back name SHALL become a new external guest with a new link and the dietary restrictions remembered with that name; links from past hosting SHALL stay expired. The app SHALL NOT keep a contact list separate from past hosting.

Design: host §2C.

#### Scenario: Re-invite last Christmas's guests except one

- **WHEN** a member opens `Bring back past guests`, taps `Christmas Eve` (12 guests), unticks `Uncle Sam` and confirms
- **THEN** 11 new external guests are added to the current hosting with new links, and `Christmas Eve`'s links remain expired

### Requirement: Show an anonymous vote tally in the Overview

The Overview SHALL show the title, date, `<voted> of <voters> voted · <n> portions`, and each dish with its Like and Pass counts, sorted by Likes (ties in shortlist order), without voter names. Before anyone votes it SHALL read `Waiting for votes — share invite links below`. When the active member is included and not Voted, it SHALL show `Vote to help pick the menu`. It SHALL update live as votes arrive.

Design: host §3A, host §3D.

#### Scenario: Tie between two dishes

- **WHEN** `Homemade Lasagna` and `Herb Roast Chicken` both have 4 Likes
- **THEN** both show `4 Likes` with their Pass counts and no names, in shortlist order

### Requirement: Show who is at the table in the Overview

The Overview SHALL list every included participant under `At the table (<n>)` (`Not yet`/`Opened` before `Voted`), with a hint (`<k> haven't voted yet — share their links` or `Everyone has voted — ready to choose`), `+1 via <name>` tags, and a `48×48` `Invite` link button on every row (Garden on `Not yet`/`Opened`, muted on `Voted`, gated by the 2-dish rule). Name collisions with household members SHALL show `<Name> (guest)` / `<Name> (invité)`.

Design: host §3A, host §3D.

#### Scenario: Plus-one appears live

- **WHEN** `Grandma` adds plus-one `Cousin Alex` from her link while the Overview is open on another device
- **THEN** `Cousin Alex` appears in `At the table` tagged `+1 via Grandma` without a manual refresh

### Requirement: Issue personalized scoped invite links

`Invite` SHALL open a dialog for that household member or external guest (`Generating`, then their deterministic scoped vote link with `Copy`, native `Share` when supported, `Link copied!` below, and retry on failure), with no passphrase or LAN/HTTPS warnings. Share text SHALL read `<Name>, help pick the menu for <Title> on <Date>: <link>`. Plus-ones' links SHALL appear here only.

Design: host §4A.

#### Scenario: Copy a guest's scoped link

- **WHEN** a member opens `Invite` for `Grandma`
- **THEN** the dialog shows `Grandma`'s unique scoped link with `Copy` and `Share` (when supported) and no passphrase or LAN warnings

#### Scenario: Share a scoped vote link for a household member

- **WHEN** a member opens `Invite` for included household member `Alex` and `Alex` opens that link
- **THEN** `Alex` votes on the scoped page without requiring or setting household cookies, and those votes sync with `Alex`'s in-app voting and `At the table` status

#### Scenario: The same link every time

- **WHEN** a member opens `Invite` for `Grandma` a second time
- **THEN** the dialog shows the same link as before, and the link already sent keeps working

#### Scenario: Share a plus-one's own link afterwards

- **WHEN** a member opens `Invite` for plus-one `Cousin Alex`
- **THEN** the dialog shows `Cousin Alex`'s own link, which opens `Cousin Alex`'s voting or Menu Reveal

#### Scenario: Link generation fails

- **WHEN** the link request fails
- **THEN** the dialog shows `Could not load <Guest>'s invite link.` with `Try again`, and `Copy` is disabled

### Requirement: Scope guest links strictly to one occasion

Each participant's scoped `/hosting/[token]` link (household member or external guest) SHALL authenticate only that participant's participation in that one occasion and SHALL NOT write `h_access` or grant access to household recipes, groceries, weekly voting, settings or other occasions. Toggling a household member out SHALL immediately deactivate their link. Server request and error logs SHALL NOT record tokens in clear text, and guest pages SHALL send no referrer.

#### Scenario: Guest link does not grant household access

- **WHEN** a visitor opens a valid guest link and then requests `/planner`, `/recipes` or `/api/family`
- **THEN** no `h_access` cookie is written and household pages and APIs still deny access

#### Scenario: Token kept out of logs and referrers

- **WHEN** a guest opens their link and follows an outside link from the page
- **THEN** the server log shows the guest path with the token masked, and the outside site receives no referrer

### Requirement: Frame the guest page and choose its language

The guest route SHALL render without the household navigation, install prompt or member controls. Its header SHALL show the What's For Supper wordmark and an `EN | FR` switch. The initial language SHALL be the device's saved locale if present, otherwise French when the browser language starts with `fr`, otherwise English. Changing the switch SHALL save the choice on that device.

Design: guest §1A.

#### Scenario: French browser on a fresh device

- **WHEN** a guest with browser language `fr-CA` and no saved locale opens their link
- **THEN** the guest page renders in French with `FR` selected

#### Scenario: Guest switches language

- **WHEN** the guest selects `EN`
- **THEN** the page re-renders in English and later visits on that device open in English

### Requirement: Welcome a guest once before voting

On a participant's first visit while the occasion is Open, the page SHALL show a short text-only welcome card (no photo): `Hi <Name>!`, the occasion title and date, `<n> dishes · only you see your picks`, and `Start voting`. It SHALL NOT ask for anything before voting. The welcome card SHALL be skipped once the participant has voted on at least one dish, and SHALL NOT list other guests.

Design: guest §1A.

#### Scenario: First visit shows the welcome card

- **WHEN** `Grandma` opens her link for the first time
- **THEN** she sees the welcome card for `Grandma's Birthday` with `3 dishes · only you see your picks` and `Start voting`

#### Scenario: Returning mid-voting skips the welcome

- **WHEN** `Grandma` reopens her link after voting on 1 of 3 dishes
- **THEN** her voting opens at the first dish she has not voted on

### Requirement: Recover from guest loading, failure and empty shortlist

The guest page SHALL show `Setting the table for you…` while loading, `Couldn't open your invitation right now.` with `Try again` on a network or server failure, and, when the shortlist is empty, `Hi <Guest> — <Title>`, `The host hasn't added any menu choices yet. Check back soon!` and `Refresh dishes`. None of these states SHALL redirect to `/welcome`.

Design: guest §1B.

#### Scenario: Network failure on open

- **WHEN** the guest vote request fails with a network error
- **THEN** the error card with `Try again` is shown and retrying reloads voting

### Requirement: Present blind Like/Pass voting as Discovery voting cards

Open voting SHALL work like a Discovery Pass the phone turn: one dish card at a time with swipe right or ♥ for `Like`, swipe left or ✕ for `Pass`, and no other controls. Each card SHALL show the photo (or fallback), title and description, with `<k> of <n>` above and occasion and date below ✕ and ♥. It SHALL NOT show cook time, ingredients, notes, ratings, instructions, others' dietary restrictions, or votes or counts.

Design: guest §1C.

#### Scenario: Guest swipes blind

- **WHEN** `Grandma` swipes `Homemade Lasagna` to the right
- **THEN** a Like is recorded, she sees no counts from others, and the next dish appears with `2 of 3` above it and `Grandma's Birthday · Sat, Dec 19` under the buttons

#### Scenario: Guest votes without swiping

- **WHEN** `Grandma` taps the ✕ button on `Herb Roast Chicken`
- **THEN** a Pass is recorded and the next dish appears

### Requirement: Make guest votes idempotent and editable until the menu is set

A guest vote SHALL be stored once per (participant, dish) and replaced on change. Until the occasion is Chosen, a guest SHALL be able to resume, review and change votes from their own link.

Design: guest §2A, guest §2B.

#### Scenario: Guest revisits link after an interruption

- **WHEN** `Grandma` closes the browser mid-voting and reopens her link while the occasion is Open
- **THEN** she resumes without entering a name or passphrase and her earlier votes are kept

#### Scenario: Double-tap does not double count

- **WHEN** `Grandma` taps `Like` twice on the same dish over a flaky connection
- **THEN** exactly one Like from `Grandma` is counted for that dish

### Requirement: Save guest actions without interrupting voting

Like and Pass SHALL advance to the next dish immediately while the vote saves in the background. Votes, dietary restrictions and plus-ones SHALL be applied one at a time per occasion, never overwrite another participant's data, and be retried quietly until saved. Only after saving has failed for a while SHALL the page show `Saving your picks… we'll keep trying`. A guest SHALL never be asked to resolve a conflict.

Design: guest §1C, guest §2A.

#### Scenario: Two guests vote at the same moment

- **WHEN** `Grandma` and `Grandpa` vote on the same dish at the same moment from different phones
- **THEN** both votes are saved and neither guest sees an error

#### Scenario: Flaky connection

- **WHEN** `Grandma`'s vote fails to save on the first attempt
- **THEN** her next dish is already shown, the vote is retried in the background, and it is counted once

#### Scenario: Menu set while saving

- **WHEN** a guest's vote arrives after the occasion became Chosen
- **THEN** the page shows the Menu Reveal without an error dialog

### Requirement: Wrap up voting and offer review

After a guest has voted on every dish, the page SHALL show `Thanks, <Guest>!`, `The hosts will pick the menu. Check back on this link to see it.`, `Review & edit my votes`, the dietary restrictions prompt or line, and `Pass the phone`. The review list SHALL show each dish with pressed-state `Like`/`Pass` toggles, a `View ingredients` / `Hide ingredients` disclosure of the recipe's own ingredient lines, and `Done`.

Design: guest §2A, guest §2B.

#### Scenario: Check ingredients from the review list

- **WHEN** `Grandma` taps `View ingredients` on `Homemade Lasagna` in the review list
- **THEN** she sees the recipe's ingredient lines without notes or ratings

#### Scenario: Change a vote from the review list

- **WHEN** `Grandma` opens `Review & edit my votes` and switches `Herb Roast Chicken` from `Pass` to `Like`
- **THEN** the change is saved and the toggle shows `Liked` as pressed

### Requirement: Prompt for dishes added after a guest finished

When dishes were added after a guest finished, the wrap-up SHALL show `<n> new dishes to vote on` (singular `1 new dish to vote on`) with `Vote`, which opens voting on only those dishes.

Design: guest §2A.

#### Scenario: New dish after finishing

- **WHEN** a member adds a fourth dish after `Grandma` finished voting
- **THEN** her wrap-up shows `1 new dish to vote on` and `Vote` opens only that dish

### Requirement: Pass the phone between guests without breaking blind voting

`Pass the phone` SHALL open `Who's voting next?`, listing the occasion's other external guests (never household members). Guests who are not Voted SHALL be selectable; Voted guests SHALL show `Voted ✓` and not be selectable. Reviewing or editing votes SHALL be possible only for the link owner.

Design: guest §3A.

#### Scenario: A guest who already voted cannot be opened

- **WHEN** `Uncle Sam` has voted on every dish and `Grandma` opens the chooser
- **THEN** `Uncle Sam` is shown with `Voted ✓` and cannot be selected

### Requirement: Hand off behind a curtain and return to the link owner

Choosing a guest SHALL show a full-screen curtain `Hand the phone to <Name>` hiding the previous picks, with `Let's go, <Name>!` and `Cancel`, as in the Discovery kids' turn. A borrowed turn SHALL show the dock `<Name>'s turn · ← Back to <Owner>`, SHALL only cast that guest's votes, and SHALL NOT review votes, pass the phone or add plus-ones. The URL SHALL keep the owner's token; the borrowed turn SHALL live in page memory only and end after 30 minutes.

Design: guest §3B, guest §3C.

#### Scenario: Hand the phone to another invited guest

- **WHEN** `Grandma` finishes, taps `Pass the phone`, chooses `Grandpa` and taps `Let's go, Grandpa!`
- **THEN** `Grandpa`'s blind voting opens on the same page and the dock reads `Grandpa's turn · ← Back to Grandma`

#### Scenario: Reload during a handoff

- **WHEN** the page is reloaded while it is `Grandpa`'s turn
- **THEN** the page shows `Grandma`, and `Grandpa`'s already-submitted votes are kept

#### Scenario: Guest removed during a borrowed turn

- **WHEN** a member removes `Grandpa` while it is `Grandpa`'s turn on `Grandma`'s phone
- **THEN** the page returns to `Grandma`'s wrap-up without an error

#### Scenario: Handoff fails

- **WHEN** switching to `Grandpa` fails
- **THEN** the curtain shows `Couldn't switch to Grandpa just now. Grandma is still selected.` with `Try again`, and `Grandma` stays the active voter

### Requirement: End a borrowed turn as in the Discovery kids' turn

After the last dish, a borrowed turn SHALL show `Nice picks, <Name>!` with only the dock. Tapping `← Back to <Owner>` earlier SHALL ask `Return to <Owner>?` (`<Name>'s votes so far are saved.`) with `Back to <Owner>` and `Keep voting`. Returning SHALL show the owner's wrap-up with the toast `Welcome back, <Owner> — <Name>'s votes are saved.`

Design: guest §3C.

#### Scenario: Return to the link owner after a finished turn

- **WHEN** `Grandpa` votes on the last dish, sees `Nice picks, Grandpa!` and taps `← Back to Grandma`
- **THEN** the page shows `Grandma`'s wrap-up with `Welcome back, Grandma — Grandpa's votes are saved.` and `Grandpa`'s picks are hidden

#### Scenario: Leave a borrowed turn early

- **WHEN** someone taps `← Back to Grandma` before `Grandpa` has voted on every dish
- **THEN** the page asks `Return to Grandma?` with `Back to Grandma` and `Keep voting`; choosing `Back to Grandma` returns to `Grandma`'s wrap-up and keeps `Grandpa`'s submitted votes

### Requirement: Add a plus-one from a guest's phone

The chooser SHALL offer `Add a plus-one` with a name field (guest name rule), the optional `Any dietary restrictions?` field and `Add & pass phone to <Name>`. There is no limit on plus-ones. A created plus-one SHALL be added to the guests (tagged `+1 via <Owner>`), counted in headcount, given their own link (shared only by the household), and shown the curtain and then their blind voting.

Design: guest §3A, host §3A.

#### Scenario: Add a plus-one while passing the phone

- **WHEN** `Grandma` enters `Cousin Alex` and taps `Add & pass phone to Cousin Alex`
- **THEN** `Cousin Alex` is added to the guest list and headcount, the curtain `Hand the phone to Cousin Alex` appears, and confirming opens `Cousin Alex`'s voting

#### Scenario: Duplicate plus-one name

- **WHEN** `Grandma` enters `grandpa` while `Grandpa` is already a guest
- **THEN** no guest is created and the field shows `Grandpa is already on the list`

### Requirement: Throttle plus-one creation per link

Plus-ones created from one link owner's root link SHALL be limited to 12 per minute; borrowed-turn grants SHALL NOT be permitted to add plus-ones. Further attempts over the limit SHALL create no guest and show `Slow down — try again in a moment`.

Design: guest §3A.

#### Scenario: Plus-one creation is throttled

- **WHEN** `Grandma`'s link has created 12 plus-ones within the last minute and tries to add another
- **THEN** no guest is created and the page shows `Slow down — try again in a moment`

### Requirement: Let included household members vote in the app

Included household members SHALL vote Like/Pass in-app as their active member with the same voting and review behavior as guests via `Vote to help pick the menu`. The header SHALL show `<Title> · <Date>` above `Help pick the menu`, and `<k> of <n>` above the card (no `Voting as <Name>` or cook time). With no active member, it SHALL ask `Who's voting?` among unvoted included members (auto-picking if one remains) and return to the Overview when done.

Design: host §3B.

#### Scenario: Household member votes from the Overview

- **WHEN** active member `Alex` taps `Vote to help pick the menu` and votes on all dishes
- **THEN** `Alex` shows `Voted` in `At the table` and the Overview is shown again

#### Scenario: Shared tablet with no active member

- **WHEN** no member is selected and `Maya` and `Sam` haven't voted
- **THEN** `Vote to help pick the menu` asks `Who's voting?` with `Maya` and `Sam`

### Requirement: Pick the winning dish with confirmation and a Menu's in moment

On an Open occasion, each tally dish SHALL offer `Choose`, which opens `Set the menu?` naming the dish and occasion, `<n> haven't voted yet` (when n > 0) and `Voting closes; guests will see the menu.`, with `Set the menu` and `Not yet`. A dish outside the shortlist is chosen afterwards with `Change dish`.

Design: host §3A, host §3C.

#### Scenario: Pick the winner with voters outstanding

- **WHEN** a member taps `Choose` on `Homemade Lasagna` while 2 participants have not voted
- **THEN** the confirmation names `Homemade Lasagna` and `Grandma's Birthday` and says `2 haven't voted yet`

#### Scenario: Back out of the pick

- **WHEN** the member taps `Not yet`
- **THEN** nothing is assigned and the occasion stays Open

### Requirement: Set the menu when the winner is confirmed

`Set the menu` SHALL make the dish the hosting day's headline dish, make the occasion Chosen, and show a full `Menu's in!` card with the dish, date and headcount, a quiet hint (`Adding sides or dessert? Plan any recipe for <Day> from Recipes.`), and `Done`. If another member changed the occasion's status meanwhile, the confirmation SHALL refresh and explain what changed instead of applying.

Design: host §3C.

#### Scenario: Confirm the winner

- **WHEN** the member taps `Set the menu`
- **THEN** Saturday is assigned `Homemade Lasagna`, the occasion is Chosen, voting closes, and the `Menu's in!` card is shown

#### Scenario: Another member cancelled first

- **WHEN** a member taps `Set the menu` after another member cancelled the occasion
- **THEN** nothing is assigned and the dialog shows that the occasion was cancelled

### Requirement: Keep guests, links and portions live after the winner is chosen

A Chosen occasion SHALL keep its title, guest list, invite links, dietary restrictions, headcount and portions sync, and SHALL NOT return to Open. Its tally SHALL be read-only. The Overview SHALL keep `Edit`, which opens Setup with the shortlist read-only and title, household toggles, guests and dietary restrictions editable, and an inline `Add a late guest` form accepting the guest's name and optional dietary restrictions.

Design: host §3D.

#### Scenario: Overview after the pick

- **WHEN** a member opens the Overview of a Chosen occasion
- **THEN** the tally is read-only with the chosen dish marked, `At the table` still offers `Invite link`, and `Edit` and `Add a late guest` are available

#### Scenario: Add a late guest after the winner is chosen

- **WHEN** a member adds guest `Aunt May` with optional dietary restrictions `no dairy` via `Add a late guest` on a Chosen occasion
- **THEN** `Aunt May` is added with `no dairy` in `Dietary restrictions`, counted in headcount, and her link opens the Menu Reveal

### Requirement: Show the Menu's in Menu Reveal to guests

When the occasion is Chosen and the guest link is active, the guest page SHALL show the Menu Reveal as a photo-led card: the dish photo with a `Menu's in!` label on it, `We're having <Recipe>!`, the occasion title, the date, `See you at supper!`, `View ingredients`, and, below the card, the link owner's editable dietary restrictions row. It SHALL show the headline dish only; other dishes on the hosting day are not listed.

Design: guest §4A.

#### Scenario: Guest opens link after the winner is chosen

- **WHEN** `Grandma` opens her link after `Homemade Lasagna` is chosen and before the supper date has passed
- **THEN** she sees `Menu's in!` and `We're having Homemade Lasagna!` with no voting controls

#### Scenario: Dish changed after the pick

- **WHEN** a member uses `Change dish` to assign `Garlic Butter Salmon` instead
- **THEN** guests' Menu Reveal shows `Garlic Butter Salmon`

#### Scenario: Hosts add a side and a dessert

- **WHEN** the hosts add `Caesar Salad` and `Tiramisu` to the Chosen hosting day
- **THEN** guests' Menu Reveal still shows only `Homemade Lasagna`, and the sides stay on the Planner and the grocery list

### Requirement: Find a new date for an occasion

`Find a new date` (Overview, hosting-day pivot, Home) SHALL open a picker of non-past dates showing what each holds; another occasion's date SHALL NOT be selectable. A date with a recipe or non-cooking plan SHALL first ask what happens to that supper using the existing displaced-supper choices; cancelling changes nothing. Votes, guests, dietary restrictions, portions, dishes and expiry SHALL move in one commit.

Design: host §4B, guest §4A.

#### Scenario: Move an Open occasion to a free date

- **WHEN** a member moves `Grandma's Birthday` from Sat, Dec 19 to Sat, Dec 26, which is unplanned
- **THEN** the occasion and all its participants and votes are on Dec 26 and Dec 19 is unplanned

#### Scenario: Move onto a planned supper

- **WHEN** a member picks Sun, Dec 20, which has `Tacos`, and chooses `Save for Next Week` for `Tacos`
- **THEN** `Tacos` moves to next week's first open date and `Grandma's Birthday` is on Dec 20

#### Scenario: Back out of a displaced supper

- **WHEN** a member picks a date with `Tacos` and cancels the displaced-supper choice
- **THEN** neither the occasion nor `Tacos` moves

#### Scenario: Another occasion's date

- **WHEN** the picker shows a date that holds another occasion
- **THEN** that date is not selectable

### Requirement: Lay out the date picker for small screens

The date picker SHALL show a 7-column month grid at widths of 375 CSS px and above, and a vertical list of week days with previous and next week controls below 375 CSS px. Each date SHALL show a compact marker for a meal, a non-cooking plan or a hosting day, and choosing a date SHALL name its supper before confirming.

Design: host §4B.

#### Scenario: Phone at 320 px

- **WHEN** the picker opens at 320 CSS px
- **THEN** it shows the vertical week list with 48 × 48 CSS px week controls and no horizontal scrolling

### Requirement: Tell guests when the date changed

Each guest SHALL keep the date their link was first shared or opened for, recorded once. When the occasion's date differs from it, the welcome card, the voting card's occasion line and the Menu Reveal SHALL show `Date changed` next to the new date. Moving the date before a guest's link was shared or opened SHALL NOT show the note to that guest.

Design: guest §1A, guest §4A.

#### Scenario: Guests see the date change

- **WHEN** `Grandma`, whose link was opened for Dec 19, opens it after the occasion moved to Dec 26
- **THEN** she sees `Date changed` next to `Sat, Dec 26`

#### Scenario: Moved before sharing

- **WHEN** the occasion moves from Dec 19 to Dec 26 before `Grandpa`'s link was copied or opened
- **THEN** `Grandpa` never sees `Date changed`

### Requirement: Cancel an occasion with an honest outcome

`Cancel hosting` on an Open occasion SHALL ask `Cancel <Title>?` with a top-right `✕` Close button (and Escape/backdrop dismiss), `Your household recipes and weekly votes stay safe.`, and `Cancel hosting`. Every cancellation SHALL revoke all guest links immediately. A failed cancellation SHALL show an inline error with retry and change nothing.

Design: host §4C.

#### Scenario: Cancel an Open occasion

- **WHEN** a member confirms `Cancel hosting` on an Open occasion
- **THEN** guest links show the cancelled expired state and the date returns to unplanned

### Requirement: Choose what happens to the dish when cancelling a Chosen occasion

Cancelling a Chosen occasion SHALL show a top-right `✕` Close button, the chosen dish card, and two direct actions: `Cancel hosting, keep dish` (`#FFFFFF` neutral) and `Cancel & clear day` (`#B85542` Hearth). `Cancel hosting, keep dish` SHALL convert the supper and all `supper_dishes` into an ordinary `meal` and return portions to the household default. `Cancel & clear day` SHALL delete the supper, its dishes (recalculating `LastCookedDate`) and any portions override.

Design: host §4C.

#### Scenario: Cancel a Chosen occasion but keep the dish

- **WHEN** a member chooses `Cancel hosting, keep dish` on a Chosen hosting day with `Homemade Lasagna`
- **THEN** guest links show the cancelled expired state, Saturday keeps `Homemade Lasagna` (and any sides) as an ordinary meal without the occasion title, and portions return to the household default

#### Scenario: Cancel a Chosen occasion and clear the day

- **WHEN** a member chooses `Cancel & clear day`
- **THEN** guest links show the cancelled expired state and Saturday is unplanned with its portions override cleared

### Requirement: Expire guest links after supper or revocation

Guest links SHALL expire once deployment-local today is after the supper date, and immediately when the guest is removed or the occasion is cancelled. Expired links SHALL accept no votes, dietary restrictions or plus-ones and SHALL NOT redirect to `/welcome`.

Design: guest §4B.

#### Scenario: Removed guest

- **WHEN** a removed guest opens their link
- **THEN** no voting is shown and no redirect happens

### Requirement: Explain why a guest link expired

The expired page SHALL show one of: supper passed (`This supper invite has ended` / `<Title> on <Day, Mon D> has passed.`), cancelled (`Plans changed for this evening` / `The host cancelled this supper vote.`), or link not active for removed guests, excluded members and unknown tokens (`This invite link isn't active` / `Ask the host for a fresh invite link if you think this is a mistake.`).

Design: guest §4B.

#### Scenario: Guest opens link the day after supper

- **WHEN** `Grandma` opens her link when today is after the supper date
- **THEN** she sees `This supper invite has ended` and no voting controls

#### Scenario: Unknown token

- **WHEN** someone opens `/hosting/<unknown-token>`
- **THEN** they see `This invite link isn't active`

### Requirement: Record a supper date that passes without a winner

When the supper date passes while an occasion is still Open, the occasion SHALL be treated as closed with no menu set: guest links expire as for any past supper and nothing is assigned automatically.

Design: host §1B.

#### Scenario: Supper passes with no pick

- **WHEN** today is after the supper date of an Open occasion
- **THEN** no recipe is assigned and Planner shows the past date as `<Title> · no menu set`

### Requirement: Heal an occasion when a recipe or household member is deleted

Deleting a shortlisted recipe that is not the assigned dish SHALL remove it from the occasion's voting, tally and votes; the 2-dish and empty-shortlist rules then apply. Deleting a household member SHALL remove them from every occasion's participants, and portions that follow the guest count SHALL update to the new headcount. Neither deletion SHALL fail because of an occasion.

#### Scenario: Shortlisted recipe deleted

- **WHEN** `Lemon Berry Tart` is on the Open shortlist of `Grandma's Birthday` and is deleted from the library
- **THEN** guests and the Overview no longer show it, and its votes no longer count

#### Scenario: Household member deleted

- **WHEN** included member `Sam` is deleted from the household while Saturday's portions follow a headcount of 8
- **THEN** `Sam` leaves `At the table` and Saturday's portions become 7

### Requirement: Name the occasion when its dish cannot be deleted

When deleting a recipe is refused because it is assigned to an upcoming hosting day, the message SHALL name the occasion and date: `Used for <Title> on <Day, Mon D> — change the dish first.` when the recipe is the Chosen headline dish, and `Used for <Title> on <Day, Mon D> — remove it in Planner first.` when the recipe is a non-headline dish on that day.

#### Scenario: Delete the chosen headline dish

- **WHEN** a member deletes `Homemade Lasagna`, the headline dish of Chosen `Grandma's Birthday` on Sat, Dec 19
- **THEN** the deletion is refused with `Used for Grandma's Birthday on Sat, Dec 19 — change the dish first.`

#### Scenario: Delete an added side on a Chosen hosting day

- **WHEN** a member deletes `Caesar Salad`, added as a side to Chosen `Grandma's Birthday` on Sat, Dec 19
- **THEN** the deletion is refused with `Used for Grandma's Birthday on Sat, Dec 19 — remove it in Planner first.`

### Requirement: Let guests tell the hosts their dietary restrictions

Until the link owner has recorded dietary restrictions, the wrap-up SHALL ask `Any dietary restrictions?` with an optional field and `Only the hosts see this.` Voting SHALL NOT wait for it. The link owner SHALL be able to change them from the wrap-up and the Menu Reveal (`Dietary restrictions: <text> · Edit`, or `Add dietary restrictions`) until the supper date passes. Saving SHALL replace that participant's dietary restrictions for this occasion.

Design: guest §2A, guest §4A.

#### Scenario: Guest records an allergy after voting

- **WHEN** `Grandma` finishes voting, types `no peanuts, easy on the spice` under `Any dietary restrictions?` on the wrap-up and saves
- **THEN** her dietary restrictions are saved for `Grandma's Birthday` and the wrap-up shows `Dietary restrictions: no peanuts, easy on the spice · Edit`

#### Scenario: Voting never waits for dietary restrictions

- **WHEN** `Grandpa` opens his link and taps `Start voting`
- **THEN** his voting opens without asking about dietary restrictions, and they stay empty until he adds some

#### Scenario: Guest changes dietary restrictions after voting

- **WHEN** `Grandma` taps `Edit` next to her dietary restrictions on the wrap-up and adds `no sesame`
- **THEN** her dietary restrictions are updated and the Overview shows the new text live

#### Scenario: Late guest adds dietary restrictions on Menu Reveal

- **WHEN** late guest `Aunt May` opens her Menu Reveal link before the supper date passes, taps `Add dietary restrictions`, enters `no shellfish`, and saves
- **THEN** her dietary restrictions are saved and shown in the Overview under `Dietary restrictions`

### Requirement: Collect dietary restrictions during a borrowed turn without exposing them

During a borrowed turn, a guest with no recorded dietary restrictions SHALL be offered the optional field before their first dish. A guest whose dietary restrictions are already recorded SHALL see neither their text nor an edit control on the borrowed device.

Design: guest §3B.

#### Scenario: Borrowed device cannot read another guest's restrictions

- **WHEN** `Grandpa`, who recorded `shellfish` on his own phone, takes a borrowed turn on `Grandma`'s phone
- **THEN** no dietary-restrictions text or edit control is shown for `Grandpa`, and he votes as usual

### Requirement: Record household participants' dietary restrictions in Setup

Each included household member's row in Setup SHALL offer the same optional field. A household member's or brought-back guest's dietary restrictions SHALL be prefilled from their most recent other occasion and labelled `From <Title>`; members SHALL be able to change or clear them before saving. The app SHALL NOT keep dietary restrictions outside occasion participants.

Design: host §2A, host §2C.

#### Scenario: Remembered from the last supper

- **WHEN** a member creates a new occasion and `Sam` wrote `no dairy` for `Christmas Eve`
- **THEN** `Sam`'s Setup row shows `no dairy · From Christmas Eve`, and saving keeps it for the new occasion

#### Scenario: Brought-back guest keeps their restrictions

- **WHEN** a member brings back `Grandma` from `Grandma's Birthday`, where she wrote `no peanuts`
- **THEN** the new `Grandma` guest starts with `no peanuts`, shown on her wrap-up as `Dietary restrictions: no peanuts · Edit` for her to confirm or change

### Requirement: Show the table's dietary restrictions in the Overview

The Overview SHALL show `Dietary restrictions`, listing each active participant who shared dietary restrictions with their text as written (for example `Grandma — no peanuts, easy on the spice`), or `No dietary restrictions shared yet`. It SHALL update live and SHALL NOT interpret, group or match the text against dishes.

Design: host §3A, host §3D.

#### Scenario: Several people share restrictions

- **WHEN** `Grandma` wrote `no peanuts` and `Sam` wrote `no cilantro`
- **THEN** `Dietary restrictions` lists `Grandma — no peanuts` and `Sam — no cilantro`

### Requirement: Keep dietary restrictions private and removable

Dietary restrictions SHALL be visible only to the household and to the participant on their own link, and SHALL be excluded from every other guest's responses. Removing a guest SHALL remove their dietary restrictions from the occasion. Backup and restore SHALL keep dietary restrictions with their occasions, and Demo reset SHALL clear them.

#### Scenario: Another guest's response carries no dietary restrictions

- **WHEN** `Grandpa`'s link loads voting
- **THEN** the response contains no other participant's dietary restrictions

### Requirement: Meet accessibility and localization targets on hosting surfaces

Every hosting surface SHALL support English and French with dates as `Sat, Dec 19` / `sam. 19 déc.`, reflow without horizontal scrolling at 320 CSS px, keep touch targets ≥ 48 × 48 CSS px, meet WCAG 2.2 AA (7:1 text in high contrast), and expose pressed state on Like/Pass. Dialogs and the curtain SHALL be modal: focus the heading or first field, trap Tab, return focus on close, and let Escape close a nested confirmation first.

Design: guest §4C, host §4C.

#### Scenario: French guest voting at 320 px

- **WHEN** a French guest voting renders at 320 CSS px width
- **THEN** no content overflows horizontally and all controls remain at least 48 × 48 CSS px

### Requirement: Document hosting and remote guest link HTTPS requirements in the user guide

`docs/user-guide.md` SHALL document how `We're hosting` works, including bringing back past guests, dietary restrictions (hosts read them and check recipes themselves), Pass the phone, picking the winner and finding a new date, and SHALL explain that remote guest links need an HTTPS-reachable public or tunnel origin rather than a LAN-only or `localhost` address, while Pass the phone works on one device.

#### Scenario: User guide covers remote guest link reachability

- **WHEN** a self-hoster reads `docs/user-guide.md` about hosting
- **THEN** they find the hosting workflow, how dietary restrictions are handled and the HTTPS reachability requirement for guest links
