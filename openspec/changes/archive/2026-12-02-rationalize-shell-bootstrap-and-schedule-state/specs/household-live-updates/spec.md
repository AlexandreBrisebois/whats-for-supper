# Household live updates Spec Delta

## ADDED Requirements

### Requirement: Stamp schedule reads and events with monotonic schedule revision

Schedule snapshot responses and schedule SSE events (`connected`, `week_updated`, and `slot_updated`) SHALL include a non-negative 64-bit integer `revision`. Every committed schedule assignment, removal, move, status transition, serving edit, or grocery mutation SHALL increment the persisted household schedule revision atomically. Pure schedule reads SHALL read the current revision within their repeatable-read snapshot without creating weekly plan rows.

#### Scenario: Schedule mutation advances revision

- **WHEN** a schedule assignment, removal, move, validation, or grocery mutation commits
- **THEN** subsequent schedule reads and emitted `connected`, `week_updated`, or `slot_updated` payloads carry a strictly greater `revision` than prior commits

#### Scenario: Pure read does not mutate revision or rows

- **WHEN** GET `/api/schedule` reads an unmaterialized future week
- **THEN** it returns the current `revision` without incrementing it or inserting a weekly plan row

### Requirement: Reject stale schedule snapshots and slot events by revision

Browser schedule state SHALL record the highest accepted server `revision` for loaded schedule data and SHALL reject any HTTP schedule read or SSE `connected`, `week_updated`, or `slot_updated` payload carrying a strictly lower `revision`, without relying on browser wall-clock elapsed timers. A `demo_reset` generation change SHALL reset the accepted revision baseline before re-hydrating.

#### Scenario: Out-of-order snapshot is rejected

- **WHEN** the browser has accepted schedule revision 12 and subsequently receives a stale HTTP read or SSE snapshot with revision 11
- **THEN** the stale payload is ignored and accepted schedule state remains at revision 12

#### Scenario: Same or newer revision reconciles deterministically

- **WHEN** an incoming `slot_updated` or schedule snapshot carries `revision` greater than or equal to the accepted revision and no conflicting local mutation is in flight
- **THEN** the browser updates its schedule state and advances the accepted revision

### Requirement: Reconcile shell state only on persisted restoration or foreground resume

Browser `pageshow` listeners in the app shell SHALL reconcile shell stores only when the event `persisted` flag is true. Initial page mount SHALL NOT trigger `pageshow` synchronization, initial stream open SHALL NOT re-fetch already hydrated bootstrap data, and changing the active household member SHALL rebind GET `/api/stream` without duplicating initial schedule hydration.

#### Scenario: Initial page load ignores pageshow

- **WHEN** the browser fires `pageshow` with `persisted` false during initial load of `/home`
- **THEN** no additional schedule, capture activity, or voting session requests are issued

#### Scenario: Back-forward cache restoration reconciles

- **WHEN** the browser restores a page from cache with `pageshow` `persisted` true or returns to foreground visibility
- **THEN** the app shell refreshes active shell state to recover missed updates

#### Scenario: Active member change rebinds the event stream

- **WHEN** the selected household member changes inside the mounted app shell
- **THEN** `/api/stream` reconnects using the updated member cookie without forcing a duplicate initial schedule hydration read

### Requirement: Isolate capture lifecycle broadcasts from voting session recalculation

Emitting `recipe_ready`, `recipe_searchable`, `recipe_enriched`, `recipe_enrichment_failed`, `capture_step_updated`, or `recipe_failed` SHALL NOT recalculate the voting session, acquire voting-round table locks, or broadcast `voting_session_updated` or `smart_defaults_updated`. When the active voting round phase is `collecting`, receiving `recipe_ready` SHALL mark loaded household members as having pending discovery locally without a voting-session HTTP read.

#### Scenario: Parallel capture completions do not emit voting session updates

- **WHEN** multiple background captures emit `recipe_ready`, `recipe_searchable`, `recipe_enriched`, `capture_step_updated`, or `recipe_failed`
- **THEN** no voting-session recalculation or voting-round table lock occurs and no `voting_session_updated` or `smart_defaults_updated` frame is broadcast

