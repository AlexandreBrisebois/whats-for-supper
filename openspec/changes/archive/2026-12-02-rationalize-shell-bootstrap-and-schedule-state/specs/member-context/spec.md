# Member context Spec Delta

## MODIFIED Requirements

### Requirement: Select an existing member from onboarding

When a person selects an existing member at onboarding, the application SHALL execute a single awaited primary identity-cookie write before requesting navigation to Home, record that member as the active browser identity, and avoid issuing a second concurrent cookie action against the destination route. Selection SHALL use the existing member without creating a new member record.

#### Scenario: Successful existing-member selection

- **WHEN** a person with household access selects a listed member and the single identity-cookie write succeeds
- **THEN** that member becomes the active browser identity
- **AND** the application requests navigation to Home without creating a new family member or issuing a duplicate cookie action against `/home`

### Requirement: Request member selection and Home from Profile

Choosing a loaded member in the Profile menu SHALL close the menu, await a single primary identity-cookie write, record that member as the active browser identity, mark onboarding complete, and only then request navigation to Home without creating a member or issuing a mid-navigation cookie action against `/home`.

#### Scenario: Choose a different loaded member

- **WHEN** a person with one selected member chooses a different loaded member in the Profile menu and the awaited identity-cookie write succeeds
- **THEN** the menu closes, onboarding is marked complete, the chosen member becomes the active browser identity without creating a member, and Home navigation is requested afterward

#### Scenario: Choose the current member again

- **WHEN** a person chooses the already selected member in the Profile menu and the awaited identity-cookie write succeeds
- **THEN** the awaited selection completes, the menu closes, onboarding is marked complete, the active member remains unchanged without creating another member, and Home navigation is requested afterward

### Requirement: Recover identity when the protected client has no selection

When server rendering supplies a valid initial member ID from `x-family-member-id`, the protected client SHALL initialize it immediately without blocking render or calling GET `/api/family/me`. Without client selection, readable cookie, or server-supplied ID, the app SHALL attempt `/api/family/me` recovery and route to onboarding if none resolves. If a loaded nonempty roster excludes the selected ID, the app SHALL clear it and route to onboarding.

#### Scenario: Server supplies initial member from HttpOnly cookie

- **WHEN** a protected route loads with an `HttpOnly` `x-family-member-id` cookie and no readable client cookie
- **THEN** server rendering supplies that initial member ID to the client without issuing a Node-side family API request
- **AND** the protected client renders immediately without calling GET `/api/family/me`

#### Scenario: Recover a server-readable identity

- **WHEN** protected client validation has neither a selected member, a readable member cookie, nor a server-supplied initial member ID, and the current-member API returns a profile
- **THEN** the application restores that member as the active selection and makes that member available for selected-name display

#### Scenario: Recovery yields no member

- **WHEN** protected client validation has neither a selected member, a readable member cookie, nor a server-supplied initial member ID, current-member recovery yields no profile, and no selection appears before the recovery check finishes
- **THEN** the application requests navigation to onboarding

#### Scenario: Selected member is absent from loaded household roster

- **WHEN** household members finish loading with a nonempty roster that does not include the selected member ID
- **THEN** the application clears the active member selection and requests navigation to onboarding

## REMOVED Requirements

### Requirement: Forward server-rendered household request context

**Reason**: Protected app pages no longer execute server-side backend API fetches from the Node.js rendering process.
**Migration**: Pass the incoming `x-family-member-id` cookie value as initial client identity state from the root server layout and read household data from the browser via `GET /api/bootstrap` and the shared browser API client.
