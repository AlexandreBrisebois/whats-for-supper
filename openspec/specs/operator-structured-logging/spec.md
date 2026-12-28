# operator-structured-logging Specification

## Purpose

Provide operators with correlated, redacted, bounded, high-signal structured JSON logs on container standard streams across all deployed tiers without custom logging frameworks or external telemetry export.

## Requirements

### Requirement: Emit single-line structured JSON to container standard streams

Application, proxy, and database services SHALL emit structured single-line JSON log records to standard output or standard error and SHALL NOT write application-managed log files inside container filesystems or export logs to external telemetry endpoints.

#### Scenario: API and server error diagnostics write single-line JSON

- **WHEN** the API emits an operational log record or the PWA server handles an uncaught request error
- **THEN** a single-line valid JSON record with timestamp, severity level, category or route context, and message is written to standard output or standard error
- **AND** no container-local log file is created under `logs/` and no outbound telemetry export is attempted

#### Scenario: Production browser interaction stays quiet on normal flows

- **WHEN** a household member authenticates, validates identity, or browses discovery and recipes without errors
- **THEN** the browser console emits no debug or informational identity/recipe dumps

### Requirement: Correlate HTTP requests and background workflow execution

HTTP request logs and unhandled error responses SHALL carry a W3C trace identifier (`TraceId` and `X-Trace-Id` response header) while preserving existing JSON error response shapes. Background workflow task logs SHALL include structured correlation fields for workflow instance, task, processor, and target recipe when present.

#### Scenario: Inbound W3C traceparent correlates request log and error header

- **WHEN** an HTTP request arrives with a valid `traceparent` header and fails with an unhandled exception
- **THEN** the response includes the existing `{ status, message }` JSON body and an `X-Trace-Id` header matching the inbound trace ID
- **AND** the structured JSON error log record carries the same `TraceId`

#### Scenario: Background workflow task logs include execution scope

- **WHEN** a background workflow task executes, retries, or fails for a recipe payload
- **THEN** every JSON log record emitted within that task execution includes `WorkflowInstanceId`, `TaskId`, `ProcessorName`, and `RecipeId` inside its structured scope fields

### Requirement: Redact sensitive path tokens and gate AI prompt and body payloads

Request and error logs SHALL replace guest and hosting invitation path tokens with `[redacted]` and strip control characters. Default `Information`-level logs SHALL exclude user recipe descriptions, raw prompt inputs, and model completions, and persisted or logged AI failure bodies SHALL be truncated to at most 2,048 characters while retaining provider status, error code, and message.

#### Scenario: Guest invitation token is redacted from request and exception logs

- **WHEN** a request targets `/hosting/<token>` or `/api/hosting/guest/<token>/...` and succeeds or throws an exception
- **THEN** all emitted JSON log records record `[redacted]` in place of `<token>` and strip CR/LF characters from logged request metadata

#### Scenario: Default level hides user recipe descriptions and raw AI payloads

- **WHEN** recipe synthesis or AI chat/embedding calls run at the default `Information` minimum level
- **THEN** emitted logs include model metadata, latency, or completion status without user description text, prompt messages, or raw completion samples
- **AND** raising the AI category level to `Debug` or `Trace` reveals detailed diagnostic payloads

#### Scenario: Oversized provider failure body is bounded before logging and persistence

- **WHEN** an upstream AI provider returns an error response body larger than 2,048 characters
- **THEN** the mapped error detail retains status code, provider error code, and parsed error message while truncating `ResponseBody` to at most 2,048 characters with a truncation marker

### Requirement: Filter routine infrastructure noise across proxy, health, and database tiers

Routine `200 OK` health-check polls, static asset requests, and fast database queries SHALL NOT emit per-event `Information` access or statement logs. Proxy access logs SHALL record only `4xx`/`5xx` responses or requests taking at least `1s`, and database statement logs SHALL record only errors, lock waits, or statements taking at least `250ms`.

#### Scenario: Healthy liveness poll produces no access-log spam

- **WHEN** container health checks poll `/api/health` and receive `200 OK` under `1s`
- **THEN** neither the reverse proxy nor the API HTTP request logger emits an `Information`-level access log line

#### Scenario: Slow database query or lock wait emits structured JSON

- **WHEN** a database statement exceeds `250ms` or blocks on a lock wait
- **THEN** the database writes a structured `jsonlog` record containing duration and statement or lock context to standard error

### Requirement: Bound container log disk retention

Deployed container definitions SHALL enforce per-service local log rotation capped at 10 MB per file and at most 3 retained files per service so steady-state operation cannot exhaust host storage.

#### Scenario: Compose stacks declare bounded local log rotation

- **WHEN** any development, production, or Synology Compose configuration is rendered
- **THEN** every long-running service (`traefik`, `pwa`, `api`, `postgres`, and `cloudflared` where present) configures Docker's `local` logging driver with `max-size: "10m"` and `max-file: "3"`
