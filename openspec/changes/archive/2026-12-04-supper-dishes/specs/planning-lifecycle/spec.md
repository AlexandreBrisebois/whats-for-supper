# Spec Delta

## MODIFIED Requirements

### Requirement: Finalize only overdue planned or locked recipe assignments

When overdue finalization is invoked, it SHALL select recipe-backed calendar entries dated strictly before the deployment-local current date with day status Planned or Locked. It SHALL set those entries Cooked and record each unprepared dish as cooked on the supper date, keeping earlier dish preparations. Today's entries, recipe-free dates, Skipped entries and AwaitingConsensus entries SHALL not enter this selection. Weekly plan status SHALL remain unchanged through finalization.

#### Scenario: Past planned recipe exists

- **WHEN** finalization runs with a recipe-backed Planned entry dated before deployment-local today
- **THEN** successful persistence marks that entry Cooked

#### Scenario: Date or state is outside the selection

- **WHEN** an entry is dated today or later, lacks a recipe, or is Skipped or AwaitingConsensus
- **THEN** this invocation does not select it for overdue completion

#### Scenario: Side never marked cooked

- **WHEN** finalization runs after Saturday, where Tiramisu was completed on Friday and Lasagna and Caesar Salad were never marked
- **THEN** Saturday becomes Cooked, Lasagna and Caesar Salad are recorded as cooked on Saturday, and Tiramisu keeps Prepared Friday
