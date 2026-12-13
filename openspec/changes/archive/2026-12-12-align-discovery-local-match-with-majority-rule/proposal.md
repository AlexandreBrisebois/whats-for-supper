# Proposal

## Why

A recipe is a match only when more than half of the family likes it. Discovery's empty state instead counts your like on any card that already had one like, and says "You found N matches with your family!". In a family of four, 2 of 4 is reported as a match. The same local count makes Planner the primary action.

## Outcome and Scope

The match message and the Planner/Capture primary action count a like only when it gives the recipe a majority. The server stays the only owner of the rule.

Out of scope: smart defaults and fill-the-gap (already use the rule), queue ordering, hosting votes, and the message wording (including its "1 matches" plural).

## What Changes

- The voting session snapshot gains `consensusThreshold`, in every phase.
- Discovery counts a local match only when the card's likes plus yours reach it.
- Family-interest (any like) is removed as a concept from Discovery.
- A one-person household now counts its own like as a match (1 of 1).

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `recipe-discovery`: local match definition, empty-state primary action, vote update handling, and the session's required like count.

## Impact

`specs/openapi/schemas/schedule.yaml` (`VotingSessionSnapshot`, also carried by bootstrap and the live stream), the generated client, `api/src/RecipeApi/Services/Schedule/VotingSession.cs`, the Discovery page and store under `pwa/src/`, and the mocks under `pwa/e2e/mock-api/` and `pwa/src/testing/builders/`. No database change.
