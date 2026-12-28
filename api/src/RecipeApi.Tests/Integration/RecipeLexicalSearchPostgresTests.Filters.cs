using RecipeApi.Tests.Infrastructure;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Integration;

public partial class RecipeLexicalSearchPostgresTests
{
    [PostgresTheory]
    [InlineData("lexical")]
    [InlineData("vector")]
    public async Task VegetarianOnly_IsAppliedBeforeCandidateLimit_OnEveryDatabaseRetrievalPath(string path)
    {
        var vegetarian = await SeedFilterRecipe("Vegetarian chili", null, null);
        vegetarian.IsVegetarian = true;
        var nonVegetarian = await SeedFilterRecipe("Beef chili", null, null);
        nonVegetarian.IsVegetarian = false;
        await _db.SaveChangesAsync();

        var filters = new RecipeSearchFiltersDto { VegetarianOnly = true };
        var candidateIds = path == "lexical"
            ? (await new RecipeLexicalSearchRepository(_db, new RecipeApi.Services.SystemClock()).SearchAsync("chili", filters, 1)).Select(candidate => candidate.RecipeId)
            : (await new RecipeSemanticSearchRepository(_db, new RecipeApi.Services.SystemClock()).SearchAsync(UnitVector(0), filters, SearchOptions(1).Semantic, null)).Select(candidate => candidate.RecipeId);

        Assert.Equal([vegetarian.Id], candidateIds);
    }

    [PostgresTheory]
    [InlineData("lexical", "cuisine")]
    [InlineData("lexical", "meal")]
    [InlineData("lexical", "both")]
    [InlineData("vector", "cuisine")]
    [InlineData("vector", "meal")]
    [InlineData("vector", "both")]
    public async Task Sfd1_HardGroups_UseOrWithinAndAcross_BeforeCandidateLimit(string path, string group)
    {
        var first = await SeedFilterRecipe("fish", "Japanese", ["Supper"]);
        var second = await SeedFilterRecipe("fish", "Italian", ["Breakfast", "Lunch"]);
        var wrongCuisine = await SeedFilterRecipe("fish", "French", ["Supper"]);
        var wrongMeal = await SeedFilterRecipe("fish", "Japanese", ["Dessert"]);
        await SeedFilterRecipe("fish", null, null);
        var filters = new RecipeSearchFiltersDto
        {
            Cuisines = group == "meal" ? null : ["Japanese", "Italian"],
            MealTypes = group == "cuisine" ? null : ["Supper", "Lunch"]
        };
        var expected = new List<Guid> { first.Id, second.Id };
        if (group == "meal") expected.Add(wrongCuisine.Id);
        if (group == "cuisine") expected.Add(wrongMeal.Id);

        async Task<Guid[]> Retrieve(int limit) => path == "lexical"
            ? (await new RecipeLexicalSearchRepository(_db, new RecipeApi.Services.SystemClock()).SearchAsync("fish", filters, limit)).Select(x => x.RecipeId).ToArray()
            : (await new RecipeSemanticSearchRepository(_db, new RecipeApi.Services.SystemClock()).SearchAsync(UnitVector(0), filters, SearchOptions(limit).Semantic, null)).Select(x => x.RecipeId).ToArray();

        Assert.Equal(expected.Order(), (await Retrieve(50)).Order());
        Assert.Equal(expected.Order(), (await Retrieve(expected.Count)).Order());
    }

    [PostgresFact]
    public async Task Sfd1_TypedConcept_ChangesSemanticRanking_WithoutExactIngredientFilteringOrQueryMutation()
    {
        var fish = await SeedFilterRecipe("Saumon", "Japanese", ["Supper"]);
        var other = await SeedFilterRecipe("Roast", "Japanese", ["Supper"], UnitVector(1));
        var provider = new ConceptEmbeddingProvider();
        var service = CreateFilterService(provider, candidateLimit: 1);
        var request = new RecipeSearchRequestDto { Query = "dinner", Limit = 10 };
        var plain = await service.SearchAsync(request);
        request.Preferences = new RecipeSearchPreferencesDto { Concepts = [" fish ", "", "fish"] };
        var preferred = await service.SearchAsync(request);

        Assert.Contains(other.Id, ResultIds(plain));
        Assert.Contains(fish.Id, ResultIds(preferred));
        Assert.DoesNotContain(other.Id, ResultIds(preferred));
        Assert.Contains(provider.Texts, text => text.Contains("dinner") && text.Contains("fish"));
        Assert.Equal("dinner", request.Query);
        Assert.Null(request.Filters?.IncludedIngredients);
    }

