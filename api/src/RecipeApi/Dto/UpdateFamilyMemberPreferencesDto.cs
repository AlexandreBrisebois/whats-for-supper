using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public class UpdateFamilyMemberPreferencesDto
{
    [JsonPropertyName("browseViewMode")]
    public string? BrowseViewMode { get; set; }

    [JsonPropertyName("browseSortMode")]
    public string? BrowseSortMode { get; set; }

    [JsonPropertyName("preferredLanguage")]
    public string? PreferredLanguage { get; set; }

    [JsonPropertyName("cookingViewMode")]
    public string? CookingViewMode { get; set; }

    [JsonPropertyName("contrastMode")]
    public string? ContrastMode { get; set; }
}
