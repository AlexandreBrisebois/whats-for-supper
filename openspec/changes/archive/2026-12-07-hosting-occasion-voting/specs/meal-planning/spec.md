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

An Open hosting card SHALL keep ordinary Planner layout with the `Users` icon tile, occasion title, and `<voted>/<voters> voted` pill (or `Needs 2+ dishes`); a Chosen card SHALL show the headline recipe and `Users` icon + title as plain text (no pill, no guest count); past unwon cards SHALL show muted title and `no menu set`. Multi-dish Chosen cards SHALL add `with …` (`avec …`) and expand inline with protected Slot 1 headline and `+ Add a dish`.

Design: host §1B.

#### Scenario: Open occasion card

- **WHEN** Saturday has Open occasion `Grandma's Birthday` with 5 of 7 voters done
- **THEN** Saturday's card shows `Grandma's Birthday` and `5/7 voted` in the pill

#### Scenario: Chosen occasion card

- **WHEN** Saturday's occasion is Chosen with `Homemade Lasagna` and 8 participants
- **THEN** Saturday's card shows `Homemade Lasagna` and the `Users` icon + `Grandma's Birthday` as normal text (without a `Menu's in` pill or guest count)

#### Scenario: Chosen occasion with sides expands inline

- **WHEN** Saturday's Chosen `Grandma's Birthday` holds `Homemade Lasagna`, `Caesar Salad` and `Tiramisu`
- **THEN** Saturday's card shows `with Caesar Salad, Tiramisu`, and expanding it shows the `<n> dishes · Hide` header, all three dishes without `Show first`, remove/reorder only on `Caesar Salad` and `Tiramisu`, and the `+ Add a dish` footer

### Requirement: Offer hosting-safe actions on a hosting day's pivot

A hosting day's pivot SHALL offer `Manage guests & votes`, `Find a new date` and `Cancel hosting`, plus `Add a dish` (opening Recipes in add-dish mode) and `Change dish` (replacing the Chosen headline in place, promoting if already a side, keeping sides and Chosen status) when Chosen. It SHALL NOT offer `Remove recipe`, `Leave this day unplanned`, `Other plans`, `We're hosting`, `Move to Tomorrow` or `Save for Next Week`.

Design: host §1C.

#### Scenario: Chosen hosting day pivot

- **WHEN** a member opens the pivot for Chosen `Grandma's Birthday`
- **THEN** the options are `Add a dish`, `Manage guests & votes`, `Change dish`, `Find a new date` and `Cancel hosting`

#### Scenario: Change the dish keeps the occasion and sides on its date

- **WHEN** a member uses `Change dish` on Saturday (holding `Homemade Lasagna` and `Caesar Salad`) to assign `Garlic Butter Salmon`
- **THEN** the same date keeps `Grandma's Birthday` in Chosen state with `Garlic Butter Salmon` as headline and `Caesar Salad` preserved

### Requirement: Treat hosting days as taken

A hosting day SHALL count as planned everywhere availability matters: suggestions, Close Voting and next-week searches SHALL NOT place a recipe there. Direct recipe assignment, non-cooking plans and supper removal on a hosting day SHALL be refused (`409`) outside the hosting actions (`Set the menu`, `Change dish`, `Cook something else`, `Cancel hosting`).

#### Scenario: Close Voting skips an Open hosting day

- **WHEN** the household closes weekly voting with suggestions while Saturday holds Open `Grandma's Birthday`
- **THEN** no suggestion is placed on Saturday

#### Scenario: Direct assignment refused

- **WHEN** a client assigns a recipe to Saturday outside the hosting actions
- **THEN** the request is refused and Saturday is unchanged

### Requirement: Govern dish operations and chooser rows on hosting days

An Open hosting day SHALL refuse all dish operations (`409`) and show `Voting open · Manage occasion` in `PlanningDayChooser` (opening Planner without saving). A Chosen hosting day SHALL allow adding and removing non-headline dishes through `supper-dishes` (offering only `Add to <Day>'s supper` in day selection) while refusing headline deletion or `headline: true` (`Show first`) with `409`.

#### Scenario: Open hosting day in the day chooser

- **WHEN** a member opens `PlanningDayChooser` for a recipe and views Open `Grandma's Birthday` on Saturday
- **THEN** Saturday shows `Grandma's Birthday · Voting open` and opens the occasion in Planner instead of adding or replacing

#### Scenario: Plan a side or dessert for a Chosen hosting day from recipe detail

