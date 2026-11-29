# Spec Delta

## ADDED Requirements

### Requirement: Limit Tonight recovery choices on a hosting day

When Today has a Chosen hosting occasion, Home's recovery and Change plan choices SHALL NOT offer `Just Drop Tonight` or the `Not cooking tonight` lane. `Cook something else` (keeps the occasion Chosen with the new dish), `Move to Tomorrow` and `Save for Next Week` (both carry the occasion) SHALL remain. Cancelling the occasion is done from Planner.

Design: host §1E.

#### Scenario: Hosting day recovery choices

- **WHEN** Today has Chosen `Grandma's Birthday` and a member opens Home's change-plan choices
- **THEN** `Cook something else`, `Move to Tomorrow` and `Save for Next Week` are offered, and `Just Drop Tonight` and `Not cooking tonight` are not

#### Scenario: Move tonight's hosted supper to tomorrow

- **WHEN** a member chooses `Move to Tomorrow` for Today's Chosen `Grandma's Birthday`
- **THEN** the dish and the occasion move to tomorrow and guests see the date change
