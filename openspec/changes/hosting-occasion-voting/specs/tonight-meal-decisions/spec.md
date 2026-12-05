# Spec Delta

## ADDED Requirements

### Requirement: Limit Tonight recovery choices on a hosting day

When Today is a Chosen hosting day, Home's Change plan choices SHALL offer, in one step, `Cook something else` (replaces the dish on Today and keeps the occasion Chosen) and `Find a new date` (moves the occasion and its dish). They SHALL NOT offer `Not cooking tonight`, `Just Drop Tonight`, `Move to Tomorrow` or `Save for Next Week`. Cancelling the occasion is done from Planner.

Design: host §1E.

#### Scenario: Hosting day recovery choices

- **WHEN** Today has Chosen `Grandma's Birthday` and a member opens Home's Change plan
- **THEN** `Cook something else` and `Find a new date` are offered and no other recovery choice is shown

#### Scenario: Cook something else keeps the party tonight

- **WHEN** a member chooses `Cook something else` and picks `Garlic Butter Salmon`
- **THEN** Today keeps `Grandma's Birthday` in Chosen state with `Garlic Butter Salmon`, and guests' Menu Reveal shows it

#### Scenario: Find a new date from Home

- **WHEN** a member chooses `Find a new date` and picks Sunday, which is free
- **THEN** the occasion and its dish move to Sunday and guests see `Date changed` next to Sunday's date
