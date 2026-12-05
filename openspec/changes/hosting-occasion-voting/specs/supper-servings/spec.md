# Spec Delta

## ADDED Requirements

### Requirement: Synchronize hosting occasion headcount with dated portions

For a hosting day with no manual override, the date's portions SHALL equal `included household members + active external guests` (minimum 1) and SHALL update on every guest, toggle or household-member deletion. When a recipe is assigned, groceries SHALL refresh. Planner's Portions row SHALL show `Synced from <Title>` while synced.

Design: host §1D.

#### Scenario: Adding a plus-one increases synchronized date portions

- **WHEN** Saturday's occasion has four included household members and three guests with no override, and a plus-one is added
- **THEN** Saturday's portions change from 7 to 8 and Saturday's groceries refresh if a recipe is assigned

#### Scenario: Removing a guest decreases synchronized date portions

- **WHEN** a guest is removed from an occasion with no override
- **THEN** the date's portions decrease by one immediately

### Requirement: Preserve manual portions overrides and allow returning to sync

When a household member edits a hosting day's portions in Planner, that value SHALL become a manual override that later guest or toggle changes do not overwrite. While overridden, the Portions row SHALL show `Set by hand · <n> at the table` with `Follow guest count`; activating it SHALL set portions to the current headcount and resume sync without discarding unsaved portions edits on other dates.

Design: host §1D.

#### Scenario: Manual portions override is preserved across guest changes

- **WHEN** a member sets Saturday's portions to 10 for leftovers and later removes one guest
- **THEN** Saturday keeps 10 portions and the row shows `Set by hand · 7 at the table` with `Follow guest count`

#### Scenario: Return to following the guest count

- **WHEN** the member activates `Follow guest count` while another date has an unsaved edit
- **THEN** Saturday's portions become 7, later guest changes update them again, and the other date's unsaved edit is kept

## MODIFIED Requirements

### Requirement: Keep serving intent attached to dates through meal changes

Recipe swaps, Tomorrow chains, deferral, removal and replacement SHALL leave date counts in place: each recipe at a new date SHALL use that destination's effective count, and every date, including non-cooking days, SHALL retain its own count. A moved hosting occasion SHALL carry its portions state to its new date. Movement and its existing rejection rules SHALL otherwise be unchanged.

#### Scenario: Tomorrow shifts several recipes

- **WHEN** Wednesday has count six, Thursday four and Friday two, and Wednesday's meal pushes the following meals forward
- **THEN** the dates retain six/four/two and moved recipes use their respective destination counts

#### Scenario: Next Week spills into a later week

- **WHEN** defer selects a later free Monday because the following week is full
- **THEN** the moved recipe uses that Monday's effective count and no count travels with the recipe

#### Scenario: Hosting occasion moves with its portions

- **WHEN** `Grandma's Birthday`, set by hand to 10 portions on Saturday, moves to Sunday through `Find a new date`
- **THEN** Sunday has 10 hand-set portions and Saturday returns to the household default
- **AND** Saturday's portions override is cleared

#### Scenario: Hosting occasion that follows its guest count moves

- **WHEN** a hosting occasion that follows its guest count moves to a new date
- **THEN** the new date keeps following that guest count and the vacated date's override is cleared

#### Scenario: Recipe leaves its source date or a non-cooking day

- **WHEN** a recipe moves away from its date, or a date holds a non-cooking plan
- **THEN** that date retains its count
- **AND** a non-cooking day contributes no recipe-free grocery needs
