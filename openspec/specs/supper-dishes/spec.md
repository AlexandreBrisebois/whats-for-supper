# supper-dishes Specification

## Purpose

Lets a household plan a supper as several recipes (mains, sides, desserts, appetizers and drinks) that are shopped for, cooked, moved and shown together as one meal.

## Requirements

### Requirement: Hold a supper as an ordered list of dishes

A recipe-bearing supper SHALL hold one or more dishes, each with a recipe and derived course role (`main`, `side`, `dessert`, `appetizer` or `beverage`). A recipe SHALL appear at most once per supper and MAY appear on other dates. Every schedule read SHALL return the headline dish first, followed by remaining dishes in course order (`appetizer`, `main`, `side`, `dessert`, `beverage`) and, within a role, insertion order.

#### Scenario: Meal with three dishes

- **WHEN** Saturday holds Homemade Lasagna (`main`), Caesar Salad (`side`) and Tiramisu (`dessert`)
- **THEN** a schedule read of Saturday returns those three dishes with Homemade Lasagna first, followed by Caesar Salad and Tiramisu

#### Scenario: Appetizer stays after the headline

- **WHEN** Saturday holds Homemade Lasagna (`main`, headline), Tiramisu (`dessert`) and Bruschetta (`appetizer`)
- **THEN** Saturday's dishes are returned in the order Homemade Lasagna, Bruschetta, Tiramisu

#### Scenario: Same recipe added twice

- **WHEN** Caesar Salad is added to Saturday's supper when it is already a dish there without requesting headline promotion
- **THEN** Saturday still holds Caesar Salad once with no change

### Requirement: Default a dish's role and initial headline from its recipe

Adding a dish SHALL derive its role automatically from recipe meal types without asking for a course: first match in `Sides` (`side`), `Dessert` (`dessert`), `Appetizer` (`appetizer`), `Beverage` (`beverage`), and otherwise `main` (including Supper, Breakfast, Brunch, Lunch, Snack or untagged). Adding a `main` when the current headline is not `main` SHALL promote that `main` to headline; otherwise the headline stays unless `Show first` was requested.

#### Scenario: Dessert added to a main

- **WHEN** Tiramisu, tagged Dessert, is added to Saturday holding Homemade Lasagna (`main`)
- **THEN** Tiramisu is added with role `dessert` and Homemade Lasagna remains the headline

#### Scenario: Brunch or two mains keep the first main planned

- **WHEN** Sunday holds Eggs Benedict (tagged Breakfast, role `main`) and Shakshuka (tagged Supper, role `main`) is added without `Show first`
- **THEN** Shakshuka gets role `main` and Eggs Benedict remains Sunday's headline

#### Scenario: Main added after a side becomes the headline

- **WHEN** Thursday holds only Caesar Salad (`side`) and Curry (`main`) is added
- **THEN** Curry becomes Thursday's headline, followed by Caesar Salad

### Requirement: Change dishes only on suppers that are still ahead

Dish additions, removals and headline updates SHALL succeed only on a recipe-bearing supper on or after deployment-local today that is neither Cooked nor fully prepared, subject to that supper kind's headline rules. Partial dish preparation SHALL NOT block changes. Stale `occurrenceId` values, past/Cooked/prepared suppers, and empty or recipe-free dates SHALL be refused with `409` without mutation.

#### Scenario: Prepared supper

- **WHEN** a dish is added to Friday after all of Friday's dishes were prepared on Tuesday
- **THEN** the request is refused with `409` and Friday's dishes are unchanged

#### Scenario: Partly prepared supper still accepts a side

- **WHEN** Saturday holds Lasagna (unprepared) and Tiramisu (prepared Friday) and Garlic Bread is added with Saturday's `occurrenceId`
- **THEN** Garlic Bread is added to Saturday and Saturday remains unprepared because Lasagna and Garlic Bread are not yet prepared

#### Scenario: Recipe-free night or stale occurrence

- **WHEN** a dish operation targets a date holding Order In, or supplies an `occurrenceId` from a supper that was replaced
- **THEN** the request is refused with `409` and the date is unchanged

### Requirement: Keep a headline after removing a dish or choosing Show first

Removing the headline dish SHALL promote the next `main` in order, or else the next dish in course order. Requesting `Show first` on an existing dish of a `meal` supper SHALL make it the headline while keeping remaining dishes in course order. Removing the only dish of a supper through a dish endpoint SHALL be refused with `409`; clearing the whole supper uses supper removal.

#### Scenario: Headline removed

- **WHEN** Saturday holds Lasagna (`main`), Caesar Salad (`side`) and Roast Chicken (`main`), and Lasagna is removed
- **THEN** Roast Chicken becomes Saturday's headline, followed by Caesar Salad

#### Scenario: Make another dish show first

