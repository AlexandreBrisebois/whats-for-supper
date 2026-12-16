# Spec Delta: recipe-capture

## MODIFIED Requirements

### Requirement: Background web acquisition and recipe extraction

When acquisition executes, the system SHALL fetch source HTML, pre-extract `<script type="application/ld+json">` blocks and strip non-recipe markup before capping context, and retain the source URL and acquired HTML. A supplied hero URL SHALL be attempted without making hero download success a prerequisite. Extraction SHALL run the 2-pass Schema.org v3 pipeline and persist normalized content only after semantic validation succeeds.

#### Scenario: Fetch webpage content and hero image

- **WHEN** the acquisition task executes for a recipe URL
- **THEN** after successful context processing it retains the source URL and HTML, uses a host-based title fallback if no title is returned, and attempts download only when a hero URL is supplied

#### Scenario: Pre-extract JSON-LD before capping large web HTML

- **WHEN** source HTML exceeds the prompt character cap and contains `<script type="application/ld+json">` recipe metadata past the raw slice boundary (e.g. `134,865` chars in a `264 KB` page)
- **THEN** acquisition extracts `<script type="application/ld+json">` blocks and strips `<style>`, non-LD `<script>`, `<svg>`, `<noscript>`, and comments before capping so the recipe JSON-LD is preserved for Pass 1B

#### Scenario: Scraping forbidden fallback

- **WHEN** fetching the source URL returns HTTP 403 Forbidden
- **THEN** the acquisition logs a warning and context processing proceeds with empty HTML and uses the URL host as a title fallback when no title is returned

#### Scenario: AI-assisted extraction and semantic validation

- **WHEN** recipe extraction runs against source HTML
- **THEN** Pass 1B extracts strict `https://schema.org/Recipe` v3 structure (`inLanguage`, clean `HowToSupply.name` vs. `description`, `HowToTool[]`, verbatim `HowToStep.text`) and Pass 2 (`bind-recipe-steps`) binds consuming step occurrences before deterministic zero-trust validation and persistence
- **AND** an invalid final candidate fails extraction rather than certifying successful capture

### Requirement: Multimodal OCR vision recipe extraction and semantic validation

The background `recipe-import` workflow SHALL execute Pass 1A multimodal AI vision extraction across all staged recipe images followed by Pass 2 quote-anchored step binding (`bind-recipe-steps`), validate semantic completeness and zero-trust safety rules, and persist strict Schema.org v3 recipe data.

#### Scenario: Extract recipe details from staged photos

- **WHEN** the recipe extraction task executes for a photo-based recipe
- **THEN** Pass 1A submits staged image binaries to the multimodal model to extract strict `https://schema.org/Recipe` v3 JSON-LD with clean grocery `HowToSupply.name` separated from `description` and verbatim `HowToStep.text`
- **AND** Pass 2 binds step occurrences into compact `HowToDirection` allocations validated by zero-trust safety rules before deterministic persistence

#### Scenario: Refinement triggered on incomplete initial extraction

- **WHEN** initial vision extraction produces JSON missing required ingredients or instructions, or Pass 2 omits trailing steps
- **THEN** the extractor triggers a refinement or completeness retry before finalizing extraction

### Requirement: Generate recipe content from the submitted description

When synthesis executes, the system SHALL run Pass 1C (`synthesize-recipe`) and Pass 2 (`bind-recipe-steps`) to persist strict `https://schema.org/Recipe` v3 JSON-LD to `{id}/recipe.json`, derive deterministic UUIDv5 projections, and mark the recipe synthesized. Unparseable or unnamed responses SHALL retain a minimal `https://schema.org/Recipe` document named from the description with empty ingredients and instructions.

#### Scenario: Persist generated recipe content

- **WHEN** synthesis receives parseable `https://schema.org/Recipe` v3 content with a usable name
- **THEN** it persists strict Schema.org v3 JSON-LD to `{id}/recipe.json`, derives deterministic UUIDv5 portion lines and validated step bindings in the database, and identifies the recipe as synthesized for subsequent processing

#### Scenario: Unusable synthesis response

- **WHEN** synthesis receives malformed recipe JSON or content with no usable name
- **THEN** it persists a minimal `https://schema.org/Recipe` document named from the submitted description with empty ingredients and instructions
- **AND** this fallback alone does not establish a complete cookable recipe
