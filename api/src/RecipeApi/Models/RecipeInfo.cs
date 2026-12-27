namespace RecipeApi.Models;

public class RecipeInfo
{
    public Guid Id { get; set; }
    public int FinishedDishImageIndex { get; set; } = -1;
    public string HeroSource { get; set; } = "none";
    public int ImageCount { get; set; }
    public bool IsSynthesized { get; set; } = false;
    public Guid? AddedBy { get; set; }
    public string? Notes { get; set; }
    public string? Description { get; set; }
    public string? Name { get; set; }
    public RecipeRating Rating { get; set; } = RecipeRating.Unknown;
    public string? Language { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public string? CuisineType { get; set; }
    public string[]? MealTypes { get; set; }
    public string[]? Focuses { get; set; }
    public bool IsDiscoverable { get; set; } = false;
    public int RotationVersion { get; set; }
    public bool RotationHumanOff { get; set; }
    public string RotationSource { get; set; } = "Unknown";
    public bool CookedSuppressed { get; set; }
    public bool? SupperSuitable { get; set; }
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public bool? IsReady { get; set; }
    public bool? IsVegetarian { get; set; }
    public string? TotalTime { get; set; }
    public DateTimeOffset? LastCookedDate { get; set; }
    public DateTimeOffset? DeletedAt { get; set; }
    public string? SourceUrl { get; set; }
    public object? RecipeInstructions { get; set; }
}
