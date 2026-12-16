# Spec Delta: supper-servings

## MODIFIED Requirements

### Requirement: Scale each usable ingredient from its saved basis

With positive recipe basis B and target T, each proportional exact scalar or range endpoint Q SHALL scale from its original saved amount as Q * T / B before display rounding and weekly aggregation, while fixed facts, package capacities, names, notes and unrelated step numbers remain unscaled. Cooking and recipe detail SHALL project step quantities only via validated `instructionProjection`, hiding the original-quantities notice only when `instructionProjection` contains at least one scaled span.

#### Scenario: Double then triple a recipe

- **WHEN** a two-serving recipe contains 200 g pasta and is viewed for four, then six
- **THEN** projections show 400 g, then 600 g, while the saved amount remains 200 g

#### Scenario: Package quantity

- **WHEN** a usable structured ingredient represents two cans with a descriptive 400 g package size and the multiplier is three
- **THEN** the count becomes six cans and the descriptive 400 g size remains unchanged

#### Scenario: Original exact fractions and fixed values

- **WHEN** an original 1/3-cup proportional ingredient is repeatedly projected and an explicit fixed quantity is present
- **THEN** calculation always starts from exact original facts and the fixed quantity does not change

#### Scenario: Recipe detail projects validated step quantities in preview and dated contexts

- **WHEN** `RecipeDetailSheet` renders a 2/4/6 preview or a proposed/assigned dated context whose projection includes `instructionProjection` with at least one `kind: "scaled"` span
- **THEN** the Instructions section renders the projected `instructionProjection` step quantities and `marginalia` while preserving section headings, fixed metrics and uncertain or unquantified spans in their original wording, hides the original-quantities instruction limitation notice, and restores original instruction wording when viewing original recipe quantities

#### Scenario: Recipe detail shows honesty notice when instructionProjection has zero scaled spans

- **WHEN** `RecipeDetailSheet` renders a scaled preview or dated context (`factor !== 1` with scaled ingredient lines) where `instructionProjection` exists but has zero `kind: "scaled"` spans
- **THEN** the Instructions section displays the unscaled-steps honesty notice rather than hiding it

## ADDED Requirements

### Requirement: Project quote-anchored step bindings with zero-trust safety guards

The system SHALL validate quote-anchored `HowToDirection` bindings against exact UTF-16 `HowToStep.text` spans, reject unsafe or non-conserving bindings, and project scaled step text, spans, `marginalia`, and `ingredientLineId`/`stepNumbers` correlations deterministically.

#### Scenario: Collapse and scale meal-kit dual-tier clauses

- **WHEN** a step contains a validated `dual_tier` binding such as `"1/4 cup (1/2 cup) pasta water"` or `"half of the vinegar (use all for 4 ppl)"`
- **THEN** projection collapses the parenthetical tier and renders one scaled amount (`"1/2 cup pasta water"` or `"1/2 tbsp vinegar"` at 4p; `"3/4 cup pasta water"` or `"3/4 tbsp vinegar"` at 6p)

#### Scenario: Scale metric-imperial equivalences proportionally

- **WHEN** a step contains a validated `equivalence` binding such as `"125 ml (1/2 tasse) de lait"`
- **THEN** projection scales both units proportionally (`"187,5 ml (3/4 tasse) de lait"` at 6p from a 4p basis)

#### Scenario: Enforce zero-trust hard safety guards

- **WHEN** a candidate scalable binding covers a temperature (`°C`/`°F`), duration (`min`/`sec`/`h`), dimension (`cm`/`po`/`inch`), fixed boiling-pot clause (`(use same for 4 ppl)`), per-item ladle (`pour chaque crêpe`, `chacune`, `at a time`, `per batch`), or anatomy-part split (`bulbes blancs` / `tiges vertes`)
- **THEN** the validator rejects scalable mutation so those numbers remain untouched or `mention`-only

#### Scenario: Enforce rational conservation across fraction and remainder bindings

- **WHEN** multiple `fraction` and `remainder` bindings reference the same `supplyRef`
- **THEN** the validator verifies that the sum of consuming shares is `<= 1` and rejects over-allocated bindings

#### Scenario: Correlate ingredients to step groups and project Gate-3 marginalia

- **WHEN** a recipe projection is built for `RecipeDetailSheet` or Cook's Mode
- **THEN** each `IngredientProjectionLine` exposes `ingredientLineId` and `stepNumbers` so ingredients group under step name headers alphabetically, and steps with `>= 4` noun annotations or pre-parenthetical collisions emit a single `marginalia` subline