    [PostgresTheory]
    [InlineData("disabled")]
    [InlineData("unavailable")]
    [InlineData("timeout")]
    [InlineData("error")]
    public async Task Sfd1_ConceptOnly_FallsBackToConceptLexicalText_WithHardFilters(string failure)
    {
        var fish = await SeedFilterRecipe("fish", "Japanese", ["Supper"]);
        await SeedFilterRecipe("fish", "French", ["Dessert"]);
        await SeedFilterRecipe("Roast", "Japanese", ["Supper"]);
        IEmbeddingProvider? provider = failure switch
        {
            "unavailable" => null,
            "timeout" => new DelayedEmbeddingProvider(),
            "error" => new FailingEmbeddingProvider(),
            _ => new ConceptEmbeddingProvider()
        };
        var request = new RecipeSearchRequestDto
        {
            Query = "  ",
            Preferences = new() { Concepts = [" fish ", ""] },
            Filters = new() { Cuisines = ["Japanese"], MealTypes = ["Supper"] }
        };
        var response = await CreateFilterService(provider, enabled: failure != "disabled").SearchAsync(request);

        Assert.Equal(new[] { fish.Id }, ResultIds(response));
        Assert.NotEqual("browse", response.ResultPath);
        Assert.Equal("  ", request.Query);
    }

    [PostgresFact]
    public async Task Sfd1_ConceptOnly_SemanticSuccessWithNoVectors_StaysEmpty()
    {
        await SeedReadyDocumentAsync("cozy soup", "[]");
        var provider = new ConceptEmbeddingProvider();
        var response = await CreateFilterService(provider).SearchAsync(new()
        {
            Preferences = new() { Concepts = ["cozy"] }
        });

        Assert.Empty(ResultIds(response));
        Assert.Single(provider.Texts);
    }

    [PostgresFact]
    public async Task Sfd1_ConceptOnly_SemanticRetrieval_RespectsHardGroups()
    {
        var allowed = await SeedFilterRecipe("Cozy Ramen", "Japanese", ["Supper"]);
        await SeedFilterRecipe("Cozy Soup", "French", ["Supper"]);
        await SeedFilterRecipe("Cozy Pudding", "Japanese", ["Dessert"]);
        var provider = new ConceptEmbeddingProvider();
        var response = await CreateFilterService(provider).SearchAsync(new()
        {
            Preferences = new() { Concepts = ["cozy"] },
            Filters = new() { Cuisines = ["Japanese"], MealTypes = ["Supper"] }
        });

        Assert.Equal(new[] { allowed.Id }, ResultIds(response));
        Assert.Single(provider.Texts);
    }

    [PostgresTheory]
    [InlineData("")]
    [InlineData("fish")]
    public async Task Sfd1_Continuation_RechecksCuisineAndMealEligibility(string query)
    {
        for (var i = 0; i < 5; i++) await SeedFilterRecipe("fish", "Japanese", ["Supper"]);
        var service = CreateFilterService(null);
        var request = new RecipeSearchRequestDto
        {
            Query = query,
            Limit = 1,
            Filters = new() { Cuisines = ["Japanese"], MealTypes = ["Supper"] }
        };
        var first = await service.SearchAsync(request);
        Assert.NotNull(first.NextCursor);
        var served = ResultIds(first);
        foreach (var recipe in _db.Recipes.Local.Where(recipe => !served.Contains(recipe.Id)))
        {
            recipe.CuisineType = "French";
            recipe.MealTypes = ["Dessert"];
        }
        await _db.SaveChangesAsync();
        request.ContinuationToken = first.NextCursor;
        Assert.Empty(ResultIds(await service.SearchAsync(request)));
    }

    [PostgresFact]
    public async Task Sfd1_BlankConcepts_KeepBrowse_AndPreferenceChangeInvalidatesContinuation()
    {
        for (var i = 0; i < 5; i++) await SeedFilterRecipe("fish", "Japanese", ["Supper"]);
        var provider = new ConceptEmbeddingProvider();
        var service = CreateFilterService(provider);
        var request = new RecipeSearchRequestDto { Limit = 1, Preferences = new() { Concepts = ["", "  "] } };
        var response = await service.SearchAsync(request);
        Assert.Equal("browse", response.ResultPath);
        Assert.Empty(provider.Texts);
        Assert.NotNull(response.NextCursor);
        request.ContinuationToken = response.NextCursor;
        request.Preferences.Concepts = ["fish"];
        await Assert.ThrowsAsync<RecipeSearchContinuationExpiredException>(() => service.SearchAsync(request));
    }

