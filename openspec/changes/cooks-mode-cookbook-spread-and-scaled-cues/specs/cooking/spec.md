# cooking Delta Specification

## ADDED Requirements

### Requirement: Distinguish scaled and unscaled bound step spans honestly

Projected cooking steps SHALL expose exact `projectedSpans` (`start`, `end`, `kind`) and `originalSpans` (`start`, `end`) for validated bindings. Scaled spans SHALL render in bold Hearth ink with a soft Hearth underline; unscaled bound and `Original`-mode spans SHALL render in bold body ink without color change. When a scaled recipe has zero scaled step spans, Cook's Mode SHALL show the unscaled-steps notice and omit the step amounts pill.

#### Scenario: Scaled and unscaled bound spans render side by side

- **WHEN** a doubled dated recipe step contains a validated scaled quantity (`4 cloves`) and a validated unscaled/fixed or unannotated relative binding (`half the oil`)
- **THEN** `instructionProjection` returns exact UTF-16 `projectedSpans` marking `4 cloves` as `kind: "scaled"` and `half the oil` as `kind: "unscaled"`
- **AND** Cook's Mode renders `4 cloves` in bold Hearth ink (`text-hearth-ink`) with a soft `2 px` Hearth underline (`decoration-hearth-line`), and `half the oil` in bold body ink (`text-ink-body`) with no color change or underline

#### Scenario: Toggling to Original removes Hearth scaling cues while keeping ingredients scannable

- **WHEN** the cook activates `⇄ Original` on a recipe with validated step spans
- **THEN** step text switches to `originalText` and `originalSpans` render in bold body ink (`text-ink-body`) without Hearth ink or underline
- **AND** switching back to `⇄ Planned` restores scaled text and Hearth-underlined scaled spans

#### Scenario: Scaled recipe with zero validated scaled step spans stays honest

- **WHEN** a dated supper is scaled from 2 to 4 portions (`factor !== 1` with scaled ingredient lines) and `instructionProjection` contains zero `kind: "scaled"` spans (`validatedUses === 0` or only unscaled bindings)
- **THEN** Cook's Mode displays the quiet unscaled-steps notice (`Ingredients are adjusted; step amounts remain original.`) and omits the `⇄ Original` pill on the mobile step header

#### Scenario: Unbound prose text is never guessed on the client

- **WHEN** a step contains prose without validated bindings
- **THEN** Cook's Mode renders that prose cleanly without heuristic client-side regex highlighting

## MODIFIED Requirements

### Requirement: Prepare ingredients before starting an unbookmarked recipe

On stacked phones without a held position, cooking SHALL begin at the ingredients preparation view (`Ingredients · N portions`, ready count, toggleable rows) and `Let's Cook` SHALL enter Step 1 without requiring all checks. On tablet and desktop (`md+`), cooking SHALL open directly in the Open Cookbook Spread with dish photo, checkable ingredients, and steps visible together without a separate Prep gate.

#### Scenario: Toggle an ingredient

- **WHEN** a person activates an unchecked ingredient control and then activates it again
- **THEN** its checked indication changes to true then false and the ready count follows

#### Scenario: Start without all checks

- **WHEN** a person activates Let’s Cook from preparation on a phone with unchecked ingredients
- **THEN** the first recipe instruction is displayed

#### Scenario: Compact above-the-fold ingredients header

- **WHEN** cooking opens on a phone for a dated supper with four planned portions
- **THEN** the mobile hero photo uses a slim banner height, no separate supper-date or portion banner row appears above the ingredients, and `Ingredients · 4 portions` renders on one heading row directly above the ready count and ingredient list

#### Scenario: Tablet and desktop entry opens directly in the cookbook spread

- **WHEN** cooking opens on a tablet or desktop (`>= md`) for a recipe without a held step bookmark
- **THEN** Cook's Mode opens directly on the Open Cookbook Spread with the finished dish photo and checkable ingredients in the left pane and `All steps` (or Step 1 in `Step by step`) immediately readable in the right pane

### Requirement: Retain preparation checks within the mounted cooking view

Ingredient checks SHALL persist in client memory (`plannerStore`) keyed by cooking context alongside `cookProgress`. Switching dishes, closing and reopening Cook's Mode, or consulting originals SHALL retain those checks for that context; completing a dish SHALL clear its stored checks.