- **WHEN** a member plans `Tiramisu` from recipe detail and picks the date of Chosen `Grandma's Birthday`
- **THEN** the flow offers only `Add to Saturday's supper`, because a hosting day's meal cannot be replaced or moved from there

#### Scenario: Headline deletion through dish endpoint refused on Chosen hosting day

- **WHEN** a dish `DELETE` or `headline: true` `PUT` targets the headline dish of Chosen `Grandma's Birthday` (even when sides are present)
- **THEN** the request is refused with `409` and the Chosen headline is unchanged

### Requirement: Display hosting title on Home Tonight

When Today is a Chosen hosting date, Home's Tonight card SHALL show `Hosting · <Title>` above the recipe with `Cook`, `Change plan` and `Ingredients`. When Today holds an Open hosting date, Home SHALL show `TonightPivotCard` with `<Title>`, `Voting open · <voted>/<voters> voted`, and `Pick tonight's menu` (opening Planner on Today's week with Overview open). Later-date hosting days SHALL stay hidden.

Design: host §1E.

#### Scenario: Chosen occasion on Today's Home card

- **WHEN** Today is the date of Chosen `Grandma's Birthday` with `Homemade Lasagna`
- **THEN** Home's Tonight card shows `Hosting · Grandma's Birthday` with `Homemade Lasagna` and its existing actions

#### Scenario: Open occasion tonight

- **WHEN** Today is the date of an Open occasion (`Grandma's Birthday`, 5 of 7 voted)
- **THEN** Home shows `TonightPivotCard` with `Grandma's Birthday`, `Voting open · 5/7 voted`, and `Pick tonight's menu` instead of the `Take Out` choices, and activating it opens the Overview

## MODIFIED Requirements

### Requirement: Switch Planner rows into At the table inline

Planner SHALL expose Portions as a quiet plate-and-label control aligned with Ask the Family, using Meals view's date column, Today divider and card surfaces. Editable rows SHALL right-align a joined minus/value/plus stepper without per-row reset buttons; past rows SHALL show photo-only with no portions or Cooked label, upcoming prepared rows SHALL show quiet plain-text Already prepared and portions, and hosting days SHALL show read-only headcount (`From <Title>`).

#### Scenario: Enter portions mode on a phone

- **WHEN** Portions is activated for the loaded week
- **THEN** the same ordered dates show effective counts and permitted editing while saved recipes remain unchanged
- **AND** the entry is quieter than Ask the Family without looking disabled or hiding its label

#### Scenario: Portions view matches Meals date column and Today divider

- **WHEN** Portions renders the loaded week including deployment-local Today and past dates
- **THEN** each row uses the same left-hand weekday/day/month column and compact Today divider above Today's row as Meals view
- **AND** editable and past cards match Meals view card surface styling (`glass` for current/future and quiet `cream` for past) without applying full-row `grayscale`

#### Scenario: Thumb-zone stepper alignment, photo-only past rows, and quiet prepared text

- **WHEN** Portions renders an editable day, a past day, or a current/future read-only prepared day
- **THEN** an editable day right-aligns its joined minus/value/plus stepper in the card's trailing thumb zone without a per-row reset button shifting the controls
- **AND** editable days keep no per-row reset button so controls never shift
- **AND** past days show photo-only (or neutral fallback) on their quiet cream surface with no portions control, no portions count, and no `Cooked` badge
- **AND** current or future read-only prepared days omit the stepper and input box and show quiet plain-text `Already prepared` (`Déjà préparé`) alongside subtle plain-text portions when a count is saved, matching Recipes view without greying out the row

#### Scenario: Long recipe name or missing photo

- **WHEN** a recipe has a long name or unavailable hero
- **THEN** the editor omits its name and uses its photo or neutral fallback without shrinking controls

#### Scenario: Empty and non-cooking nights

- **WHEN** a date is empty or non-cooking
- **THEN** an empty date permits portions editing with a neutral fallback; a non-cooking date keeps its recognizable icon/description without an active stepper
- **AND** dormant saved portions remain available for a future recipe

#### Scenario: Hosting day portions

- **WHEN** a future hosting day is shown in Portions
- **THEN** it shows the headcount (`<n>`) read-only with `From <Title>` (no stepper, managed via the invites/family list)

#### Scenario: Large text and tablet

- **WHEN** English/French labels, 320 CSS px or 200% text require reflow
- **THEN** dates, count controls, week navigation and voting remain readable with visible focus and 48 CSS px targets
