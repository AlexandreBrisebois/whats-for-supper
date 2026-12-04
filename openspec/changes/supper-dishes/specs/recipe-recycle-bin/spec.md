# Spec Delta

## MODIFIED Requirements

### Requirement: Reject soft-delete when recipe is assigned to active planner slots

When deleting a recipe that is scheduled as any dish of a supper on or after the deployment-local current date (`DeploymentCalendar`) in the meal planner, the system SHALL reject the deletion request with HTTP 409 Conflict and error code `RECIPE_ASSIGNED_TO_PLANNER`. The response SHALL include the list of assigned dates. The recipe's `deleted_at` timestamp SHALL remain null.

#### Scenario: Reject deletion of scheduled recipe with Conflict

- **WHEN** a client requests deletion of a recipe assigned to a planner event on or after the deployment-local current date
- **THEN** the system rejects the request with HTTP 409 Conflict, returning `errorCode` `RECIPE_ASSIGNED_TO_PLANNER` and the assigned date list

#### Scenario: Retain recipe availability on deletion rejection

- **WHEN** recipe deletion is rejected due to active planner assignment
- **THEN** the recipe remains stored without a `deleted_at` timestamp and remains available in the active library

#### Scenario: Reject deletion of a planned side

- **WHEN** a client requests deletion of Caesar Salad, planned as a side on deployment-local today or a future Saturday
- **THEN** the system rejects the request with HTTP 409 Conflict, `RECIPE_ASSIGNED_TO_PLANNER` and that date
