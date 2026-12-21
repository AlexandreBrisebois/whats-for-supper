using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed record UserHeroUploadResponseDto
{
    [JsonPropertyName("imageUrl")]
    public required string ImageUrl { get; init; }

    [JsonPropertyName("heroSource")]
    public required string HeroSource { get; init; }

    [JsonPropertyName("etag")]
    public required string Etag { get; init; }

    [JsonPropertyName("updatedAt")]
    public required DateTimeOffset UpdatedAt { get; init; }
}
