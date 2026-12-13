using RecipeApi.Models;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Processors;

public class FinalizeOverdueMealsProcessor(ScheduleLifecycleService scheduleLifecycle) : IWorkflowProcessor
{
    public string ProcessorName => "FinalizeOverdueMeals";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        await scheduleLifecycle.FinalizeOverdueMealsAsync(ct);
        return null;
    }
}
