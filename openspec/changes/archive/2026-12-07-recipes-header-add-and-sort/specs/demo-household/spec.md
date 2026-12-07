# Demo household Delta Specification

## ADDED Requirements

### Requirement: Preserve member sort preference across demo capture and restore

Demo baseline capture and restore SHALL preserve `browse_sort_mode` on `family_members` under the `"restore"` table disposition and member recovery mapping (`ManagementMemberRecoveryService`), defaulting missing legacy snapshot values to `'alphabetical'`. Any `family_settings` key used for household preferences SHALL remain explicitly declared in `NormalizeDemoRows` and `allowedDemoSettings` so unclassified keys continue to fail validation rather than being silently dropped or restored.

#### Scenario: Demo restore preserves member browse_sort_mode

- **WHEN** a demo household snapshot containing `family_members` with `browse_sort_mode` values (`'alphabetical'` or `'smart'`) is restored
- **THEN** restored `FamilyMember` rows retain their captured `browse_sort_mode` values

#### Scenario: Legacy snapshot without browse_sort_mode restores safely

- **WHEN** a snapshot omitting `browse_sort_mode` is restored or mapped via member recovery
- **THEN** `browse_sort_mode` defaults to `'alphabetical'` without failing restore
