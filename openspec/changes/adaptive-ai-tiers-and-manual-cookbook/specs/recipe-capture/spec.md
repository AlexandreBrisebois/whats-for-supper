## ADDED Requirements

### Requirement: Preserve 1-tap AI-first capture when AI is active

When `aiStatus` is `active`, `/capture` SHALL keep 1-tap photo, PDF, link, and describe capture primary with zero extra taps or forced title gates, preserving Economy and Need this tonight? pacing.

#### Scenario: Active AI household opens /capture

- **WHEN** `aiStatus` is `active` and a member opens `/capture`
- **THEN** the 1-tap camera dropzone, gallery picker, link, describe, and file controls appear unchanged

### Requirement: Provide native Zero-AI capture modes when AI is unconfigured or paused

When `aiStatus` is `unconfigured` or `paused`, `/capture` SHALL support manual recipe creation (`POST /api/recipes/manual` with Name required), deterministic JSON-LD website link import with saved-link fallback, local PDFium card save, and multi-file `.txt` batch import without showing AI controls or Demo gates.

#### Scenario: No-AI household creates a manual recipe by name

- **WHEN** `aiStatus` is `unconfigured` and a member enters only a recipe name and saves
- **THEN** `POST /api/recipes/manual` creates an immediately ready, searchable recipe with zero AI calls

#### Scenario: No-AI household imports multiple .txt recipe files

- **WHEN** a member selects multiple `.txt` shared recipe files on `/capture`
- **THEN** the batch review lists each valid recipe with duplicate detection and imports selected recipes sequentially

#### Scenario: Website link without JSON-LD saves cleanly without AI

- **WHEN** `aiStatus` is not `active` and a URL lacks Schema.org Recipe JSON-LD
- **THEN** the server saves a ready recipe with the URL and page title or host so `View Original` opens the site
