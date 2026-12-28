using RecipeApi.Tests.Infrastructure;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Integration;

public partial class OnlineRecoveryPostgresTests
{
    [PostgresFact]
    public async Task ExactSnapshot_RetainsStructuredIdentityFactsAndOperationReplay()
    {
        using var scope = app.Services.CreateScope();
        var services = scope.ServiceProvider;
        var db = services.GetRequiredService<RecipeDbContext>();
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Exact original",
            Servings = null,
            RawMetadata = """{"@context":"https://schema.org/","@type":"Recipe","name":"Exact original","inLanguage":"en","recipeIngredient":["⅓ cup flour"],"supply":[{"@type":"HowToSupply","identifier":"supply-01-flour","name":"flour","requiredQuantity":{"@type":"QuantitativeValue","value":1,"unitText":"cup","additionalProperty":[{"@type":"PropertyValue","name":"numerator","value":1},{"@type":"PropertyValue","name":"denominator","value":3}]}}],"tool":[],"recipeInstructions":[]}"""
        };
        var (initialContent, _) = StructuredRecipeContentStore.FromSchemaOrg(
            recipe.Id, recipe.RawMetadata, recipe.SourceUrl, authority: null, origin: "unknown",
            explicitServings: recipe.Servings, overrideIngredientTexts: ["⅓ cup flour"]);
        recipe.StructuredContent = JsonSerializer.Serialize(initialContent, new JsonSerializerOptions(JsonSerializerDefaults.Web));
        db.Recipes.Add(recipe);
        await db.SaveChangesAsync();
        var store = new StructuredRecipeContentStore(db, services.GetRequiredService<IClock>(), services.GetRequiredService<SupperProjectionInvalidation>(), TestPublicationStore.Vocabulary(services), services.GetRequiredService<IValidationService>());
        var source = initialContent.SourceRevision;
        var operation = Guid.NewGuid();
        var firstInput = new UpdateRecipeDto { ExpectedContentRevision = initialContent.ContentRevision, Name = "Exact original edited" };
        var edited = await store.EditAsync(recipe.Id, source, operation, firstInput);
        var snapshot = await services.GetRequiredService<RecoverySnapshotService>().CaptureAsync(default);
        await store.EditAsync(recipe.Id, source, Guid.NewGuid(), new UpdateRecipeDto
        {
            ExpectedContentRevision = edited.Content.ContentRevision,
            IngredientLines = JsonSerializer.SerializeToElement(Array.Empty<object>())
        });
        await db.StructuredRecipeOperations.ExecuteDeleteAsync();
        using var client = app.CreateAuthenticatedClient();
        Assert.Equal(HttpStatusCode.OK, (await client.PostAsync($"/api/management/recovery/restore/{snapshot.SnapshotId}", null)).StatusCode);
        db.ChangeTracker.Clear();
        Assert.Equal(1, await db.StructuredRecipeOperations.CountAsync());
        Assert.Equal(JsonSerializer.Serialize(edited), JsonSerializer.Serialize(await store.EditAsync(recipe.Id, source, operation, firstInput)));
        var restored = await db.Recipes.SingleAsync(x => x.Id == recipe.Id);
        Assert.Equal(JsonSerializer.Serialize(edited.Content), JsonSerializer.Serialize(StructuredRecipeContentStore.Read(restored)));
        Assert.Null(restored.Servings);
    }

    [Fact]
    public async Task SnapshotReaderAndStager_RequireStructuredKeysAndRejectLegacyCanonicalKeys()
    {
        Assert.Contains("structured_recipe_operations", RecoverySnapshotService.Tables);
        Assert.DoesNotContain("canonical_recipe_operations", RecoverySnapshotService.Tables);

        var recipeId = Guid.NewGuid();
        var (content, _) = StructuredRecipeContentStore.FromSchemaOrg(
            recipeId,
            """{"@context":"https://schema.org/","@type":"Recipe","name":"Structured Pasta","inLanguage":"en","recipeIngredient":["200 g pasta"],"supply":[{"@type":"HowToSupply","identifier":"supply-01-pasta","name":"pasta","requiredQuantity":{"@type":"QuantitativeValue","value":200,"unitText":"g"}}],"tool":[],"recipeInstructions":[]}""",
            sourceUrl: null,
            authority: null,
            origin: "unknown",
            explicitServings: 2,
            overrideIngredientTexts: ["200 g pasta"]);
        var structuredJson = JsonSerializer.Serialize(content, new JsonSerializerOptions(JsonSerializerDefaults.Web));

        var structuredRow = JsonSerializer.SerializeToElement(new
        {
            id = recipeId,
            name = "Structured Pasta",
            structured_content = structuredJson,
            servings = 2,
            created_at = DateTimeOffset.UtcNow
        });

        var tempDir = Path.Combine(Path.GetTempPath(), "wfs-structured-stage-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(tempDir);
        try
        {
            await RecoverySnapshotStager.WriteRecipeMetadataAsync(structuredRow, tempDir, CancellationToken.None);
            var stagedJson = await File.ReadAllTextAsync(Path.Combine(tempDir, "recipe.json"));
            using var doc = JsonDocument.Parse(stagedJson);
            Assert.Equal("Structured Pasta", doc.RootElement.GetProperty("name").GetString());
            Assert.Equal("200 g pasta", Assert.Single(doc.RootElement.GetProperty("recipeIngredient").EnumerateArray()).GetString());
        }
        finally
        {
            Directory.Delete(tempDir, recursive: true);
        }

        var facts = new FoodVocabularyInventoryFacts(
            new FoodVocabularyMembershipObservation(null),
            [new FoodVocabularyRecipeObservation(recipeId, structuredJson, null)],
            [],
            [],
            new FoodVocabularyHistoryFacts([], [], [], [], [], [], [], [], [], [], []),
            new FoodVocabularyOverrideFeed(FoodVocabularyOverrideCoverage.CapturedV1, []));

        var structuredTables = new Dictionary<string, JsonElement>(StringComparer.Ordinal)
        {
            ["family_settings"] = JsonSerializer.SerializeToElement(Array.Empty<object>()),
            ["recipes"] = JsonSerializer.SerializeToElement(new[]
            {
                new
                {
                    id = recipeId,
                    structured_content = (object?)JsonSerializer.Deserialize<JsonElement>(structuredJson),
                    food_mapping_evidence = (object?)null
                }
            }),
            ["structured_recipe_operations"] = JsonSerializer.SerializeToElement(Array.Empty<object>()),
            ["recipe_file_publications"] = JsonSerializer.SerializeToElement(Array.Empty<object>()),
            ["household_food_overrides"] = JsonSerializer.SerializeToElement(Array.Empty<object>()),
            ["recipe_repair_intents"] = JsonSerializer.SerializeToElement(Array.Empty<object>())
        };
        RecoverySnapshotReader.ValidateSnapshotVocabularyRows(structuredTables, facts, demo: false);

        var legacyTables = new Dictionary<string, JsonElement>(StringComparer.Ordinal)
        {
            ["family_settings"] = JsonSerializer.SerializeToElement(Array.Empty<object>()),
            ["recipes"] = JsonSerializer.SerializeToElement(new[]
            {
                new
                {
                    id = recipeId,
                    canonical_content = (object?)JsonSerializer.Deserialize<JsonElement>(structuredJson),
                    food_mapping_evidence = (object?)null
                }
            }),
            ["canonical_recipe_operations"] = JsonSerializer.SerializeToElement(Array.Empty<object>()),
            ["recipe_file_publications"] = JsonSerializer.SerializeToElement(Array.Empty<object>()),
            ["household_food_overrides"] = JsonSerializer.SerializeToElement(Array.Empty<object>()),
            ["recipe_repair_intents"] = JsonSerializer.SerializeToElement(Array.Empty<object>())
        };
        Assert.Throws<KeyNotFoundException>(() => RecoverySnapshotReader.ValidateSnapshotVocabularyRows(legacyTables, facts, demo: false));
    }
}
