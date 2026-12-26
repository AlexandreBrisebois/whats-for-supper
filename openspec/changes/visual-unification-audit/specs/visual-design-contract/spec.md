# Spec Delta: visual-design-contract

## MODIFIED Requirements

### Requirement: Provide accessible Family Cookbook shared Button variants

The shared `Button` primitive SHALL map `primary`, `secondary`, `ghost`, and `danger` variants to dual-mode Family Cookbook semantic role tokens (WCAG 2.2 AA in Standard mode and AAA in High Contrast), preserve at least `48 CSS px` height (`min-h-12`/`min-h-14`) across all sizes (`sm`, `md`, `lg`), display a visible `focus-visible` indicator, and keep disabled/loading states distinguishable and stable.

#### Scenario: Danger variant avoids low-contrast white-on-ochre

- **WHEN** `Button` renders with `variant="danger"`
- **THEN** it uses accessible destructive semantic Hearth tokens (`bg-terracotta-50` with semantic Hearth ink `#A44A37`/`#7B3829` and border) rather than white text on ochre

#### Scenario: Standard and large shared buttons preserve 48px touch targets

- **WHEN** `Button` renders at `size="md"` or `size="lg"`
- **THEN** its classes enforce at least `min-h-12` (`48 CSS px`) and include explicit visible `focus-visible` outline styles

#### Scenario: Small shared button preserves 48px touch target

- **WHEN** `Button` renders at `size="sm"`
- **THEN** its classes enforce at least `min-h-12` (`48 CSS px`) rather than `min-h-11` (`44 CSS px`)

#### Scenario: Shared Button variants adapt between Standard AA and High contrast AAA

- **WHEN** `Button` renders under `data-contrast="standard"` vs. `data-contrast="high"`
- **THEN** computed `primary`, `secondary`, `ghost`, and `danger` colors switch cleanly via CSS semantic role variables to satisfy AA in Standard and AAA in High Contrast

## ADDED Requirements

### Requirement: Enforce Era 3 cross-surface touch targets, semantic chrome, motion guards, and plain copy

Audited PWA surfaces SHALL enforce `>= 48 × 48 CSS px` interactive targets, semantic role color discipline (Hearth for primary/save/navigation actions, opaque chrome in High Contrast AAA without raw alpha or hardcoded hex leaks), `<= 150ms` transitions with `motion-reduce:` guards, unified `disabled:opacity-50` and `ink-body` focus outlines, single-grabber Planner drawers, and jargon-free sentence-case EN/FR copy.

#### Scenario: Interactive controls meet 48px targets and explicit button semantics

- **WHEN** interactive controls render across Demo explanation, Grocery extras/section picker, Recipe filters, Preview features, Original photos viewer, Home cards, Planner meal body, and Cook's Mode hero header
- **THEN** every control exposes `>= 48 × 48 CSS px` hit geometry, non-submit buttons declare `type="button"`, Cook's Mode hero shows its visible `48 × 48` expand cue, and expanded Planner day drawers hide the duplicate day-level drag handle

#### Scenario: Semantic role colors and High Contrast AAA chrome remain pure

- **WHEN** Discovery settings navigation, Grocery extra save, Supper servings rows, Cook's Mode progress bars, overlays/scrims, empty photo placeholders, and rating stars render in Standard AA and High Contrast AAA
- **THEN** navigation and save actions use Hearth tokens (never `bg-garden-fill`), High Contrast overlays and rows render opaque surfaces with semantic borders (no `.glass` or un-themed `backdrop-blur` leaks), progress bars use `var(--role-hearth-fill)`, and raw alpha utilities or `#E1AD01` hex fills are replaced with Era 3 tokens

#### Scenario: Motion, disabled opacity, focus outlines, and loading feedback stay consistent

- **WHEN** auth entrances (`WelcomeForm`, `onboarding`), borrowed-turn return docks, disabled buttons, and photo/auth loading states render
- **THEN** entrance animations complete within `150ms` with `motion-reduce:animate-none`, disabled controls use `disabled:opacity-50`, focus rings use `focus-visible:outline-2 outline-offset-4 outline-ink-body`, auth loading uses `role="status"`, and `NavigationHandoffDock` matches Hearth outlined button chrome with a Lucide `ArrowLeft` icon

#### Scenario: Fallback copy and badges use plain household sentence-case language

- **WHEN** `SearchIndexSection`, `management.ts`, `ActionGearMenu`, `EndCard`, `onboarding`, `SavedNonCookingPlanCard`, and meal/readiness badges render in English or French
- **THEN** inline `t()` fallback literals match plain household locale wording without technical jargon (`index`, `Reindex`, `embeddings`), badges use sentence case rather than ALL-CAPS, and `RecipeStackCard` swipe indicators match their corresponding labels and testids
