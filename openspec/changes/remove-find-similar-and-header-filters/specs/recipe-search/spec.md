# Spec Delta

## REMOVED Requirements

### Requirement: Enter Similar from loaded detail

**Reason**: "Find Similar" is being removed entirely from What's For Supper.
**Migration**: Household members use the header **Search** and **Filters** controls in `/recipes` to find recipes.

### Requirement: Rank Similar using source recipe facts with lexical recovery

**Reason**: Similarity-based search (`similarToRecipeId`, `similar` search mode, and similarity scoring) is being retired entirely from What's For Supper.
**Migration**: Households use Explicit keyword/filter/Focus search or Discovery browse.

## MODIFIED Requirements

### Requirement: Enter Search with optional planning and detail context

Recipes navigation SHALL open `/recipes` in Explore with collapsed search controls, empty Search criteria, and the **Filters** button visible in the top header beside **Search**. `focus=search`, Home Search and planner Search SHALL expand search controls. An `open` identity SHALL select detail independently of collection loading. Planning context SHALL retain its existing target, reference week, cancellation and assignment meanings. Any legacy `similarTo` query parameter SHALL be ignored without activating Search.

#### Scenario: Ordinary entry

- **WHEN** the person opens Search without mode parameters
- **THEN** Explore is loaded from GET `/api/recipes?order=explore`, All scope is selected, search controls are collapsed, and the **Filters** button is visible beside **Search** in the header

#### Scenario: Planning entry

- **WHEN** Search opens with addToDay and weekOffset
- **THEN** controls open expanded, the target remains available to Search and selection, and a planning banner offers Cancel back to `/planner`

#### Scenario: Detail link

- **WHEN** Search opens with an open recipe identity
- **THEN** that identity opens in detail while the page loads its collection; detail receives focus before any background search input

#### Scenario: Home selects today

- **WHEN** an unplanned Home pivot opens Search with today’s authoritative day index, week zero and reference week
- **THEN** controls open expanded and the same planning banner, filters, selection and cancellation behavior apply as when the planner opens Search for that day
- **AND** successful selection follows the existing planner success return and occupied-slot recovery, without a new Home/Today mode

#### Scenario: Retired similarTo query parameter

- **WHEN** `/recipes?similarTo=<id>` opens without other search parameters
- **THEN** Recipes opens in Explore with collapsed search controls and no Similar chip or similarity search request

### Requirement: Submit typed search after settling or Enter

The text input SHALL resolve after 500 ms without a change. Submission with no Search criteria SHALL return to scoped Explore. Enter SHALL cancel pending debounce, blur the input and resolve current criteria. The client SHALL transmit text as supplied; the server SHALL trim for retrieval without rewriting request text.

#### Scenario: Settled typing

- **WHEN** the person changes the text again within the debounce interval
- **THEN** the pending typing timer is replaced by one for the latest value

#### Scenario: Submit now

- **WHEN** the person presses Enter
- **THEN** the current text is submitted immediately and the input loses focus

#### Scenario: Type over Similar

- **WHEN** a person types nonblank text even if a legacy `similarTo` URL parameter was present, then waits 500 ms or presses Enter
- **THEN** both paths submit text without any similar target, retaining other applied filters, scope and planning context

#### Scenario: Submit with no Search criteria

- **WHEN** submitted text is blank and Focus and non-scope Search filters are absent
- **THEN** the active collection becomes Explore with the current Discovery/Go-To scope rather than an empty-query POST search

### Requirement: Offer recovery navigation for successful empty results

On a current successful zero-match response, Search SHALL show empty feedback, Clear Filters and Clear search and browse. Active filters or concepts SHALL use filter-specific feedback. Clear Filters SHALL clear filters, preferences and Discovery/Go-To scope while retaining text. Clear search and browse SHALL clear criteria and return to scoped Explore. Zero-match Search SHALL NOT silently show Explore results.

#### Scenario: Unfiltered empty response

- **WHEN** a current successful search returns no cards with no active filters
- **THEN** the general empty message and recovery controls appear

#### Scenario: Filtered empty response

- **WHEN** a current successful search returns no cards with active filters or concepts
- **THEN** the filter-specific message appears and Clear Filters can submit the cleared selections

#### Scenario: Empty while controls are hidden

- **WHEN** an active Search succeeds without matches after its controls have been hidden
- **THEN** the empty result stays visible with recovery actions and the active-search indication
- **AND** revealing controls restores the current values without replacement submission

### Requirement: Return from Search detail to mounted results

