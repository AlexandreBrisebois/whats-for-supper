# Spec Delta

## MODIFIED Requirements

### Requirement: Enter recovery before replacing an occupied Planner day

Choosing `Replace <Day>'s supper` (`supper-dishes`), or picking a `main` replacement from a meal day's Planner Suggestions, Search or Home Change plan, SHALL keep the original slot and chosen recipe before posting. Recovery SHALL name the meal (`+ <n> dishes` when multi-dish) and date and offer Tomorrow, Next Week or removal, plus Back and Close, preserving the meal on dismissal. `Add to <Day>'s supper` SHALL skip recovery.

#### Scenario: Occupied Quick Find target

- **WHEN** a person selects a `main`-role replacement for a displayed dated meal day from Quick Find / Suggestions or Search
- **THEN** recovery opens directly for the whole meal without an extra add-or-replace step and without first posting that replacement

#### Scenario: Replace chosen from the add-or-replace step

- **WHEN** a person plans a recipe for an occupied meal day from Recipe Detail or `PlanningDayChooser` and chooses `Replace <Day>'s supper`
- **THEN** recovery opens for the whole meal without first posting the new recipe

#### Scenario: Dismiss the recovery choice

- **WHEN** Back or Close is activated before an action starts
- **THEN** no mutation is submitted, the original meal remains and the selected replacement can be resumed

#### Scenario: Adding a dish opens no recovery

- **WHEN** a person selects a recipe for a dated meal day and chooses `Add to <Day>'s supper`
- **THEN** no recovery opens and the recipe is added as a dish of that supper
