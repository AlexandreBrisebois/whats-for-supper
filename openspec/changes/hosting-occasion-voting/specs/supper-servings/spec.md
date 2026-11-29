# Spec Delta

## ADDED Requirements

### Requirement: Synchronize hosting occasion headcount with dated portions

For a date with an Open or Chosen occasion and no manual override, the date's portions SHALL equal `included household members + active external guests` (minimum 1) and SHALL update on every guest, toggle or date change. When a recipe is assigned, groceries SHALL refresh. Planner's Portions row SHALL show `Synced from <Title>` while synced.

Design: host §1D.

#### Scenario: Adding a plus-one increases synchronized date portions

- **WHEN** Saturday's occasion has four included household members and three guests with no override, and a plus-one is added
- **THEN** Saturday's portions change from 7 to 8 and Saturday's groceries refresh if a recipe is assigned

#### Scenario: Removing a guest decreases synchronized date portions

- **WHEN** a guest is removed from an occasion with no override
- **THEN** the date's portions decrease by one immediately

### Requirement: Preserve manual portions overrides and allow returning to sync

When a household member edits a hosting date's portions in Planner, that value SHALL become a manual override that later guest or toggle changes do not overwrite. While overridden, the Portions row SHALL show `Set by hand · <n> at the table` with `Follow guest count`; activating it SHALL set portions to the current headcount and resume sync. Cancelling an occasion while keeping its dish SHALL return the date to the household default portions.

Design: host §1D.

#### Scenario: Manual portions override is preserved across guest changes

- **WHEN** a member sets Saturday's portions to 10 for leftovers and later removes one guest
- **THEN** Saturday keeps 10 portions and the row shows `Set by hand · 7 at the table` with `Follow guest count`

#### Scenario: Return to following the guest count

- **WHEN** the member activates `Follow guest count`
- **THEN** Saturday's portions become 7 and later guest changes update them again
