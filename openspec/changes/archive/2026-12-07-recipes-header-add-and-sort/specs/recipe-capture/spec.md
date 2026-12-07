# Recipe capture Delta Specification

## ADDED Requirements

### Requirement: Return to validated same-origin returnTo route after capture

When `/capture` is opened with a `returnTo` query parameter, the capture workflow SHALL validate that `returnTo` is a safe relative same-origin path (starting with a single `/` and not `//` or an external scheme). Upon completing a capture submission (photo, web link, description, or recipe bundle) or activating Cancel (`×`), navigation SHALL redirect to the validated `returnTo` path (such as `/recipes`) and fall back to `/home` when `returnTo` is absent or invalid.

#### Scenario: Capture from Recipes returns to Recipes on save

- **WHEN** a user opens `/capture?returnTo=/recipes` and completes a recipe capture (photo, URL, describe, or bundle)
- **THEN** the client navigates back to `/recipes` instead of `/home`

#### Scenario: Cancel capture from Recipes returns to Recipes

- **WHEN** a user opens `/capture?returnTo=/recipes` and activates Cancel (`×`)
- **THEN** the client navigates back to `/recipes`

#### Scenario: Unsafe or absent returnTo falls back to Home

- **WHEN** `/capture` is opened without `returnTo` or with an unsafe `returnTo` (such as `https://evil.example` or `//evil.example`)
- **THEN** completing or cancelling capture navigates to `/home`
