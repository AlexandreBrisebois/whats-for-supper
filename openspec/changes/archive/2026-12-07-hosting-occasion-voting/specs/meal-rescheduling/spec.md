# Spec Delta

## ADDED Requirements

### Requirement: Keep hosting days on their date during quick moves

Move to Tomorrow, Save for Next Week (including the cooked-meal variant) and their Home equivalents SHALL NOT move a hosting day. A hosting day's own pivot and Home recovery SHALL offer `Find a new date` instead. Meals SHALL NOT be dropped onto a hosting day; a rejected movement SHALL leave every occasion unchanged.

Design: host §1B, host §1C.

#### Scenario: Next Week search passes a hosting day

- **WHEN** a meal is saved for next week and next week's Monday holds `Grandma's Birthday`
- **THEN** the meal lands on the next date without an entry and the occasion stays on Monday

#### Scenario: Drop onto a hosting day is not offered

- **WHEN** a member drags `Tacos` over Saturday, which holds `Grandma's Birthday`
- **THEN** Saturday is not a drop target and releasing there moves nothing

### Requirement: Move a hosting day by dragging it

Dragging a hosting day's card (Open or Chosen) onto another date SHALL behave like `Find a new date` for that date: an empty date receives the occasion (and any dishes); a date with a recipe or non-cooking plan first asks what happens to that supper; another occasion's date is not a drop target.

Design: host §1B.

#### Scenario: Drag an Open occasion to an empty day

- **WHEN** a member drags Saturday's Open `Grandma's Birthday` onto empty Thursday
- **THEN** Thursday has Open `Grandma's Birthday`, Saturday is unplanned, and the occasion's portions and expiry follow Thursday

#### Scenario: Drag a Chosen occasion to an empty day

- **WHEN** a member drags Saturday's `Homemade Lasagna` (Chosen `Grandma's Birthday`) onto empty Thursday
- **THEN** Thursday has `Homemade Lasagna` and `Grandma's Birthday`, Saturday is unplanned, and the occasion's portions and expiry follow Thursday

## MODIFIED Requirements

### Requirement: Preserve the Tomorrow supper chain across weeks

Tomorrow SHALL move the exact source supper to the next non-anchored date, and each contiguous recipe-bearing supper after it SHALL move to the next non-anchored date until the first empty supper slot, across as many weeks as required. Anchored dates (a non-cooking plan, including Mystery, or a hosting day — even if Cooked) SHALL keep their content and be skipped without blocking the chain. Other meal slots SHALL remain unchanged.

#### Scenario: Sunday and two following weeks are occupied

- **WHEN** Sunday contains A and every supper date in the next two weeks holds a recipe, with the following Monday empty
- **THEN** A moves to the first Monday, each displaced entry moves exactly one day and the last entry reaches the third Monday without loss
- **AND** no two-week cap, swap fallback or silent no-op success applies

#### Scenario: First gap ends the chain

- **WHEN** Tomorrow encounters recipe-bearing Monday and Tuesday, empty Wednesday and recipe-bearing Thursday
- **THEN** Monday and Tuesday move one day forward and Thursday remains unchanged

#### Scenario: Jump over a non-cooking day

- **WHEN** Thursday's `Pasta` is moved to tomorrow, Friday holds `Order In` and Saturday is empty
- **THEN** `Pasta` lands on Saturday and Friday keeps `Order In`

#### Scenario: Jump over a hosting day inside the chain

- **WHEN** Thursday `Pasta` moves to tomorrow, Friday holds `Tacos`, Saturday holds `Grandma's Birthday` and Sunday is empty
- **THEN** `Pasta` lands on Friday, `Tacos` on Sunday, and `Grandma's Birthday` stays on Saturday

#### Scenario: Report where the meal landed

- **WHEN** the source supper lands on a date other than tomorrow
- **THEN** the confirmation names that date instead of `tomorrow`

### Requirement: Preserve movable Tomorrow entry content

Displaced recipe-bearing Planned, Locked and Skipped entries SHALL retain identity, recipe association, status, saved votes, candidate identities, meal slot and non-cooking details while their dates advance. Anchored entries SHALL keep their dates and content. Existing weekly plan status SHALL remain unchanged; a missing affected plan SHALL be created as Draft. Recipe occurrences SHALL be conserved even when the same recipe occurs more than once.

#### Scenario: Mixed future entries

- **WHEN** the chain contains a Locked recipe, then a recipe-free Order In entry with a label, then a recipe-backed Skipped entry
- **THEN** the Locked recipe and the recipe-backed Skipped entry advance past the Order In entry with their saved content retained, and the Order In entry keeps its date and label

#### Scenario: Repeated recipe

- **WHEN** two different supper entries contain the same recipe
- **THEN** both occurrences survive at their respective new dates
