# Spec Delta

## MODIFIED Requirements

### Requirement: Present the Supper queue in server order

The household Discovery page SHALL request meal type `Supper` directly, preserve returned queue order on replacement, present its first recipe as the front card and render at most the first four cards.

#### Scenario: Broader categories returned

- **WHEN** the catalog contains recipes with meal types other than Supper
- **THEN** the page still requests GET `/api/discovery?mealType=Supper` directly without requesting `/api/discovery/categories`

#### Scenario: Direct Supper queue request

- **WHEN** Discovery loads or refreshes its queue
- **THEN** the page requests GET `/api/discovery?mealType=Supper` without requesting `/api/discovery/categories`

#### Scenario: More than four recipes

- **WHEN** six ranked recipes are loaded
- **THEN** only the first four render and the first is the action target

### Requirement: Remove absent IDs after an eligible invalidation refresh

After a newer invalidation reaches an initialized nonempty Discovery queue, the page SHALL silently reread its current meal-type queue and remove loaded IDs absent from a successful response. This local reconciliation SHALL NOT establish that an absent recipe was planned or that assigned recipes are excluded by the server.

#### Scenario: Recipe absent on reread

- **WHEN** an eligible reread omits a loaded recipe
- **THEN** that recipe is removed without a full loading presentation

#### Scenario: Response adds a recipe

- **WHEN** the reread contains an ID not already loaded
- **THEN** this ID-diff refresh does not insert it

#### Scenario: Queue not eligible

- **WHEN** invalidation occurs before initialization or with an empty queue
- **THEN** no immediate reread is started through that effect

### Requirement: Refresh Discovery after committed selection changes

The proposed interaction contract SHALL remove a newly selected recipe from Discovery after assignment commits through existing invalidation and refetch, without waiting for Dreaming. Queue reads and pending member counts SHALL use the same plan-membership guard. Stale responses SHALL not override newer selection state. This SHALL NOT recompute cooked cooldown on reads.

#### Scenario: Card is open during another member's selection

- **WHEN** an assignment commits while another member has that recipe in their Discovery queue
- **THEN** invalidation and refresh remove the card; a subsequent queue read also excludes it

#### Scenario: Assignment fails

- **WHEN** assignment persistence fails before commit
- **THEN** an optimistic selection alone does not permanently remove the recipe from Discovery

#### Scenario: Delayed response

- **WHEN** a pre-assignment queue response arrives after a post-assignment refresh
- **THEN** the stale response cannot restore the selected card

## ADDED Requirements

### Requirement: Filter API discovery by meal type and cuisine

GET `/api/discovery` SHALL accept optional `mealType` and `cuisine` query filters. A `mealType` of `Supper` SHALL use explicit supper suitability under recipe-rotation; other nonempty `mealType` values SHALL match rows whose `mealTypes` array contains that value, `cuisine` SHALL use field equality, and both supplied filters SHALL apply together before ordered results are returned under `data`. Omitting both SHALL allow the broader eligible member queue.

#### Scenario: Combined filters

- **WHEN** `mealType` `Supper` and `cuisine` `Italian` are supplied
- **THEN** only eligible unvoted rows supper-suitable and matching Italian cuisine are returned

#### Scenario: Non-Supper meal type filter

- **WHEN** `mealType` `Lunch` is supplied
- **THEN** only eligible unvoted rows whose `mealTypes` contain `Lunch` are returned

#### Scenario: No matching cuisine

- **WHEN** a nonempty cuisine has no eligible matching rows
- **THEN** `data` contains an empty recipe array

#### Scenario: Filters omitted

- **WHEN** neither filter is supplied
- **THEN** the API returns the broader eligible unvoted queue without a Supper-only restriction

## REMOVED Requirements

### Requirement: Filter API discovery by category and cuisine

**Reason**: `recipe.Category` is retired in favor of `mealTypes` and `supperSuitable`.

**Migration**: Use `GET /api/discovery?mealType=<value>` instead of `GET /api/discovery?category=<value>`.
