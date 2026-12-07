# Spec Delta

## ADDED Requirements

### Requirement: Expose read-only Discovery and cooldown counts in management status

An authenticated `GET /api/management/discovery-status` request SHALL return the persisted counts of ready, undeleted recipes currently eligible for Discovery (`inDiscoveryCount`) and currently suppressed by cooked cooldown (`inCooldownCount`), without recomputing cooked cooldown or modifying recipe state.

#### Scenario: Return persisted Discovery and cooldown counts

- **WHEN** an authenticated caller requests `GET /api/management/discovery-status`
- **THEN** the API returns HTTP 200 with `inDiscoveryCount` equal to the count of ready, undeleted recipes with `isDiscoverable` true and `inCooldownCount` equal to the count of ready, undeleted recipes with `cookedSuppressed` true

#### Scenario: Read does not recompute cooked cooldown

- **WHEN** `GET /api/management/discovery-status` is called after recipes are cooked or cooldown time passes without a Dreaming run
- **THEN** the endpoint returns the persisted database counts without mutating `cookedSuppressed` or `isDiscoverable`

### Requirement: Display Discovery and cooldown status card in Settings

`/profile/settings` SHALL display a **Discovery** section strictly below **Search index** (and above **Failed captures**) showing the **In discovery** and **In cooldown** counts as read-only status tiles without duplicating counts in the heading, including when `inCooldownCount` is `0`.

#### Scenario: Render Discovery and cooldown counts below Search index

- **WHEN** a household member opens `/profile/settings` and `GET /api/management/discovery-status` succeeds
- **THEN** the **Discovery** card appears strictly below **Search index** with read-only **In discovery** and **In cooldown** tiles showing the returned counts

#### Scenario: Render zero cooldown state without hiding the tile

- **WHEN** `inCooldownCount` is `0`
- **THEN** the **In cooldown** tile remains visible displaying `0`

#### Scenario: Surface loading and recoverable error states

- **WHEN** `GET /api/management/discovery-status` is pending or fails
- **THEN** the card displays a status loading message while pending or an inline alert with a retry control on failure

### Requirement: Navigate from Settings Discovery card to Discovery-filtered Recipes

The Settings **Discovery** card SHALL provide a solid Garden **View discovery recipes** action (`>= 48 x 48 CSS px`) that navigates directly to `/recipes?discoverableOnly=true`.

#### Scenario: Open Recipes filtered to Discovery

- **WHEN** the household member activates **View discovery recipes** in `/profile/settings`
- **THEN** the app navigates to `/recipes?discoverableOnly=true` with the Discovery filter active

### Requirement: Explain Discovery eligibility and cooldown in a How it works flyout

The Settings **Discovery** card SHALL include a collapsed-by-default **How it works** disclosure (`aria-expanded`, toggling to **Hide details** when open) that explains Supper and **Ask the Family** eligibility, automatic cooldown for current-week planned and recently cooked recipes, and a closing Garden-ink line confirming that cooldown recipes stay searchable in **Recipes** anytime.

#### Scenario: Toggle the How it works flyout

- **WHEN** the household member activates **How it works** in the Settings **Discovery** card
- **THEN** the disclosure expands (`aria-expanded="true"`), updates its label to **Hide details**, and displays the eligibility, cooldown, and searchability explanation with the Garden-ink closing line