- **WHEN** Sunday holds Eggs Benedict (`main`) and Shakshuka (`main`), and a member chooses `Show first` on Shakshuka
- **THEN** Shakshuka becomes Sunday's headline, followed by Eggs Benedict, and the collapsed day card shows Shakshuka

#### Scenario: Last dish refused

- **WHEN** a dish operation attempts to remove the only dish of Thursday's supper
- **THEN** the request is refused with `409` and Thursday is unchanged

### Requirement: Publish dish changes like an assignment

After a dish change commits, the server SHALL bump the household schedule revision in the same commit. It SHALL then recompute that week's groceries, publish `week_updated` with the request's connection exclusion, and publish `fill_the_gap_invalidated`, matching recipe assignment. A request that changes nothing (repeated add of an existing dish, or `Show first` on the current headline) SHALL succeed without a revision bump or publication.

#### Scenario: Side added on another phone

- **WHEN** one member adds Caesar Salad to Saturday
- **THEN** other open Planners show Saturday's new dish and updated groceries without reloading

#### Scenario: Repeated add

- **WHEN** the same add is retried after its reply was lost
- **THEN** Saturday holds Caesar Salad once and no second revision is published

### Requirement: Move every dish with its supper

Moving or displacing a supper (same-week swap/drag, Move to Tomorrow including leaving Order In behind, Save for Next Week, Sunday-to-Monday displacement, and replacement recovery) SHALL move all dishes, their headline/order, roles and preparations together. A newly created destination supper SHALL receive all dishes, and any recipe-free night left behind SHALL retain none.

#### Scenario: Swap two suppers in the same week

