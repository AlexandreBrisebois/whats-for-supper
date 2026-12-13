# Spec Delta: recipe-library

## MODIFIED Requirements

### Requirement: Dismiss recipe detail back to the loaded library

Closing recipe detail via Close, backdrop, Escape, or browser/gesture back SHALL retain the mounted library's criteria, results, continuation, presentation and collection position and restore connected trigger focus. Full-screen phone detail SHALL provide a persistent Close control; bounded detail SHALL also allow backdrop dismissal. Closing a pending read SHALL NOT wait for it. Started planning/recovery operations SHALL keep meal-assignment's pending and partial-outcome rules.

#### Scenario: Close loaded detail

- **WHEN** a person closes successfully loaded detail through Close or an available backdrop
- **THEN** detail disappears and the same library state and connected trigger focus remain without a dismissal-triggered collection request

#### Scenario: Close pending detail

- **WHEN** a person closes detail before its detail request finishes
- **THEN** detail disappears without waiting and that departed response cannot replace later content

#### Scenario: Dismiss loaded library detail via browser or gesture back

- **WHEN** a person navigated from Home to Recipes, opened a recipe detail from the library list or stack, and triggers browser or mobile swipe-back
- **THEN** detail disappears and the person remains on `/recipes` with the same mounted criteria, results, presentation, scroll or stack position, and connected trigger focus, rather than navigating back to Home
- **AND** triggering browser or mobile swipe-back a second time navigates back to Home without requiring an extra swipe

### Requirement: Enter planning deliberately from grocery source review

A recipe opened from a grocery source SHALL initially retain original-quantity review and offer a clearly labeled Plan transition. Activation SHALL enter ordinary dated planning for that recipe with fresh target checks; it SHALL not assign by itself. Original evidence, drafts and the route back to the source week SHALL remain available. Cook remains distinct. Failed target resolution SHALL expose retry rather than stale Plan.

#### Scenario: Grocery review initially shows original evidence

- **WHEN** a source recipe opens with reviewAmounts context
- **THEN** original quantities appear with Cook and Plan transition available, without an automatic assignment or silently substituted dated quantities

#### Scenario: Explicit Plan transition

- **WHEN** Plan is activated from that review
- **THEN** normal proposed-date resolution runs, then dated Plan and Change day become available under existing empty/occupied/non-cooking/completed/voting guards
- **AND** no write occurs until a separately activated permitted assignment action

#### Scenario: Close or target check fails

- **WHEN** the target check fails or detail is closed before assignment via Close or browser/gesture back
- **THEN** failure retains retry and original access, while closing restores the grocery week and shopping state without a write

## ADDED Requirements

### Requirement: Match Close behavior on browser or gesture back across recipe detail hosts

Browser or gesture back while recipe detail is open SHALL match activating Close across every host that opens recipe detail, including Recipes, grocery source review, Planner, Cook's Mode, and Capture, as well as active inline editing. Dismissing via Close, backdrop, or Escape SHALL leave history clean so a later back gesture does not stall, and forward navigation from detail SHALL NOT be reversed.

#### Scenario: Back gesture from recipe detail opened on Planner, Cook's Mode, or Capture

- **WHEN** a person opens recipe detail from a Planner day card, from Cook's Mode, or from Capture duplicate review and triggers browser or gesture back
- **THEN** only the recipe detail sheet dismisses and the person remains on the hosting Planner view, Cook's Mode session, or Capture form with its state intact

#### Scenario: Back gesture while inline editing or during a pending save

- **WHEN** a person triggers browser or gesture back while inline editing recipe detail
- **THEN** detail closes identically to activating Close and retains recoverable drafts
- **AND** when a meal-assignment save is in flight and blocks Close, browser or gesture back also keeps detail open until the pending action finishes

#### Scenario: Forward navigation from inside recipe detail

- **WHEN** a person navigates forward from inside recipe detail (such as activating Planned to open Planner or completing a day assignment)
- **THEN** the destination route loads normally and unmounting recipe detail does not trigger a reverse history navigation

#### Scenario: Clean history after closing via Close, backdrop, or Escape

- **WHEN** a person opens recipe detail on Recipes after navigating from Home, closes detail via Close, backdrop, or Escape, and then triggers browser or gesture back
- **THEN** the single back gesture navigates directly to Home without stalling on a duplicate Recipes entry

### Requirement: Dismiss topmost stacked overlay before recipe detail on back gesture

When a nested or sibling overlay is open above recipe detail, a browser or gesture back SHALL dismiss only that topmost overlay first and retain the open recipe detail underneath. A subsequent back gesture SHALL then dismiss recipe detail through its Close path.

#### Scenario: Back gesture with nested detail overlay open

- **WHEN** a person opens Original Photos, Cook's Mode, Import Issue reporting, or Paired Duplicate review from inside recipe detail and triggers browser or gesture back once
- **THEN** only that topmost overlay closes and recipe detail remains open underneath
- **AND** a second back gesture dismisses recipe detail through its Close path

#### Scenario: Back gesture with planning sheet open above detail

- **WHEN** a person opens a planning sheet above recipe detail (such as choosing a day, add-or-replace, or non-cooking replacement confirmation) and triggers browser or gesture back once
- **THEN** only that planning sheet closes and recipe detail remains open underneath

#### Scenario: Back gesture with multi-level cooking overlay open above detail

- **WHEN** a person opens Cook's Mode from recipe detail, opens a cooking overlay inside Cook's Mode (such as Dishes, Original Photos, or Report Issue), and triggers browser or gesture back step by step
- **THEN** each back gesture dismisses only the single topmost overlay in reverse order (cooking overlay, then Cook's Mode, then recipe detail)
