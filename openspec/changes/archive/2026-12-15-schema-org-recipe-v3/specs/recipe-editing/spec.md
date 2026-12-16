# Spec Delta: recipe-editing

## MODIFIED Requirements

### Requirement: Synchronize edited recipe portions and content to Schema.org Recipe on disk

Saving edited servings, structured ingredient lines, or instruction sections in recipe detail SHALL synchronize `{id}/recipe.json` on disk as strict `https://schema.org/Recipe` v3 JSON-LD reflecting updated `recipeYield`, `recipeIngredient`, `supply[]`, `tool[]`, and `HowToSection -> HowToStep -> HowToDirection` without `.publications` staging directories or household PII.

#### Scenario: Editing servings and ingredients updates Schema.org Recipe file

- **WHEN** a person updates servings to 6 and edits an ingredient line or instruction step via `PATCH /api/recipes/{id}`
- **THEN** the database persists the structured portion revision and `{id}/recipe.json` is atomically updated as strict `https://schema.org/Recipe` v3 JSON-LD (`inLanguage`, clean `HowToSupply.name` vs. `description`, `HowToSection` / `HowToStep` / `HowToDirection`, and `additionalProperty` strictly on `QuantitativeValue`, with personal notes isolated to `recipe.info`)

#### Scenario: Step editing always mutates untouched originalText

- **WHEN** a cook or editor opens a projected step for editing while viewing scaled quantities
- **THEN** the editor initializes with `originalText` (`editableInstruction`) rather than scaled cue text or `marginalia` so saving never bakes scaled numbers into `HowToStep.text`