#### Scenario: Return during the same view

- **WHEN** a person checks an ingredient and returns to preparation or opens the ingredients peek sheet without unmounting cooking
- **THEN** the ingredient remains checked

#### Scenario: Open a new view

- **WHEN** cooking is unmounted via `X` and reopened for the same recipe and cooking context in the same client store
- **THEN** its stored preparation checks remain checked until that dish is completed or the client store resets

#### Scenario: Completing a dish clears its stored checks

- **WHEN** a cook completes a dish via `Cooked` and the completion succeeds
- **THEN** that dish's stored ingredient checks and step progress for that context are cleared without affecting sibling dishes

### Requirement: Offer a remembered cooking presentation

Cooking SHALL offer a compact, named View group with visibly labelled `Steps` and `All` buttons (`>= 48 × 48 CSS px` targets, localized in EN/FR) in preparation and both reading views. The selected member's explicit `cookingViewMode` SHALL choose the view, defaulting to `All steps`. Each button SHALL expose `aria-pressed`, stop hero navigation, and keep focus on activation.

#### Scenario: No explicit preference

- **WHEN** cooking opens for a member without a saved cookingViewMode
- **THEN** All steps (`All` / `Tout`) is selected without consulting a feature flag

#### Scenario: Saved focused preference

- **WHEN** cooking opens for a member whose cookingViewMode is step-by-step
- **THEN** Step by step (`Steps` / `Étapes`) is selected

#### Scenario: Direct presentation selection

- **WHEN** the cook activates the other visibly labelled presentation button while no existing editing/completion guard blocks it
- **THEN** the presentation changes in one activation, its selected state is exposed, focus remains on that choice and hero detail does not open

#### Scenario: Visible labels on the cooking view toggle

- **WHEN** Cook's Mode renders on phone, tablet, or desktop in English or French
- **THEN** the View toggle displays concise visible text labels (`Steps` / `All` in EN; `Étapes` / `Tout` in FR) inside `>= 48 × 48 CSS px` buttons with `aria-pressed` state and no horizontal overflow at `320 px`

### Requirement: Navigate one focused instruction at a time

With `Step by step` selected, cooking SHALL show one active instruction and heading, advancing via `Next` until `Cooked` on the last step; scrolling SHALL not change step position. On phones (`< md`), the footer SHALL offer a `>= 48 × 48 CSS px` named `Back` control, an `Ingredients` peek trigger that preserves step position, and `Next` / `Cooked`. On `md+` where ingredients stay beside steps, `Back` SHALL be disabled at Step 1.

#### Scenario: Read focused steps

- **WHEN** a person starts a two-step recipe with Step by step selected and activates Next
- **THEN** the second instruction is displayed and the action becomes Cooked

#### Scenario: Back to preparation

- **WHEN** a person on a phone (`< md`) activates Back from the first focused instruction
- **THEN** preparation is shown and Back is disabled
- **AND** on a `md+` spread where ingredients remain visible beside steps, Back is disabled at Step 1

#### Scenario: Scroll focused content

- **WHEN** a person scrolls focused instructions
- **THEN** the held step position is unchanged

#### Scenario: Phone Step-by-step footer fits 320px EN and FR without losing step position

- **WHEN** a phone (`320 px` width) is on Step 2 of a recipe in `Step by step` mode
- **THEN** the footer displays a compact `>= 48 × 48 CSS px` named `Back` button (`‹`), an `Ingredients · X/Y` peek trigger, and `Next` (or `Cooked` on the final step) on one row without clipping
- **AND** activating `Ingredients · X/Y` opens the peekable ingredients sheet without changing `cookProgress`

### Requirement: Return to ingredients and resume single-page reading

On phones (`< md`), cooking steps in both `All steps` and `Step by step` SHALL offer a thumb-zone footer `Ingredients` trigger (with ready count) when no step editor is active. Activating it SHALL open a peekable bottom sheet over the dimmed active step without resetting `cookProgress` or scroll offset, dismissible via scrim tap, `Escape`, or `X` in one action.

#### Scenario: Consult ingredients mid-recipe

- **WHEN** a phone cook activates the footer `Ingredients` trigger from a later reading position in `All steps` or `Step by step`
- **THEN** the peekable ingredients bottom sheet opens over the dimmed active step with checks, bookmark, and reading offset retained

