using System.Linq.Expressions;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Models;

namespace RecipeApi.Services.Workflow;

public static class WorkflowThrottle
{
    private const string EconomyParameters = $$"""{"{{CapturePace.ExecutionTierParameter}}":"{{CapturePace.Economy}}"}""";
    private static readonly AsyncLocal<Guid?> EconomyTask = new();

    public static Guid? EconomyTaskId => EconomyTask.Value;

    public static string SlotName(string processorName, bool economy) =>
        economy ? $"{processorName}:{CapturePace.Economy}" : processorName;

    public static Expression<Func<WorkflowTask, bool>> InTier(bool economy) => task =>
        (task.Instance.Parameters != null && EF.Functions.JsonContains(task.Instance.Parameters, EconomyParameters)) == economy;

    public static async Task RunEconomyAsync(Guid taskId, Func<Task> execute)
    {
        EconomyTask.Value = taskId;
        await execute();
    }
}
