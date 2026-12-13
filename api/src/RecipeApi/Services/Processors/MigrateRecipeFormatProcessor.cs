using RecipeApi.Models;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Processors;

public sealed class MigrateRecipeFormatProcessor(RecipeFormatMigrator migrator) : IWorkflowProcessor
{
    public string ProcessorName => "MigrateRecipeFormat";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        var result = await migrator.MigrateAsync(ct);
        return result.FailedRecipeIds.Count == 0
            ? result
            : throw new InvalidOperationException(
                $"Converted {result.MigratedRecipes} recipe(s). Could not convert: {string.Join(", ", result.FailedRecipeIds)}.");
    }
}
