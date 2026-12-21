using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed record RecipeAiFillResponseDto
{
    [JsonPropertyName("queued")]
    public required bool Queued { get; init; }

    [JsonPropertyName("recipeId")]
    public required Guid RecipeId { get; init; }

    [JsonPropertyName("workflowInstanceId")]
    public Guid? WorkflowInstanceId { get; init; }
}
