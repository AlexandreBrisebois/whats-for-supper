# grocery-shopping Spec Delta

## MODIFIED Requirements

### Requirement: Suggest previously used extra names without replacing free text

On desktop experiences (viewport at least 1024px wide with a hover-capable fine pointer), while the current-week extra composer is focused and contains at least two non-whitespace characters, the system SHALL offer at most three matching names drawn only from that household's prior extra occurrences. Recipe-derived ingredient names SHALL NOT become autocomplete candidates. On non-desktop experiences, the composer SHALL NOT request or display extra name suggestions.

#### Scenario: Two characters match household history

- **WHEN** a member on a desktop viewport with a fine hover-capable pointer types `mi` and the household previously used Milk, Milk bags, and Almond milk as extras
- **THEN** the composer offers those names in deterministic prefix-then-recency order with no more than three results

#### Scenario: Fewer than two characters

- **WHEN** the trimmed composer value contains fewer than two characters on desktop
- **THEN** no autocomplete tray is shown and ordinary name entry remains available

#### Scenario: Non-desktop experience skips suggestion lookups

- **WHEN** a member on a phone, narrow viewport (`< 1024px`), or touch-primary device focuses the composer and types two or more characters
- **THEN** the client issues no `/api/grocery-extras/suggestions` request, shows no suggestion tray or suggestion-error alert, and allows uninterrupted free-text submission

### Requirement: Present bottom-composer suggestions accessibly above the field

On desktop experiences, the suggestion tray SHALL attach to the current-week bottom composer and grow upward using compact text rows (not pills, chips, or a sheet) without covering the input or Add action, exposing standard combobox/listbox semantics. On non-desktop experiences, the composer SHALL render as a plain text input without combobox attributes, floating tray, or suggestion-error alert so native mobile keyboards and autocomplete operate unobstructed.

#### Scenario: Phone keyboard is open

- **WHEN** a member focuses the composer on a phone while the on-screen keyboard is visible and types two or more characters
- **THEN** no suggestion tray, combobox overlay, or suggestion-error alert appears, no suggestion lookup runs, and the input and Add action remain unobstructed

#### Scenario: Touch selection

- **WHEN** a member uses a touch-primary device to enter and add an extra with one hand
- **THEN** the composer renders as a plain text input without a competing custom suggestion tray so native typing and Add work cleanly

#### Scenario: Keyboard selection

- **WHEN** a desktop keyboard user moves through suggestions and presses Enter on an active option
- **THEN** that option fills the composer, a subsequent submit adds it, and pressing Enter with no active option submits the current free text

#### Scenario: Mobile keyboard commits completed text

- **WHEN** an on-screen mobile keyboard autocomplete replaces or completes the focused composer value
- **THEN** the plain text input accepts the committed value for free-text submission without triggering household-history suggestion lookups or a competing tray

#### Scenario: Dismiss suggestions

- **WHEN** a desktop member presses Escape, clears the text below the threshold, submits successfully, or leaves the composer
- **THEN** the suggestion tray closes without discarding unsaved text except after successful submission

#### Scenario: Viewport transitions from desktop to mobile while tray is open

- **WHEN** the suggestion tray is open on desktop and the viewport resizes below desktop criteria
- **THEN** the tray closes immediately, pending suggestion lookups are ignored, and the composer transitions cleanly to a plain text input while preserving typed text
