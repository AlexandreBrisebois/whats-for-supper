# Spec Delta

## Purpose

Let households host a single-evening supper vote for a specific date. The host builds a recipe shortlist from scratch, chooses which household members take part, and shares a personal link with each guest. Guests vote Like/Pass without seeing anyone else's votes, can check ingredients, can pass the phone to another guest or a plus-one, and see a read-only "Menu's in!" Menu Reveal once the host picks the dish. Guest links expire after supper and never grant household access.

Design references use panel IDs from two files: `host §` means `docs/design/visual-language/designs/hosting-occasion-voting-suite.svg`, and `guest §` means `docs/design/visual-language/designs/hosting-occasion-voting-guest-suite.svg`. The end-to-end journeys are in `docs/design/visual-language/designs/hosting-occasion-voting-journeys.svg`.

```text
OCCASION LIFECYCLE
===========================================================================

  [create] --> OPEN --(pick winner)--> CHOSEN ("Menu's in!")
                |                        |
                |                        +-- guests, links, portions stay live
                |                        +-- shortlist and votes locked; no reopen
                |                        +-- wrong dish: Change dish (same date)
                |
                +--(cancel)--> CANCELLED <--(cancel: keep dish | clear day)-- CHOSEN
                |
                +--(date passes, no winner)--> shown as "no menu set" (derived)

  Guest link state (derived on every guest read/write):
    occasion OPEN, guest active, today <= supperDate  -> Ballot
    occasion CHOSEN, guest active, today <= supperDate -> Menu Reveal
    today > supperDate                                  -> Expired: supper passed
    occasion CANCELLED                                  -> Expired: cancelled
    guest removed or token unknown                      -> Expired: link not active
```

Terms used below:

- **Occasion**: one hosted supper anchored to one civil date (`supperDate`, `YYYY-MM-DD`) with a title, a dish shortlist, household participants and external guests.
- **Participant**: an included household member or an external guest of one occasion.
- **External guest**: a named non-household participant with their own scoped link. A **plus-one** is an external guest created from another guest's link during Pass the phone.
- **Link owner**: the guest whose token is in the `/hosting/[token]` URL.
- **Voted** (participant status): the participant has a Like or Pass recorded for every current shortlist dish. **Opened**: the guest has opened their link at least once but is not Voted. **Not yet**: neither.
- **Guest name rule**: a trimmed display name of 1–60 Unicode scalar values that is unique, case-insensitively, among the occasion's active participants.

## ADDED Requirements

### Requirement: Create a hosting occasion on an unplanned Planner date

An authorized household member SHALL be able to create a named `We're hosting` occasion on a non-past civil date that has no assigned recipe, no non-cooking plan and no other occasion. Titles SHALL be trimmed, nonblank strings of 1–80 Unicode scalar values. Any household member SHALL be able to create, edit, pick the winner for, change the date of, or cancel an occasion; there is no host-only role.

Design: host §1A, host §2A.

#### Scenario: Create a named hosting occasion on an empty future date

- **WHEN** a household member opens `+ Plan supper` on an empty future Saturday, chooses `We're hosting`, enters `Grandma's Birthday` and saves
- **THEN** an Open occasion exists for that date with no recipe assigned and no weekly voting round created
- **AND** the Overview (host §3A) opens for the new occasion

#### Scenario: Reject blank or overly long occasion title

- **WHEN** a household member saves a blank title or a trimmed title longer than 80 Unicode scalar values
- **THEN** the save is rejected with the inline message `Enter a title (1-80 characters)`, no occasion is created or changed, and the entered values stay editable

### Requirement: Keep the Setup sheet free of invite links

The Setup sheet SHALL collect the title, shortlist, household participation and guest names, and SHALL NOT offer invite links. Guest rows in Setup SHALL show the guest's name and a remove control only. Saving Setup SHALL open the Overview, which owns all invite actions.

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

An occasion SHALL start with an empty shortlist. While Open, members SHALL add ready, undeleted household recipes through a dedicated picker with search and `All`/`Favorites` filters, and remove dishes. There is no maximum. The shortlist keeps the order dishes were added. Removing a dish with votes SHALL first confirm how many votes will be cleared, then delete only that dish's occasion votes.

Design: host §2B.

#### Scenario: Add recipes to an empty shortlist

