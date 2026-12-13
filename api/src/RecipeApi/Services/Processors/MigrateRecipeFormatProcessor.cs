using RecipeApi.Models;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Processors;

/// <summary>
/// DEPRECATED one-time job behind the <c>recipe-format-migration</c> workflow; delete with it.
/// Safe to run again: converted recipes are skipped.
/// </summary>
public sealed class MigrateRecipeFormatProcessor(RecipeFormatMigrator migrator) : IWorkflowProcessor
{
    public string ProcessorName => "MigrateRecipeFormat";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        var result = await migrator.MigrateAsync(ct);
        // Converted recipes are already committed; fail the task so the leftovers are visible.
        return result.FailedRecipeIds.Count == 0
            ? result
            : throw new InvalidOperationException(
                $"Converted {result.MigratedRecipes} recipe(s). Could not convert: {string.Join(", ", result.FailedRecipeIds)}.");
    }
}
