# Spec Delta: grocery-shopping

## MODIFIED Requirements

### Requirement: Preserve original quantity inspection from grocery sources

Each source link SHALL initially open original-quantity review independently of planned portions or previews. Consultation SHALL not change shopping or plan state. A separate explicit Plan transition SHALL enter normal guarded planning without assigning by itself, while original evidence remains accessible. Missing/deleted access SHALL fail honestly. Closing via Close or browser/gesture back without assignment SHALL restore the source week and shopping state.

#### Scenario: Planned recipe for six opens original basis two

- **WHEN** its title is activated from groceries
- **THEN** original two-serving evidence and source access appear, with no automatically applied dated quantities or assignment
- **AND** Plan is available as a deliberate transition rather than an immediate planning write

#### Scenario: Return after source consultation

- **WHEN** a person closes original review through Close or browser/gesture back and returns to groceries
- **THEN** the selected week, grocery tab, checks, and available list state remain without read-triggered recomputation, rather than navigating to Home or resetting to the Planner tab

#### Scenario: Return via browser or gesture back after grocery detail reloads or after activating Plan without saving

- **WHEN** a person opened a source recipe from the grocery list, either reloads the page or activates the Plan transition without saving an assignment, and then triggers Close or browser/gesture back
- **THEN** they return to the source week's grocery list with the Grocery tab active and no planning write

#### Scenario: Choose Plan deliberately

- **WHEN** Plan is activated in source review
- **THEN** normal dated target checks and assignment/recovery protections apply before a subsequent assignment can be requested
- **AND** merely transitioning neither clears quantity state nor acknowledges shopping checks