Selecting a search card SHALL open recipe detail without replacing the mounted Search state. Closing detail SHALL dismiss it and request restoration of the recorded list scroll position or stack position without a close-triggered search. Detail retrieval and editing SHALL retain recipe-library ownership, including Retrieve the selected library recipe for detail reading and the applicable detail-update requirements.

#### Scenario: Close a card

- **WHEN** the person opens a loaded card and then closes detail
- **THEN** the mounted query, filters, scope, planning context, disclosure state, presentation, pagination and loaded cards remain at their recorded position without a close-triggered search

#### Scenario: Open another linked identity

- **WHEN** the open URL parameter changes
- **THEN** the detail selection follows the new identity

### Requirement: Refresh Search after a successful detail deletion

When detail invokes its successful-deletion callback, Search SHALL request replacement results using its current text, filters, preferences and planning target. Soft deletion eligibility and persistence SHALL follow recipe-library Soft-delete the loaded recipe when not assigned to active planner slots and Exclude soft-deleted recipes from standard library listings and search.

#### Scenario: Deleted card

- **WHEN** detail successfully deletes a recipe and invokes the callback
- **THEN** a new search is requested rather than treating old cards as authoritative

#### Scenario: Deletion rejected

- **WHEN** detail deletion fails before its success callback
- **THEN** Search does not request replacement through that callback

### Requirement: Apply or discard filter drafts

Search SHALL offer one Filters chooser for narrow and wide layouts, opened directly from the **Filters** button beside **Search** in the top header. Opening SHALL copy active filters, preferences and scope selections into a draft. Apply SHALL replace active selections, close the chooser and resolve the collection using current query and planning context: scope-only criteria use Explore; effective Search criteria use Search. Closing by Close, Escape or backdrop SHALL discard unsubmitted changes.

#### Scenario: Dismiss selection

- **WHEN** the person changes a draft then closes the chooser
- **THEN** active selections and search requests remain unchanged by that draft

#### Scenario: Apply selection

- **WHEN** the person selects Quick and applies
- **THEN** Quick becomes active and a new search carries quickOnly

#### Scenario: Apply scope alone

- **WHEN** only Discovery and/or Go-To remain selected after Apply with blank text and no Focus
- **THEN** the chooser closes, header/toolbar state reflects those applied values and Recipes loads scoped Explore
- **AND** changing or dismissing an unapplied scope draft never changes applied scope or results

### Requirement: Clear selections without clearing the search text

Clear filters within the chooser SHALL clear draft filters and preferences including both Discovery and Go-To scope selections, taking effect on Apply. Search SHALL count selected array values, true boolean filters and Focus concepts in its active count. Query text SHALL remain independent of filter reset.

#### Scenario: Clear then dismiss

- **WHEN** the person clears a draft and closes without Apply
- **THEN** the active selections remain

#### Scenario: Apply cleared draft

- **WHEN** the person clears then applies
- **THEN** active filters, preferences and scope selections are empty, text is retained, and source selection follows the remaining criteria

### Requirement: Keep mounted search state through detail and chooser use

Query, applied filters/preferences, scope, loaded results, pagination, position, presentation and planning context SHALL remain within mounted Recipes through detail, chooser use and search disclosure. Normal departure SHALL discard the session. A fresh ordinary entry SHALL start in Explore with collapsed search input and All scope; explicit URL context SHALL initialize independently. Only existing member presentation preferences SHALL persist.

#### Scenario: Return from detail

- **WHEN** detail is closed while Search remains mounted
- **THEN** the current query and active selections remain

#### Scenario: Reload Search

- **WHEN** Search mounts afresh without open or focus context
- **THEN** text, filters, preferences and scope begin empty, search input is collapsed and Explore is selected with the saved member presentation preference

### Requirement: Classify search mode from normalized effective intent

Search SHALL classify a request after normalization. Nonblank text, at least one nonblank concept or at least one effective filter SHALL select Explicit; only a request with none of those inputs SHALL select Discovery.

#### Scenario: Empty request object

- **WHEN** text is blank, concepts are absent and filters are null or contain only inactive default values
- **THEN** Search selects Discovery

#### Scenario: Concept-only request

- **WHEN** text is blank and normalization retains one nonblank Focus concept
- **THEN** Search selects Explicit

#### Scenario: Effective filter

- **WHEN** text and concepts are blank and one filter materially restricts eligible recipes
- **THEN** Search selects Explicit

#### Scenario: Similar takes precedence

- **WHEN** a legacy request supplies no text, concepts or effective filters alongside a retired `similarToRecipeId` field
- **THEN** Search ignores the retired field and selects Discovery rather than any `similar` mode

