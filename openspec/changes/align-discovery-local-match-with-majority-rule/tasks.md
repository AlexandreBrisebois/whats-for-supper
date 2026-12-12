# Tasks

## 1. Majority-based local match

**Outcome and scenarios:** all scenarios in `specs/recipe-discovery/spec.md` of this change.
**Owners and boundaries:** OpenAPI session schema, `VotingSession`, generated client, Discovery store, controller and mocks. No database change.
**Dependencies and prerequisites:** `FamilyMatchRule` in the working tree; Docker for API tests.
**Acceptance boundary:** API tests against real PostgreSQL; PWA unit tests and mocked Playwright for the page.

- [x] 1.1 Add `consensusThreshold` (integer, minimum 1, required) to `VotingSessionSnapshot` in `specs/openapi/schemas/schedule.yaml`, then `task gen:client`. Verify `task gen:client:check` is clean.
- [x] 1.2 Add session tests for unowned, collecting and a family-size change; observe them fail, then fill the field from `FamilyMatchRule` in `VotingSession`. Verify `task test:api -- --filter VotingSession` passes.
- [x] 1.3 Add failing tests in `useDiscoveryController.test.ts` for 3 of 4 (match), 2 of 4 (none), unknown threshold, 1 of 1, and a live count rising before the like; then implement and remove `hasFamilyInterest`. Verify `task test:unit` passes.
- [x] 1.4 Update the session mocks in `pwa/e2e/mock-api/` and `pwa/src/testing/builders/schedule.ts`, and add Playwright cases in the Discovery spec for Planner versus Capture as primary action. Verify they pass with `task test:e2e`.

## 2. Final Integration and Verification

- [x] 2.1 Run `task agent:map -- --check` and `task verify` with the changed paths; report statuses and the record path.
