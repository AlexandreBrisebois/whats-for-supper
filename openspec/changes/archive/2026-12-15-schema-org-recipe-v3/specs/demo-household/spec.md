# Spec Delta: demo-household

## MODIFIED Requirements

### Requirement: Capture the core demo data set

A successful demo capture SHALL publish a complete versioned prepared household baseline with explicit v3 schema dispositions and membership, including empty collections, for every baseline-owned state category without `canonical_*` keys or retired fields. Operational identities SHALL NOT be replayable.

#### Scenario: Core snapshot

- **WHEN** an operator captures the prepared household
- **THEN** the baseline includes its complete declared v3 membership and relationships, not only members, recipes and search documents

#### Scenario: Activity omitted

- **WHEN** capture runs with live votes and import execution state present
- **THEN** those transient identities are not replayable and the manifest declares their selected reset policy instead of silently omitting unknown state

#### Scenario: Retired recipe fields

- **WHEN** recipe snapshot serialization encounters retired fields isHealthyChoice, dietaryProfile, fopFlags, fopClassification, healthProfile, healthEvent or balanceSummary
- **THEN** those fields are omitted from serialized recipe objects

#### Scenario: Prepared facts and reset dispositions

- **WHEN** a successful capture publishes the baseline
- **THEN** it SHALL include members, active and soft-deleted v3 recipes, prepared search, settings, member overrides and categories
- **AND** it SHALL explicitly declare clearing calendar events, meal plans and their grocery state, grocery extras, votes, import reports and aggregate voting history rather than replaying that captured activity
- **AND** recipe LastCookedDate SHALL be cleared during reset
