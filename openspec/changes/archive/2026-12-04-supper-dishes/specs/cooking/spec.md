# Spec Delta

## ADDED Requirements

### Requirement: Switch between a supper's dishes while cooking

Cooking for a saved multi-dish supper SHALL show a `Dishes · <n>` (`Plats · <n>`) control (`>= 48 × 48 CSS px`) opening the supper's dishes (headline first, then course order), marking the open dish with text and `aria-current` and cooked dishes with their day. Switching SHALL retain each dish's step position and checks while cooking stays open, without altering saved view preference. Single-dish or undated cooking SHALL omit `Dishes`.

#### Scenario: Switch to the salad while the lasagna bakes

- **WHEN** a cook on Lasagna's step four opens `Dishes · 3`, chooses Caesar Salad, and later chooses Lasagna again
- **THEN** Lasagna reopens at step four with its ingredient checks kept

#### Scenario: Undated or single-dish recipe

- **WHEN** a recipe is cooked from the library without a saved supper, or from a single-dish supper
- **THEN** cooking shows no `Dishes` control

### Requirement: Show what is left after cooking a dish

When a dish of a saved supper is completed and other dishes of that supper are not cooked yet, cooking SHALL list those unprepared dishes (headline first, then course order, each opening its own cooking view) and offer `Leave for now` (`Continuer plus tard`), which SHALL return to where cooking was opened without changing the other dishes. Dishes nobody marks are recorded overnight (`planning-lifecycle`). When no dish is left, cooking SHALL end with the supper celebration as it does today.

#### Scenario: Dessert made the day before

- **WHEN** someone completes Tiramisu for Saturday on Friday while Lasagna and Caesar Salad are not cooked
- **THEN** cooking lists Lasagna and Caesar Salad, and `Leave for now` returns to where cooking was opened with only Tiramisu cooked

#### Scenario: Cook the next dish

- **WHEN** after completing Caesar Salad the cook chooses Lasagna from the list
- **THEN** Lasagna's cooking view opens

### Requirement: Let several people cook one supper's dishes at once

Each screen SHALL cook and complete its dish independently without sibling completions or added dishes invalidating its check. Completed dishes SHALL save for the household and update other screens' `Dishes` and remaining-dish lists live without interrupting open steps. Completing a dish already completed elsewhere SHALL report it as already cooked, write nothing new, and offer remaining dishes or `Leave for now` (or end cooking if none remain).

#### Scenario: Three cooks on three phones

- **WHEN** three household members open Lasagna, Caesar Salad and Tiramisu from Tonight on their own phones and Caesar Salad is completed first
- **THEN** the other two phones keep their place, their `Dishes` lists show Caesar Salad as cooked, and both can complete Lasagna and Tiramisu without a conflict prompt

#### Scenario: Same dish completed twice

- **WHEN** two screens both reach the end of Tiramisu and the second completes after the first
- **THEN** the second screen says Tiramisu is already cooked, records nothing new, and shows the remaining dishes or `Leave for now`

### Requirement: Handle a dish removed elsewhere while cooking

If a dish is removed from its supper on another screen while open in cooking, its recipe SHALL remain readable until the cook leaves or finishes. Completing it SHALL record undated cooking (`LastCookedDate`) for that recipe, explain that `<Dish>` was removed from `<Day>`'s supper, and offer any remaining supper dishes or `Leave for now`.

#### Scenario: Dish removed on another phone before completion

- **WHEN** Sam finishes baking Garlic Bread and activates completion after Maya removed Garlic Bread from Saturday's supper on another phone
- **THEN** Garlic Bread's undated `LastCookedDate` is recorded, Sam is told Garlic Bread was removed from Saturday's supper, and remaining Saturday dishes or `Leave for now` are offered without an error loop

## MODIFIED Requirements

### Requirement: Finish cooking the captured planned occurrence

Completing a dish of a saved dated supper SHALL record `preparedOn` and `preparedAtUtc` on that dish for its supper's effective portions. Once every dish is prepared, the supper SHALL record its `SupperPreparation` receipt and `Cooked` status, and a future supper SHALL show `Already prepared` and `Prepared` with the latest actual date. Reading an already prepared dish SHALL not offer completion again. Eating on another night requires moving the plan before cooking.

#### Scenario: Prepare Friday on Tuesday

- **WHEN** Friday's single-dish lasagna for six portions is explicitly completed in cooking on Tuesday
- **THEN** Friday retains lasagna and its six-portion prepared context, shows `Already prepared` and `Prepared Tuesday`, and Tuesday's separate supper remains unchanged

#### Scenario: Eat on Tuesday instead

- **WHEN** the person explicitly moves Friday lasagna to Tuesday before cooking
- **THEN** existing guarded movement/replacement rules resolve Tuesday, its portions apply, and completion prepares that moved occurrence

#### Scenario: Same recipe on two dates

- **WHEN** Wednesday and Friday both contain lasagna and Friday's cooking is completed
- **THEN** only the captured Friday dish and occurrence are marked prepared

#### Scenario: Consult an already prepared supper

- **WHEN** someone reopens Friday's prepared lasagna (or Friday-prepared Tiramisu on Saturday's partly prepared supper)
- **THEN** ingredients and instructions remain readable for that supper's portions, without a second completion prompt or changed actual preparation date

#### Scenario: One dish prepared ahead

- **WHEN** Saturday holds Lasagna and Tiramisu and Tiramisu is completed on Friday
- **THEN** Tiramisu shows `Prepared Friday`, Saturday's supper is not yet prepared, and Lasagna still offers completion

#### Scenario: Last dish completes the supper

- **WHEN** Lasagna is then completed on Saturday
- **THEN** Saturday's supper becomes `Cooked` and shows `Already prepared` with both dishes cooked
