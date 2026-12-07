# Spec Delta

## MODIFIED Requirements

### Requirement: Show trusted grocery amounts without inventing units

A grocery row SHALL show its trusted nonnegative scalar or range amount (including zero) even when its unit is null or blank, keeping the parenthesized hint with a supplied suffix or none when unitless. Imperial culinary units (`cup`/`tasse`, `tsp`/`c. à thé`, `tbsp`/`c. à soupe`, `oz`, `fl oz`, `lb`, `pt`, `qt`, `gal`) SHALL render as reduced whole or mixed fractions. Metric units and unitless amounts SHALL round to up to two decimals without trailing zeros; unreadable amounts SHALL NOT invent numbers, and incomplete subtotals SHALL show localized wording once. Rendering SHALL NOT infer units or alter math, grouping, checks, contributors or persistence.

#### Scenario: Known scalar without a unit

- **WHEN** a row has trusted scalar amount two with a null, empty or whitespace-only display unit
- **THEN** its complete hint is `(2)`, with no fabricated unit or trailing unit space

#### Scenario: Known zero without a unit

- **WHEN** a row has trusted scalar amount zero and no display unit
- **THEN** its complete hint is `(0)` rather than an omitted or unknown amount

#### Scenario: Fraction and range without a unit

- **WHEN** complete rows have trusted amount one half or range two through three with no display unit
- **THEN** their hints are `(0.5)` and `(2–3)` under the unitless decimal convention, without changing the exact supplied amounts

#### Scenario: Amount shown

- **WHEN** a complete row has amount 1.23456 and display unit kg (or `500/3` and display unit `g`)
- **THEN** its hint is `(1.23 kg)` (or `(166.67 g)`) with up to two decimal places and no trailing zeros

#### Scenario: Imperial culinary amount shown as fraction

- **WHEN** a complete row has trusted amount `1/2` or `4/3` and display unit `cup` (or `tbsp`, `tsp`, `tasse`, `c. à soupe`)
- **THEN** its hint is `(1/2 cup)` or `(1 1/3 cup)` as a reduced whole or mixed fraction

#### Scenario: Missing amount or unit

- **WHEN** a row lacks a known amount or has no usable display unit
- **THEN** a genuinely missing amount has no numeric hint, while a trusted amount with only its unit missing remains visible without a unit suffix
- **AND** neither case gains a guessed count/unit, replacement warning or reserved warning space

#### Scenario: One honest incomplete subtotal in either locale

- **WHEN** an incomplete row has known subtotal two and no unit, in English or French
- **THEN** the amount position shows `2 known` or `2 connus` once using the existing localized subtotal wording, without claiming the full requirement or adding a duplicate hint/warning

#### Scenario: Display preserves the shopping row and its sources

- **WHEN** a checked row with a trusted unitless amount is rendered, reread or has its recipe sources expanded
- **THEN** its amount, group, row identity, check/baseline and contributor identities remain unchanged, source disclosure remains usable, and no mutation or recomputation is sent merely to display or inspect it
