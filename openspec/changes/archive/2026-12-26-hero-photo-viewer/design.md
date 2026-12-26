# Design

## Context and Existing Ownership

Scope is in `proposal.md`. Observed in source:

- Cook's mode hero: `CooksModeHeroHeader` renders two paths. Tablet (`!stackedLayout`) draws a photo card in the left column; phone and portrait draw a banner. Both show `getImageUrl(initialRecipe.image)` with a `failedPhoto` fallback, a dark gradient, and controls above the photo (`pointer-events-none` wrapper with `pointer-events-auto` controls on the banner).
- Detail hero: `RecipeDetailHeroAndHeader` shows `getVersionedHeroUrl(recipe.imageUrl, heroRevision)` in a `h-56 md:h-72` card, `pointer-events-none` image, controls over it; edit mode swaps in regenerate and camera.
- Existing viewer: `pwa/src/components/recipes/OriginalPhotosViewer.tsx` pages `/api/recipes/{id}/original/{n}` with arrows, counter, thumbnails and zoom. It cannot show the hero without that chrome, so it is not reused.
- Overlay plumbing to reuse: `useOverlayBackDismiss` (`pwa/src/hooks/`), portal to `document.body` as in `CooksModeOverlays`, focus return as in the Originals close handler.
- Hero asset: `GET /api/recipes/{id}/hero` is a 1024 px square WebP of about 100 to 150 KB; the 2K `hero-master` is stored but not served (observed in commit `9de2fc1b`).

## Decisions and Tradeoffs

- **One new `HeroPhotoViewer` component** (`pwa/src/components/recipes/HeroPhotoViewer.tsx`) taking `src`, `alt`, `onClose`, `returnFocus`. Each surface passes the exact `src` it already renders, so cache-busting and `hero_updated` revisions apply without the viewer knowing about them. Alternative: add a single-image mode to `OriginalPhotosViewer`; rejected, since it would carry paging and zoom state the new behavior forbids.
- **Whole photo is a real button, controls above it.** A `<button>` with accessible name `View photo` sits below the existing controls in z-order, plus a visible 48 px cue. Alternative: a click handler on the `<div>`; rejected for keyboard and screen-reader access. The invisible-button concern in the old spec was about opening detail over controls; z-order plus `stopPropagation` on controls addresses it.
- **Close on any tap, no zoom.** One gesture opens and closes; no gesture conflicts. Alternative: tap-to-zoom with X-only close; rejected as it would hide a larger view behind a second control.
- **Tablet cap at `min(100vw, 100vh, 640px)`.** The source is 1024 px and iPad screens are 1640+ physical px wide; capping limits upscaling to about 1.6x. Serving the master is a deferred follow-up, not needed for this slice.
- **Detail edit mode inert.** Regenerate and camera occupy the hero and the photo is about to change.

## First Observable Slice

Cook's mode phone banner: tap the photo, `HeroPhotoViewer` opens over the mounted cook's mode via the existing overlay and portal pattern, tap closes it, focus returns to the cue. Exercises `CooksModeHeroHeader`, `CooksModeOverlays`, the shared viewer, back-dismiss and locales. Then the tablet card, then recipe detail.

## State, Concurrency and Recovery

Viewer state is a local boolean beside `showOriginals` on each surface; it holds nothing about the cook's progress, so step, checks and scroll survive. If the hero image fails to load while the viewer is open, the viewer closes and the surface shows its fallback. A `hero_updated` revision changes `src` and swaps the photo in place. Opening from detail opened over cooking stacks through `overlayHistory`; back closes one level.

## User Experience

Primary action: tap the photo or its cue. Cue is a 48 px expand icon with `aria-label` `View photo` / `Voir la photo`, bottom-right of the cook banner and tablet card, bottom-left of the detail hero (View Original keeps the lower right). Title wraps with `min-w-0` so the cue is never covered at 320 px EN/FR. Viewer: dark ground, Close top-right (`Close` / `Fermer`), `object-contain`, entrance `<= 150ms` with `motion-reduce` honored, focus moves to Close on open and returns to the opener on close, Escape closes, High Contrast AAA verified on the Close control. Board: `docs/design/visual-language/designs/hero-photo-viewer-suite.html` and `docs/design/visual-language/designs/hero-photo-viewer-journeys.md` (migrated from retired SVG boards).

## Risks and Deferrable Questions

- Cue and View Original are about 12 px apart in the detail hero at phone width; verify at 320 px and let View Original shrink to its icon if they touch.
- Sharper tablet photos need the served master; deferrable, since the cap keeps this slice acceptable.
