# Spec Delta

## ADDED Requirements

### Requirement: Synchronize hosting occasion headcount with dated portions

For a hosting day, the date's portions SHALL equal `included household members + active external guests` (minimum 1) and SHALL update on every guest, toggle or household-member deletion. When a recipe is assigned, groceries SHALL refresh. Planner's Portions row SHALL show the headcount read-only with `From <Title>` (no stepper, since the headcount is managed in the invites/family list).

Design: host §1D.

#### Scenario: Adding a plus-one increases synchronized date portions

- **WHEN** Saturday's occasion has four included household members and three guests, and a plus-one is added
- **THEN** Saturday's portions change from 7 to 8 and Saturday's groceries refresh if a recipe is assigned

#### Scenario: Removing a guest decreases synchronized date portions

- **WHEN** a guest is removed from an occasion
- **THEN** the date's portions decrease by one immediately

## MODIFIED Requirements

### Requirement: Keep serving intent attached to dates through meal changes

Recipe swaps, Tomorrow chains, deferral, removal and replacement SHALL leave date counts in place. Each recipe at a new date SHALL use that destination's effective count. A source date SHALL retain its count after its recipe leaves, and non-cooking days SHALL retain their count without contributing grocery needs. A moved hosting occasion SHALL carry its headcount portions to its new date and clear the vacated override. Movement and its existing rejection rules SHALL otherwise be unchanged.

#### Scenario: Tomorrow shifts several recipes

- **WHEN** Wednesday has count six, Thursday four and Friday two, and Wednesday's meal pushes the following meals forward
- **THEN** the dates retain six/four/two and moved recipes use their respective destination counts

#### Scenario: Next Week spills into a later week

- **WHEN** defer selects a later free Monday because the following week is full
- **THEN** the moved recipe uses that Monday's effective count and no count travels with the recipe

#### Scenario: Hosting occasion moves with its guest-list portions

- **WHEN** a hosting occasion moves to a new date through `Find a new date` or drag
- **THEN** the new date gets the occasion's headcount portions and the vacated date's override is cleared

#### Scenario: Recipe leaves its source date or a non-cooking day

- **WHEN** a recipe moves away from its date, or a date holds a non-cooking plan
- **THEN** that date retains its count
- **AND** a non-cooking day contributes no recipe-free grocery needs
