# Spec Delta: grocery-shopping

## MODIFIED Requirements

### Requirement: Prefer usable structured supply over ingredient text

Grocery derivation SHALL use each structured current ingredient once, preferring clean `HowToSupply.name` with its saved amount and `HowToSupply.description` or original-text fallback with honest quantity completeness. Retained metadata SHALL NOT supply a competing live list. Incomplete contributions SHALL retain established subtotal, source, and prior-check behavior without claiming complete scaled quantities.

#### Scenario: Structured supply exists

- **WHEN** a structured flour line has coherent trusted structured facts and original ingredient text
- **THEN** the structured flour contributes once without additionally appending its ingredient text

#### Scenario: Clean grocery noun excludes prep and blend clutter

- **WHEN** a v3 `HowToSupply` separates `name: "Épices Ail et origan fringants"` from `description: "sel, paprika, ail, ..."` or `name: "Saucisses italiennes"` from `description: "douces ou fortes, la chair seulement"`
- **THEN** grocery derivation aggregates using the clean grocery `name` without duplicating parenthetical prep/blend text in the shopping item title

#### Scenario: No named structured entry

- **WHEN** an input has absent, empty or blank-name supply and ingredient strings exist
- **THEN** ingestion or conversion retains each string as a structured text line with unknown numeric facts, and grocery derivation reads those lines without parsing quantities

#### Scenario: Metadata disagrees after canonical cutover

- **WHEN** retained metadata supply differs from a current structured correction
- **THEN** groceries use the current structured facts and do not merge in or prefer the retained metadata supply
