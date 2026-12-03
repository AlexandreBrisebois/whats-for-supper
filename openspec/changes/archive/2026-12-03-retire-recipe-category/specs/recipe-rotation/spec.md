# Spec Delta

## MODIFIED Requirements

### Requirement: Honor explicit supper suitability

Supper Discovery SHALL include recipes explicitly suitable for supper, including qualified Lunch recipes, and exclude explicitly unsuitable recipes. Meal-type classification SHALL not override explicit household intent. Ordinary Library, direct detail, manual planning and existing GOTO Home access SHALL remain available.

#### Scenario: Lunch suitable for supper

- **WHEN** a Lunch recipe is explicitly supper-suitable and otherwise eligible
- **THEN** it can appear in Supper Discovery

#### Scenario: Not every lunch

- **WHEN** a Lunch recipe lacks supper qualification
- **THEN** its meal type alone does not establish suitability

#### Scenario: Breakfast for supper

- **WHEN** a household explicitly qualifies a Breakfast recipe for supper
- **THEN** its meal type alone does not exclude it

#### Scenario: Search access

- **WHEN** a recipe is out of rotation or unsuitable for supper
- **THEN** ordinary Search/Browse remain available under existing explicit filters