- **WHEN** a member searches and adds three ready recipes to `Grandma's Birthday`
- **THEN** the shortlist contains exactly those three recipes in the order added

#### Scenario: Picker has no matching recipes

- **WHEN** a member's search matches no ready recipe
- **THEN** the picker shows `No ready recipes match` with a `Clear search` action

#### Scenario: Remove a dish that has votes

- **WHEN** a member removes `Lemon Berry Tart`, which has 3 votes
- **THEN** a confirmation reads `Remove Lemon Berry Tart? 3 votes on it will be cleared.`
- **AND** confirming removes the dish and its 3 votes, leaves votes on other dishes intact, and guests no longer see that dish

#### Scenario: Shortlist is locked once the winner is chosen

- **WHEN** an occasion is Chosen
- **THEN** the shortlist cannot be changed and Setup shows it read-only

### Requirement: Allow sharing only when there is a real choice

Invite actions SHALL be enabled only while the occasion's shortlist has 2 or more dishes. With fewer than 2 dishes, the Overview SHALL show invite actions disabled with the hint `Add at least 2 dishes to share invites`. Links already shared stay valid if the shortlist later drops below 2; a guest whose ballot has no dishes sees the empty-shortlist state.

Design: host §3A, guest §1B.

#### Scenario: One dish is not enough to share

- **WHEN** an Open occasion has exactly 1 dish
- **THEN** every `Invite link` action in the Overview is disabled and the hint `Add at least 2 dishes to share invites` is shown

#### Scenario: Two dishes enable sharing

- **WHEN** a second dish is added
- **THEN** `Invite link` actions become enabled

### Requirement: Manage household participation and named guests

On creation, every household member SHALL be included in the occasion and SHALL be individually togglable without changing household membership. Members SHALL be able to add external guests that satisfy the guest name rule and remove guests in Open and Chosen states. There is no limit on the number of guests. Removing a guest SHALL revoke that guest's link immediately and exclude their votes from the tally.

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

#### Scenario: Add a late guest after the winner is chosen

- **WHEN** a member adds guest `Aunt May` to a Chosen occasion
- **THEN** `Aunt May` is added, counted in headcount, and her link opens the Menu Reveal

### Requirement: Bring back guests from a past supper

Setup SHALL offer `Bring back guests from a past supper`, listing the household's other occasions (including cancelled ones) newest first, searchable by title, with date and guest count. Choosing one or more SHALL show their external guests' names, all ticked, for the member to untick before adding. Each name SHALL appear once (case-insensitive), and names already on the current occasion SHALL be omitted.

Design: host §2C.

#### Scenario: No past suppers

- **WHEN** the household has no other occasions
- **THEN** the past-supper list shows `No past suppers yet` and the guest name field remains available

#### Scenario: Combine two past suppers without duplicates

- **WHEN** a member chooses `Christmas Eve` and `Grandma's Birthday`, which both include `Grandma`
- **THEN** `Grandma` appears once in the tick list

### Requirement: Add brought-back guests as new invitations without a contact list

Each brought-back name SHALL become a new external guest with a new link; links from past occasions SHALL stay expired. The app SHALL NOT keep a contact list separate from past occasions.

Design: host §2C.

#### Scenario: Re-invite last Christmas's guests except one

- **WHEN** a member opens `Bring back guests from a past supper`, chooses `Christmas Eve` (12 guests), unticks `Uncle Sam` and confirms
- **THEN** 11 new external guests are added to the current occasion with new links, and `Christmas Eve`'s links remain expired

### Requirement: Show the vote tally in the Overview

The Overview SHALL show the title, date, `<voted> of <voters> voted · <n> portions`, and each dish sorted by Like count (ties in shortlist order) with who liked and who passed it. Before anyone votes it SHALL read `Waiting for votes — share invite links below`. When the active member is included and not Voted, it SHALL show `<Name> hasn't voted yet — Cast your vote`. It SHALL update live as votes arrive.

Design: host §3A, host §3D.

#### Scenario: Tie between two dishes

- **WHEN** `Homemade Lasagna` and `Herb Roast Chicken` both have four Likes
- **THEN** both show `4 Likes` with the names of everyone who liked and passed each, so the host can decide deliberately

### Requirement: Show who is at the table in the Overview

