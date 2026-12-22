using RecipeApi.Models;
using RecipeApi.Services.ImportReports;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Processors;

public sealed class DetectDuplicateRecipesProcessor(DuplicateLibrarySweepService sweep) : IWorkflowProcessor
{
    public string ProcessorName => "DetectDuplicateRecipes";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct) =>
        await sweep.SweepAsync(ct);
}