#### Scenario: Ready recipe during collecting round updates discovery cue locally

- **WHEN** the active voting session is in `collecting` phase and the browser receives `recipe_ready`
- **THEN** the browser adds loaded household member IDs to `pendingDiscoveryMemberIds` locally without issuing a voting-session HTTP read

### Requirement: Avoid redundant voting session reads while live stream is connected

When GET `/api/stream` is connected and voting session state is already hydrated, entering Discovery or recording a successful vote SHALL rely on `voting_session_updated` stream events rather than issuing an additional GET `/api/discovery/session` read. Discovery category listing via GET `/api/discovery/categories` SHALL remain active, and GET `/api/discovery/session` SHALL remain the fallback when disconnected or when a vote fails.

#### Scenario: Connected member swipes cards in Discovery

- **WHEN** GET `/api/stream` is connected with hydrated voting session state, a member opens `/discovery`, and submits votes
- **THEN** Discovery continues requesting GET `/api/discovery/categories` and Discovery cards cleanly without firing redundant GET `/api/discovery/session` reads on mount or after each successful vote

#### Scenario: Disconnected stream or failed vote falls back to session read

- **WHEN** GET `/api/stream` is disconnected on `/discovery` entry or a vote submission fails
- **THEN** Discovery falls back to GET `/api/discovery/session` to recover authoritative round state

### Requirement: Coalesce burst capture-activity refreshes without loading flicker

When capture lifecycle SSE events arrive in bursts, the browser SHALL coalesce GET `/api/captures/activity` reads within a bounded trailing window so rapid events trigger at most one in-flight read and one trailing read. Background refreshes after initial hydration SHALL retain displayed activity items without re-entering initial loading state and SHALL skip store updates when activity items are unchanged.

#### Scenario: Rapid capture events coalesce into bounded activity reads

- **WHEN** ten `capture_step_updated` or `recipe_ready` events arrive within 100 milliseconds after initial hydration
- **THEN** the browser issues at most one in-flight read and one trailing GET `/api/captures/activity` read for that burst

#### Scenario: Unchanged background activity refresh avoids store churn

- **WHEN** a trailing capture-activity refresh resolves with items identical to the currently stored items
- **THEN** the loading flag remains false throughout the refresh and subscribers receive no redundant state mutation

## MODIFIED Requirements

### Requirement: Bound delivery to current process registrations

Publication SHALL attempt named frames concurrently across responses registered in the current process, serializing writes per registration through that registration's own broadcast lock so a slow connection does not stall other healthy connections. A caught response write or flush failure SHALL remove that registration. This SHALL NOT establish serialization with controller snapshot/heartbeat writes, durable delivery, subscriber acknowledgement or cross-process propagation.

#### Scenario: Healthy registered responses

- **WHEN** a broadcast writes successfully to two registered in-process responses
- **THEN** both response bodies contain the named frame without establishing browser receipt or application

#### Scenario: Registered response fails during output

- **WHEN** a registered response throws inside broadcast write or flush handling
- **THEN** that registration is removed during the broadcast and other reachable healthy responses remain eligible

#### Scenario: Slow connection does not block healthy peers

- **WHEN** one registered response blocks during write or flush while another healthy response is registered
- **THEN** the healthy response receives the broadcast frame without waiting for the slow connection to complete

### Requirement: Reconcile only the displayed snapshot week

The unified schedule store SHALL retain both the pinned current deployment week (offset zero) and any distinct displayed Planner week. An incoming snapshot SHALL replace or merge into every loaded week whose absolute Monday matches the snapshot's absolute Monday, updating Today automatically when the pinned current week updates even while Planner displays another week. A snapshot whose absolute Monday matches neither loaded week SHALL leave loaded week state unchanged.

#### Scenario: Displayed week matches

- **WHEN** a snapshot's absolute Monday matches the loaded week with no drag or unconfirmed local move
- **THEN** its day entries are reconciled into that week and its synchronization revision advances

#### Scenario: Another week is displayed

- **WHEN** week one is displayed and a connected snapshot identifies week zero
- **THEN** week-one state remains unchanged while the pinned current week updates from the week-zero snapshot