The Overview SHALL list every participant under `At the table (<n>)` with status `Voted`, `Opened` or `Not yet` (household members: `Voted` or `Not yet`), plus-ones tagged `+1 via <name>`, and `Invite link` on each external guest row, subject to the 2-dish rule. The list SHALL update live.

Design: host §3A, host §3D.

#### Scenario: Plus-one appears live

- **WHEN** `Grandma` adds plus-one `Cousin Alex` from her link while the Overview is open on another device
- **THEN** `Cousin Alex` appears in `At the table` tagged `+1 via Grandma` without a manual refresh

### Requirement: Issue personalized scoped invite links

`Invite link` SHALL open a dialog for that guest that shows `Generating`, then the guest's unique link with `Copy link` and native `Share` (when supported), `Link copied!` feedback, and a retry state on failure. The dialog SHALL NOT show a passphrase or LAN/HTTPS warnings. The native share text SHALL be `<Guest>, help pick the menu for <Title> on <Date>: <link>`. Plus-ones' links SHALL be available here and SHALL NOT be shown on any guest's device.

Design: host §4A.

#### Scenario: Copy a guest's scoped link

- **WHEN** a member opens `Invite link` for `Grandma`
- **THEN** the dialog shows `Grandma`'s unique link with `Copy link` and `Share` (when supported) and no passphrase or LAN warnings

#### Scenario: Share a plus-one's own link afterwards

- **WHEN** a member opens `Invite link` for plus-one `Cousin Alex`
- **THEN** the dialog shows `Cousin Alex`'s own link, which opens `Cousin Alex`'s ballot or Menu Reveal

#### Scenario: Link generation fails

- **WHEN** the link request fails
- **THEN** the dialog shows `Could not load <Guest>'s invite link.` with `Try again`, and Copy is disabled

### Requirement: Scope guest links strictly to one occasion

Each guest link SHALL authenticate only that guest's participation in that one occasion and SHALL NOT write `h_access` or grant access to household recipes, groceries, weekly voting, settings or other occasions.

#### Scenario: Guest link does not grant household access

- **WHEN** a visitor opens a valid guest link and then requests `/planner`, `/recipes` or `/api/family`
- **THEN** no `h_access` cookie is written and household pages and APIs still deny access

### Requirement: Frame the guest page and choose its language

The guest route SHALL render without the household navigation, install prompt or member controls. Its header SHALL show the What's For Supper wordmark and an `EN | FR` switch. The initial language SHALL be the device's saved locale if present, otherwise French when the browser language starts with `fr`, otherwise English. Changing the switch SHALL save the choice on that device.

Design: guest §1A.

#### Scenario: French browser on a fresh device

- **WHEN** a guest with browser language `fr-CA` and no saved locale opens their link
- **THEN** the guest page renders in French with `FR` selected

#### Scenario: Guest switches language

- **WHEN** the guest selects `EN`
- **THEN** the page re-renders in English and later visits on that device open in English

### Requirement: Welcome a guest once before the ballot

On a guest's first visit while the occasion is Open, the page SHALL show a welcome card: `You're invited`, the occasion title and date, `Hi <Guest>!`, the number of dishes to vote on, the note that only they see their picks, and `Start voting`. The welcome card SHALL be skipped when the guest has already voted on at least one dish. The welcome card SHALL NOT list other guests.

Design: guest §1A.

#### Scenario: First visit shows the welcome card

- **WHEN** `Grandma` opens her link for the first time
- **THEN** she sees the welcome card for `Grandma's Birthday` with `3 dishes to vote on` and `Start voting`

#### Scenario: Returning mid-ballot skips the welcome

- **WHEN** `Grandma` reopens her link after voting on 1 of 3 dishes
- **THEN** her ballot opens at the first dish she has not voted on

### Requirement: Recover from guest loading, failure and empty shortlist

The guest page SHALL show `Setting the table for you…` while loading, `Couldn't open your invitation right now.` with `Try again` on a network or server failure, and, when the shortlist is empty, `Hi <Guest> — <Title>`, `The host hasn't added any menu choices yet. Check back soon!` and `Refresh dishes`. None of these states SHALL redirect to `/welcome`.

Design: guest §1B.

#### Scenario: Network failure on open

- **WHEN** the guest ballot request fails with a network error
- **THEN** the error card with `Try again` is shown and retrying reloads the ballot

### Requirement: Present blind Like/Pass ballots with scrubbed ingredient peek

