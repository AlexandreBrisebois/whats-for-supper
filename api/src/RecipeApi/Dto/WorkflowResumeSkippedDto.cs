using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed class WorkflowResumeSkippedDto
{
    [JsonPropertyName("instanceId")]
    public Guid InstanceId { get; init; }

    [JsonPropertyName("workflowId")]
    public string WorkflowId { get; init; } = string.Empty;

    [JsonPropertyName("reason")]
    public string Reason { get; init; } = string.Empty;
}