    [PostgresFact]
    public async Task Sfd5a_SparseQuickBrowse_TraversesEveryEligibleRecipeBeyondNonmatchingPages()
    {
        var expected = new List<Guid>();
        for (var index = 0; index < 30; index++)
        {
            var recipe = await SeedFilterRecipe($"Browse {index}", null, null);
            recipe.CreatedAt = DateTimeOffset.UtcNow.AddMinutes(index);
            recipe.TotalTime = index % 7 == 0 ? "30 min" : "45 min";
            if (index % 7 == 0) expected.Add(recipe.Id);
        }
        await _db.SaveChangesAsync();

        var service = CreateFilterService(null);
        var request = new RecipeSearchRequestDto { Limit = 2, Filters = new() { QuickOnly = true } };
        var returned = new List<Guid>();

        do
        {
            var response = await service.SearchAsync(request);
            returned.AddRange(ResultIds(response));
            request.ContinuationToken = response.NextCursor;
        } while (request.ContinuationToken is not null);

        Assert.Equal(expected.Order(), returned.Order());
        Assert.Equal(returned.Count, returned.Distinct().Count());
    }

    [PostgresFact]
    public async Task NonAiFocus_Fish_ReturnsEnFrAndAiClassifiedWithoutFishSauceFalsePositive()
    {
        var salmon = await SeedFocusRecipeAsync("Baked Lemon Salmon", "[\"salmon\",\"lemon\"]");
        var saumon = await SeedFocusRecipeAsync("Saumon au four", "[\"saumon\",\"citron\"]");
        var patesPoisson = await SeedFocusRecipeAsync("Pâtes au poisson", "[\"pâtes\",\"poisson\"]");
        var bouillabaisse = await SeedFocusRecipeAsync("Bouillabaisse", "[\"saffron\",\"fennel\"]", focuses: ["fish"]);
        await SeedFocusRecipeAsync("Glazed Chicken", "[\"chicken breast\",\"fish sauce\"]");

        var response = await CreateFilterService(provider: null, enabled: false).SearchAsync(new RecipeSearchRequestDto
        {
            Preferences = new() { Concepts = ["fish"] }
        });

        Assert.Equal(
            new[] { salmon.Id, saumon.Id, patesPoisson.Id, bouillabaisse.Id }.Order(),
            ResultIds(response).Order());
    }

    [PostgresFact]
    public async Task NonAiFocus_MultipleBuiltInFocuses_UseOrSemantics()
    {
        var salmon = await SeedFocusRecipeAsync("Baked Lemon Salmon", "[\"salmon\"]");
        var chicken = await SeedFocusRecipeAsync("Roast Chicken", "[\"chicken\"]");
        await SeedFocusRecipeAsync("Beef Stew", "[\"beef\"]");

        var response = await CreateFilterService(provider: null, enabled: false).SearchAsync(new RecipeSearchRequestDto
        {
            Preferences = new() { Concepts = ["fish", "poultry"] }
        });

        Assert.Equal(new[] { salmon.Id, chicken.Id }.Order(), ResultIds(response).Order());
    }

    [PostgresFact]
    public async Task NonAiFocus_CombinedWithTypedQuery_FiltersByFocusAndMatchesTextSeparately()
    {
        var saumonCitron = await SeedFocusRecipeAsync("Saumon au four", "[\"saumon\",\"citron\"]");
        await SeedFocusRecipeAsync("Truite grillée", "[\"truite\",\"aneth\"]");
        await SeedFocusRecipeAsync("Poulet au citron", "[\"poulet\",\"citron\"]");

        var response = await CreateFilterService(provider: null, enabled: false).SearchAsync(new RecipeSearchRequestDto
        {
            Query = "citron",
            Preferences = new() { Concepts = ["fish"] }
        });

        Assert.Equal(new[] { saumonCitron.Id }, ResultIds(response));
    }

    [PostgresFact]
    public async Task NonAiFocus_CustomConcept_RetainsLexicalFallback()
    {
        var cozy = await SeedFocusRecipeAsync("Cozy Vegetable Soup", "[\"carrots\",\"celery\"]");
        await SeedFocusRecipeAsync("Summer Salad", "[\"lettuce\"]");

        var response = await CreateFilterService(provider: null, enabled: false).SearchAsync(new RecipeSearchRequestDto
        {
            Preferences = new() { Concepts = ["cozy"] }
        });

        Assert.Equal(new[] { cozy.Id }, ResultIds(response));
    }

    [PostgresFact]
    public async Task AiActiveFocus_BuiltInFocusOnly_UsesStructuredFilterWithoutEmbeddingAndExcludesNonMatchingRecipes()
    {
        var saumon = await SeedFocusRecipeAsync("Saumon", "[\"saumon\"]");
        var popcornFish = await SeedFocusRecipeAsync("Popcorn Fish", "[\"cod\"]");
        await SeedFocusRecipeAsync("Farfalle Pasta with Zucchini Pesto", "[\"farfalle\",\"zucchini\",\"cashews\"]");
        var provider = new ConceptEmbeddingProvider();

        var response = await CreateFilterService(provider, enabled: true).SearchAsync(new RecipeSearchRequestDto
        {
            Preferences = new() { Concepts = ["fish"] }
        });

        Assert.Equal("lexical-only", response.ResultPath);
        Assert.Equal(new[] { saumon.Id, popcornFish.Id }.Order(), ResultIds(response).Order());
        Assert.Empty(provider.Texts);
    }