An Open guest ballot SHALL present dishes one at a time with `Like` and `Pass`, the dish photo (or the existing recipe image fallback), title, description, `Ready in` time, the position (`1 of 3`), and an expandable read-only `Ingredients` list. It SHALL NOT expose household notes, ratings, instructions, internal IDs or anyone else's votes or counts.

Design: guest §1C.

#### Scenario: Guest votes blind with ingredient check

- **WHEN** `Grandma` expands `Ingredients` on `Homemade Lasagna` and taps `Like`
- **THEN** she sees the ingredient lines without notes or ratings, sees no counts from others, and the next dish appears

### Requirement: Make guest votes idempotent and editable until the menu is set

A guest vote SHALL be stored once per (participant, dish) and replaced on change. Until the occasion is Chosen, a guest SHALL be able to resume, review and change votes from their own link.

Design: guest §2A, guest §2B.

#### Scenario: Guest revisits link after an interruption

- **WHEN** `Grandma` closes the browser mid-ballot and reopens her link while the occasion is Open
- **THEN** she resumes without entering a name or passphrase and her earlier votes are kept

#### Scenario: Double-tap does not double count

- **WHEN** `Grandma` taps `Like` twice on the same dish over a flaky connection
- **THEN** exactly one Like from `Grandma` is counted for that dish

### Requirement: Wrap up the ballot and offer review

After a guest has voted on every dish, the page SHALL show `Thanks, <Guest>!`, `You liked <n> of <m> dishes. You can update your picks anytime until the menu is set.`, `Review & edit my votes`, and a `Pass the phone` card (`Anyone else at the table?`). The review list SHALL show each dish with pressed-state `Like`/`Pass` toggles and `Done`.

Design: guest §2A, guest §2B.

#### Scenario: Change a vote from the review list

- **WHEN** `Grandma` opens `Review & edit my votes` and switches `Herb Roast Chicken` from `Pass` to `Like`
- **THEN** the change is saved and the toggle shows `Liked` as pressed

### Requirement: Prompt for dishes added after a guest finished

When dishes were added after a guest finished, the wrap-up SHALL show `<n> new dishes to vote on` (singular `1 new dish to vote on`) with `Vote`, which opens a ballot of only those dishes.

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

Choosing a guest SHALL show a full-screen curtain `Hand the phone to <Name>` hiding the previous picks, with `Let's vote, <Name>!` and `Cancel`. During a handoff the page SHALL show `<Name>'s turn · ← Back to <Owner>`. The URL SHALL keep the owner's token and the borrowed identity SHALL live in page memory only.

Design: guest §3B, guest §3C.

#### Scenario: Hand the phone to another invited guest

- **WHEN** `Grandma` finishes, taps `Pass the phone`, chooses `Grandpa` and taps `Let's vote, Grandpa!`
- **THEN** `Grandpa`'s blind ballot opens on the same page and the dock reads `Grandpa's turn · ← Back to Grandma`

#### Scenario: Return to the link owner

- **WHEN** `Grandpa` finishes, or someone taps `← Back to Grandma`
- **THEN** the page returns to `Grandma`'s wrap-up and `Grandpa`'s picks are hidden

#### Scenario: Reload during a handoff

- **WHEN** the page is reloaded while it is `Grandpa`'s turn
- **THEN** the page shows `Grandma`, and `Grandpa`'s already-submitted votes are kept

#### Scenario: Handoff fails

- **WHEN** switching to `Grandpa` fails
- **THEN** the curtain shows `Couldn't switch right now — tap Let's vote to try again` and `Grandma` stays the active voter

### Requirement: Add a plus-one from a guest's phone

The chooser SHALL offer `Add a plus-one` with a name field (guest name rule) and `Add & pass phone to <Name>`. There is no limit on plus-ones. A created plus-one SHALL be added to the guests (tagged `+1 via <Owner>`), counted in headcount, given their own link (shared only by the household), and shown the curtain and then their blind ballot.

Design: guest §3A, host §3A.

#### Scenario: Add a plus-one while passing the phone

- **WHEN** `Grandma` enters `Cousin Alex` and taps `Add & pass phone to Cousin Alex`
- **THEN** `Cousin Alex` is added to the guest list and headcount, the curtain `Hand the phone to Cousin Alex` appears, and confirming opens `Cousin Alex`'s ballot

#### Scenario: Duplicate plus-one name

- **WHEN** `Grandma` enters `grandpa` while `Grandpa` is already a guest
- **THEN** no guest is created and the field shows `Grandpa is already on the list`

### Requirement: Throttle plus-one creation per link

A single guest link SHALL create at most 12 plus-ones per minute. Further attempts SHALL create no guest and show `Slow down — try again in a moment`.

Design: guest §3A.

#### Scenario: Plus-one creation is throttled

- **WHEN** one link has created 12 plus-ones within the last minute and tries to add another
- **THEN** no guest is created and the page shows `Slow down — try again in a moment`

### Requirement: Let included household members vote in the app

Included household members SHALL vote Like/Pass inside the authenticated app as their active member, with the same ballot and review behavior as guests, through `Cast your vote` in the Overview. Finishing SHALL return to the Overview.

Design: host §3B.

#### Scenario: Household member votes from the Overview

- **WHEN** active member `Alex` taps `Cast your vote` and votes on all dishes
- **THEN** `Alex` shows `Voted` in `At the table` and the Overview is shown again

### Requirement: Pick the winning dish with confirmation and a Menu's in moment

On an Open occasion, each tally dish SHALL offer `Choose for <Day Mon D>`, which opens `Set the menu?` naming the dish and occasion, `<n> haven't voted yet` (when n > 0) and `Voting closes; guests will see the menu.`, with `Set the menu` and `Not yet`. A dish outside the shortlist is chosen afterwards with `Change dish`.