#### Scenario: Resume the list

- **WHEN** a phone cook dismisses the peekable ingredients sheet via scrim tap, `Escape`, or `X`
- **THEN** cooking returns immediately to the exact step and saved scroll offset with `cookProgress` unchanged and focus restored to the footer trigger

#### Scenario: Editor is active

- **WHEN** a single-page or focused step editor is active on a phone
- **THEN** the `Ingredients` peek trigger is hidden or disabled until editing ends

### Requirement: Keep the cooking dish image visible while instructions scroll

When the viewed recipe has a dish image, cooking SHALL keep it visible in the fixed phone hero header and at the top of the left tablet/desktop spread column above independently scrollable ingredients while instructions scroll in the right column. Essential controls SHALL stay outside instruction scrolling, and missing images SHALL retain the honest fallback.

#### Scenario: Read further down a phone recipe

- **WHEN** the cook scrolls through All steps on a phone with an available recipe image
- **THEN** the same dish image, hero/title and essential controls stay visible and stationary while instruction content moves

#### Scenario: Preserve the iPad cookbook view

- **WHEN** the cook reads later instructions in tablet portrait or landscape (`md+`) with an available recipe image
- **THEN** the finished dish photo card remains visible at the top of the left spread column above the independently scrollable ingredients beside the scrolling instruction pane, without an image background behind instruction text

#### Scenario: Read in narrow Split View

- **WHEN** available width changes to the stacked phone layout during cooking
- **THEN** the recipe image remains in the fixed hero/header rather than scrolling away or becoming a compact image-free replacement

### Requirement: Arrange cooking in the approved tablet composition

Tablet and desktop (`md+`) cooking SHALL render the Open Cookbook Spread: a left column (`~38–40%`, warm cream) showing the finished dish photo card (with pinned `View Original` and recipe title) above independently scrollable checkable ingredients (`Ingredients · N portions`, `⇄ Original` pill, ready count), and a right column holding labeled `Steps | All`, `Dishes · N`, `Flag`, `Close`, progressbar, scrolling steps, and completion footer.

#### Scenario: Use the approved iPad composition

- **WHEN** cooking uses its tablet and desktop spread layout (`>= 768 px`)
- **THEN** the left column displays the finished dish photo card (with pinned `View Original` top-left when available and recipe title) above the independently scrollable checkable Ingredients list, and the right column displays the labeled `Steps | All` toggle, `Dishes · N` (when multi-dish), `Flag`, `Close`, progressbar, scrolling steps, and completion footer without a `VEGGIE` badge

### Requirement: Switch between planned and original recipe amounts while cooking

When a dated supper has scaled ingredients or validated scaled step spans, Cook's Mode SHALL show a compact `⇄ Original` pill (`32 px` visual pill inside a `>= 48 px` target) beside `Ingredients · N portions`, toggling to tonal Hearth `⇄ Planned` while preserving checks. On phone steps, the pill SHALL appear in header controls only when steps contain at least one scaled span; on `md+` spread, the left-pane pill SHALL toggle both panes together.

#### Scenario: Switch from planned amounts to original amounts and back

- **WHEN** a cook checks an ingredient on a recipe scaled from 2 to 4 portions and activates `⇄ Original`
- **THEN** the heading updates to `Ingredients · 2 portions`, the pill switches to tonal Hearth `⇄ Planned`, ingredient and step text show original amounts (removing Hearth underlines while keeping bound spans in bold body ink), and the checked ingredient remains checked
- **AND** activating `⇄ Planned` restores `Ingredients · 4 portions`, the quiet outline `⇄ Original` pill, and the scaled amounts with Hearth-underlined scaled spans

#### Scenario: Hide amounts pill on unscaled recipes and unscaled steps

- **WHEN** a recipe is unscaled (`factor === 1` with no scaled step spans) or a scaled recipe has zero `kind: "scaled"` step spans on a phone step view
- **THEN** no `⇄ Original` / `⇄ Planned` pill is shown on that step view

#### Scenario: Toggle planned and original amounts in Open Cookbook Spread

- **WHEN** a cook on `md+` activates `⇄ Original` beside `Ingredients · 4 portions`
- **THEN** both the left-pane ingredients and right-pane steps switch to original amounts without showing a duplicate pill in the right-pane step header
