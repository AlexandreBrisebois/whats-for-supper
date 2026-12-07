# Spec Delta

## ADDED Requirements

### Requirement: Format ingredient quantities according to measurement unit

Projected and unannotated ingredient lines SHALL format quantities by unit while preserving exact underlying math and saved `amountText` on unscaled lines. Metric mass and volume units SHALL render as decimals with up to two decimal places and no trailing zeros. Imperial culinary, imperial weight/volume, count, package, and unitless recipe quantities SHALL render as reduced whole or mixed fractions. Ranges (`min–max`) SHALL apply the same unit-aware rule to both endpoints.

#### Scenario: Scaled metric quantity renders as decimal up to two places

- **WHEN** a two-serving recipe contains `125 ml milk` and `250 g flour` and is projected for three servings
- **THEN** the projected ingredient lines render `187.5 ml milk` and `375 g flour`
- **AND** when `250 g flour` is projected for three servings from a six-serving or nine-serving basis yielding a repeating rational (such as `500/3 g`), it renders `166.67 g flour` while its exact underlying rational quantity remains unchanged

#### Scenario: Scaled imperial culinary and count quantities render as mixed fractions

- **WHEN** a two-serving recipe contains `1 cup flour`, `1/2 tbsp oil`, and `2 cloves garlic` and is projected for three servings
- **THEN** the projected ingredient lines render `1 1/2 cup flour`, `3/4 tbsp oil`, and `3 cloves garlic`

#### Scenario: Metric and imperial ranges format both endpoints by unit

- **WHEN** a three-serving recipe contains `10–20 ml oil` and `2–3 cups broth` and is projected for five servings
- **THEN** the projected ingredient lines render `16.67–33.33 ml oil` and `3 1/3–5 cups broth`

#### Scenario: Package capacity with metric unit formats as decimal

- **WHEN** a structured ingredient declares a package capacity of `3/2 L` per bottle
- **THEN** the rendered package capacity suffix displays `(1.5 L / bottle; ...)` while keeping the package count formatted as a whole or mixed fraction

#### Scenario: Unscaled original lines preserve saved amountText

- **WHEN** an ingredient line has saved `amountText` (such as `0.50` or `⅓`) and is viewed at original servings
- **THEN** its original display preserves the saved `amountText` verbatim without rewriting it
- **AND** when `amountText` is null on an unscaled line, its fallback display formats the saved rational amount using the unit-aware rule
