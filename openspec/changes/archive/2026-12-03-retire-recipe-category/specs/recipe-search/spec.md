# Spec Delta

## MODIFIED Requirements

### Requirement: Rank Similar using source recipe facts with lexical recovery

Similar SHALL use a compatible ready source embedding for candidate retrieval when enabled and available, falling back to a bounded lexical query from source facts if unavailable or failed. Candidate filters and source exclusion SHALL apply before retrieval limits. Ranking SHALL combine source/candidate ingredient, cuisine, meal-type, known vegetarian and time similarity with the semantic term; family rating and vote boosts SHALL not apply.

#### Scenario: Source embedding unavailable

- **WHEN** the source has no compatible ready embedding
- **THEN** source facts produce a bounded lexical candidate query with the same hard filters and source exclusion

#### Scenario: Strongly aligned recipe

- **WHEN** a candidate aligns on structured source facts while another only has a closer vector
- **THEN** the structured score participates in the final order rather than vector distance alone

#### Scenario: Family favorite unrelated

- **WHEN** a similar candidate has high family rating or votes
- **THEN** those facts do not add family-fit boosts in Similar
