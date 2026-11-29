# Spec Delta

## ADDED Requirements

### Requirement: Rank multi-term typed searches by ingredient overlap while preserving strong name matches

When an explicit typed search contains two or more meaningful non-connector terms, Search SHALL weight candidates by the count of distinct queried terms matched against each candidate's stored ingredients so higher-overlap matches outrank lower-overlap matches, while preserving strong recipe-name matches and retaining partial matches below higher-overlap results.

#### Scenario: Higher ingredient overlap outranks lower overlap

- **WHEN** an explicit typed search supplies `spinach, feta, eggs` and eligible recipes contain three, two, and one of those ingredients
- **THEN** the recipe matching all three ingredients ranks ahead of the two-ingredient match, which ranks ahead of the one-ingredient match
- **AND** the one-ingredient partial match remains in the results below higher-overlap matches

#### Scenario: Strong recipe-name match remains competitive

- **WHEN** an explicit typed search supplies `chicken soup` and one recipe is named `Chicken Soup` while another recipe lists `chicken` and `soup` only across its ingredients
- **THEN** `Chicken Soup` ranks first ahead of incidental multi-term ingredient matches

#### Scenario: Works without semantic retrieval

- **WHEN** semantic retrieval is disabled, timed out, or unavailable for a multi-term typed search
- **THEN** lexical retrieval and fallback ranking still admit and order candidates by ingredient overlap without requiring external provider calls

#### Scenario: Single-term and non-typed paths remain unchanged

- **WHEN** a request is a single-term query, concept-only search, filter-only search, Discovery browse, or Find Similar request
- **THEN** ingredient-overlap boosting does not alter candidate selection or order

### Requirement: Normalize accents, connectors, and simple inflections when matching queried ingredients

For explicit typed multi-term queries, ingredient matching SHALL ignore common English and French connector words, fold Unicode accents, and match simple singular and plural inflections between queried terms and stored ingredients without extra external provider calls, while leaving UI presentation, continuation snapshots, and non-personalization invariants unchanged.

#### Scenario: French connectors and accents normalize cleanly

- **WHEN** an explicit typed search supplies `epinards et fromage` and a recipe has ingredient `200g épinards frais` and `fromage feta`
- **THEN** `et` is excluded as a connector, `epinards` matches `épinards`, and the recipe scores as matching both queried ingredients

#### Scenario: Singular and plural inflections match

- **WHEN** an explicit typed search supplies `eggs, tomatoes` and a recipe lists `1 large egg` and `2 diced tomato`
- **THEN** both queried terms count toward the recipe's ingredient overlap

#### Scenario: Non-personalization and continuation stability remain intact

- **WHEN** multi-term ingredient-overlap candidates differ in household ratings or votes, or a continuation page is requested
- **THEN** household ratings and votes do not reorder explicit results and valid continuation requests preserve the frozen initial order