#### Scenario: Response reports the selected policy

- **WHEN** Search returns Discovery or Explicit results
- **THEN** response `searchMode` is respectively `discovery` or `explicit`, never `similar` or the legacy `standard` value

### Requirement: Preserve Explicit and Similar retrieval order

Explicit SHALL preserve its base retrieval order after hard eligibility filters. Household ratings, votes, historical interest, report status and planner preferences SHALL NOT promote, demote or tie-break qualified candidates.

#### Scenario: Stronger result is disliked

- **WHEN** a stronger Explicit retrieval match is disliked and a weaker match is loved or liked
- **THEN** the stronger retrieval match remains ahead

#### Scenario: Historical tie

- **WHEN** Explicit candidates have equal base retrieval scores but different historical interest
- **THEN** historical interest does not resolve their order

#### Scenario: Find Similar request

- **WHEN** a legacy request omits Explicit text/filters and only supplies a retired `similarToRecipeId` field
- **THEN** no `similar` scorer or source-similarity ranking runs

### Requirement: Apply planner constraints without preference reranking

A planner rule that is mandatory for the request SHALL constrain eligibility before candidate limits. A planner preference SHALL NOT alter Explicit scores or order. Discovery MAY retain its separately specified calendar guards and promotion behavior.

#### Scenario: Mandatory planner constraint

- **WHEN** a planner request declares a recipe ineligible for the target
- **THEN** that recipe is removed before the retrieval or result limit

#### Scenario: Already-planned preference

- **WHEN** an otherwise eligible Explicit candidate already appears in the selected week
- **THEN** that fact alone does not demote or reorder the candidate

### Requirement: Present strict-mode Top Pick without promotion

For Explicit, the API `topPick` field SHALL be only the first qualified candidate. If rank 1 is ineligible for Top Pick presentation, Search SHALL omit Top Pick and retain rank 1 first in ordinary results. It SHALL NOT scan lower ranks for a replacement. The API Discovery response path SHALL retain its separate promotion contract; Recipes SHALL flatten any supplied initial `topPick` into ordinary results.

#### Scenario: Rank one has an active report

- **WHEN** the first Explicit candidate is ineligible for Top Pick presentation and rank two is eligible
- **THEN** Top Pick is absent, rank one remains the first ordinary result and rank two is not promoted

#### Scenario: Rank one is eligible

- **WHEN** the first Explicit candidate is eligible for Top Pick presentation
- **THEN** it is returned in the API `topPick` field and omitted once from the API alternatives; Recipes displays it as the first ordinary result

#### Scenario: Review filter

- **WHEN** a review filter requires ordinary-result presentation
- **THEN** Top Pick is absent and retrieval order is preserved

### Requirement: Continue from a frozen strict-mode sequence

An Explicit continuation SHALL consume the ordered initial snapshot without rerunning retrieval, qualification or ranking. It SHALL recheck current hard eligibility as already specified and SHALL NOT append candidates from another representation or recovery generation.

#### Scenario: Household state changes between pages

- **WHEN** ratings, votes, history or planner preference facts change after the first page
- **THEN** a valid continuation preserves the frozen candidate order

#### Scenario: Incompatible generation

- **WHEN** continuation state does not match the request, recovery or retrieval-generation identity
- **THEN** Search rejects the continuation for restart instead of mixing generations

### Requirement: Choose browse only without usable search content

With no nonblank text, no usable preference concepts and no effective filters, Search SHALL return Discovery browse results without generating a query embedding. Candidates SHALL use recipe-library readiness/deletion facts and need not have a published search document. Effective filters SHALL select filter-only Explicit instead of personalized Discovery.

#### Scenario: Blank content

- **WHEN** a request has whitespace text, only blank concepts and no effective filters
- **THEN** the service follows Discovery browse without query embedding generation

#### Scenario: Empty filter representation

- **WHEN** an otherwise blank request supplies an empty filter object or only inactive filter values
- **THEN** the representation alone does not prevent Discovery browse

#### Scenario: Recipe not indexed

- **WHEN** an otherwise Discovery-eligible recipe has no search document
- **THEN** the missing document alone does not exclude it from Discovery browse

#### Scenario: Effective filter without search content

- **WHEN** a request has no text or concepts but supplies an effective filter
- **THEN** it follows filter-only Explicit ordering without Discovery personalization

### Requirement: Resolve collection mode independently of control visibility

Effective nonblank text, Focus or another supported Search filter SHALL select POST `/api/recipes/search`, constrained by applied Discovery/Go-To scope. Scope selections alone SHALL select GET Explore. Expanding or collapsing the search input SHALL NOT change collection mode. Search ranking, retrieval, semantic fallback, review eligibility and cursor contracts SHALL remain unchanged.

