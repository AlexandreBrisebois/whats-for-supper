using RecipeApi.Models;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Processors;

public class CloseExpiredVotingProcessor(ScheduleVotingService scheduleVoting) : IWorkflowProcessor
{
    public string ProcessorName => "CloseExpiredVoting";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        await scheduleVoting.CloseExpiredVotingRoundsAsync(ct);
        return null;
    }
}