### Requirement: Defer day replacement during local moves

A matching snapshot SHALL defer day replacement while a drag is active or local schedule mutations remain unsettled in flight, retaining the latest deferred snapshot while applying incoming week status and advancing metadata. Reconnection alone SHALL NOT release this deferral; deferral resolves when all local in-flight mutations settle via HTTP completion, reconciling deferred snapshots by monotonic `revision`.

#### Scenario: Local move is unconfirmed

- **WHEN** a matching snapshot arrives while one or more local schedule mutations remain in flight
- **THEN** current optimistic days remain, the snapshot is retained for later reconciliation, and week status updates

#### Scenario: Drag remains active

- **WHEN** a matching snapshot arrives during a drag
- **THEN** current days remain and that latest snapshot replaces any previously deferred snapshot

#### Scenario: Deferred snapshot becomes eligible

- **WHEN** all local in-flight mutations complete with no active drag and a deferred snapshot exists
- **THEN** that snapshot is cleared from the deferred slot and reconciled through revision-ordered snapshot rules

### Requirement: Select Today independently from the received snapshot

Today SHALL be derived from the unified schedule store's pinned current-week entry matching the authoritative deployment-local current date rather than an isolated store synchronization loop. A received snapshot for the current deployment week SHALL keep Today current even when Planner displays another week; an absent current-date entry SHALL leave Today unchanged through this handler.

#### Scenario: Today is present

- **WHEN** a connected snapshot contains the deployment-local current date
- **THEN** the pinned current week updates and Today reflects that entry even if another week is displayed

#### Scenario: Today is absent

- **WHEN** no snapshot day matches the deployment-local current date
- **THEN** Today remains unchanged rather than clearing it

### Requirement: Dispatch received slot updates by date

On successful parsing of a `slot_updated` event whose `revision` is not stale relative to the accepted schedule revision, the browser SHALL apply the dated update to matching dates in any loaded week (including the pinned current week and the displayed week) unless superseded by an active request-scoped local mutation overlay, and SHALL invalidate Search promotion data. Updating the deployment-local current date in the pinned current week SHALL update Today automatically.

#### Scenario: Slot date is today

- **WHEN** a non-stale `slot_updated` event identifies the deployment-local current date
- **THEN** the pinned current week updates that date, Today reflects the updated plan, and Search promotion data is invalidated

#### Scenario: Slot date is another day

- **WHEN** a non-stale `slot_updated` event identifies another date
- **THEN** Today remains unchanged while matching loaded week dates update and Search promotion data is invalidated

### Requirement: Dispatch week updates through existing snapshot guards

A parsed `week_updated` event SHALL pass its schedule to revision-ordered unified schedule reconciliation and invalidate Search promotion data. Matching pinned current-week and displayed-week slots SHALL apply accepted snapshot merge, deferral, and pending-mutation overlay guards independently.

#### Scenario: Ordinary matching week update

- **WHEN** a received week event matches a loaded week and carries a non-stale revision
- **THEN** its snapshot uses the accepted merge, deferral, or pending-mutation overlay rules and Search is invalidated

#### Scenario: Another week includes today

- **WHEN** a week event identifies the pinned current week while Planner displays another week
- **THEN** the displayed week ignores it while the pinned current week updates Today and Search is invalidated

#### Scenario: Week omits today

- **WHEN** a parsed week event contains no deployment-current-date entry and snapshot reconciliation returns
- **THEN** Search is invalidated and Today remains untouched through this handler

## REMOVED Requirements

### Requirement: Preserve Today's recent optimistic recipe guard

**Reason**: Two-second wall-clock echo suppression on a separate Today store caused clock-dependent test flakiness and split-brain state against the week schedule.
**Migration**: Track in-flight Today mutations as request-scoped pending overlays on the unified schedule store and order server updates by monotonic persisted `revision`.

### Requirement: Consume move echoes as confirmation before offset filtering

**Reason**: Connection-scoped `echoSeq` tracking duplicated local HTTP settlement and required extra request headers and deferred-sequence machinery.
**Migration**: Settle local move overlays directly on local HTTP response completion and reconcile deferred snapshots by monotonic persisted `revision`.