#### Scenario: Expand over Explore

- **WHEN** a person reveals Search without entering or applying criteria
- **THEN** the same Explore collection, ordering, pagination and position remain without a Search request

#### Scenario: Search within scope

- **WHEN** text, Focus or Quick is active alongside Discovery and/or Go-To
- **THEN** POST search carries the existing discoverableOnly/gotoOnly constraints with Search criteria and any planner target
- **AND** both presentations display the Search order rather than reordering matches into Explore order

#### Scenario: Remove the last Search criterion

- **WHEN** submitted or applied criteria contain only library scope
- **THEN** the collection returns to scoped Explore, even if the search input remains expanded

### Requirement: Hide and restore Search without altering its session

Closing Search SHALL hide only the expanded search input and its inline clear control, leaving the **Filters** button visible beside **Search** in the top header. It SHALL retain criteria, applied filters/preferences, scope, results, pagination, position, presentation and planning context. Reopening SHALL restore the current query and focus the input. Hiding SHALL NOT submit a request, cancel pending debounce or invalidate an in-flight request.

#### Scenario: Hide during debounce

- **WHEN** nonblank text has a pending 500 ms debounce and the person hides Search before it fires
- **THEN** that debounce still submits its current criteria once on schedule and the result can settle while the search input remains hidden

#### Scenario: Hide during request or continuation

- **WHEN** a current initial, replacement or continuation request is pending and Search is hidden then reopened
- **THEN** no disclosure-triggered request or invalidation occurs and the current result, cursor, position and presentation are preserved on completion
- **AND** any current failure still uses its normal error/retry state

#### Scenario: Hide loaded Search

- **WHEN** a person at a later Search stack card or scrolled list position hides and reopens the search input
- **THEN** the same query, applied filters, loaded results, pagination, position and view remain, the header **Filters** button remains accessible throughout, and opening focuses the input without resetting collection position

### Requirement: Indicate active Search when its controls are collapsed

The collapsed Search toolbar control SHALL visibly and accessibly distinguish an active text Search from ordinary Explore without relying on colour alone. It SHALL expose disclosure expansion separately from active collection state and provide a localized accessible description of active Search. The header **Filters** button SHALL independently indicate applied filter/scope count whether Search is collapsed or expanded. Planning context SHALL remain visible independently of disclosure.

#### Scenario: Active collapsed state

- **WHEN** a text Search is active while the search input is collapsed, including a zero-match, loading or failed Search
- **THEN** the Search icon has a persistent non-colour active indicator, an accessible active-search description and collapsed disclosure state

#### Scenario: Collapsed Explore state

- **WHEN** only Discovery/Go-To scope is active with the search input collapsed
- **THEN** the Search control is collapsed without claiming an active text Search; the header **Filters** button displays the active filter count and Go-To retains its selected state

### Requirement: Clear Search explicitly while retaining library scope

When Search is active and its input is expanded, `Clear search and browse` SHALL render as a compact icon button with an accessible localized name inline at the trailing edge of the search input row (without a separate filter sub-toolbar row), clearing text, Focus and non-scope Search filters, cancelling debounce, and loading scoped Explore while keeping scope, presentation and planner context. Empty-state recovery SHALL retain its text button.

#### Scenario: Clear active Search

- **WHEN** a person activates the inline `Clear search and browse` icon button in the expanded search input row while Search is loaded, pending, empty or failed
- **THEN** scoped Explore replaces it without stale Search results or errors arriving later
- **AND** scope, presentation, planning context and current disclosure visibility are retained

### Requirement: Synchronize applied scope and discard unapplied scope drafts

Toolbar Go-To scope SHALL apply immediately. Filters SHALL initialize from current applied scope and commit scope only on Apply. Clear Filters SHALL clear both Discovery and Go-To scope selections and all filter/preference selections, retaining text. Dismissing a chooser draft SHALL discard it without requests or changes to applied scope.

#### Scenario: Toolbar to chooser and back

- **WHEN** Go-To is toggled in the toolbar, then Filters is opened from the header **Filters** button
- **THEN** the draft reflects that Go-To scope alongside any active Discovery filter; applying a changed scope updates the toolbar and reloads the correct collection from the beginning

#### Scenario: Clear Filters with and without remaining intent

- **WHEN** Clear Filters is applied with text still active
- **THEN** Search continues without scope or filter/preference constraints
- **AND** if no text remains, Explore starts in All scope