Design: host §3A, host §3C.

#### Scenario: Pick the winner with voters outstanding

- **WHEN** a member taps `Choose for Sat Dec 19` on `Homemade Lasagna` while 2 participants have not voted
- **THEN** the confirmation names `Homemade Lasagna` and `Grandma's Birthday` and says `2 haven't voted yet`

#### Scenario: Back out of the pick

- **WHEN** the member taps `Not yet`
- **THEN** nothing is assigned and the occasion stays Open

### Requirement: Set the menu when the winner is confirmed

`Set the menu` SHALL assign the dish to the date through the existing assignment boundary, make the occasion Chosen, and show a full `Menu's in!` card with the dish, date and headcount, `Done`, and `Share the menu` (opens `At the table`).

Design: host §3C.

#### Scenario: Confirm the winner

- **WHEN** the member taps `Set the menu`
- **THEN** Saturday is assigned `Homemade Lasagna`, the occasion is Chosen, voting closes, and the `Menu's in!` card is shown

### Requirement: Keep guests, links and portions live after the winner is chosen

A Chosen occasion SHALL keep its title, guest list, invite links, headcount and portions sync. Its tally SHALL be read-only. It SHALL NOT return to Open.

Design: host §3D.

#### Scenario: Overview after the pick

- **WHEN** a member opens the Overview of a Chosen occasion
- **THEN** the tally is read-only with the chosen dish marked, `At the table` still offers `Invite link`, and guests can still be added or removed

### Requirement: Show the Menu's in Menu Reveal to guests

When the occasion is Chosen and the guest link is active, the guest page SHALL show the Menu Reveal: `Menu's in!`, the occasion title, `We're having <Recipe>!`, the dish photo, the date, `Voting is closed. See you at supper!`, a read-only `Ingredients` list, and `Valid until <Day Mon D> ends`. The dish shown SHALL be the recipe currently assigned to the occasion's date.

Design: guest §4A.

#### Scenario: Guest opens link after the winner is chosen

- **WHEN** `Grandma` opens her link after `Homemade Lasagna` is chosen and before the supper date has passed
- **THEN** she sees `Menu's in!` and `We're having Homemade Lasagna!` with no voting controls

#### Scenario: Mid-ballot when the winner is chosen

- **WHEN** a guest submits a vote after the occasion became Chosen
- **THEN** the vote is rejected and the page switches to the Menu Reveal without an error dialog

#### Scenario: Dish changed after the pick

- **WHEN** a member uses `Change dish` to assign `Garlic Butter Salmon` instead
- **THEN** guests' Menu Reveal shows `Garlic Butter Salmon`

### Requirement: Change the occasion's date

The Overview SHALL offer `Change date` for Open and Chosen occasions, opening a date picker limited to non-past dates with no assigned recipe, non-cooking plan or other occasion. Changing the date SHALL move the occasion, its votes, guests, portions and (if Chosen) its dish together, and expiry SHALL follow the new date. Guests whose link was issued for a different date SHALL see `Date changed · now <Day Mon D>` on their welcome card, ballot header and Menu Reveal.