- **WHEN** Saturday's Lasagna, Caesar Salad and Tiramisu supper is swapped by drag with Sunday's Tacos (or Sunday's Order In)
- **THEN** Sunday holds Lasagna, Caesar Salad and Tiramisu, and Saturday holds Tacos (or Order In with no dishes)

#### Scenario: Save for Next Week or Tomorrow leaving Order In behind

- **WHEN** Tuesday's three-dish supper moves to Tomorrow or Next Week while leaving Order In on Tuesday
- **THEN** the destination date holds all three dishes and Tuesday holds only Order In with no dishes

### Requirement: Confirm or recalculate prepared dishes on defer or clear

Saving a supper with at least one prepared dish for next week from Planner SHALL prompt via cooked-defer confirmation to keep prepared dishes or reset all dishes to planned. Resetting dishes on defer, switching a meal date to a non-cooking plan, or clearing the supper SHALL recalculate `LastCookedDate` for any prepared dishes cleared or reset.

#### Scenario: Save a partly prepared supper for Next Week with reset

- **WHEN** Saturday holds Lasagna (unprepared) and Tiramisu (prepared Friday), and a member chooses `Save for Next Week` and selects reset to planned
- **THEN** both dishes move to next week unprepared and Tiramisu's `LastCookedDate` is recalculated

### Requirement: Cook a meal dish by dish

Each dish SHALL record its own `preparedOn` and `preparedAtUtc`. A supper SHALL gain its `Cooked` status and `SupperPreparation` receipt once every dish is prepared; unmarked dishes are finalized overnight. Each dish's recipe SHALL derive its `LastCookedDate` and cooked cooldown from its dish preparations, recalculated whenever a prepared dish is removed, cleared or reset.

#### Scenario: Dessert prepared ahead

- **WHEN** Saturday's Tiramisu is completed on Friday and Lasagna on Saturday
- **THEN** Tiramisu's `LastCookedDate` is Friday, Lasagna's is Saturday, and Saturday's supper is marked prepared only after Lasagna completes

#### Scenario: Cooldown applies to a side

- **WHEN** Caesar Salad was cooked as a side last week
- **THEN** Dreaming treats Caesar Salad as recently cooked, as it would a main

### Requirement: Keep voting and automatic planning to the headline

Weekly voting, Close Voting suggestions, smart defaults, Discovery and Quick Find replacement SHALL place or replace only a supper's headline dish, and SHALL never add, remove or reorder other dishes. A recipe planned as any dish SHALL count as planned that week for Search's planned facts and for excluding it from suggestions and Discovery.

#### Scenario: Close Voting on a planned meal

- **WHEN** Close Voting runs while Saturday holds Lasagna and Caesar Salad
- **THEN** Saturday is treated as planned and neither dish changes

#### Scenario: Side is not suggested again

- **WHEN** Caesar Salad is a side on Wednesday
- **THEN** suggestions and Discovery for that week's other dates do not offer Caesar Salad

### Requirement: Show the headline with a quiet dish line in Planner

A Planner day with more than one dish SHALL keep its current card showing the headline, and add one full-width quiet disclosure row naming the other dishes in course order (`with Caesar Salad, Garlic Bread, Tiramisu` / `avec Salade César, Pain à l'ail, Tiramisu`), clamped to one line with a target of at least 48 CSS px. The card SHALL gain no chevron or other extra control. A single-dish day SHALL show no dish line.

#### Scenario: Collapsed meal

- **WHEN** Saturday holds Lasagna, Caesar Salad, Garlic Bread and Tiramisu
- **THEN** Saturday's card shows Lasagna and `with Caesar Salad, Garlic Bread, Tiramisu`, and activating that line expands Saturday

#### Scenario: Single dish

- **WHEN** Thursday holds only Curry
- **THEN** Thursday's card looks as it does today, with no dish line

### Requirement: Manage a supper's dishes inline in Planner

An expanded date SHALL show a flat dish list (headline marked `Shown first` / `Affiché en premier`, then course order) without course headings or role pills. Rows SHALL open recipe detail, show `Prepared <Day>` when prepared, and on editable `meal` days offer `Remove` and (on non-headlines) `Show first`. Removing down to one dish SHALL collapse the card and focus its title button. One date expands at a time; past or prepared dates are read-only.

#### Scenario: Remove a side from a three-dish day

- **WHEN** a member expands Saturday (Lasagna, Caesar Salad, Garlic Bread) and removes Garlic Bread
- **THEN** Saturday stays expanded with Lasagna and Caesar Salad, the dish line updates, and groceries drop Garlic Bread's ingredients

#### Scenario: Remove the second dish collapses the day

- **WHEN** Saturday holds Lasagna and Caesar Salad and a member removes Caesar Salad from the expanded list
- **THEN** Saturday collapses to its single-dish Lasagna card with no dish line and focus moves to Lasagna's recipe button

#### Scenario: Prepared day expands read-only

- **WHEN** a member expands a prepared Friday
- **THEN** its dishes are listed without `Remove` or `Show first`

### Requirement: Keep a meal day's Planner options at the meal level

Planner options on a meal day SHALL act on the whole meal with no `Add a dish` button; multi-dish copy SHALL address the meal (`Change supper plans`, `Clear <Day>'s meal (<n> dishes)`). Picking a `main` recipe from that day's Suggestions, Search or Home Change plan SHALL open whole-meal replacement recovery directly; picking a non-`main` recipe SHALL offer `Add to <Day>'s supper` (primary) and `Replace <Day>'s supper` (secondary).

#### Scenario: Main picked through a meal day's Search replaces the meal

- **WHEN** Thursday holds Curry (or Saturday holds Lasagna and Caesar Salad) and a member picks Roast Chicken (`main`) through that day's Planner Options and Search
- **THEN** existing replacement recovery opens directly with no add-or-replace prompt, and once completed the date holds only Roast Chicken

#### Scenario: Side picked through a meal day's Search offers Add first

- **WHEN** Saturday holds Lasagna and a member opens Saturday's Options, chooses Search, and plans Caesar Salad (`side`)
- **THEN** the flow offers `Add to Saturday's supper` as the primary action and `Replace Saturday's supper` as the secondary action

### Requirement: Name the whole meal when it moves or is cleared

When a supper with more than one dish is moved, dragged, saved for next week or cleared, labels and confirmations SHALL name the headline and the number of other dishes (`Lasagna + 2 dishes` / `Lasagna + 2 plats`). Clearing in Planner Options SHALL be labelled `Clear <Day>'s meal (<n> dishes)` (`Effacer le souper de <jour> (<n> plats)`) instead of `Remove recipe`.

#### Scenario: Clear a three-dish day

- **WHEN** a member opens the options of Saturday holding three dishes
- **THEN** the clearing option reads `Clear Saturday's meal (3 dishes)`

### Requirement: Offer role-smart add or replace when planning onto an occupied meal date

Planning a recipe from Recipe Detail or `PlanningDayChooser` onto an editable current or future `meal` date SHALL offer `Add to <Day>'s supper` (`Ajouter au souper de <jour>`) and `Replace <Day>'s supper` (`Remplacer le souper de <jour>`) with no course selection: `Add` SHALL be primary for non-`main` recipes and `Replace` primary for `main` recipes. Choosing `Replace` SHALL open whole-meal recovery before planning the new recipe alone.

#### Scenario: Plan a dessert from recipe detail onto an occupied day

- **WHEN** a member opens Tiramisu (`dessert`), chooses `Change day`, picks Saturday (holding Lasagna) and activates the primary `Add to Saturday's supper` action
- **THEN** Tiramisu is added to Saturday's supper, Lasagna stays the headline and no recovery opens

#### Scenario: Single-recipe household replaces a main from recipe detail

- **WHEN** a member opens Roast Chicken (`main`), chooses `Change day`, and picks Saturday (holding Lasagna)
- **THEN** `Replace Saturday's supper` is the primary action (opening existing recovery for Lasagna) and `Add to Saturday's supper` is the secondary action

### Requirement: Guard day-chooser eligibility and layout

`PlanningDayChooser` SHALL display extra dishes on each meal row, SHALL render past empty days (past dates with no persisted plan or review badge) as disabled/non-interactive while keeping past planned days interactive for review, SHALL present each day row in 2 zones (date + single inline status/action cue in the header line, day summary/thumbnail below) rather than stacking a third bottom cue zone, and SHALL NOT offer `Add` on past or fully prepared dates.

#### Scenario: Past empty day is disabled in the chooser

- **WHEN** `PlanningDayChooser` renders a past date with no planned supper (`empty`, no removal token or non-zero status)
- **THEN** that row is rendered disabled with `Past` and `No supper planned`, cannot be activated, and past dates that hold a planned meal remain interactive for review

#### Scenario: Past or fully prepared date in the chooser

- **WHEN** `PlanningDayChooser` renders a past meal date or an upcoming fully prepared meal date
- **THEN** that row does not offer `Add`

### Requirement: Guard duplicate dishes in the day-chooser

Planning a recipe onto a meal that already includes it SHALL state that it is already in `<Day>`'s supper, offer to open `<Day>` in Planner, and save nothing.

#### Scenario: Already in the meal

- **WHEN** a member plans Caesar Salad for Saturday where it is already a dish
- **THEN** the flow says Caesar Salad is already in Saturday's supper, offers to open Saturday in Planner and saves nothing

### Requirement: Show the whole meal on Home Tonight

When Today holds a meal with more than one dish, Home's Tonight card SHALL show the headline as today, followed by one row per other dish in course order (photo, title, at least 48 CSS px) that opens that dish's cooking view. Prepared dishes SHALL show `Prepared <Day>` (`Préparé <jour>`). `Cook` SHALL open the first dish in order (headline first, then course order) that is not yet prepared.

#### Scenario: Tonight with sides

- **WHEN** Today holds Lasagna, Caesar Salad and Tiramisu
- **THEN** Tonight shows Lasagna with `Cook`, then a row each for Caesar Salad and Tiramisu, and the Caesar Salad row opens its own cooking view

#### Scenario: Dessert made yesterday

- **WHEN** Tiramisu was prepared yesterday and Lasagna and Caesar Salad are not
- **THEN** Tiramisu's row shows `Prepared` with yesterday's day and `Cook` opens Lasagna

### Requirement: Remove a purged recipe from every supper

Purging a recipe from the Recycle Bin SHALL remove it from every supper that holds it as a dish, apply the headline promotion rule to suppers that keep other dishes, remove any supper left with no dish, and recompute groceries for affected weeks.

#### Scenario: Purged side

- **WHEN** Caesar Salad, a side on future Saturday and the only dish on future Monday, is purged
- **THEN** Saturday keeps its other dishes with Caesar Salad's ingredients removed from that week's groceries, and Monday's supper is removed

### Requirement: Keep dishes through backup, restore and demo reset

Operational `sync-to-disk` backups SHALL embed every supper dish (`recipeId`, `role`, `position`, `preparedOn`, `preparedAtUtc`) inside its parent `calendarEvents` entry in `sync/household-state.json`; exact recovery snapshots SHALL retain every dish row; and Demo reset SHALL clear dishes with the calendar. Operational `sync-from-disk` SHALL reject prepared calendar entries that have zero nested dishes without mutating calendar rows.

#### Scenario: Round-trip multi-dish supper through operational sync

- **WHEN** a supper with a headline dish and sides (including per-dish preparation timestamps) is exported by `sync-to-disk` and restored by `sync-from-disk`
- **THEN** every dish is restored in order with its role and preparation timestamps from the nested `calendarEvents[].dishes` collection without a separate `supper-dishes.json` file

#### Scenario: Restore an older management backup

- **WHEN** `sync/household-state.json` contains a legacy `recipeId` calendar entry or a prepared calendar event whose nested `dishes` collection is empty or invalid
- **THEN** `sync-from-disk` records a restore error and skips calendar event mutation instead of storing an orphan prepared meal

### Requirement: Make dish management accessible

The dish line SHALL expose its `aria-expanded` state to assistive technology. Every dish action (`Remove`, `Show first`) SHALL have a visible label or accessible name that includes the dish name, and a touch target of at least 48 × 48 CSS px. At 320 CSS px or 200% text, the collapsed dish line, expanded flat list, add-or-replace sheet and Cook mode header SHALL reflow without hiding actions or overflowing horizontally. All copy SHALL exist in English and French.

#### Scenario: Screen reader expands a day

- **WHEN** a screen-reader user activates Saturday's dish line
- **THEN** it is announced as expanded and the first dish is reachable next, with actions named like `Remove Caesar Salad` and `Show Roast Chicken first`
