# Grocery shopping Specification Delta

## MODIFIED Requirements

### Requirement: Recover a rejected individual check locally

A known rejected check SHALL restore authoritative state only for the matching row/intention, retain other rows and show a bounded retryable item error (`Couldn't save · Tap to retry`) that persists without auto-dismissing until retried, resolved remotely, or the week changes. Intent-aware `409` conflicts SHALL reconcile directly from supplied authoritative state without false errors or inverted retries; demand increases SHALL show `Updated · Tap to check` unchecked.

#### Scenario: Failed check

- **WHEN** checking Tomato fails before commit while Lettuce is checked
- **THEN** Tomato returns unchecked and Lettuce stays checked with a persisted inline retryable error (`Couldn't save · Tap to retry`) bounded to Tomato until retried, resolved, or the week changes

#### Scenario: Convergent conflict resolves silently

- **WHEN** a check mutation returns `409` `grocery_conflict` with authoritative state whose `checked` value already equals the shopper's intended value
- **THEN** the client applies the supplied authoritative snapshot directly without an extra schedule read, keeps the row in its intended checked state, and shows no error banner

#### Scenario: Check-only version drift retries once silently

- **WHEN** a check mutation returns `409` `grocery_conflict` with authoritative state whose `checked` value differs from the intended value and whose demand identity, unit, completeness, and exact quantity are unchanged
- **THEN** if no newer local intent for that row is queued, the client performs at most one silent retry against the fresh authoritative row version with a new mutation identity

#### Scenario: Demand change during check shows updated cue

- **WHEN** a check mutation returns `409` `grocery_conflict` because the row's demand or quantity changed before the tap
- **THEN** the client reconciles the row unchecked with the updated quantity and shows `Updated · Tap to check` without `"Couldn't save"`

#### Scenario: Absent row conflict clears cleanly

- **WHEN** a check mutation returns `409` `grocery_conflict` and the row is no longer present in authoritative state
- **THEN** the client reconciles the authoritative list without leaving a ghost error

#### Scenario: Remote resolution clears stale row error

- **WHEN** a row has a persisted inline check error and an authoritative update advances that row's check state or version or removes the row
- **THEN** the stale inline error clears automatically

#### Scenario: Retry

- **WHEN** a safe retry succeeds after reconciliation
- **THEN** the authoritative intended row state remains

#### Scenario: Lost reply

- **WHEN** a check may have committed before its reply was lost
- **THEN** the client rereads that absolute week before replaying and resolves silently if already committed rather than blindly inverting it

### Requirement: Check an extra by stable identity

Activating an editable extra checkbox SHALL optimistically invert only that occurrence and submit its identity, intended checked value, week identity, and concurrency version. Success SHALL retain the state. Intent-aware `409` conflicts SHALL converge silently when already matching, retry at most once on check-only version drift, or remove when absent; genuine check failures SHALL restore authoritative state and show `Couldn't save · Tap to retry`.

#### Scenario: Check one duplicate

- **WHEN** two current extras share the name Coffee and one is checked successfully
- **THEN** only the selected extra becomes checked

#### Scenario: Convergent extra conflict resolves silently

- **WHEN** an extra check mutation returns `409` with `current` already matching the intended checked state
- **THEN** the client adopts `current` silently without triggering a full-week sync or showing an error

#### Scenario: Check-only extra version drift retries once silently

- **WHEN** an extra check mutation returns `409` with `current` matching the occurrence's name and section but an incremented version and opposite checked state
- **THEN** if no newer intent superseded it, the client performs at most one silent retry against `current`

#### Scenario: Absent extra conflict removes cleanly

- **WHEN** an extra check mutation returns `409` with `absent` true
- **THEN** the client removes the extra from the view without showing an error

#### Scenario: Check request rejects

- **WHEN** a current extra is optimistically checked and the request rejects without convergence
- **THEN** that row returns to its authoritative state with `Couldn't save · Tap to retry` while unrelated rows remain usable and rename, section, or delete failures retain `Could not save. Refreshing; try again.`

#### Scenario: Stale version

- **WHEN** an extra was renamed or recategorized by another household member before a check using an older version arrives
- **THEN** the client adopts the newer authoritative extra state and shows the retryable check cue until retried, resolved remotely, or the week changes

## ADDED Requirements

### Requirement: Keep the mobile screen awake during fullscreen grocery shopping

When the grocery checklist is presented in mobile fullscreen mode (`!isEmbedded`), the browser SHALL request a `'screen'` Wake Lock while mounted, re-acquire it when the document returns to `visible`, and release it on unmount. The embedded desktop split-view checklist SHALL NOT request a Wake Lock, and unsupported or refused Wake Lock requests SHALL degrade silently without user-facing errors.

#### Scenario: Mobile fullscreen acquires and re-acquires wake lock

- **WHEN** the fullscreen grocery checklist mounts with `navigator.wakeLock` available and later returns to `visible` after its sentinel was released
- **THEN** it requests a `'screen'` wake lock on mount, re-acquires it on `visibilitychange` when visible, and releases the sentinel on unmount

#### Scenario: Unmount before wake lock resolves

- **WHEN** the fullscreen grocery checklist unmounts before a pending `navigator.wakeLock.request('screen')` promise resolves
- **THEN** the resolved sentinel is released immediately

#### Scenario: Embedded split view skips wake lock

- **WHEN** the grocery checklist renders embedded alongside Planner (`isEmbedded` true)
- **THEN** it does not call `navigator.wakeLock.request`

#### Scenario: Unsupported or denied wake lock degrades silently

- **WHEN** `navigator.wakeLock` is unavailable or `request('screen')` rejects
- **THEN** grocery shopping remains fully functional with no alert or error banner
