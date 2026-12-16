# Spec Delta: cooking

## MODIFIED Requirements

### Requirement: Prepare ingredients before starting an unbookmarked recipe

On stacked phones without a held position, cooking SHALL begin at the ingredients view (`Ingredients · N portions`, ready count, toggleable flat step-grouped rows) and `Let's Cook` SHALL enter Step 1 without requiring all checks. On tablet and desktop (`md+`), cooking SHALL open directly in the Open Cookbook Spread with dish photo, checkable ingredients, and steps visible together. Checking an ingredient SHALL toggle its checkmark without applying strikethrough or dimmed text.

#### Scenario: Toggle an ingredient

- **WHEN** a cook activates an unchecked ingredient control and then activates it again
- **THEN** its checked circle toggles between checked and unchecked and the ready count follows
- **AND** checked ingredient text remains readable without `line-through` strikethrough or dimmed text

#### Scenario: Start without all checks

- **WHEN** a person activates Let’s Cook from preparation on a phone with unchecked ingredients
- **THEN** the first recipe instruction is displayed

#### Scenario: Compact above-the-fold ingredients header

- **WHEN** cooking opens on a phone for a dated supper with four planned portions
- **THEN** the mobile hero photo uses a slim banner height, no separate supper-date or portion banner row appears above the ingredients, and `Ingredients · 4 portions` renders on one heading row directly above the ready count and ingredient list

#### Scenario: Tablet and desktop entry opens directly in the cookbook spread

- **WHEN** cooking opens on a tablet or desktop (`>= md`) for a recipe without a held step bookmark
- **THEN** Cook's Mode opens directly on the Open Cookbook Spread with the finished dish photo and checkable ingredients in the left pane and `All steps` (or Step 1 in `Step by step`) immediately readable in the right pane

### Requirement: Read supported section instructions in source order

For supported section arrays, cooking SHALL flatten nonblank child text or name in section order with consecutive step numbering. Non-generic section names SHALL supply reading context; generic preparation/instruction section names SHALL not prefix focused instruction text in either unprojected or projected cooking steps.

#### Scenario: Named sections

- **WHEN** a supported recipe has two named sections with nonblank children
- **THEN** children appear in section order and retain contextual section names

#### Scenario: Generic preparation

- **WHEN** a section is named Preparation or Préparation
- **THEN** focused instructions omit that generic section prefix

#### Scenario: Projected generic section headers

- **WHEN** projected instruction data includes a section named `Instructions`, `Steps`, `Directions`, `Method`, `Préparation`, or `Étapes`
- **THEN** `projectedCookingSteps` suppresses that generic section header identically to `parseRecipeSteps` so no redundant subheader renders

### Requirement: Return to ingredients and resume single-page reading

On phones (`< md`), cooking steps in both `All steps` and `Step by step` SHALL offer a thumb-zone footer `Ingredients` trigger (labelled `Ingredients` in `All steps`, icon-only with accessible name `Ingredients` in `Step by step`, without a ready-count suffix) when no step editor is active. Activating it SHALL open a peekable bottom sheet over the dimmed active step without resetting `cookProgress` or scroll offset, dismissible via scrim tap, `Escape`, or `X` in one action.

#### Scenario: Consult ingredients mid-recipe

- **WHEN** a phone cook activates the footer `Ingredients` trigger from a later reading position in `All steps` or `Step by step`
- **THEN** the peekable ingredients bottom sheet opens over the dimmed active step with checks, bookmark, and reading offset retained

#### Scenario: Resume the list

- **WHEN** a phone cook dismisses the peekable ingredients sheet via scrim tap, `Escape`, or `X`
- **THEN** cooking returns immediately to the exact step and saved scroll offset with `cookProgress` unchanged and focus restored to the footer trigger

#### Scenario: Editor is active

- **WHEN** a single-page or focused step editor is active on a phone
- **THEN** the `Ingredients` peek trigger is hidden or disabled until editing ends

#### Scenario: Compact 320px flat step-grouped alphabetical ingredients list

- **WHEN** a cook views ingredients in the `320px` peek sheet or `md+` Open Cookbook Spread
- **THEN** `7–8` ingredient rows fit on a `320px` viewport without stagger animation lag as a calm flat hairline list (`>= 48px` tap rows, `>= 12px` typography, no red/green row card fills, no per-row step pill buttons)
- **AND** ingredients are grouped under plain step name headers (`1. Sear chicken`, `2. Roast with garlic`, multi-step items placed under their first consuming step, unbound items in a trailing `Other` group) and sorted alphabetically within each group
- **AND** checking off an ingredient as you cook toggles only the checkmark indicator without striking through (`line-through`) or dimming the text

### Requirement: Preserve cooking work when serving context changes remotely

Before the cook checks ingredients, advances instructions, edits steps, or scrolls into the instructions, remote serving or recipe revisions SHALL apply automatically without interrupting cooking. Once cooking work is underway or the viewport is scrolled, Cook's Mode SHALL pin the active projection, preserve checks, position, and drafts, and unify updated-quantities and preparation review into a single Era 3 bar with one pull-forward `<Button>`.

