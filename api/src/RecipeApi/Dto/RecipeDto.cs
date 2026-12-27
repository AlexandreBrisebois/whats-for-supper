using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public class RecipeDto
{
    [JsonPropertyName("id")]
    public required Guid Id { get; set; }

    [JsonPropertyName("rating")]
    public int? Rating { get; set; }

    [JsonPropertyName("voteCount")]
    public int? VoteCount { get; set; }

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }

    [JsonPropertyName("addedBy")]
    public Guid? AddedBy { get; set; }

    [JsonPropertyName("images")]
    public List<int>? Images { get; set; } = [];

    [JsonPropertyName("description")]
    public string? Description { get; set; }

    [JsonPropertyName("name")]
    public required string? Name { get; set; }

    [JsonPropertyName("imageUrl")]
    public required string? ImageUrl { get; set; }

    [JsonPropertyName("totalTime")]
    public string? TotalTime { get; set; }

    [JsonPropertyName("sourceUrl")]
    public string? SourceUrl { get; set; }

    [JsonPropertyName("cuisineType")]
    public string? CuisineType { get; set; }

    [JsonPropertyName("mealTypes")]
    public string[]? MealTypes { get; set; }

    [JsonPropertyName("focuses")]
    public string[]? Focuses { get; set; }

    [JsonPropertyName("isVegetarian")]
    public bool? IsVegetarian { get; set; }

    [JsonPropertyName("isDiscoverable")]
    public bool? IsDiscoverable { get; set; }

    [JsonPropertyName("inCooldown")]
    public bool? InCooldown { get; set; }

    [JsonPropertyName("lastCookedDate")]
    public DateTimeOffset? LastCookedDate { get; set; }

    [JsonPropertyName("servings")]
    public int? Servings { get; set; }

    [JsonPropertyName("contentSchemaVersion")]
    public int? ContentSchemaVersion { get; set; }

    [JsonPropertyName("contentRevision")]
    public string? ContentRevision { get; set; }

    [JsonPropertyName("ingredientLines")]
    public List<RecipeIngredientLineDto>? IngredientLines { get; set; }

    [JsonPropertyName("instructionSections")]
    public List<RecipeInstructionSectionDto>? InstructionSections { get; set; }

    [JsonPropertyName("ingredients")]
    public List<string>? Ingredients { get; set; }

    [JsonPropertyName("recipeInstructions")]
    public object? RecipeInstructions { get; set; }

    [JsonPropertyName("sourceType")]
    public required string SourceType { get; set; }

    [JsonPropertyName("canReimport")]
    public required bool CanReimport { get; set; }

    [JsonPropertyName("importIssue")]
    public RecipeImportIssueDto? ImportIssue { get; set; }

    [JsonPropertyName("imageCount")]
    public required int ImageCount { get; set; }

    [JsonPropertyName("finishedDishIndex")]
    public int FinishedDishIndex { get; set; } = -1;

    [JsonPropertyName("heroSource")]
    public string? HeroSource { get; set; } = "none";

    [JsonPropertyName("createdAt")]
    public required DateTimeOffset CreatedAt { get; set; }

    [JsonPropertyName("isReady")]
    public bool IsReady { get; set; }

    [JsonPropertyName("indexStatus")]
    public string? IndexStatus { get; set; }

    [JsonPropertyName("embeddingStatus")]
    public string? EmbeddingStatus { get; set; }

    [JsonPropertyName("deletedAt")]
    public DateTimeOffset? DeletedAt { get; set; }
}
