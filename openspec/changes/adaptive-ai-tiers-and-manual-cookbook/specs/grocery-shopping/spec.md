## ADDED Requirements

### Requirement: Remind household of planned meals with zero listed ingredients

When viewing the Grocery List for a week containing one or more planned meals whose recipe has zero listed ingredients, the Grocery List SHALL display a quiet non-alarming reminder naming those meals with an action to open and add their ingredients.

#### Scenario: Planned manual recipe has no ingredients yet

- **WHEN** a meal planned in the viewed week has zero ingredients
- **THEN** `UnlistedMealIngredientsNotice` appears above the grocery aisles naming the meal and linking to edit its ingredients
