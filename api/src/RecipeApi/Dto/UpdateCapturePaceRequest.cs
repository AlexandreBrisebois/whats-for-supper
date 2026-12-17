using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using RecipeApi.Services;

namespace RecipeApi.Dto;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed class UpdateCapturePaceRequest
{
    [AllowedValues(CapturePace.Fast, CapturePace.Economy)]
    [JsonPropertyName("pace")]
    public required string Pace { get; init; }
}
