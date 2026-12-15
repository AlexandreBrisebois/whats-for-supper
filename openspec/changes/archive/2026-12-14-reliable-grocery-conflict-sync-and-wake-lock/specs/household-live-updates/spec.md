# Household live updates Specification Delta

## MODIFIED Requirements

### Requirement: Keep browser connection failures bounded to the mounted effect

A connection-construction exception SHALL be logged and end that mounting attempt. While the connection remains `CONNECTING` or `OPEN`, errors SHALL be logged without closing or replacing it. When `onerror` observes `EventSource.CLOSED`, the hook SHALL schedule bounded exponential backoff with jitter (`2s` to `30s`). On `online`, `visibilitychange` (`visible`), or persisted `pageshow`, a closed stream SHALL recreate immediately and trigger quiet refresh without header banners.

#### Scenario: Construction throws

- **WHEN** native connection construction throws on initial mount
- **THEN** the effect logs the failure and does not schedule another attempt from that invocation

#### Scenario: Connection reports an error

- **WHEN** the constructed connection invokes its error callback while `readyState` is not `EventSource.CLOSED`
- **THEN** the hook logs the error without closing and recreating the connection or clearing optimistic state

#### Scenario: Connection enters CLOSED state

- **WHEN** `onerror` observes `source.readyState === EventSource.CLOSED`
- **THEN** the hook schedules reconnection with bounded exponential backoff and jitter (`2s`, `4s`, `8s`, `16s`, `30s` cap) and resets backoff once reopened

#### Scenario: Network online or foreground resume recovers a closed stream

- **WHEN** `window` fires `online`, `document` becomes `visible`, or `pageshow` fires with `persisted` true while the stream is `CLOSED`
- **THEN** the hook recreates the `EventSource` immediately without waiting for the backoff timer and triggers quiet store refresh without passive header banners

#### Scenario: Shell unmounts

- **WHEN** the shell's connection effect is cleaned up
- **THEN** it cancels any pending reconnect timer and closes that connection

### Requirement: Replace received grocery checks only for the loaded week

A parsed `grocery_updated` event SHALL replace the loaded grocery check map only when its week offset matches the displayed week. Complete same-version self-echoes SHALL NOT trigger a redundant full-week read. Background grocery refreshes SHALL reconcile fresh snapshots during active local tapping via pending intent overlays and monotonic list versions, and visible grocery views SHALL run a quiet fallback refresh without `isLoading` spinners or header banners.

#### Scenario: Matching week replaces checks

- **WHEN** a grocery event identifies the loaded week and supplies a valid check dictionary
- **THEN** that dictionary replaces the loaded check map, including removal of prior keys absent from the event

#### Scenario: Another or missing week

- **WHEN** a grocery event identifies another week or omits its week offset
- **THEN** the loaded check map remains unchanged through this handler

#### Scenario: Complete same-version self-echo skips redundant refresh

- **WHEN** `grocery_updated` arrives with `groceryListVersion` and `groceryItems` already at the loaded `groceryListVersion` and `applyGrocerySnapshot` succeeds
- **THEN** the handler does not issue a redundant `refreshGroceries()` request

#### Scenario: Background refresh reconciles during active local tapping

- **WHEN** a shopper taps another row while a background `refreshGroceries()` read is in flight
- **THEN** the returning snapshot is still reconciled using monotonic `groceryListVersion` and `overlayGroceryIntents` rather than discarded on `groceryState` reference inequality

#### Scenario: Quiet fallback refresh while grocery checklist is visible

- **WHEN** the grocery checklist is mounted and `document.visibilityState === 'visible'`
- **THEN** it triggers a quiet `refreshGroceries()` every 12 seconds while disconnected and every 30 seconds in fullscreen mode (`!isEmbedded`) without setting `isLoading` or rendering header sync banners
