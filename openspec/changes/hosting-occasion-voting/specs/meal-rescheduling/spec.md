# Spec Delta

## ADDED Requirements

### Requirement: Carry hosting occasions with their supper slot

A hosting occasion SHALL stay attached to its supper slot. When a committed movement changes the date of a slot that has an occasion, the occasion's date, guests, votes, portions sync and expiry SHALL move with it in the same commit, and guests SHALL see `Date changed · now <Day Mon D>`. A rejected movement SHALL leave the occasion unchanged. An Open occasion (no recipe) SHALL count as an occupied slot.

Design: host §1B, host §4B.

#### Scenario: Movement failure leaves the occasion untouched

- **WHEN** a movement that includes an occasion is rejected
- **THEN** the occasion keeps its date, guests and votes, and guests see no date change

### Requirement: Swap hosting occasions through Planner drag

Dragging a Chosen occasion's meal SHALL move the occasion with the meal. Dropping a meal onto an Open occasion's date SHALL swap them: the meal takes the occasion's date and the occasion takes the meal's former date.

Design: host §1B.

#### Scenario: Drag a Chosen occasion to another day

- **WHEN** a member drags Saturday's `Homemade Lasagna` (Chosen `Grandma's Birthday`) onto Thursday
- **THEN** Thursday has `Homemade Lasagna` and `Grandma's Birthday`, Saturday holds Thursday's former content, and the occasion's portions and expiry follow Thursday

#### Scenario: Drop a meal onto an Open occasion's date

- **WHEN** a member drags Friday's `Tacos` onto Saturday, which has Open occasion `Grandma's Birthday`
- **THEN** Saturday has `Tacos` and Friday has the Open occasion `Grandma's Birthday`

### Requirement: Shift hosting occasions with a Move to Tomorrow chain

An Open or Chosen occasion inside the consecutive supper chain shifted by Move to Tomorrow SHALL shift one day with the chain.

#### Scenario: Move to Tomorrow shifts an Open occasion in the chain

- **WHEN** Thursday `Pasta`, Friday `Tacos` and Saturday Open `Grandma's Birthday` are consecutive and `Pasta` is moved to tomorrow
- **THEN** Friday has `Pasta`, Saturday has `Tacos`, Sunday has `Grandma's Birthday`, and guests see `Date changed · now Sun, Dec 20`

### Requirement: Defer hosting occasions with their meal

Save for Next Week (including the cooked-meal variant) on a Chosen occasion's meal SHALL move the occasion to the destination date. The search for the first open slot SHALL skip dates that have an Open occasion.

#### Scenario: Defer a Chosen occasion's meal

- **WHEN** a member saves Chosen `Grandma's Birthday` (`Homemade Lasagna`) for next week
- **THEN** the dish and the occasion land together on next week's first open date

#### Scenario: Defer skips an Open occasion date

- **WHEN** a meal is saved for next week and next week's first date without a recipe has an Open occasion
- **THEN** the meal lands on the next date without a recipe, plan or occasion
