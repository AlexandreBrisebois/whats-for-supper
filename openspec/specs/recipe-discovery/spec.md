# Recipe discovery Specification

## Purpose

Collect member recipe preferences and expose discovery queues and voting suggestions while keeping suggestions distinct from persisted meal assignments.

## Planning dependencies (non-normative)

References in preserved requirements to the former combined meal-planning owner resolve through the current capability links below. The referenced behavior and each existing requirement body remain unchanged.

- [Compose voting suggestions separately from persisted assignments](../meal-planning/spec.md#requirement-compose-voting-suggestions-separately-from-persisted-assignments)
- [Submit chosen-recipe assignment through the protected operation](../meal-assignment/spec.md#requirement-submit-chosen-recipe-assignment-through-the-protected-operation)
- [Persist a protected week lock independently of browser promotion](../planning-lifecycle/spec.md#requirement-persist-a-protected-week-lock-independently-of-browser-promotion)
- [Keep relative operations anchored to their intended calendar week](../deployment-calendar/spec.md#requirement-keep-relative-operations-anchored-to-their-intended-calendar-week)

## Evidence and qualifications (non-normative)

Accepted and promoted on 2026-10-16 under DISC-D03 from the three reviewed discovery deltas. The [capability plan](https://github.com/AlexandreBrisebois/whats-for-supper/blob/46234524072c1df2ca7f67b40d592559770bd440/docs/openspec-baseline/recipe-discovery.md) retains BSL-recipe-discovery-001–013, full scenario mappings, U04 and DISC-U01–U08. These requirements describe implementation-supported behavior; runtime/API/browser/database qualification remains not-run under A34.

Acceptance covers the mapped requirements and their explicit exclusions. It does not adopt disputed vote values/labels, planned-recipe exclusion, complete error recovery, queue movement range, badge causation, global vote-clearing policy, atomic promotion/lock, household isolation or durable delivery as requirements. Match, consensus, suggestion, promotion, assignment and lock remain distinct. Broader planning and live-update semantics retain their existing owners. Source changes remain active and unarchived; this promotion makes no application changes.

## Requirements

### Requirement: Wait for selected member context

Discovery initialization SHALL wait for hydrated member state and a selected member identity before requesting its Supper queue. Member transport and protected access remain owned by household-identity.

#### Scenario: Member context not ready

- **WHEN** member state is unhydrated or has no selected identity
- **THEN** page initialization does not request discovery data

#### Scenario: Member selected

- **WHEN** hydrated state supplies a selected identity
- **THEN** initialization requests the Supper queue directly without requesting categories

### Requirement: Present the Supper queue in server order

The household Discovery page SHALL request meal type `Supper` directly, preserve returned queue order on replacement, present its first recipe as the front card and render at most the first four cards.

#### Scenario: Broader categories returned

- **WHEN** the catalog contains recipes with meal types other than Supper
- **THEN** the page still requests GET `/api/discovery?mealType=Supper` directly without requesting `/api/discovery/categories`

#### Scenario: Direct Supper queue request

- **WHEN** Discovery loads or refreshes its queue
- **THEN** the page requests GET `/api/discovery?mealType=Supper` without requesting `/api/discovery/categories`

#### Scenario: More than four recipes

- **WHEN** six ranked recipes are loaded
- **THEN** only the first four render and the first is the action target

### Requirement: Read eligible unvoted recipes

A discovery queue read SHALL include only persistently discoverable, ready, undeleted recipes without a vote by the requesting member. Recipe readiness and deletion remain owned by recipe-library; recipe-rotation owns cooldown reconciliation and rotation reasons. Reads SHALL not recompute cooked cooldown and SHALL exclude recipes selected on the current-week persisted meal plan or the active voting-open week's persisted meal plan.

#### Scenario: Member already voted

- **WHEN** an otherwise eligible recipe has a stored vote of either supported kind by this member
- **THEN** it is excluded from that member queue

#### Scenario: Different member voted

- **WHEN** an otherwise eligible recipe has votes only from other members
- **THEN** those votes alone do not exclude it

#### Scenario: Recipe unavailable

- **WHEN** a recipe is not discoverable, not ready or deleted
- **THEN** it is absent from the discovery view

### Requirement: Apply TTL-bounded agent show and hide overlays to Discovery eligibility

Discovery queue reads SHALL include ready, undeleted, supper-suitable recipes without `RotationHumanOff` that carry an active non-expired agent `boost` or `show` directive even while `CookedSuppressed` is true, and SHALL omit recipes carrying an active agent `hide` directive (unless overridden by a peer agent's active `boost` or `show`). Expiring a directive SHALL restore ordinary persisted Discovery eligibility.

#### Scenario: Active boost or show temporarily lifts cooked cooldown in Discovery

- **WHEN** a supper-suitable fish recipe has `CookedSuppressed = true`, `RotationHumanOff = false`, and an active non-expired agent `boost` or `show`
- **THEN** the recipe appears in the Discovery queue while the directive remains active, without mutating `recipes.is_discoverable` or `recipes.cooked_suppressed`

#### Scenario: Active hide snoozes excess dish from Discovery only

- **WHEN** a discoverable pasta recipe carries an active agent `hide` with no competing `boost` or `show`
- **THEN** the recipe is omitted from Discovery queue reads until `expiresAt` passes (or a human toggles Discovery ON), while remaining visible in Library and explicit Search

### Requirement: Exclude planned agent boosts from Discovery

In addition to current-week and voting-open exclusions, Discovery SHALL exclude any recipe carrying an active non-expired agent `boost` or `show` while that recipe is assigned on deployment-local today or later with status Planned or Locked (or Cooked in the current week). Once the planned assignment is removed or completed, normal Discovery eligibility and cooldown rules SHALL govern.

#### Scenario: Boosted recipe scheduled on an upcoming date

- **WHEN** an active agent-boosted recipe is assigned to a Planned or Locked supper on deployment-local today or a future date
- **THEN** that recipe is excluded from Discovery queue reads even if the target future week is not `VotingOpen`

#### Scenario: Planned assignment removed before cooking

- **WHEN** the upcoming Planned assignment for an active agent-boosted recipe is removed and the member has not voted on it
- **THEN** the recipe becomes eligible in Discovery again

### Requirement: Order discovery by likes and cooking recency

Queue reads SHALL order eligible candidates by descending like count first, then eligible active agent `boost` directives (by best active priority ascending, distinct boosting-agent count descending, and earliest directive creation ascending), then last-cooked date ascending (never-cooked first), H descending from weekly-household-interest, and stable recipe identity, preserving live consensus and response schema.

#### Scenario: Live human votes stay ahead for quick convergence while boosts lead unvoted cards

- **WHEN** Member 1 has already liked unvoted-by-Member-2 recipe B (`voteCount = 1`) while unvoted recipe A (`voteCount = 0`) carries a priority-`1` agent `boost`
- **THEN** Member 2 sees B ahead of A so voting converges quickly, whereas at round start (`voteCount = 0` on all cards) A leads the deck ahead of non-boosted recipes

#### Scenario: Boosted dish breaks equal-vote ties and follows priority order

- **WHEN** eligible recipes A (agent `boost` priority 2) and C (agent `boost` priority 1) share the same `voteCount` ahead of non-boosted recipe D with that same `voteCount`
- **THEN** C precedes A and A precedes D while reporting unchanged `voteCount` and `RecipeDto` fields

#### Scenario: Active show or expired boost uses normal recency order

- **WHEN** a recipe carries an active `show` (no boost) or an expired `boost` (`expiresAt <= now`)
- **THEN** it orders strictly by descending like count, cooking recency, H descending, and recipe identity

#### Scenario: Higher interest

- **WHEN** non-boosted recipes differ in like count
- **THEN** the higher-count recipe comes first regardless of cooking date

#### Scenario: Equal interest

- **WHEN** equal-count non-boosted recipes include never-cooked, older-cooked and newer-cooked recipes
- **THEN** they appear in that sequence

### Requirement: Display recipe card facts and vote controls

Cards SHALL display the recipe name, named-image alt text, and up to two clamped lines of non-empty description, omitted when blank. Usable formatted total time SHALL appear once in a solid warm-cream lower-left hero badge preserving localized Ready in copy; cuisine and meal-type pills SHALL remain absent. Right-drag like, left-drag pass, and WCAG AA `Like recipe` / `Dislike recipe` controls SHALL remain operable.

#### Scenario: Card loaded

- **WHEN** a front card has a non-empty description, cuisine, meal types, and usable total time
- **THEN** the name, named image, clamped supporting description, one readable warm-cream Ready in badge, and `Like recipe` / `Dislike recipe` controls appear
- **AND** cuisine and meal-type pills remain absent

#### Scenario: No usable time

- **WHEN** the existing duration formatting yields an empty value or description is blank
- **THEN** no Ready in badge or empty description/time block appears, while the title and voting controls remain available

#### Scenario: Card loaded without description

- **WHEN** a front card has usable total time and an empty or whitespace-only description
- **THEN** no blank description block renders beneath the title while the hero image, Ready in badge, title, and voting controls remain intact

#### Scenario: Empty queue controls

- **WHEN** the queue is empty
- **THEN** like and dislike buttons are disabled

#### Scenario: Vote after presentation change

- **WHEN** the person performs a right-drag like or left-drag pass on the front card, or activates its corresponding vote button
- **THEN** the existing vote behavior targets the same front recipe identity
- **AND** touching the time badge adds no separate action or recipe-detail navigation

### Requirement: Offer empty-state navigation and feed refresh

Outside a locked handoff turn, an exhausted queue without confirmed convergence SHALL offer Refresh recipe suggestions. Its primary action SHALL open Planner if this turn recorded a local match, otherwise Capture, while keeping Capture reachable. An active non-converged round SHALL offer Nudge family and Pass the phone when opted in. A like is a local match only when the card like count plus that like reaches the session required like count. This local count SHALL NOT establish server consensus.

#### Scenario: No local matches

- **WHEN** the queue empties without such a local match outside a locked turn
- **THEN** the primary action offers capture navigation

#### Scenario: Local interest match

- **WHEN** four members require three likes, a card with two likes is liked, and the queue empties outside a locked turn
- **THEN** the primary action offers planner navigation

#### Scenario: Half of the family is not a match

- **WHEN** four members require three likes, a card with one like is liked, and the queue empties outside a locked turn
- **THEN** no match is counted and the primary action offers capture navigation

#### Scenario: Required like count is unknown

- **WHEN** a card is liked before any usable voting session has supplied the required like count
- **THEN** that like is not counted as a match

#### Scenario: Local matches belong to the previous turn

- **WHEN** Alex recorded such a like, handed off to Maya, returned to Alex, and the queue empties without a like in the current turn
- **THEN** the primary action offers capture navigation and the match copy does not count the earlier turn's likes

#### Scenario: Refresh exhausted feed

- **WHEN** the person activates a refresh control outside a locked turn
- **THEN** the page requests the Supper queue again directly without requesting categories or resetting stored votes

#### Scenario: Queue ends before household convergence

- **WHEN** a member has no cards left while confirmed matches do not cover the active week's slots outside a locked turn
- **THEN** existing warm exhausted-feed copy and Refresh recipe suggestions remain, Capture is reachable, and Nudge family opens the reused sharing dialog without sending anything automatically
- **AND** the page does not show the Menu's In celebration or claim that named family members have not voted

#### Scenario: Early voting queue ends without a week owner

- **WHEN** the queue ends before any week owns voting outside a locked turn
- **THEN** existing exhausted-feed behavior remains without inventing an active week or household convergence

### Requirement: Use translated discovery copy where connected

Discovery SHALL resolve its connected card and empty-state copy through the selected browser locale translation lookup with fallback copy. This SHALL NOT establish translation of recipe facts or fixed English control labels.

#### Scenario: Translation exists

- **WHEN** the selected locale has a connected discovery text key
- **THEN** that lookup supplies its text

#### Scenario: Translation missing

- **WHEN** a connected lookup has no string value
- **THEN** the supplied fallback copy is used

### Requirement: Apply received vote counts to loaded discovery cards

When a received vote update reaches Discovery and identifies a loaded card, Discovery SHALL replace that card vote count, which a later local match SHALL use, while retaining the front card identity. An unknown recipe SHALL NOT be inserted.

#### Scenario: Known recipe

- **WHEN** a loaded recipe receives count zero
- **THEN** its count becomes zero while the front identity stays

#### Scenario: Count rises before the like

- **WHEN** a loaded card reaches one like below the required like count and is then liked
- **THEN** that like counts as a local match

#### Scenario: Unknown recipe

- **WHEN** a vote update identifies an absent recipe
- **THEN** the loaded queue remains unchanged

### Requirement: Remove absent IDs after an eligible invalidation refresh

After a newer invalidation reaches an initialized nonempty Discovery queue, the page SHALL silently reread its current meal-type queue and remove loaded IDs absent from a successful response. This local reconciliation SHALL NOT establish that an absent recipe was planned or that assigned recipes are excluded by the server.

#### Scenario: Recipe absent on reread

- **WHEN** an eligible reread omits a loaded recipe
- **THEN** that recipe is removed without a full loading presentation

#### Scenario: Response adds a recipe

- **WHEN** the reread contains an ID not already loaded
- **THEN** this ID-diff refresh does not insert it

#### Scenario: Queue not eligible

- **WHEN** invalidation occurs before initialization or with an empty queue
- **THEN** no immediate reread is started through that effect

### Requirement: Show initial empty-queue loading feedback

While discovery loading is active and no recipes are loaded, the page SHALL display its loading indicator in place of the card arena. A completed successful empty read SHALL allow the empty-state controls to appear.

#### Scenario: Initial request pending

- **WHEN** the initial discovery request is pending with an empty loaded queue
- **THEN** the loading indicator is displayed

#### Scenario: Empty read completes

- **WHEN** initialization successfully completes without recipes
- **THEN** the empty-state actions replace that initial loading presentation

### Requirement: Submit like or pass for the current recipe

Activating like or pass on a loaded front card SHALL remove that card locally and submit a background vote for its identity, using 1 for like and 2 for pass. Local removal SHALL NOT establish successful persistence.

#### Scenario: Like a card

- **WHEN** the person activates Like recipe
- **THEN** the current recipe is removed locally and a vote with value 1 is submitted

#### Scenario: Pass a card

- **WHEN** the person activates Dislike recipe
- **THEN** the current recipe is removed locally and a vote with value 2 is submitted

### Requirement: Attribute one stored vote to each recipe and member pair

A successfully persisted supported vote SHALL be keyed by recipe and member identity. A subsequent sequential submission for the same pair SHALL replace its vote and refresh its voting timestamp rather than add another row.

#### Scenario: First vote

- **WHEN** a supported submission has no existing row for its recipe/member pair and persistence succeeds
- **THEN** one row is stored for that pair

#### Scenario: Change vote

- **WHEN** a sequential supported submission finds an existing row and persistence succeeds
- **THEN** that row contains the replacement choice and updated timestamp

#### Scenario: Another member

- **WHEN** a different valid member votes for the same recipe and persistence succeeds
- **THEN** their distinct pair retains its own vote

### Requirement: Count likes separately from passes

Discovery recipe vote totals SHALL count stored value-1 votes for that recipe across stored members. A stored pass SHALL exclude that member recipe pair from their queue but contribute no like to its total.

#### Scenario: Mixed choices

- **WHEN** a recipe has two likes and one pass
- **THEN** its discovery like count is two

#### Scenario: Replace like with pass

- **WHEN** one member sequentially replaces a like with pass and persistence succeeds
- **THEN** the resulting like count decreases by one without adding another pair

### Requirement: Filter API discovery by meal type and cuisine

GET `/api/discovery` SHALL accept optional `mealType` and `cuisine` query filters. A `mealType` of `Supper` SHALL use explicit supper suitability under recipe-rotation; other nonempty `mealType` values SHALL match rows whose `mealTypes` array contains that value, `cuisine` SHALL use field equality, and both supplied filters SHALL apply together before ordered results are returned under `data`. Omitting both SHALL allow the broader eligible member queue.

#### Scenario: Combined filters

- **WHEN** `mealType` `Supper` and `cuisine` `Italian` are supplied
- **THEN** only eligible unvoted rows supper-suitable and matching Italian cuisine are returned

#### Scenario: Non-Supper meal type filter

- **WHEN** `mealType` `Lunch` is supplied
- **THEN** only eligible unvoted rows whose `mealTypes` contain `Lunch` are returned

#### Scenario: No matching cuisine

- **WHEN** a nonempty cuisine has no eligible matching rows
- **THEN** `data` contains an empty recipe array

#### Scenario: Filters omitted

- **WHEN** neither filter is supplied
- **THEN** the API returns the broader eligible unvoted queue without a Supper-only restriction

### Requirement: Calculate consensus from all stored members

Consensus eligibility SHALL require at least ceil((familySize + 1) / 2) likes for a recipe, where familySize is the count of stored family members. Passes SHALL NOT contribute to the numerator. One like alone SHALL NOT imply consensus for a multi-member family.

#### Scenario: Two members

- **WHEN** two stored members yield one like
- **THEN** the threshold is two and the recipe is not a consensus candidate

#### Scenario: Four members

- **WHEN** four stored members yield three likes
- **THEN** the threshold is three and the existing undeleted recipe is a consensus candidate

### Requirement: Return consensus candidates as suggestions without assignment

GET /api/schedule/{weekOffset}/smart-defaults SHALL return familySize, consensusThreshold, preSelectedRecipes, openSlots and consensusRecipesCount under data for the requested offset. Reading suggestions SHALL NOT create calendar assignments, change weekly plan status or clear votes.

#### Scenario: Read candidates

- **WHEN** a successful smart-default read finds eligible consensus recipes
- **THEN** the response describes suggestions without persisting those assignments

#### Scenario: No consensus

- **WHEN** no existing undeleted recipe reaches the threshold
- **THEN** preSelectedRecipes is empty and consensusRecipesCount is zero

### Requirement: Place suggestions only in unoccupied week day indices

Smart defaults SHALL exclude recipe identities already selected in persisted recipe-backed entries of the requested week before placement and candidate counting. Smart defaults SHALL place at most seven candidates into unoccupied day indices zero through six, skipping every date with a stored calendar entry in the requested week. Remaining unoccupied indices SHALL be openSlots. consensusRecipesCount SHALL count qualifying candidates even when fewer fit.

#### Scenario: Occupied day

- **WHEN** a stored event occupies day index zero and one candidate fits later
- **THEN** the candidate receives the next available index rather than zero

#### Scenario: Week full

- **WHEN** all seven dates have stored events
- **THEN** preSelectedRecipes and openSlots are empty even if qualifying candidates exist

#### Scenario: Already selected recipe also has consensus

- **WHEN** A is already persisted in the requested week and both A and B have consensus with one empty date
- **THEN** only B can cover that date and A contributes no additional candidate to the available-slot count

### Requirement: Distinguish unanimity metadata from persisted locks

Suggestions SHALL rank unanimous candidates before other consensus candidates, then by last-cooked date descending, then by ascending recipe identity for deterministic selection and placement. Each suggestion SHALL carry its recipe display facts, like count, family size, day index and unanimity flag. It SHALL return suggestion isLocked metadata without that metadata establishing a persisted calendar lock.

#### Scenario: Unanimous suggestion

- **WHEN** a candidate has a like from every stored member
- **THEN** unanimousVote is true on its suggestion without a write; suggestion lock metadata does not establish persistence

#### Scenario: Majority suggestion

- **WHEN** a candidate meets consensus without unanimity
- **THEN** its unanimousVote flag is false without establishing a persisted lock

#### Scenario: Tied never-cooked consensus recipes

- **WHEN** multiple eligible consensus recipes share the same unanimity status and null or equal last-cooked date, including when more tied candidates qualify than open slots
- **THEN** every read selects the same candidates ordered by ascending recipe identity and assigns them to the same open day indices across all household members

### Requirement: Keep suggestion display and assignment distinct at the discovery handoff

Navigating from Discovery to Planner SHALL NOT itself submit a recipe assignment. Planner suggestion composition SHALL follow meal-planning Compose voting suggestions separately from persisted assignments. Persisting a displayed suggestion SHALL require the planning assignment operation; suggestion metadata alone SHALL NOT establish assignment.

#### Scenario: Leave discovery for planner

- **WHEN** the person activates Go to Planner from Discovery
- **THEN** navigation occurs without a discovery-issued assignment request

#### Scenario: Voting-open composition

- **WHEN** Planner reads suggestions for its voting-open week
- **THEN** eligible suggestions can appear pending under the existing meal-planning requirement without persistence

### Requirement: Reconsider queue eligibility after stored votes are removed

On a later discovery read, a recipe whose requesting-member vote has been removed SHALL no longer be excluded by that vote. It SHALL still satisfy the current queue view and requested filters. This consequence SHALL NOT promise automatic refresh after a planning lock.

#### Scenario: Removed vote

- **WHEN** the requesting member vote was removed and the recipe still satisfies eligibility and filters
- **THEN** a subsequent queue read can include it again

#### Scenario: Recipe remains unavailable

- **WHEN** a removed vote belongs to a now deleted or undiscoverable recipe
- **THEN** removing that vote does not restore queue eligibility

### Requirement: Preserve Discovery candidate meanings during history ranking

Historical ranking SHALL operate only within the existing member-eligible Discovery queue and retain vote-count then cooked-recency priority. History SHALL not restore a member-voted, unavailable or non-discoverable recipe to that queue.

#### Scenario: Current votes dominate

- **WHEN** A has more current likes than B but B has greater H
- **THEN** A remains first

#### Scenario: Historical tie

- **WHEN** A and B share live count and cooked date but B has greater H
- **THEN** B precedes A without changing either displayed vote count

### Requirement: Exclude current-week and voting-open selected recipes from Discovery

Discovery SHALL exclude recipe-backed CalendarEvents in the current week and any active `VotingOpen` week with status Planned (0), Locked (1) or Cooked (2), including manual assignments before voting closes. Uncommitted suggestions, Skipped (3) and AwaitingConsensus (4) SHALL not count as committed selections. This gate SHALL use existing week events and SHALL not restrict Search/Browse.

#### Scenario: Manual selection before close

- **WHEN** a recipe is assigned to this week's meal plan through Quick Find or Search while voting is still open
- **THEN** it is excluded from current-week Discovery without requiring vote close or a cooked event

#### Scenario: Pending suggestion only

- **WHEN** a recipe is only a displayed pending suggestion and has not been assigned
- **THEN** the suggestion alone does not count as selected for this exclusion

#### Scenario: Future-week plan

- **WHEN** a recipe is assigned only to a future week that does not own active voting
- **THEN** that assignment alone does not exclude it from current-week Discovery under the current-week scope

#### Scenario: Future-week plan when that week is open for voting

- **WHEN** a future week owns active voting (`WeeklyPlanStatus.VotingOpen`) and a recipe is assigned to that week with status Planned (0), Locked (1) or Cooked (2)
- **THEN** it is excluded from Discovery and from pending-member eligibility for that round

#### Scenario: Remove the selected meal

- **WHEN** the recipe is no longer selected anywhere in the current week
- **THEN** plan membership no longer excludes it; all other eligibility, including effective cooked suppression, still applies

#### Scenario: Plan visibility is not library visibility

- **WHEN** a recipe is excluded from Discovery because it is selected this week
- **THEN** normal Search/Browse and direct recipe detail remain accessible under their existing rules

### Requirement: Refresh Discovery after committed selection changes

The proposed interaction contract SHALL remove a newly selected recipe from Discovery after assignment commits through existing invalidation and refetch, without waiting for Dreaming. Queue reads and pending member counts SHALL use the same plan-membership guard. Stale responses SHALL not override newer selection state. This SHALL NOT recompute cooked cooldown on reads.

#### Scenario: Card is open during another member's selection

- **WHEN** an assignment commits while another member has that recipe in their Discovery queue
- **THEN** invalidation and refresh remove the card; a subsequent queue read also excludes it

#### Scenario: Assignment fails

- **WHEN** assignment persistence fails before commit
- **THEN** an optimistic selection alone does not permanently remove the recipe from Discovery

#### Scenario: Delayed response

- **WHEN** a pre-assignment queue response arrives after a post-assignment refresh
- **THEN** the stale response cannot restore the selected card

### Requirement: Treat committed manual assignment as locked-in choice

Discovery plan exclusion SHALL not require the week to be closed or an individual status-1 validation request. A committed Planned event SHALL be sufficient. Historical vote rows SHALL remain unchanged by this eligibility check; it SHALL not imply a historical-priority veto on other surfaces.

#### Scenario: Planned before weekly close

- **WHEN** Quick Find or Search commits a Planned (0) recipe event for this week while voting remains open
- **THEN** Discovery excludes that recipe without calling the API-only AwaitingConsensus-to-Locked transition

#### Scenario: Cooked or still awaiting confirmation

- **WHEN** A has a current-week Cooked (2) event and B only an AwaitingConsensus (4) event
- **THEN** A is excluded by committed-plan membership while B is not excluded by that gate alone

#### Scenario: Keep historical evidence

- **WHEN** last week's liked-unselected recipe is committed to this week's plan
- **THEN** it leaves current-week Discovery while its stored history remains; normal Search/Browse do not gain a new historical-boost veto

### Requirement: Determine coverage from the active round

Coverage SHALL use the active owner's absolute week, persisted occupied dates and distinct consensus candidates not already selected in that week. Required slots SHALL be unoccupied dates before pending suggestions are placed. Covered slots SHALL be the lesser of required slots and eligible distinct candidates. Existing consensus and ranking rules SHALL remain unchanged.

#### Scenario: Three slots and three matches

- **WHEN** four dates have Other plans and three distinct eligible recipes have confirmed consensus
- **THEN** required and covered slots are both three and the session converges without a fourth match

#### Scenario: One saved recipe

- **WHEN** four dates have Other plans and one has a saved recipe
- **THEN** two additional distinct eligible matches suffice; neither the saved recipe nor pending UI content reduces the target twice

#### Scenario: Missing consensus

- **WHEN** four stored members produce only two likes for a candidate
- **THEN** that candidate does not count toward coverage under the unchanged threshold of three

#### Scenario: Unknown progress

- **WHEN** a read is pending, fails or lacks usable session identity
- **THEN** no new convergence claim is derived from empty arrays, optimistic swipes or retained Planner suggestions

### Requirement: Celebrate confirmed convergence for the household

Discovery SHALL replace its voting arena with a static green success card when authoritative session state reports convergence, even with cards remaining. English copy SHALL be "Menu's in!" and "See your matches", with French equivalents. The localized description field SHALL be empty in both languages. The card SHALL reuse the cooked-success visual, centered above navigation, with a decorative circled check. Existing app navigation SHALL remain available; no sound or confetti SHALL occur.

#### Scenario: Another member completes the menu

- **WHEN** the client reconciles a converged active round after another member's vote
- **THEN** it shows the celebration without requiring another swipe, queue exhaustion or a local match counter

#### Scenario: Returning member

- **WHEN** a member opens Discovery during a still-open converged round
- **THEN** successful session hydration shows the same celebration without requiring previous participation

#### Scenario: Gesture in progress

- **WHEN** convergence arrives while a card is being dragged
- **THEN** the transition cancels any unsubmitted gesture without manufacturing a vote, leaves navigation usable and does not steal focus into a modal
- **AND** any already submitted vote continues through normal processing

#### Scenario: Asset fails to load

- **WHEN** decorative image resources are unavailable
- **THEN** accessible text still communicates "Menu's in!" and the matches action without dependence on image pixels or color

#### Scenario: Late session update

- **WHEN** a newer snapshot changes suggestions in the same converged round
- **THEN** the card remains stable and immediately visible, including with reduced motion, and performs no automatic navigation

#### Scenario: Usable screen area

- **WHEN** the card renders on a 320px phone, phone portrait, tablet portrait or desktop
- **THEN** it is centered in the usable area above the navigation dock without horizontal overflow, and the action remains reachable

#### Scenario: Empty description

- **WHEN** Discovery presents the success card in English or French
- **THEN** the description field is empty

#### Scenario: Readable action

- **WHEN** Discovery presents the matches action on the green card
- **THEN** its rendered foreground/background contrast is at least 4.5:1, including the translucent button hover background
- **AND** Home's cooked-success card shares the same accessible Deep Herb celebration contrast while preserving its existing cooked copy and dismiss behavior

### Requirement: Continue recording votes after convergence

Convergence SHALL NOT reject, cancel or rewrite otherwise valid votes. Votes received while the round is still open SHALL continue to affect consensus, counts and suggestion ordering under existing rules. Discovery SHALL remain stopped within that host lifetime. Convergence SHALL NOT freeze suggestions, persist assignments or capture history.

#### Scenario: Late vote creates a match

- **WHEN** an in-flight vote persists after convergence and creates another qualifying candidate
- **THEN** updated suggestions follow existing ranking, fit only available dates, and leave Discovery celebrating

#### Scenario: Late vote changes ranking

- **WHEN** a late vote changes a candidate's unanimity and therefore its existing ranking
- **THEN** Planner reconciles the revised pending suggestions without persisting them or replaying the celebration transition

#### Scenario: Vote fails

- **WHEN** a submitted vote fails before persistence
- **THEN** that optimistic vote does not establish confirmed coverage; existing vote failure behavior remains unchanged

#### Scenario: Ordinary close boundary

- **WHEN** a vote competes with manual close
- **THEN** existing serialized close semantics determine whether it belongs to the closing round or becomes an early vote afterward; convergence introduces no new rejection or clearing rule

### Requirement: Keep personal completion distinct from family completion

An empty member queue SHALL NOT establish household convergence. Existing warm copy SHALL be retained unless it contradicts confirmed session state. Nudge family SHALL reuse existing link generation, Copy and optional native Share, with user initiation. This feature SHALL NOT infer who still needs to vote, send automatic reminders or introduce member-completion tracking.

#### Scenario: Everyone may have voted without matches

- **WHEN** a member exhausts their feed and the menu still lacks coverage
- **THEN** Capture and refresh remain available without claiming that waiting for another member will necessarily solve the gap

#### Scenario: User shares a nudge

- **WHEN** the member explicitly invokes Share from the reused nudge dialog
- **THEN** the existing warm invitation and generated voting link are passed to native sharing; dismissing the dialog changes no votes or plan state

#### Scenario: New recipe later becomes available

- **WHEN** the non-converged member returns or refreshes after new eligible recipes are available
- **THEN** normal discovery queue rules allow voting without any reset of previously stored votes

### Requirement: Open the completed round's meal plan on request

Activating "See your matches" SHALL open the meal-plan tab for the authoritative converged session's absolute week, including after a prior grocery-tab visit. Navigation SHALL use the existing anchored-week route. Rendering or activating the card SHALL NOT assign meals, close voting, lock the week, clear votes or suppress future convergence. Home's cooked confirmation SHALL retain its existing copy and dismiss behavior.

#### Scenario: Completed week differs from browser week

- **WHEN** a member activates the action for a converged round whose week differs from browser today
- **THEN** Planner opens with offset zero anchored to that round's week rather than browser today

#### Scenario: Prior grocery tab and keyboard activation

- **WHEN** Planner previously showed groceries and the member focuses the action and presses Enter or Space
- **THEN** navigation opens the completed week's meal-plan tab without issuing lifecycle or assignment mutations

#### Scenario: Returning to Discovery

- **WHEN** the member returns to Discovery while that round remains converged
- **THEN** the same card is available again

#### Scenario: Home confirmation

- **WHEN** Home shows its cooked-success card and the member dismisses it
- **THEN** existing cooked copy and local dismiss behavior remain unchanged

### Requirement: Keep on-image time readable and noninteractive

The Discovery time badge SHALL use readable text on an opaque contrasting surface, a decorative clock and localized Ready in copy. The badge SHALL add no focus stop or gesture obstruction. At narrow and wide viewports, its text SHALL stay within the hero, and the recipe title and existing vote controls SHALL remain usable.

#### Scenario: Narrow viewport and translated text

- **WHEN** Discovery renders at a 320px viewport width in English or French with a usable time
- **THEN** the complete time label stays inside the hero without horizontal overflow and has at least 4.5:1 text contrast
- **AND** the recipe title remains readable and vote controls reachable

#### Scenario: Wide viewport and long title

- **WHEN** Discovery renders on tablet or desktop with a multi-line recipe title
- **THEN** the badge remains anchored within the hero and does not overlap the title or vote controls

#### Scenario: Keyboard voting

- **WHEN** the person navigates Discovery's existing vote controls by keyboard
- **THEN** the time badge does not receive focus and the vote controls retain their accessible names and activation behavior

#### Scenario: Image request fails

- **WHEN** a recipe hero image fails to load
- **THEN** the title, named image alternative, usable time text and vote controls remain available without relying on image pixels

#### Scenario: Drag starts over the time badge

- **WHEN** the person starts a horizontal voting drag over the time badge
- **THEN** the existing card drag and vote rules apply without a separate badge action
- **AND** LOVE/PASS swipe feedback appears above the time badge during the drag, including where their bounds overlap
- **AND** the badge retains its lower-left position and passive interactions

### Requirement: Pulse navigation Discover control only during an open collecting session

The primary bottom-navigation control SHALL show quiet Sunlight ochre (`Compass`, localized Discovery) when `unowned` or unavailable; add a reduced-motion-safe pulse when `collecting` with unvoted cards off `/discovery`; and show steady Garden green (`Check`, localized Menu's in / Menu prêt) persistently when `converged` until closed or superseded, opening that round's Planner meal-plan tab without mutation. The control SHALL NOT render any badge, dot or pip overlay in any state.

#### Scenario: No voting session open on Home or Planner

- **WHEN** the household has unvoted discoverable recipes in the catalog and the voting session phase is `unowned`, absent, or unavailable
- **THEN** the primary bottom-navigation control renders statically in Sunlight ochre (`Compass`, localized `Discovery` / `Découverte`) without the pulsing animation, linking to `/discovery` for optional preemptive voting
- **AND** no badge, dot or pip is rendered on the control

#### Scenario: Open collecting voting session with unvoted cards

- **WHEN** the authoritative voting session phase is `collecting` and unvoted discovery categories or cards remain
- **THEN** while on Home, Planner, Recipes, or Profile, the bottom-navigation control displays Sunlight ochre with `Compass`, the pulsing animation (suppressed under `prefers-reduced-motion: reduce`), and a localized accessible label indicating active voting
- **AND** no badge, dot or pip is rendered on the control, including when `prefers-reduced-motion: reduce` suppresses the pulse
- **AND** it stops pulsing when active on `/discovery` or when the member has no remaining cards

#### Scenario: Converged voting session displays persistent green Menu's in signal across routes

- **WHEN** the authoritative voting session phase is `converged` with a valid round identity and absolute Monday
- **THEN** on every route in both Standard AA and High Contrast AAA modes, the bottom-navigation medallion displays cooled-herb Garden green (`bg-garden-fill` with white `Check` icon and `text-garden-ink` label, without an infinite looping pulse), sets the visible label to `Menu's in` in English or `Menu prêt` in French, and exposes a localized accessible name indicating meal-plan matches are ready
- **AND** that steady Garden green `Check` presentation persists across navigation and reloads until explicit voting closure returns the session to `unowned` or a new `collecting` round supersedes it

#### Scenario: Activating converged bottom navigation opens the converged Planner week without mutation

- **WHEN** a person activates the converged `Menu's in` / `Menu prêt` bottom-navigation link (by pointer or keyboard), including after a prior Grocery-tab visit, across a deployment week rollover, or while editing Portions
- **THEN** navigation honors Planner's unsaved Portions departure guard when active and opens Planner's meal-plan tab for the converged round's absolute Monday (`/planner?weekOffset=0&referenceWeekStartDate=<monday>`) without assigning recipes, closing voting, or locking the week

#### Scenario: Direct Discovery entry still shows the celebration card during convergence

- **WHEN** a voter is already on `/discovery` when convergence arrives or navigates directly to `/discovery` (such as from a shared nudge link) while converged
- **THEN** `/discovery` continues displaying the green `Menu's in!` celebration card with `See your matches` without auto-redirecting away from `/discovery`

#### Scenario: Converged round with unavailable week identity falls back safely

- **WHEN** the session phase reads `converged` without a valid absolute Monday week identity
- **THEN** activating the primary bottom-navigation link falls back to `/discovery` rather than navigating to a guessed week

### Requirement: Configure Quick Votes family-wide in Settings

Settings SHALL provide a family-wide **Quick Votes** preference stored in `family_settings`, defaulting to off with a default target of 16 likes and accepting any positive integer target (`>= 1`). An inline subtitle caption SHALL explain that Quick Votes pauses gently after a short batch of likes and applies to everyone in the family, without a separate accordion disclosure. Read or save failures SHALL preserve state and offer inline retry without blocking Discovery.

#### Scenario: Default Quick Votes state when unconfigured

- **WHEN** a household opens Settings and no `quick_votes` setting is stored
- **THEN** the Quick Votes switch is off and the inline family-scope subtitle caption is visible without an accordion disclosure
- **AND** Discovery behaves with Quick Votes disabled

#### Scenario: Enable Quick Votes and set a custom positive target

- **WHEN** a member enables Quick Votes in Settings and sets the target to a positive integer such as `12` or `24`
- **THEN** the target is persisted family-wide in `family_settings` and applies across household devices
- **AND** invalid values below `1` or non-integer inputs are rejected inline without saving

#### Scenario: Settings read or save fails

- **WHEN** loading or saving `quick_votes` fails because the backend is unreachable or returns an error
- **THEN** Settings displays an inline recoverable error with retry, without falsely claiming the setting was saved
- **AND** Discovery falls back safely to Quick Votes disabled rather than blocking swiping

### Requirement: Keep Discovery swiping counter-free during Quick Votes

While Quick Votes is enabled and a member is swiping through Discovery cards, the voting view SHALL NOT display any like count, remaining count, target quota, or progress bar. Dislikes (passes) SHALL NOT count toward the Quick Votes target.

#### Scenario: Swiping with Quick Votes enabled

- **WHEN** a member views and swipes cards in Discovery with Quick Votes enabled and target `16`
- **THEN** the card stack and thumb vote controls render without any numerical progress indicator or quota badge
- **AND** passing on recipes does not advance toward the Quick Votes check-in

### Requirement: Present a calm non-blocking Quick Votes check-in after reaching target likes

Outside a locked Pass the phone turn, when Quick Votes is enabled and a member reaches the target likes with cards remaining and the round not converged, Discovery SHALL show a non-converged **"Your picks are in!"** check-in card with no like count, offering **Keep voting**, **Pass the phone** (when enabled with another member), and **Nudge family** (when a collecting round is open), while navigation remains usable.

#### Scenario: Reach target likes with cards remaining in an open round

- **WHEN** Quick Votes is enabled with target `16`, Pass the phone is enabled in a multi-member household, and a member likes their 16th recipe in the current visit while more cards remain and the round is `collecting`
- **THEN** Discovery shows **"Your picks are in!"** with no displayed like count
- **AND** the card offers **Pass the phone**, **Nudge family**, and **Keep voting**, while bottom navigation stays available to leave

#### Scenario: Pass the phone disabled or no open round

- **WHEN** the Quick Votes check-in appears with Pass the phone disabled on the device or without an active `collecting` round
- **THEN** the disabled or unavailable action is omitted while **"Your picks are in!"** and **Keep voting** remain usable

### Requirement: Repeat Quick Votes cadence on Keep voting and start fresh on return

Activating **Keep voting** on the Quick Votes check-in card SHALL reset the current visit's turn counter, dismiss the check-in card immediately without refetching the stack, and resume at the next remaining card so the check-in repeats after another `targetLikes` likes. Navigating away from Discovery and returning later—or switching the active member—SHALL start a fresh turn at zero likes without showing a stale check-in card or requiring a tap to resume.

#### Scenario: Keep voting repeats after another target batch

- **WHEN** a member taps **Keep voting** on the check-in card after 16 likes
- **THEN** the check-in card closes immediately and the next unvoted card in the existing stack appears without resetting stored votes
- **AND** after another 16 likes while cards remain and the round has not converged, **"Your picks are in!"** appears again

#### Scenario: Return to Discovery after navigating away

- **WHEN** a member reaches the Quick Votes check-in card (or likes several cards), navigates away to Home or Planner, and later returns to Discovery
- **THEN** Discovery opens directly onto the unvoted card stack with a fresh turn counter and no check-in prompt blocking voting

### Requirement: Complete locked Pass the phone turns on Quick Votes target with direct return

When Quick Votes is enabled during a locked Pass the phone turn, reaching the target likes with cards remaining and no convergence SHALL show the button-free celebration card (`Nice picks, {name}!`). With 3+ household members, **Pass the phone** SHALL appear below the card to chain to another member or unlock directly to the origin; with 2 members, it SHALL be omitted. Activating **Back to {origin}** on the Handoff Dock SHALL return directly without a confirmation modal.

#### Scenario: Child reaches Quick Votes target during Pass the phone

- **WHEN** Maya is voting in a locked Pass the phone turn from Alex with Quick Votes target `16` and likes her 16th recipe while more cards remain
- **THEN** Discovery displays the pure celebration card `Nice picks, Maya!` with no action buttons inside the card
- **AND** activating **Back to Alex** on the Handoff Dock settles pending votes and returns directly to Alex without an extra confirmation modal

### Requirement: Prioritize household convergence and exhausted-queue fallback over Quick Votes

Authoritative household convergence (`"Menu's in!"`) SHALL always take precedence over the Quick Votes check-in card, including on the target-reaching like or while the check-in card is already displayed. Exhausting the Discovery queue before reaching the Quick Votes target SHALL display the existing exhausted-queue wrap-up (`"That's a wrap!"` or the locked kid wrap-up) rather than the Quick Votes check-in.

#### Scenario: Target-reaching like triggers household convergence

- **WHEN** a member's 16th like (or another member's live update while viewing **"Your picks are in!"**) causes the voting session to converge
- **THEN** Discovery immediately displays `"Menu's in!"` instead of the Quick Votes check-in

#### Scenario: Queue runs out before target likes

- **WHEN** Quick Votes target is `16` and the member finishes all remaining cards with only 6 likes
- **THEN** Discovery shows `"That's a wrap!"` (or `Nice picks, {name}!` in a locked turn) rather than **"Your picks are in!"**

### Requirement: Opt in to Pass the phone per device in Settings

Settings SHALL provide a **Pass the phone** preference stored per device (defaulting to off) with a compact toggle and a collapsed-by-default **How it works** disclosure. When fewer than two household members are loaded, the section SHALL inform the person that another household member is needed before handoff appears. Enabling or disabling this device preference SHALL NOT modify backend household settings or other devices.

#### Scenario: Default state on a personal device

- **WHEN** a household member opens Settings on a device that has never enabled Pass the phone
- **THEN** the Pass the phone switch is off and the **How it works** details are collapsed
- **AND** Discovery's exhausted-queue screen does not show Pass the phone

#### Scenario: Expand How it works in Settings

- **WHEN** a person activates the **How it works** disclosure in Settings
- **THEN** warm, plain-language guidance expands inline explaining that after finishing your cards you can pass your phone to the kids while the rest of the app stays tucked away, and that it only turns on for this device

#### Scenario: Single-member guidance in Settings

- **WHEN** only one household member is loaded in Settings
- **THEN** the Pass the phone section shows an inline note that another household member must be added above before Pass the phone appears after voting

### Requirement: Offer Pass the phone on the exhausted queue when opted in

When Pass the phone is enabled on this device, at least two household members are loaded, and the session is not converged, Discovery SHALL offer a localized **Pass the phone** control on the exhausted-queue ("That's a wrap!") screen. While cards remain in the stack, when disabled, with fewer than two members, or while converged, Discovery SHALL NOT show the trigger or add handoff chrome to the voting view. Opening it SHALL NOT submit votes, switch members, or navigate.

#### Scenario: Cards remain in the stack

- **WHEN** a member views Discovery with cards remaining, even with Pass the phone enabled on the device
- **THEN** the voting view shows only the recipe card stack and thumb vote controls without any Pass the phone trigger

#### Scenario: Queue exhausted with opt-in enabled in a multi-member household

- **WHEN** a member's queue is empty, Pass the phone is enabled on this device, two or more members are loaded, and the session is not converged
- **THEN** the exhausted-queue screen offers Pass the phone alongside its existing actions

#### Scenario: Opt-in disabled or single-member household

- **WHEN** Pass the phone is disabled on this device OR only one household member is loaded
- **THEN** no Pass the phone control is shown on the exhausted-queue screen

#### Scenario: Converged round while unlocked

- **WHEN** the session is converged in an unlocked state and Discovery shows its celebration card
- **THEN** no Pass the phone control is shown and the celebration card is unchanged

### Requirement: Choose the next member from a scrollable list without completion cues

Opening **Pass the phone** SHALL present a scrollable, keyboard-operable dropdown list of loaded household members in household order, each at least 48 by 48 CSS px, excluding the current member. The list SHALL NOT show, order by, or imply whether a member has voted, finished, or still needs to vote. Dismissing it SHALL leave selection, votes, queue, and route unchanged.

#### Scenario: Open the scrollable chooser

- **WHEN** the current member Alex opens Pass the phone in a household of Alex, Sam, Maya, and Léo
- **THEN** Sam, Maya, and Léo are offered in household order inside a scrollable list and Alex is excluded
- **AND** no choice carries a voted, done, waiting, or count indicator

#### Scenario: Dismiss the chooser

- **WHEN** the chooser list is open and the person dismisses it via the toggle, Escape, or outside activation
- **THEN** the list closes, focus returns to the Pass the phone control, and member selection, queue, and route are unchanged

### Requirement: Show a handoff curtain before revealing the next queue

Choosing a member SHALL immediately lock navigation to Discovery and show a minimal full-screen handoff curtain over the view and bottom dock (`Hand the phone to {name}`, `Let's go, {name}!`, and `Cancel`). While shown, no cards, vote controls, 5-tab navigation, or prior queue content SHALL be visible or operable, and stray routes SHALL redirect to Discovery. Cancelling SHALL clear the lock and return unchanged.

#### Scenario: Curtain hides the previous turn and locks navigation

- **WHEN** Alex chooses Maya in the chooser
- **THEN** navigation enters locked mode immediately and a minimal full-screen curtain reading in effect "Hand the phone to Maya" with a confirm action reading in effect "Let's go, Maya!" and a cancel action is shown and covers navigation
- **AND** Alex's wrap-up state, vote controls, and normal navigation tabs are neither visible nor operable

#### Scenario: Cancel the handoff

- **WHEN** the curtain for Maya is shown and the person cancels
- **THEN** the lock clears, Discovery returns to Alex's wrap-up state as it was with normal navigation restored, selection remains Alex, and no vote is submitted

### Requirement: Switch to the confirmed member in a locked Discovery turn

Confirming the curtain SHALL record the starting member as the local handoff origin, select the chosen member, stay on Discovery, and load their Supper queue without revealing the previous member's cards. While locked, bottom navigation SHALL show only the quiet Handoff Dock (`{name}'s turn` and **Back to {origin}**), stray routes SHALL redirect to Discovery, the voting view SHALL stay clean, and an empty locked queue SHALL show a pure celebration card without action buttons.

#### Scenario: Confirm the handoff into locked Discovery

- **WHEN** Maya confirms the curtain handed off from Alex
- **THEN** Maya is the selected member, the route remains Discovery, and Maya's queue loads excluding only recipes Maya has already voted on
- **AND** the bottom navigation tabs are replaced by the quiet Handoff Dock naming Maya and offering Back to Alex, while the card voting area remains clean

#### Scenario: Locked member finishes their queue

- **WHEN** Maya confirms the curtain (or swipes their last card) and Maya's queue is empty while not converged
- **THEN** Discovery shows joyful celebratory copy naming Maya (`Nice picks, Maya!`), with no subtext or buttons inside the celebration card
- **AND** Planner, Capture, Nudge family, and Refresh recipe suggestions are not shown
- **AND** when at least three household members are loaded, **Pass the phone** is offered below the celebration card; in a two-member household, it is omitted

#### Scenario: Chain directly from one locked wrap-up to another member

- **WHEN** Maya is on the locked celebration card (`Nice picks, Maya!`) handed off from Alex in a household with Alex, Sam, and Maya, and selects Sam from **Pass the phone**
- **THEN** the handoff curtain opens for Sam while preserving Alex as the handoff origin
- **AND** cancelling the curtain keeps Maya locked on `Nice picks, Maya!` with Alex as the origin
- **AND** confirming the curtain switches to Sam while the Handoff Dock continues offering **Back to Alex**

#### Scenario: Return directly to the origin member from the locked wrap-up chooser

- **WHEN** Maya is on the locked celebration card (`Nice picks, Maya!`) handed off from Alex and selects Alex from **Pass the phone**
- **THEN** pending votes settle, selection switches back to Alex immediately without a curtain, the handoff lock clears, the 5-tab navigation dock is restored, and a non-blocking saved-votes confirmation is shown

### Requirement: Exit, converge, and recover safely from a locked turn

Activating **Back to {origin}** on the Handoff Dock SHALL require confirmation while cards remain and return directly once the locked queue is empty. Returning via the dock or a converged celebration card SHALL restore the origin member, restore the 5-tab dock, and show a non-blocking saved-votes confirmation. Selection failure SHALL keep the current surface with retry, and a missing origin member SHALL clear the lock automatically.

#### Scenario: Early exit from the Handoff Dock requires confirmation

- **WHEN** someone activates **Back to Alex** on the Handoff Dock while Maya still has cards remaining
- **THEN** a confirmation dialog asks whether to return to Alex, with options to return or keep voting
- **AND** choosing keep voting leaves Maya selected in the locked turn

#### Scenario: Returning to the origin after finishing shows calm closure confirmation

- **WHEN** someone activates **Back to Alex** on the Handoff Dock after Maya's queue is empty (or confirms the mid-stack dialog)
- **THEN** Alex becomes the selected member without an extra prompt when empty, any pending votes from Maya settle first, the 5-tab navigation dock is restored, and a non-blocking confirmation message greets Alex and confirms that Maya's votes are saved

#### Scenario: Sibling turn happens cleanly via direct handoff or Quick Votes check-in return

- **WHEN** Alex hands off from their Quick Votes check-in (`"Your picks are in!"`) to Maya and later returns from Maya's turn with cards still remaining in Alex's queue
- **THEN** Alex lands back on `"Your picks are in!"` with **Pass the phone** immediately available without voting another round
- **AND** when Alex returns from Maya's wrap-up in an exhausted queue, Alex can likewise immediately open **Pass the phone** to hand off to Léo

#### Scenario: Selection or return fails

- **WHEN** confirming a handoff OR returning to the origin member fails because member selection rejects
- **THEN** the current surface remains with a localized error and a retry, selection stays unchanged, and no wrong-member queue is revealed

#### Scenario: Round converges during a locked turn

- **WHEN** the session becomes converged while the curtain is shown or during Maya's locked turn
- **THEN** Discovery shows the celebration card whose action settles any pending votes, switches selection back to Alex, restores the normal dock with the saved-votes confirmation, and opens Planner as Alex

#### Scenario: Locked origin member no longer exists

- **WHEN** a locked handoff session loads and the stored origin member ID is no longer in the household member list
- **THEN** the handoff lock clears automatically, the normal navigation dock is restored, and the app recovers without stranding the user

### Requirement: Attribute in-flight votes to the member who cast them

A vote cast before a handoff or return SHALL be recorded for the member who cast it, even if it is still being submitted when the switch is confirmed. Confirming a handoff or returning to the origin SHALL NOT complete the member switch until earlier votes from this page have settled. A failed earlier vote SHALL NOT be resubmitted for the incoming or returning member.

#### Scenario: Swipe last card then immediately pass the phone

- **WHEN** Alex swipes their final recipe and confirms a handoff to Maya before the vote request completes
- **THEN** the vote is sent with Alex's member header, not Maya's
- **AND** Maya's queue is loaded only after Alex's pending vote has settled

#### Scenario: Earlier vote fails

- **WHEN** a member's last vote fails while a handoff or return is waiting to settle
- **THEN** the failed vote is not replayed under the next member's identity and the next queue loads normally

### Requirement: Expose read-only Discovery and cooldown counts in management status

An authenticated `GET /api/management/discovery-status` request SHALL return the persisted counts of ready, undeleted recipes currently eligible for Discovery (`inDiscoveryCount`) and currently suppressed by cooked cooldown (`inCooldownCount`), without recomputing cooked cooldown or modifying recipe state.

#### Scenario: Return persisted Discovery and cooldown counts

- **WHEN** an authenticated caller requests `GET /api/management/discovery-status`
- **THEN** the API returns HTTP 200 with `inDiscoveryCount` equal to the count of ready, undeleted recipes with `isDiscoverable` true and `inCooldownCount` equal to the count of ready, undeleted recipes with `cookedSuppressed` true

#### Scenario: Read does not recompute cooked cooldown

- **WHEN** `GET /api/management/discovery-status` is called after recipes are cooked or cooldown time passes without a Dreaming run
- **THEN** the endpoint returns the persisted database counts without mutating `cookedSuppressed` or `isDiscoverable`

### Requirement: Display Discovery and cooldown status card in Settings

`/profile/settings` SHALL display a **Discovery** section strictly below **Search index** (and above **Failed imports**) showing the **In discovery** and **In cooldown** counts as read-only status tiles without duplicating counts in the heading, including when `inCooldownCount` is `0`.

#### Scenario: Render Discovery and cooldown counts below Search index

- **WHEN** a household member opens `/profile/settings` and `GET /api/management/discovery-status` succeeds
- **THEN** the **Discovery** card appears strictly below **Search index** with read-only **In discovery** and **In cooldown** tiles showing the returned counts

#### Scenario: Render zero cooldown state without hiding the tile

- **WHEN** `inCooldownCount` is `0`
- **THEN** the **In cooldown** tile remains visible displaying `0`

#### Scenario: Surface loading and recoverable error states

- **WHEN** `GET /api/management/discovery-status` is pending or fails
- **THEN** the card displays a status loading message while pending or an inline alert with a retry control on failure

### Requirement: Navigate from Settings Discovery card to Discovery-filtered Recipes

The Settings **Discovery** card SHALL provide a solid Garden **View discovery recipes** action (`>= 48 x 48 CSS px`) that navigates directly to `/recipes?discoverableOnly=true`.

#### Scenario: Open Recipes filtered to Discovery

- **WHEN** the household member activates **View discovery recipes** in `/profile/settings`
- **THEN** the app navigates to `/recipes?discoverableOnly=true` with the Discovery filter active

### Requirement: Explain Discovery eligibility and cooldown in a How it works flyout

The Settings **Discovery** card SHALL include a collapsed-by-default **How it works** disclosure (`aria-expanded`, toggling to **Hide details** when open) that explains Supper and **Ask the Family** eligibility, automatic cooldown for current-week planned and recently cooked recipes, and a closing Garden-ink line confirming that cooldown recipes stay searchable in **Recipes** anytime.

#### Scenario: Toggle the How it works flyout

- **WHEN** the household member activates **How it works** in the Settings **Discovery** card
- **THEN** the disclosure expands (`aria-expanded="true"`), updates its label to **Hide details**, and displays the eligibility, cooldown, and searchability explanation with the Garden-ink closing line

### Requirement: Report the required like count with the voting session

Every voting session snapshot, in every phase, SHALL include consensusThreshold: the number of likes a recipe needs to be a match under Calculate consensus from all stored members. A change to the stored family members SHALL be reflected in the next published or read snapshot.

#### Scenario: Unowned session

- **WHEN** four members are stored and no week owns voting
- **THEN** the session read reports phase unowned and consensusThreshold three

#### Scenario: Family size changes

- **WHEN** a fifth member is added to a family of four
- **THEN** the refreshed snapshot reports consensusThreshold three
- **AND** adding a sixth reports four
