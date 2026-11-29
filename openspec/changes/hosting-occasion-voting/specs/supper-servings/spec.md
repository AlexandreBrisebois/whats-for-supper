# Spec Delta

## ADDED Requirements

### Requirement: Synchronize hosting occasion headcount with dated portions

For an active hosting date without a manual portions override, the date's effective portions SHALL sync automatically to `included household members + active guests` (minimum 1) as guests or toggles change, triggering grocery refresh when a recipe is assigned.

#### Scenario: Adding a plus-one increases synchronized date portions

- **WHEN** Saturday has an occasion with four included household members, three guests, and no manual portion override, and a plus-one guest is added via Pass-the-phone
- **THEN** Saturday's effective portions count updates from seven to eight and refreshes Saturday's grocery projection if a recipe is assigned

#### Scenario: Removing a guest decreases synchronized date portions

- **WHEN** a guest is removed from an occasion with no manual portion override
- **THEN** the target date's effective portions count decreases by one immediately

### Requirement: Preserve manual portions overrides across hosting guest changes

When a household member explicitly edits a hosting date's portions in Planner (`At the table`), that manual override SHALL take precedence and SHALL NOT be overwritten by subsequent guest or toggle changes unless reset.

#### Scenario: Manual portions override is preserved across guest changes

- **WHEN** the host manually sets Saturday's portions to `10` in Planner for leftovers and later removes one guest
- **THEN** Saturday retains `10` portions without reverting to the headcount
