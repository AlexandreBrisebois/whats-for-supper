using RecipeApi.Dto;
using Xunit;

namespace RecipeApi.Tests.Integration;

public partial class RecipeLexicalSearchPostgresTests
{
    [PostgresFact]
    public async Task SearchAsync_WithNoTextConceptsOrFilters_ReturnsDiscoveryMode()
    {
        await SeedReadyDocumentAsync("Simple Greens", "[\"spinach\", \"broth\"]", embedding: UnitVector(0));

        var response = await CreateService(new FixedEmbeddingProvider(UnitVector(0)), semanticEnabled: false)
            .SearchAsync(new RecipeSearchRequestDto { Limit = 10 });

        Assert.Equal("discovery", response.SearchMode);
    }
}
