# Spec Delta

## ADDED Requirements

### Requirement: Exempt scoped hosting guest routes from the PWA page gate

The PWA page gate (`pwa/src/proxy.ts`) SHALL permit requests to `/hosting/*` without requiring `h_access` or `x-family-member-id` cookies, and SHALL NOT write `h_access` when serving that route.

#### Scenario: Guest route bypasses household access gate without setting cookies

- **WHEN** an unauthenticated guest browser requests `/hosting/<valid-token>` with no `h_access` or member cookies
- **THEN** the page renders the guest hosting experience without redirecting to `/welcome` or `/onboarding` and without setting `h_access`

### Requirement: Authenticate guest hosting API endpoints solely via scoped occasion tokens

Dedicated endpoints under `/api/hosting/guest/*` SHALL authenticate requests solely via their scoped per-guest token, rejecting invalid, revoked, or expired tokens without accepting or granting household credentials.

#### Scenario: Household endpoints remain inaccessible to guest tokens

- **WHEN** a client holding only a valid guest hosting token requests `/api/recipes`, `/api/family`, or `/api/schedule`
- **THEN** household authentication rejects the request with `401`
