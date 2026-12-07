# Spec Delta

## REMOVED Requirements

### Requirement: Expose Find Similar without opening a menu

**Reason**: The "Find Similar" feature is being removed entirely from What's For Supper to simplify detailed recipe reading and retire similarity search.
**Migration**: Household members browse and filter recipes directly from `/recipes` using the header **Search** and **Filters** controls.

## MODIFIED Requirements

### Requirement: Redirect legacy Browse entry with supplied context

`/browse-all-stack` SHALL redirect to `/recipes` while preserving supported `gotoOnly`, `discoverableOnly`, `focus=search`, `open`, `addToDay`, `weekOffset` and `referenceWeekStartDate` context. Retired `manageGoto` SHALL NOT reopen management, and retired `similarTo` SHALL NOT activate a Similar search mode. Scope-only entry SHALL use Explore; Search, detail and planner entry SHALL follow their existing contextual meanings.

#### Scenario: Legacy scope entry

- **WHEN** `/browse-all-stack?gotoOnly=true&manageGoto=true` opens
- **THEN** Recipes opens scoped Explore with the Go-To toggle pressed and no management surface

#### Scenario: Legacy contextual entry

- **WHEN** a supported legacy link supplies focused Search, detail identity or planner context alongside scope
- **THEN** the redirect retains those supported values and Recipes honors them without assigning a meal on entry

#### Scenario: Retired similarTo parameter

- **WHEN** `/browse-all-stack?similarTo=<id>` opens
- **THEN** `/recipes` opens without activating any Similar search mode or displaying a `Similar ×` chip
