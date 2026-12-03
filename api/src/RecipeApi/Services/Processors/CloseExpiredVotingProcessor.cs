using RecipeApi.Models;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Processors;

public class CloseExpiredVotingProcessor(ScheduleService scheduleService) : IWorkflowProcessor
{
    public string ProcessorName => "CloseExpiredVoting";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        await scheduleService.CloseExpiredVotingRoundsAsync(ct);
        return null;
    }
}
