## ADDED Requirements

### Requirement: Surface View Original fallback in Cook's Mode for ready zero-step recipes

When a ready recipe in Cook's Mode has zero typed steps and has saved original photos, PDF pages, or a `sourceUrl`, Cook's Mode SHALL display a calm card with `View Original` and `Add ingredients & steps` instead of an extraction-in-progress message.

#### Scenario: Cooking a photographed or PDF card without typed steps

- **WHEN** a member opens Cook's Mode for a ready recipe that has `imageCount > 0` and zero steps
- **THEN** Cook's Mode presents `View Original` and `Add ingredients & steps` rather than `Extraction in progress...`
