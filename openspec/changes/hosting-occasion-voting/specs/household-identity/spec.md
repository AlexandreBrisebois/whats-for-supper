# Spec Delta

## ADDED Requirements

### Requirement: Exempt scoped hosting guest routes from the PWA page gate

The PWA page gate (`pwa/src/proxy.ts`) SHALL permit requests to `/hosting/*` without `h_access` or `x-family-member-id` cookies and SHALL NOT write `h_access` when serving that route.

#### Scenario: Guest route bypasses household access gate without setting cookies

- **WHEN** a browser with no household cookies requests `/hosting/<valid-token>`
- **THEN** the guest page renders without redirecting to `/welcome` or `/onboarding` and without setting `h_access`
- **AND** the page does not mount app-shell bootstrap or issue requests to `GET /api/bootstrap` or `GET /api/stream`

### Requirement: Keep household identity and language out of guest routes

On `/hosting/*`, the app SHALL NOT run household member identity recovery (no `GET /api/family/me`, no redirect to onboarding) and SHALL NOT apply or overwrite the household's saved language. The guest page's own language choice SHALL persist separately and apply even on a device signed in to the household.

#### Scenario: Guest link opened on the family tablet

- **WHEN** a guest link is opened on a tablet signed in to the household with French saved, and the guest chose `EN` earlier on that device
- **THEN** the guest page renders in English, does not call `/api/family/me` and does not redirect

### Requirement: Authenticate guest hosting API endpoints solely via scoped occasion tokens

Endpoints under `/api/hosting/guest/*` SHALL authenticate only by a participant's scoped token (external guest or household member) or a borrowed-turn grant issued from it, and SHALL NOT accept or grant household credentials. A read with an expired, inactive or revoked token SHALL return the matching expired state rather than an error; writes with such a token SHALL be refused. A scoped token SHALL NOT authenticate any other endpoint.

#### Scenario: Household endpoints remain inaccessible to guest tokens

- **WHEN** a client holding only a valid guest token requests `/api/bootstrap`, `/api/stream`, `/api/recipes`, `/api/family`, `/api/schedule` or `/api/hosting` (household endpoints)
- **THEN** household authentication rejects the request with `401`

#### Scenario: Expired link reads its state

- **WHEN** a client reads `/api/hosting/guest/<token>` for a cancelled occasion
- **THEN** the response reports the cancelled expired state, and a vote with the same token is refused