#### Scenario: Remote update before cooking progress applies automatically

- **WHEN** another household member changes dated servings or recipe content before the cook has checked any ingredient, navigated away from the initial step, scrolled the instructions, or started editing a step
- **THEN** Cook's Mode updates to the latest coherent projection automatically without displaying a manual `Refresh quantities` prompt

#### Scenario: Remote update arrives while cook is scrolled

- **WHEN** the cook has scrolled the instruction container or document viewport and a remote projection invalidation arrives
- **THEN** Cook's Mode pins the displayed projection behind the explicit refresh banner instead of shifting instruction layout mid-read

#### Scenario: Portions increase while cooking is open

- **WHEN** the cook has already checked ingredients, advanced steps, or opened a step draft and another household member changes that supper from four to six
- **THEN** Cook's Mode preserves the cook's checks, position, and draft and displays a single Era 3 bar with one pull-forward `<Button>` to refresh quantities cleanly

#### Scenario: Preparation conflict unifies with quantity refresh into one Era 3 bar

- **WHEN** preparation submission detects changed quantities or a plan conflict while cooking work is underway
- **THEN** Cook's Mode surfaces one unified Era 3 Hearth bar with one primary pull-forward `<Button>` (`Refresh quantities` or `Review current supper`) rather than stacking two separate recovery bars

### Requirement: Distinguish scaled and unscaled bound step spans honestly

Projected steps SHALL expose UTF-16 `projectedSpans`, `originalSpans`, and optional `marginalia`. Step prose SHALL use `text-ink-body`; scaled spans SHALL use `font-bold text-hearth-ink underline decoration-current decoration-2 underline-offset-4` and unscaled spans `font-bold text-ink-body`. Cook's Mode and `RecipeDetailSheet` SHALL show the unscaled-steps notice whenever `factor !== 1`, ingredients scaled, and zero scaled step spans exist.

#### Scenario: Scaled and unscaled bound spans render side by side

- **WHEN** a doubled dated recipe step contains a validated scaled quantity (`4 cloves`) and a validated unscaled/fixed or unannotated relative binding (`half the oil`)
- **THEN** `instructionProjection` returns exact UTF-16 `projectedSpans` marking `4 cloves` as `kind: "scaled"` and `half the oil` as `kind: "unscaled"`
- **AND** Cook's Mode and `RecipeDetailSheet` render step prose in `text-ink-body`, `4 cloves` in `font-bold text-hearth-ink underline decoration-current decoration-2 underline-offset-4`, and `half the oil` in `font-bold text-ink-body` without color change or underline

#### Scenario: Standard AA and High Contrast AAA step-cue contrast

- **WHEN** Cook's Mode Step-by-step renders projected steps in Standard `aa` or High Contrast `aaa` mode
- **THEN** step prose avoids `text-ink-muted` `1.01:1` grayscale contrast and `scaled` spans pass WCAG 1.4.1 and High Contrast AAA contrast and underline checks

#### Scenario: Gate-3 adaptive marginalia subline for dense or colliding steps

- **WHEN** a projected step has `>= 4` noun annotations or an inline parenthetical annotation would collide immediately before an existing author parenthetical
- **THEN** inline numeric collapses remain in prose and noun annotations promote to a single calm `marginalia` subline (`↳ ...`) beneath the step

#### Scenario: Toggling to Original removes Hearth scaling cues while keeping ingredients scannable

- **WHEN** the cook activates `⇄ Original` on a recipe with validated step spans
- **THEN** step text switches to `originalText` in `0 ms` and `originalSpans` render in bold body ink (`text-ink-body`) without Hearth ink or underline
- **AND** switching back to `⇄ Planned` restores scaled text and Hearth-underlined scaled spans

#### Scenario: Scaled recipe with zero validated scaled step spans stays honest

- **WHEN** a dated supper or `RecipeDetailSheet` preview is scaled (`factor !== 1` with scaled ingredient lines) and `instructionProjection` contains zero `kind: "scaled"` spans (`!hasScaledStepSpans`, even when `projectedSteps` is non-null)
- **THEN** Cook's Mode and `RecipeDetailSheet` display the quiet unscaled-steps notice (`Ingredients are adjusted; step amounts remain original.`) and Cook's Mode omits the `⇄ Original` pill on the mobile step header

#### Scenario: RecipeDetailSheet dated and 2/4/6 preview parity

- **WHEN** a user views `RecipeDetailSheet` in dated mode or switches between `2 / 4 / 6` portion previews
- **THEN** `RecipeInstructionsSection` renders `sliceStepParagraphsWithSpans` with the same `scaled`/`unscaled` spans and `marginalia` as Cook's Mode, and `Edit` always mutates untouched `originalText`

#### Scenario: Unbound prose text is never guessed on the client

- **WHEN** a step contains prose without validated bindings
- **THEN** Cook's Mode and `RecipeDetailSheet` render that prose cleanly without heuristic client-side regex highlighting
