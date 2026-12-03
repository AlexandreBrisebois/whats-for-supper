# Spec Delta

## MODIFIED Requirements

### Requirement: Expose member discovery availability on voting session snapshots

Every voting session snapshot SHALL include a `pendingDiscoveryMemberIds` list of household member IDs who have at least one eligible unvoted Supper discovery recipe when the active round phase is `collecting`. It SHALL be empty when the round phase is `unowned` or `converged`.

#### Scenario: Household members differ in remaining discovery cards during collecting round

- **WHEN** the active voting round phase is `collecting`, Maya has unvoted eligible Supper discovery recipes, and Alex has voted on all eligible Supper recipes
- **THEN** the voting session snapshot includes Maya in `pendingDiscoveryMemberIds` and excludes Alex
- **AND** switching active member identity or using Pass-the-Phone derives Discovery indicator state immediately without an extra HTTP read

#### Scenario: Round is not collecting or all members exhausted cards

- **WHEN** the round phase is `unowned` or `converged`, or all household members have voted on every eligible Supper discovery recipe
- **THEN** the voting session snapshot reports `pendingDiscoveryMemberIds` as empty

### Requirement: Hydrate app shell stores once per session entry

The protected app shell SHALL execute one coalesced bootstrap read on initial mount and populate family, feature-flag, demo mode, week-zero schedule, voting session, capture activity, and active Go-To state from that response. Child views and navigation controls SHALL read hydrated state without issuing duplicate startup reads and SHALL retain that state across client-side route transitions.

#### Scenario: Initial load of Home inside the app shell

- **WHEN** an authenticated member loads `/home` directly or after selecting a member
- **THEN** the browser issues at most one GET `/api/bootstrap` request and one `/api/stream` connection
- **AND** it issues zero startup requests to `/api/health`, `/api/family`, `/api/feature-flags`, `/api/captures/activity`, `/api/discovery/session`, `/api/goto/active`, or `/api/schedule`

#### Scenario: Client-side navigation within the app shell

- **WHEN** a member navigates between `/home`, `/recipes`, `/discovery`, `/planner`, and `/profile` within the mounted shell
- **THEN** the shell retains hydrated bootstrap state without re-running the initial bootstrap read

#### Scenario: Active household member switches within the app shell

- **WHEN** the active household member changes inside the mounted app shell via Profile selection or Pass-the-Phone handoff
- **THEN** the shell refreshes member-scoped feature flags, derives Discovery badge availability from `pendingDiscoveryMemberIds`, and rebinds `/api/stream` to the updated member cookie without re-fetching household roster or schedule snapshots
