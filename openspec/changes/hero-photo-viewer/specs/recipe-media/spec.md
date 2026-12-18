# Spec Delta

## ADDED Requirements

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
