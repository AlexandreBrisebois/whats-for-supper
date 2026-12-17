using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed class WorkflowResumeResultDto
{
    [JsonPropertyName("resumedWorkflows")]
    public int ResumedWorkflows { get; init; }

    [JsonPropertyName("resumedTasks")]
    public int ResumedTasks { get; init; }

    [JsonPropertyName("skipped")]
    public IReadOnlyList<WorkflowResumeSkippedDto> Skipped { get; init; } = [];
}
