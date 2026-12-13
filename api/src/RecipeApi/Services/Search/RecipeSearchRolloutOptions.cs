namespace RecipeApi.Services;

public sealed class RecipeSearchRolloutOptions
{
    public string ConfigurationVersion { get; init; } = "hybrid-search-v1";
    public RecipeSemanticSearchOptions Semantic { get; init; } = new();
}
