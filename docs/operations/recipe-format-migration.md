# One-time recipe format migration (deprecated)

The application only supports canonical recipe content (`contentSchemaVersion: 2`). Recipes saved before it are no longer upgraded at startup. After upgrading, run this once:

```http
POST /api/workflows/recipe-format-migration/trigger
Content-Type: application/json
X-Hearth-Secret: <configured secret>

{"parameters":{}}
```

It converts every left-behind recipe (including soft-deleted ones), fills servings from the stored yield, resets retired grocery list state and recomputes the affected weeks. It makes no AI calls and is safe to run again.

Check `GET /api/workflows/instances/{instanceId}`. If any recipe cannot be converted, the others are still saved and the task fails with the IDs of the ones left. Fix or delete those recipes, then trigger again.

Until it runs, unconverted recipes cannot be edited and their ingredients cannot be planned or scaled.

The workflow, `MigrateRecipeFormatProcessor` and `RecipeFormatMigrator` are deprecated and will be deleted once every household has run it.
