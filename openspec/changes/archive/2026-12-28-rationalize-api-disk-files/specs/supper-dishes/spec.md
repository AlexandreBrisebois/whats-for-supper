# Spec Delta

## MODIFIED Requirements

### Requirement: Keep dishes through backup, restore and demo reset

Operational `sync-to-disk` backups SHALL embed every supper dish (`recipeId`, `role`, `position`, `preparedOn`, `preparedAtUtc`) inside its parent `calendarEvents` entry in `sync/household-state.json`; exact recovery snapshots SHALL retain every dish row; and Demo reset SHALL clear dishes with the calendar. Operational `sync-from-disk` SHALL reject prepared calendar entries that have zero nested dishes without mutating calendar rows.

#### Scenario: Round-trip multi-dish supper through operational sync

- **WHEN** a supper with a headline dish and sides (including per-dish preparation timestamps) is exported by `sync-to-disk` and restored by `sync-from-disk`
- **THEN** every dish is restored in order with its role and preparation timestamps from the nested `calendarEvents[].dishes` collection without a separate `supper-dishes.json` file

#### Scenario: Restore an older management backup

- **WHEN** `sync/household-state.json` contains a legacy `recipeId` calendar entry or a prepared calendar event whose nested `dishes` collection is empty or invalid
- **THEN** `sync-from-disk` records a restore error and skips calendar event mutation instead of storing an orphan prepared meal
