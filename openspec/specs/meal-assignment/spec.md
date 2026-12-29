# Meal assignment Specification

## Purpose

Let household members choose recipes for dated planner slots, assign them, and resolve occupied targets through caller-specific recovery without conflating suggestions with persisted assignments.

## Evidence and qualifications (non-normative)

These requirements were relocated unchanged from the combined meal-planning specification. Applicable [historical qualifications](../meal-planning/spec.md#evidence-and-qualifications-non-normative) and the [durable meal-planning evidence record](https://github.com/AlexandreBrisebois/whats-for-supper/blob/46234524072c1df2ca7f67b40d592559770bd440/docs/openspec-baseline/meal-planning.md) transfer with them, including BSL/U/A identifiers, partial-success limits and deferred runtime qualification. Relocation establishes no new API/browser/database/model guarantee.

## Related owners (non-normative)

Cross-capability requirement references resolve to the following authoritative owners:

- [Resolve supper dates through the deployment calendar](../deployment-calendar/spec.md#requirement-resolve-supper-dates-through-the-deployment-calendar)
- [Keep relative operations anchored to their intended calendar week](../deployment-calendar/spec.md#requirement-keep-relative-operations-anchored-to-their-intended-calendar-week)
- [Return seven dates from the deployment calendar week](../meal-planning/spec.md#requirement-return-seven-dates-from-the-deployment-calendar-week)
- [Compose voting suggestions separately from persisted assignments](../meal-planning/spec.md#requirement-compose-voting-suggestions-separately-from-persisted-assignments)
- [Submit dated-source movement through the protected operation](../meal-rescheduling/spec.md#requirement-submit-dated-source-movement-through-the-protected-operation)
- [Defer the exact dated recipe through a protected operation](../meal-rescheduling/spec.md#requirement-defer-the-exact-dated-recipe-through-a-protected-operation)
- [Delete the recipe-free entry before clear follow-up work](../meal-rescheduling/spec.md#requirement-delete-the-recipe-free-entry-before-clear-follow-up-work)

## Incoming Tomorrow reconciliation (non-normative)

The accepted Tomorrow change from upstream commit `8357a8bd` (PR #242, merged at `e4a48c85`) is incorporated under the current owners. Its normative blocks are copied exactly from upstream. This supersedes the original split snapshot only for the changed/added Tomorrow requirements; all other original blocks and evidence records remain intact. See the [upstream change design](../../changes/archive/2026-10-16-tomorrow-preserve-meals/design.md) and [recorded acceptance evidence](../../changes/archive/2026-10-16-tomorrow-preserve-meals/tasks.md). This reconciliation did not rerun application/runtime qualification.

- [Preserve the Tomorrow supper chain across weeks](../meal-rescheduling/spec.md#requirement-preserve-the-tomorrow-supper-chain-across-weeks)
- [Reject unsafe Tomorrow movement before mutation](../meal-rescheduling/spec.md#requirement-reject-unsafe-tomorrow-movement-before-mutation)
- [Persist Tomorrow as one calendar change](../meal-rescheduling/spec.md#requirement-persist-tomorrow-as-one-calendar-change)
- [Refresh every week touched by Tomorrow](../meal-rescheduling/spec.md#requirement-refresh-every-week-touched-by-tomorrow)

## Requirements

### Requirement: Carry an empty planner day into recipe selection

For an ordinary displayed day with no recipe ID and status other than three, the planner SHALL offer Quick Find and Search library from its planning pivot. Both paths SHALL carry that day's array index and the selected week offset. Search navigation SHALL use addToDay and weekOffset query parameters.

#### Scenario: Choose Quick Find for an empty day

- **WHEN** a person opens an ordinary empty day's pivot and chooses Quick Find
- **THEN** Quick Find opens with that day index and selected week offset

#### Scenario: Search from the pivot

- **WHEN** a person chooses Search library for day index two in week one
- **THEN** navigation targets /recipes?addToDay=2&weekOffset=1

### Requirement: Select a returned Quick Find recipe for the target day

Quick Find SHALL offer Select for an available recipe card and pass that recipe to the planner's selection handler. Select SHALL be disabled during suggestion loading, with no current recipe or on the terminal Search Library card. A targeted Search Library link SHALL retain the day index and week offset.

#### Scenario: Select an available card

- **WHEN** a person activates Select on a returned recipe card for the empty target
- **THEN** the planner receives that card's recipe identity, name and image reference for assignment

#### Scenario: Continue into targeted Search

- **WHEN** targeted Quick Find displays its terminal Search Library card
- **THEN** Select is disabled and its library link includes addToDay and weekOffset

### Requirement: Present the targeted recipe-detail planning action

Search with valid addToDay, weekOffset and captured reference SHALL retain its dated target while detail opens. An unassigned target action SHALL name that destination and use the loaded recipe without another day prompt. A confirmed identical dated meal SHALL use Planned navigation instead of assignment. Invalid/incomplete context SHALL show correction feedback rather than assign Tonight. Changing a proposed day SHALL be explicit and preserve the recipe.

#### Scenario: Open detail in planning context

- **WHEN** a recipe detail is opened from Search targeting a specific planner day
- **THEN** detail offers the planning action for that target rather than requiring selection of another day

#### Scenario: Use the loaded recipe

- **WHEN** a person activates that planning action with a loaded recipe
- **THEN** the chosen recipe and parsed target are passed into assignment

#### Scenario: Another occurrence does not replace an explicit target

- **WHEN** a recipe is saved on Wednesday and Search explicitly targets an unassigned Friday
- **THEN** Friday remains the visible planning destination; Wednesday does not silently retarget or label Friday Planned

### Requirement: Read the explicit Search target before assignment

Before assignment, recipe selection SHALL read the captured target and classify its recipe, status and non-cooking plan. An ordinary empty supper SHALL use guarded assignment. A different recipe SHALL enter replacement recovery; a non-cooking plan SHALL require explicit replacement confirmation. A failed or unusable read SHALL block submission. The read SHALL NOT reserve the slot.

#### Scenario: Ordinary empty target is returned

- **WHEN** the target read returns a dated ordinary day without a normalized recipe
- **THEN** Search posts the chosen recipe to that explicit week and index with requireEmpty true and its captured reference

#### Scenario: Target now has a recipe

- **WHEN** the target read returns a different movable recipe rather than a Cooked or AwaitingConsensus target
- **THEN** the initial selection enters recovery rather than posting the new assignment directly

### Requirement: Submit chosen-recipe assignment through the protected operation

Chosen-recipe assignment SHALL send JSON weekOffset, dayIndex and recipeId to POST /api/schedule/assign. Names and image references SHALL remain browser display inputs. Access SHALL follow household-identity's Authenticate protected API requests independently requirement; the assignment action SHALL add no member-existence lookup.

#### Scenario: Submit the selected identity

- **WHEN** an authorized browser assigns recipe R to index two of week one
- **THEN** it posts weekOffset one, dayIndex two and recipeId R without name or image fields

#### Scenario: Household access is absent

- **WHEN** the POST has no accepted household credential
- **THEN** the shared API authentication gate rejects it independently of page access or member selection

### Requirement: Resolve assignment dates from the server week

Assignment SHALL resolve the requested week's Monday using the same deployment-calendar-relative week interpretation as Return seven dates from the deployment calendar week, then add dayIndex days. The posted target SHALL use relative week/index values rather than a client-supplied date.

#### Scenario: Assign Monday of the current week

- **WHEN** an accepted assignment uses weekOffset zero and dayIndex zero
- **THEN** its target date is Monday of the deployment-local current week

#### Scenario: Assign within another supported week

- **WHEN** an accepted assignment uses a supported relative week and an ordinary index from zero through six
- **THEN** its target date is that week's Monday plus the index in days

### Requirement: Ensure a weekly plan for assignment

Before creating the empty-date calendar entry, assignment SHALL ensure the requested week's weekly plan exists. A missing plan SHALL be created as Draft; an existing plan SHALL retain its week status through assignment. Planned day status SHALL remain distinct from Draft, VotingOpen and Locked week status.

#### Scenario: No weekly plan exists

- **WHEN** assignment reaches a week with no weekly plan and plan persistence succeeds
- **THEN** a Draft weekly plan exists for that Monday before calendar assignment is saved

#### Scenario: Existing week status is retained

- **WHEN** an ordinary empty date is assigned in a week with an existing Draft, VotingOpen or Locked plan
- **THEN** assignment leaves that week status unchanged

### Requirement: Persist a planned recipe entry for an empty date

When no calendar entry exists for the resolved date and assignment persistence succeeds, assignment SHALL create a new calendar entry with a generated identity, that date, the chosen recipe ID, default meal slot zero and day status Planned zero.

#### Scenario: Empty date receives the chosen recipe

- **WHEN** the resolved date has no calendar entry and the save succeeds
- **THEN** a new Planned entry associates the chosen recipe with that date

#### Scenario: Default supper slot

- **WHEN** an empty-date assignment creates an entry without a supplied meal slot
- **THEN** the entry uses meal slot zero

### Requirement: Invoke assignment follow-up work in order

After the calendar save succeeds, assignment SHALL await the target week's grocery recomputation, retrieve its schedule, attempt week_updated publication and then attempt fill_the_gap_invalidated publication for that offset, passing the request's connection exclusion identity to those two publications. Delivery and browser application SHALL remain governed by household-live-updates.

#### Scenario: Follow-up work completes

- **WHEN** empty-date persistence and all follow-up work complete without throwing
- **THEN** recomputation precedes schedule retrieval, which precedes week publication and then fill-the-gap invalidation

#### Scenario: Follow-up rejects

- **WHEN** an awaited follow-up step throws after calendar persistence
- **THEN** assignment does not reach its successful response through that invocation

### Requirement: Return the assignment success envelope

When empty-date assignment and its awaited follow-up work complete, the API SHALL return 200 with data.message equal to Recipe assigned and data.displacedRecipe null. The selected browser callers SHALL await completion without requiring either response field to continue.

#### Scenario: Empty-date operation completes

- **WHEN** the protected empty-date assignment completes successfully
- **THEN** the response contains data.message and null data.displacedRecipe

#### Scenario: Browser completion does not depend on the message

- **WHEN** the selected browser caller's assignment request resolves
- **THEN** it continues its local follow-up without inspecting the response message or displacement data

### Requirement: Show the chosen recipe optimistically in Planner

Planner's empty-day selection SHALL immediately display the chosen recipe ID, name and image reference on the indexed day, set day status zero and clear non-cooking metadata before awaiting the POST. Other displayed days SHALL retain their content at this optimistic step.

#### Scenario: Assignment is pending

- **WHEN** the person selects a Quick Find recipe for an ordinary empty displayed day
- **THEN** that day shows the chosen recipe while assignment is pending

#### Scenario: Other days are displayed

- **WHEN** the optimistic indexed-day update is applied
- **THEN** the other day entries retain their prior content

### Requirement: Read assignment adjuncts after the Planner post

After its POST resolves, Planner's assignment path SHALL request a schedule read using the then-loaded week offset. Usable data SHALL update grocery items, week status and synchronization time without replacing the optimistic days through this follow-up. An unusable resolved read SHALL leave those adjuncts unchanged.

#### Scenario: Follow-up data is usable

- **WHEN** the Planner follow-up returns usable schedule data
- **THEN** grocery items use the supplied list or an empty list, week status uses the returned value or zero, and synchronization time advances

#### Scenario: Follow-up resolves without usable data

- **WHEN** that read resolves without usable schedule data
- **THEN** assignment returns without updating those adjuncts through this read

### Requirement: Finish or recover the Planner Quick Find selection

After Planner assignment and its follow-up read resolve, the planner SHALL close Quick Find and clear selection/pivot handoff state. If either rejects, it SHALL restore the captured pre-assignment local schedule, request week initialization, then show an error toast while leaving the Quick Find selection available unless dismissed separately. Local restoration SHALL NOT imply server rollback.

#### Scenario: Quick Find selection completes

- **WHEN** assignment and its follow-up read resolve for the empty target
- **THEN** Quick Find closes and selected-day and pending pivot handoff state clear

#### Scenario: Assignment path rejects

- **WHEN** the POST or Planner follow-up read rejects without separate dismissal
- **THEN** local restoration is attempted, week initialization is requested, and Quick Find remains available with error feedback inviting another attempt

### Requirement: Show pending targeted detail submission and allow another attempt

During detail planning, pending state SHALL suppress duplicate submission and expose saving feedback. Failure SHALL retain the selected recipe and date with visible recovery. A confirmed rejection SHALL permit a safe retry; an uncertain write SHALL require an authoritative check before another write. Settling a callback alone SHALL NOT establish success or permission to repeat it.

#### Scenario: Detail planning action is pending

- **WHEN** the targeted detail callback has not settled
- **THEN** its primary planning action is disabled

#### Scenario: Targeted assignment fails

- **WHEN** the targeted Search read or assignment rejects while detail remains open
- **THEN** detail remains available with visible failure feedback; a confirmed no-write rejection permits another attempt, while an uncertain write requires checking first

### Requirement: Return targeted Search assignment to Planner

After confirmed recipe-detail assignment, Search SHALL return to the captured Planner week/day and reference Monday. Planner SHALL read that week, scroll the target day card into view, and apply a temporary highlight ring that removes itself after about 3 seconds, without a redundant confirmation toast. Existing inline banners SHALL be retained without adding a Refresh control.

#### Scenario: Search assignment resolves

- **WHEN** explicit-target Search assignment resolves for index two in week one
- **THEN** navigation targets Planner index two in week one with the captured reference, scrolls the day into view after authoritative reading, highlights the card, and emits no redundant success toast or persistent banner

#### Scenario: Planner receives success feedback parameters

- **WHEN** Planner receives a truthy success value and a dayIndex for an empty-slot assignment
- **THEN** it reads the captured week, clears the transient `success` URL parameter, scrolls the matching day card into view with reduced-motion support, and applies the temporary highlight ring without showing a toast

#### Scenario: Highlight ring fades after planning

- **WHEN** the highlight ring has been shown on the planned day card for about 3 seconds
- **THEN** the ring fades out and the card returns to its normal border without a layout shift
- **AND** under `prefers-reduced-motion: reduce` the ring is removed without animation

#### Scenario: Highlight is superseded or abandoned

- **WHEN** the person changes week, plans another meal, or leaves Planner before the ring fades
- **THEN** the earlier ring is cleared and no stale timer re-applies or clears a newer ring

#### Scenario: Replacement receipt outlives the ring

- **WHEN** a replacement or spillover receipt is shown with the highlighted card
- **THEN** the receipt stays under its existing rules after the ring has faded

### Requirement: Advance Quick Find suggestions without changing the plan

Quick Find SHALL use Skip to advance from a returned recipe to the next card, then offer Start Over on its terminal library card. Advancing SHALL reset the flipped view without submitting assignment, move, defer, removal or validation. With no returned recipes it SHALL disable advancement and show No more picks.

#### Scenario: Skip a suggestion

- **WHEN** a person activates Skip with a returned recipe displayed
- **THEN** the next card is displayed without changing the scheduled assignment

#### Scenario: Restart or exhaust the deck

- **WHEN** the terminal card is displayed with recipes available, or no recipes were returned
- **THEN** Start Over returns to the first card in the former case and advancement is disabled in the latter

### Requirement: Enter recovery before replacing an occupied Planner day

Choosing `Replace <Day>'s supper` (`supper-dishes`), or picking a `main` replacement from a meal day's Planner Suggestions, Search or Home Change plan, SHALL keep the original slot and chosen recipe before posting. Recovery SHALL name the meal (`+ <n> dishes` when multi-dish) and date and offer Tomorrow, Next Week or removal, plus Back and Close, preserving the meal on dismissal. `Add to <Day>'s supper` SHALL skip recovery.

#### Scenario: Occupied Quick Find target

- **WHEN** a person selects a `main`-role replacement for a displayed dated meal day from Quick Find / Suggestions or Search
- **THEN** recovery opens directly for the whole meal without an extra add-or-replace step and without first posting that replacement

#### Scenario: Replace chosen from the add-or-replace step

- **WHEN** a person plans a recipe for an occupied meal day from Recipe Detail or `PlanningDayChooser` and chooses `Replace <Day>'s supper`
- **THEN** recovery opens for the whole meal without first posting the new recipe

#### Scenario: Dismiss the recovery choice

- **WHEN** Back or Close is activated before an action starts
- **THEN** no mutation is submitted, the original meal remains and the selected replacement can be resumed

#### Scenario: Adding a dish opens no recovery

- **WHEN** a person selects a recipe for a dated meal day and chooses `Add to <Day>'s supper`
- **THEN** no recovery opens and the recipe is added as a dish of that supper

### Requirement: Resolve the previous Planner meal before replacement

Planner recovery SHALL await the selected prior-meal operation before assigning the chosen replacement. Tomorrow SHALL request Tomorrow movement to the next day, using next-week Monday from Sunday, and require committed movement before replacement. Save for Next Week SHALL submit exact source date, recipe ID and captured source offset plus one to defer, retaining the captured reference Monday. Drop SHALL request date deletion. These separate requests SHALL NOT imply an atomic replacement.

#### Scenario: Move to tomorrow

- **WHEN** recovery chooses Tomorrow for a day from Monday through Saturday
- **THEN** a same-week Tomorrow operation with explicit source index commits before replacement assignment starts

#### Scenario: Sunday or next-week choice

- **WHEN** recovery chooses Tomorrow on Sunday or Save for Next Week on any day
- **THEN** it respectively requests next-offset Monday movement or explicit-date defer starting at captured source offset plus one before replacement

#### Scenario: Quick Replace while planning next week

- **WHEN** the captured reference Monday is October 12, 2026, the occupied source is October 21 at offset one, and Quick Replace recovery chooses Save for Next Week
- **THEN** the prior recipe is deferred starting October 26 at offset two, followed by assignment of the selected replacement to October 21
- **AND** an earlier free slot in October 19–25 is not selected for the prior recipe

#### Scenario: Current-week recovery

- **WHEN** Quick Replace recovery chooses Save for Next Week for a source in captured offset zero
- **THEN** the prior recipe's destination search begins at offset one

#### Scenario: Captured recovery survives calendar rollover

- **WHEN** recovery captures reference Monday October 12 and source October 21 at offset one, but requests complete after deployment Monday October 19 begins
- **THEN** deferral still starts October 26 and replacement still targets October 21

#### Scenario: Drop prior assignment

- **WHEN** recovery chooses Drop
- **THEN** it awaits deletion for the captured date before assigning the replacement

### Requirement: Retain completed Planner recovery work across replacement failure

Planner SHALL suppress additional recovery submissions while its handler is pending. Once prior-meal resolution returns, it SHALL remember that completion while recovery remains open. Rejection SHALL request week initialization and show distinct move-failed or replacement-failed feedback. Retrying after remembered resolution SHALL attempt replacement without repeating the prior-meal operation.

#### Scenario: Repeated activation while pending

- **WHEN** the recovery action is activated again before its handler settles
- **THEN** no second recovery submission starts through that mounted handler

#### Scenario: Prior-meal operation fails

- **WHEN** prior-meal resolution rejects before completion is remembered
- **THEN** replacement is not submitted, recovery remains available and refresh plus move-failed feedback are requested

#### Scenario: Replacement fails after prior resolution

- **WHEN** the replacement assignment rejects after prior-meal resolution returned
- **THEN** recovery remains available with refresh and replacement-failed feedback, and retry omits the remembered prior operation

### Requirement: Complete Planner recovery after awaited assignment

After replacement assignment and its store follow-up resolve, Planner SHALL clear recovery and pivot selection, then request selected-week initialization. For a captured week-zero slot whose date is deployment-local today, it SHALL also invoke Today's assignment path. These follow-ups SHALL NOT establish a single request or combined-store transaction.

#### Scenario: Replacement is still pending

- **WHEN** the store assignment has not settled
- **THEN** the recovery-success initialization has not started

#### Scenario: Replacement resolves

- **WHEN** replacement and its store follow-up resolve
- **THEN** recovery closes and week initialization is requested after local selection state clears

### Requirement: Preserve caller-specific Search and Browse recovery routes

Search and Browse SHALL retain the original slot and selected replacement through recovery. They SHALL await committed Tomorrow movement, exact-source deferral beginning the source's following week, or confirmed removal before guarded assignment. Confirmed completion SHALL open the captured Planner target and show the result on that day, explaining the original meal only when it moved off screen. Unknown disposition SHALL block replacement until reconciled.

#### Scenario: Search or Browse uses Save for Next Week

- **WHEN** one of these callers resolves an occupied slot with the next-week action
- **THEN** it uses exact-source deferral beginning at the captured source offset plus one, consistently with Planner, including spill into a later week when necessary

#### Scenario: Recovery completes

- **WHEN** the prior operation and replacement resolve
- **THEN** the recipe-selection caller clears completed recovery and opens its captured Planner day showing the new recipe, explaining the original meal only when it moved off screen

### Requirement: Replace a stored assignment at the resolved date

When requireEmpty is omitted or false, for a supported occupied-date assignment whose persistence succeeds, the selected stored entry SHALL retain its identity/date, receive the chosen recipe ID, become Planned and clear non-cooking metadata. Existing week status SHALL remain unchanged. The accepted protected assignment and deployment-calendar-relative date requirements SHALL apply; no expected-recipe precondition is implied.

#### Scenario: Replace an ordinary recipe

- **WHEN** assignment saves against an occupied non-Sunday date
- **THEN** that stored entry contains the chosen recipe in Planned state without separately relocating the old recipe through assignment

#### Scenario: Replace skipped content

- **WHEN** assignment saves against a skipped entry
- **THEN** the selected entry becomes Planned with the chosen recipe and no non-cooking kind or label

### Requirement: Report Sunday carry-forward after replacement follow-ups

When requireEmpty is omitted or false and assigning Sunday displaces a stored recipe, assignment SHALL ensure the following week's plan and place that prior recipe on its Monday as Planned. With no Monday entry it SHALL create one. The response SHALL report prior recipe identity/name and destination offset/index under data.displacedRecipe only after all awaited follow-ups complete. Destination collision policy remains qualified outside this draft.

#### Scenario: Following Monday is absent

- **WHEN** Sunday replacement persists with a prior recipe and no next-Monday entry
- **THEN** that prior recipe is added to next Monday and the completed response identifies the destination as next offset and index zero

#### Scenario: Additional follow-up fails

- **WHEN** destination recomputation or publication throws after source persistence and source follow-ups
- **THEN** successful assignment response is not reached without establishing rollback of either saved date

### Requirement: Present Quick Find reads and failed-read retention

Opening Quick Find or changing its week offset SHALL request suggestions for that offset. Initial loading SHALL show Curating your stack and disable selection/advancement. A rejected suggestion read SHALL be logged and end loading without clearing an existing deck or showing dedicated Retry feedback. With no retained recipes the modal SHALL show No recipes found.

#### Scenario: Initial request is pending

- **WHEN** Quick Find opens before its first suggestion request settles
- **THEN** loading feedback appears and selection/advancement are disabled

#### Scenario: Suggestion request rejects

- **WHEN** the current suggestion request rejects
- **THEN** loading ends with any existing deck retained, or the no-recipes view if no deck exists

### Requirement: Reconcile Quick Find after an eligible invalidation signal

After initial fetching completes, Quick Find SHALL refetch when its week's nonzero invalidation version exceeds the last handled version. Only its latest outstanding fetch SHALL update the deck or finish loading. Replacement data SHALL clamp the current index to the new terminal-card boundary. Signal delivery SHALL remain household-live-updates-owned.

#### Scenario: Another week is invalidated

- **WHEN** only another week's invalidation version advances
- **THEN** the open modal does not refetch for that signal

#### Scenario: Newer fetch finishes before an older one

- **WHEN** a newer invalidation fetch applies before an older request resolves
- **THEN** the older result does not replace that applied deck

#### Scenario: Refreshed deck shrinks

- **WHEN** replacement suggestions have fewer recipe cards than the current index
- **THEN** the displayed index is clamped to the new terminal card

### Requirement: Inspect and dismiss the Quick Find deck

A nonterminal recipe card SHALL provide an explicit `aria-expanded` inline disclosure control to reveal and hide its description and ingredients without flipping the card away from its title and image. Quick Find SHALL display one progress indicator per returned recipe plus its terminal card with high-contrast Family Cookbook controls. Close or backdrop activation SHALL dismiss the modal without selecting a recipe and retire outstanding fetch results for that mount.

#### Scenario: Inspect recipe details

- **WHEN** a person activates the card details disclosure on a returned suggestion
- **THEN** its description and ingredients expand inline (`aria-expanded="true"`) while retaining the recipe title, primary selection action, and no meal assignment

#### Scenario: Close before selection

- **WHEN** a person closes Quick Find with a suggestion request still outstanding
- **THEN** the modal dismisses without assignment and that mount's late fetch result is retired

### Requirement: Find first-open placement after deployment-local today

Without an explicit day, recipe detail SHALL suggest the first ordinary empty supper on or after authoritative deployment-local today (Tonight first, then future dates in order). Non-cooking, Cooked, AwaitingConsensus, and recipe-backed days SHALL be skipped. The date SHALL be shown before saving. Scanning SHALL stop after at most 12 relative weeks (clamping larger requested limits to 12); missing or failed schedule data SHALL block recommendation rather than imply emptiness.

#### Scenario: Next date is non-cooking

- **WHEN** the first candidate date is recipe-free Skipped and a later ordinary empty date exists
- **THEN** placement skips the non-cooking date and chooses the later ordinary empty index

#### Scenario: Today is Sunday

- **WHEN** an untargeted recipe opens on deployment-local Sunday and Tonight is occupied
- **THEN** scanning begins at offset one, index zero rather than offset-zero Monday

#### Scenario: Scan finds no target

- **WHEN** all 12 inspected relative weeks contain no eligible returned date
- **THEN** no target is offered, no assignment is submitted and a visible Choose day alternative is available

#### Scenario: Tonight is genuinely empty

- **WHEN** an untargeted recipe opens and authoritative Tonight has no persisted supper entry
- **THEN** Tonight is the visible suggested date and no write occurs until the dated action is activated

#### Scenario: Historical scan reference

- **WHEN** an automatic scan uses an older reference Monday or a stale starting index
- **THEN** it skips every returned date before the authoritative deployment-local today and retains the correct date/week/reference mapping

#### Scenario: Browser timezone differs

- **WHEN** the browser civil date differs from the deployment-local date
- **THEN** automatic eligibility uses returned deployment calendar today rather than browser-local midnight

### Requirement: Assign first-open placement through the shared assignment operation

Activating the dated action SHALL use guarded assignment for the chosen recipe and captured date after a fresh authoritative calendar/date check. An automatic date now in the past SHALL refresh and require another activation without writing either date. Suggestions SHALL NOT reserve or mutate plans. Conflict SHALL retain recipe/date, explain the changed plan and offer another day or explicit replacement without silently retargeting. Confirmed completion SHALL return to that Planner date.

#### Scenario: First-open assignment resolves

- **WHEN** a shown target is chosen and its guarded assignment is confirmed
- **THEN** navigation identifies that returned offset/index with planner success feedback parameters

#### Scenario: Week read is absent or rejects

- **WHEN** a scanned week has no usable days or its request rejects
- **THEN** both cases block automatic recommendation and show retry without reserving or assigning any target

#### Scenario: Automatic target becomes yesterday before save

- **WHEN** deployment-local midnight passes after the suggestion was shown and before activation
- **THEN** the old date receives no new assignment, the refreshed eligible date is shown, and saving it requires another activation

#### Scenario: Calendar recheck fails

- **WHEN** the fresh calendar or target read fails during automatic save validation
- **THEN** no new assignment occurs and recipe/context remain available with read retry or Choose day

### Requirement: Gate every Tomorrow recovery caller on committed movement

Planner, Search and Browse Tomorrow recovery SHALL require a committed movement result before assigning a retained replacement. Rejection SHALL retain recovery context and display feedback without replacement. Pending actions SHALL suppress duplicate submission; unknown outcomes SHALL require rereading before retry. Known committed moves SHALL NOT repeat during refresh recovery.

#### Scenario: Shared recovery receives a rejected or unknown movement result

- **WHEN** Planner, Search or Browse receives a conflict or cannot establish whether Tomorrow committed
- **THEN** it retains the pending choice, does not assign replacement and requires reconciliation before another move

### Requirement: Guard recovery assignment against occupied supper slots

POST /api/schedule/assign SHALL accept optional boolean requireEmpty, default false. When true, it SHALL require an explicit valid reference Monday and dayIndex zero through six, and atomically assign only if no calendar entry exists at the resolved date's supper slot zero. Any existing supper entry SHALL return 409 without mutation or displacement. An invalid guarded target SHALL return 400 before mutation. Access SHALL retain the protected assignment gate.

#### Scenario: Guarded recovery saves to the captured empty date

- **WHEN** an authorized guarded assignment uses reference October 5, offset zero, index six and no supper entry exists on October 11
- **THEN** the chosen recipe is saved Planned to supper on October 11 and the existing success envelope has null displacedRecipe

#### Scenario: Another member occupied Tonight

- **WHEN** requireEmpty is true and a supper entry exists for another recipe, the chosen recipe, non-cooking content or a completed meal
- **THEN** the response is 409 and calendar entries, weekly plans, groceries and publication state are unchanged by that rejected invocation

#### Scenario: Sunday conflict cannot carry forward

- **WHEN** a guarded Sunday assignment finds an existing supper entry and following Monday is occupied
- **THEN** it returns 409 without changing either date or carrying any recipe forward

#### Scenario: Competing guarded saves

- **WHEN** two guarded assignments race to save different recipes into the same empty supper slot
- **THEN** at most one commits, the other returns 409, and only one supper entry exists without displacement

#### Scenario: Invalid captured target

- **WHEN** a guarded request omits its reference, uses a malformed or non-Monday reference, or has dayIndex outside zero through six
- **THEN** it returns 400 without changing any calendar entry or weekly plan

#### Scenario: Another meal slot exists

- **WHEN** only a non-supper entry exists on the target date and guarded supper assignment succeeds
- **THEN** that other entry is unchanged and the new supper entry uses meal slot zero

#### Scenario: Legacy caller

- **WHEN** requireEmpty is omitted or false
- **THEN** the existing assignment replacement, Sunday carry-forward, response and failure behavior remain unchanged

### Requirement: Order Quick Find pools by live then historical interest

Suggestions (Quick Find and Quick Replace) SHALL fill at most five unique recipes from eligible live-liked consensus candidates first, unmatched eligible active agent `boost` candidates second, qualifying four-week historical unselected candidates third, then Discovery fallback candidates. Target-week assignment exclusion and cooked cooldown (lifted only by active `boost`/`show` when supper-suitable and not Human-off, and respecting active `hide` on pools 3–4) SHALL apply.

#### Scenario: Live family matches lead Pool 1 ahead of unmatched agent boosts in Pool 2

- **WHEN** two eligible live-liked matches, two additional unmatched active agent `boost` recipes, and historical or fallback recipes exist
- **THEN** results contain the two live-liked matches first, the two unmatched agent boosts next, and one remaining candidate last with the unchanged `ScheduleRecipeDto` shape

#### Scenario: Active boost lifts cooked cooldown for eligible supper recipe

- **WHEN** a supper-suitable recipe without `RotationHumanOff` has `CookedSuppressed = true` and an active non-expired agent `boost` while unassigned in the target week
- **THEN** it is eligible in Pool 1 (if live-matched) or Pool 2 (if unmatched) until scheduled or expired

#### Scenario: Active hide snoozes non-match pools without hiding live matches

- **WHEN** recipe A carries an active agent `hide` (with no competing `boost`/`show`)
- **THEN** A is excluded from historical (Pool 3) and Discovery fallback (Pool 4) slots, but remains eligible in Pool 1 if the household actively live-matched it

#### Scenario: Planned, Human-off, unsuitable, or expired agent boost excluded

- **WHEN** an agent-boosted recipe is assigned in the target week, marked `RotationHumanOff`, unsuitable for supper, or past `expiresAt`
- **THEN** it receives no Pool 2 agent-boost eligibility (and if assigned or suppressed without active lift, is excluded altogether)

#### Scenario: All three pools contribute

- **WHEN** no active agent directives exist and two eligible live-liked recipes, two additional historical recipes and fallback recipes exist
- **THEN** results contain the two live recipes first, the two historical recipes next, and one fallback last

#### Scenario: Live likes outrank history

- **WHEN** eligible A has current live likes while eligible B has only qualifying historical interest (or an unmatched agent boost)
- **THEN** A precedes B regardless of B's historical count or unmatched boost priority

#### Scenario: Full live deck

- **WHEN** six eligible live-liked consensus recipes and unmatched active agent `boost` or historical candidates exist
- **THEN** the first five live-liked recipes fill the deck; unmatched boosts, history and fallback receive no reserved slots

#### Scenario: History leads without live likes

- **WHEN** neither live-liked candidates nor unmatched active agent `boost` candidates qualify and six historical candidates qualify
- **THEN** the first five historical candidates fill the deck

#### Scenario: Historical and current liked

- **WHEN** A belongs to live-liked, agent-boosted, historical and Discovery pools
- **THEN** A appears once in the live-liked pool and consumes one of five slots

#### Scenario: No history

- **WHEN** no unmatched active agent `boost` or historical candidate qualifies
- **THEN** existing live-liked then Discovery fallback ordering fills the available slots subject to accepted constraints

#### Scenario: Neither interest signal

- **WHEN** no live, agent-boosted or historical candidates qualify
- **THEN** existing eligible fallback candidates (respecting active `show` and `hide`) fill up to five slots

#### Scenario: Early votes before opening

- **WHEN** valid live likes arrive after the previous close but before the next week explicitly opens
- **THEN** eligible liked recipes participate in the live-liked pool without a `VotingOpen` status gate

#### Scenario: Votes cleared

- **WHEN** close clears current votes, no unmatched active agent `boost` qualifies, and A has qualifying historical unselected interest
- **THEN** A can enter the historical pool without a new vote; with no eligible live or agent-boosted recipes that pool leads

#### Scenario: Hard exclusion

- **WHEN** a live-liked, agent-boosted or historically liked recipe is assigned in the target week or unavailable (or in cooked cooldown without an eligible `boost`/`show` lift)
- **THEN** it is excluded even if fewer than five alternatives remain

#### Scenario: Manual Discovery off

- **WHEN** a ready unassigned live-liked or historical recipe is manually outside Discovery (`RotationHumanOff`) without cooked suppression
- **THEN** that fact alone does not newly exclude it from live-liked or historical pools, whereas agent `boost` and `show` directives never override `RotationHumanOff`

### Requirement: Preserve meaningful ordering inside Quick Find pools

Pool 1 live-liked candidates SHALL order by never-cooked first, oldest cooked date, current like count descending, active agent `boost` rank, and identity. Pool 2 active agent `boost` candidates SHALL order by best priority ascending, distinct boosting-agent count descending, earliest directive creation ascending, and identity, while Pools 3 and 4 retain existing recency and vote ordering without adding boosts or history to live likes.

#### Scenario: Agent boost breaks ties inside live-liked Pool 1 and orders Pool 2

- **WHEN** unmatched active agent boosts A (priority 2) and B (priority 1) qualify in Pool 2
- **THEN** B precedes A ahead of Pool 3 historical candidates, and inside Pool 1 an active boost breaks ties only when cooked recency and live like count are equal

#### Scenario: Preserve live recency priority

- **WHEN** non-boosted live-liked A was cooked longer ago than boosted live-liked B, or has fewer likes than newer-cooked B
- **THEN** A retains priority under existing cooked-date-first ordering

#### Scenario: Equal live recency

- **WHEN** two live-liked candidates share cooked-date position but differ in current likes
- **THEN** the higher current-like candidate comes first

#### Scenario: Historical-only intensity

- **WHEN** historical-only A had five historical likes and B one, with equal cooked-date position
- **THEN** identity resolves the tie without adding historical counts to current likes

#### Scenario: Deterministic repeat

- **WHEN** all eligible candidate facts remain unchanged
- **THEN** repeated reads return the same ordered set of at most five unique IDs

### Requirement: Keep full Search reachable from replacement suggestions

Quick Find SHALL expose Search Library in empty and terminal states with the target day/week context retained. Selection SHALL remain disabled without a recipe. Moving to Search or skipping cards SHALL not mutate the existing meal; existing recovery contracts own replacement commit and partial recovery.

#### Scenario: All cooled

- **WHEN** cooldown leaves no suggestions
- **THEN** No recipes found and an accessible Search Library action are shown; the original meal remains

#### Scenario: Search after exhaustion

- **WHEN** all five suggestions are skipped
- **THEN** Search retains the target and can find recipes outside Discovery or cooldown according to normal filters

#### Scenario: Interrupted replacement

- **WHEN** a background refresh or failed read occurs during replacement
- **THEN** existing current-request guards and retained-deck behavior apply; no unchosen replacement is committed

#### Scenario: Disable historical priority

- **WHEN** historical ranking is disabled but historical rows remain stored
- **THEN** Quick Find skips the historical pool, retains current fallback order and the independently accepted cooldown/unavailable filters, and does not delete history

### Requirement: Name the in-app recipe suggestion flow consistently

Existing in-app actions that open the Quick Find recipe deck and the deck heading SHALL display “Suggestions” in English and French. This public label SHALL apply to empty-day planning, occupied-day replacement and retained Home Mystery entry points. Quick Find and Quick Replace in existing requirements SHALL continue to identify these flows. Actions that open Search SHALL retain their existing labels and destinations.

#### Scenario: Plan an empty day

- **WHEN** a person opens an empty planner day's options in English or French
- **THEN** the suggestion action is labelled “Suggestions”
- **AND** opening it displays a deck headed “Suggestions” with the selected day and week retained
- **AND** the existing “Plan supper” context and separate localized Search library action remain available

#### Scenario: Find an alternative for an occupied day

- **WHEN** a person opens a recipe-backed planner day's options in English or French
- **THEN** the suggestion action is labelled “Suggestions” within the existing localized change-recipe context
- **AND** opening or dismissing the deck does not replace the meal
- **AND** selecting a replacement follows Enter recovery before replacing an occupied Planner day

#### Scenario: Open suggestions for a saved Mystery night

- **WHEN** a person activates the retained Home Mystery suggestion action in English or French
- **THEN** its label and the opened deck heading are “Suggestions”
- **AND** dismissal preserves the saved Mystery plan under tonight-meal-decisions requirements

#### Scenario: Keep Home Search distinct

- **WHEN** the ordinary unplanned Home pivot offers Search
- **THEN** it retains its existing localized Search label and targeted Search navigation
- **AND** it is not relabelled “Suggestions” or redirected to the suggestion deck

### Requirement: Describe the suggestion limit truthfully in both languages

The planner suggestion action SHALL display “Browse up to 5 recipe suggestions” in English and “Parcourez jusqu’à 5 suggestions de recettes” in French. The supporting text SHALL describe a maximum rather than promise five results. Existing ordering, eligibility, loading, empty, exhaustion, error and Search Library behavior SHALL remain governed by their existing requirements.

#### Scenario: Display localized supporting text

- **WHEN** the planner suggestion action is displayed in English or French
- **THEN** its supporting text matches the exact sentence specified for that language
- **AND** it does not display the former English-only “Swipe through 5 tailored picks”

#### Scenario: Fewer than five eligible recipes

- **WHEN** the suggestion request returns zero, one or fewer than five recipes
- **THEN** the existing deck handles the returned count without fabricating additional suggestions
- **AND** the planner supporting text continues to describe up to five recipes

### Requirement: Offer an explicit change of planning day

For an unplanned target, recipe selection SHALL show the proposed destination with a Change day action. The Family Cookbook chooser SHALL retain the recipe, switch weeks via a compact `<` / range / `>` header, dismiss via top-right close, backdrop, or Escape without a bottom Cancel button, display distinguishable dated plans, and update the destination cleanly on day selection without mutating the schedule.

#### Scenario: Choose another date without searching again

- **WHEN** a person changes a suggested Thursday to Saturday
- **THEN** the same recipe is retained, Saturday becomes the visible destination and no assignment occurs until the dated primary action is activated

#### Scenario: Non-cooking date is chosen explicitly

- **WHEN** a person chooses a date with Take Out, Eating Out or another saved non-cooking plan
- **THEN** the flow explains that plan and asks before removing it and saving the recipe
- **AND** declining retains both the existing plan and selected recipe

#### Scenario: Dismiss chooser or retry failed week read with compact Era 3 controls

- **WHEN** the planning day chooser opens on a phone or encounters a failed week read
- **THEN** it uses Era 3 `bg-cream` dialog chrome with `border-chrome-line` day rows, compact `<` / week range / `>` controls, a `>= 48 CSS px` top-right close control (plus backdrop/Escape dismissal without a redundant bottom Cancel button), and a Hearth `<Button>` `Retry` on week-read failure

### Requirement: Preserve completed replacement stages across callers

Home, Planner, and recipe-selection recovery SHALL retain context, suppress duplicates, avoid repeating completed moves/removals, and reconcile unknown outcomes before writes. Recovery and non-cooking dialogs SHALL use Era 3 `<Button>` actions with at most one primary action plus Cancel and no pre-commit abandon prompt. Pre-commit conflicts SHALL name the date, state nothing was saved, mark the recipe unsaved, and offer choosing a day or opening that day in Planner.

#### Scenario: Original moved but replacement rejected

- **WHEN** the original is confirmed moved and guarded replacement receives a known no-write rejection
- **THEN** the selected replacement remains and retry attempts only the safe unfinished assignment stage

#### Scenario: Reply is lost after saving

- **WHEN** replacement persistence may have succeeded but the reply is lost
- **THEN** the flow checks the captured date, recognises an already-saved replacement and does not move or assign it again

#### Scenario: Outcome cannot be checked

- **WHEN** an authoritative reconciliation read fails
- **THEN** the UI says the result is unconfirmed and offers Retry check or Review plan without enabling blind replay

#### Scenario: Leave partially completed recovery

- **WHEN** a person closes recovery after original disposition but before confirmed replacement
- **THEN** it explains completed changes and the unsaved or unknown replacement before allowing departure

#### Scenario: Pre-commit non-cooking confirmation stays single-step

- **WHEN** non-cooking replacement confirmation renders initially or encounters a retryable failure before any mutation commits
- **THEN** the Era 3 dialog presents at most one primary pull-forward `<Button>` (`Replace supper plan`, `Retry save`, or `Retry check`) plus `Cancel` without displaying a competing `Review plan` button during transient retry or a nested confirm-abandon step prior to any committed change

#### Scenario: Pre-commit changed-plan conflict preserves the chosen meal

- **WHEN** replacement recovery encounters a changed-plan conflict before any original disposition or new save has committed
- **THEN** recovery names the affected date, states that nothing was saved, labels the chosen recipe as unsaved rather than already saved, offers a primary action to choose a day for that recipe with a fresh week schedule while retaining the recipe, and offers a secondary dated action to open that day in Planner without a nested abandon prompt

### Requirement: Confirm completed planning without inventing work

Ordinary single-day planning completion SHALL use Planner navigation, scroll-into-view, and the highlight ring with no toast or banner. Same-week replacements and drops SHALL show no toast or banner and SHALL clear `success`. Off-screen moves/spillover SHALL keep a persistent Garden banner (`>= 48 CSS px` `Close`) below the sticky `<header>` with `mt-3 mb-1`; refresh-failed or changed states SHALL show a persistent Hearth alert there.

#### Scenario: Ordinary single-day completion omits toast

- **WHEN** Curry is saved to Wednesday without displacing another meal and Planner finishes refreshing Wednesday
- **THEN** Wednesday displays Curry in view with its highlight ring and no redundant confirmation toast appears

#### Scenario: Same-week replacement or drop completes quietly

- **WHEN** a replacement moves the original meal to another day in the same displayed week or removes it from the plan
- **THEN** Planner shows the new meal on its day with the highlight ring, clears the `success` URL parameter, and renders no toast or `planner-planning-confirmation` banner

#### Scenario: Replacement and deferred original complete

- **WHEN** Curry is saved to Wednesday and Lasagna was moved to an off-screen week or deferred past a full next week to the following Monday
- **THEN** Planner confirms Curry's Wednesday date and Lasagna's actual destination date in a persistent calm Garden banner below the sticky Planner `<header>` with `mt-3 mb-1` vertical clearance, explains full-week spillover when applicable, and keeps an accessible `Close` control until dismissed

#### Scenario: Refresh failure uses Hearth alert styling rather than green confirmation styling

- **WHEN** Planner return reconciliation encounters a `refresh-failed` or `changed` plan outcome
- **THEN** the persistent banner renders below the sticky Planner `<header>` with `mt-3 mb-1` vertical clearance using Era 3 Hearth alert tokens (`bg-terracotta-50 border-hearth-line`) and an Era 3 `<Button>` (`Refresh` or `Close`) rather than calm sage confirmation styling

### Requirement: Avoid reassigning an identical dated meal

A confirmed identical recipe at the selected ordinary supper SHALL show Planned for that date and navigate to Planner without assignment, change arrows, or plan-changing controls. Cooked and AwaitingConsensus targets SHALL present distinct dated calm status guidance instead of an error banner, and offer dated Planner review or choosing another day without resetting completion or consensus. A missing, failed, or changed target read SHALL not establish Planned.

#### Scenario: Same recipe or completed target

- **WHEN** the target already has the chosen recipe, or is Cooked or AwaitingConsensus
- **THEN** an ordinary confirmed match offers Planned navigation; Cooked presents dated already-cooked status with primary another-day planning and secondary dated Planner navigation, while AwaitingConsensus presents dated voting-open status with primary voting review in Planner and secondary another-day planning, both without mutation
- **AND** no change arrow is attached to a confirmed saved occurrence or repurposed as movement/navigation

#### Scenario: Navigate to the captured planned date

- **WHEN** Planned is activated for a confirmed saved occurrence
- **THEN** Planner opens the exact captured absolute date/reference week and makes that day identifiable, including across Sunday, later weeks or deployment-calendar rollover
- **AND** navigation does not assign, move, delete, complete, change portions or claim a new save

#### Scenario: Saved Planner entry and changed occurrence

- **WHEN** detail was entered from a saved Planner occurrence
- **THEN** Planned navigation returns to that source date rather than recommending another target
- **AND** if the occurrence changed or cannot be confirmed, review/error state replaces the stale Planned claim without silently choosing another date or overwriting the plan

#### Scenario: Date arrows retain their original meaning

- **WHEN** an unplanned recipe's target-date arrows are activated
- **THEN** the existing chooser changes only its proposed destination; opening, choosing or cancelling does not navigate to Planner or move a saved occurrence
- **AND** a separate permitted dated Plan activation is required before assignment

### Requirement: Refresh automatic suggestions across deployment date rollover

Automatic recommendation SHALL expire at authoritative deployment-local day rollover. Open detail SHALL refresh at rollover and on resumed visibility/focus when freshness cannot be established. Pending refresh SHALL block new automatic assignment; obsolete results SHALL NOT replace current recipe/date context. A late or failed read SHALL NOT revive an expired recommendation as actionable.

#### Scenario: Detail stays open overnight

- **WHEN** an automatic suggestion remains open as the deployment date rolls over
- **THEN** detail rereads the authoritative calendar and eligible date before enabling a new automatic save

#### Scenario: Resume after sleep

- **WHEN** a suspended tab resumes after its calendar freshness boundary
- **THEN** it refreshes automatic placement before permitting assignment, even if no midnight timer fired

#### Scenario: Rollover during scan or response race

- **WHEN** a calendar generation changes while automatic reads are pending, or the recipe/target context changes
- **THEN** stale results cannot enable save or overwrite current context and the active automatic scan uses a coherent fresh calendar

### Requirement: Preserve explicit dated planning during automatic-date correction

The today-or-future restriction SHALL apply only to automatic recommendations. Explicit Planner dates and deliberately selected historical dates SHALL retain existing assignment, completion and conflict behavior. Checking an uncertain earlier write SHALL retain its captured date/reference and SHALL NOT replace it with a newly recommended date or repeat a completed mutation.

#### Scenario: Explicit historical Planner target

- **WHEN** a person explicitly selects an otherwise eligible past Planner supper
- **THEN** the automatic-date lower bound does not prohibit that dated assignment or reinterpret it as today's recommendation

#### Scenario: Unknown automatic write after midnight

- **WHEN** an automatic assignment lost its reply before rollover
- **THEN** recovery checks the original captured date for its result before any new recommendation can cause a new write

### Requirement: Keep planning-return recovery actionable

A failed reconciliation after confirmed save SHALL retain saved-but-not-refreshed feedback with read retry. A mismatching reread SHALL show changed-plan guidance without asserting the old assignment is current. Retry SHALL only reread; it SHALL NOT repeat assignment or prior-meal disposition. Navigation and retained plan content SHALL remain usable.

#### Scenario: Saved assignment cannot refresh

- **WHEN** assignment was acknowledged and the Planner reconciliation read fails
- **THEN** Planner distinguishes saved state from unavailable refresh and offers a read-only retry
- **AND** retry does not submit assignment, move, defer or removal

#### Scenario: Another household member changes the saved day

- **WHEN** reconciliation returns another recipe or an incompatible day
- **THEN** Planner shows current schedule and changed-plan guidance rather than the old success confirmation

### Requirement: Retire obsolete planning-return confirmation

Planner SHALL reconcile a matching captured planning return independently of whether routine success is visibly rendered. Once its confirmed outcome is consumed or dismissed, returning to an old success URL SHALL NOT replay it. A URL alone SHALL NOT create confirmation. Late reads SHALL NOT apply feedback or schedule snapshots after departure from their captured week/date/reference context.

#### Scenario: Routine success is consumed

- **WHEN** a matching return is reconciled and its transient confirmation completes
- **THEN** later render, Back navigation or reload of the old success URL does not resurrect that confirmation

#### Scenario: Leave while a read is pending

- **WHEN** the selected week/reference or return context changes before reconciliation completes
- **THEN** the old read does not overwrite the new context or show stale feedback

#### Scenario: Replacement outcome is dismissed

- **WHEN** the user dismisses confirmed replacement/spillover feedback
- **THEN** no write or acceptance step occurs and the old receipt does not reappear

### Requirement: Focus the targeted day when opening Planner for review

When Planner opens with a valid `dayIndex` matching its `weekOffset` and `referenceWeekStartDate` without a planning-success receipt, Planner SHALL scroll to and briefly focus and highlight that day card once the week renders without showing a save-success confirmation or mutating the schedule. Navigating from a Planner replacement conflict SHALL close recovery without reopening recipe detail.

#### Scenario: Open Planner for a conflicted or locked supper day

- **WHEN** Planner opens with `dayIndex`, `weekOffset`, and `referenceWeekStartDate` and no `success` receipt
- **THEN** Planner displays the matching week, scrolls `day-card-<dayIndex>` into view, focuses and briefly highlights it, and does not show a save-success confirmation banner

#### Scenario: Review from a Planner replacement conflict does not flash recipe detail

- **WHEN** a person activates the dated Planner review action from a changed-plan conflict opened inside Planner
- **THEN** replacement recovery closes without reopening recipe detail for that recipe and focuses the targeted day in Planner
