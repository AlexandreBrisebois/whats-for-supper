# Spec Delta

## MODIFIED Requirements

### Requirement: Project stored recipe and non-cooking read content

A schedule day SHALL expose its stored entry status and a `plan` whose `kind` is `empty`, `meal`, `notCooking` or `mystery`. An entry with a related recipe SHALL be kind `meal` with an ordered `dishes` list, headline first, each dish carrying a role and recipe facts, whatever the status. A recipe-free skipped entry SHALL be kind `mystery` when its stored kind is mystery, otherwise `notCooking` with its kind and label, defaulting absent kind to order_in. Any other date SHALL be kind `empty`.

#### Scenario: Related recipe is available

- **WHEN** the selected calendar entry has a loaded related recipe
- **THEN** the day's plan has kind `meal` with exactly one dish of role `main`, carrying the recipe's ID, name, hero reference, saved vote count, ingredient strings, description and total time

#### Scenario: Recipe-free skipped entry

- **WHEN** the selected entry has status three and no recipe ID
- **THEN** the day's plan has kind `notCooking` with its non-cooking kind or order_in fallback and stored label, or kind `mystery` with no label when the stored kind is mystery

#### Scenario: Legacy skipped recipe entry

- **WHEN** the selected status-three entry still has a recipe association
- **THEN** the day's plan has kind `meal` with that recipe as its only dish and the day keeps status three

#### Scenario: Empty date

- **WHEN** the selected date has no stored calendar entry, or a recipe-free entry that is not skipped
- **THEN** the day's plan has kind `empty` and carries no dishes or non-cooking content

#### Scenario: Live slot update carries the same plan

- **WHEN** a `slot_updated` event is published for a date
- **THEN** its `plan` equals the plan a schedule read of that date would return at the same revision