### Requirement: Keep Search disclosure accessible and responsive

The `/recipes` top header SHALL preserve reading and keyboard tab order (`Search` → `Filters` → `Go-To` → `Stack/List` → `Recycle Bin`), using semantic keyboard-operable controls with visible focus, `>= 48 × 48 CSS px` targets, correct expansion state and localized names. Header controls, expanded search input, planning banner, both presentations and recovery actions SHALL reflow without horizontal overflow (`320 CSS px` and `200%` text scaling) above safe-area-aware app navigation. Reduced motion SHALL preserve the same actions and state transitions.

#### Scenario: Keyboard disclosure and sheet return

- **WHEN** Search is opened by keyboard, hidden, or Filters/detail/bin is explicitly dismissed
- **THEN** opening focuses the input; hiding from inside its region returns focus to Search; dismissing Filters returns focus to the header **Filters** button; dismissing detail/bin returns focus to its connected trigger or an appropriate current result
- **AND** route departure never restores focus to a departed trigger and hidden search input is absent from the tab order

#### Scenario: Locale and available space

- **WHEN** either presentation is used in English or French at `320 CSS px`, short portrait, landscape, tablet or `200%` text sizes
- **THEN** the header (`Search`, `Filters`, `Go-To`, `Stack/List`, `Recycle Bin`) fits on a single row at `320 CSS px` without clipped essential content or horizontal overflow, and active-state meaning remains clear

### Requirement: Show applied Search selections and ordinary result context

The header **Filters** button beside **Search** SHALL display a `ListFilter` icon and, whenever one or more filters or scope selections are applied, a tonal Hearth active treatment with a `>= 12 CSS px` numeric count badge and an accessible localized count description, counting shared scope choices once, whether Search is collapsed or expanded. A loaded nonempty Search list SHALL have a modest localized Results heading above its ordinary cards. Stack SHALL retain its compact position context. These cues SHALL not promote any result or change recovery actions.

#### Scenario: Applied filters in either presentation

- **WHEN** filters or scope selections are applied in stack or list with Search collapsed or expanded
- **THEN** the header **Filters** button shows the applied count in digits alongside tonal active styling and an accessible description
- **AND** draft selections dismissed without Apply do not change that count

#### Scenario: Ordinary list results

- **WHEN** a current Search returns one or more matches in list presentation
- **THEN** a localized Results heading introduces the compact ordinary cards in returned order
- **AND** the former Top Pick, when supplied, remains exactly one ordinary card without a spotlight, reason, Surprise Me or other promotion

#### Scenario: Empty or loading result state

- **WHEN** Search is loading or returns zero matches
- **THEN** the existing loading or empty recovery message remains the primary content instead of an empty Results section

### Requirement: Show planner target in a compact independent Recipes context

Planner-targeted Recipes SHALL show a compact, localized context row identifying the target day above the toolbar. It SHALL remain separate from the header **Filters** button and visible whether Search controls are expanded or hidden, in stack and list. The search input SHALL open directly below the toolbar. At ordinary phone text size the row's single-line height SHALL be no greater than 52 CSS px; long or enlarged text SHALL wrap and remain scrollable rather than clip.

#### Scenario: Enter from Planner or Home

- **WHEN** Recipes opens with a supported `addToDay` and `weekOffset` target from Planner or Home
- **THEN** a “Choosing for Monday” style localized context identifies the target day above the toolbar and the first recipe begins higher than with the former large banner
- **AND** the target identity, week context and existing selection action are unchanged

#### Scenario: Filters expand or change

- **WHEN** the header **Filters** button opens the chooser, is dismissed, or applies selections that change its count
- **THEN** the planning context keeps its independent position and target, without becoming part of the header controls or changing the active Search session

#### Scenario: Hide Search or change view

- **WHEN** Search controls hide or reopen, or the person changes stack/list while planning
- **THEN** the compact context remains visible and the target, loaded results, current position and existing disclosure behavior are preserved

#### Scenario: Leave or recover the planning path

- **WHEN** the person activates the existing Cancel action or the calendar target needs its existing Retry action
- **THEN** Cancel returns to Planner and Retry remains available without inventing a Change-day action
- **AND** choosing a recipe continues through the existing assignment and occupied-slot recovery path

#### Scenario: French and enlarged content

- **WHEN** the day label or actions grow in French, at 200% text or on a short screen
- **THEN** the row reflows with visible focus, at least 48×48 CSS px action targets and no clipped text, horizontal overflow or dock overlap
- **AND** the first recipe and cancellation remain reachable by intentional scrolling when they cannot both fit initially
