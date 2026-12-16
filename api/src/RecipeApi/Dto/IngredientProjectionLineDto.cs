using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public record IngredientProjectionLineDto
{
    [JsonIgnore]
    public GroceryQuantityObservation GroceryObservation { get; init; } = new(null, "unresolved");
    [JsonIgnore]
    public Guid? SavedIngredientLineId { get; init; }
    [JsonPropertyName("ingredientLineId")]
    public Guid? IngredientLineId => SavedIngredientLineId;
    public int[] StepNumbers { get; set; } = [];
    [JsonIgnore]
    public string? GroceryPurchaseIdentity { get; init; }
    [JsonIgnore]
    public RecipePackageDto? GroceryPackage { get; init; }
    [JsonIgnore]
    public Guid? GroceryFoodId { get; init; }
    public required string OriginalText { get; set; }
    public string? DisplayText { get; set; }
    public required string Name { get; set; }
    public required double? Quantity { get; set; }
    public required string? UnitText { get; set; }
    public required string Status { get; set; }
    public required string[] Issues { get; set; }
}
