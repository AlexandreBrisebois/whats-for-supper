# Tonight meal decisions Spec Delta

## MODIFIED Requirements

### Requirement: Seed Home only for the matching deployment date

Home SHALL derive Tonight from the unified schedule store's current-week entry whose date matches authoritative deployment-local today (hydrated via shell bootstrap or schedule reads). A schedule entry whose date differs from deployment-local today SHALL NOT populate Tonight.

#### Scenario: Matching date

- **WHEN** the unified current-week schedule contains an entry matching deployment-local today
- **THEN** Home derives Tonight's recipe, status, preparation, and non-cooking context from that entry

#### Scenario: Different date

- **WHEN** a schedule entry's date differs from deployment-local today
- **THEN** Tonight does not display that other date's plan

### Requirement: Reconcile Tonight on Home entry

When shell bootstrap has hydrated the current week containing deployment-local today, Home SHALL render Tonight without issuing `GET /api/schedule?weekOffset=0` on mount. Home SHALL show Aligning your day only while initial shell schedule state is unresolved. If loaded current-week dates exclude today, the store SHALL request the adjacent relative week; failed reads SHALL end loading and retain prior Tonight content without dedicated Retry feedback.

#### Scenario: Current week already hydrated by bootstrap

- **WHEN** a person enters `/home` after app-shell bootstrap has populated the current deployment week
- **THEN** Home renders Tonight immediately without issuing GET `/api/schedule?weekOffset=0`

#### Scenario: Local date outside returned week

- **WHEN** deployment-local today precedes the first loaded current-week date
- **THEN** Tonight synchronization requests the preceding relative week before selecting its date

#### Scenario: Read failure

- **WHEN** initial shell or Tonight synchronization rejects
- **THEN** loading ends with prior content retained and the error logged

### Requirement: Handle unavailable active GOTO without blocking Tonight choices

Home SHALL use active Go-To state from shell bootstrap when Tonight offers supper choices, and SHALL call `GET /api/goto/active` only when entering an unplanned or Mystery choice state without a loaded check, never on mount when Tonight holds a planned, cooked, or non-Mystery skipped meal. Errors (including 404) SHALL leave no active Go-To while keeping Search and Take Out available; a ready choice SHALL offer Make this tonight via Tonight assignment.

#### Scenario: Tonight already has a planned recipe

- **WHEN** Home renders with a planned or cooked Tonight meal
- **THEN** no GET `/api/goto/active` request is issued

#### Scenario: No ready result

- **WHEN** active Go-To is null or returns 404 while unplanned Tonight offers supper choices
- **THEN** Home still offers Search and Take Out without a GOTO confirmation action or management link

#### Scenario: Confirm ready choice

- **WHEN** a person activates Make this tonight for the ready active recipe
- **THEN** Tonight assignment receives that configured recipe identity

## REMOVED Requirements

### Requirement: Retain recent Tonight assignment during ordinary synchronization

**Reason**: A 20-second wall-clock suppression window (`optimisticWriteAt < 20_000`) created timing-dependent test failures under frozen clocks and delayed server reconciliation.
**Migration**: Track unconfirmed Tonight assignments using request-scoped pending mutation overlays on the unified schedule store until HTTP completion and monotonic `revision` reconciliation.
