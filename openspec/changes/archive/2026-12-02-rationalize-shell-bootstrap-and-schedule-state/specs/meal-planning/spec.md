# Meal planning Spec Delta

## MODIFIED Requirements

### Requirement: Initialize week reading from shell and planner entry

The mounted app shell SHALL seed offset-zero schedule state from app-shell bootstrap rather than issuing a standalone `GET /api/schedule?weekOffset=0` request on mount. Planner entry SHALL reuse fresh week-zero bootstrap state when entering offset zero without a differing explicit reference Monday, and SHALL fetch `GET /api/schedule` for nonzero offsets, differing reference Mondays, unloaded weeks, or success-query changes.

#### Scenario: Shell has the initial offset

- **WHEN** the app shell mounts while the loaded offset is zero
- **THEN** it hydrates week zero from the single shell bootstrap response without firing a second `GET /api/schedule?weekOffset=0` request

#### Scenario: Shell sees another selected week

- **WHEN** the app shell mounts while the loaded offset is nonzero
- **THEN** shell bootstrap hydrates week zero without issuing a separate `WeekStoreInitializer` fetch or overriding the selected nonzero week offset

#### Scenario: Planner reuses fresh week-zero bootstrap state

- **WHEN** Planner mounts at offset zero with no explicit differing reference Monday after shell bootstrap already hydrated week zero
- **THEN** it displays that loaded week-zero schedule immediately without a redundant `GET /api/schedule?weekOffset=0` fetch

#### Scenario: Planner selection or success changes

- **WHEN** Planner mounts for an unloaded week or nonzero offset, or its selected offset or success query value changes
- **THEN** it requests initialization for the selected offset