Design: host §4B, guest §4A.

#### Scenario: Move an Open occasion to another week

- **WHEN** a member changes `Grandma's Birthday` from Sat Dec 19 to Sat Dec 26, which is unplanned
- **THEN** the occasion and all its participants and votes are on Dec 26 and Dec 19 is unplanned

#### Scenario: Guests see the date change

- **WHEN** `Grandma`, invited for Dec 19, opens her link after the move
- **THEN** she sees `Date changed · now Sat, Dec 26`

#### Scenario: Target date is taken

- **WHEN** a member picks a date that already has a recipe or plan
- **THEN** that date is not selectable

### Requirement: Cancel an occasion with an honest outcome

`Cancel occasion` on an Open occasion SHALL ask `Cancel <Title>?` with `All guest links will stop working right away and votes for this evening will end. Your household recipes and weekly votes stay safe.`, `Cancel occasion` and `Keep occasion`. Every cancellation SHALL revoke all guest links immediately. A failed cancellation SHALL show an inline error with retry and change nothing.

Design: host §4C.

#### Scenario: Cancel an Open occasion

- **WHEN** a member confirms `Cancel occasion` on an Open occasion
- **THEN** guest links show the cancelled expired state and the date returns to unplanned

### Requirement: Choose what happens to the dish when cancelling a Chosen occasion

For a Chosen occasion, the cancel dialog SHALL offer `Keep <Recipe> as supper`, `Clear the day too` and `Keep occasion`. Keeping SHALL leave the recipe as an ordinary supper with household-default portions; clearing SHALL also remove the recipe.

Design: host §4C.

#### Scenario: Cancel a Chosen occasion but keep the dish

- **WHEN** a member chooses `Keep Homemade Lasagna as supper`
- **THEN** guest links show the cancelled expired state, Saturday keeps `Homemade Lasagna` without the occasion title, and portions return to the household default

#### Scenario: Cancel a Chosen occasion and clear the day

- **WHEN** a member chooses `Clear the day too`
- **THEN** guest links are revoked and Saturday is unplanned

### Requirement: Expire guest links after supper or revocation

Guest links SHALL expire once deployment-local today is after the supper date, and immediately when the guest is removed or the occasion is cancelled. Expired links SHALL reject votes and plus-ones and SHALL NOT redirect to `/welcome`.

Design: guest §4B.

#### Scenario: Removed guest

- **WHEN** a removed guest opens their link
- **THEN** no ballot is shown and no redirect happens

### Requirement: Explain why a guest link expired

The expired page SHALL show one of: supper passed (`This supper invite has ended` / `<Title> on <Day Mon D> has passed.`), cancelled (`Plans changed for this evening` / `The host cancelled this supper vote.`), or link not active for removed guests and unknown tokens (`This invite link isn't active` / `Ask the host for a fresh invite link if you think this is a mistake.`).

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

### Requirement: Meet accessibility and localization targets on hosting surfaces

Every hosting surface SHALL support English and French, reflow without horizontal scrolling at 320 CSS px, keep touch targets at least 48 × 48 CSS px, meet WCAG 2.2 AA in standard contrast and 7:1 text contrast in high-contrast mode, expose pressed state on Like/Pass toggles, and make dialogs and the curtain modal with focus on the primary action, trapped Tab focus and Escape to cancel when idle.

Design: guest §4C, host §4C.

#### Scenario: French guest ballot at 320 px

- **WHEN** a French guest ballot renders at 320 CSS px width
- **THEN** no content overflows horizontally and all controls remain at least 48 × 48 CSS px

### Requirement: Document remote guest link HTTPS requirements in the user guide

`docs/user-guide.md` SHALL document how `We're hosting` works, including bringing back past guests, Pass the phone, picking the winner and changing the date, and SHALL explain that remote guest links need an HTTPS-reachable public or tunnel origin rather than a LAN-only or `localhost` address, while Pass the phone works on one device.

#### Scenario: User guide covers remote guest link reachability

- **WHEN** a self-hoster reads `docs/user-guide.md` about hosting
- **THEN** they find the hosting workflow and the HTTPS reachability requirement for guest links
