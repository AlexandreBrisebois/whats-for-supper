# Spec Delta

## ADDED Requirements

### Requirement: Open the detail hero photo in reading mode

In recipe detail reading mode a displayed hero photo SHALL open the photo viewer, with its expand cue at the hero's lower left so View Original keeps the lower right. In edit mode the hero SHALL NOT open the viewer and SHALL show no cue, leaving regenerate and camera actions unchanged.

#### Scenario: Reading mode opens

- **WHEN** a person taps the hero photo in detail reading mode
- **THEN** the photo viewer opens, and closing it returns to the same detail with draft and scroll position intact

#### Scenario: Editing stays inert

- **WHEN** detail is in edit mode
- **THEN** tapping the hero opens no viewer, no cue shows, and regenerate and camera remain operable

#### Scenario: Neighbouring controls keep working

- **WHEN** a person taps View Original, the import-issue flag or Ready in on the hero
- **THEN** only that control acts and the viewer does not open
