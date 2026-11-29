# Spec Delta

## ADDED Requirements

### Requirement: Offer We're hosting as a peer on eligible Planner date pivots

For a displayed non-past Planner date without an assigned recipe, non-cooking plan, or active hosting occasion, the `+ Plan supper` pivot SHALL offer `We're hosting` alongside recipe selection (`Suggestions` / `Search library`) and `Other plans`, keeping `Other plans` strictly recipe-free. For a date with an active open hosting occasion, opening the date's card or pivot SHALL navigate to or open the hosting occasion management view.

#### Scenario: Unplanned future date pivot presents We're hosting as a peer

- **WHEN** a household member opens `+ Plan supper` on an unplanned future date
- **THEN** `We're hosting` appears as a top-level choice alongside `Suggestions`, `Search library`, and `Other plans`

### Requirement: Display hosting occasion title on Planner and Home

When a date has an open hosting occasion, Planner SHALL display the occasion title, candidate/voter progress, and actions to manage the occasion or pick the winning recipe. When a date has a closed hosting occasion with a chosen recipe, Planner and Home (when that date is deployment-local Today) SHALL display the occasion title alongside the assigned recipe while preserving existing recipe replacement, deferral, and cooking controls.

#### Scenario: Closed hosting occasion remains labeled on Today's Home card

- **WHEN** deployment-local Today is the supper date of a hosting occasion titled `Grandma's Birthday` with assigned recipe `Homemade Lasagna`
- **THEN** Home's Tonight card displays `Grandma's Birthday` together with `Homemade Lasagna` and existing cooking/replacement actions
