# Hero Photo Viewer Journeys

**Status:** Partially Shipped (Viewer modal & detail expand cue shipped; Cook’s Mode visible 48px expand cue & 2K master serving remain Planned / Unshipped)

| Role                                                | Code owner                                                                                                                               |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Full-screen photo-only viewer portal                | `pwa/src/components/recipes/HeroPhotoViewer.tsx`                                                                                         |
| Recipe detail reading hero & visible cue            | `pwa/src/components/recipes/detail/RecipeDetailHeroAndHeader.tsx`                                                                        |
| Recipe detail viewer portal mount                   | `pwa/src/components/recipes/detail/RecipeDetailOverlays.tsx`                                                                             |
| Cook’s Mode hero banner/card photo button           | `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx`                                                                          |
| Cook’s Mode viewer portal mount                     | `pwa/src/components/planner/cooks-mode/CooksModeOverlays.tsx`                                                                            |
| Versioned hero revision URL helper                  | `pwa/src/store/heroMediaStore.ts`                                                                                                        |
| Design spec & decisions                             | `openspec/changes/hero-photo-viewer/design.md`                                                                                           |
| EN/FR strings (`recipes.viewPhoto`, `common.close`) | `pwa/src/locales/en/recipes.json`, `pwa/src/locales/fr/recipes.json`, `pwa/src/locales/en/common.json`, `pwa/src/locales/fr/common.json` |

## 1 · Entry, Viewing & One-Level Close Flows

```mermaid
flowchart LR
  CookSurface["Cook's Mode: phone banner or tablet card"] -->|"Tap photo"| Viewer["HeroPhotoViewer portal over dark ground"]
  DetailSurface["Recipe Detail: reading mode"] -->|"Tap photo or bottom-left cue"| Viewer
  Viewer --> SizeCheck{"Viewport size"}
  SizeCheck -->|"Phone"| PhoneFit["Square photo fills width, dark above and below"]
  SizeCheck -->|"Tablet / Desktop sm+"| TabletCap["Capped at min(100vw, 100vh, 640px) with 16px corners"]
  Viewer --> Dismiss{"Close action"}
  Dismiss -->|"Tap dark ground or photo"| Return["Close viewer; return focus to opener"]
  Dismiss -->|"Tap top-right Close X"| Return
  Dismiss -->|"Escape key or back gesture"| Return
  Return --> Intact["Underlying step, checks, draft, and scroll remain intact"]
```

## 2 · Stacked Overlays (Detail Opened from Cook’s Mode)

```mermaid
sequenceDiagram
  actor User
  participant Cook as Cook's Mode
  participant Detail as Recipe Detail
  participant Viewer as HeroPhotoViewer

  User->>Cook: Tap Recipe details (no-steps recovery)
  Cook->>Detail: Open over mounted Cook's Mode
  User->>Detail: Tap hero photo or expand cue
  Detail->>Viewer: Open via useOverlayBackDismiss stack
  User->>Viewer: Back gesture / Escape / Close
  Viewer-->>Detail: Viewer closes; Detail stays mounted & focus returns
  User->>Detail: Back gesture / Close
  Detail-->>Cook: Detail closes; Cook's Mode resumes in place
```

## 3 · Edge Cases, Failure Recovery & Planned Scope Boundary

```mermaid
flowchart TD
  EditMode["Recipe Detail in edit mode"] --> InertEdit["No cue, no tap; Regenerate and camera stay operable"]
  InertEdit -->|"Exit edit mode"| CueRestored["Photo button and bottom-left cue return"]

  NoPhoto["No photo or hero failedPhoto"] --> InertFallback["Placeholder is inert; tapping does nothing"]
  ViewerOpen["HeroPhotoViewer open"] -->|"Image onError"| AutoClose["Viewer closes cleanly; underlying surface shows fallback"]
  ViewerOpen -->|"hero_updated revision changes src"| LiveSwap["Photo swaps in place; viewer stays open"]

  Planned["Planned / Unshipped items"] --> CueGap["Visible 48px expand cue on Cook's Mode banner and tablet card"]
  Planned --> OutOfScope["Out of scope: zoom, pinch, share, download, multi-photo, 2K master"]
```

## Verified EN/FR Copy & Edge-Case Table

| State / Control                         | Locale key                  | English       | French          |
| --------------------------------------- | --------------------------- | ------------- | --------------- |
| Photo button / cue label                | `recipes.viewPhoto`         | View photo    | Voir la photo   |
| Close viewer control                    | `common.close`              | Close         | Fermer          |
| View Original button (sits above photo) | `recipes.viewOriginal`      | View Original | Voir l'original |
| Fallback recipe alt                     | `planner.recipeFallbackAlt` | Recipe        | Recette         |

## Accessibility & Layout Contract

- **Photo-only minimal chrome:** No title, counter, arrows, zoom, or sharing controls overlay the image. `HeroPhotoViewer` renders `role="dialog" aria-modal="true" aria-label={alt}` via `createPortal(..., document.body)`, moves focus to `Close` on open (`useDialogFocus`), traps `Tab`, closes on `Escape`, backdrop click, or `useOverlayBackDismiss`, and returns focus to `returnFocus` (`heroPhotoButtonRef` / `photoOpenRef`).
- **Motion & sizing:** Entrance fades in `120ms` (`<= 150ms`) with `duration: 0` when `prefers-reduced-motion: reduce` matches. Phone shows `w-full object-contain`; `sm+` caps at `sm:size-[min(100vw,100vh,640px)] sm:rounded-2xl` because the served hero is a `1024px` square WebP (`hero-master` 2K asset is stored but not served).
- **Control stacking & 320px safety:** In `RecipeDetailHeroAndHeader`, the full-bleed `<button>` sits underneath `View Original` (bottom-right), `Ready in` (top-left), and import-issue flag (top-right); the visible `48×48` expand cue occupies `bottom-4 left-4` so `View Original` keeps the lower right.
- **Observed live-code drift (deferred to Wave 3 audit plan, not edited here):**
  - `pwa/src/components/planner/cooks-mode/CooksModeHeroHeader.tsx:76-94`: `HeroPhotoOpenButton` is an invisible full-bleed `<button>` with no visible `48×48` `Maximize2` expand cue icon on either the tablet card (`line 175`) or the phone banner (`line 245`), drifting from `hero-photo-viewer-suite.svg` and `openspec/changes/hero-photo-viewer/design.md` (whereas `RecipeDetailHeroAndHeader.tsx:120-125` renders the visible cue).
  - `pwa/src/components/recipes/HeroPhotoViewer.tsx:55`: `Close` button uses translucent `bg-charcoal/80` and `border-white/40` without an explicit solid High Contrast AAA override (`border-white` on opaque `#191512`).
  - `pwa/src/components/recipes/detail/RecipeDetailHeroAndHeader.tsx:100,122,141`: empty hero container uses `bg-charcoal/5`, and both the expand cue badge and `View Original` pill use `bg-cream/90 backdrop-blur-md` without opaque High Contrast AAA overrides.
  - `pwa/src/components/recipes/HeroPhotoViewer.tsx:31,42`: the `<img>` inside the `bg-charcoal` dialog calls `onError={onClose}` silently without a live-region status notice if the image disappears while open.
  - **Planned / Unshipped:** Serving the stored 2K `hero-master` on tablet/desktop viewports remains deferred beyond this slice.
