# Proposal

## Why

While cooking, a household member can see the dish only as a short, dark-gradient banner crop (`pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx`: phone banner, tablet left-column card) with the title and controls over it. The recipe detail hero (`pwa/src/components/recipes/detail/RecipeDetailHeroAndHeader.tsx`) is similarly cropped, and its `<img>` is `pointer-events-none`. Nothing lets someone look at the whole dish. Observed in source; the cooking spec deliberately keeps the hero inert since an invisible full-photo button was removed.

## Outcome and Scope

Tapping the hero photo in cook's mode and in recipe detail (reading) opens a full-screen, photo-only view of the same hero image; tapping again closes it. A visible expand cue makes the tap discoverable. The cook's place is untouched.

Included: cook's mode (phone banner, tablet card), recipe detail reading view, EN/FR copy, one shared viewer, design board.

Excluded: serving the stored 2K hero master or any API change, zoom or pinch, multiple photos, arrows, counters, titles, sharing or download, changing View Original, detail edit mode, other hero surfaces (stack cards, Home, planner).

Assumptions (proposed): the 1024 px square hero is sharp enough on phones; tablet size is capped to hide softness (see `design.md`).

## What Changes

- Cook's mode hero photo opens a photo viewer on tap, with a 48 px "View photo" cue; the "visual-only hero" requirement is replaced.
- Recipe detail reading hero opens the same viewer; edit mode stays inert.
- New shared photo viewer: full-bleed on phone, centered and capped on tablet, closes by tap anywhere, X, Escape or back.
- New EN/FR strings `View photo` / `Voir la photo`.
- Design board indexed in `docs/design/visual-language-reference.md`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `cooking`: the hero opens the photo viewer instead of staying visual-only.
- `recipe-library`: the detail reading hero opens the photo viewer; edit mode inert.
- `recipe-media`: owns the photo viewer behavior (open, close, sizing, fallback).

## Impact

`pwa/src/components/planner/cooks-mode/`, `pwa/src/components/recipes/detail/`, a new shared viewer under `pwa/src/components/recipes/`, `pwa/src/locales/{en,fr}`, existing tests that assert no `Open recipe details` button, `pwa/e2e/cook-mode-steps.spec.ts`. No API, OpenAPI or database change.
