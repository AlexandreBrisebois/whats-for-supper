# Recipe media Specification

## Purpose

Let household members view original recipe sources and photos, obtain recipe image assets, append original photos and request hero regeneration while distinguishing dispatch from completed asset delivery.

## Relocation provenance (non-normative)

These requirements were relocated unchanged from their original capability owners. All applicable BSL/U/A qualifications, partial-success boundaries and deferred runtime/API/browser/database/model evidence transfer with them. Relocation establishes no new behavioral guarantee.

- [recipe-library evidence record](https://github.com/AlexandreBrisebois/whats-for-supper/blob/46234524072c1df2ca7f67b40d592559770bd440/docs/openspec-baseline/recipe-library.md)

## Capability dependencies (non-normative)

Preserved references to the former combined owners resolve through these current capability links. Each requirement retains its original normative text.

- [Return persisted recipe detail for an available record](../recipe-library/spec.md#requirement-return-persisted-recipe-detail-for-an-available-record)
- [Derive represented source provenance and reimport availability](../recipe-library/spec.md#requirement-derive-represented-source-provenance-and-reimport-availability)
- [Persist initial workflow and task identities before returning](../background-processing/spec.md#requirement-persist-initial-workflow-and-task-identities-before-returning)

## Requirements

### Requirement: Offer View Original control for eligible loaded library recipes

After successful library detail loading in viewing mode, the sheet SHALL offer a “View Original” control when the recipe has at least one original image or has sourceType “url”. When editing, or when the recipe has zero images and a non-URL source type, the control SHALL NOT be displayed. In English the control SHALL display the text “View Original”; it SHALL show an external-link icon when sourceType is “url” and an images icon when sourceType is not “url”.

#### Scenario: Offer URL original control

- **WHEN** a recipe with sourceType “url” and imageCount 0 is loaded in viewing mode
- **THEN** the sheet displays the View Original button with an external-link icon and the label “View Original”

#### Scenario: Offer photo original control

- **WHEN** a recipe with imageCount 2 and sourceType “photos” is loaded in viewing mode
- **THEN** the sheet displays the View Original button with an images icon and the label “View Original”

#### Scenario: Hide control while editing

- **WHEN** a recipe eligible for View Original enters detail edit mode
- **THEN** the View Original control is suppressed from the header area

#### Scenario: Hide control for recipes without original source or images

- **WHEN** a recipe with sourceType “synthesized” and imageCount 0 is loaded in viewing mode
- **THEN** the View Original control is not displayed

### Requirement: Open external source URL in a new browser context

Activating the View Original control for a loaded recipe with sourceType “url” and a present source URL SHALL open that source URL in a new browser browsing context with noopener and noreferrer features. This action SHALL leave the recipe detail sheet open and mounted without navigating away from the current application page.

#### Scenario: Open external URL in a new context

- **WHEN** a person activates View Original for a loaded recipe with sourceType “url” and a non-empty source URL
- **THEN** the application opens that source URL in a new browsing context with noopener and noreferrer while keeping the detail sheet open

### Requirement: Present original photos in the photo viewer overlay

For an eligible loaded recipe with at least one original and a non-URL source type or absent source URL, View Original SHALL open the photo viewer. A valid finishedDishIndex SHALL lead the sequence; otherwise ascending original indices SHALL be used. The viewer SHALL start at sequence position zero, show the English View Original header and a position/total counter.

#### Scenario: Open photo viewer with finished dish first

- **WHEN** a person activates View Original for a recipe with imageCount 3 and valid finishedDishIndex 1
- **THEN** the photo viewer opens displaying photo index 1 first and counter “1 / 3”

#### Scenario: Open photo viewer with sequential ordering

- **WHEN** a person activates View Original for a recipe with imageCount 2 and finishedDishIndex -1
- **THEN** the photo viewer opens displaying photo index 0 first and counter “1 / 2”

#### Scenario: Open photo viewer as fallback for absent source URL

- **WHEN** a person activates View Original for a recipe with sourceType “url”, absent source URL and at least one original image
- **THEN** the application opens the photo viewer instead of attempting external navigation

### Requirement: Navigate between original photos with wrapping

For a multi-photo sequence, previous/next controls and ArrowLeft/ArrowRight SHALL wrap and reset zoom scale to 1. Pager dots SHALL select their sequence position directly. The zoom-reset rule SHALL apply to previous/next navigation, not to pager-dot selection.

#### Scenario: Advance to next photo with wrapping

- **WHEN** a person activates Next or presses ArrowRight while viewing the last photo of a multi-photo recipe
- **THEN** the viewer advances to the first photo in the resolved sequence and resets scale to 1

#### Scenario: Return to previous photo with wrapping

- **WHEN** a person activates Prev or presses ArrowLeft while viewing the first photo of a multi-photo recipe
- **THEN** the viewer displays the last photo in the resolved sequence and resets scale to 1

#### Scenario: Select photo via pager indicator

- **WHEN** a person activates a specific pager dot indicator
- **THEN** the viewer navigates directly to the corresponding photo in the resolved sequence

### Requirement: Support photo zooming and panning

The photo viewer SHALL support zooming and panning the displayed photo. Activating the zoom control or tapping the photo at fit-to-screen scale SHALL zoom to 2.5 scale, enable dragging within bounded constraints, and display “Fit to Screen”. Activating Fit to Screen or tapping a zoomed photo SHALL return scale to 1, disable dragging, and center the photo. The viewer SHALL clamp two-finger pinch touch gestures between scale 1 and 5.

#### Scenario: Toggle zoom with control or image activation

- **WHEN** a person activates the zoom button or taps the displayed photo while at fit-to-screen scale
- **THEN** the photo zooms to 2.5 scale, dragging becomes enabled within bounded constraints, and the zoom control displays Fit to Screen

#### Scenario: Reset zoom to fit to screen

- **WHEN** a person activates Fit to Screen or taps a zoomed photo
- **THEN** the photo returns to scale 1, dragging is disabled, and the photo centers with no offset

### Requirement: Dismiss photo viewer and retain detail state

Activating the close control or pressing the Escape key while the original photo viewer is displayed SHALL dismiss and unmount the photo viewer overlay. Dismissal SHALL retain the recipe detail sheet in its loaded viewing state without mutating recipe data, triggering a detail refetch, or notifying the library. Reopening the photo viewer after dismissal SHALL mount the viewer fresh with the initial photo in resolved order and default fit-to-screen zoom.

#### Scenario: Dismiss viewer via close button

- **WHEN** a person activates the close button in the viewer header
- **THEN** the photo viewer unmounts and the recipe detail sheet remains open in its loaded viewing state

#### Scenario: Dismiss viewer via Escape key

- **WHEN** a person presses the Escape key while the photo viewer is open
- **THEN** the photo viewer unmounts and the recipe detail sheet remains open

#### Scenario: Reopen photo viewer after dismissal

- **WHEN** a person activates View Original after dismissing the viewer
- **THEN** the photo viewer mounts fresh with the initial photo in resolved order and default fit-to-screen zoom

### Requirement: Serve raw original photo image binary

For authorized or anonymous GET `/api/recipes/{recipeId}/original/{photoIndex}`, when the recipe and requested photo index exist in the recipe asset store, the API SHALL return HTTP 200 with the matching image content type and raw image binary stream. When the recipe ID or photo index does not exist, the API SHALL return HTTP 404.

#### Scenario: Serve raw original photo binary

- **WHEN** an authorized or anonymous GET request specifies a valid recipe ID and existing photo index
- **THEN** the API returns HTTP 200 with the matching image content type and raw image binary stream

#### Scenario: Return not found for nonexistent photo

- **WHEN** a GET request specifies an invalid recipe ID or nonexistent photo index
- **THEN** the API returns HTTP 404

### Requirement: Serve an existing hero asset independently of recipe DTO reads

GET `/api/recipes/{id}/hero` SHALL return the asset stream and media type with an `ETag` header and `Cache-Control: public, max-age=60, must-revalidate` instead of immutable caching. Matching `If-None-Match` SHALL return HTTP 304 without body bytes, and missing heroes SHALL return HTTP 404 based on asset-store presence.

#### Scenario: Retrieve an existing hero stream

- **WHEN** the requested hero exists in the configured asset store and no matching `If-None-Match` is sent
- **THEN** GET returns HTTP 200 with raw binary, the store-provided media type, an `ETag` header, and `Cache-Control: public, max-age=60, must-revalidate`

#### Scenario: Revalidate unchanged hero image with If-None-Match

- **WHEN** a caller sends `GET /api/recipes/{id}/hero` with `If-None-Match` matching the current `hero.webp` `ETag`
- **THEN** GET returns HTTP 304 Not Modified with matching `ETag` and `Cache-Control` headers and zero response body bytes

#### Scenario: Request an absent hero asset

- **WHEN** the requested hero is absent from the configured asset store
- **THEN** GET returns HTTP 404 instead of a hero stream

### Requirement: Append one original photo to an existing recipe

For an authorized multipart POST `/api/recipes/{id}/originals`, successful append SHALL save the supplied file as the next original index from stored recipe-info count, advance that count and the recipe database image count, then request hero regeneration. After those steps succeed, the API SHALL return HTTP 201 with the new original asset Location.

#### Scenario: Append an original and request regeneration

- **WHEN** an existing recipe and recipe-info both have count2 and a single file append completes
- **THEN** the file is saved at index2, both counts advance to3, regeneration is requested and the API returns HTTP 201 with a Location for original/2

#### Scenario: Reject an append for a missing recipe

- **WHEN** an authorized upload targets an absent recipe ID
- **THEN** the API returns HTTP 404 before this service writes an original or triggers regeneration

### Requirement: Dispatch original-photo append from detail Edit

Loaded detail Edit SHALL offer a camera/file input action. Selecting its first file SHALL immediately send the original-photo upload without showing an intermediate upload-start toast, then show queued hero-refresh feedback on success while keeping the current hero visible, or upload-failure feedback on rejection. The input SHALL reset after completion. This dispatched action SHALL be separate from unsubmitted detail drafts.

#### Scenario: Upload a selected detail photo

- **WHEN** a person in loaded detail Edit activates the camera action and selects a file
- **THEN** the client posts that file to the loaded ID without showing `Uploading photo...` and shows calm queued hero-refresh feedback (`Hero refresh queued · Updates within 24h`) while keeping the current hero visible

#### Scenario: Finish a failed detail photo upload

- **WHEN** the detail photo upload rejects
- **THEN** the client shows `Failed to upload photo` and clears the input value for another selection

### Requirement: Accept an explicit hero-regeneration request after dispatch

POST `/api/recipes/{id}/hero/regenerate` (and `POST /api/recipes/{id}/originals`) SHALL dispatch `recipe-hero-regeneration` on batched `economy` execution by default and return HTTP 202. While queued or if regeneration fails, the recipe SHALL stay `is_ready = true` and keep its existing `hero.webp` intact until replacement bytes are saved and announced via `hero_updated`.

#### Scenario: Accept hero regeneration dispatch

- **WHEN** the explicit request dispatch resolves successfully for an already-ready recipe ID
- **THEN** the API returns HTTP 202, enqueues batched `recipe-hero-regeneration` (60-second bulk coalescing window), and leaves `is_ready = true` and the existing `hero.webp` intact until replacement bytes arrive

#### Scenario: Replacement hero updates disk asset and broadcasts hero_updated

- **WHEN** batched hero regeneration returns valid non-thought image bytes
- **THEN** the system normalizes and overwrites `hero.webp`, bumps the recipe timestamp, queues disk synchronization, and broadcasts `hero_updated` so clients refresh automatically

#### Scenario: Failed batched regeneration preserves current hero

- **WHEN** batched hero regeneration fails or produces no usable image
- **THEN** the existing `hero.webp` is not deleted and the recipe remains `is_ready = true`

### Requirement: Show immediate regeneration-request feedback in detail Edit

Loaded detail views SHALL offer hero regeneration (gated by `DemoAiActionGate`). Activation SHALL post regeneration, keep the current hero visible, disable repeat triggers (`Queued`), and show calm Garden feedback (`Hero refresh queued · Updates within 24h`) or an inline error on failure. Receiving `hero_updated` SHALL refresh the displayed hero automatically.

#### Scenario: Request regeneration from Edit

- **WHEN** a person activates hero regeneration for a loaded recipe and the request succeeds
- **THEN** the current plated hero stays visible, the regenerate trigger enters a disabled `Queued` state, and the calm Garden banner (`Hero refresh queued · Updates within 24h`) appears without blocking `Cook` or `Plan`

#### Scenario: Report regeneration request rejection

- **WHEN** the regeneration request rejects
- **THEN** detail retains the existing hero and shows `Couldn’t queue hero refresh. Try again.`

#### Scenario: Narrow 320px French and High Contrast AAA queued hero banner

- **WHEN** the queued hero refresh state is viewed in French at `320 CSS px` / `200%` zoom or in High Contrast AAA mode
- **THEN** `Nouvelle image en file` / `Mise à jour automatique d’ici 24 h` wraps without clipping alongside `Voir l’original` and `Cuisiner` (`>= 48 CSS px`) and maintains AAA contrast (`>= 7.0:1`)

### Requirement: Protect user-uploaded dish hero photos from AI overwrites

Recipes SHALL track `heroSource` (`none | user | ai`). `PUT /api/recipes/{id}/hero` SHALL normalize a user-uploaded photo locally at zero AI cost and set `heroSource` to `user`. Later AI extraction, batch hero jobs, gap-fill, or rebuilds SHALL NOT overwrite `heroSource = 'user'` unless explicit illustration regeneration is requested.

#### Scenario: Real dish photo uploaded in any AI tier

- **WHEN** a member uploads a finished dish photo via `PUT /api/recipes/{id}/hero`
- **THEN** the image is normalized to `hero.webp`, `heroSource` becomes `user`, and `hero_updated` is broadcast

#### Scenario: Subsequent AI gap-fill preserves user hero

- **WHEN** `POST /api/recipes/{id}/ai-fill` runs on a recipe with `heroSource = 'user'`
- **THEN** the user's `hero.webp` and `heroSource = 'user'` remain unchanged

### Requirement: Render warm cream placeholder when a recipe has no hero image

Browse List, Stack, Discovery, Recipe Detail, and Cook's Mode SHALL render a warm `bg-cream text-garden-ink` (`UtensilsCrossed`) placeholder whenever `heroSource` is `none` or the hero image fails to load.

#### Scenario: Manual recipe without a dish photo appears in Browse and Discovery

- **WHEN** a recipe with `heroSource = 'none'` renders in Browse List, Stack, or Discovery
- **THEN** the card displays the warm cream dish placeholder without broken image chrome

### Requirement: Open the hero photo in a photo-only viewer

Where a hero photo is offered, activating it SHALL open a full-screen viewer showing only that photo, uncropped and without a title, counter, arrows or zoom. The viewer SHALL show the same image the surface displays, including a refreshed hero revision.

#### Scenario: Open from a loaded hero

- **WHEN** a person activates a displayed hero photo
- **THEN** a full-screen viewer shows that photo whole, with no gradient and no overlaid text

#### Scenario: Hero refreshes while open

- **WHEN** a `hero_updated` revision arrives while the viewer is open
- **THEN** the viewer shows the new photo in place without closing

### Requirement: Close the photo viewer with one tap

The viewer SHALL close on a tap anywhere, a visible top-right Close control (`>= 48 × 48 CSS px`, localized `Close` / `Fermer`), Escape, or the back gesture. Closing SHALL return focus to the control that opened it and SHALL NOT change the surface beneath.

#### Scenario: Tap closes

- **WHEN** the viewer is open and the person taps the photo or the area around it
- **THEN** the viewer closes and focus returns to the opener

#### Scenario: Back and Escape close one level

- **WHEN** the viewer is open above a surface that is itself an overlay and the person presses Escape or uses back
- **THEN** only the viewer closes and the overlay beneath stays open

### Requirement: Size the photo viewer to the screen

On widths below 640 CSS px the photo SHALL span the full width, square-cornered and vertically centered, with the Close control outside the photo's area where space allows. On wider screens the photo SHALL be centered with a longest side of at most 640 CSS px and rounded corners. The photo SHALL never be cropped or stretched.

#### Scenario: Phone

- **WHEN** the viewer opens on a 390 px wide screen
- **THEN** the photo touches both sides and is not cropped

#### Scenario: Tablet

- **WHEN** the viewer opens on an 1180 px wide landscape screen
- **THEN** the photo is centered, at most 640 CSS px on its longest side, with the Close control at the screen's top-right

### Requirement: Offer the photo viewer only for a usable photo

A visible `View photo` / `Voir la photo` expand cue (`>= 48 × 48 CSS px`) SHALL mark a tappable hero. With no hero image or a failed image load, no cue SHALL appear and the fallback SHALL stay non-interactive.

#### Scenario: Missing or failed photo

- **WHEN** the hero has no image or its load fails
- **THEN** no cue is shown and tapping the fallback does nothing

#### Scenario: Cue at 320 px

- **WHEN** the surface renders at 320 px in English or French
- **THEN** the cue stays at least 48 × 48 CSS px and does not overlap other controls
