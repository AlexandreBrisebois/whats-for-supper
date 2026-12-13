# Spec Delta

## MODIFIED Requirements

### Requirement: Prepare ingredients before starting an unbookmarked recipe

Without a client-held recipe position, cooking SHALL begin at the ingredients preparation view. That view SHALL show a single compact `Ingredients` heading paired with the active portion count at equal heading size (omitting duplicate prep breadcrumb text above the progress bar and instructional subtitles), a ready count, and toggleable ingredient controls. Starting cooking SHALL enter the first recipe step without requiring every ingredient to be checked.

#### Scenario: Toggle an ingredient

- **WHEN** a person activates an unchecked ingredient control and then activates it again
- **THEN** its checked indication changes to true then false and the ready count follows

#### Scenario: Start without all checks

- **WHEN** a person activates Let’s Cook from preparation with unchecked ingredients
- **THEN** the first recipe instruction is displayed

#### Scenario: Compact above-the-fold ingredients header

- **WHEN** cooking opens on a phone for a dated supper with four planned portions
- **THEN** the mobile hero photo uses a slim banner height, no separate supper-date or portion banner row appears above the ingredients, and `Ingredients · 4 portions` renders on one heading row directly above the ready count and ingredient list

### Requirement: Collapse passive cooking notices and style inline errors

Cook's Mode SHALL omit the supper date and separate passive portion banner row above recipe content. Preparation status badges, pending projection loading feedback, and unscaled-step notices SHALL render only when applicable. Inline projection, completion, step, and view errors SHALL render as full Hearth banners with Family Cookbook tokens and `>= 48 CSS px` retry buttons.

#### Scenario: Inline cooking errors use Family Cookbook tokens and 48px Retry buttons

- **WHEN** dated projection loading, step editing, cooking completion, or saving cooking view preference fails
- **THEN** each inline alert uses Hearth styling and `>= 48 CSS px` shared `<Button>` retry actions with `outline-ink-body` focus rings

#### Scenario: Supper date is omitted from cooking context

- **WHEN** cooking opens for a dated supper on Sunday, December 13 with four planned portions
- **THEN** the supper date is not displayed in the cooking context while the four-portion count remains visible beside `Ingredients`

## ADDED Requirements

### Requirement: Switch between planned and original recipe amounts while cooking

When a dated supper has scaled ingredients or projected steps, Cook's Mode SHALL show a compact `⇄ Original` pill (`32 px` visual pill inside a `>= 48 px` touch target) beside `Ingredients · N portions`. Activating it SHALL display original ingredient amounts, original step text, and the original portion count while switching the pill to tonal Hearth `⇄ Planned` and preserving checked ingredients. On cooking steps, the pill SHALL appear in header controls only when step text itself is scaled.

#### Scenario: Switch from planned amounts to original amounts and back

- **WHEN** a cook checks an ingredient on a recipe scaled from 2 to 4 portions and activates `⇄ Original`
- **THEN** the heading updates to `Ingredients · 2 portions`, the pill switches to tonal Hearth `⇄ Planned`, ingredient and step text show original amounts, and the checked ingredient remains checked
- **AND** activating `⇄ Planned` restores `Ingredients · 4 portions`, the quiet outline `⇄ Original` pill, and the scaled amounts

#### Scenario: Hide amounts pill on unscaled recipes and unscaled steps

- **WHEN** a recipe is unscaled (`factor === 1` with no projected steps) or the cook advances to steps whose text is not scaled
- **THEN** no `⇄ Original` / `⇄ Planned` pill is shown on that view

### Requirement: Keep the screen awake while Cook's Mode is open

While Cook's Mode is mounted, the client SHALL request a Screen Wake Lock (`screen`), re-acquire it when the document returns to `visible` after a background release, and release it when Cook's Mode unmounts. Unsupported browsers or rejected wake-lock requests SHALL degrade silently without interrupting cooking.

#### Scenario: Acquire, re-acquire on visibility return, and release on unmount

- **WHEN** Cook's Mode mounts in a browser supporting Screen Wake Lock, the page returns to `visible` after the sentinel is released, and Cook's Mode later unmounts
- **THEN** `navigator.wakeLock.request('screen')` is called on mount and again on returning to `visible`, and the active sentinel is released on unmount

#### Scenario: Unsupported or refused wake lock degrades silently

- **WHEN** `navigator.wakeLock` is unavailable or `request('screen')` rejects
- **THEN** Cook's Mode continues operating normally with no error banner or thrown exception
