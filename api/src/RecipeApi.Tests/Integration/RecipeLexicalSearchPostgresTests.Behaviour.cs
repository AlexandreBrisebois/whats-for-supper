using System.Net;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Dto;
using RecipeApi.Services.Recipes;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public partial class RecipeLexicalSearchPostgresTests
{
    [PostgresTheory]
    [InlineData("vegetarien", "Curry végétarien de lentilles")]
    [InlineData("végétarien", "Curry vegetarien de lentilles")]
    [InlineData("pates", "Pâtes au citron")]
    public async Task SearchAsync_SingleWordQuery_IgnoresAccents(string query, string name)
    {
        var recipe = await SeedReadyDocumentAsync(name, "[\"lentils\"]");

        var response = await CreateService(new FailingEmbeddingProvider(), semanticEnabled: false)
            .SearchAsync(new RecipeSearchRequestDto { Query = query });

        Assert.Equal([recipe.Id], OrderedResultIds(response));
    }

    [PostgresTheory]
    [InlineData("soup")]
    [InlineData("soup pasta")]
    [InlineData("grand-mere")]
    public async Task SearchAsync_QueryFoundInNotes_AddsNotesReason(string query)
    {
        var recipe = await SeedReadyDocumentAsync("Lemon Pasta", "[\"pasta\"]", notes: "The soup-adjacent pasta from Grand-Mère.");

        var response = await CreateService(new FailingEmbeddingProvider(), semanticEnabled: false)
            .SearchAsync(new RecipeSearchRequestDto { Query = query });

        var result = Assert.Single(response.Results);
        Assert.Equal(recipe.Id, result.Id);
        Assert.Contains(result.Reasons, reason => reason.Source == "notes-match" && reason.Label == "Your notes mention this");
    }

    [PostgresFact]
    public async Task SearchAsync_QueryNotFoundInNotes_OmitsNotesReason()
    {
        await SeedReadyDocumentAsync("Lemon Pasta", "[\"pasta\"]", notes: "Family favourite.");

        var response = await CreateService(new FailingEmbeddingProvider(), semanticEnabled: false)
            .SearchAsync(new RecipeSearchRequestDto { Query = "lemon" });

        Assert.Equal(["name-match"], Assert.Single(response.Results).Reasons.Select(reason => reason.Source));
    }

    [PostgresFact]
    public async Task SearchAsync_TransposedLetters_FindsNothing()
    {
        await SeedReadyDocumentAsync("Chicken Stir Fry", "[\"chicken\"]");

        var response = await CreateService(new FailingEmbeddingProvider(), semanticEnabled: false)
            .SearchAsync(new RecipeSearchRequestDto { Query = "chikcen" });

        Assert.Empty(response.Results);
    }

    [PostgresFact]
    public async Task SearchAsync_ConceptOnlyWithNoEmbeddings_StaysEmpty()
    {
        await SeedReadyDocumentAsync("Cozy Soup", "[\"carrots\"]", embeddingStatus: "pending");

        var response = await CreateService(new FixedEmbeddingProvider(UnitVector(0)))
            .SearchAsync(new RecipeSearchRequestDto { Preferences = new RecipeSearchPreferencesDto { Concepts = ["cozy"] } });

        Assert.Empty(response.Results);
        Assert.Equal("semantic-only", response.ResultPath);
    }

    [PostgresFact]
    public async Task ImportBundle_UnknownFamilyMember_ReturnsBadRequestAndStoresNothing()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?>
        { ["Tests:PostgresConnectionString"] = _connection.ConnectionString });
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Family-Member-Id", Guid.NewGuid().ToString());
        const string pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpKAAAAAElFTkSuQmCC";
        var bundle = new RecipeShareBundleDto
        {
            Version = RecipeShareBundleSerializer.RecipeShareBundleVersion,
            Recipe = new ImportedRecipeDto { Name = "Shared Soup", Ingredients = ["leek"], MealTypes = ["Supper"], Instructions = [new HowToSectionDto { Name = "Cook", ItemListElement = [new HowToStepDto { Text = "Simmer." }] }] },
            RecipeJson = """{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":"Shared Soup","recipeIngredient":["leek"],"supply":[{"@type":"HowToSupply","identifier":"supply-01-leek","name":"leek","description":"leek"}],"tool":[],"recipeInstructions":[{"@type":"HowToSection","identifier":"section-01","position":1,"name":"Cook","itemListElement":[{"@type":"HowToStep","identifier":"step-01-01","position":1,"text":"Simmer.","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-01-01","position":1,"text":"Simmer."}]}]}]}""",
            Info = new RecipeShareInfoDto { BundleSource = RecipeShareBundleSerializer.BundleSource, ExportedAtUtc = DateTimeOffset.UtcNow },
            Hero = new SharedImageDto { MimeType = "image/png", Base64 = pixel }
        };
        var before = await _db.Recipes.CountAsync();

        using var response = await client.PostAsJsonAsync("/api/recipes/import-bundle", bundle);

        var body = await response.Content.ReadAsStringAsync();
        Assert.True(response.StatusCode == HttpStatusCode.BadRequest, $"{(int)response.StatusCode}: {body}");
        Assert.Equal(before, await _db.Recipes.CountAsync());
    }
}
