# Spec Delta

## ADDED Requirements

### Requirement: Format projected cooking step quantities according to unit

Validated cooking step quantity replacements in `instructionProjection` SHALL format scaled quantities by the bound ingredient's unit. Metric mass and volume units SHALL render as decimals with up to two decimal places and no trailing zeros. Imperial culinary, count, and unitless bound quantities SHALL render as reduced whole or mixed fractions. Fixed, per-item, and unproved spans SHALL retain their original step wording.

#### Scenario: Scaled metric step binding renders as decimal

- **WHEN** a two-serving recipe has a step binding for `125 ml` milk (or `250 g` flour from a three-serving recipe scaled to two servings) and is projected for three or two servings
- **THEN** the projected step text renders `187.5 ml` (or `166.67 g`) using up to two decimal places without trailing zeros

#### Scenario: Scaled imperial step binding renders as mixed fraction

- **WHEN** a two-serving recipe has a step binding for `1 cup` broth and is projected for three servings
- **THEN** the projected step text renders `1 1/2 cup`

#### Scenario: Fixed and uncertain step bindings remain untouched

- **WHEN** a step contains a `fixed` binding or an unproved/uncertain span
- **THEN** its original step wording is preserved verbatim regardless of unit
