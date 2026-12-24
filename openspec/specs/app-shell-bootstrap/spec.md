# App shell bootstrap Specification

## Purpose

Provide one atomic household bootstrap read and deterministic shell hydration lifecycle so protected browser views render without redundant startup requests or route-prefetch storms.

## Requirements

### Requirement: Serve atomic household shell bootstrap state

GET `/api/bootstrap` SHALL require household access and return family members, resolved current member identity, member-scoped feature flags, API demo mode status, current week-zero schedule with calendar context, voting session snapshot, active capture activity, and conditional active Go-To state in one payload. Active Go-To SHALL be returned only when today has no planned, cooked, or non-Mystery skipped meal. Recovery unavailability SHALL return 503.

#### Scenario: Authenticated household with an empty Tonight slot

- **WHEN** an authorized household member with an empty Tonight slot requests GET `/api/bootstrap`
- **THEN** the API returns 200 with all shell fields populated, current week-zero schedule, voting session, capture activity, and a ready active Go-To item if configured

#### Scenario: Authenticated household with a planned Tonight meal

- **WHEN** an authorized household member whose Tonight slot holds a planned or cooked meal requests GET `/api/bootstrap`
- **THEN** the API returns 200 with all shell fields populated and omits or returns null for active Go-To without selecting a Go-To recipe

#### Scenario: Household access missing or recovery busy

- **WHEN** GET `/api/bootstrap` is called without valid household access or while recovery holds an exclusive lease
- **THEN** missing access returns 401 and active recovery returns 503 with Retry-After

#### Scenario: Unbound member context

- **WHEN** GET `/api/bootstrap` is called with valid household access and no parseable member identity
- **THEN** the API returns 200 with a null current member identity, empty member overrides, and null active Go-To so the browser can redirect to member selection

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

### Requirement: Suppress automatic route prefetching on persistent shell navigation

Persistent shell navigation links and the Home quick-capture link SHALL disable automatic background route prefetching while remaining operable for direct client-side navigation when activated.

#### Scenario: Home renders persistent navigation links

- **WHEN** `/home` renders the bottom navigation bar and quick-capture card
- **THEN** the browser issues no automatic background RSC prefetch requests for `/capture`, `/recipes`, `/discovery`, `/planner`, or `/profile`
- **AND** activating any of those links navigates normally to the target route

### Requirement: Bypass service-worker cache lookup for ordinary GET requests

The registered service worker at `/sw.js` SHALL retain share-target POST interception and stale cache cleanup on activation while leaving ordinary GET navigation, payload, script, font, and image requests outside browser cache-storage response interception so normal requests proceed directly through the network stack.

#### Scenario: Ordinary GET navigation or asset request

- **WHEN** a GET request for an HTML route, RSC payload, script, font, or recipe image is made with an active service worker
- **THEN** the service worker does not intercept the request with a cache-storage lookup

#### Scenario: Share target POST remains handled by worker

- **WHEN** a same-origin POST request targets `/share-target`
- **THEN** the service worker handles it through share transport staging and redirection as specified by app installation requirements

### Requirement: Expose runtime AI capability status in bootstrap and live stream

GET `/api/bootstrap` SHALL return `aiStatus` (`unconfigured | paused | active`) and `aiPausedReason` (`limit_reached | service_unavailable | null`) independently of `demoMode`. The app shell SHALL hydrate `AiCapabilityProvider` from bootstrap and update it live on `ai_status_changed` SSE events without treating `unconfigured` or `paused` as Demo Mode.

#### Scenario: Household starts with blank GEMINI_API_KEY

- **WHEN** `GEMINI_API_KEY` is blank or unset at startup
- **THEN** `GET /api/bootstrap` returns `aiStatus: "unconfigured"` and `demoMode: false`
- **AND** family setup and ordinary cookbook mutations remain enabled

#### Scenario: Runtime transitions to paused on Google limit exhaustion

- **WHEN** an AI call fails with a hard quota, billing, or invalid-key rejection
- **THEN** the server broadcasts `ai_status_changed` with `aiStatus: "paused"` and `aiPausedReason: "limit_reached"`
- **AND** connected clients update `useAiCapability()` without showing any global banner
