# Spec Delta

## ADDED Requirements

### Requirement: Offer We're hosting as a peer on eligible Planner date pivots

For a non-past Planner date with no assigned recipe, non-cooking plan or occasion, the `+ Plan supper` pivot SHALL offer `We're hosting` (`Invite guests to vote on a menu`) between `Search library` and `Other plans`. `Other plans` SHALL stay recipe-free. `We're hosting` SHALL NOT appear on past dates or on dates that already have a recipe, non-cooking plan or occasion.

Design: host §1A.

#### Scenario: Unplanned future date pivot presents We're hosting as a peer

- **WHEN** a household member opens `+ Plan supper` on an unplanned future date
- **THEN** the options are `Suggestions`, `Search library`, `We're hosting` and `Other plans`, in that order

#### Scenario: Past date has no hosting option

- **WHEN** a household member opens a past date's pivot
- **THEN** `We're hosting` is not shown

### Requirement: Show hosting occasions on Planner day cards

A Planner day with an occasion SHALL show it on the day card:

- **Open**: a `We're hosting` badge, the title, `<voted>/<voters> voted`, and `Manage & pick winner`, which opens the Overview.
- **Chosen**: a `Menu's in` badge, the title, the assigned recipe with its existing recipe controls, `<n> at the table`, and `Manage`, which opens the Overview.
- **Past with no winner**: the title and `no menu set` in the muted past-day style, with no actions.

Design: host §1B.

#### Scenario: Open occasion card

- **WHEN** Saturday has Open occasion `Grandma's Birthday` with 5 of 7 voters done
- **THEN** Saturday's card shows `We're hosting`, `Grandma's Birthday · 5/7 voted` and `Manage & pick winner`

#### Scenario: Chosen occasion card

- **WHEN** Saturday's occasion is Chosen with `Homemade Lasagna` and 8 participants
- **THEN** Saturday's card shows `Menu's in`, `Grandma's Birthday`, `Homemade Lasagna` and `8 at the table · Manage`

### Requirement: Offer hosting-safe actions on a hosting day's pivot

Opening the pivot of a date with an occasion SHALL offer `Manage occasion`, `Change date` and `Cancel occasion`; when Chosen, it SHALL also offer `Change dish` (existing `Suggestions` and `Search library` flows, which keep the occasion Chosen on that date). It SHALL NOT offer `Remove recipe`, `Leave this day unplanned`, `Other plans` or `We're hosting`.

Design: host §1C.

#### Scenario: Chosen hosting day pivot

- **WHEN** a member opens the pivot for Chosen `Grandma's Birthday`
- **THEN** the options are `Manage occasion`, `Change dish`, `Change date` and `Cancel occasion`, and `Remove recipe` is absent

#### Scenario: Change the dish keeps the occasion

- **WHEN** a member uses `Change dish` to assign `Garlic Butter Salmon`
- **THEN** the date keeps `Grandma's Birthday` in Chosen state with `Garlic Butter Salmon`

### Requirement: Display hosting occasion title on Home Tonight

When deployment-local Today is a Chosen occasion's date, Home's Tonight card SHALL derive that entry from unified schedule state (hydrated via bootstrap and SSE `revision`) and show `Hosting · <Title>` above the recipe with `Cook`, `Change plan` and `Ingredients`. When Today is Open, Home SHALL show `<Title> is tonight (no winner yet)` with `Pick tonight's winner in Planner`, opening Overview. Later-date occasions SHALL stay hidden.

Design: host §1E.

#### Scenario: Chosen occasion on Today's Home card

- **WHEN** Today is the date of Chosen `Grandma's Birthday` with `Homemade Lasagna`
- **THEN** Home's Tonight card shows `Hosting · Grandma's Birthday` with `Homemade Lasagna` and its existing actions

#### Scenario: Open occasion tonight

- **WHEN** Today is the date of an Open occasion
- **THEN** Home shows `Grandma's Birthday is tonight (no winner yet)` and `Pick tonight's winner in Planner`
