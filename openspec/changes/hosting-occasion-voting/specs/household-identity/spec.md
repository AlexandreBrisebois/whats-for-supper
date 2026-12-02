# Spec Delta

## ADDED Requirements

### Requirement: Exempt scoped hosting guest routes from the PWA page gate

The PWA page gate (`pwa/src/proxy.ts`) SHALL permit requests to `/hosting/*` without `h_access` or `x-family-member-id` cookies and SHALL NOT write `h_access` when serving that route.

#### Scenario: Guest route bypasses household access gate without setting cookies

- **WHEN** a browser with no household cookies requests `/hosting/<valid-token>`
- **THEN** the guest page renders without redirecting to `/welcome` or `/onboarding` and without setting `h_access`
- **AND** the page does not mount app-shell bootstrap or issue requests to `GET /api/bootstrap` or `GET /api/stream`

### Requirement: Authenticate guest hosting API endpoints solely via scoped occasion tokens

Endpoints under `/api/hosting/guest/*` SHALL authenticate requests only by their per-guest token, SHALL reject unknown, revoked or expired tokens, and SHALL NOT accept or grant household credentials. A valid guest token SHALL NOT authenticate any other household endpoint.

#### Scenario: Household endpoints remain inaccessible to guest tokens

- **WHEN** a client holding only a valid guest token requests `/api/bootstrap`, `/api/stream`, `/api/recipes`, `/api/family`, `/api/schedule` or `/api/hosting` (household endpoints)
- **THEN** household authentication rejects the request with `401`