    [PostgresFact]
    public async Task AiActiveFocus_CombinedWithTypedQuery_AppliesFocusHardFilterToHybridSearch()
    {
        var fishTacos = await SeedFocusRecipeAsync("Indian-Spiced Fish Tacos", "[\"cod\",\"tortillas\"]");
        await SeedFocusRecipeAsync("Chicken Tacos", "[\"chicken\",\"tortillas\"]");
        await SeedFocusRecipeAsync("Farfalle Pasta with Zucchini Pesto", "[\"farfalle\",\"zucchini\"]");
        var provider = new ConceptEmbeddingProvider();

        var response = await CreateFilterService(provider, enabled: true).SearchAsync(new RecipeSearchRequestDto
        {
            Query = "tacos",
            Preferences = new() { Concepts = ["fish"] }
        });

        Assert.Equal("hybrid", response.ResultPath);
        Assert.Equal(new[] { fishTacos.Id }, ResultIds(response));
        Assert.Single(provider.Texts);
    }

    [PostgresFact]
    public async Task AiActiveFocus_CombinedWithCustomConcept_AppliesFocusHardFilterToSemanticSearch()
    {
        var salmonChowder = await SeedFocusRecipeAsync("Cozy Salmon Chowder", "[\"salmon\",\"potatoes\"]");
        await SeedFocusRecipeAsync("Bacon Corn Chowder", "[\"bacon\",\"corn\",\"potatoes\"]");
        var provider = new ConceptEmbeddingProvider();

        var response = await CreateFilterService(provider, enabled: true).SearchAsync(new RecipeSearchRequestDto
        {
            Preferences = new() { Concepts = ["fish", "cozy"] }
        });

        Assert.Equal("semantic-only", response.ResultPath);
        Assert.Equal(new[] { salmonChowder.Id }, ResultIds(response));
        Assert.Single(provider.Texts);
    }

    private async Task<Recipe> SeedFocusRecipeAsync(string name, string ingredientsJson, string[]? focuses = null)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = name,
            RawMetadata = "{\"recipeIngredient\":" + ingredientsJson + "}",
            Focuses = focuses,
            IsReady = true,
            IsDiscoverable = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        var content = new RecipeSearchDocumentBuilder().Build(recipe);
        var fp = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
        _db.Recipes.Add(recipe);
        _db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipe.Id,
            DocumentText = content.DocumentText,
            SearchMetadata = content.SearchMetadata,
            IndexStatus = "ready",
            EmbeddingStatus = "ready",
            Embedding = UnitVector(0),
            EmbeddingModel = "task4",
            EmbeddingVersion = "v1",
            SourceFingerprint = fp,
            EmbeddingFingerprint = fp,
            SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion,
            LastIndexedAt = DateTimeOffset.UtcNow
        });
        await _db.SaveChangesAsync();
        return recipe;
    }

    private async Task<Recipe> SeedFilterRecipe(string name, string? cuisine, string[]? meals, float[]? vector = null)
    {
        var recipe = await SeedReadyDocumentAsync(name, "[]", embedding: vector ?? UnitVector(0));
        recipe.CuisineType = cuisine;
        recipe.MealTypes = meals;
        await _db.SaveChangesAsync();
        return recipe;
    }

    private RecipeSearchService CreateFilterService(IEmbeddingProvider? provider, bool enabled = true, int candidateLimit = 50)
    {
        var clock = new SystemClock();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        return RecipeApi.Tests.Infrastructure.TestRecipeSearchService.Create(
            clock,
            RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, clock, calendar),
            _db,
            calendar,
            embeddingProvider: provider,
            lexicalRepository: new RecipeLexicalSearchRepository(_db, clock),
            semanticRepository: new RecipeSemanticSearchRepository(_db, clock),
            rolloutOptions: new() { Semantic = new() { Enabled = enabled, CandidateLimit = candidateLimit, EmbeddingModel = "task4", EmbeddingVersion = "v1" } });
    }

    private static Guid[] ResultIds(RecipeSearchResponseDto response) => response.Results
        .Select(result => result.Id).ToArray();

    private sealed class ConceptEmbeddingProvider : IEmbeddingProvider
    {
        public List<string> Texts { get; } = [];
        public Task<float[]> GenerateAsync(string text, CancellationToken ct = default)
        {
            Texts.Add(text);
            return Task.FromResult(UnitVector(text.Contains("fish", StringComparison.OrdinalIgnoreCase) ? 0 : 1));
        }
    }
}
