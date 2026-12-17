using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed class CaptureProcessNowResponse
{
    [JsonPropertyName("promoted")]
    public bool Promoted { get; init; }

    [JsonPropertyName("workflowInstanceId")]
    public Guid WorkflowInstanceId { get; init; }

    [JsonPropertyName("recipeId")]
    public Guid? RecipeId { get; init; }
}
