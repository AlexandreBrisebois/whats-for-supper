## ADDED Requirements

### Requirement: Allow hero-less wfs-share 2.0 export and import

`GET /api/recipes/{id}/share` and `POST /api/recipes/import-bundle` SHALL allow `wfs-share` `version: "2.0"` bundles with `hero: null` while preserving up to 5 original images, and the Recipe Detail `Share` button SHALL be enabled for any ready recipe regardless of hero presence.

#### Scenario: Sharing a typed recipe before adding a dish photo

- **WHEN** a member taps `Share` on a ready recipe with `heroSource = 'none'`
- **THEN** `GET /api/recipes/{id}/share` returns `200 OK` with `hero: null` and valid `recipeJson`
- **AND** importing that `.txt` bundle in another household succeeds with zero AI calls
