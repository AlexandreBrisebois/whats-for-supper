# Spec Delta

## MODIFIED Requirements

### Requirement: Derive grocery needs from recipe-bearing entries in the selected week

On successful recomputation, grocery needs SHALL include the canonical current ingredients of every dish of recipe-bearing calendar entries within the selected Monday-through-Sunday interval. Each dish SHALL apply supper-servings scaling for its supper's date before aggregation. Repeated assignments SHALL contribute separately; contexts without an effective positive serving count SHALL retain original quantities.

#### Scenario: Recipe is scheduled twice

- **WHEN** the same recipe with two eggs is assigned to two dates in the interval without an effective positive serving count
- **THEN** the recomputed count bucket contains four eggs with that recipe listed once as a contributor

#### Scenario: Recipe-free date

- **WHEN** a calendar entry has no recipe association
- **THEN** it contributes no supplies

#### Scenario: Meal with a side and a dessert

- **WHEN** Saturday holds Lasagna, Caesar Salad and Tiramisu for eight portions
- **THEN** groceries include the ingredients of all three recipes, each scaled from its own recipe yield to eight portions, with each recipe listed as a contributor
