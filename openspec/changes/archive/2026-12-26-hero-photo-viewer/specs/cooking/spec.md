# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Keep the cooking hero visual-only with no-steps detail recovery`
- TO: `### Requirement: Open the cooking hero photo and keep no-steps detail recovery`

## MODIFIED Requirements

### Requirement: Open the cooking hero photo and keep no-steps detail recovery

The cooking hero dish image SHALL open the photo viewer when usable, via a visible `View photo` cue and the photo itself, never via an invisible full-photo `Open recipe details` button. No-steps recovery SHALL keep `Recipe details` without a target planning day; dismissing it SHALL return to the mounted cooking view, and choosing similar recipes SHALL close cooking and request that search.

#### Scenario: Hero photo is non-interactive

- **WHEN** cooking opens for a recipe with a dish photo
- **THEN** no invisible full-photo `Open recipe details` button covers the hero image

#### Scenario: Hero photo opens the viewer

- **WHEN** cooking opens for a recipe with a dish photo and the cook taps the photo or its `View photo` cue, on the phone banner or the tablet left-column card
- **THEN** the photo viewer opens, no `Open recipe details` button exists, recipe detail does not open, and the step, ingredient checks and scroll position are unchanged after it closes

#### Scenario: Hero controls do not open the viewer

- **WHEN** the cook taps View Original, the report flag, Close, or the view toggle
- **THEN** only that control acts and the viewer does not open

#### Scenario: No photo

- **WHEN** cooking opens for a recipe with no usable photo
- **THEN** the fallback is inert with no cue

#### Scenario: Inspect the viewed recipe from no-steps recovery

- **WHEN** a person activates `Recipe details` from the no-steps recovery card
- **THEN** detail opens for the cooking recipe identity without a planner-day action

#### Scenario: Dismiss detail

- **WHEN** the nested detail is closed
- **THEN** the underlying mounted cooking view is available again

#### Scenario: Find similar from nested detail

- **WHEN** the nested detail requests similar recipes
- **THEN** detail and cooking close and navigation requests recipes with that recipe as the similarity target
