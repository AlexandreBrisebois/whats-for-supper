## ADDED Requirements

### Requirement: Classify vegetarian status during unified single-shot categorization with empty-ingredient guard

Recipe categorization SHALL classify `isVegetarian` inside the same single-shot structured JSON call as `cuisineType`, `mealTypes`, and `focuses`, and SHALL deterministically return `isVegetarian: null` whenever the recipe has no unscaled ingredient lines.

#### Scenario: Empty ingredients force unknown vegetarian status

- **WHEN** categorization runs for a recipe whose unscaled ingredient list is empty, even if the model returns `true` or `false` for `isVegetarian`
- **THEN** the categorization result sets `isVegetarian` to `null` and normalizes `focuses` against `null` rather than classifying vegetarian status from the title or description alone

#### Scenario: Ingredients present preserve model vegetarian classification

- **WHEN** categorization runs for a recipe with one or more unscaled ingredient lines and the model returns `isVegetarian: true` or `false`
- **THEN** the categorization result preserves that boolean `isVegetarian` value and normalizes `focuses` against it in the same single-shot call
