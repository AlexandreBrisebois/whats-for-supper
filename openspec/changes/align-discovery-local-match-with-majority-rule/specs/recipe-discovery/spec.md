# Spec Delta

## ADDED Requirements

### Requirement: Report the required like count with the voting session

Every voting session snapshot, in every phase, SHALL include consensusThreshold: the number of likes a recipe needs to be a match under Calculate consensus from all stored members. A change to the stored family members SHALL be reflected in the next published or read snapshot.

#### Scenario: Unowned session

- **WHEN** four members are stored and no week owns voting
- **THEN** the session read reports phase unowned and consensusThreshold three

#### Scenario: Family size changes

- **WHEN** a fifth member is added to a family of four
- **THEN** the refreshed snapshot reports consensusThreshold three
- **AND** adding a sixth reports four

## MODIFIED Requirements

### Requirement: Offer empty-state navigation and feed refresh

Outside a locked handoff turn, an exhausted queue without confirmed convergence SHALL offer Refresh recipe suggestions. Its primary action SHALL open Planner if this turn recorded a local match, otherwise Capture, while keeping Capture reachable. An active non-converged round SHALL offer Nudge family and Pass the phone when opted in. A like is a local match only when the card like count plus that like reaches the session required like count. This local count SHALL NOT establish server consensus.

#### Scenario: No local matches

- **WHEN** the queue empties without such a local match outside a locked turn
- **THEN** the primary action offers capture navigation

#### Scenario: Local interest match

- **WHEN** four members require three likes, a card with two likes is liked, and the queue empties outside a locked turn
- **THEN** the primary action offers planner navigation

#### Scenario: Half of the family is not a match

- **WHEN** four members require three likes, a card with one like is liked, and the queue empties outside a locked turn
- **THEN** no match is counted and the primary action offers capture navigation

#### Scenario: Required like count is unknown

- **WHEN** a card is liked before any usable voting session has supplied the required like count
- **THEN** that like is not counted as a match

#### Scenario: Local matches belong to the previous turn

- **WHEN** Alex recorded such a like, handed off to Maya, returned to Alex, and the queue empties without a like in the current turn
- **THEN** the primary action offers capture navigation and the match copy does not count the earlier turn's likes

#### Scenario: Refresh exhausted feed

- **WHEN** the person activates a refresh control outside a locked turn
- **THEN** the page requests the Supper queue again directly without requesting categories or resetting stored votes

#### Scenario: Queue ends before household convergence

- **WHEN** a member has no cards left while confirmed matches do not cover the active week's slots outside a locked turn
- **THEN** existing warm exhausted-feed copy and Refresh recipe suggestions remain, Capture is reachable, and Nudge family opens the reused sharing dialog without sending anything automatically
- **AND** the page does not show the Menu's In celebration or claim that named family members have not voted

#### Scenario: Early voting queue ends without a week owner

- **WHEN** the queue ends before any week owns voting outside a locked turn
- **THEN** existing exhausted-feed behavior remains without inventing an active week or household convergence

### Requirement: Apply received vote counts to loaded discovery cards

When a received vote update reaches Discovery and identifies a loaded card, Discovery SHALL replace that card vote count, which a later local match SHALL use, while retaining the front card identity. An unknown recipe SHALL NOT be inserted.

#### Scenario: Known recipe

- **WHEN** a loaded recipe receives count zero
- **THEN** its count becomes zero while the front identity stays

#### Scenario: Count rises before the like

- **WHEN** a loaded card reaches one like below the required like count and is then liked
- **THEN** that like counts as a local match

#### Scenario: Unknown recipe

- **WHEN** a vote update identifies an absent recipe
- **THEN** the loaded queue remains unchanged
