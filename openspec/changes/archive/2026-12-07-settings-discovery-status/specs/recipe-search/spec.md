# Spec Delta

## MODIFIED Requirements

### Requirement: Synchronize applied scope and discard unapplied scope drafts

Toolbar scope SHALL apply immediately. Filters SHALL initialize from current applied scope and commit scope only on Apply. Clear Filters SHALL clear both scope selections and all filter/preference selections, retaining text and Similar. Dismissing a chooser draft SHALL discard it without requests or changes to applied scope.

#### Scenario: Toolbar to chooser and back

- **WHEN** Go-To is toggled in the toolbar, then Filters is opened
- **THEN** the draft reflects that Go-To scope alongside any active Discovery filter; applying a changed scope updates the toolbar and reloads the correct collection from the beginning

#### Scenario: Clear Filters with and without remaining intent

- **WHEN** Clear Filters is applied with text or Similar still active
- **THEN** Search continues without scope or filter/preference constraints
- **AND** if neither text nor Similar remains, Explore starts in All scope

## ADDED Requirements

### Requirement: Omit Discovery toggle from the Recipes top toolbar

`/recipes` SHALL NOT render an **All / Discovery** toggle button in the top toolbar, while retaining **Discovery** (`discoverableOnly`) inside the Search Filters chooser and honoring `/recipes?discoverableOnly=true` on entry.

#### Scenario: Toolbar omits Discovery toggle while Search Filters retains it

- **WHEN** a household member opens `/recipes`
- **THEN** the top toolbar omits the **All / Discovery** toggle, and opening Search **Filters** still exposes the **Discovery** filter toggle
