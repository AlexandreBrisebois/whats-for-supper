## ADDED Requirements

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
