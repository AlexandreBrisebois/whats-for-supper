# Spec Delta

## MODIFIED Requirements

### Requirement: Wait for selected member context

Discovery initialization SHALL wait for hydrated member state and a selected member identity before requesting its Supper queue. Member transport and protected access remain owned by household-identity.

#### Scenario: Member context not ready

- **WHEN** member state is unhydrated or has no selected identity
- **THEN** page initialization does not request discovery data

#### Scenario: Member selected

- **WHEN** hydrated state supplies a selected identity
- **THEN** initialization requests the Supper queue directly without requesting categories

### Requirement: Present the Supper queue in server order

The household Discovery page SHALL request category Supper directly, preserve returned queue order on replacement, present its first recipe as the front card and render at most the first four cards.

#### Scenario: Broader categories returned

- **WHEN** the catalog contains recipes with categories other than Supper
- **THEN** the page still requests GET `/api/discovery?category=Supper` directly without requesting `/api/discovery/categories`

#### Scenario: Direct Supper queue request

- **WHEN** Discovery loads or refreshes its queue
- **THEN** the page requests GET `/api/discovery?category=Supper` without requesting `/api/discovery/categories`

#### Scenario: More than four recipes

- **WHEN** six ranked recipes are loaded
- **THEN** only the first four render and the first is the action target

### Requirement: Offer empty-state navigation and feed refresh

Outside a locked handoff turn, an exhausted queue without confirmed convergence SHALL offer Refresh recipe suggestions. Its primary action SHALL open Planner if this turn liked a family-interest card, otherwise Capture, while keeping Capture reachable. An active non-converged round SHALL offer Nudge family and Pass the phone when opted in. This local count SHALL NOT establish server consensus.

#### Scenario: No local matches

- **WHEN** the queue empties without such a local match outside a locked turn
- **THEN** the primary action offers capture navigation

#### Scenario: Local interest match

- **WHEN** the queue empties after such a like outside a locked turn
- **THEN** the primary action offers planner navigation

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

## REMOVED Requirements

### Requirement: List categories with remaining member candidates

**Reason**: Household Discovery intentionally presents a single mixed Supper queue to preserve weekly meal-plan variety and family consensus convergence, making per-member category inventory unused overhead.

**Migration**: Request the Supper queue directly via GET `/api/discovery?category=Supper` and read per-member pending availability from `pendingDiscoveryMemberIds` on GET `/api/discovery/session` or GET `/api/bootstrap`.
