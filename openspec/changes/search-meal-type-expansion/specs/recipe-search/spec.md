# Spec Delta

## MODIFIED Requirements

### Requirement: Expose supported shortcut and grouped controls

The chooser SHALL offer Quick, Family Favorite, Never Tried and GOTO initially, with New, It's Been a While, Reported and Ready to review behind More filters unless selected. Selected secondary choices SHALL remain visible after collapse. It SHALL offer Meal, Focus and available Cuisine groups with pressed-state feedback. For Meal, the chooser SHALL offer Supper, Lunch, Breakfast and Dessert initially, with Brunch, Snack, Sides, Appetizer, Beverage, Celebration, Holiday, Tradition and Party behind All meal types unless selected; selected secondary meal-type choices SHALL remain visible after collapse.

#### Scenario: Retain visible selection

- **WHEN** the person selects Reported then collapses More filters
- **THEN** the selected Reported choice remains visible

#### Scenario: Reveal additional vocabulary

- **WHEN** configured Focus choices exceed six or unpromoted cuisines exist or secondary meal types exist
- **THEN** disclosure controls expose additional choices and selected additional choices remain visible when collapsed

#### Scenario: Select and collapse secondary meal type

- **WHEN** the person expands All meal types, selects Celebration, and collapses All meal types
- **THEN** the selected Celebration choice remains visible and active in the Meal group
