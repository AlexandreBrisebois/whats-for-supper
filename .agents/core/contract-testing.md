# Contract and Testing Governance

## 1. Contract authority

- **OpenAPI is Law**: `specs/openapi.yaml` (bundled from domain partials under `specs/openapi/` via `specs/openapi/manifest.yaml`) is the wire source of truth.
- **Sequence**: Approved contract/spec → tests → implementation.
- **API changes**: Update the domain partial under `specs/openapi/` first, bundle and regenerate the Kiota client (`task gen:client` or scoped `task prepare`), then update consumers and stateful mocks in the same slice. Do not hand-edit `specs/openapi.yaml` or generated SDK output, and do not rewrite contracts to match divergent code or failing tests without authorization.

## 2. Test-first expectations & vertical slices

Follow **red → green → refactor** for each behavior increment:

1. **Red**: Write or update the smallest behavior test (or regression test for a bug) before changing production logic, run it, and observe failure for the missing/broken behavior. Compilation or tooling errors do not establish red.
2. **Green**: Implement only enough to pass the test and affected integration checks.
3. **Refactor**: Clean up within scope while keeping checks green.

Start with a **tracer bullet**: the smallest end-to-end vertical slice across affected layers (UI → Kiota client → API → service → persistence/workflow) with real internal seams exercised. Do not batch horizontal layers and defer integration. Assert observable behavior, invariants, and relevant side effects (including duplicate, retry, and failure/recovery cases for state-changing work) rather than internal implementation details. Judge failing tests against approved intent before modifying expectations.
Ban **tautological assertions** (recomputing production logic in expected values) and **side-channel verification** (bypassing public interfaces when the seam itself exposes the outcome).

## 3. Data, mock, and drift discipline

- **Stateful mocks are part of every API change**: Update method-sensitive handlers in `pwa/e2e/mock-api.ts` / `mock-api/routes/*`, `MOCK_IDS` (valid GUIDs), and schema-compliant `builders` in the same slice as the real API, matching status codes, shapes, subsequent reads, and SSE events.
- **High-fidelity backend test doubles**: Integration test factories (e.g., `TestWebApplicationFactory`) must preserve domain side effects (such as persisted workflow rows) rather than returning shallow success stubs.
- **Verification**: Run applicable checks under [execution harness](execution-harness.md). Static route/DTO/mock checks do not establish live endpoint or PostgreSQL behavior.

## 4. Definition of done & evidence

Claim completion only when the selected scope's contract, generated client (`task gen:client:check`), regression/acceptance tests, and applicable `task verify -- <paths>` checks pass. Classify every required check per [execution harness](execution-harness.md) (missing services, interrupted runs, and static-only audits cannot become passed runtime evidence). For cross-seam or contract/DB changes, name the 1–2 safety facts the change relies on and report the highest evidence rung reached (`1: claimed` → `2: file:line` → `3: walked failure` → `4: slice test/repro script` → `5: isolated live stack`).

Use `data-testid` interaction locators paired with semantic accessibility assertions (role, name, state, labeling). For optimistic stores, assert both immediate UI state and reconciled server state. Audits are advisory and never authorize unrelated cleanup.
