# Member preferences Delta Specification

## ADDED Requirements

### Requirement: Persist and resolve member browse sort mode

Each household member profile SHALL persist a `browseSortMode` preference (`'alphabetical'` default or `'smart'`) exposed on `FamilyMemberDto` across `GET /api/family`, `GET /api/bootstrap`, and `PUT /api/family/{id}/preferences`. Partial preference updates omitting `browseSortMode` SHALL preserve the existing value, and switching members SHALL resolve `/recipes` sorting to the selected member's saved mode.

#### Scenario: Default browseSortMode for existing and new members

- **WHEN** a family member is created or migrated without an explicit `browseSortMode`
- **THEN** `browseSortMode` defaults to `'alphabetical'`

#### Scenario: Persist Smart Sort for a member

- **WHEN** an authorized `PUT /api/family/{id}/preferences` supplies `browseSortMode: "smart"`
- **THEN** the API persists `browseSortMode = 'smart'`, preserves unchanged `name`, `browseViewMode`, `preferredLanguage`, `cookingViewMode`, and `contrastMode`, and returns the updated member DTO

#### Scenario: Partial update preserves browseSortMode

- **WHEN** an authorized `PUT /api/family/{id}/preferences` omits `browseSortMode` (for example, updating only `preferredLanguage` or `browseViewMode`)
- **THEN** the member's existing `browseSortMode` remains unchanged

#### Scenario: Reject invalid browseSortMode

- **WHEN** `PUT /api/family/{id}/preferences` supplies a non-empty `browseSortMode` other than `'alphabetical'` or `'smart'`
- **THEN** the API rejects the request with `400 Bad Request`
